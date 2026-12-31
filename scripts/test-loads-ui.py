#!/usr/bin/env python3
"""Headless checks for the "what to load" line in the workout log (npm run test:loads). Sample data only.
Build first. SHOTS=<folder> also saves screenshots at three phone sizes."""
import asyncio, os, signal, subprocess, sys, time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 4197
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
SHOTS = os.environ.get('SHOTS')
results = []

def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail != '' and not ok else ''))

# today: a two-stack machine and a dumbbell press, both logged as one total
SEED = """async () => {
  const d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const tx = db.transaction(['sets', 'exercises'], 'readwrite');
  const all = await new Promise((r) => { const q = tx.objectStore('exercises').getAll(); q.onsuccess = () => r(q.result); });
  const lb = 0.45359237, add = (id, name, loading, sets) => {
    tx.objectStore('exercises').put({ ...all.find((e) => (e.type || 'weight_reps') === 'weight_reps'), id, name, unit: 'lb', loading });
    sets.forEach(([w, reps, kind], i) => tx.objectStore('sets').put({ id: id + i, exerciseId: id, date: day, order: i, kg: w * lb, reps, done: false, ...(kind ? { kind } : {}) }));
  };
  add('tstack', 'Two Stack Press', { kind: 'stack2', log: 'total' }, [[100, 8, 'warm'], [180, 4, 'warm'], [250, 4], [250, 4]]);
  add('tdb', 'Dumbbell Press', { kind: 'db2', log: 'total' }, [[100, 10], [150, 8]]);
  add('teach', 'Crossover', { kind: 'stack2', log: 'each' }, [[50, 12], [60, 12]]);
  add('trow', 'Plate Row', { kind: 'plates', base: 10 * lb, sides: 2 }, [[100, 8, 'warm'], [150, 5, 'warm'], [200, 4], [200, 4]]);
  add('tpull', 'Plate Pullover', { kind: 'plates', base: 0, sides: 2 }, [[110, 8, 'warm'], [150, 5, 'warm'], [220, 8], [165, 20]]);
  add('thack', 'Plate Hack', { kind: 'plates', base: 50 * lb, sides: 2, counts: { lb: { 45: 10, 25: 6 } }, off: { lb: [35] } }, [[150, 8, 'warm'], [240, 5]]);
  // set up before 100s: one that changed another size (35 saved at 4), and one that said how many 35s
  add('tleg', 'Plate Leg Press', { kind: 'plates', base: 0, sides: 2, counts: { lb: { 45: 10, 35: 4 } }, off: { lb: [] } }, [[70, 8], [400, 8]]);
  add('told', 'Plate Calf', { kind: 'plates', base: 0, sides: 2, counts: { lb: { 35: 6 } }, off: { lb: [] } }, [[70, 8]]);
  // settings saved by an earlier build: no 100 on the list
  const kv = db.transaction('kv', 'readwrite'), g = kv.objectStore('kv').get('settings');
  g.onsuccess = () => { const { plates100, ...was } = g.result || {}; kv.objectStore('kv').put({ ...was, plates: { kg: [20, 10], lb: [45, 35, 25, 10, 5, 2.5] } }, 'settings'); };
  await new Promise((r) => { tx.oncomplete = r; });
}"""

# a program's fixed-rep press: 260x10 then a back-off of 160x20 five days ago, both hit at RPE 10
BACKOFF = """async () => {
  const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const tx = db.transaction(['sets', 'exercises', 'programs'], 'readwrite'), lb = 0.45359237;
  const all = await new Promise((r) => { const q = tx.objectStore('exercises').getAll(); q.onsuccess = () => r(q.result); });
  tx.objectStore('sets').clear();
  tx.objectStore('exercises').put({ ...all.find((e) => (e.type || 'weight_reps') === 'weight_reps'), id: 'tpress', name: 'Slot Press', unit: 'lb', increment: 10 * lb, loading: { kind: 'plates', base: 0, sides: 2 } });
  const block = (id, name, reps) => ({ id, name, sets: 1, reps, repMax: 0, mode: 'rpe', rule: 'none', rpe: 10, rpeBySet: [10], byWeek: {} });
  tx.objectStore('programs').put({ id: 'tp', name: 'Slots', weeks: 4, deloadWeeks: [], phases: [], run: { id: 'tr', start: iso(-5), skipped: [] }, days: [{ name: 'Push', items: [{ id: 'ti', exerciseId: 'tpress', sets: 1, reps: 10, rule: 'none', byWeek: {}, blocks: [block('tm', 'Working sets', 10), block('tb', 'Back-off', 20)] }] }] });
  [['tm', 260, 10], ['tb', 160, 20]].forEach(([b, w, reps], i) => tx.objectStore('sets').put({ id: 'tl' + i, exerciseId: 'tpress', date: iso(-5), t: i, kg: w * lb, tkg: w * lb, reps, treps: reps, rpeTarget: 10, done: true, prog: 'tp', run: 'tr', wk: 1, dy: 0, item: 'ti', block: b }));
  await new Promise((r) => { tx.oncomplete = r; });
}"""

async def steps(b, w, h):
    errs = []
    ctx = await b.new_context(viewport={'width': w, 'height': h}, timezone_id='America/New_York')
    pg = await ctx.new_page(); pg.set_default_timeout(5000)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    T = lambda ms=250: pg.wait_for_timeout(ms)
    try:
        await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button')
        await pg.evaluate(SEED); await pg.reload(); await pg.wait_for_selector('#nav button')
        await pg.locator('#nav button', has_text='Workout').click(); await T()
        if await pg.locator('.wfocus').count(): await pg.click('[data-act=wview]'); await T()
        line = lambda name: pg.locator(f'.wex:has-text("{name}") .plsteps')
        text = lambda s: ' '.join(s.split())
        t = text(await line('Two Stack').inner_text())
        check(f'{w}x{h} two stacks: half for each set, warm-ups first', t == 'Each stack 50 → 90 → 125 120 or 130', t)
        t = text(await line('Dumbbell Press').inner_text())
        check(f'{w}x{h} two dumbbells: the weight for each hand', t == 'Each hand 50 → 75', t)
        check(f'{w}x{h} no line when the logged weight is already per stack', await line('Crossover').count() == 0)
        t = text(await line('Plate Row').inner_text())
        check(f'{w}x{h} plates: another 25 goes on, nothing comes off', t == 'Each side 45 → 45·25 add 25 → 45·25·25 add 25', t)
        if SHOTS: await line('Plate Row').scroll_into_view_if_needed(); await pg.screenshot(path=f'{SHOTS}/row_{w}x{h}.png')
        t = text(await line('Plate Pullover').inner_text())
        check(f'{w}x{h} plates step down in size, the small one off first', '45·25·5 strip 10, add 25, 5 → 45·25·25·10·5 strip 5, add 25, 10, 5' in t, t)
        if SHOTS: await line('Plate Pullover').scroll_into_view_if_needed(); await pg.screenshot(path=f'{SHOTS}/pull_{w}x{h}.png')
        wide = await pg.evaluate("() => [...document.querySelectorAll('.plsteps, .plsteps *')].some((e) => e.getBoundingClientRect().right > innerWidth)")
        check(f'{w}x{h} the line fits across', not wide)
        if SHOTS: await line('Two Stack').scroll_into_view_if_needed(); await pg.screenshot(path=f'{SHOTS}/loads_{w}x{h}.png')
        row = pg.locator('.wex:has-text("Plate Row")')
        for i in (0, 1): await row.locator('.wcheck').nth(i).click(); await T(300)
        if await pg.locator('#layer.open').count(): await pg.keyboard.press('Escape'); await T()
        rb = row.locator('.win[data-wf=kg]').nth(2); await rb.fill('240'); await T()
        t = text(await line('Plate Row').inner_text())
        check(f'{w}x{h} logged sets keep their plates when a later weight changes', t.startswith('Each side 45 → 45·25 add 25 → 45·25'), t)
        await rb.fill('200'); await rb.press('Tab'); await T(300); await pg.evaluate("() => document.activeElement?.blur()")
        await pg.evaluate("() => document.querySelector('.toast')?.remove()")
        await row.locator('.wset').nth(2).click(); await T(300); await pg.click('[data-k=plates]'); await T(300)
        t = text(await pg.inner_text('#pl-out'))
        check(f'{w}x{h} the set editor shows the same plates as the line', '45, 25, 25 each side' in t, t)
        await pg.click('#layer.open [data-act=back]'); await T(400)
        # a logged warm-up shown as 45, 5; then there turn out to be no 5s or 2.5s
        hack = pg.locator('.wex:has-text("Plate Hack")'); await hack.locator('.wcheck').first.click(); await T(300)
        await pg.evaluate("() => document.querySelector('.toast')?.remove()")
        await hack.locator('.wset').first.click(); await T(300); await pg.click('[data-k=plates]'); await T(300)
        t = text(await pg.inner_text('#pl-out')); check(f'{w}x{h} a logged set keeps the plates it was shown with', '45, 5 each side' in t, t)
        for size in ('5', '2.5'):
            c = pg.locator(f'#layer .plcnt[data-v="{size}"]'); await c.fill('0'); await c.dispatch_event('change'); await T(300)
        t = text(await pg.inner_text('#pl-out')); check(f'{w}x{h} with no 5s a logged 50 a side is two 25s', '25, 25 each side' in t, t)
        if SHOTS: await pg.screenshot(path=f'{SHOTS}/hack_{w}x{h}.png')
        seen = []
        await pg.fill('#pl-t', '290'); await pg.dispatch_event('#pl-t', 'input')
        for v in ('1', '1', '1', '1', '-1', '-1'): await pg.click(f'[data-act=plstep][data-v="{v}"]'); await T(120); seen.append(await pg.input_value('#pl-t'))
        check(f'{w}x{h} + and − stop at every weight the plates make', seen == ['300', '310', '320', '330', '320', '310'], str(seen))
        await pg.fill('#pl-t', '150'); await pg.dispatch_event('#pl-t', 'input'); await T(200)
        await pg.click('#layer.open [data-act=back]'); await T(400)
        t = text(await line('Plate Hack').inner_text()); check(f'{w}x{h} and so is the line under the exercise', t.startswith('Each side 25·25 →'), t)
        # 100s and 35s start off, also on an exercise set up before, and stay on once tapped
        chips = lambda: pg.evaluate("() => Object.fromEntries([...document.querySelectorAll('#layer .plinv')].map((e) => [e.querySelector('.plchip').textContent, [e.classList.contains('off') ? 'off' : 'on', e.querySelector('.plcnt').value]]))")
        async def plates(name, i=0):
            await pg.evaluate("() => document.querySelector('.toast')?.remove()")
            await pg.locator(f'.wex:has-text("{name}") .wset').nth(i).click(); await T(300); await pg.click('[data-k=plates]'); await T(300)
        await plates('Plate Leg', 1); c = await chips()
        check(f'{w}x{h} 100s are there, 4 of them, and off with the 35s', c.get('100') == ['off', '4'] and c['35'] == ['off', '4'] and c['45'] == ['on', '10'], str(c))
        await pg.click('#layer .plchip[data-v="100"]'); await T(300); t = text(await pg.inner_text('#pl-out'))
        check(f'{w}x{h} turned on, 200 a side is two 100s', '100, 100 each side' in t and (await chips())['35'][0] == 'off', t)
        if SHOTS: await pg.screenshot(path=f'{SHOTS}/hundred_{w}x{h}.png')
        await pg.click('#layer.open [data-act=back]'); await T(400)
        await plates('Plate Calf'); c = await chips(); check(f'{w}x{h} 35s you had counted stay on', c['35'] == ['on', '6'] and c['100'][0] == 'off', str(c))
        await pg.click('#layer .plchip[data-v="35"]'); await T(200); await pg.click('#layer .plchip[data-v="35"]'); await T(200); check(f'{w}x{h} a 35 turns off and on again', (await chips())['35'][0] == 'on')
        await pg.click('#layer.open [data-act=back]'); await T(400)
        await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.locator('#nav button', has_text='Workout').click(); await T(400)
        await plates('Plate Leg', 1); c = await chips(); check(f'{w}x{h} and it is all kept', c['100'][0] == 'on' and c['35'][0] == 'off', str(c))
        await pg.click('#layer.open [data-act=back]'); await T(400)
        box = pg.locator('.wex:has-text("Two Stack") .win[data-wf=kg]').nth(1)
        await box.fill('200'); await T()
        t = text(await line('Two Stack').inner_text())
        check(f'{w}x{h} the line follows a weight as you type', '50 → 100 → 125' in t, t)
        await box.press('Tab'); await T(400)
        await pg.evaluate("() => document.activeElement?.blur()")
        await pg.click('[data-act=wview]'); await T(500)
        t = text(await pg.locator('.fex.active .fplates').inner_text())
        check(f'{w}x{h} focus view says what to load', t in ('Load 50 lb on each stack', 'Load 50 lb in each hand'), t)
        if SHOTS: await pg.screenshot(path=f'{SHOTS}/focus_{w}x{h}.png')
        await pg.evaluate(BACKOFF); await pg.reload(); await pg.wait_for_selector('#nav button')
        await pg.locator('#nav button', has_text='Workout').click(); await T()
        await pg.locator('[data-act=startday]').first.click(); await T(500)
        if await pg.locator('.wfocus').count(): await pg.click('[data-act=wview]'); await T()
        t = text(await pg.locator('.wex:has-text("Slot Press") .wtable').inner_text())
        check(f'{w}x{h} a back-off goes by its own last time, not the max', '170×20' in t and '210×20' not in t, t)
        if SHOTS: await pg.screenshot(path=f'{SHOTS}/backoff-{w}x{h}.png')
    except Exception as e: check(f'{w}x{h}: ran to the end', False, str(e)[:400])
    check(f'{w}x{h} no page errors', not errs, '; '.join(errs))
    await ctx.close()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--no-sandbox'])
        await asyncio.gather(*(steps(b, w, h) for w, h in ((412, 780), (360, 740), (412, 915))))
        await b.close()

srv = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, preexec_fn=os.setsid)
try:
    time.sleep(2); asyncio.run(main())
finally:
    os.killpg(os.getpgid(srv.pid), signal.SIGTERM)
print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if results and all(results) else 1)

#!/usr/bin/env python3
"""Lifts that come in under their 1RM: the row on Home, the Anomalies page and the question on the exercise (npm run test:anomalies)."""
import asyncio, os, signal, subprocess, sys, time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 4212
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
SHOTS = os.environ.get('SHOTS')
results = []

def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail and not ok else ''))

# made-up numbers: every lift was 200 lb x 10 and has been 130 lb x 10 for three workouts
SEED = '''async () => {
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const iso = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const tx = db.transaction(['exercises', 'categories', 'sets'], 'readwrite'), put = (c, o) => tx.objectStore(c).put(o);
  put('categories', { id: 'zz', name: 'Test muscle', color: '#ff7a33' });
  for (const [id, name] of [['a', 'Lying Leg Curl Machine'], ['b', 'Dumbbell Concentration Curl'], ['c', 'Cable Row'], ['ok', 'Steady Press']]) {
    put('exercises', { id, name, type: 'weight_reps', categoryId: 'zz' });
    for (const [ago, lb] of [[50, 200], [40, 200], [20, 130], [13, 130], [6, 130]]) for (const n of [0, 1]) put('sets', { id: `${id}${ago}-${n}`, exerciseId: id, date: iso(ago), kg: (id === 'ok' ? 200 : lb) * 0.45359237, reps: 10, done: true, t: n });
  }
  for (const n of [0, 1]) put('sets', { id: `a0-${n}`, exerciseId: 'a', date: iso(0), kg: 130 * 0.45359237, reps: 10, done: false, t: n });
  await new Promise((r) => { tx.oncomplete = r; });
}'''

# 90 kg, eight lifts at the same level, and two logged another way than the standard counts them
LEVELS = '''async () => {
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const iso = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const tx = db.transaction(['exercises', 'sets', 'records', 'measures'], 'readwrite'), put = (c, o) => tx.objectStore(c).put(o);
  put('measures', { id: 'bodyweight', name: 'Body weight', unit: 'weight', order: 0 });
  put('records', { id: 'bw', measureId: 'bodyweight', date: iso(1), value: 77.11 });
  for (const id of ['a', 'b', 'c', 'ok']) tx.objectStore('exercises').delete(id); // done with these
  [['Barbell Curl', 99], ['Cable Curl', 108], ['Cable Crunch', 144], ['T-Bar Row', 192], ['Belt Squat', 430], ['Hip Thrust', 309], ['Good Morning', 190], ['Hack Squat', 335],
   ['Dumbbell Shoulder Press', 134], ['Hip Abduction Machine', 400]].forEach(([name, lb], i) => {
    put('exercises', { id: 'l' + i, name, type: 'weight_reps', categoryId: 'zz' });
    for (const ago of [20, 13, 6]) put('sets', { id: `l${i}-${ago}`, exerciseId: 'l' + i, date: iso(ago), kg: lb * 0.45359237, reps: 1, done: true, t: 1 });
  });
  await new Promise((r) => { tx.oncomplete = r; });
}'''

async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--no-sandbox'])
        for w, h in ((412, 780), (360, 740), (412, 915)):
            ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if SHOTS else 1)
            pg = await ctx.new_page(); errs = []; pg.set_default_timeout(12000)
            pg.on('pageerror', lambda e: errs.append(str(e)))
            T = lambda ms=300: pg.wait_for_timeout(ms)
            async def shot(n):
                if SHOTS: await pg.screenshot(path=f'{SHOTS}/{n}-{w}x{h}.png')
            fits = lambda sel: pg.evaluate('(s) => [...document.querySelectorAll(s)].every((x) => x.scrollWidth <= x.clientWidth + 1 && x.getBoundingClientRect().right <= innerWidth)', sel)
            await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button'); await T()
            check(f'{w}x{h}: no row on Home with nothing to ask', await pg.locator('.anrow').count() == 0)
            await pg.evaluate(SEED); await pg.reload(); await pg.wait_for_selector('#nav button'); await T()
            await pg.click('[data-tab=more]'); await T(); await pg.click('button.listbtn:has-text("Settings")'); await T()
            await pg.evaluate("document.querySelectorAll('#layer details').forEach((d) => { d.open = true; })")
            await pg.select_option('#st-unit', 'lb'); await T(); await pg.click('#layer [data-act=back]'); await T()
            await pg.click('#nav [data-tab=home]'); await T()
            check('Home says how many', '3 lifts are under their 1RM' in await pg.inner_text('.anrow') and await fits('.anrow b'), await pg.inner_text('.anrow'))
            await shot('home')

            # on the exercise, in today's workout
            await pg.click('[data-act=today]'); await T()
            check('the workout asks on that exercise', 'point to a 1RM of 173, not 267' in await pg.locator('.anline').first.inner_text(), await pg.locator('.anline').first.inner_text())
            await shot('workout')
            await pg.locator('.anline').first.click(); await T()
            check('with the three answers and what each does', await pg.locator('#layer .anopts button').count() == 3 and 'old PRs stay' in await pg.inner_text('#layer .anopts') and await fits('#layer .anopts button'))
            await shot('ask')
            await pg.click('#layer [data-how=less]'); await T()
            check('answered: the page closes, the question goes and the 1RM is new', await pg.locator('#layer .ancard').count() == 0 and await pg.locator('.anline').count() == 0 and '173' in await pg.locator('.maxtag').first.inner_text())
            await pg.click('#toast .tact'); await T()
            check('Undo brings it back', await pg.locator('.anline').count() > 0 and '266.67' in await pg.locator('.maxtag').first.inner_text())

            # the page
            await pg.click('#nav [data-tab=home]'); await T(); await pg.click('.anrow'); await T()
            check('the page lists the three', await pg.locator('#layer .ancard').count() == 3 and await pg.locator('#layer .ancard:has-text("Steady Press")').count() == 0)
            check('nothing runs off', await fits('#layer .anopts button') and await fits('#layer .ancard'))
            await shot('page')
            await pg.click('#layer .ancard:has-text("Cable Row") .anhead'); await T()
            check('a name opens its 1RM tab, which asks too', await pg.locator('#layer .mxnow').count() == 1 and await pg.locator('#layer .ancard').count() == 1)
            await shot('onerm')
            await pg.click('#layer [data-how=log]'); await T()
            check('logged differently: counting from the first lower day', '173' in await pg.inner_text('#layer .mxnow b') and 'counting from' in await pg.inner_text('#layer .mxnow'))
            await pg.click('#layer button:has-text("Records")'); await T()
            rec = await pg.inner_text('#layer')
            check('and the older sets are out of the records', 'changed how you log this' in rec and '200' not in rec, rec)
            await pg.click('#layer button:has-text("1RM")'); await T(); await pg.click('#layer button:has-text("Count all history again")'); await T()
            if await pg.locator('.modal').count(): await pg.click('.modal [data-m=no]'); await T()
            await pg.click('#layer button:has-text("Records")'); await T()
            check('counting all history brings them back', '200' in await pg.inner_text('#layer') and 'changed how you log' not in await pg.inner_text('#layer'))
            await pg.click('#layer [data-act=back]'); await T()
            for _ in range(3): await pg.locator('#layer [data-how=off]').first.click(); await T()
            check('off days on them all: the page closes and Home is clear', await pg.locator('#layer .ancard').count() == 0 and await pg.locator('.anrow').count() == 0)

            # far off your usual level, with the likely logging slip
            await pg.evaluate(LEVELS); await pg.reload(); await pg.wait_for_selector('#nav button'); await T()
            await pg.click('#nav [data-tab=home]'); await T()
            check('Home says two may be logged wrong', '2 lifts may be logged wrong' in await pg.inner_text('.anrow') and await fits('.anrow b'), await pg.inner_text('.anrow'))
            await pg.click('.anrow'); await T()
            db, ab = pg.locator('#layer .ancard:has-text("Dumbbell Shoulder Press")'), pg.locator('#layer .ancard:has-text("Hip Abduction Machine")')
            check('only those two', await pg.locator('#layer .ancard').count() == 2, await pg.inner_text('#layer'))
            check('two dumbbells logged together is suggested', 'both dumbbells together' in await db.inner_text() and 'about 67 lb' in await db.inner_text(), await db.inner_text())
            check('both sides added up is suggested', 'adding both sides' in await ab.inner_text(), await ab.inner_text())
            check('nothing runs off there', await fits('#layer .anopts button') and await fits('#layer .ancard'))
            await shot('levels')
            await db.locator('[data-act=anslip]').click(); await T()
            check('a yes takes it off', await pg.locator('#layer .ancard').count() == 1)
            await pg.click('#toast .tact'); await T()
            check('Undo brings it back', await pg.locator('#layer .ancard').count() == 2)
            await db.locator('[data-act=anslip]').click(); await T()
            await ab.locator('.anhead').click(); await T()
            check('its 1RM tab asks too', await pg.locator('#layer .mxnow').count() == 1 and await pg.locator('#layer [data-act=anslip]').count() == 1)
            await pg.click('#layer [data-act=anslip]'); await T()
            tab = await pg.inner_text('#layer')
            check('then says how it is compared, and the 1RM stays', 'both sides added together' in tab and '400' in await pg.inner_text('#layer .mxnow b'), tab)
            await pg.click('#layer [data-act=anslipoff]'); await T()
            check('which can be taken back', await pg.locator('#layer [data-act=anslip]').count() == 1)
            await pg.click('#layer [data-act=anlevelok]'); await T()
            check("it's right: not asked again", await pg.locator('#layer .ancard').count() == 0)
            await pg.click('#layer [data-act=back]'); await T()
            check('the page has nothing left', 'Nothing looks off' in await pg.inner_text('#layer'))
            await pg.click('#layer [data-act=back]'); await T()
            check('Home is clear again', await pg.locator('.anrow').count() == 0)
            check('no page errors', not errs, '; '.join(errs))
            await ctx.close()
        await b.close()

def main():
    srv = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        time.sleep(3); asyncio.run(run())
    finally:
        os.killpg(srv.pid, signal.SIGTERM)
    print(f'\n{sum(results)}/{len(results)} anomaly checks passed')
    sys.exit(0 if all(results) else 1)

if __name__ == '__main__':
    main()

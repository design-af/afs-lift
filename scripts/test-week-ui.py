#!/usr/bin/env python3
"""Headless checks for the last 7 days of food (npm run test:week). Sample data only. SHOTS=<folder> saves screenshots."""
import asyncio, datetime, os, signal, subprocess, sys, time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 4206
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
SHOTS = os.environ.get('SHOTS')
results = []
def check(name, ok, detail=''):
    results.append(bool(ok)); print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail != '' and not ok else ''))

SEED = """async (prog) => {
  const iso = (o) => { const d = new Date(); d.setDate(d.getDate() + o); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const tx = db.transaction(['foodlog', 'records', 'sets', 'foodprogs', 'exercises'], 'readwrite'), put = (c, x) => tx.objectStore(c).put(x);
  const ex = (await new Promise((r) => { const q = tx.objectStore('exercises').getAll(); q.onsuccess = () => r(q.result); })).filter((e) => e.type === 'weight_reps');
  const meal = { ref: 'my:meal', name: 'Rice bowl', brand: '', base: 100, n: { kcal: 125, p: 9, c: 13, f: 4, fi: 1.4 }, sv: [] };
  for (let i = 1; i <= 40; i++) {
    if (i === 5) continue;
    const lift = i % 7 % 2 === 1;
    put('foodlog', { id: 'm' + i, date: iso(-i), min: i % 3 ? 750 : 690, i, food: meal, qty: i === 3 ? 500 : 1550 + (i * 37 % 5) * 60 + (lift ? 60 : 0), u: 'g' });
    if (lift) for (let k = 0; k < 5; k++) for (let j = 0; j < 3; j++) put('sets', { id: `s${i}-${k}-${j}`, exerciseId: ex[k].id, date: iso(-i), t: k * 3 + j, kg: 60 + k * 10 - Math.floor(i / 14), reps: 8, done: true });
    if (i % 2) put('records', { id: 'b' + i, measureId: 'bodyweight', date: iso(-i), value: 88 + i * 0.13 });
  }
  if (prog) put('foodprogs', { id: 'p', name: 'Cut', start: iso(-40), kg: 93, burn: 2600, protein: 1.8, fat: 0.3, per: 'weight', how: 'known', phases: [{ rate: -0.5, weeks: 12 }], checkins: [{ week: 5, date: iso(-5), burn: 2600, before: 2100, after: 2100, full: 7 }] });
  await new Promise((r) => { tx.oncomplete = r; });
}"""

async def flow(b, w, h):
    ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, timezone_id='America/New_York')
    await ctx.clock.install(time=datetime.datetime.combine(datetime.date.today(), datetime.time(18, 0), datetime.timezone.utc))
    pg = await ctx.new_page(); pg.set_default_timeout(5000); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    T = lambda ms=250: pg.wait_for_timeout(ms); txt = lambda s: pg.inner_text(s); at = f'{w}x{h}'
    async def shot(n, full=False):
        if SHOTS: await pg.screenshot(path=f'{SHOTS}/{n}_{at}.png')
        wide = await pg.evaluate("() => [...document.querySelectorAll('.food *, #layer .sheet *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1; }).map((e) => e.className || e.tagName).slice(0, 4)")
        cut = await pg.evaluate("() => [...document.querySelectorAll('.wk7, .l7row > *, .l7lift > div > *')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className + ':' + e.textContent).slice(0, 4)")
        check(f'{at} {n}: fits across', not wide and not cut, f'{wide} {cut}')
    await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button')
    await pg.click('[data-tab=food]'); await T(); check(f'{at} nothing logged: no line', await pg.locator('.wk7').count() == 0)
    await pg.evaluate(SEED, True); await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.click('[data-tab=food]'); await T()
    await pg.click('[data-act=foodmenu]'); await T(); await pg.click('[data-m=targets]'); await T()
    for k, v in (('kcal', 2150), ('p', 170), ('c', 215), ('f', 68)): await pg.fill(f'#ft-{k}', str(v))
    await pg.click('[data-act=ftsave]'); await T(4000)
    line = await txt('.wk7'); check(f'{at} the line has calories, target and protein', 'Last 7 days' in line and 'kcal' in line and '/170' in line, line); await shot('tab')
    check(f'{at} fasting off: no lines', await pg.locator('.fweek u').count() == 0)
    await pg.click('[data-act=foodmenu]'); await T(); await pg.click('[data-m=fasting]'); await T(); await pg.check('.fswitch input'); await T(); await pg.click('#layer [data-act=back]'); await T()
    check(f'{at} fasting on: a line under each day', await pg.locator('.fweek u').count() == 7 and await pg.locator('.fweek u s').count() >= 1); check(f'{at} and it is said', 'of 16h' in ' '.join(await pg.locator('.fweek button').evaluate_all('l => l.map(e => e.ariaLabel)'))); await shot('fasting-tab')
    await pg.click('.wk7'); await T(400); f = await txt('.l7fast'); check(f'{at} the page has fasts against the target', 'met' in f and ' of ' in f, f); s = await txt('#layer .sheet')
    check(f'{at} days left out are said', '5 of 7 days counted' in s and 'Is that everything' in s, s[:500]); check(f'{at} the lifting question has an answer', 'do lifting days need more food?' in s.lower() and 'full days' in s, s[-700:]); await shot('page')
    check(f'{at} days within 5% are green', await pg.locator('.l7row:not(.l7fast) i b.met').count() >= 3 and 'Within 5%' in s and await pg.locator('.l7row i.part b.met').count() == 0)
    await pg.locator('.l7lift').scroll_into_view_if_needed(); await pg.evaluate("() => { const e = document.querySelector('#layer .scroll'); e.scrollTop = e.scrollHeight; }"); await T(); await shot('page-end')
    await pg.evaluate("() => { document.querySelector('#layer .scroll').scrollTop = 0; }"); await pg.click('.npday [data-v=full]'); await T(400); check(f'{at} saying a light day was all of it counts it', '6 of 7 days counted' in await txt('#layer .sheet'))
    a = await txt('.l7nav'); await pg.click('[data-act=l7step][data-d="-7"]'); await T(); b7 = await txt('#layer .sheet'); check(f'{at} steps back a week', 'looking back' in b7.lower() and await txt('.l7nav') != a and '7 of 7' not in b7)
    await pg.click('[data-act=l7step][data-d="7"]'); await T(); check(f'{at} and forward, not past now', await txt('.l7nav') == a and await pg.locator('[data-act=l7step][data-d="7"]').is_disabled())
    await pg.locator('.l7head button').nth(2).click(); await T(); check(f'{at} a day opens in the log', await pg.locator('#layer.open').count() == 0 and '7 days to' in await txt('.wk7'), await txt('.wk7')); await shot('past')
    check(f'{at} no page errors', not errs, '; '.join(errs)); await ctx.close()

async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--no-sandbox'])
        await asyncio.gather(*[flow(b, w, h) for w, h in ((412, 780), (360, 740))]); await b.close()

subprocess.run(['npx', 'vite', 'build'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
srv = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, start_new_session=True)
try: time.sleep(2); asyncio.run(run())
finally: os.killpg(srv.pid, signal.SIGTERM)
print(f'{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)

#!/usr/bin/env python3
"""Headless checks for the rolling fast (npm run test:fasting). Sample data only. SHOTS=<folder> saves screenshots."""
import asyncio, datetime, os, signal, subprocess, sys, time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 4196
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
SHOTS = os.environ.get('SHOTS')
results = []

def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail != '' and not ok else ''))

# a week of eating noon to about 8 PM, one day with nothing logged, and two foods planned: one before tomorrow's window
SEED = """async () => {
  const iso = (o) => { const d = new Date(); d.setDate(d.getDate() + o); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const tx = db.transaction(['foodlog', 'kv'], 'readwrite'), st = tx.objectStore('foodlog'), food = { ref: 'my:meal', name: 'Rice bowl', brand: '', base: 100, n: { kcal: 150, p: 10, c: 20, f: 3 }, sv: [] };
  const put = (id, o, min, plan) => st.put({ id, date: iso(o), min, i: Date.now(), food, qty: 500, u: 'g', ...(plan ? { plan: true } : {}) });
  for (let i = 1; i <= 7; i++) { if (i === 4) continue; put('a' + i, -i, 720 + i * 10); put('b' + i, -i, 1200 - i * 12); }
  put('p1', 1, 480, true); put('p2', 1, 900, true);
  const g = tx.objectStore('kv').get('settings'); g.onsuccess = () => tx.objectStore('kv').put({ ...g.result, foodTargets: [{ from: iso(-30), kcal: 2200, p: 180, c: 220, f: 65 }] }, 'settings');
  await new Promise((r) => { tx.oncomplete = r; });
}"""

async def steps(b, w, h):
    errs = []
    ctx = await b.new_context(viewport={'width': w, 'height': h}, timezone_id='America/New_York')
    day = datetime.date.today()
    await ctx.clock.install(time=datetime.datetime.combine(day, datetime.time(15, 0), datetime.timezone.utc))
    pg = await ctx.new_page(); pg.set_default_timeout(5000)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    T = lambda ms=250: pg.wait_for_timeout(ms)
    txt = lambda s: pg.inner_text(s)
    async def at(hour, minute=0):  # the phone's own clock, New York time
        await pg.clock.set_system_time(await pg.evaluate("([h, m]) => { const d = new Date(); d.setHours(h, m, 0, 0); return +d / 1000; }", [hour, minute]))
    async def shot(n):
        await T(300)
        if SHOTS: await pg.screenshot(path=f'{SHOTS}/{n}_{w}x{h}.png')
        wide = await pg.evaluate("() => [...document.querySelectorAll('.food *, #layer .sheet *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1; }).map((e) => e.className || e.tagName).slice(0, 4)")
        cut = await pg.evaluate("() => [...document.querySelectorAll('.faststrip b, .faststrip span, .fday > small, .fday > span, .fbig > b')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.slice(0, 40))")
        check(f'{w}x{h} {n}: fits across', not wide and not cut, f'{wide} {cut}')
    await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button')
    await at(10); await pg.evaluate(SEED); await pg.reload(); await pg.wait_for_selector('#nav button'); await at(10)
    await pg.click('[data-tab=food]'); await T()
    check('off until you start it', await pg.locator('.faststrip').count() == 0)
    await pg.click('[data-act=foodmenu]'); await T(); await shot('00-menu'); await pg.click('.modal [data-m=fasting]'); await T(); await shot('01-start')
    await pg.click('[data-act=faststart]'); await T()
    live = await txt('#fastlive'); check('it counts from the last food, 7:48 PM yesterday', '14:12' in live and '11:48' in live, live)
    await T(1300); check('the seconds run', await txt('#fastlive') != live)
    check('past fasts are averaged', 'averaged' in await txt('#layer .sheet') and 'Not logged' in await txt('#layer .sheet'), (await txt('#layer .sheet'))[-700:])
    await shot('02-page')
    check('food planned in a fast is pointed out', '1 planned food falls in a fast' in await txt('#layer .sheet')); await pg.locator('.faim').scroll_into_view_if_needed(); await shot('03-planner')
    await pg.fill('#fast-aim', '10:00'); await pg.press('#fast-aim', 'Tab'); await T(400); check('picking a start says when to stop', '6:00' in await txt('.faim') and 'Back to rolling' in await txt('.faim'), await txt('.faim'))
    await pg.fill('#fast-aim', '03:00'); await pg.press('#fast-aim', 'Tab'); await T(400); check('one too soon is refused', 'earliest' in await txt('#toast') and '6:00' in await txt('.faim'), await txt('#toast'))
    await pg.click('[data-act=fastaimoff]'); await T(400); check('and can be cleared', '7:48' in await txt('.faim'), await txt('.faim'))
    await pg.click('[data-act=fastfit]'); await T(400); check('and moved into the window', 'planned food falls' not in await txt('#layer .sheet'))
    await pg.click('#toast .tact'); await T(400); check('with undo', 'planned food falls' in await txt('#layer .sheet'))
    await pg.click('[data-act=fastset][data-k=hours][data-v="14"]'); await T(400); check('14:10 is already long enough', 'window is open' in await txt('#fastlive'), await txt('#fastlive')); await pg.click('[data-act=fastset][data-k=hours][data-v="16"]'); await T(400)
    await pg.evaluate("() => document.querySelector('#layer .sheet .scroll').scrollTo(0, 9999)"); await shot('04-setup')
    await pg.click('#layer [data-act=back]'); await T()
    s = await txt('.faststrip'); check('the Macros tab shows it', '14h 12m fasted' in s and 'opens 11:48' in s, s); await shot('05-strip')
    await at(10, 30); await T(1300); check('it moves on by itself', '14h 42m' in await txt('.faststrip'), await txt('.faststrip'))
    # eating ends it, black coffee doesn't
    async def quick(k):
        await pg.click('.ffoot [data-act=foodadd]:not([data-plan])'); await T(400); await pg.click('[data-t=quick]'); await T(); await pg.fill('#fq-kcal', str(k)); await pg.click('[data-act=foodquick]'); await T(); await pg.click('.ffoot [data-act=foodplate]'); await T(); await pg.click('.ffoot [data-act=foodlogplate]'); await T(400)
    await quick(5); check('a black coffee leaves it running', '14h 42m' in await txt('.faststrip'), await txt('.faststrip'))
    await quick(600); s = await txt('.faststrip'); check('a meal opens the window', 'Eating window' in s and 'closes 6:30' in s, s); await shot('06-open')
    await pg.click('[data-act=fasting]'); await T(); await shot('07-open-page')
    await at(13); await pg.click('[data-act=fastmark]'); await T(); await pg.fill('#fmk', '12:30'); await pg.click('.modal [data-m=ok]'); await T(400)
    s = await txt('#layer .sheet'); check('food you did not log can be added', 'not logged' in s and '4:30' in s, s[:300]); await pg.click('[data-act=fastunmark]'); await T(400); check('and taken back', ', not logged' not in await txt('#layer .sheet'))
    await pg.click('#layer [data-act=back]'); await T()
    await pg.click('[data-act=foodday][data-d="1"]'); await T(); s = await txt('.faststrip'); check('tomorrow shows its window', '10:30' in s and '6:30' in s, s); check('and which plan is outside it', 'before your window' in await txt('.scroll.food')); await shot('08-tomorrow')
    for _ in range(2): await pg.click('[data-act=foodday][data-d="-1"]'); await T()
    s = await txt('.faststrip'); check('yesterday shows what happened', 'Ate 12:10' in s and 'fasted' in s, s); await shot('09-yesterday')
    await pg.click('[data-act=fasting]'); await T(); await pg.click('[data-act=fastoff]'); await T(); check('it can be turned off', await pg.locator('[data-act=faststart]').count() == 1); await pg.click('#toast .tact'); await T(300); check('and back on', await pg.locator('#fastlive').count() == 1)
    check(f'{w}x{h}: no page errors', not errs, '; '.join(errs)); await ctx.close()

async def flow(b, w, h):
    try: await steps(b, w, h)
    except Exception as e: check(f'{w}x{h}: ran to the end', False, str(e)[:600])

async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--no-sandbox'])
        await asyncio.gather(*[flow(b, w, h) for w, h in ((412, 780), (360, 740), (412, 915))])
        await b.close()

subprocess.run(['npx', 'vite', 'build'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
srv = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, start_new_session=True)
try:
    time.sleep(2); asyncio.run(run())
finally:
    os.killpg(srv.pid, signal.SIGTERM)
print(f'{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)

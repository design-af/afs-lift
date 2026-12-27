#!/usr/bin/env python3
"""Headless checks for fasting (npm run test:fasting). Sample data only. SHOTS=<folder> saves screenshots."""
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

# a week of eating about 12:10 to 7:48 PM, one day with nothing logged, and two foods planned: one of them before tomorrow's window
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
    sheet = lambda: txt('#layer .sheet')
    strip = lambda: txt('.faststrip')
    back = lambda: pg.click('#layer [data-act=back]')
    await pg.click('[data-act=foodmenu]'); await T(); await pg.click('.modal [data-m=fasting]'); await T(); await shot('01-off')
    await pg.check('[data-chg=fastopt][data-k=on]'); await T()
    # yesterday opened at 12:10 PM, so its window ran out at 8:10 PM
    live = await txt('#fastlive'); check('on: the fast runs from when the window ran out', 'Fasting' in live and '2:09' in live.replace('\n', '') and '12:10' in live, live)
    await T(2200); check('the seconds run', await txt('#fastlive') != live)
    s = await sheet(); check('past fasts are averaged', 'averaged' in s and 'Not logged' in s, s[-700:]); await shot('02-fast')
    check('food planned in a fast is pointed out', '1 planned food falls in a fast' in s)
    await pg.click('[data-act=fastfit]'); await T(400); check('and moved into the window', 'planned food falls' not in await sheet()); await pg.click('#toast .tact'); await T(400); check('with undo', 'planned food falls' in await sheet())
    await pg.click('[data-act=fastset][data-k=down][data-v="0"]'); await T(400); check('the timer can count up', '13:50' in (await txt('#fastlive')).replace('\n', ''), await txt('#fastlive')); await shot('03-setup'); await pg.click('[data-act=fastset][data-k=down][data-v="1"]'); await T(300)
    await pg.fill('#fstart', '20:00'); await pg.press('#fstart', 'Tab'); await T(400); check('the start can be corrected', 'up 12:00' in await txt('#fastlive'), await txt('#fastlive'))
    await pg.fill('#fstart', '11:00'); await pg.press('#fstart', 'Tab'); await T(400); check('but not to before eating', 'opened' in await txt('#toast') and 'up 12:00' in await txt('#fastlive'), await txt('#toast'))
    await pg.fill('#fstart', '19:00'); await pg.press('#fstart', 'Tab'); await T(400); check('nor to before the last food', 'logged food at 7:48' in await txt('#toast') and 'up 12:00' in await txt('#fastlive'), await txt('#toast'))
    await back(); await T(); s = await strip(); check('the Macros tab says you are fasting', 'Fasting' in s and 'left, to 12:00' in s, s); check('with nothing to close', await pg.locator('.faststrip .go').count() == 0); await shot('04-strip')
    # logging in a fast asks first
    await pg.click('.ffoot [data-act=foodadd]:not([data-plan])'); await T(400); check('logging in a fast asks first', 'into your fast' in await txt('.modal')); await shot('05-ask'); await pg.click('.modal [data-m=no]'); await T(); check('and can be left', await pg.locator('#food-q').count() == 0)
    async def quick(k):
        await pg.click('.ffoot [data-act=foodadd]:not([data-plan])'); await T(400)
        if await pg.locator('.modal').count(): await pg.click('.modal [data-m=ok]'); await T(400)
        await pg.click('[data-t=quick]'); await T(); await pg.fill('#fq-kcal', str(k)); await pg.click('[data-act=foodquick]'); await T(); await pg.click('.ffoot [data-act=foodplate]'); await T(); await pg.click('.ffoot [data-act=foodlogplate]'); await T(400)
    await quick(5); check('a black coffee leaves it running', 'Fasting' in await strip(), await strip())
    await quick(600); s = await strip(); check('the first food opens 8 hours', 'Eating' in s and 'left, to 6:0' in s and 'Close the day' in s, s); await shot('06-eating')
    await pg.click('.ffoot [data-act=foodadd]:not([data-plan])'); await T(400); check('no question while eating', await pg.locator('.modal').count() == 0); await back(); await T()
    await pg.click('[data-act=fasting]'); await T(); await shot('07-eating-page'); await pg.fill('#fopen', '09:00'); await pg.press('#fopen', 'Tab'); await T(400); check('the first bite can be corrected', '5:00' in await txt('#fastlive'), await txt('#fastlive')); await back(); await T()
    await at(13); await T(1300); s = await strip(); check('it moves on by itself', '3h 59m left' in s or '4h left' in s, s)
    await pg.click('.faststrip .go'); await T(400); s = await strip(); check('closing the day starts the fast', 'Fasting' in s and 'left, to 5:0' in s and await pg.locator('.faststrip .go').count() == 0, s); check('and completes the day', 'Full day' in await txt('.npday')); await shot('08-closed')
    await pg.click('[data-act=fasting]'); await T(); await pg.click('[data-act=npday]:has-text("Open the day again")'); await T(400); check('it can be opened again', 'Eating' in await txt('#fastlive'), await txt('#fastlive')); await back(); await T()
    check('the button under the log closes it too', 'Close the day' in await txt('.npday')); await at(17, 1); await T(2500); s = await strip(); check('the window running out starts the fast too', 'Fasting' in s and 'to 9:00' in s, s)
    await pg.click('[data-act=foodday][data-d="1"]'); await T(); s = await strip(); check('tomorrow opens with its first planned food in reach', '3:00' in s and '11:00' in s, s); check('and which plan is outside it', 'before your window' in await txt('.scroll.food')); await shot('09-tomorrow')
    for _ in range(2): await pg.click('[data-act=foodday][data-d="-1"]'); await T()
    s = await strip(); check('yesterday shows what happened', 'Ate 12:10' in s and 'fasted' in s, s); await shot('10-yesterday')
    # off everywhere, from Settings
    await pg.click('[data-tab=more]'); await T(); await pg.click('button.listbtn:has-text("Settings")'); await T(300); await pg.evaluate("() => document.querySelectorAll('#layer details').forEach((d) => d.open = true)")
    await pg.uncheck('[data-chg=fastopt][data-k=on]'); await T(400); await pg.locator('#layer.open [data-act=back]').first.click(); await T(); await pg.click('[data-tab=food]'); await T(); check('it can be switched off in Settings', await pg.locator('.faststrip').count() == 0)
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

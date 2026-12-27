#!/usr/bin/env python3
"""Headless checks for the calendar's plan bar (npm run test:calendar). Sample program only. Build first.
SHOTS=<folder> also saves screenshots at three phone sizes."""
import asyncio, json, os, signal, socket, subprocess, sys, time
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

# the sample program is 2 weeks long; repeat them for 12
def twelve_weeks():
    d = json.loads((ROOT / 'scripts/fixtures/test-program.afs-program.json').read_text())
    d['weeks'] = [{**d['weeks'][i % 2], 'week': i + 1} for i in range(12)]
    d['program']['weeks'] = 12
    return json.dumps(d).encode()
PROGRAM = twelve_weeks()

async def steps(b, w, h):
    errs = []
    ctx = await b.new_context(viewport={'width': w, 'height': h}, timezone_id='America/New_York')
    pg = await ctx.new_page(); pg.set_default_timeout(6000)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    # a fixed day, so a whole month is ahead
    await pg.clock.install(time='2026-12-27T10:00:00-05:00')
    T = lambda ms=300: pg.wait_for_timeout(ms)
    ck = lambda name, ok, d='': check(f'{w}x{h} {name}', ok, d)
    async def shot(n):
        if SHOTS: await pg.screenshot(path=f'{SHOTS}/{n}-{w}x{h}.png')
    day = lambda d: pg.locator(f'.calgrid [data-date="{d}"]')
    n = lambda sel: pg.locator(sel).count()
    try:
        await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button')
        await pg.click('[data-tab=cal]'); await T()
        await pg.click('[data-act=calbuild]', force=True); await T()
        ck('without a program, Build out says to start one', 'program' in await pg.inner_text('#toast'))
        await pg.click('[data-tab=programs]'); await T(); await pg.click('[data-sheet=progimport]'); await T()
        await pg.set_input_files('#pi-file', {'name': 'p.json', 'mimeType': 'application/json', 'buffer': PROGRAM}); await T(2000)
        await pg.click('[data-act=doprogimport]'); await T(1500); await pg.click('[data-act=startprog]'); await T(500)
        for el in await pg.locator('#layer [data-nm]').all(): await el.fill('100x10')
        if await n('#layer [data-nm]'): await pg.click('[data-act=needmaxsave]'); await T(400)
        while await n('#layer.open [data-act=back]'): await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        await pg.click('[data-tab=cal]'); await T()
        ck('nothing is planned until it is built out', await n('.calgrid .day.plan') == 0)
        ck('push back waits for a plan', await pg.get_attribute('[data-act=calpush]', 'aria-disabled') == 'true')
        await shot('1-empty')

        await pg.click('[data-act=calbuild]'); await T()
        ck('every program day has its own rest', await n('.rprow') == 2)
        async def rest(i, want):  # set the rest days after program day i
            row = pg.locator('.rprow').nth(i)
            for _ in range(7): await row.locator('[data-by="-1"]').click()
            for _ in range(want): await row.locator('[data-by="1"]').click()
        await rest(0, 0); await rest(1, 1)
        say = await pg.inner_text('.pbsay')
        ck('starts the day after the selected day, a week is as long as its days', '8 workouts, 4 rest days' in say and 'Dec 28' in say and '3 days' in say, say)
        await shot('2-build')
        await pg.click('.modal [data-m=ok]'); await T(500)
        await pg.click('[data-act=month][data-d="1"]'); await T()
        kinds = lambda a, b: pg.evaluate("([a, b]) => [...document.querySelectorAll('.calgrid .day')].slice(a - 1, b).map((e) => e.classList.contains('plan') ? 'x' : e.classList.contains('rest') ? 'r' : '.').join('')", [a, b])
        k = await kinds(1, 10)
        ck('rest follows the second workout each time', k == 'xrxxrxxr..', k)
        await pg.click('[data-act=calbuild]'); await T()
        ck('building again carries on after the plan', 'Jan 9' in await pg.inner_text('.pbsay'), await pg.inner_text('.pbsay'))
        while await pg.input_value('#pb-n') != '1': await pg.click('[data-pb="-1"]')
        await pg.click('.modal [data-m=ok]'); await T(500)
        k = await kinds(1, 13)
        ck('and keeps what was planned', k == 'xrxxrxxrxxr..', k)

        await day('2027-01-03').click(); await T()
        first = await pg.locator('.calday h3').inner_text()
        ck('exercises are the last thing on the page', await pg.evaluate("(() => { const s = document.querySelector('#main .scroll').lastElementChild; return s.matches('.calday') && s.lastElementChild.matches('.caldex') && s.previousElementSibling.matches('.planbar'); })()"))
        ck('one row of buttons, none cut off', await pg.evaluate("[...document.querySelectorAll('.planbar button')].every((b, i, a) => b.offsetTop === a[0].offsetTop && b.scrollWidth <= b.clientWidth)"))
        await shot('3-day')
        await pg.click('[data-act=calpush]'); await T()
        await pg.click('[data-pb="1"]'); await pg.click('[data-pb="1"]')
        await shot('4-push')
        await pg.click('.modal [data-m=ok]'); await T(500)
        k = await kinds(1, 16)
        ck('push back 3: three more rest days, then the same workouts', k == 'xrrrrxxrxxrxxr..', k)
        await day('2027-01-06').click(); await T()
        ck('the workout moved with it', await pg.locator('.calday h3').inner_text() == first)
        await shot('5-pushed')
        await day('2027-01-03').click(); await T(); await pg.click('[data-act=calpull]'); await T()
        for _ in range(4): await pg.click('[data-pb="1"]')
        ck('pull in stops at the rest days there are', await pg.input_value('#pb-n') == '3', await pg.input_value('#pb-n'))
        await pg.click('.modal [data-m=ok]'); await T(500)
        k = await kinds(1, 13)
        ck('pull in 3 brings it back', k == 'xrxxrxxrxxr..', k)
        await pg.click('#toast .tact'); await T(500)
        k = await kinds(1, 16)
        ck('undo', k == 'xrrrrxxrxxrxxr..', k)
        # Rest and Delete: one tap on the selected day, with undo
        await day('2027-01-07').click(); await T(); await pg.click('[data-act=calrest]'); await T(500)
        k = await kinds(1, 17)
        ck('Rest makes room for a rest day', k == 'xrrrrxrxrxxrxxr..', k)
        ck('and shows as on', await pg.get_attribute('[data-act=calrest]', 'aria-pressed') == 'true')
        await shot('6-rest')
        await pg.click('[data-act=calrest]'); await T(500)
        k = await kinds(1, 16)
        ck('Rest again takes it off', k == 'xrrrrxxrxxrxxr..', k)
        await day('2027-01-07').click() if await pg.locator('.calgrid .day.sel[data-date="2027-01-07"]').count() == 0 else None
        await pg.click('[data-act=caldel]'); await T(500)
        k = await kinds(1, 16)
        ck('Delete empties the day and moves nothing', k == 'xrrrrx..xxrxxr..', k)
        ck('an empty day has nothing to delete', await pg.get_attribute('[data-act=caldel]', 'aria-disabled') == 'true')
        await shot('7-deleted')
        await pg.click('#toast .tact'); await T(500)
        k = await kinds(1, 16)
        ck('undo brings it back', k == 'xrrrrxxrxxrxxr..', k)
        await pg.click('[data-act=calbuild]'); await T(); await pg.click('.pbclear'); await T(500)
        ck('clear empties the coming days', await n('.calgrid .day.plan') == 0 and await n('.calgrid .day.rest') == 0)
        await pg.click('[data-tab=home]'); await T()
        ck('Home still shows what is up next', 'UP NEXT' in await pg.inner_text('.hcard'))
        ck('no page errors', not errs, '; '.join(errs))
    except Exception as e:
        ck('ran to the end', False, str(e)[:300])
    await ctx.close()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--no-sandbox'])
        await asyncio.gather(*(steps(b, w, h) for w, h in ((412, 780), (360, 740), (412, 915))))
        await b.close()

srv = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, preexec_fn=os.setsid)
try:
    for _ in range(60):  # wait for the server, however busy the machine is
        try: socket.create_connection(('localhost', PORT), 1).close(); break
        except OSError: time.sleep(.5)
    asyncio.run(main())
finally:
    os.killpg(srv.pid, signal.SIGTERM)
print(f'calendar checks: {sum(results)}/{len(results)}')
sys.exit(0 if all(results) else 1)

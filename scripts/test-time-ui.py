#!/usr/bin/env python3
"""Headless checks for moving unfinished exercises and the workout time sheet (npm run test:time). Sample data only.
SHOTS=<folder> also saves screenshots."""
import asyncio, os, re, signal, subprocess, sys, time
from datetime import datetime
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 4205
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
SHOTS = os.environ.get('SHOTS')
results = []

def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail != '' and not ok else ''))

Y, D, N = '2027-01-05', '2027-01-06', '2027-01-07'
ms = lambda d, hm: int(datetime.fromisoformat(f'{d}T{hm}:00').timestamp() * 1000)
NAMES = {'a': 'Bench Press', 'b': 'Barbell Row', 'c': 'Hammer Curl'}
def st(id, date, i, done, at=None, dy=0): return {'id': id, 'date': date, 'exerciseId': id[0], 'kg': 60, 'reps': 8, 'tkg': 60, 'treps': 8, 't': i, 'done': done, 'prog': 'p1', 'run': 'r1', 'wk': 1, 'dy': dy, 'item': f'{id[0]}{dy}', **({'at': at} if at else {})}
HALF = [st('a1', Y, 1, True, ms(Y, '09:30')), st('a2', Y, 2, True, ms(Y, '09:35')), st('b1', Y, 3, True, ms(Y, '09:40')), st('b2', Y, 4, False), st('c1', Y, 5, False), st('c2', Y, 6, False)]
YREC = {'id': 'w|' + Y, 'start': ms(Y, '09:28'), 'end': ms(Y, '10:30')}
DATA = {'exercises': [{'id': k, 'name': n, 'type': 'weight_reps', 'max1rm': 90, 'maxDate': '2026-12-30', 'categoryId': 'c1', 'muscles': {'primary': ['chest'], 'secondary': []}} for k, n in NAMES.items()],
        'categories': [{'id': 'c1', 'name': 'Chest', 'color': '#ff7a33'}], 'measures': [],
        'programs': [{'id': 'p1', 'name': 'Test block', 'weeks': 6, 'deloadWeeks': [], 'history': [], 'restAfter': [0, 0], 'run': {'id': 'r1', 'start': Y, 'skipped': [], 'ended': None},
                      'days': [{'id': f'd{d}', 'name': n, 'notes': '', 'items': [{'id': f'{k}{d}', 'exerciseId': k, 'sets': 2, 'reps': 8, 'mode': 'weight', 'rule': 'linear', 'startKg': 60} for k in NAMES]} for d, n in enumerate(('Upper', 'Lower'))]}]}
SETTINGS = {'homeTab': True, 'muscleModel': 4, 'dosesFixed': True, 'suppsSorted': True, 'unit': 'lb', 'fbSurvey': False, 'wview': 'list'}
SEED = """async ({ data, settings }) => {
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const names = [...db.objectStoreNames], tx = db.transaction(names, 'readwrite');
  for (const c of names) tx.objectStore(c).clear();
  for (const [c, l] of Object.entries(data)) for (const o of l) tx.objectStore(c).put(o);
  tx.objectStore('kv').put(settings, 'settings');
  await new Promise((r) => { tx.oncomplete = r; }); db.close();
}"""
ALL = """(c) => new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => { const g = q.result.transaction(c).objectStore(c).getAll(); g.onsuccess = () => { r(g.result); q.result.close(); }; }; })"""
secs = lambda t: sum(int(x) * 60 ** i for i, x in enumerate(reversed(re.search(r'[\d:]+', t)[0].split(':'))))

class App:
    def __init__(self, b, errs): self.b, self.errs = b, errs
    async def open(self, sets=HALF, notes=(YREC,), size=(412, 780), **settings):
        self.pg = pg = await (await self.b.new_context(viewport={'width': size[0], 'height': size[1]})).new_page()
        pg.set_default_timeout(6000)
        pg.on('pageerror', lambda e: self.errs.append(str(e)))
        await pg.clock.install(time=ms(D, '09:30') / 1000)
        await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button', timeout=15000)
        await pg.evaluate(SEED, {'data': {**DATA, 'sets': list(sets), 'notes': list(notes)}, 'settings': {**SETTINGS, **settings}})
        await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.click('[data-tab=log]'); await self.T()
        return pg
    async def T(self, m=300): await asyncio.sleep(m / 1000)
    async def go(self, sel, m=350): await self.pg.click(sel); await self.T(m)
    async def head(self): return re.sub(r'\s+', ' ', await self.pg.inner_text('.wbar'))
    async def rec(self, d=D): return next((n for n in await self.pg.evaluate(ALL, 'notes') if n['id'] == 'w|' + d), {})
    async def on(self, d): return sorted(s['id'] for s in await self.pg.evaluate(ALL, 'sets') if s['date'] == d)
    async def shot(self, n):
        if SHOTS: await self.pg.screenshot(path=f'{SHOTS}/{n}.png')
    async def time(self, **f):
        await self.go('[data-act=wtime]')
        for k, v in f.items(): await self.pg.fill('#wt-' + k, v)
        await self.go('[data-act=wtsave]')

async def cards(a):
    pg = await a.open(); await a.shot('today')
    t = await pg.inner_text('.carry.left')
    check("today offers what's left from yesterday", 'YESTERDAY · 3 SETS LEFT' in t and 'Barbell Row, Hammer Curl' in t and 'Bench' not in t, t)
    await a.go('.daybar [data-act=day][data-d="-1"]'); await a.shot('yesterday')
    check('the day itself says it is not finished', 'NOT FINISHED' in await pg.inner_text('.carry.left'))
    await a.go('[data-act=leftgo]'); await a.shot('moved')
    check('one tap moves it to today', await a.on(D) == ['b2', 'c1', 'c2'] and await a.on(Y) == ['a1', 'a2', 'b1'], await a.on(D))
    check("without yesterday's time", '—' in await a.head() and not await a.rec() and (await a.rec(Y))['end'] == YREC['end'], await a.head())
    await a.go('#toast .tact'); check('undo puts it back', await a.on(D) == [] and 'YESTERDAY' in (await a.head()).upper(), await a.head())
    await a.go('.wbar [data-act=day][data-d="1"]'); await a.go('[data-act=leftgo]')
    await pg.locator('#main [data-act=wcheck]').first.click(); await a.T(500)
    check('the clock starts with the first set', secs((await a.head()).split('Upper')[1]) < 60, await a.head())
    await a.go('.wbar [data-act=day][data-d="-1"]')
    check('yesterday says where the rest went', 'moved to' in await pg.inner_text('.movedout') and 'done' in await pg.inner_text('.movedout'), await pg.inner_text('.movedout'))

async def choosing(a):
    pg = await a.open(); await a.go('.carry.left .carrywhat'); await a.shot('sheet')
    t = await pg.inner_text('#layer')
    check('tapping the names opens the choice: only what is left, today picked', await pg.locator('[data-chg=copypick]').count() == 2 and '1 set left' in t and await pg.input_value('#cp-to') == D, t)
    await a.go('[data-act=copyopen][data-v=""]'); check('or everything', await pg.locator('[data-chg=copypick]').count() == 3)
    await a.go('[data-act=copyopen][data-v="1"]'); await pg.uncheck('[data-chg=copypick][data-id=b]'); await a.T()
    await a.go('[data-act=copyday]:has-text("Tomorrow")'); await a.go('[data-act=copydo]')
    check('one exercise to tomorrow', await a.on(N) == ['c1', 'c2'] and 'b2' in await a.on(Y), await a.on(N))
    pg = await a.open(); await a.go('[data-act=leftdrop]'); check('leaving it there takes the card away', await pg.locator('.carry.left').count() == 0 and len(await a.on(Y)) == 6)
    await a.go('.daybar [data-act=day][data-d="-1"]')
    await pg.locator('.wex:has-text("Hammer Curl") .wexh [data-act=wcollapse]').click(); await a.T() # (a finished workout is folded)
    await pg.locator('.wex:has-text("Hammer Curl") [data-act=wmenu]').click(); await a.T(); await a.go('.asrow[data-k=move]')
    check("an exercise's own menu moves it", await pg.locator('[data-chg=copypick]:checked').count() == 1 and await pg.input_value('#cp-to') == D)
    await a.go('[data-act=copydo]'); check('to today', await a.on(D) == ['c1', 'c2'])

async def everything(a):
    for k, rec in {'running': {**YREC, 'end': None}, 'finished': YREC}.items():
        pg = await a.open(notes=[rec]); await a.go('.carry.left .carrywhat'); await a.go('[data-act=copyopen][data-v=""]'); await a.go('[data-act=copydo]')
        check(f"moving a whole {k} workout leaves its time behind", '—' in await a.head() and 'Finish' in await a.head() and len(await a.on(D)) == 6, await a.head())

async def repair(a):
    moved = [{**s, 'date': D} for s in HALF]
    for k, rec in {'running': {**YREC, 'id': 'w|' + D, 'end': None}, 'finished': {**YREC, 'id': 'w|' + D}, 'edited': {**YREC, 'id': 'w|' + D, 'start': ms(Y, '09:38'), 'end': None}}.items():
        pg = await a.open(sets=moved, notes=[rec])
        check(f"a day already carrying yesterday's {k} time drops it", '—' in await a.head(), await a.head())
        await pg.locator('#main [data-act=wcheck][data-id=b2]').click(); await a.T(500)
        r = await a.rec(); check('and starts fresh with the next set', r.get('start', 0) >= ms(D, '09:30') and not r.get('end'), r)

async def sheet(a):
    today = [st('a1', D, 1, True, ms(D, '09:05')), st('a2', D, 2, False)]
    rec = {'id': 'w|' + D, 'start': ms(D, '09:00')}
    pg = await a.open(sets=today, notes=[rec]); await a.go('[data-act=wtime]'); await a.shot('time'); await a.go('[data-act=wtsave]')
    check('Done without a change keeps the clock', (await a.rec())['start'] == rec['start'], await a.rec())
    await a.time(start='09:15'); check('the start time sticks', (await a.rec())['start'] == ms(D, '09:15') and 890 < secs((await a.head()).split('Upper')[1]) < 960, await a.head())
    await a.time(h='0', m='40'); check('so does the duration', 2395 < secs((await a.head()).split('Upper')[1]) < 2430, await a.head())
    await a.time(h='0', m='0'); check('and a duration of 0', secs((await a.head()).split('Upper')[1]) < 15, await a.head())
    await a.time(start='09:00', h='0', m='20'); r = await a.rec()
    check('both: the difference counts as paused', r['start'] == rec['start'] and 1195 < secs((await a.head()).split('Upper')[1]) < 1230 and r['pausedMs'] > 590000, r)
    await a.time(start='11:00'); check("a start later than now isn't taken", 'later than now' in await pg.inner_text('#toast') and (await a.rec())['start'] == rec['start'])
    await a.go('[data-act=back]'); check('and back still leaves', await pg.locator('#wt-big').count() == 0 and (await a.rec())['start'] == rec['start'])
    await a.go('[data-act=wtime]'); before = await a.rec(); await a.go('[data-act=wtzero]')
    check('restart from 0:00', secs(await pg.inner_text('#wt-big')) < 10 and len(await a.on(D)) == 2, await pg.inner_text('#wt-big'))
    await a.go('#toast .tact'); check('with undo', await a.rec() == before, await a.rec()); await a.go('[data-act=wtsave]')
    # finished today, and past days
    pg = await a.open(sets=today, notes=[{**rec, 'end': ms(D, '09:20')}])
    await a.time(h='0', m='25'); r = await a.rec(); check('a finished workout: the duration moves its end', (r['start'], r['end']) == (rec['start'], ms(D, '09:25')), r)
    await a.time(start='08:50'); r = await a.rec(); check('and the start keeps its length', (r['start'], r['end']) == (ms(D, '08:50'), ms(D, '09:15')), r)
    await a.go('[data-act=wtime]'); await a.go('[data-act=wtzero]'); await a.go('[data-act=wtsave]'); check('restart reopens it', 'Finish' in await a.head() and not (await a.rec()).get('end'))
    pg = await a.open(notes=[{**YREC, 'end': None}]); await a.go('.daybar [data-act=day][data-d="-1"]'); await a.go('[data-act=wtime]')
    t = await pg.inner_text('#layer'); check('a past day never finished stops at its last set', secs(await pg.inner_text('#wt-big')) == 13 * 60 and 'Not finished' in t, t[:80])
    await pg.fill('#wt-m', '50'); await a.go('[data-act=wtsave]'); check('giving it a duration finishes it', 'Done · 50 min' in await a.head(), await a.head())
    pg = await a.open(sets=[{k: v for k, v in s.items() if k != 'at'} for s in HALF], notes=[]); await a.go('.daybar [data-act=day][data-d="-1"]')
    await a.time(start='07:00', h='1', m='5'); r = await a.rec(Y); check('a past day without a time can be given one', (r['start'], r['end']) == (ms(Y, '07:00'), ms(Y, '08:05')), r)

async def screens(a):
    for w, h in ((412, 780), (360, 740), (412, 915)):
        for v in ('list', 'focus'):
            pg = await a.open(size=(w, h), wview=v); await a.shot(f'new-{w}x{h}')
            bad = '() => { const s = document.querySelector("#main .scroll, #main .wfocus"); return [document.documentElement.scrollWidth - innerWidth, s ? s.scrollWidth - s.clientWidth : 0]; }'
            o = await pg.evaluate(bad); check(f'today fits {w} wide ({v})', max(o) <= 0, o)
            await a.go('.daybar [data-act=day][data-d="-1"]'); await a.shot(f'left-{v}-{w}x{h}')
            o = await pg.evaluate(bad); check(f'the unfinished day fits {w} wide ({v})', max(o) <= 0, o)

async def usual(a):
    def past(d, dy, mins, n=2): return [st(f'{k}{d}{i}', d, i, True, ms(d, '09:05'), dy) for k in 'abc' for i in range(n)], {'id': 'w|' + d, 'start': ms(d, '09:00'), 'end': ms(d, '09:00') + mins * 60000}
    def mix(*l): return {'sets': [s for x in l for s in x[0]], 'notes': [x[1] for x in l]}
    async def says(**k):
        pg = await a.open(**k); return re.sub(r'\s+', ' ', await pg.inner_text('.plan .pstats'))
    up, up2, low = past('2026-12-20', 0, 30), past('2026-12-27', 0, 20), past('2027-01-03', 1, 34)
    # week 1 day 2 is up next: only the other day has been done, then this one too
    for l in (up, up2, low): l[0][:] = [{**s, 'run': 'r0'} for s in l[0]]
    t = await says(sets=[], notes=[]); check('no workouts yet: only the plan', re.fullmatch(r'~\d+ min sets \+ rest 6 sets', t), t)
    t = await says(**mix(low)); check('this day never done: your average workout', t.startswith('34 min avg workout ~'), t)
    t = await says(**mix(up, low)); check('done once: last time', t.startswith('30 min last time ~'), t)
    for w, h in ((412, 780), (360, 740), (412, 915)):
        t = await says(size=(w, h), **mix(up, up2, low)); await a.shot(f'usual-{w}x{h}')
        o = await a.pg.evaluate("() => [document.querySelector('.plan .pstats').offsetHeight, document.documentElement.scrollWidth - innerWidth]")
        check(f'this day\'s own average, on one line ({w}x{h})', t.startswith('25 min on average ~') and o[0] < 30 and o[1] <= 0, [t, o])

    # one exercise skipped in an earlier workout, then one in the workout set up for yesterday
    less = ([s for s in up2[0] if s['exerciseId'] != 'c'], up2[1]); t = await says(**mix(up, less)); check('a skipped exercise is added back at that pace', t.startswith('30 min on average ~'), t)
    wait = [{**s, 'done': False, 'at': None, **({'skipped': True, 'carry': True} if s['exerciseId'] == 'c' else {})} for s in past(Y, 0, 30)[0]]
    m = mix(up, low); t = await says(sets=m['sets'] + wait, notes=m['notes']); await a.shot('usual-skipped')
    check('skipped in the workout ahead: a shorter time and fewer sets', t.startswith('20 min at your pace ~10 min') and t.endswith(' 4 sets'), t)
    check('and its exercise says so', 'Skipped' in await a.pg.inner_text('.plan .pcell:has-text("Hammer Curl")'))

async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--no-sandbox'])
        async def one(fn):
            errs = []
            try: await fn(App(b, errs))
            except Exception as e: check(f'{fn.__name__}: ran to the end', False, f'{str(e)[:600]} {errs}')
            check(f'{fn.__name__}: no page errors', not errs, '; '.join(errs))
        await asyncio.gather(*[one(f) for f in (cards, choosing, everything, repair, sheet, screens, usual)])
        await b.close()

subprocess.run(['npx', 'vite', 'build'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
srv = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, start_new_session=True)
try:
    time.sleep(2); asyncio.run(run())
finally:
    os.killpg(srv.pid, signal.SIGTERM)
print(f'{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)

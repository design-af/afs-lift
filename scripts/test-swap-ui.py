#!/usr/bin/env python3
"""Headless checks for swapping an exercise mid-workout (npm run test:swap). Sample data only.
SHOTS=<folder> also saves screenshots."""
import asyncio, os, re, signal, subprocess, sys, time
from datetime import datetime
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 4211
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
SHOTS = os.environ.get('SHOTS')
results = []

def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail != '' and not ok else ''))

D = '2027-01-06'
ms = lambda hm: int(datetime.fromisoformat(f'{D}T{hm}:00').timestamp() * 1000)
NAMES = {'a': ('One-Arm Lat Pulldown', 90), 'b': ('Hammer Curl', 50), 'd': ('Pulldown Machine', 0)}
def st(id, i, done=False, tag=True): return {'id': id, 'date': D, 'exerciseId': id[0], 'kg': 30, 'reps': 10, 'tkg': 30, 'treps': 10, 't': i, 'done': done, **({'prog': 'p1', 'run': 'r1', 'wk': 1, 'dy': 0, 'item': id[0] + '0'} if tag else {}), **({'at': ms('09:10') + i} if done else {})}
day = lambda done, tag=True: [st(f'a{i}', i, i <= done, tag) for i in (1, 2, 3)] + [st('b1', 8, tag=tag), st('b2', 9, tag=tag)]
DATA = {'exercises': [{'id': k, 'name': n, 'type': 'weight_reps', **({'max1rm': m * .45359237, 'maxDate': '2026-12-30'} if m else {}), 'categoryId': 'c1', 'muscles': {'primary': ['lats'], 'secondary': []}} for k, (n, m) in NAMES.items()],
        'categories': [{'id': 'c1', 'name': 'Back', 'color': '#ff7a33'}], 'measures': [], 'notes': [{'id': 'w|' + D, 'start': ms('09:00')}],
        'programs': [{'id': 'p1', 'name': 'Test block', 'weeks': 6, 'deloadWeeks': [], 'history': [], 'run': {'id': 'r1', 'start': D, 'skipped': [], 'ended': None},
                      'days': [{'id': 'd0', 'name': 'Pull', 'notes': '', 'items': [{'id': f'{k}0', 'exerciseId': k, 'sets': n, 'reps': 10, 'mode': 'weight', 'rule': 'linear', 'note': 'One side at a time' if k == 'a' else ''} for k, n in (('a', 3), ('b', 2))]}]}]}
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

class App:
    def __init__(self, b, errs): self.b, self.errs = b, errs
    async def open(self, sets, size=(412, 780), **settings):
        self.pg = pg = await (await self.b.new_context(viewport={'width': size[0], 'height': size[1]})).new_page()
        pg.set_default_timeout(6000)
        pg.on('pageerror', lambda e: self.errs.append(str(e)))
        await pg.clock.install(time=ms('09:16') / 1000)
        await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button', timeout=15000)
        await pg.evaluate(SEED, {'data': {**DATA, 'sets': sets}, 'settings': {**SETTINGS, **settings}})
        await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.click('[data-tab=log]'); await self.T()
        return pg
    async def T(self, m=350): await asyncio.sleep(m / 1000)
    async def sets(self, ex): return sorted((s for s in await self.pg.evaluate(ALL, 'sets') if s['exerciseId'] == ex), key=lambda s: s['t'])
    async def shot(self, n):
        if SHOTS: await self.pg.screenshot(path=f'{SHOTS}/{n}.png')
    async def pick(self, frm, to):
        b = self.pg.locator(f'[data-act=wswap][data-id={frm}]')
        if not await b.count(): await self.pg.click(f'[data-act=wcollapse][data-id={frm}]'); await self.T()
        await b.first.click(); await self.T()
        self.title = await self.pg.inner_text('#layer header')
        await self.pg.fill('#pick-q', NAMES[to][0]); await self.T()
        await self.pg.click(f'#pick-list [data-act=pick][data-id={to}]'); await self.T()
    async def choose(self, m): await self.pg.click(f'.modal [data-m={m}]'); await self.T(500)
fits = '() => { const b = document.querySelector(".modal-box"); const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && b.scrollWidth <= b.clientWidth; }'

async def partway(a):
    for size in ((412, 780), (360, 740)):
        pg = await a.open(day(1), size=size); await a.pick('a', 'd')
        q = await pg.inner_text('.modal'); await a.shot(f'ask-{size[0]}')
        check(f'the picker says what is being swapped ({size[0]})', 'one-arm lat pulldown' in a.title.lower(), a.title)
        check(f'the question says what stays, what moves and the weight ({size[0]})', 'Your 1 logged set stays' in q and 'The 2 left become Pulldown Machine, right after it' in q and '85 lb × 10' in q and 'estimated from your One-Arm' in q, q)
        check(f'and fits ({size[0]})', await pg.evaluate(fits))
    await a.choose('once'); await a.shot('once')
    t = await pg.inner_text('#wx-d')
    check('the sets left are there with weights', len(await a.sets('d')) == 2 and all(s['kg'] > 0 for s in await a.sets('d')), await a.sets('d'))
    check('it says what it stands in for, and that the weight is an estimate', 'Instead of One-Arm Lat Pulldown · just today' in t and 'Estimated from your' in t, t)
    check("without the old exercise's cue", 'One side at a time' not in t)
    check('the one before folds away', await pg.locator('#wx-a [data-act=wcheck]').count() == 0)
    await pg.click('#toast .tact'); await a.T(500)
    check('undo puts it back', len(await a.sets('a')) == 3 and not await a.sets('d') and await pg.locator('#wx-d').count() == 0)
    pg = await a.open(day(1), wview='focus'); await a.pick('a', 'd'); await a.choose('program'); await a.shot('focus')
    t = await pg.inner_text('.wfocus')
    check('focus view lands on the new exercise', 'pulldown machine' in (await pg.inner_text('.fex.active .wname')).lower() and await pg.locator('.fcard .flog').count() == 1, t)

async def all_logged(a):
    pg = await a.open(day(3)); await a.pick('a', 'd'); q = await pg.inner_text('.modal')
    check('with every set logged it says the new one is added', 'comes right after it, with all its sets to do' in q, q)
    await a.choose('program'); await a.shot('all')
    s = await a.sets('d'); p = (await pg.evaluate(ALL, 'programs'))[0]
    check('and its sets are there, with weights', len(s) == 3 and all(x['kg'] > 0 and not x['done'] for x in s) and len(await a.sets('a')) == 3, s)
    check('and the program is changed', p['days'][0]['items'][0]['exerciseId'] == 'd')
    await pg.locator('#wx-d [data-act=wcheck]').first.click(); await a.T(500)
    check('and they log as usual', sum(x['done'] for x in await a.sets('d')) == 1)
    await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.click('[data-tab=log]'); await a.T()
    check('and stay after a restart', len(await a.sets('d')) == 3)
    await a.pick('d', 'a'); await a.choose('program'); check('swapping again works', len([x for x in await a.sets('a') if not x['done']]) == 2, await a.sets('a'))

async def replaces(a):
    pg = await a.open(day(0)); await a.pick('a', 'd'); q = await pg.inner_text('.modal')
    check('with nothing logged it takes its place', 'takes its place, with all 3 sets' in q and await pg.locator('.swaplog').count() == 0, q)
    await a.choose('program'); await a.shot('replaced')
    names = [x.lower() for x in await pg.locator('#main .wname').all_inner_texts()]
    check('and the old one is gone', names == ['pulldown machine', 'hammer curl'], names)
    pg = await a.open(day(2)); await a.pick('a', 'd'); await pg.click('[data-lg=move]'); q = await pg.inner_text('.modal')
    await a.shot('ask-move'); check('logged sets can come along', 'Pulldown Machine replaces One-Arm' in q and 'with 1 left to do' in q and await pg.evaluate(fits), q)
    await a.choose('program'); names = [x.lower() for x in await pg.locator('#main .wname').all_inner_texts()]
    check('then nothing of the old one is left', names == ['pulldown machine', 'hammer curl'] and len(await a.sets('d')) == 3 and not await a.sets('a'), names)

async def free(a):
    pg = await a.open(day(1, False)); await a.pick('a', 'd')
    check('outside a program it only asks about the logged set', await pg.locator('.modal [data-m=program]').count() == 0 and await pg.locator('.swaplog').count() == 1); await a.choose('once')
    s = await a.sets('d'); check("and the weight is the new exercise's", len(s) == 2 and all(35 < x['kg'] < 50 for x in s), s)

async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--no-sandbox'])
        async def one(fn):
            errs = []
            try: await fn(App(b, errs))
            except Exception as e: check(f'{fn.__name__}: ran to the end', False, f'{str(e)[:600]} {errs}')
            check(f'{fn.__name__}: no page errors', not errs, '; '.join(errs))
        await asyncio.gather(*[one(f) for f in (partway, all_logged, replaces, free)])
        await b.close()

subprocess.run(['npx', 'vite', 'build'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
srv = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, start_new_session=True)
try:
    time.sleep(2); asyncio.run(run())
finally:
    os.killpg(srv.pid, signal.SIGTERM)
print(f'{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)

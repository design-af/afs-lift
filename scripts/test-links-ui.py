#!/usr/bin/env python3
"""Headless checks that the app's parts agree with each other (npm run test:links): calendar plan, workout, food targets,
fasting, supplements, body weight, backups and the widgets. The phone's side is a stand-in that records what the app
hands over. Sample data only."""
import asyncio, datetime, json, os, signal, sqlite3, subprocess, sys, tempfile, time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 4203
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
results = []

def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail != '' and not ok else ''))

D = '2027-01-06'  # a Wednesday
day = lambda n: f'2027-01-{6 + n:02d}'
SETS = lambda date, wk, dy, done: [{'id': f's{date}{i}', 'date': date, 'exerciseId': 'bp', 'kg': 60, 'reps': 8, 'tkg': 60, 'treps': 8, 't': i, 'done': done, 'prog': 'p1', 'run': 'r1', 'wk': wk, 'dy': dy, 'item': f'it{dy}'} for i in range(3)]
PROGRAM = {'id': 'p1', 'name': 'Test block', 'weeks': 6, 'deloadWeeks': [], 'history': [], 'restAfter': [1, 1], 'run': {'id': 'r1', 'start': '2027-01-01', 'skipped': [], 'ended': None},
           'days': [{'id': f'd{i}', 'name': n, 'notes': '', 'items': [{'id': f'it{i}', 'exerciseId': 'bp', 'sets': 3, 'reps': 8, 'mode': 'weight', 'rule': 'linear', 'startKg': 60}]} for i, n in enumerate(('Upper', 'Lower'))]}
BASE = {'exercises': [{'id': 'bp', 'name': 'Bench Press', 'type': 'weight_reps', 'max1rm': 90, 'maxDate': '2026-12-30', 'categoryId': 'c1', 'muscles': {'primary': ['chest'], 'secondary': []}}], 'categories': [{'id': 'c1', 'name': 'Chest', 'color': '#ff7a33'}], 'measures': [{'id': 'bodyweight', 'name': 'Body weight', 'unit': 'weight', 'order': 0}], 'programs': [PROGRAM]}
SETTINGS = {'homeTab': True, 'muscleModel': 4, 'dosesFixed': True, 'suppsSorted': True, 'unit': 'lb', 'fbSurvey': False, 'foodTargets': [{'from': '2026-01-01', 'kcal': 2200, 'p': 160, 'c': 220, 'f': 70, 'shift': 300, 'days': 3}]}
WHEY = {'id': 'whey', 'name': 'Whey', 'brand': '', 'dose': '1 scoop', 'n': {'kcal': 120, 'p': 24, 'c': 3, 'f': 1.5}, 'days': [], 'at': None, 'order': 1}
PRE = {'id': 'pre', 'name': 'Pre-workout', 'brand': '', 'dose': '1 scoop', 'n': {'kcal': 10, 'c': 2, 'caf': 200}, 'days': [], 'at': None, 'order': 2}
FOOD = lambda id, date, minute, kcal=600, **x: {'id': id, 'date': date, 'min': minute, 'i': minute, 'food': {'ref': 'my:x', 'name': 'Rice bowl', 'brand': '', 'base': 1, 'n': {'kcal': kcal, 'p': 40, 'c': 60, 'f': 20}, 'sv': []}, 'qty': 1, 'u': 'serving', **x}

SEED = """async ({ data, settings }) => {
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const names = [...db.objectStoreNames], tx = db.transaction(names, 'readwrite');
  for (const c of names) tx.objectStore(c).clear();
  for (const [c, l] of Object.entries(data)) for (const o of l) tx.objectStore(c).put(o);
  tx.objectStore('kv').put(settings, 'settings');
  await new Promise((r) => { tx.oncomplete = r; }); db.close();
}"""
DUMP = """async () => {
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const out = {}, all = (s) => new Promise((r) => { const q = s.getAll(); q.onsuccess = () => r(q.result); });
  for (const c of [...db.objectStoreNames].filter((c) => c !== 'kv')) out[c] = await all(db.transaction(c).objectStore(c));
  out.settings = await new Promise((r) => { const q = db.transaction('kv').objectStore('kv').get('settings'); q.onsuccess = () => r(q.result); });
  db.close(); return out;
}"""
# the phone: keeps what the app sends its widgets and reminders, and hands back taps
PHONE = """(() => {
  const p = (window.phone = { widget: null, taps: '{}', go: '', notes: {}, on: {} });
  const none = async () => ({}), plugins = {
    WidgetData: { update: async ({ json }) => { p.widget = JSON.parse(json); }, taps: async () => ({ taps: p.taps }), clearTaps: async ({ taps }) => { if (taps === p.taps) p.taps = '{}'; }, takeGo: async () => { const go = p.go; p.go = ''; return { go }; } },
    App: { minimizeApp: none, getInfo: async () => ({ build: '1', version: '1' }) },
    LocalNotifications: { checkPermissions: async () => ({ display: 'granted' }), requestPermissions: async () => ({ display: 'granted' }), createChannel: none, cancel: async ({ notifications }) => { for (const n of notifications) delete p.notes[n.id]; }, schedule: async ({ notifications }) => { for (const n of notifications) p.notes[n.id] = { ...n, at: +n.schedule.at }; } },
    WorkoutTimers: { showWorkout: async (o) => { p.live = o; }, clearWorkout: none, showRest: async (o) => { p.rest = o; }, clearRest: async () => { p.rest = null; }, restOverText: async ({ id, text }) => { if (p.notes[id]) p.notes[id].body = text; }, takePending: async () => ({ ids: [] }), keepScreenOn: none },
    WorkoutHealth: { hasPermission: none, requestPermission: none, readStats: async () => window.watchSaw || {}, saveWorkout: none }, Barcode: { scan: none }, LabelText: { read: async ({ data }) => { p.pic = data.slice(0, 4); return { lines: p.lines || [] }; } }, Haptics: { impact: none, vibrate: none }, Share: { share: none }, Browser: { open: none },
    Filesystem: { readdir: async () => ({ files: [] }), writeFile: async () => ({ uri: '' }), readFile: async () => { throw new Error('none'); }, stat: async () => { throw new Error('none'); }, deleteFile: none, mkdir: none, getUri: async () => ({ uri: '' }) },
  };
  // what Capacitor puts in the page on Android
  window.androidBridge = {};
  window.Capacitor = {
    PluginHeaders: Object.entries(plugins).map(([name, o]) => ({ name, methods: [...Object.keys(o).map((m) => ({ name: m, rtype: 'promise' })), { name: 'addListener', rtype: 'callback' }, { name: 'removeListener' }] })),
    nativePromise: (name, m, o) => plugins[name][m](o || {}),
    nativeCallback: async (name, m, { eventName }, fn) => { const was = p.on[eventName]; p.on[eventName] = was ? (x) => { was(x); fn(x); } : fn; return eventName; },
  };
})()"""

async def page(b, errs, data, settings=None, phone=False, at=f'{D}T10:00:00'):
    ctx = await b.new_context(viewport={'width': 412, 'height': 780}, timezone_id='America/New_York')
    pg = await ctx.new_page(); pg.set_default_timeout(5000); pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.clock.install(time=f'{at}-05:00')
    await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button')
    await pg.evaluate(SEED, {'data': {**BASE, **data}, 'settings': {**SETTINGS, **(settings or {})}})
    if phone: await pg.add_init_script(PHONE)
    await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.wait_for_timeout(300)
    return pg

async def back(pg):
    while await pg.locator('#layer.open [data-act=back]').count(): await pg.locator('#layer.open [data-act=back]').first.click(); await pg.wait_for_timeout(120)
async def tab(pg, t): await back(pg); await pg.click(f'#nav [data-tab={t}]'); await pg.wait_for_timeout(200)
widget = lambda pg: pg.evaluate('() => window.__afsQuick.widgetData()')

# hours that have passed start folded: open them all
async def unfold(pg):
    while await pg.locator('.fh.shut').count(): await pg.locator('.fh.shut').first.click(); await pg.wait_for_timeout(100)

async def planning(b, errs):
    pg = await page(b, errs, {}); T = pg.wait_for_timeout
    f = (await widget(pg))['food']; check('nothing planned: every day ahead is a rest day for food', len({f[day(n)]['t']['kcal'] for n in range(1, 7)}) == 1, {k: v['t']['kcal'] for k, v in f.items()})
    low = f[day(1)]['t']['kcal']
    await tab(pg, 'cal'); await pg.click(f'[data-date="{day(-1)}"]'); await T(150); await pg.click('[data-act=calbuild]'); await T(200); await pg.click('.modal [data-m=ok]'); await T(300)
    w = await widget(pg); plan = [d for d, v in w['bar']['dots'].items() if v == 'plan' and D <= d <= day(6)]
    check('building the calendar plans every other day', plan == [day(0), day(2), day(4), day(6)], plan)
    check('planned workouts count as training days for food', {d for d, v in w['food'].items() if v['t']['kcal'] == 2500} == set(plan) and w['food'][day(1)]['t']['kcal'] == low, {k: v['t']['kcal'] for k, v in w['food'].items()})
    check('the bar says what today is', w['bar']['days'][D]['k'] == 'TODAY' and 'Upper' in w['bar']['days'][D]['t'], w['bar']['days'][D])
    await tab(pg, 'food'); check('the Macros day says so too', 'training day' in (await pg.inner_text('.daybar')).lower())
    await tab(pg, 'cal'); await pg.click(f'[data-date="{D}"]'); await T(150); await pg.click('[data-act=calrest]'); await T(300)
    w = await widget(pg); check('a rest day moves the workout, the food target and the widget together', w['food'][D]['t']['kcal'] == low and w['food'][day(1)]['t']['kcal'] == 2500 and w['bar']['days'][D]['k'] == 'REST DAY', w['bar']['days'][D])
    await pg.click('#toast .tact'); await T(300); check('and undo puts all three back', (await widget(pg))['food'][D]['t']['kcal'] == 2500)

    # looking at another day must not decide where today's workout goes
    await pg.click(f'[data-date="{day(-3)}"]'); await T(150); await pg.click('[data-act=gotodate]'); await T(200)
    await tab(pg, 'home'); await pg.click('#main [data-act=startday]'); await T(400)
    sets = (await pg.evaluate(DUMP))['sets']; check('Start on Home starts today, whatever day was on screen', {s['date'] for s in sets} == {D}, {s['date'] for s in sets})
    await pg.click('[data-act=day][data-d="1"]'); await T(150); await tab(pg, 'home'); await pg.locator('#main .hcard button.primary').click(); await T(200)
    check('and Continue goes back to it', 'today' in (await pg.inner_text('.wbar')).lower(), await pg.inner_text('.top'))
    for i in range(2): await pg.locator('[data-act=wcheck]').nth(i).click(); await T(200)
    w = await widget(pg); check('logging shows on the bar', w['bar']['dots'][D] == 'done' and w['bar']['days'][D]['k'] == 'IN PROGRESS', w['bar']['days'][D])
    # finishing the workout, with a body weight, gives the food day its buffer
    await pg.clock.fast_forward(40 * 60 * 1000); await pg.locator('[data-act=wcheck]').nth(2).click(); await T(400)
    w = await widget(pg); check('finishing shows as done, no buffer without a body weight', w['bar']['days'][D]['k'] == 'DONE TODAY' and w['food'][D]['t']['spare'] == 0, w['bar']['days'][D])
    await back(pg); await pg.click('#nav [data-tab=more]'); await T(200); await pg.click('[data-sheet=body]'); await T(300)
    if not await pg.locator('#b-val').count(): await pg.locator('[data-act=bodyview]').first.click(); await T(200)
    await pg.fill('#b-val', '180'); await pg.click('[data-act=savebody]'); await T(300)
    w = await widget(pg); check('a weigh-in turns the workout into a food buffer and kcal on the bar', w['food'][D]['t']['spare'] == 0 and 'kcal' in w['bar']['days'][D]['s'], (w['food'][D]['t'], w['bar']['days'][D]))
    await pg.evaluate(SEED, {'data': {**{k: v for k, v in (await pg.evaluate(DUMP)).items() if k != 'settings'}}, 'settings': {**SETTINGS, 'foodTargets': [{'from': '2026-01-01', 'kcal': 2200, 'p': 160, 'c': 220, 'f': 70}]}})
    await pg.reload(); await pg.wait_for_selector('#nav button'); w = await widget(pg); check('which is only spare room when the target has no training extra', w['food'][D]['t']['kcal'] == 2200 and w['food'][D]['t']['spare'] > 0, w['food'][D]['t'])

async def watch(b, errs):
    async def shot(pg, n):
        if os.environ.get('SHOT'): await pg.screenshot(path=f"{os.environ['SHOT']}/watch-{n}.png")
    # a finished hour of lifting, with the watch's step calories saved on it by an earlier version
    START = int(datetime.datetime.fromisoformat(f'{D}T07:00:00-05:00').timestamp() * 1000)
    sets = [{**x, 'id': f'k{i}', 'done': True} for i in range(8) for x in SETS(D, 1, 0, True)[:1]]
    pg = await page(b, errs, {'sets': sets, 'records': [{'id': 'bw', 'measureId': 'bodyweight', 'date': D, 'value': 90}], 'notes': [{'id': f'w|{D}', 'start': START, 'end': START + 3600000, 'watch': {'active': 12, 'total': 110, 'at': 1}}]}, {'hcCalories': True, 'foodTargets': [{'from': '2026-01-01', 'kcal': 2200, 'p': 160}]}, phone=True); T = pg.wait_for_timeout
    head = lambda: pg.inner_text('.fsum')
    async def saw(o): await pg.add_init_script(f'window.watchSaw = {json.dumps(o)}'); await pg.reload(); await pg.wait_for_selector('#nav button'); await tab(pg, 'food'); await T(400)
    async def sheet(): await tab(pg, 'log'); await pg.click('[data-act=wtime]'); await T(300); return await pg.inner_text('.kcal')
    S1 = lambda kind, **o: {'active': 12, 'total': 400, 'sources': ['com.sec.android.app.shealth'], 'sessions': [{'type': kind, 'start': START, 'end': START + 3600000, 'source': 'w', 'active': 12, **o}]}
    await tab(pg, 'food'); await T(400); h = await head(); check('step calories saved earlier no longer cut the buffer', 'exercise buffer' in h and '+12 kcal' not in h, h)
    await saw(S1(79)); h = await head(); k = await sheet(); check('nor does a walk during the workout, and the time sheet says why', '+12 kcal' not in h and 'from walking, not lifting' in k, (h, k)); await shot(pg, 'walk')
    await saw({'active': 12, 'total': 110}); k = await sheet(); check('without Exercise allowed it says how to turn it on', 'allow Exercise' in k, k); await shot(pg, 'ask')
    await saw(S1(70, total=130)); h = await head(); k = await sheet(); check("a lifting session's own calories count when lower", '+40 kcal' in h and 'watch' in h and '40 kcal active' in k, (h, k)); await shot(pg, 'lift')

async def stale(b, errs):
    # set up yesterday, never begun
    pg = await page(b, errs, {'sets': SETS(day(-1), 1, 0, False)}); T = pg.wait_for_timeout
    await tab(pg, 'home'); await pg.click('#main [data-act=startday]'); await T(400)
    check('a workout set up earlier and never begun comes along to today', {s['date'] for s in (await pg.evaluate(DUMP))['sets']} == {D} and 'today' in (await pg.inner_text('.wbar')).lower())

async def midnight(b, errs):
    pg = await page(b, errs, {'foodlog': [FOOD('a', D, 1200)]}, at=f'{D}T23:50:00'); T = pg.wait_for_timeout
    await tab(pg, 'food'); await pg.click('[data-act=foodadd].primary'); await T(200); await pg.clock.fast_forward(9 * 3600 * 1000); await T(400)
    check('a logger left open overnight logs to the new day', 'Today' in await pg.inner_text('#food-ban') and '8:5' in await pg.inner_text('#food-ban'), await pg.inner_text('#food-ban'))
    await back(pg); check('and the Macros page has moved on', 'today' in (await pg.inner_text('.daybar')).lower() and await pg.locator('.fline').count() == 0, await pg.inner_text('.daybar'))
    pg = await page(b, errs, {'sets': SETS(D, 1, 0, True)[:1] + SETS(D, 1, 0, False)[1:], 'notes': [{'id': f'w|{D}', 'start': 1799297400000 - 0}]}, at=f'{D}T23:50:00')
    await pg.evaluate(SEED, {'data': {**BASE, 'sets': SETS(D, 1, 0, True)[:1] + SETS(D, 1, 0, False)[1:], 'notes': [{'id': f'w|{D}', 'start': await pg.evaluate('() => Date.now() - 600000')}]}, 'settings': SETTINGS}); await pg.reload(); await pg.wait_for_selector('#nav button')
    await tab(pg, 'log'); await pg.clock.fast_forward(20 * 60 * 1000); await pg.wait_for_timeout(300)
    check('a workout that runs past midnight stays on its day', 'yesterday' in (await pg.inner_text('.wbar')).lower(), await pg.inner_text('.top'))

async def phone(b, errs):
    fast = {'on': True, 'hours': 16, 'min': 25, 'notifyOpen': True, 'notifyClose': True}
    pg = await page(b, errs, {'foodlog': [FOOD('a', day(-1), 1200), FOOD('b', D, 780, plan=True)], 'supps': [WHEY, {**PRE, 'some': True}], 'foodsched': [{'id': 'sc1', 'items': [{'food': FOOD('c', D, 1)['food'], 'qty': 100, 'u': 'g'}], 'min': 720, 'days': [], 'from': day(1), 'made': {}}]}, {'fast': fast, 'widgetItems': ['streak', 'body']}, phone=True); T = pg.wait_for_timeout
    st = lambda: pg.evaluate('() => window.phone')
    await pg.clock.run_for(2500); await T(200); p = await st(); opens = await pg.evaluate(f"() => +new Date('{D}T20:00:00')")
    check('the phone gets both widgets and the fasting reminder', p['widget'] and p['widget']['bar'] and p['widget']['food'] and p['notes'].get('4401', {}).get('at') == opens, p['notes'])
    pl = {k: v.get('plan', {}).get('kcal', 0) for k, v in p['widget']['food'].items()}
    check('a planned food is only planned on the widget', p['widget']['food'][D]['now']['n']['kcal'] == 0 and pl[D] > 0, pl)
    check('repeating plans are there for the days the app is not opened', all(pl[day(n)] > 0 for n in range(1, 7)), pl)
    check('only the daily supplement is due on the widget', p['widget']['food'][D]['s']['due'] == 1, p['widget']['food'][D]['s'])
    # the supplement button on the Home Screen, with the app open on another page
    await pg.click('#nav [data-tab=home]'); await T(100)
    await pg.evaluate(f"() => {{ phone.taps = JSON.stringify({{ '{D}': {{ on: true, min: 595 }} }}); phone.on.supps(); }}"); await T(300); await pg.clock.run_for(2500); await T(200); p = await st()
    check('a supplement tap is logged, cleared and back on the widget', p['taps'] == '{}' and p['widget']['food'][D]['now'] == {'n': {'kcal': 120, 'p': 24, 'c': 3, 'f': 2, 'fi': 0}, 'k': 1}, p['widget']['food'][D]['now'])
    check('a shake opens the window, so the reminder moves', p['notes']['4401']['at'] == await pg.evaluate(f"() => +new Date('{day(1)}T09:55:00')"), p['notes'])
    ms = lambda d, t: pg.evaluate(f"() => +new Date('{d}T{t}:00')")
    f = p['widget']['fast']; check('the widget gets the eating window and the fast after it', [x['k'] for x in f] == ['open', 'fast'] and f[0]['to'] == f[1]['from'] == await ms(D, '17:55') and f[1]['to'] == await ms(day(1), '09:55'), f)
    # one taken now and then: logged by hand only, and then it counts everywhere
    await pg.click('#nav [data-tab=food]'); await T(200); await pg.click('.fendgo [data-act=supps]'); await T(200); await pg.click('[data-act=supptick]'); await T(200); await pg.click('#layer [data-act=back]'); await T(200); await pg.clock.run_for(2500); await T(200); p = await st(); w = p['widget']['food'][D]
    check('a sometimes supplement counts once logged, without changing what is due', w['s']['due'] == 1 and w['now']['k'] == 1 and w['now']['n']['kcal'] == 130 and w['now']['n']['c'] == 5, w)
    check('and its caffeine is in the day', '0 mg' != (await pg.inner_text('.fbox.caf b')), await pg.inner_text('#main'))
    # changes made on a page reach the widget without going back
    await pg.click('#nav [data-tab=more]'); await T(100); await pg.click('[data-sheet=body]'); await T(200); await pg.evaluate("() => { phone.widget = null; }")
    if not await pg.locator('#b-val').count(): await pg.locator('[data-act=bodyview]').first.click(); await T(200)
    await pg.fill('#b-val', '180'); await pg.click('[data-act=savebody]'); await T(200); await pg.clock.run_for(2500); await T(200)
    p = await st(); check('a weigh-in saved on a page reaches the widget from there', p['widget'] and '180 lb' in p['widget']['bar']['days'][day(1)]['s'], p['widget'] and p['widget']['bar']['days'][day(1)])
    # a widget button
    await pg.evaluate("() => { phone.go = 'log'; phone.on.go(); }"); await T(300); check('a widget button opens its page over whatever was open', await pg.locator('#food-q').count() == 1)
    # taken off in the log, it's off the widget too; and a tap made while the app was closed is taken in on opening it again
    await back(pg); await pg.click('#nav [data-tab=food]'); await T(200); await unfold(pg); await pg.click('.frow.supp:has-text("Whey") .fline'); await T(200); await pg.click('[data-act=foodremove]'); await T(200); await pg.clock.run_for(2500); await T(200); p = await st()
    check('one removed in the log is off the widget, and the sometimes one stays', p['widget']['food'][D]['now']['k'] == 0 and p['widget']['food'][D]['now']['n']['kcal'] == 10 and p['notes']['4401']['at'] == opens, p['widget']['food'][D]['now'])
    await pg.evaluate(f"() => {{ phone.taps = JSON.stringify({{ '{D}': {{ on: true, min: 600 }} }}); phone.on.appStateChange({{ isActive: true }}); }}"); await T(300); await pg.clock.run_for(2500); await T(200)
    p = await st(); check('coming back to the app takes in what was tapped meanwhile', p['taps'] == '{}' and p['widget']['food'][D]['now']['k'] == 1, p['widget']['food'][D]['now'])
    await unfold(pg); await pg.click('.frow.supp:has-text("Whey") .fline'); await T(200); await pg.click('[data-act=foodremove]'); await T(200)
    await pg.click('#nav [data-tab=food]'); await T(200); await pg.clock.fast_forward(4 * 3600 * 1000); await pg.click('[data-act=foodhad]'); await T(200); await pg.clock.run_for(2500); await T(200)
    p = await st(); check('ticking a planned food moves the widget and the fast', p['widget']['food'][D]['now']['n']['kcal'] == 610 and 'plan' not in p['widget']['food'][D] and p['notes']['4401']['at'] > opens + 12 * 36e5, p['widget']['food'][D]['now'])
    # while the window is open the widget is the closed day's grid with bars, and the time is when the window ends
    look = lambda: pg.evaluate("() => ({ top: document.querySelector('.wmac .wk').innerText.split(/\\s+/), day: document.querySelector('.wday').innerText.split(/\\s+/), bars: document.querySelectorAll('.wday u').length, h: [...new Set([...document.querySelectorAll('.wmac u')].map((u) => getComputedStyle(u).height))], fits: document.querySelector('.wday').scrollHeight <= document.querySelector('.wday').clientHeight })")
    async def preview():
        await tab(pg, 'more'); await pg.click('button.listbtn:has-text("Settings")'); await T(300); await pg.evaluate("() => document.querySelectorAll('#layer details').forEach((d) => { d.open = true; })"); await T(200); return await look()
    x = await preview(); w = p['widget']['food'][D]; ends = await pg.evaluate("(t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).split(/\\s+/)", p['widget']['fast'][0]['to'])
    check('while eating the widget says when the window ends', x['top'] == [*ends, 'Eating'], (x, ends))
    check('over what was eaten, with a bar under each and calories left', x['day'][:7] == ['610', '/', str(w['t']['kcal']), 'Calories', str(w['t']['kcal'] - 610), 'kcal', 'Left'] and x['bars'] == 5 and x['h'] == ['5px'] and x['fits'], x)
    if os.environ.get('SHOTS'): await pg.locator('.whome').screenshot(path=os.environ['SHOTS'] + '/eating.png')
    await back(pg)
    # closing the day starts the fast on the widget and marks the day
    await tab(pg, 'food'); await pg.click('.faststrip .go'); await T(300); await pg.clock.run_for(2500); await T(200); w = (await st())['widget']
    f = w['fast']; check('closing the day: the widget times the fast it starts', [x['k'] for x in f] == ['fast'] and [w['closed'][k] for k in ('from', 'to')] == [f[0]['from'], f[0]['to']] and f[0]['to'] - f[0]['from'] == 16 * 36e5, (f, w['closed']))
    check('with how the day went', w['closed']['date'] == D and w['food'][D]['now']['n']['kcal'] == 610, w['closed'])
    # the supplement button would start the fast over, so the app asks before it logs them
    await pg.evaluate("() => { phone.go = 'daily'; phone.on.go(); }"); await T(300); t = await pg.inner_text('.modal'); await pg.click('.modal [data-m=no]'); await T(300)
    check('supplements that would start the fast over ask first', w['food'][D]['s'].get('ask') is True and 'Taking these now starts the fast over' in t and await pg.locator('.frow.supp:has-text("Whey")').count() == 0, (w['food'][D]['s'], t))
    await tab(pg, 'more'); await pg.click('button.listbtn:has-text("Settings")'); await T(300); await pg.evaluate("() => document.querySelectorAll('#layer details').forEach((d) => { d.open = true; })"); await T(200)
    t = (await pg.inner_text('.wday')).split(); check('the preview has the numbers and the buttons under it', all(x in t for x in ('Calories', 'Protein', 'Carbs', 'Fat', 'Fiber')) and await pg.locator('.wmac.closed .wbtns button').count() == 3, t)
    t = (await pg.inner_text('.wmac .wk')).split(); check('the calories make way for when it ends', t[1:] == ['AM', '✓', 'Done'] and ':' in t[0], t)
    if os.environ.get('SHOTS'): await pg.clock.run_for(1000); await pg.locator('.whome').screenshot(path=os.environ['SHOTS'] + '/closed.png')
    await back(pg); await pg.clock.fast_forward(int(f[0]['to'] - 36e5 - await pg.evaluate('() => Date.now()'))); await T(300); await pg.click('#nav [data-tab=food]'); await T(200); await pg.clock.run_for(2500); await T(200); n = (await st())['widget']; x = await preview()
    check('after midnight the widget is on the new day, with nothing eaten', n['closed'] is None and n['food'][day(1)]['now']['n']['kcal'] == 0 and x['day'][:2] == ['0', '/'] and x['bars'] == 5, (n['closed'], x))
    check('and the fast goes on at the top', n['fast'] == f and x['top'][1:] == ['AM', 'Fasting'], (n['fast'], x)); await back(pg)
    await pg.click('#nav [data-tab=more]'); await pg.clock.fast_forward(2 * 3600 * 1000); await pg.click('#nav [data-tab=food]'); await T(200); await pg.clock.run_for(2500); await T(200)
    x = await preview(); check('a fast that is long enough says ready to eat', x['top'] == ['Ready', 'to', 'eat'] and x['bars'] == 5, x); await back(pg)

async def folding(b, errs):
    exs = [{**BASE['exercises'][0], 'id': i, 'name': n} for i, n in (('sq', 'Squat'), ('bp', 'Bench Press'), ('row', 'Row'))]
    sets = [{'id': f'{e["id"]}{i}', 'date': D, 'exerciseId': e['id'], 'kg': 60, 'reps': 8, 't': k * 10 + i, 'done': False} for k, e in enumerate(exs) for i in range(2)]
    food = [FOOD('early', D, 8 * 60), FOOD('late', D, 8 * 60 + 5, plan=True), FOOD('now', D, 10 * 60 + 1), FOOD('was', day(-1), 12 * 60)]
    pg = await page(b, errs, {'exercises': exs, 'sets': sets, 'foodlog': food}, at=f'{D}T10:30:00'); T = pg.wait_for_timeout
    shut = lambda: pg.evaluate("() => [...document.querySelectorAll('#main .wex')].filter((e) => !e.querySelector('.wtable')).map((e) => e.id.slice(3))")
    async def log(id): await pg.clock.fast_forward(60000); await pg.click(f'.wcheck[data-id={id}]'); await T(250)
    fold = lambda id: pg.click(f'#wx-{id} .wexh [data-act=wcollapse]')
    await tab(pg, 'log'); await log('bp0'); await log('row0'); check('an exercise with sets left stays open when another is started', await shut() == [], await shut())
    # a logged set's row is shorter, its numbers whole and its check still a finger wide; undoing makes it full size again
    size = lambda id: pg.evaluate("(id) => document.querySelector(`.wcheck[data-id=${id}]`).closest('.wrow').offsetHeight", id)
    full, small = await size('bp1'), await size('bp0'); check('a logged set takes less room', small <= full * .7, (small, full))
    for w, h in ((412, 780), (360, 740), (412, 915)):
        await pg.set_viewport_size({'width': w, 'height': h}); await T(100)
        cut = await pg.evaluate("() => [...document.querySelectorAll('.wrow.done .win, .wrow.done .wtgt b')].filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => e.className + e.value)")
        tap = await pg.evaluate("() => { const r = document.querySelector('.wcheck[data-id=bp0]').getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; return [[-14, 0], [14, 0], [0, -14], [0, 14]].every(([a, b]) => document.elementFromPoint(x + a, y + b)?.closest('.wcheck')?.dataset.id === 'bp0'); }")
        check(f'{w}x{h}: numbers whole, check easy to tap', not cut and tap, (cut, tap))
        if os.environ.get('SHOTS'): await pg.locator('#wx-bp').screenshot(path=os.environ['SHOTS'] + f'/done-row-{w}x{h}.png')
    await pg.set_viewport_size({'width': 412, 'height': 780}); await pg.evaluate("() => document.getElementById('wx-bp').scrollIntoView()")
    await pg.click('.wcheck[data-id=bp0]'); await T(200); check('undoing brings it back to full size', await size('bp0') == full, await size('bp0'))
    await log('bp0')
    await log('bp1'); check('a finished one stays open until the next set', await shut() == [], await shut())
    y = lambda: pg.evaluate("() => document.getElementById('wx-row').getBoundingClientRect().top")
    await pg.evaluate("() => document.getElementById('wx-row').scrollIntoView()"); await log('row1'); check('then folds, though it is not the last on the page', await shut() == ['bp'], await shut())
    await pg.evaluate("() => { const s = document.querySelector('.wscroll'); s.scrollTop = 0; }"); await fold('bp'); await T(200); await log('sq0'); check('one opened by hand stays open, and the last logged one folds', await shut() == ['row'], await shut())
    await fold('row'); await T(150); await fold('row'); await T(150); await log('sq1'); check('the workout complete: all fold', await shut() == ['sq', 'bp', 'row'], await shut())
    await back(pg); await fold('sq'); await T(200); await pg.click('#wx-sq [data-act=waddset]'); await T(200); check('one opened afterwards stays open while it changes', await shut() == ['bp', 'row'], await shut())
    # finishing with sets left folds those too
    await pg.evaluate(SEED, {'data': {**BASE, 'exercises': exs, 'sets': sets, 'foodlog': food}, 'settings': SETTINGS}); await pg.reload(); await pg.wait_for_selector('#nav button'); await tab(pg, 'log')
    await log('sq0'); await pg.click('[data-act=finish]'); await T(200); await pg.click('.modal [data-m=ok]'); await T(400); await back(pg); check('finishing early folds every exercise', await shut() == ['sq', 'bp', 'row'], await shut())
    if os.environ.get('SHOTS'): await pg.screenshot(path=os.environ['SHOTS'] + '/fold-workout.png')
    # food: the hours that have passed
    ids = lambda: pg.evaluate("() => [...document.querySelectorAll('.frow .fline')].map((e) => e.dataset.id)")
    await tab(pg, 'food'); check('a passed hour is folded but for its plan, this hour is open', await ids() == ['late', 'now'], await ids())
    if os.environ.get('SHOTS'): await pg.locator('.fhour').last.scroll_into_view_if_needed(); await pg.screenshot(path=os.environ['SHOTS'] + '/fold-food.png')
    await pg.click('.fh[data-h="10"]'); await T(150); a = await ids(); await pg.click('.fh[data-h="10"]'); await T(150); check('this hour folds by hand', a == ['late'] and await ids() == ['late', 'now'], a)
    await pg.click('.fh[data-h="8"]'); await T(150); await pg.reload(); await pg.wait_for_selector('#nav button'); await tab(pg, 'food'); check('a passed hour you opened stays open', await ids() == ['early', 'late', 'now'], await ids())
    await pg.clock.run_for(31 * 60000); await T(200); check('this hour folds once it has passed, with the page open', await ids() == ['early', 'late'], await ids())
    await pg.click('.fline[data-id=early]'); await T(150); await pg.click('[data-act=foodmove][data-m=move]'); await T(200); await pg.fill('#fm-time', '09:00'); await T(150); await pg.click('[data-act=fmgo]'); await T(300)
    check('food moved to a passed hour is there to see', await ids() == ['late', 'early'], await ids())
    await pg.click('[data-act=foodday][data-d="-1"]'); await T(200); check('on days gone by every hour is folded', await ids() == [] and await pg.locator('.fh.shut').count() == 1)

async def circles(b, errs):
    # the circle you tap stays where it is, checking and undoing, with the row even around it
    exs = [{**BASE['exercises'][0], 'id': i, 'name': n} for i, n in (('sq', 'Squat'), ('bp', 'Bench Press'), ('row', 'Row'))]
    sets = [{'id': f'{e["id"]}{i}', 'date': D, 'exerciseId': e['id'], 'kg': 60, 'reps': 8, 't': k * 10 + i, 'done': False, **({'kind': 'warm'} if i == 0 else {})} for k, e in enumerate(exs) for i in range(5)]
    pg = await page(b, errs, {'exercises': exs, 'sets': sets}); T = pg.wait_for_timeout; await tab(pg, 'log')
    mid = lambda id: pg.evaluate("(id) => { const r = document.querySelector(`.wcheck[data-id=${id}]`).getBoundingClientRect(), w = document.querySelector(`.wcheck[data-id=${id}]`).closest('.wrow').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, w.y + w.height / 2, w.height]; }", id)
    async def go(where, ids):
        for id in ids:
            a = await mid(id); seen = [a]
            for _ in range(3): await pg.mouse.click(a[0], a[1]); await T(200); seen.append(await mid(id))
            hs = [round(x[3]) for x in seen]
            check(f'{where}: {id} is checked and undone in place', all(abs(x[i] - a[i]) <= 1 for x in seen for i in (0, 1, 2)) and hs[0] == hs[2] > hs[1] == hs[3], seen)
    scroll = lambda y: pg.evaluate("(y) => { document.querySelector('.wscroll').scrollTop = y; }", y)
    pad = lambda: pg.evaluate("() => { const s = document.querySelector('.wscroll'); return [s.style.paddingTop, s.style.paddingBottom, Math.round(s.scrollTop)]; }")
    await go('at the top', ['sq0', 'sq1', 'sq2']); p = await pad(); check('the top made a little room', p[0] != '', p)
    if os.environ.get('SHOTS'): await pg.screenshot(path=os.environ['SHOTS'] + '/circle-top.png')
    y = (await mid('sq3'))[1]; await pg.mouse.move(200, 400); await pg.mouse.wheel(0, 150); await T(400); p = await pad(); check('which goes once you scroll, without a jump', p[0] == '' and abs(y - 150 - (await mid('sq3'))[1]) <= 1, (p, y, await mid('sq3')))
    await scroll(300); await T(150); await go('in the middle', ['bp1', 'bp2'])
    await scroll(99999); await T(150); await go('at the end', ['row4', 'row3', 'row2']); p = await pad()
    await pg.mouse.wheel(0, -200); await T(400); check('the room at the end goes too', (await pad())[1] == '', (p, await pad()))
    # an exercise folding above
    await pg.evaluate("() => document.querySelector('.wcheck[data-id=bp4]').scrollIntoView({ block: 'center' })"); await T(150)
    for i in ('bp0', 'bp3', 'bp4'):
        await pg.evaluate("(i) => document.querySelector(`.wcheck[data-id=${i}]`).scrollIntoView({ block: 'center' })", i); await T(100); await pg.click(f'.wcheck[data-id={i}]'); await T(150)
    await pg.evaluate("() => document.querySelector('.wcheck[data-id=row0]').scrollIntoView({ block: 'center' })"); await T(150); a = await mid('row0'); await pg.mouse.click(a[0], a[1]); await T(250); z = await mid('row0')
    check('also when the exercise above folds', await pg.locator('#wx-bp .wtable').count() == 0 and abs(a[1] - z[1]) <= 1, (a, z))

async def tapped(b, errs):
    # tapping a workout notification: the exercise you're on, at its next set
    exs = [{**BASE['exercises'][0], 'id': i, 'name': n} for i, n in (('sq', 'Squat'), ('bp', 'Bench Press'), ('row', 'Row'), ('cu', 'Curl'))]
    def sets(date, done): return [{'id': f'{e["id"]}{i}', 'date': date, 'exerciseId': e['id'], 'kg': 60, 'reps': 8, 't': k * 10 + i, 'done': k * 5 + i < done, **({'at': 1799200000000 + k * 10 + i} if k * 5 + i < done else {})} for k, e in enumerate(exs) for i in range(5)]
    async def start(date, done, clock, settings=None, extra=(), over=None):
        pg = await page(b, errs, {'exercises': exs}, phone=True, at=f'{clock}:00')
        notes = [{'id': f'w|{date}', 'start': await pg.evaluate('() => Date.now() - 1800000'), **(over or {})}, *extra]
        await pg.evaluate(SEED, {'data': {**BASE, 'exercises': exs, 'sets': sets(date, done), 'notes': notes}, 'settings': {**SETTINGS, **(settings or {})}})
        return pg
    async def reload(pg, go=''):
        await pg.add_init_script(f"phone.go = '{go}'"); await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.wait_for_timeout(400)
    tap = lambda pg: pg.evaluate("() => { phone.go = 'sets'; phone.on.go(); }")
    rest = lambda pg, id=4201: pg.evaluate("(id) => phone.on.localNotificationActionPerformed({ actionId: 'tap', notification: { id } })", id)
    seen = lambda pg, id: pg.evaluate("(id) => { const r = document.querySelector(`#main .wcheck[data-id=${id}]`)?.getBoundingClientRect(), s = document.querySelector('#main .wscroll')?.getBoundingClientRect(); return !!r && !document.querySelector('#layer.open') && r.top >= s.top && r.bottom <= s.bottom; }", id)
    async def shot(pg, n):
        if os.environ.get('SHOTS'): await pg.screenshot(path=f"{os.environ['SHOTS']}/{n}.png")

    pg = await start(D, 11, f'{D}T10:00'); await reload(pg, 'sets'); T = pg.wait_for_timeout
    check('a notification that starts the app opens the next set', await seen(pg, 'row1')); await shot(pg, 'tap-list')
    await pg.click('#nav [data-tab=more]'); await T(100); await pg.click('[data-sheet=body]'); await T(300); await tap(pg); await T(300)
    check('and over another page with the app open', await seen(pg, 'row1'))
    await pg.click('[data-act=day][data-d="-1"]'); await T(200); await tap(pg); await T(300); check('and from another day', await seen(pg, 'row1'))
    await pg.locator('#wx-row [data-act=wcollapse]').click(); await T(200); await tap(pg); await T(300); check('an exercise folded away opens again', await seen(pg, 'row1'))
    await pg.fill('.win[data-wf=reps][data-id=row1]', '11'); await tap(pg); await T(400)
    check('a number being typed is kept', await pg.input_value('.win[data-wf=reps][data-id=row1]') == '11' and next(x for x in (await pg.evaluate(DUMP))['sets'] if x['id'] == 'row1')['reps'] == 11)
    await pg.click('#nav [data-tab=home]'); await T(200); await rest(pg, 4401); await T(200); check('a fasting reminder does not go to the workout', await pg.locator('[data-tab=home].on').count() == 1)
    await rest(pg); await T(300); check('"Rest is over" goes there too', await seen(pg, 'row1'))

    pg = await start(D, 11, f'{D}T10:00', {'wview': 'focus'}, [{'id': f'ss|{D}', 'groups': [['row', 'cu']]}]); await reload(pg, 'sets')
    check('focus view opens on that set', await pg.locator('.fcard [data-act=flog][data-id=cu0], .fcard [data-act=flog][data-id=row1]').count() == 1, await pg.inner_text('#main')); await shot(pg, 'tap-focus')
    await pg.click('[data-act=funit][data-d="-1"]'); await T(200); await pg.click('#nav [data-tab=home]'); await T(100); await tap(pg); await T(300)
    check('also after looking at another exercise', await pg.locator('.fcard [data-act=flog][data-id=cu0], .fcard [data-act=flog][data-id=row1]').count() == 1)

    pg = await start(D, 11, f'{day(1)}T00:10'); await reload(pg, 'sets')
    check('past midnight it opens the workout still running', await seen(pg, 'row1') and 'yesterday' in (await pg.inner_text('.wbar')).lower(), await pg.inner_text('#main .top'))
    pg = await start(D, 20, f'{D}T10:00'); await reload(pg, 'sets')
    check('with every set logged it opens the workout', await pg.locator('.wfinish').count() == 1)
    pg = await start(D, 20, f'{D}T10:00', over={'end': 1799250000000}); await reload(pg); await rest(pg); await pg.wait_for_timeout(200)
    check('an old "Rest is over" after finishing changes nothing', await pg.locator('[data-tab=home].on').count() == 1)

async def entered(b, errs):
    # the notifications say what's in the next set's row, as soon as it's typed, with the box still focused
    lb = 0.45359237
    row = [{'id': f'n{i}', 'date': D, 'exerciseId': 'bp', 'kg': 0, 'reps': 0, 'tkg': w * lb, 'treps': 4, 'rpeTarget': 10, 't': i, 'done': False} for i, w in enumerate((210, 220, 220))]
    pg = await page(b, errs, {}, phone=True); T = pg.wait_for_timeout
    await pg.evaluate(SEED, {'data': {**BASE, 'sets': row, 'notes': [{'id': f'w|{D}', 'start': await pg.evaluate('() => Date.now() - 600000')}]}, 'settings': SETTINGS}); await pg.reload(); await pg.wait_for_selector('#nav button')
    await tab(pg, 'log'); await pg.click('.wcheck[data-id=n0]'); await T(400); st = lambda: pg.evaluate('() => phone'); p = await st()
    check('the next set starts as the target', all('220 lb × 4' in x for x in (p['live']['text'], p['rest']['text'], p['notes']['4201']['body'])), p)
    async def typed(id, kg, reps):
        for f, v in (('kg', kg), ('reps', reps)): await pg.click(f'.win[data-wf={f}][data-id={id}]'); await T(150); await pg.keyboard.type(v)
        await T(700)
    await typed('n1', '210', '6'); p = await st()
    check('typing another weight and reps shows on every notification', await pg.evaluate("() => document.activeElement.dataset.wf") == 'reps' and all('210 lb × 6' in x for x in (p['live']['text'], p['rest']['text'], p['notes']['4201']['body'])), p)
    check('and on their Log buttons', p['live']['actionLabel'] == p['rest']['actionLabel'] == 'Log 210×6', p)
    await pg.clock.fast_forward(20 * 60 * 1000); await T(400); await typed('n1', '205', '7'); p = await st()
    check('a "Rest is over" still up follows too', p['rest'] is None and '205 lb × 7' in p['notes']['4201']['body'] and '205 lb × 7' in p['live']['text'], p)
    await pg.reload(); await pg.wait_for_selector('#nav button'); await T(300); await tab(pg, 'log'); await T(300)
    check('the typed numbers are kept if the app closes', await pg.input_value('.win[data-wf=kg][data-id=n1]') == '205' and await pg.input_value('.win[data-wf=reps][data-id=n1]') == '7')
    await pg.click('.wcheck[data-id=n1]'); await T(400); await pg.reload(); await pg.wait_for_selector('#nav button'); await T(300); await tab(pg, 'log'); await typed('n2', '200', '8'); p = await st()
    check('a rest running since before a restart follows as well', '200 lb × 8' in p['rest']['text'] and '200 lb × 8' in p['notes']['4201']['body'], p)

async def swiped(b, errs):
    # Android doesn't tell the app that the workout notification was swiped away: opening the app puts it back
    prog = {**PROGRAM, 'name': 'Push & Pull'}
    pg = await page(b, errs, {}, phone=True); T = pg.wait_for_timeout
    async def seed(rec, **x):
        now = await pg.evaluate('() => Date.now()'); sets = SETS(D, 1, 0, False); sets[0].update(done=True, at=now - 300000)
        await pg.evaluate(SEED, {'data': {**BASE, 'programs': [prog], 'sets': sets, 'notes': [{'id': f'w|{D}', 'start': now - 600000, **rec}]}, 'settings': {**SETTINGS, **x}}); await pg.reload(); await pg.wait_for_selector('#nav button'); await T(400)
    live = lambda: pg.evaluate('() => phone.live')
    async def reopen(): await pg.evaluate("() => { phone.live = null; phone.on.appStateChange({ isActive: false }); phone.on.appStateChange({ isActive: true }); }"); await T(300); return await live()
    await seed({}); p = await live(); check('starting the app on Home mid-workout shows the notification', await pg.locator('[data-tab=home].on').count() == 1 and p and p['title'] == 'Push & Pull' and '1 of 3 sets' in p['text'], p)
    q = await reopen(); check('swiped away, it is back on opening the app', q == p, q)
    await pg.click('#nav [data-tab=food]'); await T(200); q = await reopen(); check('whatever page is open', q == p, q)
    await pg.clock.fast_forward(14 * 3600 * 1000 + 600000 - 3600 * 1000 * 4); await T(200); q = await reopen(); check('past midnight too', q == p, q)
    await pg.clock.fast_forward(5 * 3600 * 1000); q = await reopen(); check('not for a workout left open all day', q is None, q)
    for name, rec, x in (('finished', {'end': 1}, {}), ('paused', {'pausedAt': 1}, {}), ('with the timers turned off', {}, {'liveTimers': False})):
        pg = await page(b, errs, {}, phone=True); T = pg.wait_for_timeout; now = await pg.evaluate('() => Date.now()')
        await seed({k: now - 60000 for k in rec}, **x); p = await live(); q = await reopen(); check(f'and not when {name}', not p and not q, (p, q))

def fitnotes():
    f = tempfile.NamedTemporaryFile(suffix='.fitnotes', delete=False); f.close(); db = sqlite3.connect(f.name)
    db.executescript("""create table Category(_id integer, name text, colour integer); create table exercise(_id integer, name text, category_id integer);
      create table training_log(_id integer, exercise_id integer, date text, metric_weight real, reps integer); create table BodyWeight(_id integer, date text, body_weight_metric real, body_fat real, comments text);
      create table WorkoutComment(_id integer, date text, comment text); create table Routine(_id integer, name text, notes text);
      insert into Category values(1,'Chest',0); insert into exercise values(1,'Bench Press',1); insert into training_log values(1,1,'2026-12-01',80,5);
      insert into BodyWeight values(1,'2026-12-01',81,0,''),(2,'2026-12-20',80,0,'');""")
    db.commit(); db.close(); return f.name

async def keeping(b, errs):
    data = {'sets': SETS(day(-2), 1, 0, True), 'records': [{'id': 'cm-w-2026-12-01', 'measureId': 'bodyweight', 'date': '2026-12-01', 'value': 82, 'note': 'Cronometer'}],
            'notes': [{'id': f'w|{day(-2)}', 'start': 1, 'end': 3600001}], 'photos': [{'id': 'ph', 'date': D, 'data': 'x'}], 'foods': [{'id': 'my:x', 'kind': 'custom', 'name': 'Bowl', 'base': 1, 'n': {'kcal': 9}, 'sv': []}], 'foodlog': [FOOD('a', D, 500)],
            'supps': [WHEY], 'supplog': [{'id': f'{D}|whey', 'date': D, 'min': 500, 'supp': 'whey', 'name': 'Whey', 'dose': '', 'n': WHEY['n']}], 'foodprogs': [{'id': 'fp', 'name': 'Cut', 'start': day(-5), 'phases': [{'rate': -0.5, 'weeks': 8}], 'burn': 2500, 'kg': 80, 'protein': 2, 'fat': 0.3, 'checkins': []}],
            'foodsched': [{'id': 'sc', 'items': [], 'min': 500, 'days': [], 'from': D, 'made': {}}], 'scans': [{'id': 'sn', 'date': '2026-12-02', 'kg': 80, 'fat': 16, 'pct': 20, 'bone': None, 'visc': None, 'src': ''}]}
    extra = {'accent': 'violet', 'fast': {'on': True, 'hours': 18, 'min': 25, 'down': True, 'ask': True, 'notifyOpen': False, 'notifyClose': False}, 'fastDays': {D: {'close': 1}}, 'foodDays': {D: 'full'}, 'foodNames': {'my:x': {'s': 'B', 'food': data['foods'][0]}}, 'usdaKey': 'k1', 'restDays': {day(1): 1}, 'backupKeep': 7}
    pg = await page(b, errs, data, extra); T = pg.wait_for_timeout
    async def openbk(): await tab(pg, 'more'); await pg.evaluate("() => document.querySelector('[data-sheet=transfer]').click()"); await T(300); await pg.evaluate("() => { document.querySelector('#layer details.acc').open = true; }"); await T(100)
    await openbk(); await pg.click('[data-act=bknow]'); await T(400); before = await pg.evaluate(DUMP); empty = [k for k, v in before.items() if not v]
    check('the backup check covers every kind of data', not empty, empty)
    name = await pg.locator('[data-act=bkrestore]').first.get_attribute('data-name')
    # six newer ones, so restoring (which backs up first) pushes this one out
    for i in range(6): await pg.clock.fast_forward(3600 * 1000); await pg.click('[data-act=bknow]'); await T(250)
    await pg.evaluate(SEED, {'data': BASE, 'settings': {**SETTINGS, 'backupKeep': 7, 'cafLimit': 400, 'foodTrain': {D: 1}}}); await pg.reload(); await pg.wait_for_selector('#nav button')
    await openbk(); await pg.click('[data-act=bkall]'); await T(300); await pg.click(f'[data-name="{name}"]'); await T(300)
    t = await pg.inner_text('.rst'); check('a restore says what it brings and what is here now', t.split()[-3:] == ['Photos', '1', '0'], t); await pg.click('[data-act=dorestore]'); await T(900)
    after = await pg.evaluate(DUMP); diff = [k for k in before if k != 'settings' and before[k] != after[k]]
    check('restoring the oldest backup brings back all of it', not diff, diff)
    a, z = before['settings'], after['settings']; bad = [k for k in {**a, **z} if a.get(k) != z.get(k) and k not in ('lastBackup', 'lastBackupError')]
    check('and its settings, with nothing left over from now', not bad, bad)
    check('its colour shows at once', (await pg.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--accent')")).strip() == '#9b87ff')
    # a backup from build 15 or older, with a supplement dose saved wrong
    old = {'app': 'afs-lift', 'format': 1, 'exercises': BASE['exercises'], 'categories': BASE['categories'], 'sets': data['sets'], 'supps': [{**WHEY, 'id': 'o', 'name': 'Fish oil', 'dose': '100 g', 'n': {'kcal': 900, 'f': 100}}, PRE], 'settings': {'unit': 'lb'}}
    async def give(*fs): await openbk(); await pg.set_input_files('#any-file', [{'name': n, 'mimeType': '', 'buffer': x if isinstance(x, bytes) else json.dumps(x).encode()} for n, x in fs]); await T(500)
    # one export, picked again, is the whole app back
    was = await pg.evaluate(DUMP); await openbk()
    async with pg.expect_download() as dl: await pg.click('[data-act=expjson]')
    whole = Path(await (await dl.value).path()).read_bytes()
    await pg.evaluate(SEED, {'data': BASE, 'settings': SETTINGS}); await pg.reload(); await pg.wait_for_selector('#nav button')
    await give(('anything.bin', whole)); await pg.click('[data-act=dorestore]'); await T(900); now = await pg.evaluate(DUMP)
    check('exporting and importing the file brings back every kind of data', not [k for k in was if k != 'settings' and was[k] != now[k]] and was['settings']['usdaKey'] == now['settings']['usdaKey'] and was['settings']['fast'] == now['settings']['fast'])
    # files that can't be used change nothing
    for bad, why in ((whole[:500], 'cut short'), ({'app': 'afs-lift', 'format': 1}, 'damaged'), ({'app': 'afs-lift', 'sets': [{'x': 1}]}, 'damaged'), (b'hello', 'know this kind')):
        await give(('x', bad)); t = await pg.inner_text('#layer .sheet'); check(f'a file that is {why} is refused', why in t, t[:300])
    await give(('a', whole), ('b', whole)); check('a whole-app file is picked by itself', 'by itself' in await pg.inner_text('#layer .sheet'))
    same = await pg.evaluate(DUMP); odd = [k for k in now if k != 'settings' and now[k] != same[k]] + [f'{k}: {now["settings"].get(k)} -> {v}' for k, v in same['settings'].items() if k != 'lastBackup' and now['settings'].get(k) != v]
    check('and nothing changed', not odd, odd)
    # this app's own workout list doesn't add its sets twice
    await openbk()
    async with pg.expect_download() as dl: await pg.click('[data-act=expcsv]')
    await give(('w.csv', Path(await (await dl.value).path()).read_bytes())); await pg.click('[data-act=impgo]'); await T(700)
    check('the workout list adds nothing that is here already', len((await pg.evaluate(DUMP))['sets']) == len(now['sets']) and 'Imported' in await pg.inner_text('#imp-out'))
    # several files at once: each opens in turn
    prog = (ROOT / 'scripts/fixtures/test-program.afs-program.json').read_bytes()
    await give(('p.json', prog), ('s.txt', {'format': 'afs-lift-scan', 'unit': 'lb', 'date': '2026-01-05', 'weight': 190, 'pct': 28}))
    t = await pg.inner_text('#layer h1'); await pg.click('[data-act=back]'); await T(200); check('several files open one after the other', (t.lower(), (await pg.inner_text('#layer h1')).lower()) == ('import a program', 'add a scan'), t)
    await give(('r', (ROOT / 'scripts/fixtures/test-program.pdf').read_bytes())); await pg.click('.modal [data-m=program]'); await T(1200); check('a PDF asks what it is', 'pages' in await pg.inner_text('#layer .sheet'))
    await give(('old.json', old)); await pg.click('[data-act=dorestore]'); await T(900)
    after = await pg.evaluate(DUMP); check('an old backup gets the same repairs an update makes', after['supps'][0].get('per100') and after['settings']['foodTargets'] == [] and after['settings']['usdaKey'] == 'k1', after['supps'])
    check('and its pre-workout goes under Sometimes', [s['id'] for s in after['supps'] if s.get('some')] == ['pre'], after['supps'])
    # replacing workouts from FitNotes
    await pg.evaluate(SEED, {'data': {**BASE, **data}, 'settings': {**SETTINGS, **extra}}); await pg.reload(); await pg.wait_for_selector('#nav button')
    await openbk(); await pg.set_input_files('#any-file', fitnotes()); await T(1500); await pg.check('[value=replace]'); await pg.click('[data-act=impgo]'); await T(200); await pg.click('.modal [data-m=ok]'); await T(1200)
    after = await pg.evaluate(DUMP); w = {r['date']: r['value'] for r in after['records']}
    check('FitNotes replaces workouts and leaves programs, scans and other weigh-ins', {s['id'] for s in after['sets']} == {'fn1'} and any(p['id'] == 'p1' for p in after['programs']) and w == {'2026-12-01': 82, '2026-12-20': 80} and len(after['records']) == 2, (w, [s['id'] for s in after['sets']]))

async def recovering(b, errs):
    # a recovery flag says the same as the Home map, on any day, and tapping it opens that muscle
    cats = BASE['categories'] + [{'id': 'c2', 'name': 'Biceps', 'color': '#ffb020'}, {'id': 'c3', 'name': 'Upper back', 'color': '#3080ff'}]
    exs = BASE['exercises'] + [{'id': 'cu', 'name': 'EZ-Bar Curl', 'type': 'weight_reps', 'categoryId': 'c2', 'muscles': {'primary': ['biceps'], 'secondary': []}}, {'id': 'rw', 'name': 'Curl Row Combo', 'type': 'weight_reps', 'categoryId': 'c3', 'muscles': {'primary': ['biceps', 'chest'], 'secondary': []}}]
    items = [{'id': f'i{x}', 'exerciseId': x, 'sets': 2, 'reps': 8, 'mode': 'weight', 'rule': 'linear', 'startKg': 40} for x in ('bp', 'cu', 'rw')]
    prog = {**PROGRAM, 'days': [{**d, 'items': items} for d in PROGRAM['days']]}
    now = int(await (await page(b, [], {})).evaluate('Date.now()'))
    done = lambda id, x, date, ago: {'id': id, 'date': date, 'exerciseId': x, 'kg': 40, 'reps': 8, 't': 0, 'done': True, 'at': now - int(ago * 3600e3)}
    # curls 3.5 h ago (36 h to recover), bench yesterday, 27.1 h ago (48 h): recovered by this time tomorrow
    pg = await page(b, errs, {'sets': [done('a', 'cu', D, 3.5), done('b', 'bp', day(-1), 27.1)], 'exercises': exs, 'categories': cats, 'programs': [prog]}); T = pg.wait_for_timeout
    left = lambda k: pg.inner_text(f'.rlist [data-k="{k}"] b')
    await tab(pg, 'home'); home = {k: (await left(k)).lower() for k in ('biceps', 'chest')}
    check('the map counts from the last set', home == {'biceps': '33h', 'chest': '21h'}, home)
    await tab(pg, 'log'); await pg.click('[data-act=day][data-d="1"]'); await T(200)
    tags = await pg.locator('.pcell .soretag').all_inner_texts()
    check("tomorrow's flags have the map's time, only for what won't be ready", tags == ['Biceps · 33 h left'] * 2, tags)
    if os.environ.get('SHOT'): await pg.screenshot(path=os.environ['SHOT'] + '/tomorrow.png')
    await pg.locator('.pcell .soretag').first.click(); await T(200)
    check('tapping a flag opens the muscle, not the exercise', 'biceps · 33 h left' in (await pg.inner_text('.asheet header')).lower() and not await pg.locator('#layer.open').count())
    if os.environ.get('SHOT'): await pg.screenshot(path=os.environ['SHOT'] + '/tapped.png')
    await pg.click('.asheet [data-k=add]'); await T(300)
    tags = await pg.locator('.pcell .soretag').all_inner_texts(); check('marking it sore from there updates the flags', tags == ['Biceps · 57 h left'] * 2, tags)
    await tab(pg, 'home'); check('and the map', (await left('biceps')).lower() == '57h')
    # today: yesterday's bench is flagged, this morning's curls aren't
    await tab(pg, 'log'); await pg.click('[data-act=day][data-d="-1"]'); await T(200)
    await pg.locator('[data-act=add], [data-act=addex]').first.click(); await T(300)
    if await pg.locator('#pick-q').count():
        await pg.fill('#pick-q', 'c'); await T(200)
        tags = await pg.locator('.pickrow .soretag').all_inner_texts(); check("today's own sets raise no flag, earlier days' do", set(tags) == {'Chest · 21 h left'}, tags)
        if os.environ.get('SHOT'): await pg.screenshot(path=os.environ['SHOT'] + '/picker.png')
        await pg.locator('.pickrow .soretag').first.click(); await T(200); await pg.click('.asheet [data-k=add]'); await T(300)
        tags = await pg.locator('.pickrow .soretag').all_inner_texts(); check('the exercise list updates in place', set(tags) == {'Chest · 45 h left'} and await pg.input_value('#pick-q') == 'c', tags)
    else: check('exercise list opened', False, await pg.inner_text('#main'))
    # a workout going on starts no recovery; finished, each muscle counts from its own last set
    todo = lambda id, x, t: {**done(id, x, D, 0), 'done': False, 'at': None, 't': t}
    pg = await page(b, errs, {'exercises': exs, 'categories': cats, 'programs': [prog], 'sets': [done('b', 'bp', day(-1), 27.1), todo('n0', 'cu', 0), todo('n1', 'bp', 1), todo('n2', 'bp', 2)]}); T = pg.wait_for_timeout
    flags = lambda: pg.locator('.wex .soretag').all_inner_texts()
    await tab(pg, 'log'); start = await flags()
    await pg.locator('[data-act=wcheck]').nth(0).click(); await T(400); await pg.locator('[data-act=wcheck]').nth(1).click(); await T(400)
    mid = await flags(); check("the workout's own sets change no flag, and yesterday's stays", start == mid == ['21 h left'], (start, mid))
    if os.environ.get('SHOT'): await pg.screenshot(path=os.environ['SHOT'] + '/workout.png')
    await tab(pg, 'home'); check('nor the map', (await left('chest')).lower() == '21h' and not await pg.locator('.rlist li.recovering [data-k=biceps]').count())
    await tab(pg, 'log'); await pg.click('[data-act=day][data-d="1"]'); await T(200); check("nor tomorrow's page", await pg.locator('.soretag').count() == 0); await pg.click('[data-act=day][data-d="-1"]'); await T(200)
    await pg.clock.fast_forward(90 * 60 * 1000); await pg.locator('[data-act=wcheck]').last.click(); await T(500)
    await tab(pg, 'home'); fin = {k: (await left(k)).lower() for k in ('biceps', 'chest')}
    check('finished: curls count from their set 90 min ago, bench from its last one', fin == {'biceps': '35h', 'chest': '48h'}, fin)
    # one never finished stops waiting 3 h after its last set; until then it does wait
    for ago, want in ((2.9, None), (3.1, '33h')):
        pg = await page(b, errs, {'exercises': exs, 'categories': cats, 'programs': [prog], 'sets': [done('a', 'cu', D, ago), todo('n1', 'bp', 1)]}); T = pg.wait_for_timeout
        await tab(pg, 'home'); row = pg.locator('.rlist li.recovering [data-k=biceps] b'); got = (await row.inner_text()).lower() if await row.count() else None
        check(f'left open {ago} h', got == want, got)
    # past midnight, last night's workout is still the one going
    pg = await page(b, errs, {'exercises': exs, 'categories': cats, 'programs': [prog], 'sets': [{**done('a', 'cu', day(-1), 0), 'at': now - 10 * 3600e3 + 10 * 60e3 - 20 * 60e3}, {**todo('n1', 'bp', 1), 'date': day(-1)}]}, at=f'{D}T00:10:00')
    await tab(pg, 'home'); check('a workout past midnight waits too', await pg.locator('.rlist li.recovering').count() == 0)

async def label(b, errs):
    # a label's photo, read on the phone with no Claude key
    pg = await page(b, errs, {}, phone=True); T = pg.wait_for_timeout
    shot = await pg.screenshot(type='png'); pic = {'name': 'l.png', 'mimeType': 'image/png', 'buffer': shot}
    lay = lambda *rows: [{'t': t, 'p': [0, i * 40, len(t) * 13, i * 40, len(t) * 13, i * 40 + 26, 0, i * 40 + 26]} for i, t in enumerate(rows)]
    await tab(pg, 'food'); await pg.click('[data-act=foodadd].primary'); await T(200); await pg.click('[data-t=scan]'); await T(200)
    check('a label can be photographed without a key, a meal cannot', await pg.locator('#label-photo').is_enabled() and not await pg.locator('#food-photo').is_enabled())
    if os.environ.get('SHOT'): await pg.screenshot(path=os.environ['SHOT'] + '/camera.png')
    await pg.set_input_files('#label-photo', pic); await T(500)
    check('a picture with no label says so and stays', 'No nutrition label' in await pg.inner_text('#layer') and await pg.locator('#label-photo').is_enabled(), await pg.inner_text('#layer'))
    await pg.evaluate('(l) => { phone.lines = l; }', lay('Serving size 1 bar (52g)', 'Calories 210', 'Total Fat 89 10%', 'Total Carbohydrate 23g 8%', 'Sodium 990mg 7%', 'Protein 15g'))
    await pg.set_input_files('#label-photo2', pic); await T(500); said = await pg.inner_text('.fread')
    check('the phone gets a JPEG', await pg.evaluate('phone.pic') == '/9j/')
    check('the form has the numbers, the picture and what to check', await pg.input_value('#fe-f') == '8' and await pg.input_value('#fe-weight') == '52' and await pg.locator('.fshot img').count() == 1 and 'Check the sodium' in said, said)
    if os.environ.get('SHOT'): await pg.screenshot(path=os.environ['SHOT'] + '/label.png')
    await pg.click('.fshot'); check('a tap zooms the picture', await pg.locator('.fshot.big').count() == 1)
    await pg.fill('#fe-name', 'Test bar'); await pg.fill('#fe-na', '160'); await pg.click('[data-act=foodownsave]'); await T(300); await pg.click('[data-act=fiadd]'); await T(200); await pg.click('[data-act=foodlogplate]'); await T(300)
    d = await pg.evaluate(DUMP); f = d['foods'][-1]
    check('it is saved and logged with the corrected number, without the picture', f['name'] == 'Test bar' and round(f['n']['na'] * .52) == 160 and 'shot' not in json.dumps(d['foods']) and len(d['foodlog']) == 1, f)

async def pages(b, errs):
    # the pages that lean on each other: weigh-ins, photos, age, the weekly report, the calendar, merged exercises
    rec = lambda d, kg: {'id': f'w{d}', 'measureId': 'bodyweight', 'date': d, 'value': kg}
    ex2 = {**BASE['exercises'][0], 'id': 'bp2', 'name': 'Flat Bench Press', 'max1rm': 120}
    old = [{**x, 'exerciseId': 'bp2', 'prog': None, 'run': None, 'item': None} for x in SETS(day(-3), 1, 0, True)]
    data = {'exercises': [*BASE['exercises'], ex2], 'sets': old, 'programs': [], 'records': [rec('2026-12-23', 91), rec(day(-5), 90)], 'foodlog': [FOOD(f'm{n}{i}', day(n), 600 + i * 200, 1000) for n in (-5, -4) for i in (0, 1)],
            'notes': [{'id': f'{day(-3)}|bp2', 'text': 'Seat on 4'}, {'id': f'fb|{day(-3)}', 'muscles': {}, 'joints': {'bp2': 3}, 'note': '', 'at': 1}]}
    pg = await page(b, errs, data, {'age': 210, 'scoreMap': {'hpress': 'bp2'}}); T = pg.wait_for_timeout
    more = lambda sheet: pg.click(f'#main [data-sheet="{sheet}"]')
    async def shot(n):
        if os.environ.get('SHOT'): await pg.screenshot(path=f"{os.environ['SHOT']}/pages-{n}.png")
    await tab(pg, 'cal')
    if await pg.locator(f'[data-date="{day(-5)}"]').count() == 0: await pg.click('[data-act=month][data-d="-1"]'); await T(150)
    await pg.click(f'[data-act=calday][data-date="{day(-5)}"]'); await T(150); t = await pg.inner_text('.calfood'); check("a calendar day says what you ate", '2000 of 1970 kcal' in t and '80 g' in t, t); await shot('calendar')
    await pg.click('.calfood'); await T(200); check('and opens that day in Macros', await pg.locator('#nav [data-tab=food].on').count() == 1 and await pg.locator('.fhour').count() == 2)
    # a day left open elsewhere doesn't date what you add now
    await tab(pg, 'cal'); await pg.click(f'[data-act=calday][data-date="{day(-5)}"]'); await T(200); await tab(pg, 'more'); await more('body'); await T(200)
    check('a weigh-in is for today, whatever day was on screen', await pg.input_value('#b-date') == D, await pg.input_value('#b-date'))
    await pg.click('[data-act=bodyview][data-v=photos]'); await T(150); await pg.evaluate("() => { const c = document.createElement('canvas'); c.width = c.height = 9; window.px = c.toDataURL('image/png').split(',')[1]; }")
    import base64
    px = base64.b64decode(await pg.evaluate('() => window.px'))
    await pg.set_input_files('#photo-file', {'name': 'a.png', 'mimeType': 'image/png', 'buffer': px}); await T(500)
    check('so is a photo', [x['date'] for x in (await pg.evaluate(DUMP))['photos']] == [D])
    # age
    await tab(pg, 'more'); await more('hub:strength'); await T(200); await pg.click('[data-t=strength]'); await T(200)
    check('an age no one has is left blank', await pg.input_value('[data-score=age]') == '')
    await pg.fill('[data-score=age]', '35'); await pg.locator('[data-score=age]').blur(); await T(250); await pg.fill('[data-score=age]', '210'); await pg.locator('[data-score=age]').blur(); await T(250)
    check("and can't replace a real one", (await pg.evaluate(DUMP))['settings']['age'] == 35 and await pg.input_value('[data-score=age]') == '35')
    # the weekly report
    await tab(pg, 'more'); await more('prog'); await T(200); await pg.click('[data-sheet=report]'); await T(200)
    t = await pg.inner_text('.repfood'); check('the weekly report has the food and weight it ran on', '2000 kcal' in t and '80 g protein' in t and '2 full days' in t and '198.4 lb' in t and 'down 2.2' in t, t); await shot('report')
    await pg.click('.repfood [data-act=last7]'); await T(200); check('and leads to that week of food', 'Looking back' in await pg.inner_text('#layer h1') or 'LOOKING BACK' in await pg.inner_text('#layer h1'), await pg.inner_text('#layer h1'))
    # a page that needs the key opens Settings at it
    await tab(pg, 'food'); await pg.click('.fendgo [data-act=foodask]'); await T(300); await pg.click('#layer .link[data-focus=claude]'); await T(300)
    check('Needs your key opens Settings at the key', await pg.locator('#claude[open] #st-key').is_visible()); await shot('key')
    # merging an exercise takes what hangs on it
    await tab(pg, 'more'); await more('hub:exercises'); await T(200); await pg.locator('.librow', has_text='Flat Bench Press').click(); await T(200); await pg.click('[data-act=editex]'); await T(300); await pg.click('[data-act=mergeex]'); await T(300)
    await pg.fill('#pick-q', 'bench'); await T(300); await pg.locator('#pick-list [data-act=pick][data-id=bp]').first.click(); await T(300); await pg.click('.modal [data-m=ok]'); await T(500)
    d = await pg.evaluate(DUMP); n = {x['id']: x for x in d['notes']}
    check('a merge moves the note, the joint pain and the lift picked for the score', n.get(f'{day(-3)}|bp', {}).get('text') == 'Seat on 4' and f'{day(-3)}|bp2' not in n and n[f'fb|{day(-3)}']['joints'] == {'bp': 3} and d['settings']['scoreMap'] == {'hpress': 'bp'}, (list(n), d['settings'].get('scoreMap')))
    await tab(pg, 'more'); await more('hub:exercises'); await T(200); await pg.click('[data-t=exnames]'); await T(200); await pg.click('[data-act=nmtab][data-v=pairs]'); await T(200); await pg.locator('[data-act=nmunmerge]').first.click(); await T(300); await pg.click('.modal [data-m=ok]'); await T(500)
    d = await pg.evaluate(DUMP); n = {x['id']: x for x in d['notes']}
    check('and undoing it moves them back', n.get(f'{day(-3)}|bp2', {}).get('text') == 'Seat on 4' and n[f'fb|{day(-3)}']['joints'] == {'bp2': 3} and d['settings']['scoreMap'] == {'hpress': 'bp2'}, (list(n), d['settings'].get('scoreMap')))
    # with a program, its weight leads to the weigh-ins
    np = {'id': 'np', 'name': 'Cut', 'start': '2026-12-31', 'phases': [{'rate': -0.5, 'weeks': 8}], 'burn': 2600, 'how': 'known', 'act': 1.375, 'kg': 91, 'per': 'weight', 'lean': 'auto', 'protein': 1.8, 'fat': 0.3, 'shift': 0, 'days': 4, 'checkins': []}
    pg = await page(b, errs, {**data, 'foodprogs': [np]}); T = pg.wait_for_timeout
    await tab(pg, 'food'); await pg.click('[data-act=npopen]'); await T(300); h = await pg.locator('.fbig .fsub').first.bounding_box(); check("the program's small print stays on a line or two", h['height'] < 45, h); await shot('program')
    await pg.click('button.fbig'); await T(200); check('its weight opens the weigh-ins', await pg.locator('#b-val').count() == 1)

async def homing(b, errs):
    # Home: what's left to eat, a weigh-in, the check-in; and the weekly reminders behind them
    rec = lambda d, kg: {'id': f'w{d}', 'measureId': 'bodyweight', 'date': d, 'value': kg}
    np = {'id': 'np', 'name': 'Cut', 'start': '2026-12-30', 'phases': [{'rate': -0.5, 'weeks': 8}], 'burn': 2600, 'how': 'known', 'act': 1.375, 'kg': 91, 'per': 'weight', 'lean': 'auto', 'protein': 1.8, 'fat': 0.3, 'shift': 0, 'days': 4, 'checkins': []}
    data = {'records': [rec('2026-12-28', 90.7)], 'foodprogs': [np], 'foodlog': [FOOD('a', D, 480)]}
    pg = await page(b, errs, data, phone=True); T = pg.wait_for_timeout
    async def shot(n):
        if os.environ.get('SHOT'): await pg.screenshot(path=f"{os.environ['SHOT']}/home-{n}.png")
    notes = lambda: pg.evaluate("() => Object.fromEntries(Object.entries(phone.notes).filter(([k]) => k >= 4501 && k < 4520))")
    at = lambda n, k: n.get(str(k), {}).get('at')
    ms = lambda d, h='08': pg.evaluate(f"() => +new Date('{d}T{h}:00:00')")
    tile = lambda i: pg.locator('.home .hstats').nth(1).locator('.htile').nth(i)
    await tab(pg, 'home'); await shot('due'); t = [await tile(i).inner_text() for i in range(3)]
    check('Home says what is left to eat, and asks for a weigh-in after a week', 'left' in t[0] and '120' in t[1] and 'g left' in t[1] and '200' in t[2] and 'Weigh in' in t[2], t)
    check('and that a check-in is ready', 'WEEK 1 CHECK-IN' in (await pg.inner_text('.hcheck')).upper())
    await pg.clock.run_for(3000); n = await notes()
    check('the phone is set to ask, a week on', at(n, 4511) == await ms(day(7)) and 'check-in' in n['4511']['title'] and at(n, 4501) is not None, n)
    await tile(0).click(); await T(200); check('calories open Macros', await pg.locator('#nav [data-tab=food].on').count() == 1); await tab(pg, 'home')
    await tile(2).click(); await T(200); await shot('weigh'); await pg.click('.modal [data-m=ok]'); await T(200); check('an empty weigh-in saves nothing', len((await pg.evaluate(DUMP))['records']) == 1)
    await tile(2).click(); await pg.fill('#wi-v', '199.4'); await pg.click('.modal [data-m=ok]'); await T(400)
    r = [x for x in (await pg.evaluate(DUMP))['records'] if x['date'] == D]; t = await tile(2).inner_text(); check('one tap and a number logs it for today', len(r) == 1 and abs(r[0]['value'] - 90.45) < .01 and '199.4' in t and 'today' in t, (r, t)); await shot('done')
    await tile(2).click(); await pg.fill('#wi-v', '199'); await pg.click('.modal [data-m=ok]'); await T(300); check('a second one that day replaces it', len((await pg.evaluate(DUMP))['records']) == 2)
    await pg.click('.hcheck .primary'); await T(300); check('the check-in opens from Home', await pg.locator('[data-act=npaccept]').count() >= 1)
    await pg.click('[data-act=npaccept][data-v="1"]'); await T(300); check('and Home drops it once done', await pg.locator('.hcheck').count() == 0 and await pg.locator('#nav [data-tab=home].on').count() == 1)
    # its notification: does nothing once you've weighed in, and opens the box while you haven't
    rtap = lambda pg, i: pg.evaluate("(id) => phone.on.localNotificationActionPerformed({ actionId: 'tap', notification: { id } })", i)
    await tab(pg, 'food'); await rtap(pg, 4501); await T(200); check('an old reminder opens nothing', await pg.locator('.modal').count() == 0 and await pg.locator('#nav [data-tab=food].on').count() == 1)
    pg2 = await page(b, errs, data, phone=True); await tab(pg2, 'food'); await rtap(pg2, 4511); await T(300); check('a reminder opens the weigh-in first', await pg2.locator('#wi-v').count() == 1)
    await pg2.fill('#wi-v', '199'); await pg2.click('.modal [data-m=ok]'); await T(300); await rtap(pg2, 4511); await T(300); check('then the check-in', await pg2.locator('[data-act=npaccept]').count() >= 1)
    # settings
    await tab(pg, 'more'); await pg.click('#main [data-sheet=settings]'); await T(200); await pg.click('#reminders summary'); await shot('settings')
    await pg.click('#reminders [data-k=weigh]'); await T(300); n = await notes(); check('weigh-ins can be switched off on their own', not any(k.startswith('450') for k in n) and '4511' in n, n)
    check('and the section stays open', await pg.locator('#reminders[open]').count() == 1)
    await pg.click('#reminders [data-k=check]'); await T(300); check('and check-ins too', await notes() == {}, await notes())
    await pg.click('#reminders [data-k=weigh]'); await T(200); await pg.fill('#rm-at', '19:30'); await T(300); n = await notes(); check('the time can be changed', at(n, 4501) == await pg.evaluate(f"() => +new Date('{day(7)}T19:30:00')"), n)
    # one weigh-in a week: the check-in goes by the trend, and changes nothing until it's accepted
    ago = lambda n: str(__import__('datetime').date(2027, 1, 6) - __import__('datetime').timedelta(days=n))
    weekly = {'foodprogs': [{**np, 'start': ago(35), 'checkins': [{'week': 4, 'date': ago(7), 'burn': 2600, 'full': 7, 'before': 2200, 'after': 2200}]}], 'records': [rec(ago(3 + 7 * i), 88 + i * .3) for i in range(5)], 'foodlog': [FOOD(f'k{i}{j}', ago(i), 600 + j * 200, 1000) for i in range(1, 36) for j in (0, 1)]}
    pg3 = await page(b, errs, weekly); await tab(pg3, 'home'); await pg3.click('.hcheck .primary'); await T(300); t = await pg3.inner_text('#layer'); was = (await pg3.evaluate(DUMP))['settings']['foodTargets']
    check('a check-in with one weigh-in a week goes by the trend', 'trend a week' in t.lower() and '5 weigh-ins over 4 weeks' in t and 'Not enough' not in t, t)
    if os.environ.get('SHOT'): await pg3.screenshot(path=f"{os.environ['SHOT']}/home-trend.png")
    check('and leaves the targets alone until you say so', await pg3.locator('[data-act=npaccept][data-v="0"]').count() == 1 and len(was) == 1)
    await pg3.click('[data-act=npaccept][data-v="1"]'); await T(300); check('then sets them', len((await pg3.evaluate(DUMP))['settings']['foodTargets']) == 2)
    # no targets, no weigh-ins, no program: still tidy
    pg = await page(b, errs, {}, {'foodTargets': []}); T = pg.wait_for_timeout; await tab(pg, 'home'); await shot('empty'); t = await pg.locator('.home .hstats').nth(1).inner_text(); check('with nothing set up it shows what was eaten', 'eaten' in t and 'Weigh in' in t and await pg.locator('.hcheck').count() == 0, t)

async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--no-sandbox'])
        async def one(fn):
            errs = []
            try: await fn(b, errs)
            except Exception as e: check(f'{fn.__name__}: ran to the end', False, f'{str(e)[:600]} {errs}')
            check(f'{fn.__name__}: no page errors', not errs, '; '.join(errs))
        await asyncio.gather(*[one(f) for f in (planning, watch, stale, midnight, phone, folding, circles, tapped, entered, swiped, keeping, recovering, label, pages, homing)])
        await b.close()

subprocess.run(['npx', 'vite', 'build'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
srv = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, start_new_session=True)
try:
    time.sleep(2); asyncio.run(run())
finally:
    os.killpg(srv.pid, signal.SIGTERM)
print(f'{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)

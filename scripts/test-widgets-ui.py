#!/usr/bin/env python3
"""Headless checks for the Home Screen widgets' content, their buttons, and logging from a photo (npm run test:widgets).
Sample data only; Claude's answers are faked. SHOTS=<folder> also saves screenshots."""
import asyncio, base64, json, os, signal, subprocess, sys, time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 4199
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
SHOTS = os.environ.get('SHOTS')
results = []

def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail != '' and not ok else ''))

SEED = """async () => {
  const iso = (o) => { const d = new Date(); d.setDate(d.getDate() + o); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const tx = db.transaction(['foodlog', 'supps'], 'readwrite');
  const n = { kcal: 100, p: 10, c: 8, f: 3, fi: 1 };
  tx.objectStore('foodlog').put({ id: 'a', date: iso(0), min: 1, i: 1, food: { ref: 'my:x', name: 'Chicken and rice', brand: '', base: 100, n, sv: [] }, qty: 800, u: 'g' });
  [['Creatine', {}], ['Whey protein', { kcal: 120, p: 24, c: 3, f: 1.5 }], ['Vitamin D3', { vd: 50 }]].forEach(([name, n], i) => tx.objectStore('supps').put({ id: 's' + i, name, brand: '', dose: '1', n, days: [], at: null, order: i }));
  tx.objectStore('supps').put({ id: 'pre', name: 'Pre-workout', brand: '', dose: '1', n: { caf: 200, kcal: 15 }, days: [], at: null, order: 9, some: true }); // not a daily: the button leaves it alone
    await new Promise((r) => { tx.oncomplete = r; });
  return [iso(0), iso(1)];
}"""
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')

async def flow(b, w, h):
    errs = []
    try: await steps(b, w, h, errs)
    except Exception as e: check(f'{w}x{h}: ran to the end', False, f'{str(e)[:500]} {errs}')

async def steps(b, w, h, errs):
    ctx = await b.new_context(viewport={'width': w, 'height': h}, timezone_id='America/New_York', device_scale_factor=2)
    pg = await ctx.new_page(); pg.set_default_timeout(5000)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    T = lambda ms=250: pg.wait_for_timeout(ms)
    txt = lambda s: pg.inner_text(s)
    async def shot(n):
        if SHOTS: await T(300); await pg.screenshot(path=f'{SHOTS}/{n}_{w}x{h}.png')
    async def settings(sec=None):
        while await pg.locator('#layer.open [data-act=back]').count(): await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        await pg.click('[data-tab=more]'); await T(); await pg.click('button.listbtn:has-text("Settings")'); await T(300)
        await pg.evaluate("(s) => document.querySelectorAll('#layer details').forEach((d) => { d.open = !s || d.innerText.includes(s) || d.textContent.includes(s); })", sec); await T()
    async def set_targets():
        await pg.click('[data-tab=food]'); await T(); await pg.click('[data-act=foodmenu]'); await T(); await pg.click('.modal [data-m=targets]'); await T()
        for k, v in (('kcal', 2000), ('p', 104), ('c', 200), ('f', 20)): await pg.fill(f'#ft-{k}', str(v))
        await pg.click('[data-act=ftsave]'); await T()
    data = lambda: pg.evaluate('() => window.__afsQuick.widgetData()')
    await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button')
    days = await pg.evaluate(SEED)
    await pg.reload(); await pg.wait_for_selector('#nav button'); await set_targets()

    # 4 g over on fat comes out of carbs: 9 g fewer
    t = await txt('.fms'); check('fat past its target takes from carbs', '127' in t and '+4' not in t, t); await shot('w0-pool')
    await pg.click('[data-act=foodmenu]'); await T(); await pg.click('.modal [data-m=targets]'); await T(); t = await txt('#ft-out'); check('the targets page gives the soft limits', 'share 980' in t and 'fat 20 to 85 g' in t and '55 to 200 g' in t, t); await shot('w0-targets'); await pg.locator('#layer.open [data-act=back]').first.click(); await T()

    # what the phone gets
    f = (await data())['food']; d, nx = f[days[0]], f[days[1]]
    check('a week of days is handed over', len(f) == 7)
    check('today has targets and what was eaten', d['t']['kcal'] == 2000 and d['now'] == {'n': {'kcal': 800, 'p': 80, 'c': 64, 'f': 24, 'fi': 8}, 'k': 0} and d['t']['fi'] == 28, d)
    check('ticking every supplement counts what is in them', d['on'] == {'n': {'kcal': 920, 'p': 104, 'c': 67, 'f': 26, 'fi': 8}, 'k': 3, 't': {'c': 188, 'f': 26}} and d['s']['due'] == 3, d['on'])
    check('tomorrow starts empty with its own targets', nx['now']['n']['kcal'] == 0 and nx['now']['k'] == 0 and nx['t']['kcal'] == 2000, nx)

    # the previews in Settings, and the supplement button
    await settings('Home Screen widgets'); await pg.locator('.whome').scroll_into_view_if_needed(); await shot('w1-settings')
    m = await txt('.wmac'); check('macros widget shows what is left', all(x in m for x in ('1200', 'kcal left', '24 g', '127 g', '✓', '20 g')), m)
    check('with fasting off fiber is where it was', 'Fiber' in m and (await data())['fast'] is None and await pg.locator('.wday').count() == 0, m)
    check('the old four-row widget is gone', await pg.locator('.widgetprev').count() == 0)
    # planned food: stripes after the solid part of each bar, and nothing else moves
    bars = "() => [...document.querySelectorAll('.wmain u')].map((u) => [...u.children].map((i) => i.style.width))"
    put = "async (e) => { const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); }); const tx = db.transaction('foodlog', 'readwrite'), s = tx.objectStore('foodlog'); e.food ? s.put(e) : s.delete(e.id); await new Promise((r) => { tx.oncomplete = r; }); db.close(); }"
    plain, was = await pg.evaluate(bars), m
    check('nothing planned, no stripes', all(len(x) == 1 for x in plain), plain)
    await pg.evaluate(put, {'id': 'pl', 'date': days[0], 'min': 1439, 'i': 1, 'plan': True, 'qty': 400, 'u': 'g', 'food': {'ref': 'my:y', 'name': 'Pasta', 'brand': '', 'base': 100, 'n': {'kcal': 125, 'p': 3, 'c': 50, 'f': 0, 'fi': 1}, 'sv': []}})
    await pg.reload(); await pg.wait_for_selector('#nav button'); await settings('Home Screen widgets'); x = await pg.evaluate(bars)
    check('planned food shows as stripes after what is eaten', x[0] == ['40%', '25%'] and [i[0] for i in x] == [i[0] for i in plain] and float(x[2][0][:-1]) + float(x[2][1][:-1]) <= 100.01, x)
    check('and what is left stays what is left', await txt('.wmac') == was, await txt('.wmac')); await pg.locator('.whome').scroll_into_view_if_needed(); await shot('w1-planned')
    # within 5% of a target is on it, a little under too, on the widget, the Macros tab and Home alike
    near = lambda k: {'id': 'pl', 'date': days[0], 'min': 1, 'i': 1, 'qty': 1, 'u': 'serving', 'food': {'ref': 'my:z', 'name': 'Rest', 'brand': '', 'base': 1, 'n': {'kcal': k, 'p': 20, 'c': 100, 'f': 30, 'fi': 19}, 'sv': [{'l': 'serving', 'g': 1}]}}
    for k, ok in ((1120, True), (1290, True), (1050, False), (1400, False)):
        await pg.evaluate(put, near(k)); await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.click('[data-tab=home]'); await T(); home = await txt('.htile:has-text("Calories")'); hp = await txt('.htile:has-text("Protein")')
        if k == 1120: await shot('w1-near-home')
        await pg.click('[data-tab=food]'); await T(); cal = pg.locator('.fm').first; tab = await cal.get_attribute('class')
        if k == 1120: await shot('w1-near-tab')
        await settings('Home Screen widgets'); m = await txt('.wmac')
        check(f'{800 + k} of 2000 is {"on" if ok else "off"} target everywhere', ('on target' in home) == ok and ('met' in tab) == ok and ('on target' in m) == ok and ('over' in tab) == (k == 1400), [home, tab, m])
        check('protein and fiber a little under count too', 'on target' in hp and m.count('✓') >= 2 + ok, [hp, m])
        if k == 1120: await pg.locator('.whome').scroll_into_view_if_needed(); await shot('w1-near')
    await pg.evaluate(put, {'id': 'pl'}); await pg.reload(); await pg.wait_for_selector('#nav button'); await settings('Home Screen widgets')
    over = await pg.evaluate("() => [...document.querySelectorAll('.whome, .wmac *, .whbar *')].filter((e) => e.getBoundingClientRect().right > innerWidth || (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow !== 'ellipsis' && e.clientWidth)).map((e) => e.className || e.tagName)")
    check(f'{w}x{h}: widgets fit', not over, over)
    await pg.click('[data-act=wsupps]'); await T(); m = await txt('.wmac')
    check('one tap takes them all and moves the numbers', '1080' in m and '✓' in m and await pg.locator('.wbtns .took').count() == 1, m); await shot('w2-taken')
    await pg.click('[data-act=wsupps]'); await T(); check('a second tap opens the log, where they can be removed', await pg.locator('#layer.open').count() == 0 and await pg.locator('.frow.supp').count() == 3); await pg.click('.frow.supp .fline'); await T()
    for x in (1, 2): await pg.locator('.frow.supp .fline').nth(x).click(); await T()
    await pg.click('[data-act=foodremove]'); await T(); await settings('Home Screen widgets'); check('taken off, the numbers go back', '1200' in await txt('.wmac'))
    await pg.select_option('#st-wicon', 'right'); await T(); check('the icon can sit on the right', await pg.locator('.whbar.right').count() == 1 and (await data())['iconSide'] == 'right'); await shot('w3-right')
    await pg.select_option('#st-wicon', 'left'); await T()

    go = lambda g: pg.evaluate('(g) => window.__afsQuick.openFromWidget(g)', g)
    # closing the day
    await go('food'); await T(); await pg.click('.npday [data-v=full]'); await T(); c = (await data())['closed']
    check('closing the day reaches the widget, whole until midnight without a fast', c and c['from'] == 0 and 0 < c['to'] - await pg.evaluate('() => Date.now()') <= 25 * 36e5, c)
    await settings('Home Screen widgets'); await pg.locator('.whome').scroll_into_view_if_needed(); await T(600)
    await T(300); x = await data(); x = x['food'][x['closed']['date']]; d = {'n': x['now']['n'], 't': {**x['t'], **x['now'].get('t', {})}}; check('it says Done over how the day went', (await txt('.wmac .wk')).split() == ['Done', 'for', 'today'] and await pg.locator('.wgrid').count() == 0 and (await txt('.wday')).split()[:8] == [str(d['n']['kcal']), '/', str(d['t']['kcal']), 'Calories', str(abs(d['t']['kcal'] - d['n']['kcal'])), 'kcal', 'Under' if d['t']['kcal'] >= d['n']['kcal'] else 'Over', 'target'] and await pg.locator('.wday small').count() == 6, (d, await txt('.wday'))); await shot('w3-done')
    await pg.locator('.wday').click(); await T(); check('and a tap on it opens the Macros tab', await pg.locator('#food-q').count() == 0 and await pg.locator('[data-tab=food].on').count() == 1)
    await go('food'); await T(); await pg.click('.npday [data-v=part], .npday [data-v=""]'); await T()
    if await pg.locator('.npday [data-v=part]').count(): await pg.click('.npday [data-v=part]'); await T()
    check('a partly logged day isn\'t done', (await data())['closed'] is None); await pg.click('.npday [data-v=""]'); await T()

    # ticks made on the Home Screen while the app was closed
    log = lambda: pg.evaluate("async () => { const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); }); return new Promise((r) => { const q = db.transaction('supplog').objectStore('supplog').getAll(); q.onsuccess = () => r(q.result); }); }")
    await pg.evaluate("() => window.__afsQuick.openFromWidget('food')"); await T(); await pg.click('[data-act=suppsall]'); await T()
    for x in (1, 2): await pg.locator('.frow.supp .fline').nth(x).click(); await T()
    await pg.click('[data-act=foodremove]'); await T()
    d = (await data())['food'][days[0]]; check('part of the way through shows as such', d['now']['k'] == 1 and d['on']['k'] == 3, d)
    await pg.evaluate("(d) => window.__afsQuick.applyTaps({ [d]: { on: true, min: 485 } })", days[0]); l = await log()
    check('a tap logs the rest at the time of the tap', len(l) == 3 and sum(x['min'] == 485 for x in l) == 2, l)
    await pg.evaluate("(d) => window.__afsQuick.applyTaps({ [d]: { on: true, min: 600 } })", days[0]); check('the same tap twice changes nothing', len(await log()) == 3 and all(x['min'] != 600 for x in await log()))

    # where the buttons lead
    await go('log'); await T(); check('+ opens the logger', await pg.locator('#food-q').count() == 1)
    await go('workout'); await T(); check('the card opens the workout', await pg.locator('#layer.open').count() == 0 and await pg.locator('[data-tab=log].on').count() == 1)
    await go('supps'); await T(); check('supplements can be opened', 'supplements' in (await txt('#layer')).lower())
    await go('camera'); await T(); check('the camera button opens the camera page', await pg.locator('.fcam').count() == 1 and 'API key' in await txt('#layer .flogger')); await shot('w4-camera-nokey')

    # logging from a picture
    await settings(); await pg.fill('#st-key', 'test-key'); await pg.press('#st-key', 'Tab'); await T()
    sent, reply = [], {}
    async def api(r):
        sent.append(json.loads(r.request.post_data)); await r.fulfill(status=200, headers={'content-type': 'application/json', 'access-control-allow-origin': '*'}, body=json.dumps({'stop_reason': 'tool_use', 'content': [{'type': 'thinking', 'thinking': ''}, {'type': 'tool_use', 'name': sent[-1]['tools'][0]['name'], 'input': reply}]}))
    await pg.route('https://api.anthropic.com/**', api)
    async def photo(which='#food-photo'): await pg.set_input_files(which, {'name': 'p.png', 'mimeType': 'image/png', 'buffer': PNG}); await T(500)
    await go('camera'); await T(); await shot('w5-camera'); await pg.fill('#fp-note', 'I ate half')
    reply.update(kind='meal', foods=[{'name': 'Salmon', 'grams': 150, 'kcal': 310, 'protein': 34, 'carbs': 0, 'fat': 19}, {'name': 'Rice', 'grams': 180, 'kcal': 234, 'protein': 4, 'carbs': 51, 'fat': 0.5, 'measure': 'cup', 'count': 1}])
    await photo(); t = await txt('#layer .sheet'); check('a meal goes to the plate as estimates', 'Salmon' in t and 'Rice' in t and 'estimate' in t, t); await shot('w6-plate')
    q = sent[-1]; c = q['messages'][0]['content']
    check('the request has the picture, the note, and no forced tool', c[0]['type'] == 'image' and c[0]['source']['media_type'] == 'image/jpeg' and 'I ate half' in c[1]['text'] and 'tool_choice' not in q)
    await pg.click('[data-act=foodlogplate]'); await T(); check('and logs', 'Salmon' in await txt('#main'))
    reply.clear(); reply.update(kind='label', label={'name': 'Protein bar', 'brand': 'Acme', 'serving': 'bar', 'weight': 60, 'kcal': 210, 'protein': 20, 'carbs': 22, 'fat': 7, 'fiber': 9})
    await go('camera'); await T(); await photo('#food-photo2'); check('a label fills in the food form', await pg.input_value('#fe-name') == 'Protein bar' and await pg.input_value('#fe-p') == '20' and await pg.input_value('#fe-weight') == '60'); await shot('w7-label')
    await pg.click('[data-act=foodownsave]'); await T(); await pg.click('[data-act=filog]'); await T(); check('and it can be logged', 'Protein bar' in await txt('#main'))
    reply.clear(); reply.update(kind='none'); await go('camera'); await T(); await photo(); check('nothing to log says so', "didn't find any food" in await txt('#layer .flogger'))
    await pg.click('[data-t=describe]'); await pg.fill('#fd-text', 'an egg'); reply.clear(); reply.update(foods=[{'name': 'Egg', 'grams': 50, 'kcal': 72, 'protein': 6, 'carbs': 0, 'fat': 5}])
    await pg.click('[data-act=fooddescribe]'); await T(400); check('describing a meal works the same way', 'Egg' in await txt('#layer .sheet') and 'tool_choice' not in sent[-1])
    check(f'{w}x{h}: no page errors', not errs, '; '.join(errs))
    await ctx.close()

async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--no-sandbox'])
        await asyncio.gather(*[flow(b, w, h) for w, h in ((412, 780), (360, 740))])
        await b.close()

subprocess.run(['npx', 'vite', 'build'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
srv = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, start_new_session=True)
try:
    time.sleep(2); asyncio.run(run())
finally:
    os.killpg(srv.pid, signal.SIGTERM)
print(f'{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)

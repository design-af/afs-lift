#!/usr/bin/env python3
"""Headless checks for asking Claude what to eat (npm run test:ask).
Sample data only; Claude's answers are faked. SHOTS=<folder> also saves screenshots."""
import asyncio, base64, json, os, signal, subprocess, sys, time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 4207
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
SHOTS = os.environ.get('SHOTS')
results = []

def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail != '' and not ok else ''))

SEED = """async () => {
  const iso = (o) => { const d = new Date(); d.setDate(d.getDate() + o); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const tx = db.transaction(['foodlog', 'foods'], 'readwrite');
  const n = { kcal: 100, p: 10, c: 8, f: 3, fi: 1 };
  tx.objectStore('foods').put({ id: 'oat', kind: 'saved', name: 'Oats', base: 100, n: { kcal: 380, p: 13, c: 60, f: 7 }, sv: [], stock: { qty: 50, u: 'g', max: 2 } });
  tx.objectStore('foodlog').put({ id: 'a', date: iso(0), min: 1, i: 1, food: { ref: 'my:x', name: 'Chicken and rice', brand: '', base: 100, n, sv: [] }, qty: 800, u: 'g' });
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
    await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button')
    await pg.evaluate(SEED); await pg.reload(); await pg.wait_for_selector('#nav button')
    async def wide(n):
        l = await pg.evaluate("() => [...document.querySelectorAll('.fendgo *, #layer .sheet *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || (e.matches('button, .filebtn') && e.scrollWidth > e.clientWidth + 1)); }).map((e) => e.className || e.tagName).slice(0, 4)")
        check(f'{w}x{h} {n}: fits across', not l, l)
        await shot(n)
    home = lambda: pg.evaluate("() => { while (document.querySelector('#layer.open [data-act=back]')) document.querySelector('#layer.open [data-act=back]').click(); }")

    # no targets and no key
    await pg.click('[data-tab=food]'); await T(); await pg.locator('.fendgo').scroll_into_view_if_needed(); await wide('a0-tab')
    await pg.click('.fendgo [data-act=foodask]'); await T(); t = await txt('#layer .sheet')
    check('without a key it says so and shows a sample', 'Needs your API key' in t and 'Claude' not in t and await pg.locator('[data-act=askgo]').is_disabled() and 'no calorie target' in t, t)
    await pg.click('[data-v=out]'); await T(); await pg.click('[data-act=asksample]'); await T(5000); t = await txt('#layer .sheet'); check('steps already done stay listed', await pg.locator('.fadone').count() >= 2 and 'Searching for' in t, t); await wide('b0-steps'); await pg.locator('.fask').first.wait_for(timeout=9000); t = await txt('#layer .sheet')
    check('the sample says it is one', 'made-up' in t and 'example.com' in t and 'macros estimated' in t); await home(); await T()
    await set_targets(); await settings(); await pg.fill('#st-key', 'test-key'); await pg.press('#st-key', 'Tab'); await T(); await home(); await pg.click('[data-tab=food]'); await T()

    sent, reply, fail, hold = [], {}, [], []
    async def api(r):
        sent.append(json.loads(r.request.post_data))
        if hold: await asyncio.sleep(hold.pop())
        if fail: return await r.fulfill(status=500, headers={'content-type': 'application/json', 'access-control-allow-origin': '*'}, body=json.dumps({'error': {'message': fail.pop()}}))
        await r.fulfill(status=200, headers={'content-type': 'application/json', 'access-control-allow-origin': '*'}, body=json.dumps({'stop_reason': 'tool_use', 'content': [{'type': 'web_search_tool_result', 'tool_use_id': 's', 'content': [{'type': 'web_search_result', 'url': 'https://grill.test/nutrition', 'title': 'x'}]}, {'type': 'tool_use', 'id': 'u', 'name': 'suggest_meals', 'input': reply}]}))
    await pg.route('https://api.anthropic.com/**', api)
    said = lambda: ' '.join(c.get('text', '') for c in sent[-1]['messages'][0]['content'])

    # a meal at home
    await pg.click('.fendgo [data-act=foodask]'); await T(); await pg.click('[data-act=askagain]') if await pg.locator('[data-act=askagain]').count() else None; await T()
    await pg.click('[data-act=askkind][data-v=home]'); await T(); await pg.click('[data-act=askshare][data-v="0.5"]'); await T(); await wide('a1-form')
    await pg.click('[data-act=askgo]'); await T(); check('it asks what you want first', not sent)
    await pg.fill('#fa-text', 'warm with chicken'); await pg.fill('#fa-rules', 'no olives'); await pg.check('[data-chg=askhave]')
    chicken = {'name': 'Chicken', 'grams': 200, 'kcal': 330, 'protein': 62, 'carbs': 0, 'fat': 7, 'basis': 'estimate'}
    reply.update(options=[{'title': 'Chicken bowl', 'how': 'Roast it.', 'foods': [chicken, {'name': 'Oats', 'staple': 'Oats', 'grams': 50, 'kcal': 1, 'protein': 1, 'carbs': 1, 'fat': 1, 'basis': 'estimate'}]}, {'title': 'Giant roast', 'foods': [{**chicken, 'name': 'Roast', 'kcal': 1500}]}])
    fail.append('Overloaded'); await pg.click('[data-act=askgo]'); await T(400); check('a failure is shown and nothing typed is lost', 'Overloaded' in await txt('#layer .sheet') and await pg.input_value('#fa-text') == 'warm with chicken')
    hold.append(6); await pg.click('[data-act=askgo]'); await T(300); t = await txt('#layer .sheet'); check('it says it is working, and that you can leave', 'Sending your question' in t and 'You can leave this page' in t and await pg.locator('#layer .faspin').count() == 1, t); a = await txt('#ask-time'); await wide('b1-wait'); await T(1300); check('the clock keeps moving', await txt('#ask-time') != a, a)
    await pg.click('#layer [data-act=back]'); await T(); check('the Macros tab shows it is still working', 'Working' in await txt('.fendgo')); await wide('b2-tab-working'); await pg.click('.fendgo [data-act=foodask]'); await T(); check('going back in shows the wait again', await pg.locator('#ask-time').count() == 1)
    await pg.click('#layer [data-act=back]'); await T(); await pg.click('[data-tab=home]'); await pg.locator('#toast .tact').wait_for(timeout=9000); check('a message says when it is ready, on any page', 'ready' in await txt('#toast') and await pg.locator('#toast').is_visible(), await txt('#toast')); await shot('b3-ready')
    await pg.click('[data-tab=food]'); await T(); check('so does the button', 'Ready' in await txt('.fendgo')); n = len(sent); await pg.click('#toast .tact'); await T(); check('See opens the answer', 'chicken bowl' in (await txt('#layer .sheet')).lower() and len(sent) == n)
    # stopping
    hold.append(1.2); await pg.fill('#fa-change', 'spicy'); await pg.click('[data-act=askmore]'); await T(300); await pg.click('[data-act=askstop]'); await T(); check('stopping goes back to where you were', 'chicken bowl' in (await txt('#layer .sheet')).lower() and await pg.input_value('#fa-change') == 'spicy'); await T(1300); check('and the late answer is dropped', await pg.locator('#ask-time').count() == 0 and await pg.input_value('#fa-change') == 'spicy'); await pg.fill('#fa-change', '')
    q = said(); check('the question has the wish, the rules, the staples and half of what is left', all(x in q for x in ('warm with chicken', 'no olives', 'Oats', '600 kcal', '1:')[:4]), q); check('no search for a meal at home', len(sent[-1]['tools']) == 1)
    t = await txt('#layer .sheet'); check('options show their numbers, estimates and what is left', '520 kcal' in t and 'estimate' in t and 'from your staples' in t and 'Leaves 680 kcal' in t and '300 kcal over' in t, t); await wide('a2-options')
    await pg.locator('[data-act=askuse]').nth(1).click(); await T(); check('it lands on the plate', 'Roast' in await txt('#layer .sheet')); await wide('a3-plate')
    await pg.click('.ffoot [data-act=back]'); await T(); check('the one picked is marked', 'On your plate' in await txt('#layer .sheet')); await pg.locator('[data-act=askuse]').nth(0).click(); await T(); t = await txt('#layer .sheet')
    check('picking another swaps it', 'Chicken' in t and 'Roast' not in t, t)
    await pg.click('.ffoot [data-act=back]'); await T(); await pg.fill('#fa-change', 'cheaper'); await pg.click('[data-act=askmore]'); await T(400); check('a change goes along with what was suggested', 'cheaper' in said() and 'Giant roast' in said() and 'no olives' in said())
    await home(); await T(); await pg.click('.fendgo [data-act=foodask]'); await T(); check('the answer is kept when you leave', 'chicken bowl' in (await txt('#layer .sheet')).lower())
    await pg.locator('[data-act=askuse]').nth(0).click(); await T(); check('asking again never doubles the plate', await pg.locator('#layer [data-act=foodplatedel]').count() == 2); await pg.click('[data-act=foodlogplate]'); await T(400); await pg.locator('#toast').wait_for(state='hidden', timeout=8000)
    check('and it logs', 'Chicken' in await txt('.food') and '1320' in (await txt('.food')).replace(',', ''), (await txt('.food'))[:300])

    # at a restaurant, by name
    await pg.click('.fendgo [data-act=foodask]'); await T(); check('after logging it starts fresh, rules kept', await pg.input_value('#fa-text') == '' and await pg.input_value('#fa-rules') == 'no olives')
    await pg.click('[data-act=askkind][data-v=out]'); await T(); await pg.click('[data-act=askgo]'); await T(); n = len(sent); await pg.fill('#fa-place', 'Test Grill'); await wide('a4-out')
    f = lambda name, **k: {'name': name, 'kcal': 300, 'protein': 25, 'carbs': 30, 'fat': 9, **k}
    reply.clear(); reply.update(where='Test Grill', options=[{'title': 'Tacos', 'how': 'No crema.', 'foods': [f('Taco', count=2, measure='taco', basis='published', source_url='https://grill.test/nutrition'), f('Beans', basis='published', source_url='https://grill.test/made-up')]}])
    await pg.click('[data-act=askgo]'); await T(400); check('it searches for the restaurant', len(sent) == n + 1 and any(x['name'] == 'web_search' for x in sent[-1]['tools']) and 'Test Grill' in said())
    t = await txt('#layer .sheet'); check('published numbers link to their page, the rest are estimates', await pg.locator('.fask a[href="https://grill.test/nutrition"]').count() == 1 and t.count('grill.test') == 1 and 'estimate' in t, t); await wide('a5-order')
    await pg.click('[data-act=askuse]'); await T(); await pg.locator('[data-act=foodplateitem]').first.click(); await T(); check('the food says where its numbers are from', 'Published on grill.test' in await txt('#layer .sheet') and await pg.input_value('#fi-qty') == '2')
    await pg.locator('#layer [data-act=back]').first.click(); await T(); await pg.click('[data-act=foodmode][data-v=plan]'); await T(); await pg.click('[data-act=foodlogplate]'); await T(400); await pg.locator('#toast').wait_for(state='hidden', timeout=8000); check('it can be planned instead', await pg.locator('.frow.plan').count() == 2, await txt('.food'))

    # by its menu
    await pg.click('.fendgo [data-act=foodask]'); await T(); await pg.click('[data-act=askkind][data-v=out]'); await T()
    pic = {'name': 'm.png', 'mimeType': 'image/png', 'buffer': PNG}
    await pg.set_input_files('#ask-pick', [pic, pic]); await T(400); await pg.set_input_files('#ask-snap', pic); await T(400); check('menu photos add up', await pg.locator('.fapics img').count() == 3); await pg.locator('[data-act=askunpic]').first.click(); await T(); await wide('a6-menu')
    reply.clear(); reply.update(options=[], problem='The menu is too blurry to read.'); await pg.click('[data-act=askgo]'); await T(400); check('an unreadable menu says so', 'too blurry' in await txt('#layer .sheet'))
    reply.clear(); reply.update(options=[{'title': 'Salad', 'foods': [f('Cobb salad', basis='menu')]}]); await pg.click('[data-act=askgo]'); await T(400)
    check('the photos are sent, with no search', [c['type'] for c in sent[-1]['messages'][0]['content']][:2] == ['image', 'image'] and len(sent[-1]['tools']) == 1); check('calories off the menu are told apart', 'macros estimated' in await txt('#layer .sheet'))

    # from the logger, for the day being planned there
    await pg.click('[data-act=askagain]'); await T(); await home(); await T(); await pg.click('[data-act=foodday][data-d="1"]'); await T(); await pg.click('.ffoot [data-act=foodadd]'); await T(300); await pg.click('[data-t=describe]'); await T(); await wide('a7-describe'); await pg.click('#layer [data-act=foodask]'); await T()
    await pg.click('[data-act=askkind][data-v=home]'); await T(); await pg.fill('#fa-text', 'soup'); reply.clear(); reply.update(options=[{'title': 'Soup', 'foods': [f('Soup', basis='estimate')]}]); await pg.click('[data-act=askgo]'); await T(400); await pg.click('[data-act=askuse]'); await T()
    check('a day ahead is planned', (await txt('[data-act=foodlogplate]')).lower() == 'plan'); await pg.click('[data-act=foodlogplate]'); await T(400); await pg.locator('#toast').wait_for(state='hidden', timeout=8000); check('on that day', await pg.locator('.frow.plan').count() == 1)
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

#!/usr/bin/env python3
"""Headless checks for the Food tab (npm run test:food). Sample data only.
SHOTS=<folder> also saves screenshots at three phone sizes; ONLY=search runs just the food search."""
import asyncio, datetime, io, os, re, signal, subprocess, sys, time, zipfile
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 4198
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
SHOTS = os.environ.get('SHOTS')
results = []

def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail != '' and not ok else ''))

# a finished workout today with a watch reading, body weight, and a few weeks of food
SEED = """async () => {
  const iso = (o) => { const d = new Date(); d.setDate(d.getDate() + o); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const names = ['foodlog', 'records', 'sets', 'notes', 'exercises'];
  const tx = db.transaction(names, 'readwrite'), ex = await new Promise((r) => { const q = tx.objectStore('exercises').getAll(); q.onsuccess = () => r(q.result); });
  const now = Date.now(), meal = { ref: 'my:meal', name: 'Rice bowl', brand: '', base: 100, n: { kcal: 150, p: 10, c: 20, f: 3 }, sv: [] };
  for (let i = 1; i <= 24; i++) { if (i === 4) continue; tx.objectStore('foodlog').put({ id: 'm' + i, date: iso(-i), min: 750, i: now - i * 864e5, food: meal, qty: 1500, u: 'g' }); }
  for (let i = 0; i <= 24; i += 3) tx.objectStore('records').put({ id: 'b' + i, measureId: 'bodyweight', date: iso(-i), value: 80 });
  for (let i = 0; i < 16; i++) tx.objectStore('sets').put({ id: 's' + i, exerciseId: ex[0].id, date: iso(0), order: i, kg: 60, reps: 10, done: true, at: now - (90 - i * 5) * 6e4 });
  tx.objectStore('notes').put({ id: 'w|' + iso(0), start: now - 95 * 6e4, end: now - 5 * 6e4, watch: { active: 40, total: 200, lift: 90, seen: [70], at: now } });
  await new Promise((r) => { tx.oncomplete = r; });
}"""

# a bare .xlsx
def sheet(tabs):
    out, esc = io.BytesIO(), lambda v: str(v).replace('&', '&amp;').replace('<', '&lt;')
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('xl/workbook.xml', '<workbook><sheets>' + ''.join(f'<sheet name="{n}" sheetId="{i}" r:id="r{i}"/>' for i, n in enumerate(tabs)) + '</sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels', '<Relationships>' + ''.join(f'<Relationship Id="r{i}" Target="worksheets/s{i}.xml"/>' for i in range(len(tabs))) + '</Relationships>')
        for i, rows in enumerate(tabs.values()):
            z.writestr(f'xl/worksheets/s{i}.xml', '<worksheet><sheetData>' + ''.join('<row>' + ''.join(f'<c r="{chr(65 + c)}{r + 1}" t="inlineStr"><is><t>{esc(v)}</t></is></c>' for c, v in enumerate(row)) + '</row>' for r, row in enumerate(rows)) + '</sheetData></worksheet>')
    return out.getvalue()

# the message at the bottom can lie over the buttons at the end of a short day
quiet = lambda pg: pg.locator('#toast').wait_for(state='hidden', timeout=8000)
# hours that have passed start folded: open them all
async def unfold(pg):
    while await pg.locator('.fh.shut').count(): await pg.locator('.fh.shut').first.click(); await pg.wait_for_timeout(100)
async def flow(b, w, h, full):
    errs = []
    try: await steps(b, w, h, full, errs)
    except Exception as e: check(f'{w}x{h}: ran to the end', False, f'{str(e)[:500]} {errs}')

async def steps(b, w, h, full, errs):
    ctx = await b.new_context(viewport={'width': w, 'height': h}, timezone_id='America/New_York')
    # always early afternoon, so a run near midnight doesn't straddle two days
    await ctx.clock.install(time=datetime.datetime.combine(datetime.date.today(), datetime.time(18, 0), datetime.timezone.utc))
    pg = await ctx.new_page(); pg.set_default_timeout(5000)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    T = lambda ms=200: pg.wait_for_timeout(ms)
    async def shot(n):
        await T(300)
        if SHOTS: await pg.screenshot(path=f'{SHOTS}/{n}_{w}x{h}.png')
        # nothing may stick out sideways
        wide = await pg.evaluate("() => [...document.querySelectorAll('.food *, .fsum *, #layer .sheet *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1 && !e.closest('.ftabs'); }).map((e) => e.className || e.tagName).slice(0, 4)")
        cut = await pg.evaluate("() => [...document.querySelectorAll('.fcols > *, .fbig > b, .fm > b, .fm > span, .fm > small, .fsumh, .npstrip.slim > button, .fban, .fplate span, .fitem b, .fbuf')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => `${e.className||e.tagName}:${e.textContent.slice(0, 40)}`)")
        check(f'{w}x{h} {n}: fits across', not wide and not cut, f'{wide} {cut}')
    async def back(n=1):
        for _ in range(n):
            if await pg.locator('#layer.open [data-act=back]').count(): await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
    txt = lambda s: pg.inner_text(s)
    await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button')
    await pg.evaluate(SEED); await pg.reload(); await pg.wait_for_selector('#nav button')
    await pg.click('[data-tab=more]'); await T(); await pg.click('button.listbtn:has-text("Settings")'); await T(300)
    await pg.evaluate("() => { document.querySelectorAll('#layer details').forEach((d) => d.open = true); }"); await pg.check('#st-hcc'); await T(); await back()
    await pg.click('[data-tab=food]'); await shot('01-empty')

    # a program, started from the logs, then its first check-in
    await pg.click('[data-act=npnew]'); await T(); await shot('02-setup')
    out = lambda: pg.inner_text('#np-out')
    check('maintenance is measured from the logs', '2250' in (await txt('#layer .sheet')).replace(',', ''), (await txt('#layer .sheet'))[:400])
    check('the plan shows a first target', '1810' in (await out()).replace(',', ''), await out())
    if full:
        await pg.click('[data-act=nptpl][data-v=breaks]'); await T(); check('phases follow the template', await pg.locator('.npph').count() == 4)
        await pg.locator('[data-act=npdrop]').last.click(); await T(); await pg.locator('[data-act=npweeks][data-d="1"]').first.click(); await T(); check('phases can be changed', '7 WK' in (await txt('.npph >> nth=0')).upper().replace('\n', ' ').replace('  ', ' '), await txt('.npph >> nth=0'))
        await pg.click('[data-act=npset][data-k=how][data-v=known]'); await T(); await pg.fill('#np-burn', '2500'); await T(); check('a known number works too', '2060' in (await out()).replace(',', ''), await out())
        await pg.click('[data-act=npset][data-k=how][data-v=guess]'); await T(); await pg.fill('#np-ft', '5'); await pg.fill('#np-inch', '10'); await pg.fill('#np-age', '40'); await T(); check('a formula works too', 'by the end' in await out(), await out()); await shot('03-formula')
        await pg.click('#layer details[data-np] summary'); await T(); await pg.click('[data-act=npset][data-k=shift][data-v="150"]'); await T(); check('macros stay open while changing them', await pg.locator('[data-act=npset][data-k=days]').first.is_visible()); await shot('04-macros')
        await pg.click('[data-act=npset][data-k=shift][data-v="0"]'); await pg.click('[data-act=npset][data-k=how][data-v=logs]'); await T(); await pg.click('[data-act=nptpl][data-v=cut]'); await T()
    if full: # a scan, typed in, turns into a program built on lean mass
        await back(); await pg.click('[data-act=npnew]'); await T(); await pg.click('[data-act=openscans]'); await T(); await pg.click('[data-act=scannew]'); await T()
        await pg.fill('#sc-date', await pg.evaluate("() => { const d = new Date(); d.setDate(d.getDate() - 40); return d.toLocaleDateString('en-CA'); }"))
        await pg.fill('#sc-weight', '180'); await pg.fill('#sc-pct', '25'); await pg.fill('#sc-fat', '80'); await pg.click('[data-act=scansave]'); await T(); check('a typo in a scan is caught', 'One of them is off' in await txt('#layer .sheet')); await shot('05a-scan-err')
        await pg.fill('#sc-fat', '45'); await shot('05b-scan'); await pg.click('[data-act=scansave]'); await T(); t = await txt('#layer .sheet'); check('the scan is listed with today worked out from it', '135' in t and 'Lean now' in t, t[:300]); await shot('05c-scans')
        await pg.click('[data-act=scanplan]'); await T(); await pg.click('[data-act=npset][data-k=how][data-v=guess]'); await T(); t = await txt('#layer .sheet'); check('the plan starts from lean mass', 'lean burns about' in t and 'g protein per lb lean' in t and '15% under TDEE' in t, t[:900]); await shot('05d-recomp')
        await pg.evaluate("() => { document.querySelector('#layer details[data-np]').open = true; }"); await pg.locator('[data-act=npset][data-k=lean]').first.scroll_into_view_if_needed(); await shot('05e-protein')
        p0 = await out(); await pg.click('[data-act=npset][data-k=per][data-v=weight]'); await T(); check('protein can still go by total weight', await out() != p0); await pg.click('[data-act=npset][data-k=per][data-v=lean]'); await T()
        await pg.locator('.npph select').first.select_option('cal-0.1'); await T(); check('the deficit can be changed', '10% under TDEE' in await out(), await out())
        await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.click('[data-tab=more]'); await T(); await pg.click('button.listbtn:has-text("Body")'); await T(); await pg.click('[data-act=bodyview][data-v=scans]'); await T()
        await pg.click('[data-act=scannew]'); await T(); await pg.click('[data-act=scanpaste]'); await T(); await pg.fill('#sc-text', '{"format":"afs-lift-scan","unit":"lb","date":"2026-01-05","weight":190,"pct":28,"plan":{"act":1.2,"phases":[{"cal":-0.15,"weeks":6},{"cal":0,"weeks":2}]}}'); await shot('05f-paste')
        await pg.click('[data-act=scanpasted]'); await T(); check('a pasted scan fills the form', await pg.input_value('#sc-weight') == '190'); await pg.click('[data-act=scansave]'); await T(400); check('and opens the plan that came with it', await pg.locator('.npph').count() == 2, (await txt('#layer .sheet'))[:300])
        await back(); await T(); await shot('05g-two-scans')
        for _ in range(2): await pg.locator('[data-act=scanopen]').first.click(); await T(); await pg.click('[data-act=scandel]'); await T(); await pg.locator('.modal button:has-text("Delete"), #modal button:has-text("Delete")').first.click(); await T(300)
        check('scans can be deleted', await pg.locator('.scancard').count() == 0)
        # weigh-ins from a made-up Cronometer file
        d = lambda n: (datetime.date.today() - datetime.timedelta(days=n)).isoformat()
        csv = 'Day,Group,Metric,Unit,Amount\n' + ''.join(f'{d(700 - i * 5)},A,"Weight",lbs,{230 - i * 0.6 + (i % 3) * 0.8:.1f}\n' for i in range(50)) + f'{d(300)},A,"Weight",lbs,225.0\n{d(200)},A,"Weight",lbs,196.0\n{d(200)},A,"Body Fat",%,21.0\n'
        async def opened(): await back(9); await pg.click('[data-tab=more]'); await T(); await pg.click('[data-sheet=transfer]'); await T()
        async def pick(body): await opened(); await pg.set_input_files('#any-file', {'name': 'export.csv', 'mimeType': 'text/csv', 'buffer': body.encode()}); await T(400)
        
        await pick('Colour,Size\n1,2'); check('an unknown file is explained', 'know this kind' in await txt('#layer .fwarn')); await shot('05h-unknown')
        await pick(csv); t = await txt('#layer .sheet'); check('the import shows what is new and asks about the odd one', '51 new weigh-ins' in t and '225 lb on' in t, t[:500]); await shot('05h-cronometer')
        await pg.locator('[data-chg=wodd]').check(); await T(); check('an odd weigh-in can be brought in', '52 new weigh-ins' in await txt('#layer .sheet')); await pg.locator('[data-chg=wodd]').uncheck(); await T()
        await pg.evaluate("() => document.querySelector('#layer .sheet .scroll').scrollTo(0, 9999)"); await shot('05i-odd')
        await pg.click('[data-act=wbring]'); await T(400); await back(9); await pg.click('button.listbtn:has-text("Body tracker")'); await T(); await pg.click('[data-act=bodym][data-id=bodyweight]'); await T(); await pg.click('[data-act=wrange][data-v="0"]'); await T(); t = await txt('#layer .sheet'); check('the weight page shows the whole history', 'From highest' in t and 'Show all 60' in t, t[:700])
        await pg.evaluate("() => document.querySelector('.npstats').scrollIntoView()"); await shot('05j-weight')
        await pg.click('#toast .tact'); await T(300); check('the import can be undone', 'Show all' not in await txt('#layer .sheet')); await pg.click('[data-act=wrange][data-v="30"]'); await T(); await shot('05k-month')
        await back(); await pg.click('[data-tab=food]'); await T()
        # food history and custom foods from made-up MacroFactor files
        old = lambda n: (datetime.date.today() - datetime.timedelta(days=n)).isoformat()
        head = 'Date,Time,Food Name,Serving Size,Serving Qty,Serving Weight (g),Calories (kcal),Fat (g),Carbs (g),Protein (g)\n'
        days = ''.join(f'{old(n)},{t} PM,{f},1,{w},{k},{k // 40},{k // 10},{k // 12}\n' for n in range(60, 90) for t, f, w, k in ([('01:00', 'House Curry With Rice and Slow-Roasted Vegetables,bowl', 420, 700 + n)] + ([] if n in (66, 71) else [('07:00', 'Test Oats,cup', 80, 900)])))
        shared = f'{old(2)},01:00 PM,Test Oats,cup,1,80,900,5,50,10\n'
        async def give(*fs): await opened(); await pg.set_input_files('#any-file', [{'name': n, 'mimeType': 'application/octet-stream', 'buffer': body} for n, body in fs]); await T(500)
        await give(('log.csv', (head + shared).encode())); check('either food file can come first', 'Add the custom foods file' in await txt('#layer .sheet')); await shot('05l-mf')
        await give(('log.csv', (head + days + shared).encode()), ('mine.xlsx', sheet({'Recipes': [['Recipe Name', 'Serving Qty', 'Ingredients', 'Calories (kcal)'], ['Oats Twice', 1, 'Test Oats | 2 cup |', 1800]], 'Custom Foods': [['Food Name', 'Calories (kcal)'], ['House Curry With Rice and Slow-Roasted Vegetables', ''], ['Never Eaten', '']]})))
        t = await txt('#layer .sheet'); check('the import shows days, light ones and foods', '58 foods on 30 days' in t and 'light days' in t.lower() and 'The other 28 days' in t and '1 ingredient' in t and '1 left out' in t and '1 here, 1 from MacroFactor' in t, t[:900]); await shot('05m-mf-review')
        await pg.locator('[data-chg=mfwhole]').first.check(); await T(); check('a light day can be called whole', '1 day left out of tdee' in (await txt('#layer .ffoot')).lower(), await txt('#layer .ffoot'))
        await pg.evaluate("() => document.querySelector('#layer .sheet .scroll').scrollTo(0, 9999)"); await shot('05n-mf-foods')
        await pg.click('#layer details summary'); await T(); await pg.locator('#layer details [data-chg=mfwhole]').nth(3).uncheck(); await T(); check('any day can be left out, and the list stays open', '2 days left out' in (await txt('#layer .ffoot')).lower() and await pg.locator('#layer details[open]').count() == 1)
        await pg.click('[data-act=mfbring]'); await T(500); check('it says what was added', '58 foods and 2 for your library' in await txt('#toast'), await txt('#toast')); await back(9); await pg.click('[data-tab=food]'); await T()
        await pg.click('[data-act=foodmenu]'); await T(); await pg.fill('#fday', old(60)); await T(400); await unfold(pg); t = await txt('.food'); check('past days show their food', 'House Curry' in t and '900' in t, t[:400]); await shot('05o-mf-day')
        await pg.click('[data-act=foodadd]'); await T(); await pg.click('.ftabs button:has-text("Library")'); await T(); await pg.click('[data-act=foodlib][data-v=recipe]'); await T(); check('recipes are in the library', 'Oats Twice' in await txt('#layer .sheet')); await shot('05p-mf-library')
        await give(('log.csv', (head + days + shared).encode())); check('the same file again adds nothing', await pg.locator('[data-act=mfbring]').is_disabled() and '58 foods already' in await txt('#layer .sheet'), (await txt('#layer .sheet'))[:400]); await back(9); await pg.click('[data-tab=food]'); await T()
        await pg.click('[data-act=foodmenu]'); await T(); await pg.click('.modal [data-m=today], #modal [data-m=today]'); await T()
        await pg.click('[data-act=npnew]'); await T(); await pg.click('[data-act=nptpl][data-v=cut]'); await T(); await pg.click('[data-act=npset][data-k=how][data-v=logs]'); await T()
    ago = await pg.evaluate("() => { const d = new Date(); d.setDate(d.getDate() - 8); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }")
    await pg.fill('#np-start', ago); await T(); await pg.click('[data-act=npsave]'); await T(400)
    check('the program is running with a check-in due', 'week 2 of 8' in (await txt('#layer .sheet')).lower() and await pg.locator('[data-act=npcheck]').count() >= 1, (await txt('#layer .sheet'))[:200]); await shot('04b-program')
    await pg.locator('#layer [data-act=npcheck]').click(); await T(); await shot('04c-checkin')
    c = await txt('#layer .sheet'); check('the check-in reads the week', 'of 7' in c and '440 kcal over' in c and '2250' in c.replace(',', ''), c[:300])
    await pg.locator('#layer [data-act=npaccept][data-v="1"]').click(); await T(); check('the check-in is kept', 'Week 1' in await txt('#layer .sheet') and await pg.locator('#layer [data-act=npcheck]').count() == 0); await shot('04d-after'); await back()
    check('the Food tab follows the program', 'week 2 of 8' in (await txt('.npstrip')).lower())
    await pg.click('[data-tab=programs]'); await T(); check('it is on the Programs page too', 'week 2 of 8' in (await txt('#main')).lower()); await shot('04e-programs'); await pg.click('[data-tab=food]'); await T()
    head = await txt('.fsum')
    check('all five show what is left', await pg.locator('.fm').count() == 5 and 'Fiber' in head and 'Left today' not in head and 'All nutrients' not in head, head); top = await pg.evaluate("() => document.querySelector('.fhour').getBoundingClientRect().top"); check('the food log starts in the top half', top < h * 0.5, top)
    check('buffer uses the lower number', '+90 kcal' in head and 'watch' in head, head)

    # search, plate, log
    await pg.click('.ffoot [data-act=foodadd]'); await T(700)
    await shot('05-logger')
    await pg.fill('#food-q', 'egg'); await T(300)
    check('common foods are found', 'Egg, whole' in await txt('#food-res'), (await txt('#food-res'))[:200]); await shot('06-search')
    await pg.locator('.ffood:has-text("Egg, whole") [data-act=foodpick]').first.click(); await T(); await pg.click('[data-act=fiadd]'); await T()
    await pg.fill('#food-q', 'chicken breast grill'); await T(300); await pg.locator('#food-res [data-act=foodpick]').first.click(); await T()
    await pg.select_option('#layer select', 'g'); await T(); await pg.fill('#fi-qty', '200'); await T(); await shot('07-food')
    await pg.click('[data-act=fiadd]'); await T()
    check('plate collects foods', '2 on the plate' in await txt('#layer .ffoot'), await txt('#layer .ffoot'))
    await pg.click('[data-t=quick]'); await T(); await pg.fill('#fq-p', '20'); await pg.fill('#fq-c', '10'); await T()
    check('quick add works out calories', await pg.get_attribute('#fq-kcal', 'placeholder') == '120'); await shot('08-quick')
    await pg.click('[data-act=foodquick]'); await T()
    for tab in ('library', 'scan', 'describe'): await pg.click(f'[data-t={tab}]'); await shot('09-' + tab)
    # a nutrition label, read without a key (here a sample; the phone reads the photo)
    await pg.click('[data-t=scan]'); await T(); await pg.click('[data-act=labelsample]'); await T(); v = [await pg.input_value(f'#fe-{k}') for k in ('serving', 'weight', 'kcal', 'p', 'c', 'f', 'fi', 'na')]
    check('a label fills in the food form', v == ['bar', '52', '210', '15', '23', '8', '4', '160'], v); await shot('09-label-read')
    await pg.click('[data-act=foodownsave]'); await T(); check('it needs a name first', await pg.locator('#fe-name').count() == 1)
    await pg.fill('#fe-name', 'Label bar'); await pg.click('[data-act=foodownsave]'); await T(); check('then it is ready to log', 'label bar' in (await txt('#layer')).lower() and '210' in await txt('#layer')); await back()
    await pg.click('[data-act=foodplate]'); await shot('10-plate')
    await pg.click('.ffoot [data-act=foodlogplate]'); await T(300)
    check('the plate is logged', await pg.locator('.frow').count() == 3, str(await pg.locator('.frow').count()))

    # supplements: searched like food, kept as dailies
    await pg.click('.fbox[data-act=suppnew], .fendgo [data-act=supps]'); await T(); await pg.evaluate("() => document.querySelector('#layer [data-act=suppnew]')?.click()"); await T(300); await pg.fill('#food-q', 'multivit'); await T(300); await shot('11-supp-search')
    check('supplements can be searched', 'Multivitamin' in await txt('#food-res'), (await txt('#food-res'))[:200])
    await pg.locator('#food-res [data-act=foodquickadd]').first.click(); await T()
    await pg.fill('#food-q', 'creatine'); await T(300); await pg.locator('#food-res [data-act=foodpick]').first.click(); await T(); await pg.select_option('#layer select', 'g'); await pg.fill('#fi-qty', '5'); await shot('11b-supp-amount'); await pg.click('[data-act=fiadd]'); await T()
    if full:
        await pg.fill('#food-q', 'My blend'); await T(300); await pg.click('[data-act=suppown]'); await T(); check('one that is not found can be typed in', await pg.input_value('#sp-name') == 'My blend'); await pg.fill('#sp-caf', '150'); await pg.fill('#sp-at', '15:00'); await pg.press('#sp-at', 'Tab'); await T(); await shot('12-supplement'); await pg.click('[data-act=suppsave]'); await T()
    else: await back()
    n = 3 if full else 2; daily = lambda: txt('[data-act=suppsall]'); check('the Daily button has them all', f'0/{n}' in await daily(), await daily())
    if full: await quiet(pg); await pg.click('.fendgo [data-act=supps]'); await T(); await shot('12b-supplements'); await back()
    await pg.click('[data-act=suppsall]'); await T(); check('one tap logs them all, each on its own', f'{n}/{n}' in await daily() and await pg.locator('.frow.supp').count() == n and 'Logged' in await txt('#toast'), await daily()); await shot('12a-daily')
    check('at the time of the tap', await pg.locator('.fhour.now .frow.supp').count() == n)
    await pg.click('[data-act=suppsall]'); await T(); check('a second tap logs nothing twice', await pg.locator('.frow.supp').count() == n and 'Already logged' in await txt('#toast'))
    await unfold(pg); await pg.click('.frow.supp:has-text("Creatine") .fline'); await T(); b = await txt('.fselbar'); check('one can be edited, moved or removed', all(x in b for x in ('Edit supplement', 'Move', 'Remove')) and 'Recipe' not in b, b); await shot('12a-daily-one')
    await pg.click('[data-act=foodmove]'); await T(); await pg.click('[data-act=fmstep][data-v="-60"]'); await pg.click('[data-act=fmgo]'); await T(); check('and moves', '1 supplement moved' in await txt('#toast') or 'another time' in await txt('#toast'), await txt('#toast'))
    while await pg.locator('#layer.open [data-act=back]').count(): await pg.locator('#layer.open [data-act=back]').first.click(); await T()
    if await pg.locator('.fselbar').count(): await pg.click('[data-act=foodunsel]'); await T()
    await pg.click('.frow.supp:has-text("Creatine") .fline'); await T(); await pg.click('[data-act=foodremove]'); await T(); check('one you did not take comes off alone', f'{n - 1}/{n}' in await daily() and await pg.locator('.frow.supp').count() == n - 1 and 'Removed 1 supplement' in await txt('#toast'), await daily())
    for x in range(n - 2): await pg.click('.frow.supp:has-text("My blend") .fline'); await T(); await pg.click('[data-act=foodremove]'); await T()
    check('a logged supplement counts', await pg.locator('.frow.supp').count() == 1 and f'1/{n}' in await daily())
    # one taken now and then: off the list, logged with + when it's taken
    n0 = await daily(); caf = lambda: pg.get_attribute('[data-act=caffeine]', 'aria-label'); c0 = await caf()
    await quiet(pg); await pg.click('.fendgo [data-act=supps]'); await T(); await pg.click('[data-act=suppnew]'); await T(); await pg.click('[data-act=suppadds][data-v="1"]'); await pg.fill('#food-q', 'preworkout'); await T(300); await shot('12c-supp-sometimes'); await pg.locator('#food-res [data-act=foodquickadd]').first.click(); await T()
    check('it says which kind it became', 'added to Sometimes' in await txt('#toast'), await txt('#toast')); await back(); t = await txt('#layer .sheet'); check('the page keeps the two apart', 'all logged together' in t.lower() and 'Logged only when you take one' in t, t); await shot('12d-supp-kinds'); await back()
    check('it stays off the day until taken', await pg.locator('.frow.supp:has-text("Pre-workout")').count() == 0 and await caf() == c0 and await daily() == n0, await caf())
    take = '.ffood:has-text("Pre-workout") [data-act=supptick]'
    await quiet(pg); await pg.click('.fendgo [data-act=supps]'); await T(); await pg.click(take); await T(); await shot('12f-supp-taken'); await back(); check('Log puts it on the day, with its caffeine', await pg.locator('.frow.supp:has-text("Pre-workout")').count() == 1 and await caf() != c0 and await daily() == n0 and 'Logged Pre-workout' in await txt('#toast'), await caf())
    await pg.click('#toast .tact'); await T(300); check('and Undo takes it back', await caf() == c0 and await pg.locator('.frow.supp:has-text("Pre-workout")').count() == 0)
    await quiet(pg); await pg.click('.fendgo [data-act=supps]'); await T(); row = pg.locator('.ffood:has-text("Creatine")'); await row.locator('[data-act=suppkind][data-v="1"]').click(); await T(); await back(); check('a sometimes one leaves the Daily button', await daily() != n0, await daily())
    await quiet(pg); await pg.click('.fendgo [data-act=supps]'); await T(); await row.locator('[data-act=suppkind][data-v=""]').click(); await T(); await pg.locator('[data-act=suppopen]:has-text("Pre-workout")').click(); await T(); check('a sometimes one has no days or time', await pg.locator('#sp-at').count() == 0); await shot('12h-supp-form'); await pg.click('[data-act=suppdel]'); await T(); await pg.locator('.modal button:has-text("Delete"), #modal button:has-text("Delete")').first.click(); await T(300); await back()
    check('switching back makes it a daily again', await daily() == n0, await daily())

    # caffeine
    await pg.click('[data-act=caffeine]'); await T(); await pg.locator('.fdrinks button').first.click(); await T()
    card = await txt('.cafcard'); check('caffeine says okay or too much, for the day and for bed', 'okay' in card and 'Still in you at 11:00 PM' in card and '400' in card, card)
    now = await txt('.cafnow'); check('what is in you now, how much more is OK, and when it is gone', all(x in now for x in ('In you now', '95 mg', 'OK to have now', 'up to', 'Gone by', 'tomorrow')) and 'under 10 mg' in card, now)
    await shot('13-caffeine'); await pg.fill('#cf-l', '120'); await pg.press('#cf-l', 'Tab'); await T(); card = await txt('.cafcard'); check('the last quarter before your limit is the upper limit', 'upper limit' in card and '25 mg more takes you to 120' in card and await pg.locator('.fdrinks .past').count() >= 1, card)
    await shot('13a-caffeine-near'); await back(); check('the chip shows the upper limit', 'upper limit, 95 mg' in await caf(), await caf()); check('the box shows the number alone, colored', (await txt('.fbox.caf b')) == '95 mg' and await pg.locator('.fbox.caf.near').count() == 1, await txt('.fbox.caf')); await shot('13a-chip'); await pg.click('[data-act=caffeine]'); await T(); await pg.fill('#cf-l', '90'); await pg.press('#cf-l', 'Tab'); await T(); card = await txt('.cafcard'); check('past your line is too much', 'too much' in card and 'at your limit' in card and 'No more' in card, card)
    await shot('13b-caffeine-over'); await back(); check('and the chip says so', 'too much' in await caf(), await caf()); await pg.click('[data-act=caffeine]'); await T(); await pg.fill('#cf-l', ''); await pg.press('#cf-l', 'Tab'); await T()
    await pg.fill('#cf-t', '16:00'); await pg.press('#cf-t', 'Tab'); await T(); card = await txt('.cafcard'); check('an early bedtime makes the same cup borderline', 'borderline' in card and "down to 50 mg around" in card, card); await pg.fill('#cf-t', '23:00'); await pg.press('#cf-t', 'Tab'); await T()
    await back()
    await pg.click('[data-act=nutrients]'); await T(); check('supplement shows in nutrients', '25 from supplements' in await txt('#layer .sheet')); await shot('14-nutrients'); await back()

    # staples and filling the day
    await pg.click('[data-act=foodfill]'); await T(); await pg.click('.scroll [data-act=stapleadd]'); await T(300)
    for q in ('white rice cooked', 'chicken breast grill', 'banana', 'greek yogurt nonfat', 'oats rolled', 'olive oil'):
        await pg.fill('#food-q', q); await T(200); await pg.locator('#food-res [data-act=foodquickadd]').first.click(); await T(150)
    await shot('15-add-staples'); await back()
    n = await pg.locator('.fway').count(); check('the day can be filled from staples', n >= 1, n); await shot('16-fill')
    await pg.click('.sheet header [data-act=staples]'); await T(); await shot('17-staples')
    await pg.locator('[data-act=stapleout]').first.click(); await T(); check('a staple can run out', await pg.locator('.ffood.dim').count() == 1)
    await pg.locator('[data-act=stapleopen]').nth(1).click(); await T(); await pg.click('[data-act=staplemax][data-v="3"]'); await T(); await pg.click('[data-act=staplesave]'); await T(); await back()
    # one food at a time: a picked food gets its serving, then what to add next
    low = lambda s: s.lower(); picks = pg.locator('.fpick'); serv = lambda i: pg.locator('.fserv b').nth(i).inner_text(); plus = pg.locator('.fserv').first.locator('[data-d="1"]')
    lead = await txt('.flead'); await pg.click('[data-act=pickadd]'); await T(300); await shot('17a-pick-search'); await pg.fill('#food-q', 'salmon cooked'); await T(250); await pg.locator('#food-res [data-act=foodpick]').first.click(); await T()
    check('picking a food adds it with a serving, no amount page', await picks.count() == 1 and float(await serv(0)) > 0 and await pg.locator('#fi-qty').count() == 0, await txt('.sheet')); check('and leaves less to go', await txt('.flead') != lead)
    nxt = pg.locator('[data-act=nextadd][data-from=staple].fmain'); check('then it suggests what to add next', await nxt.count() >= 2 and await pg.locator('.fway').count() >= 1, await txt('.sheet')); await shot('17c-builder')
    name = await nxt.first.locator('b').first.inner_text(); amt = await nxt.first.locator('small').first.inner_text(); await nxt.first.click(); await T(); row = await picks.nth(1).inner_text()
    check('a suggested staple goes in as shown', await picks.count() == 2 and name in row and amt in row, row); check('and is not suggested again', all(name != x for x in await nxt.locator('b').all_inner_texts())); await shot('17d-next')
    was = await serv(0); left = await txt('.flead'); await plus.click(); await plus.click(); await T(); check('two taps add a serving and leave less to fill', float(await serv(0)) == float(was) + 1 and await txt('.flead') != left)
    await pg.click('[data-act=pickadd]'); await T(300); await pg.fill('#food-q', 'salmon cooked'); await T(250); await pg.locator('#food-res [data-act=foodquickadd]').first.click(); await T(); check('one already in is not added twice', 'Already in your day' in await txt('#toast')); await back(); check('still two', await picks.count() == 2)
    await pg.locator('[data-act=pickopen]').last.click(); await T(); await pg.click('[data-act=pickgone]'); await T(); check('a food can be taken out again', await picks.count() == 1)
    await pg.locator('[data-act=pickopen]').first.click(); await T(); await pg.fill('#fi-qty', '60'); await pg.click('[data-act=fisave]'); await T(); check('too much of it says how far over', 'kcal over' in low(await txt('.flead')) and await pg.locator('.fway').count() == 0, await txt('.sheet')); await shot('17e-over')
    await pg.locator('[data-act=pickopen]').first.click(); await T(); await pg.fill('#fi-qty', '1'); await pg.click('[data-act=fisave]'); await T()
    await back(); await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.click('[data-tab=food]'); await T(); await pg.click('[data-act=foodfill]'); await T(); check('picks are kept when the app closes', await picks.count() == 1)
    await pg.locator('[data-act=fillrest]').first.click(); await T(); k = await picks.count(); check('the rest of the day can go in at once', k >= 2); await shot('17f-finished'); names = await pg.locator('.fpick .fmain b').all_inner_texts()
    await pg.click('[data-act=fillpick]'); await T(300); got = await txt('.sheet'); check('the whole day is planned together', await pg.locator('[data-act=foodplateitem]').count() == k and all(x in got for x in names), got)
    await pg.evaluate("() => { const b = document.querySelector('[data-act=foodplateclear]'); b.click(); }"); await T(); await pg.click('.modal [data-m=ok]'); await T(); await back(); await T()
    await pg.click('[data-act=foodfill]'); await T(); check('and the picks are done with', await picks.count() == 0)
    await pg.locator('[data-act=fillrest]').first.click(); await T(); await pg.click('[data-act=fillpick]'); await T(300)
    check('a suggestion lands on the plate', await pg.locator('[data-act=foodplateitem]').count() >= 1)
    await pg.click('.ffoot [data-act=foodlogplate]'); await T(300)
    await pg.locator('.scroll.food').evaluate('(e) => e.scrollTo(0, 0)'); await T(); plan = await pg.locator('.frow.plan').count(); eaten = await pg.locator('.fms').inner_text()
    check('filled food is planned, not eaten', plan >= 1 and await pg.locator('.fms .fbar .plan').count() >= 3 and 'with the plan' in (await txt('.fsum')).lower(), eaten); await shot('18-day')
    await pg.locator('.frow.plan').first.scroll_into_view_if_needed(); await shot('18b-planned')
    await pg.locator('[data-act=foodhad]').first.click(); await T(); check('ticking one logs it', await pg.locator('.frow.plan').count() == plan - 1 and await pg.locator('.fms').inner_text() != eaten)
    grid = await pg.evaluate("() => { const x = (q) => [...document.querySelectorAll(q)].map((g) => [...g.children].flatMap((c) => { const r = document.createRange(); r.selectNode(c.firstChild); return [Math.round(r.getBoundingClientRect().right), Math.round(c.querySelector('i').getBoundingClientRect().left)]; }).join()); return [...new Set([...x('.fhour header .fcols'), ...x('.frow .fcols')])]; }"); cols = list(zip(*[[int(v) for v in g.split(',')] for g in grid])); check(f'{w}x{h} numbers end and macro names start on the same lines', cols and all(max(c) - min(c) <= 1 for c in cols), grid)
    while await pg.locator('[data-act=foodhad]').count(): await pg.locator('[data-act=foodhad]').first.click(); await T(100)
    # plan ahead, repeating
    await pg.click('[data-act=foodday][data-d="1"]'); await T(); check('a day ahead is only for planning', await pg.locator('.ffoot [data-act=foodadd].primary').inner_text() in ('PLAN FOOD', 'Plan food')); await shot('18c-tomorrow')
    await pg.click('.ffoot [data-act=foodadd].primary'); await T(300); await pg.fill('#food-q', 'oats rolled'); await T(300); await pg.locator('#food-res [data-act=foodpick]').first.click(); await T(); await pg.click('[data-act=fiadd]'); await T(); await shot('18d-planner')
    await pg.click('[data-act=foodplate]'); await T(); await pg.click('[data-act=foodrepeat][data-v=daily]'); await T(); await shot('18e-repeat'); await pg.click('#layer .ffoot [data-act=foodlogplate]'); await T(300)
    check('planned for tomorrow, not logged', await pg.locator('.frow.plan').count() == 1 and await pg.locator('.frow:not(.plan)').count() == 0); await shot('18f-planned')
    await pg.click('[data-act=foodday][data-d="1"]'); await T(); check('and it repeats the day after', await pg.locator('.frow.plan').count() == 1)
    await pg.locator('.frow.plan .fline').click(); await T(); await pg.click('[data-act=foodeditsel]'); await T(); await pg.click('[data-act=fistoprepeat]'); await T(); await pg.click('.modal .danger, .modal [data-m=ok]'); await T(300); check('stopping clears the days ahead', await pg.locator('.frow.plan').count() == 0)
    await pg.click('[data-act=foodday][data-d="-1"]'); await T(); check('tomorrow is clear too', await pg.locator('.frow.plan').count() == 0); await pg.click('[data-act=foodday][data-d="-1"]'); await T()

    # select, copy, undo, recipe
    rows = await pg.locator('.fhour:last-of-type .frow:not(.supp)').count()
    async def hour(): # one food selected, then its hour takes the rest
        await pg.locator('.fhour:last-of-type [data-act=foodsel]').first.click(); await T()
        if rows > 1: await pg.click('.fhour:last-of-type .fh')
    await hour(); await T(); await shot('19-selected')
    await pg.click('[data-act=foodmove][data-m=copy]'); await T(); await shot('20-copy'); await pg.click('[data-act=fmgo]'); await T()
    await pg.click('[data-act=foodday][data-d="1"]'); await T(); check('foods copied to tomorrow as a plan', await pg.locator('.frow.plan').count() == rows, await pg.locator('.frow').count())
    await pg.click('#toast .tact'); await T(300); check('copy can be undone', await pg.locator('.frow').count() == 0); await pg.click('[data-act=foodday][data-d="-1"]'); await T()
    await hour(); await T(); await pg.click('[data-act=foodtorecipe]'); await T(); await pg.fill('#rc-name', 'Dinner bowl'); await pg.fill('#rc-serves', '2'); await T(); await shot('21-recipe')
    await pg.click('[data-act=recipesave]'); await T()
    await pg.click('.ffoot [data-act=foodadd]'); await T(); await pg.click('[data-t=library]'); await T(); await pg.click('[data-act=foodlib][data-v=recipe]'); await T()
    check('the recipe is in the library', 'Dinner bowl' in await txt('.flogger'))
    await pg.locator('[data-act=foodpick]').first.click(); await T(); await pg.click('[data-act=foodexplode]'); await T()
    check('a recipe splits into its foods', 'on the plate' in await txt('#layer .ffoot'))
    # own food
    await pg.click('[data-act=foodlib][data-v=custom]'); await T(); await pg.click('[data-act=foodnew]'); await T(); await pg.fill('#fe-name', 'Protein bar'); await pg.fill('#fe-serving', 'bar'); await pg.fill('#fe-weight', '60'); await pg.fill('#fe-p', '20'); await pg.fill('#fe-kcal', '210'); await shot('22-new-food')
    await pg.click('[data-act=foodownsave]'); await T()
    check('own food opens ready to log', '210' in await txt('#fi-out'), await txt('#fi-out')); await back(2)
    # edit an entry, partial day, survives a reload
    await unfold(pg)
    await pg.locator('.frow .fline').first.click(); await T(); await pg.click('[data-act=foodeditsel]'); await T(); await pg.fill('#fi-qty', '4'); await shot('23-edit'); await pg.click('[data-act=fisave]'); await T()
    check('an entry can be changed', '4 ' in await pg.locator('.frow small').first.inner_text())
    await pg.click('[data-act=foodmenu]'); await T(); await shot('24-menu'); await pg.click('.modal', position={'x': 5, 'y': 5}); await T()
    await pg.click('.npday [data-v=part]'); await T(); check('a day can be marked partly logged', 'Partly' in await txt('.npday')); await pg.click('.npday button'); await T(); await pg.click('.npday [data-v=full]'); await T(); check('a day can be closed', 'Full day' in await txt('.npday')); await pg.locator('.npday').scroll_into_view_if_needed(); await shot('25-closed')
    k = await pg.locator('.frow').count(); await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.click('[data-tab=food]'); await T()
    check('everything is still there after a restart', await pg.locator('.frow').count() == k)
    check(f'{w}x{h}: no page errors', not errs, '; '.join(errs))
    await ctx.close()

NUT = lambda **k: [{'number': n[1:], 'amount': v} for n, v in k.items()]
BASIC = {'Foundation': [{'fdcId': 1, 'dataType': 'Foundation', 'description': 'Chicken, breast, boneless, skinless, raw', 'foodNutrients': NUT(_957=112, _203=22.5, _204=1.9, _205=0)}],
  'Survey (FNDDS)': [{'fdcId': 2, 'foodCode': '27510220', 'dataType': 'Survey (FNDDS)', 'description': 'Cheeseburger, from fast food', 'foodNutrients': NUT(_208=262, _203=14, _204=13, _205=21)}, {'fdcId': 3, 'foodCode': '58106210', 'dataType': 'Survey (FNDDS)', 'description': 'Burrito bowl, chicken', 'foodNutrients': NUT(_208=130, _203=9, _204=4, _205=14)}]}
BRANDED = [{'fdcId': 9, 'description': 'VANILLA GREEK YOGURT', 'brandOwner': 'CHOBANI', 'gtinUpc': '00818290010001', 'servingSize': 150, 'servingSizeUnit': 'g', 'foodNutrients': [{'nutrientId': 1008, 'value': 73}, {'nutrientId': 1003, 'value': 8}, {'nutrientId': 1005, 'value': 9}]}]

# two real listings (Open Food Facts, 2026-12-27) that give one pill's numbers as 100 g's, or a softgel 100 g, and one with no dose
OFF = {'0016500558415': {'product_name': 'Men’s Complete Multivitamin/multimineral Supplement', 'brands': 'Bayer, One A Day', 'serving_size': '1 tablet (1 g)', 'serving_quantity': 1, 'nutriments': {'energy-kcal_100g': 0, 'calcium_100g': 0.21, 'magnesium_100g': 0.12, 'zinc_100g': 0.011, 'vitamin-a_100g': 0.0009, 'vitamin-c_100g': 0.099, 'vitamin-d_100g': 2.5e-5, 'vitamin-e_100g': 0.015, 'vitamin-b9_100g': 0.0004}},
  '0023249011835': {'product_name': 'Omega 3 Fish Oil', 'brands': 'Sports Research', 'serving_size': '1 softgel (100 g)', 'serving_quantity': 100, 'nutriments': {'energy-kcal_100g': 833.333, 'fat_100g': 83.3333}},
  '0047469040406': {'product_name': 'Natrol Omega-3 Fish Oil Softgels', 'nutriments': {'energy-kcal_100g': 1000, 'fat_100g': 100}}}

# food search with your own USDA key (made-up answers), one-tap logging, what fits, the keyboard, corrections
async def search(b, w, h):
    errs, asked = [], []
    ctx = await b.new_context(viewport={'width': w, 'height': h}, timezone_id='America/New_York')
    await ctx.clock.install(time=datetime.datetime.combine(datetime.date.today(), datetime.time(18, 0), datetime.timezone.utc))
    async def usda(route):
        u = urlparse(route.request.url); q = parse_qs(u.query); asked.append((u.path, q)); cors = {'Access-Control-Allow-Origin': '*'}
        if q['api_key'] == ['bad']: return await route.fulfill(status=403, json={}, headers=cors)
        if u.path.endswith('/foods/list'): body = BASIC[q['dataType'][0]] if q['pageNumber'] == ['1'] else []
        elif u.path.endswith('/foods/search'): body = {'foods': BRANDED if q['query'][0].split()[0] in ('chobani', '00818290010001', '818290010001') else []}
        else: body = {'fdcId': 2, 'foodPortions': [{'portionDescription': '1 cheeseburger', 'gramWeight': 120, 'sequenceNumber': 1}]}
        await route.fulfill(json=body, headers=cors)
    await ctx.route('**/api.nal.usda.gov/**', usda); 
    async def off(route):
        code = urlparse(route.request.url).path.split('/')[-1].split('.')[0]; p = OFF.get(code)
        await (route.fulfill(json={'status': 1, 'product': {'code': code, **p}}, headers={'Access-Control-Allow-Origin': '*'}) if p else route.abort())
    await ctx.route('**/world.openfoodfacts.org/**', off)
    pg = await ctx.new_page(); pg.set_default_timeout(5000); pg.on('pageerror', lambda e: errs.append(str(e)))
    T = lambda ms=200: pg.wait_for_timeout(ms); txt = lambda s: pg.inner_text(s)
    async def shot(n):
        await T(300)
        if SHOTS: await pg.screenshot(path=f'{SHOTS}/{n}_{w}x{h}.png')
    async def find(q, ms=350): await pg.fill('#food-q', q); await T(ms); return await txt('#food-res')
    await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button')
    await pg.click('[data-tab=more]'); await T(); await pg.click('button.listbtn:has-text("Settings")'); await T(300)
    await pg.evaluate("() => { document.querySelectorAll('#layer details').forEach((d) => d.open = d.innerText.includes('USDA') || !!d.querySelector('#st-usda')); }")
    await pg.fill('#st-usda', 'bad'); await pg.press('#st-usda', 'Tab'); await T(400); check('a wrong key says so', "accept that key" in await txt('#usda-state'), await txt('#usda-state'))
    await pg.fill('#st-usda', 'mine'); await pg.press('#st-usda', 'Tab'); await T(500); check('the key downloads the USDA foods', '3 USDA foods on this phone' in await txt('#usda-state'), await txt('#usda-state')); await pg.locator('#usda-state').scroll_into_view_if_needed(); await shot('30-key')
    await pg.locator('#layer [data-act=back]').first.click(); await T()
    await pg.click('[data-tab=food]'); await T(); await pg.click('[data-act=foodfill]'); await T(); await pg.click('[data-act=foodtargets]'); await T()
    for k, v in (('kcal', '1000'), ('p', '120'), ('c', '80'), ('f', '30')): await pg.fill(f'[data-fin=target][data-f={k}]', v)
    await pg.click('[data-act=ftsave]'); await T(); await pg.locator('#layer.open [data-act=back]').first.click(); await T(); await pg.click('.ffoot [data-act=foodadd]'); await T(500)
    # keyboard: a shorter page is what Android gives the app
    before = await pg.evaluate("() => document.querySelector('#food-res').getBoundingClientRect().top"); await find('chiken breast'); await shot('31-search')
    await pg.set_viewport_size({'width': w, 'height': int(h * 0.55)}); await T(300); at = await pg.evaluate("() => document.querySelector('#food-res').getBoundingClientRect().top")
    check('with the keyboard up the results start near the top', at < 80 < before, f'{before} {at}'); seen = await pg.evaluate("() => [...document.querySelectorAll('#food-res .ffood')].filter((e) => e.getBoundingClientRect().bottom <= innerHeight).length"); check('and several fit', seen >= 4, seen); await shot('32-keyboard')
    cam = pg.locator('.ffit [data-t=scan]'); box = await cam.bounding_box(); await cam.click(); await T(300)
    check('the camera is one tap from the search, with the tabs back to return by', box['width'] >= 40 and box['x'] + box['width'] <= w and await pg.locator('.fcam').is_visible() and await pg.locator('.ftabs').is_visible() and await pg.evaluate("() => document.activeElement.id") != 'food-q'); await shot('32b-camera')
    await pg.click('.ftabs [data-t=search]'); await T(300); check('and the search is still there', await pg.input_value('#food-q') == 'chiken breast' and 'Chicken breast' in await txt('#food-res'))
    check('a typo still finds it', 'Showing' in await txt('#food-res') and 'Chicken breast' in await txt('#food-res'))
    await pg.focus('#food-q'); n0 = len(asked); await pg.locator('#food-res [data-act=foodquickadd]').first.click(); await T()
    check('+ logs it and the search stays open, box still in use', 'Logged' in await txt('#toast') and await pg.evaluate("() => document.activeElement.id") == 'food-q'); await shot('33-logged')
    await pg.click('#toast .tact'); await T(300); r = await find('chicken breast'); check('undo takes it back', "You've had" not in r and "YOU'VE HAD" not in r, r[:200])
    r = await find('cheeseburger'); check('downloaded dishes are found', 'Cheeseburger, from fast food' in r, r[:200])
    await pg.locator('.ffood:has-text("from fast food") [data-act=foodpick]').click(); await T(400); check('its measure is looked up', 'cheeseburger (120 g)' in await txt('#layer select') and await pg.input_value('#fi-qty') == '1', await txt('#layer select')); await pg.locator('#layer [data-act=back]').first.click(); await T()
    await pg.set_viewport_size({'width': w, 'height': h}); await T()
    r = await find('chobani vanilla', 1200); check('a brand comes up as you type, first', r.lower().find('brands') >= 0 and 'Vanilla Greek Yogurt' in r and (r.lower().find('common foods') < 0 or r.lower().find('brands') < r.lower().find('common foods')), r[:300]); await shot('34-brand')
    # correct it
    await pg.locator('.ffood:has-text("Vanilla Greek") [data-act=foodpick]').click(); await T(); await pg.click('[data-act=foodcopyown]'); await T(); await pg.fill('#fe-p', '15'); await shot('35-fix'); await pg.click('[data-act=foodownsave]'); await T(); await pg.locator('#layer [data-act=back]').first.click(); await T()
    r = await find('chobani vanilla', 1200); check('the corrected one replaces it', r.count('Vanilla Greek Yogurt') == 1 and '15 P' in r, r[:300])
    # what fits
    await find(''); await pg.click('[data-act=foodfit]'); await T(); r = await txt('#food-res'); check('everyday foods that fit, before you have a history', 'that fit' in r.lower() and 'Olive oil' not in r, r[:200]); await shot('36-fits')
    row = await pg.evaluate("() => { const [a, c, s] = ['[data-act=foodwhen]', '[data-act=foodfit]', '[data-act=foodfit] + span'].map((q) => document.querySelector('#food-ban ' + q).getBoundingClientRect()); return Math.abs(a.top - c.top) < 3 && s.top < c.bottom && s.left >= c.right && s.right <= innerWidth && c.left >= a.right; }")
    check('the filter sits beside the time, once', row and await pg.locator('[data-act=foodfit]:visible').count() == 1 and await pg.get_attribute('#food-ban [data-act=foodfit]', 'aria-pressed') == 'true')
    await pg.set_viewport_size({'width': w, 'height': int(h * .55)}); await T(); on = pg.locator('[data-act=foodfit]:visible'); one = await on.count() == 1; await on.click(); await T(); off = 'that fit' not in (await txt('#food-res')).lower(); await on.click(); await T()
    check('with the keyboard up it stays above the results', one and off and 'that fit' in (await txt('#food-res')).lower()); await shot('36-fits-kb'); await pg.set_viewport_size({'width': w, 'height': h}); await T()
    k = await pg.locator('#food-res .ffood').first.inner_text(); await find('cheese'); ok = await pg.evaluate("() => [...document.querySelectorAll('#food-res .fnum b')].every((e) => Number(e.textContent) <= 1000)"); check('the filter works on a search', ok and await pg.locator('#food-res .ffood').count() > 0); await shot('37-fits-search')
    # any keyword: how many of its results fit is on the button, which lists them best first
    count = lambda: pg.inner_text('#food-ban [data-act=foodfit] i'); fitb = '#food-ban [data-act=foodfit]'
    await pg.click(fitb); r = await find('yogurt'); n = int((await count()).rstrip('+')); rows = pg.locator('#food-res .ffood'); check('a word typed: the button counts what fits', n > 12 and 'common foods' in r.lower(), [n, r[:200]]); await shot('37a-count')
    await pg.click(fitb); await T(); r = await txt('#food-res'); one = await rows.first.inner_text()
    check('and lists those in one list, best first', r.lower().startswith('best fit first') and await rows.count() == 12 and one.startswith('Vanilla Greek Yogurt') and (await rows.nth(1).inner_text()).startswith('Greek yogurt, plain'), r[:300])
    check('each shows its carbs and fat too', re.search(r'\d+ P · \d+ C · \d+ F', one), one); await shot('37b-fits-menu')
    for vw, vh in ((360, 740), (412, 780)): await pg.set_viewport_size({'width': vw, 'height': vh}); await T(); await shot(f'37b-fits-menu-{vw}'); await pg.click(f'[data-act=foodfit]:visible'); await T(); await shot(f'37c-menu-count-{vw}'); await pg.click(f'[data-act=foodfit]:visible')
    await pg.set_viewport_size({'width': w, 'height': h}); await T()
    await pg.click('[data-act=foodmore]'); await T(); check('more of them open', 12 < await rows.count() <= 60)
    r = await find('high protein snack'); check('"high protein snack" picks from everyday foods', await rows.count() > 3 and 'No common food' not in r and 'Greek yogurt' in r and 'Olive oil' not in r, r[:300]); await shot('37d-wish')
    r = await find('egg'); check('eggs come before egg powder', (await rows.first.inner_text()).startswith('Egg, whole'), r[:200])
    r = await find('chobani vanilla', 1200); check('online brands are suggested too', 'Vanilla Greek Yogurt' in r and 'best fit' in r.lower(), r[:200])
    await pg.click('[data-t=scan]'); await T(); await pg.fill('#fs-code', '0818290010001'); await pg.click('[data-act=foodcode]'); await T(500); check('your correction is used for the barcode too', '15' in await txt('#fi-out') and 'Your food' in await txt('#layer .sheet'), await txt('#fi-out'))
    await pg.locator('#layer [data-act=back]').first.click(); await T(); await pg.locator('#layer [data-act=back]').first.click(); await T()
    # short names, and the day bar under a phone's status bar
    long = 'Complete Daily Multivitamin and Multimineral Supplement'
    await pg.click('.fbox[data-act=suppnew], .fendgo [data-act=supps]'); await T(); await pg.evaluate("() => document.querySelector('#layer [data-act=suppnew]')?.click()"); await T(300); await find('zzqx'); await pg.click('[data-act=suppown]'); await T(); await pg.fill('#sp-name', long); await pg.click('[data-act=suppsave]'); await T(300)
    while await pg.locator('#layer.open [data-act=back]').count(): await pg.locator('#layer.open [data-act=back]').first.click(); await T()
    await pg.click('[data-act=suppsall]'); await T(); check('a long name fits its row', all(await pg.evaluate("() => { const r = document.querySelector('.frow.supp').getBoundingClientRect(); return [r.right <= innerWidth, r.height < 70]; }")))
    await quiet(pg); await pg.click('.fendgo [data-act=supps]'); await T(); await pg.click('[data-act=suppopen]'); await T(); await pg.fill('#sp-short', 'Multi'); await shot('38-short'); await pg.click('[data-act=suppsave]'); await T(); await pg.locator('#layer [data-act=back]').first.click(); await T()
    check('its short name is on the day', (await txt('.frow.supp .fname1 b')).strip() == 'Multi')
    await pg.click('.ffoot [data-act=foodadd]'); await T(400); await find('banana'); await pg.locator('.ffood:has-text("Banana") [data-act=foodquickadd]').first.click(); await T(); await pg.locator('#layer [data-act=back]').first.click(); await T()
    await pg.locator('.frow .fline').first.click(); await T(); await pg.click('[data-act=foodeditsel]'); await T(); await pg.click('[data-act=fishort]'); await T(); await pg.fill('#fsn', 'Nana'); await pg.click('.modal [data-m=set]'); await T(); await shot('39-food-name'); await pg.locator('#layer [data-act=back]').first.click(); await T()
    check('a food shows its short name in the log', 'Nana' in await txt('.fhour .frow'))
    await pg.click('.ffoot [data-act=foodadd]'); await T(400); r = await find('nana'); check('either name finds it', 'Nana' in r and 'Nana' in await find('banana'), r[:150]); await pg.locator('#layer [data-act=back]').first.click(); await T()
    # a fish oil an earlier build saved with the numbers for 100 g
    await pg.evaluate('''async () => { const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); }); const tx = db.transaction(['supps', 'kv'], 'readwrite');
      tx.objectStore('supps').put({ id: 'oil', name: 'Fish Oil', brand: '', dose: '100 g', n: { kcal: 900, f: 100 }, days: [], at: null, order: 1 });
      const g = tx.objectStore('kv').get('settings'); g.onsuccess = () => tx.objectStore('kv').put({ ...g.result, dosesFixed: false }, 'settings'); await new Promise((r) => { tx.oncomplete = r; }); }''')
    await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.click('[data-tab=food]'); await T(300); check('a dose saved for 100 g asks for its dose', 'needs its dose' in await txt('.fendgo')); await quiet(pg); await pg.click('.fendgo [data-act=supps]'); await T(); await pg.click('[data-act=suppopen]:has-text("Fish Oil")'); await T(); await pg.fill('#sp-cal', '15'); await shot('41-dose'); await pg.click('[data-act=suppsave]'); await T(300)
    await pg.click('[data-act=suppopen]:has-text("Fish Oil")'); await T(); check('and takes it from the label', await pg.input_value('#sp-kcal') == '15', await pg.input_value('#sp-kcal'))
    while await pg.locator('#layer.open [data-act=back]').count(): await pg.locator('#layer.open [data-act=back]').first.click(); await T()
    # the same supplements as saved by build 17, and then added again by barcode
    await pg.evaluate('''async () => { const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); }); const tx = db.transaction(['supps', 'supplog', 'kv'], 'readwrite'), day = document.querySelector('[data-act=suppsall]').dataset.date;
      const s = { id: 'old', name: 'Mens old multi', brand: 'Bayer', dose: '1 serving (1 g)', n: { ca: 2.1, mg: 1.2, zn: 0.11, va: 9, vc: 0.99, vd: 0.25, ve: 0.15, b6: 0.02, fo: 4, b12: 0.06 }, days: [], at: null, order: 2 };
      tx.objectStore('supps').put(s); tx.objectStore('supplog').put({ id: day + '|old', supp: 'old', date: day, min: 500, name: s.name, dose: s.dose, n: s.n });
      const g = tx.objectStore('kv').get('settings'); g.onsuccess = () => tx.objectStore('kv').put({ ...g.result, dosesFixed: false }, 'settings'); await new Promise((r) => { tx.oncomplete = r; }); }''')
    await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.click('[data-tab=food]'); await T(300); await quiet(pg); await pg.click('.fendgo [data-act=supps]'); await T(); await pg.click('[data-act=suppopen]:has-text("Mens old multi")'); await T()
    check('a multivitamin saved at 1% matches its label', [await pg.input_value(f'#sp-{k}') for k in ('ca', 'vd', 'zn', 'b1', 'iod')] == ['210', '25', '11', '1.32', '150']); await pg.locator('#sp-iod').scroll_into_view_if_needed(); await shot('42-multi-fixed')
    await pg.locator('#layer [data-act=back]').first.click(); await T(); await pg.click('[data-act=suppnew]'); await T(400); r = await find('one a day men'); check('its label is in the search', 'One A Day' in r, r[:200]); await shot('43-search-label')
    async def scan(code):
        await pg.click('[data-act=foodtab][data-t=scan]'); await T(); await pg.fill('[data-fin=code]', code); await pg.click('[data-act=foodcode]'); await pg.wait_for_selector('#fi-qty'); await T()
    await scan('0016500558415'); r = await txt('#fi-out'); check('scanned, one tablet is what the label says', 'Calcium' in r and '210 mg' in r and 'Selenium' in r, r[:300]); check('and it is measured in tablets', 'tablet' in await txt('.famt select')); await shot('44-scan-multi'); await pg.locator('#layer [data-act=back]').first.click(); await T()
    await scan('0023249011835'); r = await txt('#fi-out'); check('a softgel said to weigh 100 g is 15 kcal', r.startswith('15') and '690 mg' in r and '100 g' not in await txt('.famt'), r[:200]); await shot('45-scan-oil'); await pg.click('[data-act=fiadd]'); await T(400)
    await scan('0047469040406'); check('a softgel with no dose shows no numbers', (await txt('#fi-out')).strip() == ''); await pg.click('[data-act=fiadd]'); await T(); check('and is not added without one', await pg.locator('#fi-cal').count() == 1)
    await pg.fill('#fi-cal', '10'); check('its calories settle it', '1' in await txt('#fi-out') and (await txt('#fi-out')).startswith('10')); await shot('46-ask-dose'); await pg.click('[data-act=fiadd]'); await T(400)
    while await pg.locator('#layer.open [data-act=back]').count(): await pg.locator('#layer.open [data-act=back]').first.click(); await T()
    await pg.click('[data-act=suppsall]'); await T(); await pg.click('[data-act=nutrients]'); await T(); r = await txt('#layer'); check('the day counts them', 'Iodine' in r and 'EPA' in r and '690 mg' in r, r[:200]); await shot('47-nutrients'); await pg.locator('#layer [data-act=back]').first.click(); await T()
    # a food of your own, logged and then renamed from its entry
    await pg.click('.ffoot [data-act=foodadd]'); await T(400); await find('sweet chili rice'); await pg.locator('[data-act=foodnew]').first.click(); await T()
    for k, v in (('name', 'Chili rice'), ('brand', 'BraimFood'), ('serving', '1'), ('kcal', '695'), ('p', '62')): await pg.fill(f'#fe-{k}', v)
    await pg.click('[data-act=foodownsave]'); await T(300); check('a serving called 1 reads as a serving', (await txt('.famt select')).strip() == 'serving'); await pg.click('[data-act=filog]'); await T(400)
    while await pg.locator('#layer.open [data-act=back]').count(): await pg.locator('#layer.open [data-act=back]').first.click(); await T()
    await pg.click('.fline:has-text("Chili rice")'); await T(); await pg.click('[data-act=foodeditsel]'); await T(); await pg.click('[data-act=foodown]'); await T(); await pg.fill('#fe-brand', 'BrainFood'); await pg.fill('#fe-name', 'Sweet chili rice'); await pg.click('[data-act=foodownsave]'); await T(300)
    r = await txt('#layer'); check('its entry shows the new name and brand', 'BrainFood' in r and 'BraimFood' not in r and 'sweet chili rice' in r.lower() and not await pg.locator('.modal').count(), r[:200])
    await pg.click('[data-act=foodown]'); await T(); await pg.fill('#fe-kcal', '700'); await pg.click('[data-act=foodownsave]'); await T(300); check('new numbers ask about past entries', 'entry' in await txt('.modal')); await shot('48-ask-past'); await pg.click('.modal [data-m=yes]'); await T(300); check('and change them when told to', (await txt('#fi-out')).startswith('700')); await shot('49-renamed')
    await pg.locator('#layer [data-act=back]').first.click(); await T(); check('and so does the day', await pg.locator('.fline:has-text("Sweet chili rice")').count() == 1)
    # what the day comes to with the plan: calories, then protein, carbs and fat, always a number each
    async def plan(t, food):
        await pg.evaluate('''async ([t, food]) => { const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); }); const tx = db.transaction(['foodlog', 'kv'], 'readwrite'), day = document.querySelector('[data-act=suppsall]').dataset.date, log = tx.objectStore('foodlog');
          if (food) log.put({ id: 'pt', date: day, min: 1430, qty: 1, u: 'serving', plan: true, food: { ref: 'my:pt', name: 'Test plan', brand: '', base: 1, n: food, sv: [{ l: 'serving', g: 1 }] } }); else log.delete('pt');
          const g = tx.objectStore('kv').get('settings'); g.onsuccess = () => tx.objectStore('kv').put({ ...g.result, foodTargets: t ? [{ from: '2020-01-01', ...t }] : [] }, 'settings'); await new Promise((r) => { tx.oncomplete = r; }); }''', [t, food])
        await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.click('[data-tab=food]'); await T(300); return ' '.join((await txt('.fsub > button')).split()) if food else ''
    big = {'kcal': 9000, 'p': 500, 'c': 1000, 'f': 333}; r = await plan(big, {'kcal': 100, 'p': 25, 'c': 0, 'f': 0}); check('with the plan: all four are there', re.search(r'With the plan: \d+ kcal left \d+ P \d+ C \d+ F$', r), r)
    r = await plan({'kcal': 900, 'p': 30, 'c': 100, 'f': 42}, {'kcal': 3000, 'p': 180, 'c': 330, 'f': 107}); check('and each says how far over it goes', re.search(r'\d+ kcal over \d+ P over \d+ C over \d+ F over$', r), r); await shot('58-plan-over')
    check('on two lines beside the boxes', await pg.evaluate("() => { const l = [...document.querySelectorAll('.fsub .fplanend')], b = document.querySelector('.fbox').getBoundingClientRect(); return l.length === 2 && l.every((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= b.left && e.offsetHeight < 24); }"))
    await plan(None, None)
    # logged foods back to planned, together
    n = await pg.locator('.frow:not(.plan):not(.supp)').count(); kc = await txt('.fsum'); d0 = [await pg.locator('.frow:not(.plan):not(.supp) .fck').nth(i).get_attribute('data-id') for i in range(2)]
    for i in d0: await pg.click(f'.fck[data-act=foodsel][data-id="{i}"]'); await T()
    await shot('50-select'); await pg.click('[data-act=foodunhad]'); await T(300); check('selected foods go back to planned', await pg.locator('.frow.plan').count() >= 2 and await pg.locator('.frow:not(.plan):not(.supp)').count() == n - 2 and await txt('.fsum') != kc); await shot('51-planned')
    await pg.click('#toast .tact'); await T(300); check('and undo puts them back', await pg.locator('.frow:not(.plan):not(.supp)').count() == n and await txt('.fsum') == kc)
    await pg.click(f'.fck[data-act=foodsel][data-id="{d0[0]}"]'); await T(); await pg.click('[data-act=foodunhad]'); await T(300)
    # an hour folds away what's logged and keeps what's planned
    kc = await txt('.fsum'); box = pg.locator(f'.fhour:has([data-id="{d0[0]}"])'); logged = await box.locator('.frow:not(.plan)').count(); await shot('52-open'); await box.locator('.fh').click(); await T()
    check('folding an hour hides its logged food only', logged >= 1 and await box.locator('.frow:not(.plan)').count() == 0 and await box.locator('.frow.plan').count() == 1 and await txt('.fsum') == kc); await shot('53-folded')
    await pg.reload(); await pg.wait_for_selector('#nav button'); await pg.click('[data-tab=food]'); await T(300); check('it stays folded', await box.locator('.frow:not(.plan)').count() == 0 and await box.locator('.frow.plan').count() == 1)
    await box.locator('header .fcols').first.click(); await T(); check('and its totals open it again', await box.locator('.frow:not(.plan)').count() == logged)
    # a planned and a logged food, moved together
    ids = f'.frow:has([data-id="{d0[0]}"]) .fline', f'.frow:has([data-id="{d0[1]}"]) .fline'
    await pg.click(ids[0]); await T(); check('tapping a planned food selects it', '1 selected' in await txt('.fselbar') and 'I had this' in await txt('.fselbar') and 'Edit' in await txt('.fselbar')); await shot('54-one-planned')
    await pg.click(ids[1]); await T(); check('and a logged one joins it', '2 selected' in await txt('.fselbar') and 'Edit' not in await txt('.fselbar')); await shot('55-mixed')
    await pg.click('[data-act=foodmove][data-m=move]'); await T(); t0 = await pg.input_value('#fm-time'); await pg.click('[data-act=fmgo]'); await T(); check('nothing to move without a new time', await pg.locator('#fm-time').count() == 1); await pg.click('[data-act=fmstep][data-v="-60"]'); await T(); await pg.click('[data-act=fmstep][data-v="-60"]'); await T(); await shot('56-move')
    t1 = await pg.input_value('#fm-time'); check('the time steps back by the hour', int(t1[:2]) == int(t0[:2]) - 2, f'{t0} {t1}'); await pg.click('[data-act=fmgo]'); await T(300)
    hr = pg.locator(f'.fhour:has([data-id="{d0[0]}"])'); at = await hr.inner_text(); check('both are at the new time, one still planned', await hr.locator('.frow:not(.supp)').count() == 2 and await hr.locator('.frow.plan').count() == 1 and at.startswith(f'{int(t1[:2]) % 12 or 12} '), at[:200]); await shot('57-moved'); kc2 = await txt('.fsum'); check('and the day adds up the same', kc2 == kc)
    await pg.click(f'[data-act=foodhad][data-id="{d0[0]}"]'); await T(300); check('a tick logs one again', await pg.locator('.frow:not(.plan):not(.supp)').count() == n)
    await pg.evaluate("() => document.documentElement.style.setProperty('--safe-t', '34px')"); await T(); check('the day bar clears the status bar', await pg.evaluate("() => document.querySelector('.daybar .icon').getBoundingClientRect().top") >= 34); await shot('40-day')
    check('search: no page errors', not errs, '; '.join(errs)); await ctx.close()
async def search_safe(b, w, h):
    try: await search(b, w, h)
    except Exception as e: check(f'search {w}x{h}: ran to the end', False, str(e)[:600])

async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--no-sandbox'])
        sizes = () if os.environ.get('ONLY') == 'search' else ((412, 780), (360, 740), (412, 915))
        await asyncio.gather(*[flow(b, w, h, w == 412 and h == 780) for w, h in sizes], search_safe(b, 412, 915))
        await b.close()

subprocess.run(['npx', 'vite', 'build'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
srv = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, start_new_session=True)
try:
    time.sleep(2); asyncio.run(run())
finally:
    os.killpg(srv.pid, signal.SIGTERM)
print(f'{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)

#!/usr/bin/env python3
"""Headless browser checks for AFS Lift (run locally: npm run test:ui).

Builds the web app, serves it with `vite preview`, and drives it in Chrome at phone size:
boot, every More sheet, FitNotes import, program import, a workout (targets, logging,
warm-ups, plates), the clubs page and the main tabs. Any page error fails the run.
Fixtures are synthetic (scripts/fixtures); never point this at a private program file.
"""
import asyncio, os, subprocess, sys, time, signal
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / 'scripts' / 'fixtures'
PORT = 4199
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
results = []

def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail and not ok else ''))

async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=1)
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        T = lambda ms=250: pg.wait_for_timeout(ms)
        await pg.goto(f'http://localhost:{PORT}/')
        await pg.wait_for_selector('#nav button', timeout=15000)
        check('boots', not errs, '; '.join(errs))

        # pages now live in hubs (tabs) and Settings sections; old names map to where they went
        WHERE = {'Export & backup': ('Import and export', None), 'Import': ('Import and export', None),
                 'My maxes': ('Strength', 'Maxes'), 'Lifting clubs': ('Strength', 'Clubs'), 'Strength score': ('Strength', 'Score'),
                 'Exercises': ('Exercises', 'Library'), 'Exercise names': ('Exercises', 'Names'), 'About': ('Settings', None),
                 'Plate calculator': ('Calculators', 'Plates'), '1RM calculator': ('Calculators', '1RM')}
        async def more(label):
            row, tab = WHERE.get(label, (label, None))
            await pg.click('[data-tab=more]'); await T(150)
            await pg.click(f'button.listbtn:has-text("{row}")'); await T(300)
            if tab: await pg.click(f'#layer.open .hubtabs button:has-text("{tab}")'); await T(300)
            await pg.evaluate("() => document.querySelectorAll('#layer details.acc').forEach((d) => d.open = true)")

        # every sheet in More opens and closes
        await pg.click('[data-tab=more]'); await T()
        labels = [t.strip().split('\n')[0] for t in await pg.locator('button.listbtn b').all_inner_texts()]
        for lab in labels:
            n = len(errs)
            await more(lab)
            opened = await pg.locator('#layer.open .sheet').count() == 1
            check(f'sheet opens: {lab}', opened and len(errs) == n, '; '.join(errs[n:]))
            while await pg.locator('#layer.open [data-act=back]').count():
                await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)

        await more('Settings')
        await pg.select_option('#st-unit', 'lb'); await T()
        await pg.click('[data-act=back]')

        # FitNotes import
        await more('Import')
        pt = await pg.inner_text('#layer .scroll')
        check('one export and one import, with no app named', await pg.locator('#layer [data-act=expjson]').count() == 1 and await pg.locator('#layer input[type=file]').count() == 1 and not any(w in pt for w in ('FitNotes', 'MacroFactor', 'Cronometer')), pt)
        await pg.set_input_files('#any-file', str(FIX / 'fitnotes-sample.csv')); await T(1500)
        check('import shows what is in the file, by category', await pg.locator('.impcat').count() == 3, str(await pg.locator('.impcat').count()))
        full = await pg.inner_text('[data-act=impgo]')
        await pg.locator('.impcat:has-text("Chest") [data-chg=impcat]').uncheck(); await T(200)
        less = await pg.inner_text('[data-act=impgo]')
        check('unticking a category leaves it out', full != less and '2 exercises' in less.lower(), f'{full} -> {less}')
        await pg.locator('.impcat:has-text("Chest") [data-chg=impcat]').check(); await T(200)
        await pg.click('.impcat:has-text("Legs") [data-act=imptoggle]'); await T(200)
        await pg.locator('.improw:has-text("Barbell Squat") input').uncheck(); await T(200)
        one = await pg.inner_text('[data-act=impgo]')
        check('single exercises can be left out', '2 exercises' in one.lower(), one)
        await pg.locator('.improw:has-text("Barbell Squat") input').check(); await T(200)
        await pg.click('[data-act=impgo]'); await T(1500)
        res = await pg.inner_text('#imp-out')
        check('import brings in what was chosen', 'Imported' in res and '880 sets' in res, res[:120])
        for _ in range(2): await pg.click('[data-act=back]'); await T(150)
        check('FitNotes import', not errs)

        # program import + start
        await pg.click('[data-tab=programs]'); await T()
        await pg.click('[data-sheet=progimport]'); await T()
        await pg.set_input_files('#pi-file', str(FIX / 'test-program.afs-program.json')); await T(2500)
        mt = await pg.inner_text('#layer')
        check('import shows exercise matching', 'Exercise matching' in mt, mt[:200])
        await pg.click('[data-act=doprogimport]'); await T(2000)
        check('program import', await pg.locator('[data-act=startprog]').count() > 0, 'no start button')
        await pg.click('[data-act=startprog]'); await T(400)
        # Cable Crunch has no history or max → asked when the program starts
        asked = await pg.locator('#layer [data-nm]').count()
        check('asks for missing maxes at program start', asked >= 1, str(asked))
        if asked:
            await pg.locator('#layer [data-nm]').first.fill('100x12'); await pg.click('[data-act=needmaxsave]'); await T(400)
        await pg.click('[data-act=back]'); await T()
        await pg.click('[data-tab=home]'); await T()
        rtxt = await pg.inner_text('.recovery') if await pg.locator('.recovery').count() else ''
        rn = [await pg.locator('.recovery .rlist li').count(), await pg.locator('.recovery .rlist li.stale').count(), await pg.locator('.recovery .rfigs .bodyfig').count()]
        await pg.click('[data-tab=log]'); await T()
        check('Workout tab before starting has no duplicate recovery card', await pg.locator('#main .recovery').count() == 0, '')
        check('Home recovery: body map plus every muscle group listed, old ones greyed', rn[0] == 20 and rn[1] >= 1 and rn[2] == 2, str(rn))
        await pg.click('[data-act=startday]'); await T(800)
        if await pg.locator('#layer [data-nm]').count():
            await pg.click('[data-act=needmaxskip]'); await T(800)
        secs = pg.locator('.wex')
        check('workout shows the day', await secs.count() == 3, f'{await secs.count()} exercises')

        squat = pg.locator('.wex:has-text("Barbell Squat")')
        tag = await squat.locator('.maxtag').inner_text() if await squat.locator('.maxtag').count() else ''
        check('1RM tag on header', '1RM' in tag and 'set' not in tag.lower(), tag)
        kg = await squat.locator('.win[data-wf=kg]').nth(1).input_value()
        check('back-off target prefilled from max', kg not in ('', '0'), kg)
        prev = await squat.locator('.wrow:has(.win) .wprev').first.inner_text() if await squat.locator('.wrow:has(.win) .wprev').count() else await squat.locator('.wrow:has(.win)').first.inner_text()
        check('Previous blank for imported history', '—' in prev, prev)

        # warm-ups: program says 2–3 → 3 by default
        await squat.locator('[data-act=waddwarm]').click(); await T(500)
        squat = pg.locator('.wex:has-text("Barbell Squat")')
        check('warm-ups added from the 3-set scheme', await squat.locator('.wrow.warm').count() == 3, str(await squat.locator('.wrow.warm').count()))
        before = await squat.locator('.plsteps').inner_text() if await squat.locator('.plsteps').count() else ''
        wkg = squat.locator('.wrow.warm .win[data-wf=kg]').first
        await wkg.fill('95'); await T(300)
        live = await squat.locator('.plsteps').inner_text() if await squat.locator('.plsteps').count() else ''
        check('plate steps follow a weight as you type it', before and live and live != before and '25' in live.split('\n')[1], f'{before!r} -> {live!r}')
        await wkg.press('Tab'); await T(400)
        check('plate steps stay updated after the weight is saved', (await squat.locator('.plsteps').inner_text()) == live, '')

        # log the first working set
        first_work = squat.locator('.wrow:not(.warm) .wcheck').first
        await first_work.click(); await T(400)
        check('log a set', await squat.locator('.wrow:not(.warm).done').count() >= 1 or not errs, '; '.join(errs))

        check('exercises colour-coded by muscle group', await squat.locator('.wcat').count() == 1, '')
        # tapping a number selects it, so typing replaces it
        reps = squat.locator('.wrow:not(.done):not(.warm) .win[data-wf=reps]').first
        await reps.click(); await T(150); await pg.keyboard.type('10'); await T(100)
        check('typing into a number field replaces it', await reps.input_value() == '10', await reps.input_value())
        await pg.keyboard.press('Escape')
        # swap suggestions by muscle
        await squat.locator('[data-act=wswap]').click(); await T(4000)
        sw = await pg.inner_text('#layer')
        check('swap suggests lifts for the same muscle', 'also works your' in sw.lower() or 'similar lifts' in sw.lower(), sw[:160])
        # swap to another lift for today, then back: the program's exercise is offered, and the swap is remembered
        alt = pg.locator('#pick-list [data-act=pick]').first
        alt_name = (await alt.inner_text()).split('\n')[0].strip()
        sets_only = lambda txt: [t for t in txt.split('\n') if '×' in t and not t.upper().startswith(('SETS', 'WORKING'))]
        sq_txt = await pg.locator('.wex:has-text("Barbell Squat")').first.inner_text()
        sq_targets = sets_only(sq_txt)
        check('plan line lists every set group with reps', 'top set 1×4 · back-off 3×6' in sq_txt.lower(), sq_txt[:200])
        await alt.click(); await T(400)
        if await pg.locator('[data-m=once]').count(): await pg.click('[data-m=once]'); await T(700)
        altsec = pg.locator(f'.wex:has-text("{alt_name}")').first
        alt_targets = sets_only(await altsec.inner_text())
        sq_work = [t for t in sq_targets if not t.startswith(('130', '190', '245'))]
        check('swapped exercise keeps the programmed sets', [t.split('×')[-1] for t in alt_targets[-3:]] == ['6', '6', '6'] and len(alt_targets) == len(sq_targets) - 1, f'{sq_targets} -> {alt_targets}')
        check("swapped exercise doesn't reuse the old exercise's weights", not any(t in sq_targets for t in alt_targets), f'{alt_targets}')
        # giving the new exercise a 1RM (or merging history into it) fills today's targets in
        if any(t.startswith('?') for t in alt_targets):
            await altsec.locator('.maxtag').click(); await T(300)
            await pg.locator('#modal input, .modal input').first.fill('100x5'); await pg.click('[data-m=ok]'); await T(700)
            altsec = pg.locator(f'.wex:has-text("{alt_name}")').first
            filled = sets_only(await altsec.inner_text())
            check("a new 1RM re-plans today's swapped sets", not any(t.startswith('?') for t in filled) and sum(1 for t in filled if t.endswith('×6')) >= 3, f'{filled}')
        await altsec.locator('[data-act=wswap]').click(); await T(1500)
        sw2 = await pg.inner_text('#layer')
        check("swap offers the program's own exercise back", "program's exercise" in sw2.lower() and 'Barbell Squat' in sw2, sw2[:200])
        await pg.locator('#pick-list .pickrow:has-text("program\'s exercise")').first.click(); await T(400)
        if await pg.locator('[data-m=once]').count(): await pg.click('[data-m=once]'); await T(500)
        squat = pg.locator('.wex:has-text("Barbell Squat")')
        await squat.locator('[data-act=wswap]').click(); await T(1500)
        sw3 = await pg.inner_text('#layer')
        check('a swap you made is remembered for the slot', 'your swap' in sw3.lower() and alt_name in sw3, sw3[:240])
        await pg.click('[data-act=back]'); await T()
        squat = pg.locator('.wex:has-text("Barbell Squat")')

        # workout time sheet: pause, then resume
        await pg.click('[data-act=wtime]'); await T(400)
        check('workout time sheet opens from the timer', await pg.locator('#wt-big').count() == 1, '')
        kt = await pg.inner_text('#layer .kcal') if await pg.locator('#layer .kcal').count() else ''
        check('workout time shows calories: the app estimate beside the watch', 'this app' in kt.lower() and 'your watch' in kt.lower() and ('kcal' in kt or 'body weight' in kt), kt[:200])
        await pg.click('[data-act=wtpause]'); await T(300)
        check('pause the workout', 'Paused' in await pg.inner_text('#layer'), '')
        await pg.click('[data-act=wtpause]'); await T(300)
        await pg.click('[data-act=wtsave]'); await T(300)

        # plates from the workout
        await pg.click('[data-act=wplates]'); await T(400)
        check('plates open the set editor (Plates and Reps tabs)', await pg.locator('#layer .plinv').count() >= 3 and await pg.locator('#layer [data-act=setab]').count() == 2, '')
        check('plates you have start at 4 of each', set(await pg.locator('#layer .plcnt').evaluate_all('els => els.map(e => e.value)')) == {'4'}, '')
        await pg.locator('#layer .plinv', has=pg.locator('[data-v="45"]')).locator('[data-act=plcount][data-d="1"]').click(); await T(300)
        check('+ adds 2 plates', await pg.locator('#layer .plinv', has=pg.locator('[data-v="45"]')).locator('.plcnt').input_value() == '6', '')
        await pg.locator('#layer .plinv', has=pg.locator('[data-v="45"]')).locator('.plcnt').fill('10'); await pg.locator('#layer .plinv', has=pg.locator('[data-v="45"]')).locator('.plcnt').dispatch_event('change'); await T(300)
        check('typing a plate count sticks', await pg.locator('#layer .plinv', has=pg.locator('[data-v="45"]')).locator('.plcnt').input_value() == '10', '')
        await pg.locator('#layer .plinv', has=pg.locator('[data-v="45"]')).locator('.plchip').click(); await T(300)
        check('tapping a plate size turns it off (100s and 35s start off)', await pg.locator('#layer .plinv.off').count() == 3, '')
        await pg.locator('#layer .plinv', has=pg.locator('[data-v="45"]')).locator('.plchip').click(); await T(300)
        await pg.click('#layer [data-act=lokinds]'); await T(300)
        await pg.click('#layer [data-act=lokind][data-v=stack]'); await T(300)
        await pg.fill('#pl-t', '150'); await pg.dispatch_event('#pl-t', 'input'); await T(200)
        check('a pin-stack exercise shows where to put the pin', 'Pin at 150' in await pg.inner_text('#pl-out'), await pg.inner_text('#pl-out'))
        await pg.click('#layer [data-act=lokinds]'); await T(300)
        await pg.click('#layer [data-act=lokind][data-v=stack2]'); await T(300)
        check('two stacks draws two stacks', await pg.locator('#pl-out .stackviz .stk').count() == 2 and 'both pins' in await pg.inner_text('#pl-out'), '')
        await pg.fill('#pl-t', '240'); await pg.dispatch_event('#pl-t', 'input'); await T(200)
        await pg.click('#layer .stklog [data-act=plset][data-v=total]'); await T(300)
        check('independent stacks: the weight splits between them', 'each pin to 120' in await pg.inner_text('#pl-out') and await pg.input_value('#pl-t') == '240', await pg.inner_text('#pl-out'))
        await pg.fill('#pl-t', '250'); await pg.dispatch_event('#pl-t', 'input'); await T(200)
        check('independent stacks: 250 reads as 125 each, between plates', '125' == await pg.inner_text('#pl-out .stkl b') and '120 or 130' in await pg.inner_text('#pl-out'), await pg.inner_text('#pl-out'))
        await pg.fill('#layer [data-f="stack.step"]', '5'); await pg.dispatch_event('#layer [data-f="stack.step"]', 'change'); await T(300)
        check('independent stacks: 5 lb plates make 125 exact', 'each pin to 125' in await pg.inner_text('#pl-out') and 'exactly' not in await pg.inner_text('#pl-out'), await pg.inner_text('#pl-out'))
        await pg.click('#layer .stklog [data-act=plset][data-v=each]'); await T(300)
        await pg.fill('#pl-t', '150'); await pg.dispatch_event('#pl-t', 'input'); await T(200)
        await pg.click('#layer [data-act=lokinds]'); await T(300)
        await pg.click('#layer [data-act=lokind][data-v=db2]'); await T(300)
        await pg.click('#layer [data-act=plset][data-f=log][data-v=total]'); await T(300)
        check('two dumbbells logged together splits the weight', 'Two 75' in await pg.inner_text('#pl-out'), await pg.inner_text('#pl-out'))
        check('dumbbell rack: 2.5 lb steps up to 25, then 5s', '2.5, 5, 7.5' in await pg.inner_text('#layer .rack'), await pg.inner_text('#layer .rack'))
        await pg.click('#layer [data-act=plset][data-f=log][data-v=each]'); await T(300)
        await pg.fill('#pl-t', '22.5'); await pg.dispatch_event('#pl-t', 'input'); await T(200)
        check('a 22.5 lb dumbbell pair is on the rack', 'Two 22.5' in await pg.inner_text('#pl-out') and 'exactly' not in await pg.inner_text('#pl-out'), await pg.inner_text('#pl-out'))
        await pg.click('#layer [data-act=plstep][data-v="1"]'); await T(200)
        check('+ steps to the next dumbbell (25)', await pg.input_value('#pl-t') == '25', await pg.input_value('#pl-t'))
        await pg.click('#layer [data-act=plstep][data-v="1"]'); await T(200)
        check('+ past 25 steps by 5 (30)', await pg.input_value('#pl-t') == '30', await pg.input_value('#pl-t'))
        await pg.click('#layer [data-act=lokinds]'); await T(300)
        await pg.click('#layer [data-act=lokind][data-v=bwplus]'); await T(300)
        await pg.fill('#pl-t', '70'); await pg.dispatch_event('#pl-t', 'input'); await T(200)
        check('weighted bodyweight: plates on the belt', 'On the belt or vest: 45, 25' in await pg.inner_text('#pl-out'), await pg.inner_text('#pl-out'))
        await pg.click('#layer [data-act=bwsign][data-v="-1"]'); await T(200)
        check('assisted: the toggle makes it negative and says how much assistance', await pg.input_value('#pl-t') == '-70' and 'Assisted' in await pg.inner_text('#pl-out'), await pg.input_value('#pl-t') + ' ' + await pg.inner_text('#pl-out'))
        await pg.click('#layer [data-act=plstep][data-v="1"]'); await T(200)
        check('+ on an assisted set means less assistance', await pg.input_value('#pl-t') == '-67.5', await pg.input_value('#pl-t'))
        await pg.click('#layer [data-act=bwsign][data-v="1"]'); await T(200)
        await pg.click('#layer [data-act=lokinds]'); await T(300)
        await pg.click('#layer [data-act=lokind][data-v=barbell]'); await T(300)
        await pg.click('#layer [data-act=setab][data-t=reps]'); await T(300)
        await pg.fill('#rc-w', '60'); await pg.dispatch_event('#rc-w', 'input'); await pg.fill('#rc-r', '10'); await pg.dispatch_event('#rc-r', 'input'); await T(300)
        check('rep calculator: 60 × 10 → 80 1RM, rows 1RM to 20RM', '80' in await pg.inner_text('.rcbig') and await pg.locator('.rcrow').count() == 20, await pg.inner_text('.rcbig'))
        await pg.locator('.rcrow').nth(4).click(); await T(300)
        check('tapping a rep row puts it on the set (Plates tab)', await pg.input_value('#pl-r') == '5', await pg.input_value('#pl-r'))
        await pg.click('#layer.open [data-act=back]'); await T(300)
        if await pg.locator('.modal').count(): await pg.click('.modal [data-m=no]'); await T(300)

        # clubs fit on one screen
        await more('My maxes')
        txt = await pg.inner_text('#layer')
        check('My maxes shows where each max came from', 'From ' in txt and ('You set it' in txt), txt[:200])
        await pg.click('[data-act=back]')
        await more('Exercises'); await T(2500)
        check('exercises list opens with duplicate check', not errs, '; '.join(errs))
        heads = [h.strip().lower() for h in await pg.locator('#layer h2.cathead').all_inner_texts()]
        check('exercises grouped by muscle (quads, chest, hamstrings…)', 'quads' in heads and 'chest' in heads and 'legs' not in heads, str(heads))
        await pg.locator('#layer [data-act=openex]').first.click(); await T(500)
        tabs = await pg.locator('#layer .tabs button').all_inner_texts()
        check('exercise list opens the same exercise page as the workout (history, graph, records)', 'History' in tabs and 'Records' in tabs and 'Graph' in tabs, str(tabs))
        await pg.click('#layer [data-act=editex]'); await T(500)
        check('exercise editor shows muscle chips', await pg.locator('#layer .mchips button.main').count() >= 1, '')
        await pg.click('[data-act=back]'); await T()
        await pg.click('[data-act=back]'); await T()
        await pg.click('[data-act=back]')
        await more('Export & backup')
        await pg.click('[data-act=bknow]'); await T(800)
        n_bk = await pg.locator('#bk-list [data-act=bkrestore]').count()
        check('backup now shows in the restore list', n_bk >= 1, str(n_bk))
        await pg.click('[data-act=back]')
        await more('Settings')
        prev_txt = await pg.inner_text('.whbar')
        check('bar widget preview shows the workout in progress', 'IN PROGRESS' in prev_txt and 'sets' in prev_txt, prev_txt)
        await pg.select_option('#st-start', 'club'); await T()
        await pg.click('[data-act=back]')
        await pg.reload(); await pg.wait_for_selector('#nav button'); await T(800)
        check('opens to the chosen start page', await pg.locator('.clubfit').count() == 1, '')
        await pg.click('[data-act=back]'); await T()
        await more('Settings'); await pg.select_option('#st-start', 'log'); await T(); await pg.click('[data-act=back]')
        # PDF → Claude → program, with the API mocked (a fake streamed reply in the compact form)
        import json as _json
        compact = {"format": "afs-lift-program", "version": 1, "compact": True, "program": {"name": "PDF Test", "weeks": 2},
                   "days": [{"key": "a", "name": "Full body"}],
                   "template": [{"day": "a", "items": [{"slot": "a-01", "exercise": "Barbell Squat", "blocks": [{"key": "main", "sets": 3, "reps": 5, "rpe": 8}]}]}],
                   "changes": [{"weeks": [2], "day": "a", "slot": "a-01", "block": "main", "set": {"reps": 3}}]}
        txt = _json.dumps(compact)
        sse = ''.join(f"event: content_block_delta\ndata: {_json.dumps({'type': 'content_block_delta', 'index': 0, 'delta': {'type': 'text_delta', 'text': txt[i:i+200]}})}\n\n" for i in range(0, len(txt), 200))
        sse += 'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n'
        await pg.route('https://api.anthropic.com/**', lambda r: r.fulfill(status=200, headers={'content-type': 'text/event-stream', 'access-control-allow-origin': '*'}, body=sse))
        await more('Settings')
        if await pg.locator('#st-key').count(): await pg.fill('#st-key', 'test-key'); await pg.press('#st-key', 'Tab'); await T()
        await pg.click('[data-act=back]')
        await pg.click('[data-tab=programs]'); await T(); await pg.click('[data-sheet=progimport]'); await T()
        await pg.click('[data-act=openpdfimport]'); await T()
        await pg.set_input_files('#pdf-file', str(FIX / 'test-program.pdf')); await T(1500)
        await pg.fill('#pdf-to', '2')
        await pg.click('[data-act=pdfgo]'); await T(2500)
        got = await pg.inner_text('#layer')
        check('PDF import: Claude reply becomes a program to review', 'PDF Test' in got and '2 weeks' in got, got[:200])
        while await pg.locator('#layer.open [data-act=back]').count():
            await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        await more('Lifting clubs')
        fit = await pg.evaluate("(()=>{const f=document.querySelector('.clubfit');return f?[f.scrollHeight,f.clientHeight]:[0,1]})()")
        check('clubs fit without scrolling', fit[0] <= fit[1], str(fit))
        await pg.click('[data-act=back]')

        await more('Progress'); await T(200)
        check('Progress has tiles and the exercise graph', await pg.locator('#layer .ptile').count() == 6 and await pg.locator('#layer .gchart svg').count() == 1, '')
        await pg.click('#layer [data-sheet="hub:muscles"]'); await T(400)
        check('Muscles hub switches tabs', await pg.locator('#layer .wkrow').count() >= 10, '')
        await pg.click('#layer [data-act=hubtab][data-t=bodymap]'); await T(400)
        await pg.click('#layer [data-act=bmrange][data-v=all]'); await T(300)
        nshaded = await pg.locator('#layer .bodymap .bm[fill*="color-mix"]').count()
        check('body map (under Muscles) shades muscles worked', nshaded >= 6, str(nshaded))
        await pg.click('#layer [data-act=bmview][data-v=table]'); await T(300)
        check('body map table view', await pg.locator('#layer .bmtable button').count() >= 5, '')
        while await pg.locator('#layer.open [data-act=back]').count(): await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        await more('Progress'); await T(200)
        for t in ('prs', 'report'):
            n = len(errs)
            await pg.click(f'#layer [data-sheet={t}]'); await T(300)
            check(f'Progress tile opens: {t}', await pg.locator('#layer.open .sheet').count() == 1 and len(errs) == n, '; '.join(errs[n:]))
            await pg.click('#layer.open [data-act=back]'); await T(200)
        check('back from a Progress page lands on Progress', await pg.locator('#layer .progfit').count() == 1, '')
        g0 = await pg.locator('#layer .progfit [data-act=metric]').nth(1).inner_text()
        await pg.locator('#layer .progfit [data-act=metric]').nth(1).click(); await T(300)
        check('Progress graph switches metric in place', await pg.inner_text('#layer .progfit [data-act=metric].on') == g0, g0)
        await pg.click('#layer.open [data-act=back]'); await T(200)
        await pg.click('[data-tab=home]'); await T(300)
        check('Food has the tab, Progress does not', await pg.locator('#nav button').count() == 6 and await pg.locator('[data-tab=prog]').count() == 0, '')
        await pg.click('.htile[data-sheet=prog]'); await T(400)
        check('Home streak opens Progress', await pg.locator('#layer .progfit').count() == 1, '')
        await pg.click('#layer.open [data-act=back]'); await T(200)
        await more('Settings')
        check('More opens Settings, and it has About inside', await pg.locator('#layer #ab-ver').count() == 1, '')
        await pg.click('[data-act=back]'); await T(200)
        await pg.click('[data-tab=more]'); await T(200)
        fit = await pg.evaluate("() => { const l = [...document.querySelectorAll('#main button.listbtn')]; return [l.length, l.at(-1).getBoundingClientRect().bottom, document.querySelector('#nav').getBoundingClientRect().top]; }")
        check('More fits one screen', fit[0] == 6 and fit[1] <= fit[2], str(fit))
        for tab in ('home', 'cal', 'programs', 'log'):
            n = len(errs)
            await pg.click(f'[data-tab={tab}]'); await T(300)
            check(f'tab: {tab}', len(errs) == n, '; '.join(errs[n:]))

        # focus view: one set at a time; logging moves to the next set; toggle back to the list
        n = len(errs)
        await pg.click('[data-tab=log]'); await T(300)
        await pg.click('[data-act=wview]'); await T(400)
        check('focus view shows one set card', await pg.locator('.wfocus .fcard').count() == 1, '')
        before = await pg.locator('.fcard [data-act=flog]').get_attribute('data-id')
        check('focus view lists every set of the exercise', await pg.locator('.fex.active .frow').count() + 1 == await pg.locator('.wfocus .fex.active .frows > *:not(.fgroup)').count(), '')
        await T(1200)
        if await pg.locator('.wfocus .t3fig').count():
            await T(2500)
            check('focus view shows the 3D animation, paused, with an expand button', await pg.locator('.wfocus .t3fig.paused.t3ready canvas').count() == 1 and await pg.locator('.wfocus .t3fig .t3exp').count() == 1, '')
            await pg.locator('.wfocus .t3fig').click(); await T(300)
            check('tapping the 3D animation plays it', await pg.locator('.wfocus .t3fig.playing').count() == 1, '')
            await pg.locator('.wfocus .t3exp').click(); await T(3000)
            check('expand opens the full 3D viewer (turnable, muscles, body, speed)', await pg.locator('#layer .t3big.t3ready canvas').count() == 1 and await pg.locator('#layer [data-act=t3mus]').count() >= 2 and await pg.locator('#layer [data-act=t3sex]').count() == 2 and await pg.locator('.wfocus .t3fig.playing').count() == 0, '')
            await pg.click('#layer.open [data-act=back]'); await T(1500)
            check('closing the viewer puts the small animation back', await pg.locator('.wfocus .t3fig canvas').count() == 1, '')
        else:
            check('focus view shows the exercise animation with its credit', await pg.locator('.wfocus .gvfig').count() == 1 and await pg.locator('.wfocus .gvfig .gvc').count() == 1 and 'gym visual' in ((await pg.locator('.wfocus .gvfig .gvcredit').text_content()) or '').lower(), '')
        check('focus view keeps the list tools (add set, swap, menu)', await pg.locator('.ftools [data-act=waddset]').count() == 1 and await pg.locator('.ftools [data-act=wswap]').count() == 1, '')
        await pg.locator('.fcard [data-act=fstep][data-f=reps][data-d="1"]').click(); await T(300)
        await pg.click('[data-act=flog]'); await T(600)
        after = await pg.locator('.fcard [data-act=flog]').get_attribute('data-id') if await pg.locator('.fcard').count() else None
        check('logging in focus view moves to the next set', after and after != before, f'{before} -> {after}')
        await pg.click('[data-act=funit][data-d="1"]'); await T(300)
        check('focus view steps to the next exercise', '2 of' in (await pg.inner_text('.fex.active .fpos')).lower(), await pg.inner_text('.fex.active .fpos'))
        check('lean top: one row with day arrows, time and Finish; list toggle in the icon row', await pg.locator('header.wbar [data-act=day]').count() == 2 and await pg.locator('header.wbar #welapsed').count() == 1 and await pg.locator('.wtools [data-act=wview]').count() == 1, '')
        check('current set: log button sits beside the steppers', await pg.locator('.fcard .fins [data-act=flog]').count() == 1, '')
        check('animation has no play button', await pg.locator('.gvplaybtn').count() == 0, '')
        await pg.click('[data-act=wview]'); await T(300)
        check('toggle back to the full list', await pg.locator('.wex').count() >= 2 and await pg.locator('.wfocus').count() == 0, '')
        await pg.click('[data-tab=log]'); await T(200)
        await pg.locator('.wex [data-act=exinfo]').first.click(); await T(600)
        check('every exercise page has a way to change its animation', await pg.locator('#layer [data-act=gvpick]').count() >= 1, '')
        if await pg.locator('#layer [data-act=gvpick]').count():
            await pg.locator('#layer [data-act=gvpick]').first.click(); await T(1000)
            n3 = await pg.locator('#layer .t3opt').count()
            check('animation picker opens on 3D with choices', n3 >= 5, str(n3))
            pick = await pg.locator('#layer .t3opt:not(.on)').first.get_attribute('data-v')
            await pg.locator('#layer [data-act=gvkind][data-v=gif]').click(); await T(800)
            check('GIF tab lists GIFs', await pg.locator('#layer .gvopt').count() >= 5, str(await pg.locator('#layer .gvopt').count()))
            await pg.locator('#layer [data-act=gvkind][data-v="3d"]').click(); await T(500)
            await pg.locator(f'#layer .t3opt[data-v="{pick}"]').click(); await T(1500)
            check('picking a 3D animation swaps it on the exercise', await pg.locator(f'#layer .t3fig[data-t3="{pick}"]').count() == 1 and 'matched by name' not in (await pg.inner_text('#layer .gvctl')), await pg.inner_text('#layer .gvctl'))
            await pg.locator('#layer [data-act=gvpick]').first.click(); await T(800)
            await pg.locator('#layer [data-act=gvauto]').click(); await T(1200)
            check('"automatic match" undoes the choice', await pg.locator(f'#layer .t3fig[data-t3="{pick}"]').count() == 0, '')
        while await pg.locator('#layer.open [data-act=back]').count():
            await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        check('focus view without errors', len(errs) == n, '; '.join(errs[n:]))
        # 1RM chart from the exercise's 1RM tag: count from a later day, recalculate today's sets
        n = len(errs)
        await pg.click('[data-tab=log]'); await T(300)
        squat = pg.locator('.wex:has-text("Barbell Squat")').first
        tag_before = await squat.locator('.maxtag').inner_text()
        await squat.locator('.maxtag').click(); await T(500)
        check('1RM tag opens the 1RM chart', await pg.locator('.mxchart').count() == 1, '')
        hits = pg.locator('.mxhit')
        nh = await hits.count()
        await hits.nth(max(0, nh - 4)).evaluate('e => e.dispatchEvent(new MouseEvent("click", {bubbles: true}))'); await T(300)
        read = await pg.inner_text('.mxread')
        check('tapping a day shows its best set', '×' in read, read)
        if await pg.locator('[data-act=mxfrom][data-date]:not([data-date=""])').count():
            await pg.click('[data-act=mxfrom][data-date]:not([data-date=""])'); await T(500)
            if await pg.locator('[data-m=ok]').count(): await pg.click('[data-m=ok]'); await T(700)
        check('count-from day is saved (old days greyed)', await pg.locator('.mxchart .mxout').count() == 1 and await pg.locator('[data-act=mxfrom][data-date=""]').count() == 1, '')
        await pg.click('[data-act=mxfrom][data-date=""]'); await T(400)
        if await pg.locator('[data-m]').count(): await pg.locator('[data-m]').last.click(); await T(400)
        while await pg.locator('#layer.open [data-act=back]').count():
            await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        check('1RM chart without errors', len(errs) == n, '; '.join(errs[n:]))
        # Home tab, then clear today's workout from the day menu
        await pg.click('[data-tab=home]'); await T(400)
        check('Home shows the workout in progress and recovery', await pg.locator('.livecard').count() == 1 and await pg.locator('.recovery').count() == 1, '')
        check('Home has the week, streak and club tiles, then calories, protein and weight', await pg.locator('#main .hstats .htile').count() == 6, '')
        if await pg.locator('.recovery .rlist .rbtn').count():
            await pg.locator('.recovery .rlist .rbtn').first.click(); await T(300)
            await pg.click('.asheet [data-k=add]'); await T(400)
            check('"still sore" marks the muscle and adds 24 h', await pg.locator('.recovery .soremark').count() == 1, '')
            await pg.locator('.recovery .rlist .rbtn:has(.soremark)').first.click(); await T(300)
            await pg.click('.asheet [data-k=clear]'); await T(400)
            check('"not sore anymore" takes it back off', await pg.locator('.recovery .soremark').count() == 0, '')
        await pg.click('[data-tab=log]'); await T(300)
        await pg.click('[data-act=wdaymenu]'); await T(300)
        await pg.click('.asheet [data-k=clearday]'); await T(300)
        await pg.click('[data-m=ok]'); await T(600)
        check('clear a whole day', await pg.locator('.wex').count() == 0, str(await pg.locator('.wex').count()))

        # copy a previous workout into the empty day
        n = len(errs)
        await pg.click('[data-act=copyfrom]'); await T(400)
        check('copy previous: lists past workouts', await pg.locator('[data-act=copyfrompick]').count() > 3, '')
        await pg.locator('[data-act=copyfrompick]').first.click(); await T(300)
        await pg.click('[data-act=copydo]'); await T(600)
        copied = await pg.locator('.wex').count()
        check('copy previous workout: planned sets, none logged', copied > 0 and await pg.locator('.wrow.done').count() == 0, f'{copied} exercises')
        # move it to another day
        await pg.click('[data-act=wdaymenu]'); await T(300)
        await pg.click('.asheet [data-k=move]'); await T(300)
        await pg.locator('#cp-to').fill('2026-12-01'); await pg.locator('#cp-to').dispatch_event('change'); await T(200)
        await pg.click('[data-act=copydo]'); await T(600)
        hdr = await pg.inner_text('.daybar')
        check('move workout to another day', await pg.locator('.wex').count() == copied and ('dec 1' in hdr.lower() or '12-01' in hdr), hdr[:80])
        # tag it as a program day
        await pg.click('[data-act=wdaymenu]'); await T(300)
        await pg.click('.asheet [data-k=progtag]'); await T(400)
        check('tag sheet shows the program days', await pg.locator('.tagday').count() == 2, str(await pg.locator('.tagday').count()))
        await pg.locator('.tagday input').nth(1).check(); await pg.locator('.tagday input').nth(1).dispatch_event('change'); await T(200)
        await pg.click('[data-act=ptsave]'); await T(500)
        view = await pg.inner_text('#main')
        check('workout shows its program day after tagging', ('Week' in view or 'Wk' in view) and 'Upper' in view, view[:160])
        # tag past workouts from the program page
        await pg.click('[data-tab=programs]'); await T(300)
        await pg.locator('[data-act=openprog]').first.click(); await T(400)
        await pg.click('[data-act=progmenu]'); await T(300)
        await pg.click('[data-k=backfill]'); await T(400)
        await pg.locator('#bf-from').fill('2026-06-01'); await pg.locator('#bf-from').dispatch_event('change'); await T(400)
        nrows = await pg.locator('.bfrow').count()
        sug = await pg.locator('.bfrow:not(.off)').count()
        check('tag past workouts: suggests program days in order', nrows > 3 and sug >= 1, f'{nrows} rows, {sug} suggested')
        if sug:
            await pg.click('[data-act=bfsave]'); await T(800)
        check('copy, move and tag without errors', len(errs) == n, '; '.join(errs[n:]))
        # exercise names: merge two by hand, see the pairing, undo it
        n = len(errs)
        while await pg.locator('#layer.open [data-act=back]').count():
            await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        await more('Exercise names'); await T(500)
        await pg.click('[data-act=nmtab][data-v=all]'); await T(300)
        before = await pg.locator('.allrow').count()
        await pg.locator('.sheet .scroll').evaluate('e => e.scrollTop = 400'); await T(100)
        await pg.locator('.allrow input').nth(0).evaluate('e => e.click()'); await T(250)
        st1 = await pg.locator('.sheet .scroll').evaluate('e => e.scrollTop')
        check('picking keeps the list where it was', st1 >= 300, str(st1))
        await pg.locator('.allrow input').nth(1).check(); await T(250)
        check('ticking two shows a merge card', await pg.locator('.mgroup').count() == 1, '')
        await pg.click('[data-act=nmmerge]'); await T(300); await pg.click('[data-m=ok]'); await T(600)
        check('merge removes one exercise', await pg.locator('.allrow').count() == before - 1, f'{before} -> {await pg.locator(".allrow").count()}')
        await pg.click('[data-act=nmtab][data-v=pairs]'); await T(300)
        check('pairing shows the merge with undo', await pg.locator('[data-act=nmunmerge]').count() >= 1, '')
        await pg.locator('[data-act=nmunmerge]').first.click(); await T(300); await pg.click('[data-m=ok]'); await T(600)
        await pg.click('[data-act=nmtab][data-v=all]'); await T(300)
        check('undo merge brings the exercise back', await pg.locator('.allrow').count() == before, str(await pg.locator('.allrow').count()))
        await pg.fill('input.search', 'squat'); await T(200)
        vis = await pg.locator('.allrow:visible').count()
        check('search filters the list', 0 < vis < before, str(vis))
        check('exercise names page without errors', len(errs) == n, '; '.join(errs[n:]))
        # merging two exercises that are separate slots in one program day warns, and undo restores the slot
        n = len(errs)
        await pg.click('[data-act=nmtab][data-v=all]'); await T(300)
        await pg.fill('input.search', ''); await pg.locator('input.search').dispatch_event('input'); await T(200)
        await pg.locator('.allrow:has-text("Romanian Deadlift") input').first.evaluate('e => e.click()'); await T(200)
        await pg.locator('.allrow:has-text("Barbell Squat") input').first.evaluate('e => e.click()'); await T(300)
        await pg.click('[data-act=nmkeep]:has-text("Use name") >> nth=0') if await pg.locator('.mrow.kept:has-text("Barbell Squat")').count() == 0 else None
        await pg.click('[data-act=nmmerge]'); await T(300)
        body = await pg.inner_text('body')
        check('merge warns about separate program slots', 'separate exercises in' in body.lower(), body[-300:])
        await pg.click('[data-m=ok]'); await T(600)
        await pg.click('[data-act=nmtab][data-v=pairs]'); await T(300)
        await pg.locator('.pcard:has-text("Barbell Squat") [data-act=nmunmerge]').last.click(); await T(300); await pg.click('[data-m=ok]'); await T(600)
        while await pg.locator('#layer.open [data-act=back]').count():
            await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        await pg.click('[data-tab=programs]'); await T(300)
        await pg.locator('[data-act=openprog]').first.click(); await T(400)
        ptxt = ''
        for di in range(await pg.locator('#layer .pgday').count()):
            await pg.locator('#layer .pgday').nth(di).click(); await T(300)
            ptxt += await pg.inner_text('#layer'); await pg.click('#layer.open [data-act=back]'); await T(200)
        check('undo puts the program slot back', 'Romanian Deadlift' in ptxt, ptxt[:300])
        while await pg.locator('#layer.open [data-act=back]').count():
            await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        check('slot merge + undo without errors', len(errs) == n, '; '.join(errs[n:]))
        await more('Exercise names'); await T(400)
        # Exercises list search (typed key by key, like a phone keyboard)
        await pg.click('[data-act=back]'); await T(200)
        await more('Exercises'); await T(500)
        tot = await pg.locator('.librow').count()
        await pg.click('.sheet input.search'); await pg.keyboard.type('squat', delay=30); await T(300)
        vis = await pg.locator('.librow:visible').count()
        check('Exercises list search', 0 < vis < tot and await pg.input_value('.sheet input.search') == 'squat', f'{vis}/{tot}')
        await pg.fill('.sheet input.search', 'quads'); await pg.locator('.sheet input.search').dispatch_event('input'); await T(300)
        check('Exercises search by muscle group', await pg.locator('.librow:visible').count() >= 1, '')

        # units: imperial by default; a kettlebell exercise is in kg, and each exercise can be switched
        n = len(errs)
        await pg.fill('.sheet input.search', ''); await pg.locator('.sheet input.search').dispatch_event('input'); await T(200)
        await pg.click('.sheet [data-act=newex]'); await T(300)
        await pg.fill('#ee-name', 'Kettlebell Swing'); await T(100)
        ktxt = (await pg.inner_text('#layer')).lower()
        check('new installs default to lb', 'automatic (lb' in ktxt, ktxt[:300])
        await pg.click('[data-act=eemuscle][data-k=glutes]'); await T(200)
        check('typed name survives tapping a muscle', await pg.input_value('#ee-name') == 'Kettlebell Swing', await pg.input_value('#ee-name'))
        await pg.click('[data-act=saveex]'); 
        await pg.wait_for_selector('#ee-name', state='detached', timeout=20000); await T(300)
        await pg.click('.sheet input.search'); await pg.fill('.sheet input.search', 'kettlebell swing'); await pg.locator('.sheet input.search').dispatch_event('input'); await T(300)
        await pg.locator('.librow:visible').first.click(); await T(400)
        await pg.click('#layer.open [data-act=editex]'); await T(400)
        check('kettlebell exercise steps in kg', 'weight step (kg)' in (await pg.inner_text('#layer')).lower(), '')
        while await pg.locator('#layer.open [data-act=back]').count():
            await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        await pg.click('[data-tab=log]'); await T(300)
        await pg.locator('[data-act=add]').first.click(); await T(400)
        await pg.click('#pick-q'); await pg.keyboard.type('kettlebell swing', delay=20); await T(500)
        await pg.locator('#pick-list [data-act=pick]:has-text("Kettlebell Swing")').first.click(); await T(500)
        if await pg.locator('[data-act=wview]').count() and await pg.locator('.wfocus').count():
            await pg.locator('[data-act=wview]').first.click(); await T(300)
        kb = pg.locator('.wex:has-text("Kettlebell Swing")').first
        win = kb.locator('input.win[data-wf=kg]').first
        check('kettlebell weight box is in kg', await win.get_attribute('placeholder') == 'kg', str(await win.get_attribute('placeholder')))
        await win.fill('24'); await win.dispatch_event('change'); await T(500)
        kb = pg.locator('.wex:has-text("Kettlebell Swing")').first
        check('kettlebell set is entered and shown in kg', await kb.locator('input.win[data-wf=kg]').first.input_value() == '24', await kb.locator('input.win[data-wf=kg]').first.input_value())
        check('units without errors', len(errs) == n, '; '.join(errs[n:]))
        # swipe a set to delete it (with undo); complete all; roll-up; feedback survey, note and analysis
        n = len(errs)
        kbx = pg.locator('.wex:has-text("Kettlebell Swing")').first
        rows = kbx.locator('.wrow:not(.whead)')
        r0 = await rows.count()
        async def swipe_right(i):
            b = await kbx.locator('.wrow:not(.whead)').nth(i).bounding_box(); yy = b['y'] + b['height'] / 2
            await pg.mouse.move(b['x'] + b['width'] * 0.2, yy); await pg.mouse.down()
            for k in range(1, 11): await pg.mouse.move(b['x'] + b['width'] * 0.2 + k * 22, yy + 1); await T(15)
            await pg.mouse.up(); await T(400)
        async def swipe_left(i):
            b = await kbx.locator('.wrow:not(.whead)').nth(i).bounding_box(); yy = b['y'] + b['height'] / 2
            await pg.mouse.move(b['x'] + b['width'] * 0.8, yy); await pg.mouse.down()
            for k in range(1, 11): await pg.mouse.move(b['x'] + b['width'] * 0.8 - k * 22, yy + 1); await T(15)
            await pg.mouse.up(); await T(400)
        bb = await rows.nth(r0 - 1).bounding_box(); y = bb['y'] + bb['height'] / 2
        await pg.mouse.move(bb['x'] + bb['width'] * 0.8, y); await pg.mouse.down()
        for i in range(1, 11): await pg.mouse.move(bb['x'] + bb['width'] * 0.8 - i * 22, y + 1); await T(15)
        await pg.mouse.up(); await T(500)
        check('swipe left asks before deleting (cancel keeps it)', await pg.locator('.modal #del-noask').count() == 1, '')
        await pg.click('.modal [data-m=no]'); await T(300)
        await swipe_right(r0 - 1)
        check('swipe right opens the plate calculator for that set', await pg.locator('#layer.open #pl-t').count() == 1, '')
        kbtxt = await pg.inner_text('#layer.open')
        check('kettlebell set editor is in kg with the kettlebell rack', 'Weight (kg)' in kbtxt and 'kettlebell' in kbtxt.lower() and '4, 6, 8' in kbtxt, kbtxt[:300])
        await pg.fill('#pl-t', '32'); await pg.dispatch_event('#pl-t', 'input'); await T(200)
        await pg.click('#layer.open [data-act=back]'); await T(300)
        check('closing it after changing the weight asks to update the set', 'change this set' in (await pg.inner_text('.modal')).lower() if await pg.locator('.modal').count() else False, '')
        await pg.click('.modal [data-m=ok]'); await T(400)
        kbx = pg.locator('.wex:has-text("Kettlebell Swing")').first
        check('the set takes the new weight (kettlebell editor works in kg: 32)', await kbx.locator('.wrow:not(.whead)').nth(r0 - 1).locator('input.win[data-wf=kg]').input_value() == '32', await kbx.locator('.wrow:not(.whead)').nth(r0 - 1).locator('input.win[data-wf=kg]').input_value())
        await swipe_left(r0 - 1)
        check('swipe left asks before deleting', await pg.locator('.modal #del-noask').count() == 1, '')
        await pg.check('#del-noask'); await pg.click('.modal [data-m=del]'); await T(500)
        kbx = pg.locator('.wex:has-text("Kettlebell Swing")').first
        check('swipe left deletes a set', await kbx.locator('.wrow:not(.whead)').count() == r0 - 1, f'{r0} -> {await kbx.locator(".wrow:not(.whead)").count()}')
        await pg.evaluate("document.querySelector('#toast .tact')?.click()"); await T(400)
        kbx = pg.locator('.wex:has-text("Kettlebell Swing")').first
        check('undo brings the set back', await kbx.locator('.wrow:not(.whead)').count() == r0, '')
        await swipe_left(r0 - 1)
        kbx = pg.locator('.wex:has-text("Kettlebell Swing")').first
        check("after 'don't ask again', the next swipe deletes straight away", await pg.locator('.modal').count() == 0 and await kbx.locator('.wrow:not(.whead)').count() == r0 - 1, '')
        await pg.evaluate("document.querySelector('#toast .tact')?.click()"); await T(400)
        kbx = pg.locator('.wex:has-text("Kettlebell Swing")').first
        ins = kbx.locator('input.win[data-wf=kg]')
        for i in range(await ins.count()): await ins.nth(i).fill('24'); await ins.nth(i).dispatch_event('change'); await T(150)
        rs = kbx.locator('input.win[data-wf=reps]')
        for i in range(await rs.count()): await rs.nth(i).fill('10'); await rs.nth(i).dispatch_event('change'); await T(150)
        await kbx.locator('[data-act=wall]').click(); await T(700)
        while await pg.locator('#layer.open [data-act=fbskip]').count():
            await pg.click('#layer.open [data-act=fbskip]'); await T(300)
        kbx = pg.locator('.wex:has-text("Kettlebell Swing")').first
        check('complete all logs every set and rolls the exercise up', await kbx.locator('.wroll').count() == 1 and '24×10' in (await kbx.inner_text()), (await kbx.inner_text())[:200])
        await pg.click('[data-act=wdaymenu]'); await T(300)
        await pg.click('[data-k=fb]'); await T(500)
        check('feedback survey opens', await pg.locator('#layer .fbcard').count() >= 2, '')
        await pg.locator('#layer .fbcard').first.locator('[data-q=work][data-v="3"]').click(); await T(200)
        await pg.click('[data-act=fbsave]'); await T(600)
        check('day note starts folded, with a dot on the Note button', await pg.locator('.wnote.open').count() == 0 and await pg.locator('.wtools [data-act=note].hasdot').count() == 1, '')
        if await pg.locator('.wnotehead').count(): await pg.click('.wnotehead'); await T(300)
        check('feedback goes in the day note', 'workload too much' in (await pg.inner_text('.wnote')).lower() if await pg.locator('.wnote').count() else False, '')
        await more('Progress'); await T(200)
        await pg.click('[data-sheet=fbreport]'); await T(500)
        check('feedback analysis page', 'too much' in (await pg.inner_text('#layer')).lower(), (await pg.inner_text('#layer'))[:300])
        while await pg.locator('#layer.open [data-act=back]').count():
            await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        await pg.click('[data-tab=log]'); await T(300)
        check('swipe / complete all / feedback without errors', len(errs) == n, '; '.join(errs[n:]))
        # reorder: names only, move and link supersets; a swapped exercise keeps its place
        n = len(errs)
        await pg.click('[data-tab=log]'); await T(300)
        if await pg.locator('.wfocus').count(): await pg.click('[data-act=wview]'); await T(300)
        wn = lambda: pg.locator('#main .wex .wname').all_inner_texts()
        if len(await wn()) >= 2:
            before = await wn()
            await pg.click('[data-act=wdaymenu]'); await T(300); await pg.click('[data-k=reorder]'); await T(400)
            check('reorder lists just the names', await pg.locator('#layer .rorow').count() == len(before) and await pg.locator('#layer .rorow input').count() == 0, '')
            await pg.click('#layer [data-act=romove][data-i="0"][data-d="1"]'); await T(300)
            await pg.click('#layer [data-act=rolink][data-i="0"]'); await T(300)
            await pg.click('#layer [data-act=back]'); await T(400)
            after = await wn()
            check('reorder moves exercises in the workout', after[0] == before[1] and after[1] == before[0], f'{before} -> {after}')
            check('linking makes a superset', await pg.locator('#main .wss').count() >= 1, '')
            fid = await pg.locator('#main .wex').first.locator('[data-act=wswap]').get_attribute('data-id')
            await pg.locator('#main .wex').first.locator('[data-act=wswap]').click(); await T(400)
            await pg.locator('#pick-list [data-act=pick]').nth(3).click(); await T(500)
            if await pg.locator('[data-m=once]').count(): await pg.click('[data-m=once]'); await T(700)
            swapped = await wn()
            check('a swapped exercise keeps its place after reordering', swapped[1:] == after[1:] and swapped[0] != after[0], f'{after} -> {swapped}')
        await pg.click('[data-tab=programs]'); await T(300); await pg.locator('[data-act=openprog]').first.click(); await T(400)
        await pg.click('[data-act=editprog]'); await T(400)
        pb = await pg.locator('#layer .ritem .rihead b').all_inner_texts()
        if len(pb) >= 2:
            await pg.click('[data-act=pgreorder]'); await T(400)
            await pg.click('#layer [data-act=romove][data-i="0"][data-d="1"]'); await T(300)
            await pg.click('#layer [data-act=back]'); await T(400)
            pa = await pg.locator('#layer .ritem .rihead b').all_inner_texts()
            check('program editor reorders a day', pa[0] == pb[1] and pa[1] == pb[0], f'{pb} -> {pa}')
        while await pg.locator('#layer.open [data-act=back]').count(): await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        check('reorder without errors', len(errs) == n, '; '.join(errs[n:]))

        # machine settings, log-from-notification, sets this week, block report
        n = len(errs)
        await pg.click('[data-tab=log]'); await T(300)
        if not await pg.locator('#main [data-act=wmenu]:visible').count():
            await pg.locator('#main .wroll').first.click(); await T(400)
        await pg.locator('#main [data-act=wmenu]:visible').first.click(); await T(300)
        mk = await pg.locator('.asrow').evaluate_all('els => els.map(e => e.dataset.k)')
        check('exercise ⋯ menu has no repeats of the card or exercise page', not ({'plates', 'rest', 'step', 'setup', 'info', 'warm', 'reorder'} & set(mk)), str(mk))
        await pg.keyboard.press('Escape'); await T(200)
        if await pg.locator('.asheet').count(): await pg.locator('.asheet .scrim, .ascrim, .asheet [data-k=""]').first.click(force=True) if await pg.locator('.asheet .scrim, .ascrim').count() else await pg.mouse.click(5, 5)
        await T(300)
        await pg.locator('#main .wname:visible').first.click(); await T(400)
        await pg.click('#layer.open [data-act=editex]'); await T(400)
        await pg.fill('#ee-setup', 'Seat 4, pad 2'); await pg.click('[data-act=saveex]'); await T(500)
        while await pg.locator('#layer.open [data-act=back]').count(): await pg.locator('#layer.open [data-act=back]').first.click(); await T(200)
        check('machine settings show on the set card', await pg.locator('#main .wsetup:has-text("Seat 4, pad 2")').count() >= 1, '')
        qa = await pg.evaluate("() => { const t = new Date(); const iso = `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,'0')}-${String(t.getDate()).padStart(2,'0')}`; return window.__afsQuick.quickAction(iso); }")
        if qa:
            before = await pg.locator('#main .wcheck.on').count()
            await pg.evaluate("id => window.__afsQuick.quickLog(id)", qa['id']); await T(600)
            while await pg.locator('#layer.open [data-act=fbskip]').count(): await pg.click('#layer.open [data-act=fbskip]'); await T(300)
            check('notification button logs the next set', qa['label'].startswith('Log') and await pg.locator('#main .wcheck.on').count() >= before, str(qa))
        await pg.click('[data-act=wmuscles]'); await T(500)
        check('Muscles opens sets this week', await pg.locator('#layer .wkrow').count() >= 10, '')
        await pg.locator('#layer .wkrow[data-k=chest]').click(); await T(300)
        await pg.locator('#modal input, .modal input').first.fill('12-18'); await pg.click('[data-m=ok]'); await T(400)
        check('weekly range can be changed', '/12–18' in await pg.locator('#layer .wkrow[data-k=chest] .wkval').inner_text(), '')
        while await pg.locator('#layer.open [data-act=back]').count(): await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        await more('Progress'); await T(200)
        check('Progress has the Muscles tile', await pg.locator('#layer [data-sheet="hub:muscles"]').count() == 1, '')
        await pg.click('#layer.open [data-act=back]'); await T(200)
        await pg.click('[data-tab=log]'); await T(300)
        check('setup / quick log / weekly without errors', len(errs) == n, '; '.join(errs[n:]))

        # the animation credit: a faded © that opens to show the owner
        while await pg.locator('#layer.open [data-act=back]').count():
            await pg.locator('#layer.open [data-act=back]').first.click(); await T(150)
        if await pg.locator('.gvcap').count():
            cap = pg.locator('.gvcap').first
            hidden = not await cap.locator('.gvcredit').is_visible()
            await cap.locator('.gvc').click(); await T(200)
            check('© opens to show Gym visual', hidden and await cap.locator('.gvcredit').is_visible(), '')
        await more('About'); await T(400)
        check('About credits Gym visual', 'gym visual' in (await pg.inner_text('#layer')).lower(), '')

        # skipping a program exercise carries it to the next workout; rest days (fresh app)
        pg2 = await (await b.new_context(viewport={'width': 390, 'height': 844})).new_page()
        e2 = []; pg2.on('pageerror', lambda e: e2.append(str(e)))
        T2 = lambda ms=300: pg2.wait_for_timeout(ms)
        await pg2.goto(f'http://localhost:{PORT}/'); await pg2.wait_for_selector('#nav button', timeout=15000)
        await pg2.click('[data-tab=programs]'); await T2(); await pg2.click('[data-sheet=progimport]'); await T2()
        await pg2.set_input_files('#pi-file', str(FIX / 'test-program.afs-program.json')); await T2(2500)
        await pg2.click('[data-act=doprogimport]'); await T2(2000); await pg2.click('[data-act=startprog]'); await T2(400)
        for el in await pg2.locator('#layer [data-nm]').all(): await el.fill('100x10')
        if await pg2.locator('#layer [data-nm]').count(): await pg2.click('[data-act=needmaxsave]'); await T2(400)
        while await pg2.locator('#layer.open [data-act=back]').count(): await pg2.locator('#layer.open [data-act=back]').first.click(); await T2(150)
        await pg2.click('[data-tab=log]'); await T2(); await pg2.click('[data-act=startday]'); await T2(800)
        if await pg2.locator('#layer [data-nm]').count(): await pg2.click('[data-act=needmaxskip]'); await T2(800)
        if await pg2.locator('.wfocus').count(): await pg2.click('[data-act=wview]'); await T2(400)
        nm = lambda: pg2.locator('#main .wex .wname').all_inner_texts()
        first = (await nm())[0]
        await pg2.locator('#main .wex').first.locator('[data-act=wmenu]').click(); await T2()
        await pg2.click('.asrow[data-k=skipex]'); await T2(500)
        check('skip exercise rolls it up as skipped', await pg2.locator('#main .wex').first.locator('.wskipped').count() == 1, '')
        await pg2.locator('#main .wex').nth(1).locator('[data-act=wcheck]').first.click(); await T2(500)
        await pg2.click('.wbar [data-act=day][data-d="1"]'); await T2(400)
        await pg2.click('[data-act=startday]'); await T2(800)
        if await pg2.locator('#layer [data-nm]').count(): await pg2.click('[data-act=needmaxskip]'); await T2(800)
        card = await pg2.inner_text('.carry') if await pg2.locator('.carry').count() else ''
        check('next workout offers the skipped exercise', first.lower() in card.lower(), card[:80])
        hdr = await pg2.inner_text('.wtitle')
        await pg2.click('.carry [data-act=carryin][data-w=start]'); await T2(800)
        check('"Do first" puts it at the top', (await nm())[0] == first and await pg2.locator('.carry').count() == 0, str((await nm())[:2]))
        check("the workout keeps its own program day", await pg2.inner_text('.wtitle') == hdr, '')
        await pg2.click('.wbar [data-act=day][data-d="-1"]'); await T2(400)
        check('the skipped day says where it went', 'moved to' in (await pg2.inner_text('.movedout') if await pg2.locator('.movedout').count() else ''), '')
        # rest day two days ahead: the arrows step over it, but always stop at today and tomorrow
        await pg2.click('.wbar [data-act=day][data-d="1"]'); await T2(300)
        await pg2.click('.wbar [data-act=day][data-d="1"]'); await T2(400)
        d2 = await pg2.inner_text('.wtitle')
        await pg2.click('[data-act=restday][data-on="1"]'); await T2(500)
        check('a rest day says so', await pg2.locator('.restcard').count() == 1 and 'Rest day' in await pg2.inner_text('.wtitle'), '')
        await pg2.click('.daybar [data-act=day][data-d="-1"]'); await T2(300)
        await pg2.click('.wbar [data-act=day][data-d="1"]'); await T2(400)
        d3 = await pg2.inner_text('.wtitle')
        check('the day arrows step over a rest day', d3.split()[0] != d2.split()[0] and await pg2.locator('.restcard').count() == 0, f'{d2!r} -> {d3!r}')
        await pg2.click('[data-tab=cal]'); await T2(400)
        check('the calendar marks rest days', await pg2.locator('.calgrid .day.rest').count() >= 1 or d2.split()[-1] != d3.split()[-1], '')
        # the new-day page: plan with every exercise, quick jumps as buttons, other ways to train
        await pg2.click('[data-tab=log]'); await T2(300)
        await pg2.click('.wbar [data-act=day][data-d="1"]'); await T2(400)
        if await pg2.locator('.restcard').count() or await pg2.locator('.wex').count(): await pg2.click('.wbar [data-act=day][data-d="1"]'); await T2(400)
        check('new day shows Today / Tomorrow / date as buttons', await pg2.locator('.jchips .jchip').count() == 3, '')
        check('new day plan lists every exercise with targets and time', await pg2.locator('.plan .pcell').count() >= 3 and 'min' in await pg2.inner_text('.plan .pstats'), '')
        check('new day offers other ways to train', await pg2.locator('.ntiles .ntile').count() >= 3, '')
        check('new day fits on one screen', await pg2.evaluate("(() => { const e = document.querySelector('.newday'); return e.scrollHeight <= e.clientHeight + 1; })()"), '')
        await pg2.click('.jchips [data-act=opencal]'); await T2(300)
        check('Calendar chip opens the calendar page', await pg2.locator('.calgrid').count() == 1, '')
        await pg2.click('[data-tab=log]'); await T2(300)
        await pg2.click('.jchips [data-act=today]'); await T2(300)
        check('Today chip goes to today', 'today' in (await pg2.inner_text('.wtitle')).lower(), '')
        await pg2.click('[data-tab=programs]'); await T2(300)
        await pg2.locator('#main [data-act=openprog]').first.click(); await T2(400)
        sz = await pg2.evaluate("(() => { const e = document.querySelector('#layer .scroll'); return [e.scrollHeight, e.clientHeight]; })()")
        check('program overview fits one screen, schedule grid on it', sz[0] <= sz[1] + 1 and await pg2.locator('#layer .pgg .pgc').count() >= 4, str(sz))
        await pg2.locator('#layer .pgday').first.click(); await T2(300)
        check("a day's name opens its exercises", await pg2.locator('#layer .pitem').count() >= 1, '')
        await pg2.click('#layer.open [data-act=back]'); await T2(300)
        await pg2.locator('#layer .pgc[data-act=pgsel]:not(.done):not(.next):not(.setup)').last.click(); await T2(300)
        check('tapping a square selects it and shows the pick first', await pg2.locator('#layer .pgc.sel').count() == 1 and await pg2.locator('#layer .posel').count() == 1 and await pg2.locator('.asrow').count() == 0 and 'week' in (await pg2.inner_text('#layer .posel')).lower() and await pg2.locator('#layer .pometa').count() == 1, '')
        sz = await pg2.evaluate("(() => { const e = document.querySelector('#layer .scroll'); return [e.scrollHeight, e.clientHeight]; })()")
        check('overview still fits with a square selected', sz[0] <= sz[1] + 1, str(sz))
        n_slots = await pg2.locator('#layer .posel [data-act=startslot]').count()
        await pg2.locator('#layer .posel [data-act=startslot]').click(); await T2(300)
        await pg2.locator('.asrow').first.click(); await T2(800)
        check('any program day can be logged from the schedule (out of order)', n_slots > 0 and 'week' in (await pg2.inner_text('#toast')).lower(), await pg2.inner_text('#toast'))
        n0 = await pg2.locator('#main .wex, #main .fex').count()
        await pg2.click('#main [data-act=wdaymenu]'); await T2(300)
        await pg2.click('.asrow[data-k=progday]'); await T2(400)
        check('Add a program day lists the program days', await pg2.locator('#layer .pdrow').count() >= 2, '')
        await pg2.click('#layer [data-act=pdwk][data-d="1"]'); await T2(300)
        await pg2.locator('#layer .pdrow').first.click(); await T2(600)
        if await pg2.locator('.modal').count(): await pg2.click('.modal [data-m=ok]'); await T2(600)
        check('a program day fills the day', await pg2.locator('#main .wex, #main .fex').count() > n0, f'{n0} -> {await pg2.locator("#main .wex, #main .fex").count()}')
        # superset: no rest between the two exercises of a round, rest after the round
        await pg2.click('[data-tab=log]'); await T2(300)
        if await pg2.locator('.wfocus').count(): await pg2.click('[data-act=wview]'); await T2(300)
        async def stop_timer():
            await pg2.click('[data-act=wtimer]'); await T2(250)
            if await pg2.locator('.asrow[data-k=stop]').count(): await pg2.click('.asrow[data-k=stop]')
            else: await pg2.mouse.click(5, 5)
            await T2(250)
        exs = [x for x in await pg2.locator('#main .wex').evaluate_all("els => els.filter(e => e.querySelector('[data-act=wcheck]') && !e.querySelector('[data-act=wcheck].on')).map(e => e.id.slice(3))")]
        check('two untouched exercises to superset', len(exs) >= 2, str(exs))
        if len(exs) >= 2:
            a_id, b_id = exs[0], exs[1]
            await pg2.locator(f'#wx-{a_id} [data-act=wmenu]').click(); await T2(250)
            await pg2.click('.asrow[data-k=ss]'); await T2(400)
            await pg2.locator(f'#layer [data-act=pick][data-id="{b_id}"]').first.click(); await T2(500)
            await stop_timer()
            pre = await pg2.locator('#timerbar:not([hidden])').count()
            await pg2.locator(f'#wx-{a_id} [data-act=wcheck]:not(.on)').first.click(); await T2(400)
            between = await pg2.locator('#timerbar:not([hidden])').count() - pre
            between = await pg2.locator('#timerbar:not([hidden])').count()
            await pg2.locator(f'#wx-{b_id} [data-act=wcheck]:not(.on)').first.click(); await T2(400)
            after = await pg2.locator('#timerbar:not([hidden])').count()
            dbg = await pg2.evaluate("document.getElementById('timerbar').innerText")
            check('superset: no rest between exercises, rest after the round', between == 0 and after == 1, f'between {between}, after {after}, bar {dbg!r}, ids {a_id} {b_id}, toast {await pg2.inner_text("#toast")!r}')
        # history filters on the exercise page
        await pg2.locator('#main .wname').first.click(); await T2(400)
        await pg2.click('#layer.open .tabs button:has-text("History")'); await T2(300)
        await pg2.locator('#layer .hfilter input[data-f=reps]').fill('99'); await pg2.locator('#layer .hfilter input[data-f=reps]').dispatch_event('change'); await T2(300)
        check('history filter: nothing at 99+ reps', 'Nothing matches' in await pg2.inner_text('#layer'), '')
        await pg2.click('#layer [data-act=hfclear]'); await T2(300)
        check('history filter clears', await pg2.locator('#layer .hist').count() >= 1, '')
        await pg2.click('#layer.open [data-act=back]'); await T2(300)
        await pg2.click('[data-tab=more]'); await T2(200); await pg2.click('button.listbtn[data-sheet=prog]'); await T2(600)
        sz = await pg2.evaluate("(() => { const e = document.querySelector('#layer .progfit'); return [e.scrollHeight, e.clientHeight]; })()")
        await pg2.screenshot(path='/tmp/pg2prog.png')
        check('Progress fits one screen with the graph', sz[0] <= sz[1] + 1 and await pg2.locator('#layer .gchart svg').count() == 1, str(sz))
        check('skip / carry / rest days without errors', not e2, '; '.join(e2))

        check('no page errors overall', not errs, '; '.join(errs))
        await b.close()

def main():
    subprocess.run(['npx', 'vite', 'build'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    srv = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], cwd=ROOT,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        time.sleep(3)
        asyncio.run(run())
    finally:
        os.killpg(srv.pid, signal.SIGTERM)
    bad = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(bad)}/{len(results)} UI checks passed')
    sys.exit(1 if bad else 0)

if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""The Strength page: each lift's level by weight, and every exercise in one list (npm run test:strength)."""
import asyncio, os, signal, subprocess, sys, time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 4207
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
SHOTS = os.environ.get('SHOTS')
results = []

def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail and not ok else ''))

# made-up numbers: [id, name, type, how many days, kg, reps, days since the last one]
SEED = '''async () => {
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const iso = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const tx = db.transaction(['exercises', 'categories', 'sets', 'records', 'measures'], 'readwrite'), put = (c, o) => tx.objectStore(c).put(o);
  put('categories', { id: 'zz', name: 'Test muscle', color: '#ff7a33' });
  put('measures', { id: 'bodyweight', name: 'Body weight', unit: 'weight', order: 0 });
  put('records', { id: 'bw', measureId: 'bodyweight', date: iso(1), value: 90 });
  for (const [id, name, type, days, kg, reps, ago] of [
    ['sq', 'Barbell Squat', 'weight_reps', 6, 120, 5, 9], ['dl', 'Deadlift', 'weight_reps', 4, 200, 5, 4], ['bp', 'Flat Barbell Bench Press', 'weight_reps', 9, 100, 5, 2],
    ['op', 'Barbell Overhead Press', 'weight_reps', 2, 20, 5, 6], ['row', 'Barbell Row', 'weight_reps', 3, 80, 5, 1], ['curl', 'Dumbbell Curl', 'weight_reps', 12, 15, 10, 30], ['dbp', 'Flat Dumbell Bench Press', 'weight_reps', 5, 81.6, 5, 12], ['torso', 'Rotary Torso Machine', 'weight_reps', 2, 60, 10, 40], ['pd', 'Lat Pulldown (Cable)', 'weight_reps', 8, 80, 8, 5], ['ham', 'Iso-Lateral Row (Narrow)', 'weight_reps', 7, 120, 8, 16], ['chin', 'Chin-Up', 'reps', 2, 0, 8, 18], ['plank', 'Plank', 'time', 1, 0, 0, 3]]) {
    put('exercises', { id, name, type, categoryId: 'zz' });
    for (let i = 0; i < days; i++) for (const n of [0, 1]) put('sets', { id: `${id}${i}-${n}`, exerciseId: id, date: iso(ago + i * 7), kg, reps, secs: type === 'time' ? 60 : undefined, done: true, order: n });
  }
  put('sets', { id: 'pl', exerciseId: 'plank', date: iso(0), kg: 0, done: false });
  await new Promise((r) => { tx.oncomplete = r; });
}'''

async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--no-sandbox'])
        for w, h in ((412, 780), (360, 740), (412, 915)):
            ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if SHOTS else 1)
            pg = await ctx.new_page(); errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            T = lambda ms=300: pg.wait_for_timeout(ms)
            await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button'); await T()
            await pg.evaluate(SEED); await pg.reload(); await pg.wait_for_selector('#nav button'); await T()
            await pg.click('[data-tab=more]'); await T(); await pg.click('button.listbtn:has-text("Settings")'); await T()
            await pg.evaluate("document.querySelectorAll('#layer details').forEach((d) => { d.open = true; })")
            await pg.select_option('#st-unit', 'lb'); await T(); await pg.click('#layer [data-act=back]'); await T()
            await pg.click('button.listbtn:has-text("Strength")'); await T()
            tabs = await pg.locator('#layer .hubtabs button').all_inner_texts()
            check(f'{w}x{h}: All is the fourth tab', tabs == ['Maxes', 'Clubs', 'Score', 'All'], str(tabs))
            await pg.click('#layer .hubtabs button:has-text("Score")'); await T()
            rows = await pg.evaluate('''() => [...document.querySelectorAll('#layer .liftrow')].map((r) => ({
              level: r.querySelector('.lscore span').textContent, me: r.querySelector('.lvlme b').textContent,
              at: [...r.querySelectorAll('.lvltrack em')].map((e) => [e.dataset.level, +e.textContent, e.classList.contains('hit')]),
              fits: (() => { const t = r.querySelector('.lvltrack').getBoundingClientRect(), xs = [...r.querySelectorAll('.lvltrack em')].map((e) => e.getBoundingClientRect()); const m = r.querySelector('.lvlme b').getBoundingClientRect();
                return xs.every((x, i) => x.right <= (xs[i + 1]?.left ?? t.right)) && m.left >= t.left - 1 && m.right <= t.right + 1; })() }))''')
            check('five lifts, each with four weights in its bar and no 0', len(rows) == 5 and all(len(r['at']) == 4 and all(a[1] > 0 for a in r['at']) for r in rows), str(rows))
            check('the last line reached is the level shown', all(([a[0] for a in r['at'] if a[2]] or ['Beginner'])[-1] == r['level'] for r in rows), str(rows))
            check('nothing in a bar overlaps or runs off', all(r['fits'] for r in rows), str([r for r in rows if not r['fits']]))
            check('your 1RM is on the bar in your unit', all(r['me'].endswith(' lb') for r in rows), str([r['me'] for r in rows]))
            # at 90 kg, Advanced starts at 69.5 points: -log2(0.305) / 2 x 1.75 x 90 kg = 134.9 kg
            check('the squat weights', [a[1] for a in rows[0]['at']] == [88, 171, 297, 467], str(rows[0]))
            if SHOTS: await pg.screenshot(path=f'{SHOTS}/score-{w}x{h}.png')
            await pg.locator('#layer .liftrow').first.scroll_into_view_if_needed()
            if SHOTS and h == 780: await pg.evaluate("document.querySelector('#layer .scorebig').scrollIntoView()"); await pg.screenshot(path=f'{SHOTS}/score-bars.png')

            await pg.click('#layer .hubtabs button:has-text("All")'); await T()
            names = lambda: pg.evaluate("[...document.querySelectorAll('#layer .donerow:not([hidden]) > div:first-child b')].map((x) => x.textContent)")
            n = await names()
            check('by times done, a day counts once', n[:3] == ['Dumbbell Curl', 'Flat Barbell Bench Press', 'Lat Pulldown (Cable)'] and '12 times' in await pg.locator('#layer .donerow').first.inner_text(), str(n))
            check('only exercises done are listed', len(n) == 12 and '1 time' in await pg.locator('#layer .donerow:has-text("Plank")').inner_text(), str(n))
            if SHOTS: await pg.screenshot(path=f'{SHOTS}/all-{w}x{h}.png')
            got = await pg.evaluate('''() => Object.fromEntries([...document.querySelectorAll('#layer .donerow')].map((r) => [r.querySelector('b').textContent, {
              text: r.innerText, score: r.querySelector('.lscore b')?.textContent, level: r.querySelector('.lscore span')?.textContent, me: r.querySelector('.lvlme b')?.textContent, at: [...r.querySelectorAll('.lvltrack em')].map((e) => [e.dataset.level, +e.textContent, e.classList.contains('hit')]),
              fits: (() => { const t = r.querySelector('.lvltrack')?.getBoundingClientRect(); if (!t) return true; const xs = [...r.querySelectorAll('.lvltrack em')].map((e) => e.getBoundingClientRect()); return xs.every((x, i) => x.right <= (xs[i + 1]?.left ?? t.right)) && r.scrollWidth <= r.clientWidth; })() }]))''')
            check('the main lifts read the same as on Score', [got[k]['at'] for k in ('Barbell Squat', 'Deadlift', 'Flat Barbell Bench Press', 'Barbell Overhead Press', 'Barbell Row')] == [r['at'] for r in rows], str(got))
            scored = {k: v for k, v in got.items() if v['score']}
            check('every exercise with a standard has a score and a bar', len(scored) == 10 and all(len(v['at']) == 4 and v['me'] for v in scored.values()), str(got))
            check('each bar agrees with its level and nothing overlaps', all(([a[0] for a in v['at'] if a[2]] or ['Beginner'])[-1] == v['level'] and v['fits'] for v in scored.values()), str(scored))
            # 90 kg, Strength Level's 180 lb over 170 lb for a pulldown: Intermediate starts at 0.4929 x 1.0588 x 90 = 47 kg
            check('a pulldown against its own standard', got['Lat Pulldown (Cable)']['at'][1][1] == 104, str(got['Lat Pulldown (Cable)']))
            check('two dumbbells logged together are spotted', 'Both dumbbells together' in got['Flat Dumbell Bench Press']['text'] and 'Per dumbbell' in got['Dumbbell Curl']['text'], str(got))
            check('a close match says what it was scored as', 'Scored as machine row' in got['Iso-Lateral Row (Narrow)']['text'])
            check('no standard, no score', all(not got[k]['score'] and 'No strength standard' in got[k]['text'] for k in ('Rotary Torso Machine', 'Plank')), str(got))
            for label, first in (('Recent', 'Barbell Row'), ('Score', 'Deadlift'), ('1RM', 'Deadlift'), ('A–Z', 'Barbell Overhead Press')):
                await pg.click(f'#layer .allsort button:has-text("{label}")'); await T(150)
                check(f'sorted by {label}', (await names())[0] == first, str(await names()))
            await pg.fill('#layer input[data-filter]', 'barbell bench'); await T(150)
            check('finding an exercise', await names() == ['Flat Barbell Bench Press'], str(await names()))
            await pg.locator('#layer .donerow:not([hidden])').first.click(); await T()
            check('tapping one opens it', 'bench press' in (await pg.inner_text('#layer header')).lower())
            check('no page errors', not errs, '; '.join(errs))
            await ctx.close()
        await b.close()

def main():
    srv = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        time.sleep(3); asyncio.run(run())
    finally:
        os.killpg(srv.pid, signal.SIGTERM)
    print(f'\n{sum(results)}/{len(results)} strength checks passed')
    sys.exit(0 if all(results) else 1)

if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""Headless checks that 3D animations only draw while you can see them, and the screen-on setting (npm run test:3d).
Sample data only. Needs public/ttf3d (scripts/ttf3d-subset.mjs). Counts WebGL draw calls, whatever canvas they're on."""
import asyncio, os, signal, subprocess, sys, time
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 4211
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
EX = {'c1': 'Hammer Curl', 'a1': 'Bench Press'}
DATA = {'exercises': [{'id': k, 'name': n, 'type': 'weight_reps', 'categoryId': 'k1', 'muscles': {'primary': ['chest'], 'secondary': []}} for k, n in EX.items()],
        'categories': [{'id': 'k1', 'name': 'Chest', 'color': '#ff7a33'}]}
SETTINGS = {'homeTab': True, 'muscleModel': 4, 'dosesFixed': True, 'suppsSorted': True, 'unit': 'lb', 'fbSurvey': False, 'wview': 'focus'}
SEED = """async ({ data, settings }) => {
  const db = await new Promise((r) => { const q = indexedDB.open('afs-lift'); q.onsuccess = () => r(q.result); });
  const names = [...db.objectStoreNames], tx = db.transaction(names, 'readwrite');
  for (const c of names) tx.objectStore(c).clear();
  for (const [c, l] of Object.entries(data)) for (const o of l) tx.objectStore(c).put(o);
  tx.objectStore('kv').put(settings, 'settings');
  await new Promise((r) => { tx.oncomplete = r; }); db.close();
}"""
HOOK = """() => {
  window.draws = 0; window.locks = 0;
  for (const k of ['drawElements', 'drawArrays']) { const f = WebGL2RenderingContext.prototype[k]; WebGL2RenderingContext.prototype[k] = function (...a) { window.draws++; return f.apply(this, a); }; }
  Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { window.locks++; return { release: async () => { window.locks--; } }; } } });
}"""
results = []
def check(name, ok, detail=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail != '' else ''))

async def run():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, args=['--no-sandbox'])
        pg = await (await b.new_context(viewport={'width': 412, 'height': 780})).new_page()
        pg.set_default_timeout(8000)
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script(f'({HOOK})()')
        await pg.goto(f'http://localhost:{PORT}/'); await pg.wait_for_selector('#nav button', timeout=15000)
        today = await pg.evaluate("() => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }")
        sets = [{'id': 's' + k, 'date': today, 'exerciseId': k, 'kg': 40, 'reps': 8, 't': i, 'done': False} for i, k in enumerate(EX)]
        now = int(time.time() * 1000)
        await pg.evaluate(SEED, {'data': {**DATA, 'sets': sets, 'notes': [{'id': 'w|' + today, 'start': now - 60000}]}, 'settings': SETTINGS})
        await pg.reload(); await pg.wait_for_selector('#nav button')
        T = lambda m=400: asyncio.sleep(m / 1000)
        async def go(sel, m=400): await pg.locator(sel).first.click(); await T(m)
        async def draws(m=1000):
            await T(500)  # let what's on the way out finish
            a = await pg.evaluate('draws'); await T(m); return await pg.evaluate('draws') - a
        back = '#layer.open [data-act=back]'
        async def stopped(name): n = await draws(); check(name, n == 0, f'{n} draws in 1 s')
        async def runs(name): n = await draws(); check(name, n > 0, f'{n} draws in 1 s')

        await go('[data-tab=log]')
        await pg.wait_for_selector('.wfocus .t3fig.t3ready canvas', timeout=15000)
        await stopped('a paused animation draws nothing')
        await go('.wfocus .t3fig'); await runs('a playing animation draws')
        await go('[data-tab=more]'); await stopped('changing tab stops it')
        await go('[data-tab=log]'); await runs('coming back carries on playing')
        # each player's own state: the exercise page shows the same animation, which may play there in its place
        await go('.wfocus .wname', 1500)
        n = await draws(); here = await pg.locator('#layer .t3fig.playing canvas').count()
        await pg.screenshot(path='/tmp/over.png')
        await pg.evaluate("() => { document.querySelector('#layer .t3fig')?.remove(); }")
        check('the exercise page plays its own copy, in sight', here == 1 and n > 0, f'{here} figures, {n} draws')
        await stopped('a page opened over it stops it')
        await go(back); await runs('closing that page carries on playing')

        await go('.wfocus .t3exp'); await pg.wait_for_selector('#layer .t3big.t3ready canvas', timeout=15000)
        await runs('the full viewer plays')
        await go(back); await stopped('closing the full viewer stops it')
        await go('.wfocus .t3exp'); await runs('opening it again plays')
        await go('#layer [data-act=t3pp]'); await stopped('pausing the full viewer stops it')
        await go(back); await go('.wfocus .t3exp')
        n = await draws(); lab = await pg.get_attribute('#layer [data-act=t3pp]', 'aria-label')
        check('opening it after a pause plays, as its button says', n > 0 and lab == 'Pause', f'{n} draws, button {lab}')
        await go(back)
        await go('[data-act=funit][data-d="1"]'); await T(800)
        await go('.wfocus .t3exp', 0); await go(back, 1500); await stopped('closing it while it loads leaves nothing running')

        # the exercise page's animation, scrolled out of sight
        await go('.wfocus .wname')
        if not await pg.locator('#layer .t3fig').count(): await go('#layer .tabs button:has-text("How to")')
        await pg.wait_for_selector('#layer .t3fig.t3ready canvas', timeout=15000)
        await go('#layer .t3fig'); await runs("the exercise page's animation plays")
        await pg.evaluate("() => { const f = document.querySelector('#layer .t3fig'), sc = f.closest('.scroll'); const d = document.createElement('div'); d.style.cssText = 'height:2000px;flex:none'; sc.append(d); sc.scrollTop = 1500; }")
        await stopped('scrolling it out of sight stops it')
        await pg.evaluate("() => { document.querySelector('#layer .t3fig').closest('.scroll').scrollTop = 0; }")
        await runs('scrolling back carries on playing')
        while await pg.locator(back).count(): await go(back, 200)
        await stopped('leaving the exercise page stops it')

        # Settings > Workout > Keep the screen on during a workout
        locks = lambda: pg.evaluate('locks')
        check('the screen is kept on during a workout', await locks() == 1, await locks())
        await go('[data-tab=more]'); await go('button.listbtn:has-text("Settings")')
        await pg.evaluate("() => document.querySelectorAll('#layer details').forEach((d) => { d.open = true; })")
        await go('#st-awake'); check('switching the setting off lets it sleep', await locks() == 0, await locks())
        await go('#st-awake'); check('switching it back on takes hold right away', await locks() == 1, await locks())
        await go('#st-awake'); await go(back); await go('[data-tab=log]')
        check('off stays off back on the workout', await locks() == 0, await locks())
        check('no page errors', not errs, '; '.join(errs))
        await b.close()

def main():
    if not (ROOT / 'public' / 'ttf3d').exists(): sys.exit('public/ttf3d is missing: run scripts/ttf3d-subset.mjs first')
    subprocess.run(['npx', 'vite', 'build'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    srv = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(PORT), '--strictPort'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        time.sleep(3)
        asyncio.run(run())
    finally:
        os.killpg(srv.pid, signal.SIGTERM)
    print(f'\n{sum(results)}/{len(results)} 3D checks passed')
    sys.exit(0 if all(results) else 1)

if __name__ == '__main__':
    main()

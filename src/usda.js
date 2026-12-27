// AFS Lift: the USDA's current basic foods, kept on this phone. The app ships with an older table that
// always works. With your own (free) key it also downloads the two sets the USDA still updates, Foundation
// Foods and the dishes in its food survey, and checks for newer ones once a month.
import * as S from './store.js';
import { baseId, fromAbridged, getJson, setExtra } from './fooddb.js';

const KV = 'usda', PAGE = 200, MAX_PAGES = 60, DAYS = 30;
const SETS = ['Foundation', 'Survey (FNDDS)'];
export const state = { busy: false, done: 0, err: '' };
let kept, job = null; // { at, foods } from the last complete download; null = none

export async function load() {
  if (kept === undefined) { kept = (await S.kvGet(KV)) || null; setExtra(kept?.foods); }
  return kept;
}
export const info = () => (kept ? { at: kept.at, count: kept.foods.length } : null);

// Everything is fetched before anything is replaced, so a dropped connection leaves the last copy as it was.
async function fetchAll(key, tick) {
  const out = [];
  for (const set of SETS) {
    let got = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const j = await getJson(`https://api.nal.usda.gov/fdc/v1/foods/list?api_key=${encodeURIComponent(key)}&dataType=${encodeURIComponent(set)}&pageSize=${PAGE}&pageNumber=${page}`);
      if (!Array.isArray(j)) throw new Error('The USDA sent something unexpected');
      for (const x of j) { const f = fromAbridged(x); if (f) { out.push(f); got++; } }
      tick?.(out.length);
      if (j.length < PAGE) break;
    }
    if (!got) throw new Error('The USDA sent an empty list');
  }
  return out;
}
export function refresh(onTick) {
  const key = S.settings.usdaKey;
  if (!key) return Promise.resolve(null);
  return (job ||= (async () => {
    Object.assign(state, { busy: true, done: 0, err: '' });
    try {
      const old = new Map(((await load())?.foods || []).map((f) => [baseId(f), f]));
      const foods = await fetchAll(key, (n) => { state.done = n; onTick?.(); });
      // measures already looked up stay with their food
      for (const f of foods) { const o = old.get(baseId(f)); if (o?.m) { f.sv = o.sv; f.m = 1; } }
      kept = { at: Date.now(), foods };
      await S.kvPut(KV, kept);
      setExtra(foods);
      return kept;
    } catch (e) { state.err = e.message || String(e); throw e; } finally { state.busy = false; job = null; onTick?.(); }
  })());
}
// Quietly, when you open the search: first time with a key, then monthly. A failure waits an hour before another try.
let tried = 0;
export async function freshen(onTick) {
  await load();
  if (!S.settings.usdaKey || navigator.onLine === false || Date.now() - tried < 36e5 || (kept && Date.now() - kept.at < DAYS * 864e5)) return;
  tried = Date.now();
  await refresh(onTick).catch(() => {});
}
// remember a food's measures once they've been looked up
export async function keepMeasures(food) {
  const f = kept?.foods.find((x) => x.ref === food.ref);
  if (!f) return;
  f.sv = food.sv; f.m = 1;
  await S.kvPut(KV, kept);
}

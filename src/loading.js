// How an exercise is loaded, and the weights you can actually load — no UI here, so programs can use it too.
// Each exercise keeps its own loading: what kind of equipment, its empty weight, and the plates, stack or
// dumbbells it uses. Logged weight is what you write down; the calculator turns it into what to load.
import * as S from './store.js';
import * as C from './calc.js';

// the exercise's own unit (kettlebells are kg even when you lift in lb)
export const unitOf = (e) => (e?.unit === 'kg' || e?.unit === 'lb' ? e.unit : e && /kettle ?bell|\bkb\b/i.test(e.name || '') ? 'kg' : S.settings.unit || 'lb');

// ---- how an exercise is loaded, and the set editor (Plates tab + Reps tab)
// Each exercise keeps its own loading: what kind of equipment, its empty weight, and the plates, stack or
// dumbbells it uses. Logged weight is what you write down; the calculator turns it into what to load.
export const KINDS = [
  ['barbell', 'Barbell', 'Bar + plates both sides'],
  ['plates', 'Plate-loaded', 'Machine or sled with plates'],
  ['onesided', 'One side', 'Landmine, T-bar'],
  ['stack', 'Pin stack', 'One stack, one handle'],
  ['stack2p', 'Stack, 2 handles', 'One stack, two pulleys'],
  ['stack1', 'Stack, one arm', 'The pin is double what your arm lifts'],
  ['stack2', 'Two stacks', 'A stack and pulley each side'],
  ['db1', 'One weight, one arm', 'Single-arm dumbbell'],
  ['db1two', 'One weight, two hands', 'Goblet, kettlebell'],
  ['db2', 'Two weights', 'A dumbbell in each hand'],
  ['bwplus', 'Bodyweight + weight', 'Belt or vest; log the added weight'],
  ['none', 'Bodyweight / other', 'No calculator'],
];
export const PLATE_KINDS = new Set(['barbell', 'plates', 'onesided']);
export const STACK_KINDS = new Set(['stack', 'stack2p', 'stack1', 'stack2']);
export const DB_KINDS = new Set(['db1', 'db1two', 'db2']);
export function kindFor(e) {
  const n = e?.name || '';
  if (/landmine|t-?bar row|meadows/i.test(n)) return 'onesided';
  if (/dumbbell|\bdb\b/i.test(n)) return /single.?arm|one.?arm|concentration|kickback|\bsa\b/i.test(n) ? 'db1' : /goblet|pullover/i.test(n) ? 'db1two' : 'db2';
  if (/kettlebell|\bkb\b/i.test(n)) return /single.?arm|one.?arm/i.test(n) ? 'db1' : 'db1two';
  if (/crossover|cable fly|dual cable/i.test(n)) return 'stack2';
  if (/cable|pulldown|pushdown|face pull|pulley|lat pull|seated row machine/i.test(n)) return 'stack';
  if (/hack|leg press|sled|plate.?loaded|pendulum|belt squat|lever|smith/i.test(n)) return 'plates';
  if (/machine|pec deck|selectori[sz]ed|leg extension|leg curl|abductor|adductor/i.test(n)) return 'stack';
  if (/weighted (dip|pull.?up|chin.?up|push.?up)|(dip|pull.?up|chin.?up).*(belt|vest)/i.test(n)) return 'bwplus';
  if (/push.?up|pull.?up|chin.?up|dip|plank|crunch(?!.*cable)|sit.?up|bodyweight/i.test(n)) return 'none';
  return 'barbell';
}
export function defaultLoading(e) {
  const kind = kindFor(e);
  return { kind, base: kind === 'barbell' ? S.settings.bar || 20 : 0, sides: kind === 'onesided' ? 1 : 2, ratio: 1, limits: {}, log: 'each', rack: /kettle ?bell|\bkb\b/i.test(e?.name || '') ? 'kb' : 'db' };
}
export function loadingFor(exId) {
  const e = exId && S.get('exercises', exId);
  const saved = e ? e.loading : S.settings.loading;
  const lo = { ...defaultLoading(e), ...(saved || {}), limits: { ...((saved || {}).limits || {}) } };
  if (!saved?.kind && saved?.sides === 1 && PLATE_KINDS.has(lo.kind)) lo.kind = 'onesided'; // older saves
  return lo;
}

// Plates you have for an exercise: a count of each size (default 4, i.e. 2 a side) and sizes turned off.
// Older saves kept a per-side limit instead; those read as count = limit × sides, and 0 = off.
// 100s and 35s are only on some equipment, so they start off until you turn them on for an exercise (lo.on), or
// had set how many there are. A count of 4 says nothing: changing any size used to save every size's count.
export const RARE = { lb: [100, 35] };
export function plateInv(lo, u) {
  const plates = S.settings.plates[u] || [];
  const cnt = (lo.counts || {})[u] || {}, off = new Set(((lo.off || {})[u] || []).map(Number)), old = (lo.limits || {})[u] || {};
  const on = new Set(((lo.on || {})[u] || []).map(Number)), rare = RARE[u] || [];
  return plates.map((p) => {
    const L = old[p] ?? old[String(p)];
    const count = cnt[p] ?? cnt[String(p)] ?? (L > 0 ? L * (lo.sides || 2) : 4);
    return { p, count, off: off.has(p) || L === 0 || (rare.includes(p) && !on.has(p) && !(L > 0) && count === 4) };
  });
}
export function invLimits(lo, u) {
  const out = {};
  for (const x of plateInv(lo, u)) out[x.p] = x.off ? 0 : Math.floor(x.count / (lo.sides || 2));
  return out;
}
// What you log for each pound on the pin. Two stacks logged added up: 2. One arm on a stack made for two, where the
// pulley halves it (a pec deck): a half, or 1 when you log the pin.
export const stackMul = (lo) => (lo.kind === 'stack2' && lo.log === 'total' ? 2 : lo.kind === 'stack1' && lo.log !== 'total' ? 0.5 : 1);
// pin stack (per exercise) and dumbbells (the gym's), in the display unit
export const stackOf = (lo, u) => { const d = u === 'kg' ? { step: 5, min: 5, max: 140 } : { step: 10, min: 10, max: 300 }; const x = (lo.stack || {})[u] || {}; return { ...d, ...x }; };

// Racks of fixed weights, as the lightest plus ranges: "2.5 to 25 by 2.5, then to 150 by 5".
// Dumbbells are kept per unit; kettlebells are always kg. Older saves had a single min/step/max.
const RACKS = {
  db: { lb: { min: 2.5, tiers: [{ step: 2.5, to: 25 }, { step: 5, to: 150 }] }, kg: { min: 1, tiers: [{ step: 1, to: 10 }, { step: 2, to: 60 }] } },
  kb: { kg: { min: 4, tiers: [{ step: 2, to: 28 }, { step: 4, to: 48 }] } },
};
export function rackSpec(rack, u) {
  const ru = rack === 'kb' ? 'kg' : u;
  const saved = rack === 'kb' ? S.settings.kbs : (S.settings.dbs || {})[ru];
  const sp = saved?.tiers ? saved : saved?.step ? { min: saved.min, tiers: [{ step: saved.step, to: saved.max }] } : RACKS[rack][ru] || RACKS.db.lb;
  return { ru, min: sp.min, tiers: sp.tiers.map((t) => ({ ...t })) };
}
// every weight on the rack, in the exercise's unit
export function rackList(rack, u) {
  const sp = rackSpec(rack, u);
  const out = [];
  let last = null;
  for (const t of sp.tiers) {
    if (!(t.step > 0)) continue;
    let w = last == null ? sp.min : last + t.step; // a new range carries on from the last weight by its own step
    for (let i = 0; i < 400 && w <= t.to + 1e-9; i++) { last = Math.round(w * 1000) / 1000; out.push(last); w = last + t.step; }
  }
  return out.map((v) => (sp.ru === u ? v : C.num(C.toUnit(C.fromUnit(v, sp.ru), u), 2)));
}
export const rackOf = (lo) => lo.rack || 'db';
export function onList(t, list) {
  if (!list.length) return { v: C.num(t, 2), ok: true, lo: t, hi: t };
  let lo = list[0], hi = list[list.length - 1];
  for (const w of list) { if (w <= t + 1e-6) lo = w; if (w >= t - 1e-6) { hi = w; break; } }
  const v = Math.abs(t - lo) <= Math.abs(hi - t) ? lo : hi;
  return { v: C.num(v, 2), ok: Math.abs(v - t) < 1e-6, lo: C.num(lo, 2), hi: C.num(hi, 2) };
}

export const sideOf = (lo) => (lo.kind === 'onesided' || lo.kind === 'bwplus' ? 1 : lo.kind === 'barbell' ? 2 : lo.sides || 2);
export const loPlates = (lo) => ({ ...lo, sides: sideOf(lo), ...(lo.kind === 'bwplus' ? { base: 0, ratio: 1 } : {}) });

// Small weights added to a pin stack, built into the machine or loose ones set on top: the sizes there are, and the
// ones you turned on for an exercise (lo.adds). One of each, so 2.5 and 5 make 7.5 too.
export const ADDONS = { lb: [2.5, 5], kg: [1.25, 2.5] };
export const addsOf = (lo, u) => ((lo.adds || {})[u] || []).map(Number).filter((a) => a > 0);
// Every weight a stack makes, lightest first: { w, pin, add: sizes added }. Two ways to the same weight: the one with fewer add-ons.
export function stackList(lo, u, adds = addsOf(lo, u)) {
  const k = stackOf(lo, u), out = new Map();
  const combos = adds.reduce((l, a) => [...l, ...l.map((c) => [...c, a])], [[]]).sort((a, b) => a.length - b.length);
  const pins = [];
  if (k.step > 0) for (let w = k.min; w <= k.max + 1e-9 && pins.length < 400; w += k.step) pins.push(w);
  if (pins.length && pins.at(-1) < k.max - 1e-6) pins.push(k.max);
  for (const add of combos) for (const pin of pins) {
    const w = Math.round((pin + add.reduce((a, b) => a + b, 0)) * 1000) / 1000;
    if (!out.has(w)) out.set(w, { w, pin, add: [...add].sort((a, b) => b - a) });
  }
  return [...out.values()].sort((a, b) => a.w - b.w);
}
// the nearest of them to t: { v, ok, lo, hi, pin, add }
export function onStack(t, lo, u) {
  const list = stackList(lo, u);
  if (!list.length) return { v: C.num(t, 2), ok: true, lo: C.num(t, 2), hi: C.num(t, 2), pin: t, add: [] };
  const a = list.findLast((x) => x.w <= t + 1e-6) || list[0], b = list.find((x) => x.w >= t - 1e-6) || list.at(-1);
  const x = Math.abs(t - a.w) < Math.abs(b.w - t) - 1e-9 ? a : b;
  return { v: C.num(x.w, 2), ok: Math.abs(x.w - t) < 1e-6, lo: C.num(a.w, 2), hi: C.num(b.w, 2), pin: x.pin, add: x.add };
}

// The weight in the exercise's unit you'd actually load for a target, or null when this loading can't say.
// dir 0: nearest (ties go up, or down with light, for warm-ups); dir 1: the lightest loadable weight above t. A target past what you own is
// left alone (null) rather than capped, so a heavy program never gets pulled down by the plate count.
export function loadableIn(lo, u, t, dir = 0, light = false) {
  if (!(t > 0)) return null;
  const pick = (cands) => {
    const c = [...new Set(cands.filter((v) => v > 0))].sort((a, b) => a - b);
    if (!c.length) return null;
    if (dir > 0) return c.find((v) => v > t + 1e-6) ?? null;
    let best = c[0];
    for (const v of c) if (Math.abs(v - t) < Math.abs(best - t) - 1e-6 || (Math.abs(Math.abs(v - t) - Math.abs(best - t)) < 1e-6 && v > best && !light)) best = v;
    return best;
  };
  if (PLATE_KINDS.has(lo.kind) || lo.kind === 'bwplus') {
    const L = loPlates(lo);
    const plates = S.settings.plates[u] || [];
    const base = C.toUnit(L.base || 0, u);
    const lim = invLimits(L, u);
    const r = C.loadPlan(t, { base, sides: L.sides, ratio: L.ratio, plates, limits: lim });
    if (r.light) return base;
    const cap = base + (L.sides * plates.reduce((a, p) => a + p * (lim[p] ?? 0), 0)) / (L.ratio || 1);
    if (t > cap + 1e-6) return null;
    if (r.ok && dir === 0) return t;
    const up = dir > 0 ? C.loadPlan(t + 1e-3, { base, sides: L.sides, ratio: L.ratio, plates, limits: lim }) : r;
    return pick([r.under?.logged, r.over?.logged, up.ok ? t + 1e-3 : up.over?.logged].filter((v) => v != null));
  }
  if (STACK_KINDS.has(lo.kind)) {
    // warm-ups stay on the pin: no add-ons to fiddle with
    const list = stackList(lo, u, light ? [] : undefined).map((x) => C.num(x.w, 2) * stackMul(lo));
    return pick(list);
  }
  if (DB_KINDS.has(lo.kind)) {
    const two = lo.kind === 'db2' && lo.log === 'total' ? 2 : 1;
    return pick(rackList(rackOf(lo), u).map((v) => v * two));
  }
  return null;
}
// For program targets: only exercises whose loading you've set up, in kg.
export function snapLoad(exId, kg, dir = 0, light = false) {
  const e = S.get('exercises', exId);
  if (!(kg > 0) || !e?.loading?.kind) return kg;
  const u = unitOf(e);
  const v = loadableIn(loadingFor(exId), u, C.toUnit(kg, u), dir, light);
  return v == null ? kg : C.fromUnit(v, u);
}
// the latest body weight logged, in kg (0 if none)
export function bodyKg() {
  let best = null;
  for (const r of S.data.records || []) if (r.measureId === 'bodyweight' && r.value > 0 && (!best || r.date > best.date)) best = r;
  return best ? best.value : 0;
}

// What goes on each side (or the belt) for every set of an exercise, picked for the fewest plate changes over the
// whole exercise: set id → plates, inside first. A logged set keeps the plates it was shown with, so changing a
// later weight plans on from what's on the bar, unless you've since said you don't have those plates. sets are in order; keep: false for a preview.
const shown = new Map(); // set id → plates last shown for it
const plans = new Map(); // plans already worked out: the log redraws far more often than its weights change
function planFor(sums, opt) {
  const key = JSON.stringify([sums, opt]);
  if (!plans.has(key)) { if (plans.size > 200) plans.clear(); plans.set(key, C.planLoads(sums, opt)); }
  return plans.get(key);
}
export function plateLoads(lo, u, sets, { keep = true } = {}) {
  const L = loPlates(lo), plates = S.settings.plates[u] || [], limits = invLimits(L, u);
  const opt = { base: C.toUnit(L.base || 0, u), sides: L.sides, ratio: L.ratio, plates, limits };
  const rows = [];
  for (const s of sets) {
    const kg = s.kg || s.tkg;
    if (!(kg > 0)) continue;
    const r = C.loadPlan(C.toUnit(kg, u), opt);
    const side = !r || r.light ? [] : r.ok ? r.side : (r.under || r.over || r).side || [];
    rows.push({ s, side, sum: side.reduce((a, p) => a + p, 0) });
  }
  const sums = rows.map((r) => r.sum), same = (a, b) => a.length === b.length && a.every((p, i) => p === b[i]);
  let plan = planFor(sums, { plates, limits }) || rows.map((r) => r.side);
  const was = [], have = (x) => x.every((p) => x.filter((q) => q === p).length <= (limits[p] ?? 0));
  for (const r of rows) {
    const x = C.isDone(r.s) && shown.get(r.s.id);
    if (!x || !have(x) || Math.abs(x.reduce((a, p) => a + p, 0) - r.sum) > 1e-6) break;
    was.push(x);
  }
  if (was.some((x, i) => !same(x, plan[i]))) {
    const k = was.length;
    plan = [...was, ...(planFor(sums.slice(k), { plates, limits, start: was[k - 1] }) || rows.slice(k).map((r) => r.side))];
  }
  const out = new Map(rows.map((r, i) => [r.s.id, plan[i]]));
  if (keep) for (const [id, side] of out) shown.set(id, side);
  return out;
}

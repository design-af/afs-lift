// AFS Lift: food logging. Foods, amounts, the day's log and what to suggest.
//
// A food: { ref, name, brand, base, n, sv, vol, code }
//   n     nutrients (kcal, p, c, f, fi fiber, su sugar, sf saturated fat, na sodium mg, al alcohol, and MICROS)
//   base  what n is for: 100 (grams, or ml when vol) or 1 (one serving, for foods with no known weight)
//   sv    its own measures: [{ l: 'large', g: 50, q: 1 }], g in base units, q the usual count
//   ref   where it came from: sr:01123 (USDA), my:… (your food or recipe), off:… / fdc:… (looked up), '' (quick add)
// A log entry (collection `foodlog`): { id, date, min (minutes since midnight), food, qty, u }. It carries its own
// copy of the food, so editing or deleting a food later never changes what you already logged.
// An entry with plan: true is something you mean to have. It counts for nothing until you tick it (had).
// Collection `foods`: { id: ref, kind: 'custom' | 'recipe' | 'saved', fav, … } ('saved' = a favourite from a database).
import * as S from './store.js';
import * as C from './calc.js';
import * as P from './programs.js';

// vitamins and minerals (and caffeine), with the FDA's Daily Value for adults
export const MICROS = [
  ['caf', 'Caffeine', 'mg', 0], ['k', 'Potassium', 'mg', 4700], ['ca', 'Calcium', 'mg', 1300], ['fe', 'Iron', 'mg', 18], ['mg', 'Magnesium', 'mg', 420], ['zn', 'Zinc', 'mg', 11],
  ['cu', 'Copper', 'mg', 0.9], ['mn', 'Manganese', 'mg', 2.3], ['se', 'Selenium', 'mcg', 55], ['iod', 'Iodine', 'mcg', 150], ['cr', 'Chromium', 'mcg', 35],
  ['va', 'Vitamin A', 'mcg', 900], ['vc', 'Vitamin C', 'mg', 90], ['vd', 'Vitamin D', 'mcg', 20], ['ve', 'Vitamin E', 'mg', 15], ['vk', 'Vitamin K', 'mcg', 120],
  ['b1', 'Thiamin (B1)', 'mg', 1.2], ['b2', 'Riboflavin (B2)', 'mg', 1.3], ['b3', 'Niacin (B3)', 'mg', 16], ['b5', 'Pantothenic acid (B5)', 'mg', 5], ['b6', 'Vitamin B6', 'mg', 1.7], ['b7', 'Biotin (B7)', 'mcg', 30], ['fo', 'Folate', 'mcg', 400], ['b12', 'Vitamin B12', 'mcg', 2.4],
  ['o3', 'Omega-3', 'mg', 0], ['epa', 'EPA', 'mg', 0], ['dha', 'DHA', 'mg', 0],
];
export const NUTS = ['kcal', 'p', 'c', 'f', 'fi', 'su', 'sf', 'na', 'al', ...MICROS.map((m) => m[0])];
// Food databases give label amounts per 100 g, but some pills are listed with the amounts in one pill as if they were
// for 100 g. Read as written, a multivitamin would hold about 1% of everything. True when that's what `n` (said to be
// per 100 g) looks like for a pill of `g` grams: several vitamins and minerals, sensible as one dose, next to nothing
// once scaled down. A pill that does list calories per 100 g is scaled properly.
const DOSE_MAX = { ca: 1500, k: 1000, mg: 800, fe: 100, zn: 100, vc: 3000 };
export function perPill(n, g) {
  if (!(g > 0) || g > 6 || n.kcal > 60) return false;
  const has = MICROS.filter(([k, , , dv]) => dv && n[k] > 0);
  if (has.length < 3 || has.some(([k]) => n[k] > (DOSE_MAX[k] || Infinity))) return false;
  const pc = has.map(([k, , , dv]) => (n[k] / dv) * g).sort((a, b) => a - b); // % of the Daily Value in one pill, as written
  return pc[pc.length >> 1] < 5;
}
export const zero = () => Object.fromEntries(NUTS.map((k) => [k, 0]));
export const kcalOf = (n) => 4 * (n.p || 0) + 4 * (n.c || 0) + 9 * (n.f || 0) + 7 * (n.al || 0);

// ---- amounts
const MASS = [['g', 1], ['oz', 28.3495], ['lb', 453.592]];
const VOL = [['ml', 1], ['fl oz', 29.5735], ['cup', 240]];
// every way to measure this food: its own measures first, then weight (or volume)
export function unitsOf(food) {
  const own = (food.sv || []).filter((s) => s.g > 0).map((s) => ({ u: s.l, g: s.g, q: s.q || 1 }));
  if (food.base === 1) return own.length ? own : [{ u: 'serving', g: 1, q: 1 }];
  const std = (food.vol ? VOL : MASS).filter(([u]) => !own.some((o) => o.u === u)).map(([u, g]) => ({ u, g, q: u === 'g' || u === 'ml' ? 100 : u === 'oz' ? 4 : 1 }));
  return [...own, ...std];
}
export const unitOf = (food, u) => unitsOf(food).find((x) => x.u === u) || unitsOf(food)[0];
export const grams = (e) => (e.qty || 0) * unitOf(e.food, e.u).g;
export function nutrition(e) {
  const k = grams(e) / (e.food.base || 100);
  return Object.fromEntries(NUTS.map((x) => [x, (e.food.n[x] || 0) * k]));
}
export function sum(list) {
  const t = zero();
  for (const e of list) { const n = nutrition(e); for (const k of NUTS) t[k] += n[k]; }
  return t;
}
export function amountText(e) {
  const q = C.num(e.qty, 2);
  const un = unitOf(e.food, e.u);
  const tight = un.u === 'g' || un.u === 'ml';
  const w = e.food.base !== 1 && !tight && un.u !== 'oz' && un.u !== 'lb' ? ` (${C.num(grams(e), 0)} ${e.food.vol ? 'ml' : 'g'})` : '';
  return `${q} ${un.u}${w}`;
}
export const keyOf = (food) => food.ref || `q:${(food.name || '').toLowerCase()}`;
// Your own short names (settings.foodNames: ref → { s, food }). Looked up when shown, so past days follow along
// and the original name is never lost. The food is kept so a search for the short name finds it.
export const nameOf = (food) => S.settings.foodNames?.[food.ref]?.s || food.name;
export async function setName(food, short) {
  const m = { ...(S.settings.foodNames || {}) }, s = (short || '').trim();
  if (s && s !== food.name) m[food.ref] = { s, food: bare(food) }; else delete m[food.ref];
  await S.saveSettings({ foodNames: m });
}
// a corrected copy keeps the short name
export async function moveName(ref, food) { const was = S.settings.foodNames?.[ref]; if (was) await setName(food, was.s); }
// what's worth keeping of a food on a log entry
export const bare = (f) => ({ ref: f.ref || '', name: f.name, brand: f.brand || '', base: f.base || 100, n: { ...f.n }, sv: (f.sv || []).map((s) => ({ ...s })), ...(f.vol ? { vol: true } : {}), ...(f.code ? { code: f.code } : {}), ...(f.est ? { est: true } : {}), ...(f.web ? { web: f.web } : {}) });

// ---- corrected foods
// Everything logged, planned or in a recipe has its own copy of a food, so its numbers stay what you logged. What the
// food is called follows your corrections.
// a serving is a thing: "1 bar" is "bar", and a bare "1" would read as a second amount
export const servingName = (l) => { const s = (l || '').trim().replace(/^1\s+(?=\p{L})/u, ''); return /\p{L}/u.test(s) ? s : 'serving'; };
const sameNumbers = (a, b) => (a.base || 100) === (b.base || 100) && !!a.vol === !!b.vol && (a.sv?.[0]?.g || 0) === (b.sv?.[0]?.g || 0) && NUTS.every((k) => Math.abs((a.n[k] || 0) - (b.n[k] || 0)) < 0.005);
// one logged food brought in line: its name and brand, and with `all` its numbers. Returns it untouched when it's fine.
export function followed(it, food, all = false) {
  const c = it.food, same = sameNumbers(c, food);
  if (food.kind === 'recipe' || !(all || (same && c.ref === food.ref))) return c.name === food.name && (c.brand || '') === (food.brand || '') ? it : { ...it, food: { ...c, name: food.name, brand: food.brand || '' } };
  const next = bare(food), i = (c.sv || []).findIndex((s) => s.l === it.u);
  let { qty, u } = it;
  if (i >= 0) u = (next.sv[i] || next.sv[0])?.l || u;
  else if (!unitsOf(next).some((x) => x.u === u)) { qty = Number((grams(it) / (c.sv?.[0]?.g || c.base || 100)).toFixed(2)) || 1; u = unitsOf(next)[0].u; }
  return JSON.stringify([next, qty, u]) === JSON.stringify([bare(c), it.qty, it.u]) ? it : { ...it, food: next, qty, u };
}
// your own foods, by every ref their copies may carry (a corrected copy also stands in for the original)
const ownFoods = (list) => new Map(list.filter((f) => f.kind === 'custom' || f.kind === 'recipe').flatMap((f) => [...(f.from ? [[f.from, { ...f, ref: f.id }]] : []), [f.id, { ...f, ref: f.id }]]));
// entries whose numbers a changed food would change
export const outdated = (food) => { const m = ownFoods([food]); return S.data.foodlog.filter((e) => m.has(e.food.ref) && !sameNumbers(e.food, food)); };
export async function syncFoods(foods = S.data.foods, all = false) {
  const m = ownFoods(foods), fix = (it) => { const f = m.get(it.food?.ref); return f ? followed(it, f, all) : it; };
  const items = (r) => { const l = r.items.map(fix); return l.some((x, i) => x !== r.items[i]) ? { ...r, items: l } : null; };
  const put = async (col, list) => { if (list.length) await S.putMany(col, list); };
  await put('foodlog', S.data.foodlog.map((e) => { const x = fix(e); return x === e ? null : x; }).filter(Boolean));
  await put('foodsched', S.data.foodsched.map(items).filter(Boolean));
  await put('foods', S.data.foods.filter((f) => f.kind === 'recipe').map(items).filter(Boolean));
  return fix;
}
// when the app opens: servings named with a number alone, then copies that still have an old name
export async function tidyFoods() {
  const bad = S.data.foods.filter((f) => f.kind === 'custom' && f.sv?.[0] && servingName(f.sv[0].l) !== f.sv[0].l);
  if (bad.length) await S.putMany('foods', bad.map((f) => { const l = servingName(f.sv[0].l); return { ...f, sv: [{ ...f.sv[0], l }, ...f.sv.slice(1).filter((s) => s.l !== l)] }; }));
  await syncFoods();
}

// ---- the log
const byTime = (a, b) => a.min - b.min || (a.i || 0) - (b.i || 0);
export const onDay = (date) => S.data.foodlog.filter((e) => e.date === date && !e.plan).sort(byTime); // eaten
export const planOn = (date) => S.data.foodlog.filter((e) => e.date === date && e.plan).sort(byTime);
export const allOn = (date) => S.data.foodlog.filter((e) => e.date === date).sort(byTime);
// Ticks planned foods as eaten. One planned for later today was had now, not then.
export async function had(ids, today = C.isoDate(new Date()), now = nowMin()) {
  const before = ids.map((id) => S.get('foodlog', id)).filter((e) => e?.plan && e.date <= today);
  await S.putMany('foodlog', before.map(({ plan, ...e }) => ({ ...e, min: e.date === today && e.min > now ? now : e.min })));
  return () => S.putMany('foodlog', before);
}
// The other way round: logged foods back to a plan, at the same time of day. They stop counting until ticked.
export async function unhad(ids) {
  const before = ids.map((id) => S.get('foodlog', id)).filter((e) => e && !e.plan);
  await S.putMany('foodlog', before.map((e) => ({ ...e, plan: true })));
  return () => S.putMany('foodlog', before);
}
// supplements ticked that day (src/supps.js) count toward its nutrients
export const suppsOn = (date) => S.data.supplog.filter((l) => l.date === date).sort((a, b) => a.min - b.min);
export function dayTotal(date) {
  const t = sum(onDay(date));
  for (const l of suppsOn(date)) for (const k of NUTS) t[k] += l.n?.[k] || 0;
  return t;
}
// has food on it (a black coffee or a supplement alone doesn't make it a logged day)
export const logged = (date) => sum(onDay(date)).kcal >= 50;
export const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
export async function log(items, date, min, plan = false) {
  const t = Date.now();
  const rows = items.map((it, i) => ({ id: S.uid() + i, date, min, i: t + i, food: bare(it.food), qty: it.qty, u: it.u, ...(plan ? { plan: true } : {}) }));
  await S.putMany('foodlog', rows);
  return rows;
}
// Copies or moves entries to a day. min: a time for all of them, null for each one's own, or a function giving it;
// plan can be a function too.
export async function transfer(ids, date, min, move, plan = false) {
  const at = (e) => (typeof min === 'function' ? min(e) : min ?? e.min), isPlan = (e) => (typeof plan === 'function' ? plan(e) : plan);
  const src = ids.map((id) => S.get('foodlog', id)).filter(Boolean);
  const t = Date.now();
  const rows = src.map((was, i) => {
    const { plan: _, sched, ...e } = structuredClone(was);
    // one that repeats still does when only its time changes
    return { ...e, ...(isPlan(was) ? { plan: true } : {}), ...(sched && move && e.date === date ? { sched } : {}), id: move ? e.id : S.uid() + i, date, min: at(was), i: t + i };
  });
  const before = structuredClone(src);
  await S.putMany('foodlog', rows);
  return async () => { if (move) await S.putMany('foodlog', before); else await S.delMany('foodlog', rows.map((r) => r.id)); };
}
export async function remove(ids) {
  const before = ids.map((id) => S.get('foodlog', id)).filter(Boolean);
  await S.delMany('foodlog', ids);
  return () => S.putMany('foodlog', before);
}

// ---- repeating plans: { id, items, min, days ([] = every day), from, made: { date: 1 } }
// A day's foods are put on it as ordinary planned entries the first time the day is shown, so changing or removing
// them on one day leaves the others alone.
export function ensurePlan(date, today = C.isoDate(new Date())) {
  if (date < today) return;
  const wd = C.parseIso(date).getDay();
  for (const s of S.data.foodsched) {
    if (s.from > date || s.made?.[date] || (s.days.length && !s.days.includes(wd))) continue;
    const made = Object.fromEntries(Object.entries(s.made || {}).filter(([d]) => d >= today));
    // both land in memory straight away; the disk write follows
    S.put('foodsched', { ...s, made: { ...made, [date]: 1 } });
    S.putMany('foodlog', s.items.map((it, i) => ({ id: `${s.id}|${date}|${i}`, date, min: s.min, i: i + 1, food: bare(it.food), qty: it.qty, u: it.u, plan: true, sched: s.id })));
  }
}
export async function repeat(items, from, min, days) {
  const s = { id: 'sc' + S.uid(), items: items.map((it) => ({ food: bare(it.food), qty: it.qty, u: it.u })), min, days, from, made: {} };
  await S.put('foodsched', s);
  ensurePlan(from);
  return s;
}
// stops it and takes what it still had planned off the coming days; what you ate stays
export async function stopRepeat(id, today = C.isoDate(new Date())) {
  await S.del('foodsched', id);
  await S.delMany('foodlog', S.data.foodlog.filter((e) => e.sched === id && e.plan && e.date >= today).map((e) => e.id));
}

// ---- targets: [{ from, kcal, p, c, f }], so changing them doesn't rewrite the days before
export function baseTarget(date) {
  const list = [...(S.settings.foodTargets || [])].sort((a, b) => (a.from < b.from ? -1 : 1));
  return list.filter((t) => t.from <= date).pop() || list[0] || null;
}
// the coming days the calendar has a workout planned on, worked out once per change to the data
let coming = { v: -1, t: '', on: new Map() };
function workoutPlanned(date, now) {
  if (coming.v !== S.changed() || coming.t !== now) coming = { v: S.changed(), t: now, on: P.forecast('9999') };
  return coming.on.has(date);
}
// A training day: a workout is on it (logged, or set up or on the calendar's plan for today or later), unless
// you said otherwise.
export function trainingDay(date) {
  const v = S.settings.foodTrain?.[date];
  if (v != null) return !!v;
  const now = C.isoDate(new Date());
  return S.data.sets.some((s) => s.date === date && (C.isDone(s) || date >= now)) || (date >= now && workoutPlanned(date, now));
}
// The day's target. With more on training days, rest days give it back, so the week adds up the same.
export function targetOn(date) {
  const t = baseTarget(date);
  if (!t?.shift || !(t.days > 0 && t.days < 7)) return t;
  const train = trainingDay(date), by = train ? t.shift : -Math.round((t.shift * t.days) / (7 - t.days) / 10) * 10;
  return { ...t, kcal: t.kcal + by, c: t.c ? Math.max(0, t.c + Math.round(by / 4)) : 0, train };
}
// 'none' nothing logged · 'part' · 'full' · 'check' (under half its target: could be a light day or a forgotten one)
export function dayState(date) {
  const said = S.settings.foodDays?.[date];
  if (said === 'part') return 'part';
  if (!logged(date)) return 'none';
  if (said === 'full') return 'full';
  if (date < C.isoDate(new Date()) && planOn(date).length) return 'check'; // planned, never ticked or cleared
  const t = baseTarget(date)?.kcal;
  return t && dayTotal(date).kcal < t / 2 ? 'check' : 'full';
}
export async function markDay(date, v) {
  const d = { ...(S.settings.foodDays || {}) };
  if (v) d[date] = v; else delete d[date];
  await S.saveSettings({ foodDays: d });
}
export async function setTarget(t, from) {
  await S.saveSettings({ foodTargets: [...(S.settings.foodTargets || []).filter((x) => x.from !== from), { ...t, from }] });
}

// ---- what you usually have
// The amount to start with: what you last had of this food around this hour, else the last time at all,
// else its usual serving. (Two scoops after training shouldn't change the one you have at breakfast.)
export function usualAmount(food, min = nowMin()) {
  const k = keyOf(food);
  const past = S.data.foodlog.filter((e) => keyOf(e.food) === k).sort((a, b) => (b.i || 0) - (a.i || 0));
  const units = unitsOf(food);
  const hit = past.find((e) => Math.abs(e.min - min) <= 90) || past[0];
  if (hit && units.some((x) => x.u === hit.u)) return { qty: hit.qty, u: hit.u };
  return { qty: units[0].q, u: units[0].u };
}
// Your corrected version of a food from a database stands in for it from then on.
export const fixed = (food) => { const f = food.ref && S.data.foods.find((x) => x.from === food.ref); return f ? asFood(f) : food; };
const once = (list) => { const seen = new Set(); return list.map(fixed).filter((f) => { const k = keyOf(f); return !seen.has(k) && seen.add(k); }); };
// Foods you've logged, newest first, one row each.
export function latest(limit = 40) {
  const seen = new Map();
  for (const e of [...S.data.foodlog].sort((a, b) => (b.i || 0) - (a.i || 0))) {
    const k = keyOf(e.food);
    if (!e.food.ref && !e.food.name) continue;
    if (!seen.has(k)) seen.set(k, e.food);
    if (seen.size >= limit) break;
  }
  return once([...seen.values()]);
}
// Your usual foods at this hour: how often and how recently you had each within a couple of hours of it.
// One time isn't a habit, so a food needs two different days.
export function usuals(min = nowMin(), today = C.isoDate(new Date()), limit = 6) {
  const by = new Map();
  for (const e of S.data.foodlog) {
    const days = (C.parseIso(today) - C.parseIso(e.date)) / 864e5;
    if (e.plan || days < 0 || days > 90 || !e.food.ref) continue;
    const dh = Math.abs(e.min - min) / 60;
    const h = Math.min(dh, 24 - dh);
    if (h > 2.5) continue;
    const k = keyOf(e.food);
    const r = by.get(k) || { food: e.food, i: 0, w: 0, days: new Set() };
    r.w += Math.exp(-days / 21) * Math.exp(-((h / 1.5) ** 2));
    r.days.add(e.date);
    if ((e.i || 0) > r.i) { r.i = e.i; r.food = e.food; }
    by.set(k, r);
  }
  return once([...by.values()].filter((r) => r.days.size >= 2).sort((a, b) => b.w - a.w).map((r) => r.food)).slice(0, limit);
}

// ---- your foods, recipes and favourites
export const mine = (kind) => S.data.foods.filter((f) => f.kind === kind).sort((a, b) => a.name.localeCompare(b.name));
export const isFav = (food) => !!S.get('foods', food.ref)?.fav;
export async function toggleFav(food) {
  const f = S.get('foods', food.ref);
  if (f && f.kind !== 'saved') return S.put('foods', { ...f, fav: !f.fav });
  if (f?.stock) return S.put('foods', { ...f, fav: !f.fav }); // still one of your staples
  if (f) return S.del('foods', f.id);
  return S.put('foods', { ...bare(food), id: food.ref, kind: 'saved', fav: true });
}
// A recipe as a food you can log. With a finished weight it can be logged in grams too.
export function recipeFood(r) {
  const t = sum(r.items || []);
  const serves = r.serves > 0 ? r.serves : 1;
  const base = r.weight > 0 ? 100 : 1;
  const k = base === 100 ? 100 / r.weight : 1 / serves;
  const one = base === 100 ? r.weight / serves : 1;
  return { ref: r.id, name: r.name, brand: '', base, n: Object.fromEntries(NUTS.map((x) => [x, t[x] * k])), sv: [{ l: 'serving', g: one }, ...(serves !== 1 ? [{ l: 'whole recipe', g: one * serves }] : [])] };
}
export const asFood = (f) => (f.kind === 'recipe' ? recipeFood(f) : { ...f, ref: f.id });
// A recipe's ingredients, scaled to the amount logged.
export function explode(entry) {
  const r = S.get('foods', entry.food.ref);
  if (r?.kind !== 'recipe') return null;
  const total = recipeFood(r);
  const whole = total.base === 100 ? r.weight : r.serves > 0 ? r.serves : 1;
  const k = grams(entry) / whole;
  return r.items.map((it) => ({ food: bare(it.food), qty: Number((it.qty * k).toFixed(3)), u: it.u }));
}
export const byCode = (code) => {
  const same = (c) => c && normCode(c) === normCode(code);
  const f = S.data.foods.find((x) => same(x.code));
  if (f) return asFood(f);
  return [...S.data.foodlog].sort((a, b) => (b.i || 0) - (a.i || 0)).find((e) => same(e.food.code))?.food || null;
};
// UPC-A is EAN-13 with a leading 0: compare without leading zeros
export const normCode = (c) => String(c || '').replace(/\D/g, '').replace(/^0+/, '');

// ---- search
const STEM = (w) => (w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 4 && /(oes|ches|shes|sses)$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
export const words = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/(\d)\s*%/g, '$1%').split(/[^a-z0-9%.]+/).filter(Boolean).map(STEM);
// what people call it → the words the USDA table uses
const SAY = { oatmeal: 'oat', yoghurt: 'yogurt', fries: 'french', soda: 'carbonated', coke: 'cola', mince: 'ground', prawn: 'shrimp', aubergine: 'eggplant', courgette: 'zucchini', skim: 'nonfat', shake: 'shake' };
const NOISE = new Set(['and', 'with', 'of', 'the', 'a', 'in', 'or', 'without']);
// How many slips apart two words are (a letter missing, extra, wrong, or two swapped), giving up past `max`.
export function slips(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p2 = [], p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(p[j] + 1, row[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], p2[j - 2] + 1);
    }
    if (Math.min(...row) > max) return max + 1;
    p2 = p; p = row;
  }
  return p[b.length];
}
// A query with its misspelled words put right from words foods are known by (vocab: word → how many foods have
// it). null when there's nothing to put right.
export function respell(q, vocab) {
  let hit = false;
  const all = [...vocab.keys()];
  const out = words(q).map((w, i, l) => {
    if (w.length < 4 || /\d/.test(w) || NOISE.has(w) || SAY[w] || vocab.has(w) || (i === l.length - 1 && all.some((v) => v.startsWith(w)))) return w;
    const max = w.length > 7 ? 2 : 1;
    let best = null, bs = Infinity;
    for (const v of all) {
      // the first letter is rarely the wrong one, and a common word is likelier than a rare one
      const s = v.length < 3 ? 9 : slips(w, v, max), x = s + (v[0] === w[0] ? 0 : 0.6) - Math.min(0.4, Math.log10(vocab.get(v)) / 6);
      if (s <= max && x < bs) { bs = x; best = v; }
    }
    if (best) hit = true;
    return best || w;
  });
  return hit ? out.join(' ') : null;
}
// Carbs and fat share one pool: 4 kcal for each gram of carbs in the target, 9 for each gram of fat. Protein isn't
// part of it, but protein past its target comes out of it, and so does alcohol. What's left is split the way the
// target splits it, so 10 g more fat leaves about 22 g less for carbs. Fat has a soft range (20 to 37.5% of the
// calories) and carbs get what that leaves; both follow the target. null unless calories and all three are set.
export function poolOf(t, n = zero()) {
  if (!(t?.kcal > 0 && t.p > 0 && t.c > 0 && t.f > 0)) return null;
  const all = 4 * t.c + 9 * t.f, five = (x) => Math.round(x / 5) * 5;
  const fat = [Math.min(t.f, five((t.kcal * 0.2) / 9)), Math.max(t.f, five((t.kcal * 0.375) / 9))];
  const carbs = [five(Math.max(0, all - 9 * fat[1]) / 4), Math.max(t.c, five((all - 9 * fat[0]) / 4))];
  // calories logged without their macros (a quick add) have to come from somewhere too
  const bare = Math.max(0, n.kcal - kcalOf(n) * 1.05);
  const kcal = all - 4 * n.c - 9 * n.f - 7 * (n.al || 0) - 4 * Math.max(0, n.p - t.p) - bare, room = Math.max(0, kcal);
  const c0 = Math.max(0, t.c - n.c), f0 = Math.max(0, t.f - n.f), want = 4 * c0 + 9 * f0;
  // both used up on paper with a little over: carbs take it
  const left = want > 0 ? { c: (c0 * room) / want, f: (f0 * room) / want } : { c: room / 4, f: 0 };
  return { all, kcal, left, fat, carbs, over: n.f > fat[1] + 0.5 ? 'f' : n.c > carbs[1] + 0.5 ? 'c' : '' };
}
// The day's target with carbs and fat where the pool has them now: what you've had plus what's left.
export function moved(t, n) {
  const x = poolOf(t, n);
  return x ? { ...t, c: Math.round(n.c) + Math.round(x.left.c), f: Math.round(n.f) + Math.round(x.left.f) } : t;
}
// A day (or an average) counts as on target within 5% of it either way. Protein and fiber are goals to reach, so past
// them always counts. Whole numbers, as shown; MacroWidget.kt has the same rule.
export function hit(k, v, t) {
  const g = Math.round(t || 0), d = Math.round(v || 0) - g;
  return g > 0 && (Math.abs(d) * 20 <= g || (d > 0 && (k === 'p' || k === 'fi')));
}
// What's left of a day's target once `also` is counted; null without a target.
export function leftOn(date, also = []) {
  const t = targetOn(date);
  if (!t?.kcal) return null;
  const n = dayTotal(date), more = sum(also);
  for (const k of NUTS) n[k] += more[k];
  return leftOf(t, n);
}
// `max`: how far carbs and fat can go before they pass their soft limits; `pool`: the calories they share.
export function leftOf(t, n) {
  const x = poolOf(t, n), l = Object.fromEntries(['kcal', 'p', 'c', 'f'].map((k) => [k, t[k] ? t[k] - n[k] : null]));
  return x ? { ...l, ...x.left, pool: x.kcal, max: { c: x.carbs[1] - n.c, f: x.fat[1] - n.f } } : l;
}
// Foods whose usual portion fits in what's left (a couple of grams over is fine). While protein is still short,
// the ones that give the most of it for their calories come first.
export function fitting(foods, left, min) {
  const l = foods.map((food) => ({ food, n: nutrition({ food, ...usualAmount(food, min) }) }))
    .filter(({ n }) => n.kcal >= 5 && n.kcal <= left.kcal && ['c', 'f'].every((k) => left[k] == null || n[k] <= Math.max(0, left.max ? left.max[k] : left[k]) + 2)
      && (left.pool == null || 4 * n.c + 9 * n.f + 4 * Math.max(0, n.p - Math.max(0, left.p)) <= Math.max(0, left.pool) + 18));
  if (left.p > 0) l.sort((a, b) => b.n.p / b.n.kcal - a.n.p / a.n.kcal);
  return l.map((x) => x.food);
}
// Words that ask for a kind of food instead of naming one: "high protein", "low carb", "snack". → { rest, ok(n, food) },
// rest being what's left to search for and ok whether a portion is that kind; null without any.
const WISH = [
  [/\b(?:high|higher|more|extra)[ -]?protein\b|\bprotein[ -]rich\b/, (n) => 4 * n.p >= 0.3 * n.kcal],
  [/\b(?:low|lower|less|no)[ -]?carbs?\b|\bketo\b/, (n) => n.c <= 10],
  [/\b(?:low|lower|less|no)[ -]?fat\b/, (n) => n.f <= 4],
  [/\b(?:low|lower|less|no|zero)[ -]?sugar\b/, (n) => n.su <= 5],
  [/\b(?:low|lower|fewer)[ -]?(?:cal|cals|calorie|calories|kcal)\b/, (n) => n.kcal <= 150],
  [/\bhigh[ -]?(?:fiber|fibre)\b/, (n) => n.fi >= 4],
  [/\bsnacks?\b/, (n, food) => n.kcal >= 40 && n.kcal <= 300 && (!/\b(cooked|grilled|roasted|baked|fried|raw)\b/i.test(food.name) || /\begg/i.test(food.name))],
];
export function wishes(q) {
  let rest = q.toLowerCase();
  const tests = WISH.filter(([re]) => { const was = rest; rest = rest.replace(re, ' '); return rest !== was; }).map(([, ok]) => ok);
  return tests.length ? { rest: rest.replace(/\s+/g, ' ').trim(), ok: (n, food) => tests.every((t) => t(n, food)) } : null;
}
// needs cooking or mixing first, so it's a poor suggestion
const UNREADY = /\bdry mix\b|\bunprepared\b|not reconstituted|\bcondensed\b|\bdehydrated\b|, dry\b|\beggs?\b.*\b(dried|raw)\b|(chicken|turkey|poultry|duck|goose|beef|pork|lamb|veal|game|fish|crustaceans|mollusks|salmon|tuna|shrimp|cod|tilapia|steak|potato(es)?)\b.*\braw\b/i;
// rarely what a plain word means: "salad" isn't a dressing. Fine once you've typed it.
const ODD = /\b(dressing|spread|topping|gizzards?|giblets|hearts?|livers?|rennin|bran|flour|oil|baby ?food|infant|bouillon|broth|butters)\b/gi;
// What a search found, best fit first: only usual portions that fit in what's left. How well a food matches the words
// counts as much as its protein for the calories, so "egg" gives eggs and not egg powder. list: [{ food, s: how well it matches }]
export function bestFit(list, left, min, q = '') {
  const said = new Set(words(q)), odd = (name) => (name.match(ODD) || []).some((w) => !said.has(words(w)[0]));
  const ok = new Set(fitting(list.map((x) => x.food), left, min)), need = left.p > 0 && left.kcal > 0 ? Math.min(0.2, left.p / left.kcal) : 0, seen = new Set();
  return list.filter((x) => ok.has(x.food)).map((x) => {
    const n = nutrition({ food: x.food, ...usualAmount(x.food, min) }), d = need ? n.p / n.kcal / need : 0;
    return { ...x, n, v: x.s + (16 * d) / (d + 1) * (n.kcal / (n.kcal + 40)) - (UNREADY.test(x.food.name) ? 12 : 0) - (odd(x.food.name) ? 10 : 0) };
  }).sort((a, b) => b.v - a.v)
    // the table lists some foods over and over with the same numbers
    .filter(({ food, n }) => { const k = `${words(food.name)[0]}|${food.brand}|${Math.round(n.kcal / 5)}|${Math.round(n.p)}|${Math.round(n.c)}`; return !seen.has(k) && seen.add(k); })
    .map((x) => x.food);
}
// Ranks rows of { t: words of the name, o: words of its other names, food } for a query: every word has to match
// (the last one can be half typed). Plain foods come before products and long preparations.
export const rank = (rows, q, limit = 30) => ranked(rows, q, limit).map((x) => x.food);
export function ranked(rows, q, limit = 30) {
  const qs = words(q).filter((w) => !NOISE.has(w));
  if (!qs.length) return [];
  const out = [];
  for (const r of rows) {
    let score = 0, ok = true;
    for (let i = 0; i < qs.length; i++) {
      const w = qs[i], alt = SAY[w], last = i === qs.length - 1;
      let at = r.t.findIndex((x) => x === w || x === alt);
      let s = at >= 0 ? 10 : 0;
      if (at < 0 && last && w.length > 1) { at = r.t.findIndex((x) => x.startsWith(w)); s = at >= 0 ? 6 : 0; }
      if (at < 0) { const o = r.o.findIndex((x) => x === w || x === alt || (last && w.length > 1 && x.startsWith(w))); if (o >= 0) { s = 5; at = 2; } }
      if (at < 0) { ok = false; break; }
      score += s + (at === 0 ? 8 : at === 1 ? 4 : at < 4 ? 1 : 0);
    }
    if (!ok) continue;
    score -= r.t.length * 0.45;
    score += r.b || 0;
    out.push([score, r]);
  }
  return out.sort((a, b) => b[0] - a[0]).slice(0, limit).map(([s, r]) => ({ food: r.food, s }));
}
export const searchRow = (food, extra = '') => ({ t: words(`${nameOf(food) === food.name ? '' : nameOf(food) + ' '}${food.name} ${food.brand || ''}`), o: words(extra), food });
export function searchMine(q, limit = 8) {
  const own = S.data.foods.filter((f) => f.kind !== 'saved').map((f) => searchRow(asFood(f)));
  const ids = new Set(own.map((r) => r.food.ref));
  const named = Object.values(S.settings.foodNames || {}).map((x) => x.food);
  const hist = once([...latest(400), ...named]).filter((f) => f.ref && !ids.has(f.ref)).map((f) => searchRow(f));
  const o = ranked(own, q, limit), h = ranked(hist, q, limit), food = (x) => x.food;
  return { own: o.map(food), history: h.map(food), scored: [...h, ...o] };
}
// recommended fiber: 14 g for every 1,000 kcal (US dietary reference intakes); 28 g, the label's daily value, without a target
export const fiberGoal = (kcal) => (kcal > 0 ? Math.round((kcal * 14) / 1000) : 28);

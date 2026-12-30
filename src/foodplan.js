// AFS Lift: planning food. The exercise buffer, targets worked out from your own numbers, and filling the
// rest of a day from the staples you have on hand.
import * as S from './store.js';
import * as C from './calc.js';
import * as K from './calories.js';
import * as F from './food.js';

// ---- exercise buffer: the lower of the app's and the watch's active calories for the day's workout. The watch
// only has a say when it logged lifting: steps between sets aren't what the workout burned.
// Spare room on top of the target, never part of it: both numbers are rough, so only the smaller one counts.
export function pickBuffer(app, watch) {
  const a = app > 0 ? app : null, w = watch > 0 ? watch : null;
  if (a == null && w == null) return null;
  if (w == null) return { kcal: a, from: 'app', app: a, watch: null };
  if (a == null) return { kcal: w, from: 'watch', app: null, watch: w };
  return { kcal: Math.min(a, w), from: w < a ? 'watch' : 'app', app: a, watch: w };
}
export function buffer(date) {
  if (S.settings.foodBuffer === false) return null;
  const app = K.estimate(date), w = S.settings.hcCalories ? K.watchKept(date) : null;
  const b = pickBuffer(app?.active, w?.lift), t = F.targetOn(date);
  // a training day that already got extra calories only has what's beyond them
  return b && t?.train && t.shift ? (b.kcal > t.shift ? { ...b, kcal: b.kcal - t.shift, less: t.shift } : null) : b;
}

// ---- what you burn in a day, from what you logged and how your weight moved
export const KCAL_PER_KG = 7700;
export const NEED = { days: 14, weighs: 6, span: 14, window: 28 };
// days: [{ date, kcal }] fully logged; weights: [{ date, kg }]. → { kcal, … } or what's still missing
export function expenditureFrom(days, weights, need = NEED) {
  const have = { days: days.length, weighs: new Set(weights.map((w) => w.date)).size };
  const xs = weights.map((w) => C.parseIso(w.date) / 864e5), x0 = Math.min(...xs);
  const span = xs.length ? Math.max(...xs) - x0 : 0;
  if (have.days < need.days || have.weighs < need.weighs || span < need.span) return { ready: false, ...have, span };
  const mx = xs.reduce((a, x) => a + x, 0) / xs.length, my = weights.reduce((a, w) => a + w.kg, 0) / weights.length;
  const slope = xs.reduce((a, x, i) => a + (x - mx) * (weights[i].kg - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  const intake = days.reduce((a, d) => a + d.kcal, 0) / days.length;
  return { ready: true, kcal: Math.round((intake - slope * KCAL_PER_KG) / 10) * 10, intake: Math.round(intake), perWeek: slope * 7, ...have, span };
}
// the last four weeks of fully logged days (never today, which isn't over) and weigh-ins
export function window(today = C.isoDate(new Date()), back = NEED.window) {
  const from = C.addDays(today, -back);
  const dates = [...new Set(S.data.foodlog.map((e) => e.date))].filter((d) => d >= from && d < today && F.dayState(d) === 'full');
  const weights = S.data.records.filter((r) => r.measureId === 'bodyweight' && r.value > 0 && r.date >= from && r.date <= today).map((r) => ({ date: r.date, kg: r.value }));
  return { days: dates.map((date) => ({ date, kcal: F.dayTotal(date).kcal })), weights };
}
export const expenditure = (today) => { const w = window(today); return expenditureFrom(w.days, w.weights); };
// your weight as an average of the last week's weigh-ins (or the last one there is)
export function weightNow(today = C.isoDate(new Date())) {
  const all = S.data.records.filter((r) => r.measureId === 'bodyweight' && r.value > 0 && r.date <= today).sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!all.length) return null;
  const wk = all.filter((r) => r.date > C.addDays(all[0].date, -7));
  return { kg: wk.reduce((a, r) => a + r.value, 0) / wk.length, n: wk.length, date: all[0].date };
}

// ---- targets
// Resting energy, Mifflin-St Jeor (1990)
export const resting = ({ kg, cm, age, sex }) => 10 * kg + 6.25 * cm - 5 * age + (sex === 'f' ? -161 : 5);
export const ACTIVITY = [[1.2, 'Mostly sitting'], [1.375, 'Some walking'], [1.55, 'On my feet a lot'], [1.725, 'Physical job']];
// burn: kcal a day; rate: % of body weight a week (minus to lose); protein: g per kg; fat: share of calories
export function generate({ burn, kg, rate = 0, protein = 1.8, fat = 0.3, sex = 'm', rest = 0, cal = null }) {
  const notes = [];
  // cal: a share of what you burn (-0.2 is 20% under it), in place of a pace
  let kcal = cal != null ? burn * (1 + cal) : burn + ((rate / 100) * kg * KCAL_PER_KG) / 7;
  const floor = Math.max(burn * 0.75, sex === 'f' ? 1200 : 1500, Math.min(rest, burn));
  if (rate < 0 && kcal < floor) { kcal = Math.min(floor, burn); notes.push('That pace needs a bigger cut than this will suggest, so expect to lose more slowly.'); }
  const m = macros(kcal, kg, protein, fat);
  return { ...m, notes: [...notes, ...m.notes] };
}
// calories split into protein (g per kg), fat (a share, never under 0.5 g per kg) and carbs with what's left
export function macros(kcal0, kg, protein, fat) {
  const kcal = Math.round(kcal0 / 10) * 10, p = Math.round((protein * kg) / 5) * 5, notes = [];
  let f = Math.round(Math.max((kcal * fat) / 9, 0.5 * kg));
  let c = Math.round((kcal - 4 * p - 9 * f) / 4);
  if (c < 0) { c = 0; f = Math.max(0, Math.round((kcal - 4 * p) / 9)); notes.push('Protein takes up most of these calories. Try a lower protein setting or a slower pace.'); }
  return { kcal, p, c, f, notes };
}

// ---- staples: foods in `foods` with stock: { qty, u, max, out }, one portion and how many you'd have in a day
export const staples = () => S.data.foods.filter((f) => f.stock).sort((a, b) => a.name.localeCompare(b.name));
export async function setStaple(food, stock) {
  const f = S.get('foods', food.ref);
  if (!stock) {
    if (f?.kind === 'saved' && !f.fav) return S.del('foods', f.id);
    const { stock: _, ...rest } = f;
    return S.put('foods', rest);
  }
  return S.put('foods', { ...(f || { ...F.bare(food), id: food.ref, kind: 'saved', fav: false }), stock: { max: 2, ...f?.stock, ...stock } });
}
const WEIGHED = /^(g|ml|oz|lb|fl oz)$/;
// how far some food leaves you from what's left of the day; lower is better
function costOf(rem) {
  const has = (k) => rem[k] != null;
  return (n, kinds, units) => {
    let v = kinds * 0.35 + units * 0.08;
    if (has('kcal')) v += n.kcal > rem.kcal ? (n.kcal - rem.kcal) / 40 : (rem.kcal - n.kcal) / 100; else v += n.kcal / 250;
    if (has('p')) v += n.p < rem.p ? ((rem.p - n.p) / 10) * 1.5 : (n.p - rem.p) / 60;
    // carbs and fat trade with each other up to their soft limits; the calories above already hold the total
    const top = rem.max || rem;
    if (has('c')) v += n.c > top.c ? (n.c - top.c) / 30 : Math.max(0, rem.c - n.c) / 80;
    if (has('f')) v += n.f > top.f ? (n.f - top.f) / 10 : Math.max(0, rem.f - n.f) / 40;
    return v;
  };
}
// rem: { kcal, p, c, f } still to go (leave out what has no target); list: [{ food, qty, u, max }]
// → up to three ways to get there, best first: [{ items, n }]
export function fill(rem, list, { limit = 3 } = {}) {
  const has = (k) => rem[k] != null;
  if (!list.length || (has('kcal') ? rem.kcal < 50 : !(rem.p > 5))) return [];
  const opts = list.map((s) => {
    const step = WEIGHED.test(s.u) ? 0.5 : 1, out = [];
    for (let x = step; x <= s.max + 1e-9; x += step) {
      const raw = s.qty * x, it = { food: s.food, qty: s.u === 'g' || s.u === 'ml' ? Math.max(1, Math.round(raw / 5) * 5) : Number(raw.toFixed(2)), u: s.u };
      out.push({ it, x, n: F.nutrition(it) });
    }
    return out;
  });
  const deep = list.length > 24 ? 3 : 4, cap = has('kcal') ? rem.kcal * 1.03 + 25 : Infinity;
  const cost = costOf(rem);
  const best = new Map(); // which foods → the best amounts of them
  const walk = (i, n, picked, units) => {
    if (picked.length) {
      const k = picked.map((x) => x[0]).join(), v = cost(n, picked.length, units);
      if (!best.has(k) || best.get(k).v > v) best.set(k, { v, n, items: picked.map((x) => x[1]) });
    }
    if (picked.length >= deep) return;
    for (let j = i; j < opts.length; j++) for (const o of opts[j]) {
      if (n.kcal + o.n.kcal > cap) break;
      walk(j + 1, { kcal: n.kcal + o.n.kcal, p: n.p + o.n.p, c: n.c + o.n.c, f: n.f + o.n.f }, [...picked, [j, o.it]], units + o.x);
    }
  };
  walk(0, { kcal: 0, p: 0, c: 0, f: 0 }, [], 0);
  const idle = cost({ kcal: 0, p: 0, c: 0, f: 0 }, 0, 0), out = [];
  // the next ones have to be a real alternative: at least half their foods differ from each one already shown
  for (const r of [...best.values()].filter((r) => r.v < idle).sort((a, b) => a.v - b.v)) {
    const ids = r.items.map((x) => F.keyOf(x.food));
    if (out.every((o) => ids.filter((x) => o.items.some((y) => F.keyOf(y.food) === x)).length <= Math.max(ids.length, o.items.length) / 2)) out.push(r);
    if (out.length >= limit) break;
  }
  return out.map(({ items, n }) => ({ items, n }));
}
// ---- building a day around foods you picked: { food, qty, u, one }, `one` being what a serving of it is.
// The food's own measure when the amount comes to whole or half servings of it, else the amount itself.
export function pick(food, amt) {
  const g = F.grams({ food, ...amt }), half = (x) => x > 0 && Math.abs(x * 2 - Math.round(x * 2)) < 0.02;
  const sv = food.sv?.find((s) => s.g > 0), stock = S.get('foods', food.ref)?.stock;
  const ways = [...(sv ? [{ qty: sv.q || 1, u: sv.l }, { qty: 1, u: sv.l }] : []), ...(stock?.qty > 0 ? [{ qty: stock.qty, u: stock.u }] : []), ...(WEIGHED.test(amt.u) ? [] : [{ qty: 1, u: amt.u }])];
  for (const one of ways) { const x = g / F.grams({ food, ...one }); if (half(x)) return servings({ food: F.bare(food), one }, Math.round(x * 2) / 2); }
  return { food: F.bare(food), qty: amt.qty, u: amt.u, one: { qty: amt.qty, u: amt.u } };
}
export const servingsOf = (e) => Number((e.qty / e.one.qty).toFixed(2));
export const servings = (e, x) => ({ ...e, qty: Number((e.one.qty * x).toFixed(3)), u: e.one.u });
// the same food picked twice is one line with both amounts
export function pickAdd(list, food, amt) {
  const i = list.findIndex((e) => food.ref && F.keyOf(e.food) === F.keyOf(food));
  if (i < 0) return [...list, pick(food, amt)];
  const was = list[i], g = F.grams(was) + F.grams({ food, ...amt }), u = F.unitOf(was.food, was.u);
  return list.map((e, j) => (j === i ? pick(e.food, { qty: Number((g / u.g).toFixed(3)), u: u.u }) : e));
}
// The serving to start a picked food with: your usual one, less when that doesn't fit what's left, more when it
// finishes the day or when the protein still to go would be hard to get from the calories after it.
export function suggest(food, rem, { min, max } = {}) {
  const stock = S.get('foods', food.ref)?.stock, usual = stock?.qty > 0 ? { qty: stock.qty, u: stock.u } : F.usualAmount(food, min), e = pick(food, usual);
  if (!rem) return e;
  const u = servingsOf(e), step = WEIGHED.test(e.one.u) || /cup/i.test(e.one.u) || F.nutrition(servings(e, 1)).kcal >= 250 ? 0.5 : 1, top = max ? u * max : stock?.max ? u * stock.max : u * 2, tries = new Set([u]);
  for (let x = step; x <= top + 1e-9; x += step) tries.add(x);
  const bad = (x) => {
    const n = F.nutrition(servings(e, x)), lim = rem.max || rem, over = (k, by) => (lim[k] == null ? 0 : Math.max(0, n[k] - lim[k]) / by);
    let v = 0.8 * Math.abs(Math.log2(x / u)) + over('c', 30) + over('f', 10) + (rem.p == null ? 0 : Math.max(0, n.p - rem.p) / 25);
    if (rem.kcal != null) {
      const left = rem.kcal - n.kcal;
      v += left < 0 ? -left / 40 : left < 200 ? left / 200 : 1;
      if (rem.p != null && left > 100) v += 6 * Math.max(0, (4 * Math.max(0, rem.p - n.p)) / left - 0.35);
    }
    return v;
  };
  return servings(e, [...tries].map((x) => [bad(x), x]).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0][1]);
}
// foods: [{ food, max }], max being how many portions of it are still open.
// Foods to add next, each with its serving: the ones that fit what's left. Best first, or `asIs` in the order given.
export function next(foods, rem, { min, asIs = false } = {}) {
  if (!rem || (rem.kcal != null ? rem.kcal < 50 : !(rem.p > 5))) return [];
  const cost = costOf(rem), idle = cost(F.zero(), 0, 0);
  const l = foods.map(({ food, max }) => { const e = suggest(food, rem, { min, max }), n = F.nutrition(e); return { e, n, v: cost(n, 1, 1) }; })
    .filter(({ n, v }) => n.kcal >= 5 && (rem.kcal == null || n.kcal <= rem.kcal * 1.03 + 25) && v < idle);
  return (asIs ? l : l.sort((a, b) => a.v - b.v)).map((x) => x.e);
}
// Up to three ways to fill what `picks` leave of the day. How much of each pick you have is yours to say, so
// they're never topped up.
export function around(date, picks, plate = []) {
  const all = [...plate, ...picks], rem = remaining(date, all), mine = new Set(picks.map((e) => F.keyOf(e.food)));
  return { rem, plans: rem ? fill(rem, available(date, all).filter((s) => !mine.has(F.keyOf(s.food)))) : [] };
}
// what's left of a day (with what's planned and on the plate counted), and the staples still available for it
export function remaining(date, plate = []) {
  const t = F.targetOn(date);
  if (!t) return null;
  const n = F.dayTotal(date), q = F.sum([...F.planOn(date), ...plate]);
  for (const k of F.NUTS) n[k] += q[k];
  const l = F.leftOf(t, n), up = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.max(0, v)]));
  return { ...up(Object.fromEntries(['kcal', 'p', 'c', 'f'].filter((k) => t[k] > 0).map((k) => [k, l[k]]))), ...(l.max ? { max: up(l.max) } : {}) };
}
export function available(date, plate = []) {
  const eaten = [...F.allOn(date), ...plate];
  return staples().filter((f) => !f.stock.out).map((f) => {
    const food = F.asFood(f), one = F.grams({ food, ...f.stock });
    const had = eaten.filter((e) => e.food.ref === food.ref && (e.food.base === 1) === (food.base === 1)).reduce((a, e) => a + F.grams(e), 0);
    return { food, qty: f.stock.qty, u: f.stock.u, max: f.stock.max - (one > 0 ? had / one : 0) };
  }).filter((s) => s.max > 0.4);
}

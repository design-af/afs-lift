// AFS Lift: supplements and caffeine.
// `supps`: { id, name, brand, dose, n (nutrients in one dose), days: [0–6] or [] for every day, at (minutes since
//   midnight, or null for any time), off (stopped), order, some (taken now and then, like a pre-workout: never due,
//   logged when you take it; without it a supplement is a daily) }
// `supplog`: { id: 'date|supp', date, min, supp, name, dose, n }: what you ticked, with its own copy of the numbers,
// so changing or stopping a supplement leaves past days alone. Caffeine has no log of its own: it's whatever
// foods, drinks and supplements with caffeine you logged.
import * as S from './store.js';
import * as C from './calc.js';
import * as F from './food.js';
import { labelFor, labelled, settle } from './labels.js';

export const active = () => S.data.supps.filter((s) => !s.off).sort((a, b) => (a.at ?? 1440) - (b.at ?? 1440) || (a.order || 0) - (b.order || 0));
export const taken = (date, id) => S.get('supplog', `${date}|${id}`);
// what to call it on screen: your short name for it, if you gave one
export const shortOf = (s) => (S.get('supps', s.supp || s.id) || s).short || s.name;
// the day's checklist: the dailies due, plus anything ticked that day that has since been stopped or changed
export function dueOn(date) {
  const wd = C.parseIso(date).getDay();
  const due = active().filter((s) => (!s.some && (!s.days?.length || s.days.includes(wd))) || taken(date, s.id));
  const gone = F.suppsOn(date).filter((l) => !due.some((s) => s.id === l.supp)).map((l) => ({ ...l, id: l.supp }));
  return [...due, ...gone];
}
// what one tap ticks off (the widget's button): the dailies alone
export const dailiesOn = (date) => dueOn(date).filter((s) => !s.some);
export const isDaily = (l) => !(S.get('supps', l.supp) || l).some;
// Logs every daily due that isn't logged yet, each as an entry of its own; the ones already there keep their time.
// One time for all of them, or (s) => time. → undo, or null when there was nothing left to log
export async function takeAll(date, min = F.nowMin()) {
  const list = dailiesOn(date).filter((s) => !taken(date, s.id)), at = typeof min === 'function' ? min : () => min;
  for (const s of list) await toggle(date, s.id, at(s));
  return list.length ? () => S.delMany('supplog', list.map((s) => `${date}|${s.id}`)) : null;
}
// logged ones, moved to another time or day, or taken off. → undo
export async function moveTaken(ids, date, min) {
  const was = ids.map((id) => S.get('supplog', id)).filter(Boolean), now = was.map((l) => ({ ...l, id: `${date}|${l.supp}`, date, min: min(l) }));
  const under = now.map((l) => S.get('supplog', l.id)).filter((l) => l && !ids.includes(l.id)); // logged on that day too
  await S.delMany('supplog', ids); await S.putMany('supplog', now);
  return async () => { await S.delMany('supplog', now.map((l) => l.id)); await S.putMany('supplog', [...under, ...was]); };
}
export async function untake(ids) {
  const was = ids.map((id) => S.get('supplog', id)).filter(Boolean);
  await S.delMany('supplog', ids);
  return () => S.putMany('supplog', was);
}
export async function setSome(id, some) {
  const { some: _, ...s } = S.get('supps', id);
  return S.put('supps', some ? { ...s, some: true } : s);
}
// everything saved before the two were told apart was a daily; a pre-workout with no days of its own isn't one
export async function sortSaved() {
  if (S.settings.suppsSorted) return;
  for (const s of S.data.supps.filter((y) => !y.some && !y.days?.length && /pre[- ]?work ?out/i.test(`${y.name} ${y.short || ''}`))) await setSome(s.id, true);
  await S.saveSettings({ suppsSorted: true });
}
export async function toggle(date, id, min = F.nowMin()) {
  const l = taken(date, id);
  if (l) return S.del('supplog', l.id);
  const s = S.get('supps', id);
  return S.put('supplog', { id: `${date}|${id}`, date, min, supp: id, name: s.name, dose: s.dose || '', n: { ...s.n }, ...(s.per100 ? { per100: s.per100 } : {}), ...(s.some ? { some: true } : {}) });
}

// ---- doses saved wrong by builds up to 17, put right once when the app opens
// Pills listed online per pill were scaled down as if per 100 g: scale them back. Ones saved as "100 g", because no
// dose was given, can't be worked out from here: their numbers are set aside (per100) and count for nothing until
// you give the calories in one dose, which every label has. Numbers that are already sensible are left alone.
const times = (n, k) => Object.fromEntries(F.NUTS.map((x) => [x, Number(((n?.[x] || 0) * k).toFixed(2))]));
export function mend(rec) {
  const { per100, ...rest } = rec, product = labelFor({ ...rec, brand: rec.brand || S.get('supps', rec.supp)?.brand, n: per100 || rec.n });
  if (product) return { ...rest, dose: `1 ${product.l}`, n: { ...F.zero(), ...product.n } };
  if (per100) return null;
  const oil = /soft ?gel|capsule|tablet|fish oil|krill oil|omega/i.test(`${rec.name} ${rec.dose}`);
  // (no softgel has hundreds of calories, whatever its dose says; and one with a few is already one softgel)
  if (/^100 g$/.test(rec.dose || '') || (oil && /\(100 g\)$/.test(rec.dose || '')) || (rec.n?.kcal > 300 && oil)) return oil && rec.n.kcal > 0 && rec.n.kcal <= 60 ? { ...rec, dose: '1 serving' } : { ...rec, dose: '', per100: rec.n, n: F.zero() };
  const m = /^([\d.]+) (.+) \(([\d.]+) g\)$/.exec(rec.dose || ''), g = m ? Number(m[3]) / Number(m[1]) : 0;
  // its weight was typed over: a multivitamin with about 1% of everything came from a 1 g listing
  if (!(g > 0)) return /multi|one a day/i.test(rec.name) && F.perPill(times(rec.n, 100), 1) ? { ...rec, n: times(rec.n, 100) } : null;
  const raw = times(rec.n, 100 / g / Number(m[1])); // back to what was listed
  return F.perPill(raw, g) ? { ...rec, dose: `${m[1]} ${m[2]}`, n: times(rec.n, 100 / g) } : null;
}
// the same pills logged as food: → the entry measured by the pill, or null when it's fine as it is
export function mendEntry(e) {
  if (!/^(off|fdc):/.test(e.food?.ref || '')) return null;
  const food = settle(e.food);
  if (food === e.food || food.ask) return null;
  const was = F.unitOf(e.food, e.u), one = e.food.sv?.[0]?.g || 100;
  // three servings are three pills; a weight is turned into pills by what the listing said one weighs
  return { ...e, food: F.bare(food), qty: e.food.sv?.some((s) => s.l === was.u) ? e.qty : Math.max(1, Math.round((e.qty * was.g) / one)), u: food.sv[0].l };
}
export async function mendSaved() {
  if (S.settings.dosesFixed) return;
  await S.putMany('supplog', S.data.supplog.map(mend).filter(Boolean)); // first, while its supplement still has the brand it matched on
  await S.putMany('supps', S.data.supps.map(mend).filter(Boolean));
  await S.putMany('foodlog', S.data.foodlog.map(mendEntry).filter(Boolean));
  await S.putMany('foods', S.data.foods.filter((f) => /^(off|fdc):/.test(f.ref || '')).map((f) => { const x = settle(f); return x === f || x.ask ? null : x; }).filter(Boolean));
  await S.saveSettings({ dosesFixed: true });
}
// the calories in one dose settle how much of the 100 g that is; days already ticked follow
export async function setDose(id, kcal) {
  const s = S.get('supps', id), k = kcal / s.per100.kcal;
  const fix = ({ per100, ...r }) => ({ ...r, dose: '1 serving', n: times(per100, k) });
  await S.putMany('supplog', S.data.supplog.filter((l) => l.supp === id && l.per100).map(fix));
  return S.put('supps', fix(s));
}

// ---- caffeine
// everything with caffeine on a day: [{ min, mg, name, id? }] (id when it's a food entry you can edit)
export function caffeineOn(date) {
  return [
    ...F.onDay(date).map((e) => ({ min: e.min, mg: F.nutrition(e).caf, name: F.nameOf(e.food), id: e.id })),
    ...F.suppsOn(date).map((l) => ({ min: l.min, mg: l.n.caf || 0, name: shortOf(l) })),
  ].filter((x) => x.mg >= 1).sort((a, b) => a.min - b.min);
}
// Still in you at a time (minutes since midnight of `date`, can run past 1440), halving every 5 hours, which is
// typical; people range from about 2 to 10. Yesterday's counts too.
export const HALF_LIFE_H = 5;
export function caffeineLeft(date, at, list = caffeineOn(date)) {
  const all = [...caffeineOn(C.addDays(date, -1)).map((x) => ({ ...x, min: x.min - 1440 })), ...list];
  return all.filter((x) => x.min <= at).reduce((a, x) => a + x.mg * 0.5 ** ((at - x.min) / 60 / HALF_LIFE_H), 0);
}
// Where okay ends. A day: 400 mg, the amount the FDA and EFSA don't tie to harm in healthy adults, with the last
// quarter (300 to 400) as the upper limit: still fine, but close. Bedtime: in a
// crossover trial (Gardiner 2025, Sleep 48:4) 100 mg four hours before bed didn't change sleep and 400 mg twelve
// hours before did. At a five hour half-life those leave 57 and 76 mg, so up to 50 is okay and past 75 is too much.
export const cafLines = () => { const bed = S.settings.cafBed || 50; const day = S.settings.cafLimit || 400; return { day, dayNear: day * 0.75, bed, bedMax: bed * 1.5 }; };
// bedtime in minutes since midnight of the day it ends; one past midnight runs over 1440
export const bedMin = () => { const m = /^(\d+):(\d+)/.exec(S.settings.bedtime || '23:00'), b = Number(m[1]) * 60 + Number(m[2]); return b < 720 ? b + 1440 : b; };
export const planCaf = (date) => F.planOn(date).map((e) => ({ min: e.min, mg: F.nutrition(e).caf })).filter((x) => x.mg >= 1);
// It halves for ever and never reaches zero, so under this it counts as gone: about what a cup of decaf has (2 to 15 mg)
export const CAF_GONE = 10;
// A day's caffeine judged: { mg, left, bed, day, night, room, clear, now, gone }. `day` and `night` are 'ok', 'near' or 'over';
// `room` is what you could still have at `now` and be okay at bedtime; `clear` is when you're down to okay;
// `now` is what's in you at `now`, and `gone` when that's under CAF_GONE (null when it already is).
export function cafCheck(date, { now = null, list = caffeineOn(date) } = {}) {
  const l = cafLines(), bed = bedMin(), mg = list.reduce((a, x) => a + x.mg, 0), left = caffeineLeft(date, bed, list);
  const room = now == null || now >= bed ? null : Math.max(0, Math.min(l.day - mg, (l.bed - left) / 0.5 ** ((bed - now) / 60 / HALF_LIFE_H)));
  const from = Math.max(now ?? 0, ...list.map((x) => x.min)), last = now == null ? 0 : caffeineLeft(date, from, list);
  return { now: now == null ? null : caffeineLeft(date, now, list), gone: last >= CAF_GONE ? from + Math.log2(last / CAF_GONE) * HALF_LIFE_H * 60 : null, mg, left, bed, day: mg > l.day ? 'over' : mg >= l.dayNear ? 'near' : 'ok', night: left > l.bedMax ? 'over' : left > l.bed ? 'near' : 'ok', room, clear: left > l.bed ? bed + Math.log2(left / l.bed) * HALF_LIFE_H * 60 : null };
}
// Typical amounts; your own can differ a lot, so what you logged before comes first.
const DRINKS = [['Coffee', 'cup (8 oz)', 95], ['Cold brew', 'glass (16 oz)', 200], ['Espresso', 'shot', 63], ['Energy drink', 'can', 160], ['Black tea', 'cup', 47], ['Cola', 'can', 34]];
export const drink = (name, mg, u = 'serving') => ({ ref: 'caf:' + `${name}|${mg}`.toLowerCase(), name, brand: '', base: 1, n: { ...F.zero(), caf: mg }, sv: [{ l: u, g: 1 }] });
export function drinks() {
  const mine = F.latest(200).filter((f) => f.n.caf >= 1).slice(0, 6), have = new Set(mine.map(F.keyOf));
  return [...mine, ...DRINKS.map(([l, u, mg]) => drink(l, mg, u)).filter((f) => !have.has(f.ref))].slice(0, 8);
}

// A food or product, in an amount, kept as a daily (or as one you take sometimes).
export async function addDaily(food, amt, some = false) {
  const n = F.nutrition({ food, ...amt });
  const rec = { id: S.uid(), name: food.name, short: F.nameOf(food) === food.name ? '' : F.nameOf(food), brand: food.brand || '', dose: F.amountText({ food, ...amt }), n: Object.fromEntries(F.NUTS.map((k) => [k, Number((n[k] || 0).toFixed(2))])), days: [], at: null, order: Date.now(), ...(some ? { some: true } : {}) };
  await S.put('supps', rec);
  return rec;
}

// ---- finding them. Common ones ship with the app, at a usual dose, so they're found offline; the label on yours wins.
// [name, other words, one serving, what's in it]
const COMMON = [
  ['Creatine monohydrate', 'creapure', '5 g', {}], ['Multivitamin', 'multi mens womens daily vitamin', 'serving', { va: 900, vc: 90, vd: 25, ve: 15, vk: 80, b6: 2, fo: 400, b12: 6, zn: 11, mg: 50, ca: 200, b1: 1.2, b2: 1.3, b3: 16, b5: 5, b7: 30, iod: 150, se: 55, cu: 0.9, mn: 2.3, cr: 35 }],
  ['Vitamin D3, 1000 IU', 'd cholecalciferol 25 mcg', 'softgel', { vd: 25 }], ['Vitamin D3, 2000 IU', 'd cholecalciferol 50 mcg', 'softgel', { vd: 50 }], ['Vitamin D3, 5000 IU', 'd cholecalciferol 125 mcg', 'softgel', { vd: 125 }],
  ['Vitamin D3 + K2', 'd k mk7 mk-7 5000 iu', 'softgel', { vd: 125, vk: 100 }], ['Vitamin K2 (MK-7)', 'k mk7', 'capsule', { vk: 100 }],
  ['Vitamin C, 500 mg', 'ascorbic acid', 'tablet', { vc: 500 }], ['Vitamin C, 1000 mg', 'ascorbic acid', 'tablet', { vc: 1000 }], ['Vitamin E, 400 IU', 'tocopherol', 'softgel', { ve: 180 }], ['Vitamin A', 'retinol', 'softgel', { va: 2400 }],
  ['Vitamin B12, 1000 mcg', 'b cobalamin methylcobalamin', 'tablet', { b12: 1000 }], ['Vitamin B6', 'b pyridoxine p5p', 'capsule', { b6: 50 }], ['B-complex', 'vitamin b', 'capsule', { b1: 50, b2: 50, b3: 50, b5: 50, b6: 50, b7: 50, fo: 400, b12: 50 }], ['Folate', 'folic acid methylfolate', 'tablet', { fo: 680 }], ['Biotin', 'vitamin b7', 'capsule', { b7: 5000 }], ['Niacin', 'vitamin b3', 'tablet', { b3: 500 }],
  ['Magnesium glycinate', 'bisglycinate', 'serving', { mg: 200 }], ['Magnesium citrate', '', 'serving', { mg: 200 }], ['Magnesium oxide', '', 'tablet', { mg: 400 }], ['Magnesium L-threonate', 'magtein', 'serving', { mg: 144 }], ['Zinc', 'picolinate gluconate', 'capsule', { zn: 15 }], ['ZMA', 'zinc magnesium', 'serving', { zn: 30, mg: 450, b6: 10 }],
  ['Iron', 'ferrous bisglycinate', 'capsule', { fe: 25 }], ['Calcium', 'carbonate citrate', 'tablet', { ca: 600 }], ['Calcium + vitamin D3', '', 'tablet', { ca: 600, vd: 20 }], ['Potassium', 'citrate gluconate', 'capsule', { k: 99 }], ['Selenium', '', 'capsule', { se: 200 }], ['Iodine', 'kelp', 'capsule', { iod: 150 }],
  ['Electrolytes', 'hydration sodium drink mix salt', 'packet', { na: 500, k: 200, mg: 60 }], ['Fish oil', 'omega 3 omega-3 epa dha', 'softgel', { kcal: 10, f: 1, o3: 300, epa: 180, dha: 120 }], ['Krill oil', 'omega 3', 'softgel', { kcal: 5, f: 0.5 }], ['Algae oil', 'omega 3 vegan dha', 'softgel', { kcal: 5, f: 0.5 }], ['Flaxseed oil', 'omega 3', 'softgel', { kcal: 10, f: 1 }], ['Cod liver oil', 'omega 3', 'tsp', { kcal: 40, f: 4.5, va: 250, vd: 10 }],
  ['Whey protein', 'shake isolate powder', 'scoop', { kcal: 120, p: 24, c: 3, f: 1.5, ca: 120, na: 130 }], ['Whey isolate', 'protein shake powder', 'scoop', { kcal: 110, p: 25, c: 1, f: 0.5, ca: 120, na: 130 }], ['Casein protein', 'shake powder', 'scoop', { kcal: 120, p: 24, c: 3, f: 1, ca: 600, na: 220 }], ['Plant protein', 'vegan pea soy shake powder', 'scoop', { kcal: 120, p: 21, c: 5, f: 2.5, na: 300, fe: 5 }], ['Collagen peptides', 'powder', 'scoop', { kcal: 70, p: 18 }], ['Mass gainer', 'shake powder', 'serving', { kcal: 650, p: 32, c: 120, f: 5 }],
  ['Pre-workout', 'preworkout stimulant energy', 'scoop', { caf: 200 }], ['Pre-workout, caffeine free', 'preworkout stim free pump nitric', 'scoop', {}], ['Caffeine, 100 mg', 'pill', 'tablet', { caf: 100 }], ['Caffeine, 200 mg', 'pill', 'tablet', { caf: 200 }], ['L-theanine', '', 'capsule', {}], ['Green tea extract', 'egcg', 'capsule', { caf: 25 }],
  ['L-citrulline', 'malate pump', 'serving', {}], ['Beta-alanine', '', 'serving', {}], ['BCAA', 'amino acids branched chain', 'scoop', {}], ['EAA', 'essential amino acids', 'scoop', {}], ['L-glutamine', '', 'serving', {}], ['L-carnitine', '', 'serving', {}], ['Taurine', '', 'serving', {}], ['HMB', '', 'serving', {}], ['Glycine', '', 'serving', {}], ['L-tyrosine', '', 'capsule', {}], ['NAC', 'n-acetyl cysteine', 'capsule', {}],
  ['Psyllium husk', 'fiber fibre powder', 'tbsp', { kcal: 30, c: 8, fi: 7 }], ['Psyllium husk capsules', 'fiber fibre', 'capsule', { fi: 0.4 }], ['Fiber supplement', 'fibre inulin gummies', 'serving', { kcal: 15, c: 4, fi: 3 }], ['Probiotic', 'gut lactobacillus', 'capsule', {}], ['Digestive enzymes', 'lactase', 'capsule', {}], ['Greens powder', 'super greens', 'scoop', { kcal: 40, c: 6, fi: 2, p: 2 }],
  ['Ashwagandha', 'ksm-66 withania', 'capsule', {}], ['Rhodiola', '', 'capsule', {}], ['Turmeric', 'curcumin', 'capsule', {}], ['CoQ10', 'ubiquinol coenzyme q10', 'softgel', {}], ['Melatonin', 'sleep', 'tablet', {}], ['Glucosamine + chondroitin', 'joint msm', 'serving', {}], ['Berberine', '', 'capsule', {}], ['Garlic extract', '', 'capsule', {}], ['Elderberry', '', 'serving', {}], ['Apple cider vinegar', 'acv gummies', 'serving', {}], ['Saw palmetto', '', 'softgel', {}], ['Tongkat ali', 'longjack', 'capsule', {}], ['Milk thistle', '', 'capsule', {}], ['Hyaluronic acid', '', 'capsule', {}], ['Shilajit', '', 'serving', {}], ["Lion's mane", 'mushroom', 'capsule', {}], ['Cordyceps', 'mushroom', 'capsule', {}],
];
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const rows = COMMON.map(([name, also, l, n]) => {
  // "5 g" is a weighed dose: it can be changed by the gram
  const g = /^([\d.]+) g$/.exec(l), base = g ? 100 : 1;
  return F.searchRow({ ref: 'sup:' + slug(name), name, brand: '', base, n: { ...F.zero(), ...n }, sv: g ? [{ l: 'serving', g: Number(g[1]) }] : [{ l, g: 1 }] }, also + ' supplement');
});
rows.push(...labelled().map(({ food, also }) => F.searchRow(food, also + ' supplement')));
export const searchCommon = (q, limit = 12) => F.rank(rows, q, limit);

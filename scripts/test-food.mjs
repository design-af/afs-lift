// Food logging: amounts, totals, targets, the buffer, filling a day, supplements, caffeine and lookups.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as S from '../src/store.js';
import * as C from '../src/calc.js';
import * as F from '../src/food.js';
import * as K from '../src/calories.js';
import * as L from '../src/foodplan.js';
import * as H from '../src/weights.js';
import * as B from '../src/scans.js';
import * as X from '../src/supps.js';
import * as N from '../src/foodprog.js';
import * as D from '../src/fooddb.js';
import { dosed } from '../src/labels.js';
import * as M from '../src/macrofactor.js';
import * as Q from '../src/foodask.js';

await S.openStore();
let n = 0;
const t = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error('FAIL', name); throw e; } };
const near = (a, b, tol = 0.5) => assert.ok(Math.abs(a - b) <= tol, `${a} is not near ${b}`);
const food = (id, kcal, p, c, f, sv = [], extra = {}) => ({ ref: 'my:' + id, name: id, brand: '', base: 100, n: { ...F.zero(), kcal, p, c, f, ...extra }, sv });
const day = '2026-03-10';

await t('amounts: weight, own measures, whole servings', () => {
  const egg = food('egg', 140, 12, 1, 10, [{ l: 'large', g: 50 }]);
  near(F.nutrition({ food: egg, qty: 2, u: 'large' }).kcal, 140);
  near(F.nutrition({ food: egg, qty: 1, u: 'oz' }).kcal, 39.7, 0.1);
  assert.equal(F.amountText({ food: egg, qty: 2, u: 'large' }), '2 large (100 g)');
});
await t('copy, move and undo', async () => {
  const [a] = await F.log([{ food: food('rice', 130, 3, 28, 0), qty: 200, u: 'g' }], day, 480);
  const undo = await F.transfer([a.id], '2026-03-11', 720, true);
  assert.equal(F.onDay(day).length, 0); assert.equal(F.onDay('2026-03-11')[0].min, 720);
  await undo();
  assert.equal(F.onDay(day)[0].min, 480); assert.equal(F.onDay('2026-03-11').length, 0);
  const undo2 = await F.transfer([a.id], '2026-03-11', null, false);
  assert.equal(F.onDay('2026-03-11')[0].min, 480); assert.equal(F.onDay(day).length, 1);
  await undo2();
  await (await F.remove([a.id]))(); assert.equal(F.onDay(day).length, 1);
});
await t('a mixed selection moves in time, each staying planned or eaten', async () => {
  const d = '2026-03-12', it = [{ food: food('rice', 130, 3, 28, 0), qty: 100, u: 'g' }], [a] = await F.log(it, d, 720), [b] = await F.log(it, d, 765, true);
  await S.put('foodlog', { ...b, sched: 'sx' });
  const undo = await F.transfer([a.id, b.id], d, (e) => e.min + 60, true, (e) => !!e.plan), e = (x) => S.get('foodlog', x.id);
  assert.deepEqual([e(a).min, !!e(a).plan, e(b).min, e(b).plan, e(b).sched], [780, false, 825, true, 'sx']);
  await undo(); assert.deepEqual([e(a).min, e(b).min], [720, 765]);
  await F.transfer([b.id], '2026-03-13', null, true, true); assert.equal(e(b).sched, undefined);
  await S.delMany('foodlog', [a.id, b.id]);
});
await t('targets keep the days before', async () => {
  await S.saveSettings({ foodTargets: [] });
  assert.equal(F.targetOn(day), null);
  await F.setTarget({ kcal: 2000, p: 150 }, '2026-03-01'); await F.setTarget({ kcal: 2400, p: 160 }, '2026-03-10');
  assert.equal(F.targetOn('2026-03-09').kcal, 2000); assert.equal(F.targetOn(day).kcal, 2400);
});
await t('recipes: per serving, by weight, and split back into ingredients', async () => {
  const r = { id: 'my:r', kind: 'recipe', name: 'bowl', serves: 2, weight: 400, items: [{ food: food('rice', 130, 3, 28, 0), qty: 200, u: 'g' }, { food: food('beans', 90, 6, 16, 0), qty: 200, u: 'g' }] };
  await S.put('foods', r);
  const f = F.asFood(r);
  near(F.nutrition({ food: f, qty: 1, u: 'serving' }).kcal, 220); near(F.nutrition({ food: f, qty: 100, u: 'g' }).kcal, 110);
  assert.deepEqual(F.explode({ food: f, qty: 1, u: 'serving' }).map((x) => x.qty), [100, 100]);
});
await t('buffer: the lower of app and watch, or whichever there is', () => {
  assert.equal(L.pickBuffer(300, 220).kcal, 220); assert.equal(L.pickBuffer(180, 220).kcal, 180);
  assert.equal(L.pickBuffer(300, null).kcal, 300); assert.equal(L.pickBuffer(null, 150).from, 'watch');
  assert.equal(L.pickBuffer(null, 0), null);
});
await t('buffer: a watch that only logged walking has no say, one that logged lifting does', async () => {
  const d = '2026-02-20', at = C.parseIso(d).getTime() + 17 * 3600e3, end = at + 3600e3, win = { start: at, end };
  await S.saveSettings({ hcCalories: true });
  await S.put('records', { id: 'bk', measureId: 'bodyweight', date: d, value: 90 });
  await S.putMany('sets', Array.from({ length: 20 }, (_, i) => ({ id: 'bk' + i, exerciseId: 'x', date: d, kg: 60, reps: 10, done: true, at: at + i * 170e3 })));
  await S.put('notes', { id: 'w|' + d, start: at, end, watch: { active: 45, total: 135, at: 1 } }); // from before the watch had to log lifting
  const app = K.estimate(d).active; assert.ok(app > 150);
  assert.equal(L.buffer(d).kcal, app);
  const read = async (sessions) => { K.askAgain(); await S.put('notes', { id: 'w|' + d, start: at, end }); return K.refreshWatch(d, async () => ({ active: 45, total: 300, sources: ['s'], ...(sessions ? { sessions } : {}) })); };
  assert.equal((await read()).seen, null); assert.equal(L.buffer(d).kcal, app); // not allowed to look
  const s = (type, o = {}) => ({ type, start: at, end, source: 'watch', active: 45, ...o });
  await read([s(79)]); assert.equal(L.buffer(d).kcal, app); assert.equal(K.moveName(K.watchKept(d).seen), 'walking');
  await read([s(70, { active: 120 })]); assert.equal(L.buffer(d).kcal, 120); assert.equal(L.buffer(d).from, 'watch');
  assert.equal((await read([s(70, { total: 230 })])).lift, 140); // total less an hour at rest beats the steps
  assert.equal((await read([s(70, { active: 900 })])).lift, 900); assert.equal(L.buffer(d).kcal, app); // still the lower
  assert.equal(K.liftKcal([s(70, { active: 50, end: at + 10 * 6e4 })], win, 90), null); // a sliver of it
  assert.equal(K.liftKcal([s(70, { active: 200 }), s(81, { active: 190, source: 'copy', end: end - 6e5 })], win, 90), 200);
  // an old reading is asked for again, however old the workout
  K.askAgain(); await S.put('notes', { id: 'w|' + d, start: at, end, watch: { active: 45, at: 1 } });
  assert.equal((await K.refreshWatch(d, async () => ({ active: 45, sessions: [s(70, { active: 130 })] }))).lift, 130);
  await S.saveSettings({ hcCalories: false });
});
await t('maintenance from logs: steady, losing, and not enough yet', () => {
  const days = (k, kcal) => Array.from({ length: k }, (_, i) => ({ date: C.addDays('2026-02-01', i), kcal }));
  const w = (per) => Array.from({ length: 10 }, (_, i) => ({ date: C.addDays('2026-02-01', i * 3), kg: 80 + per * i * 3 }));
  assert.equal(L.expenditureFrom(days(20, 2500), w(0)).kcal, 2500);
  near(L.expenditureFrom(days(20, 2000), w(-0.05)).kcal, 2385, 6); // losing 0.05 kg a day = 385 kcal
  assert.equal(L.expenditureFrom(days(13, 2000), w(0)).ready, false);
  assert.equal(L.expenditureFrom(days(20, 2000), w(0).slice(0, 4)).ready, false);
  assert.equal(L.expenditureFrom([], []).ready, false);
});
await t('days that were never logged, or only partly, are not averaged as low days', async () => {
  const today = '2026-06-30';
  for (let i = 1; i <= 27; i++) {
    const d = C.addDays(today, -i);
    if (i % 5) await F.log([{ food: food('meal', 100, 10, 10, 2), qty: i === 1 ? 300 : 2200, u: 'g' }], d, 700); // every fifth day skipped
    if (i % 3 === 0) await S.put('records', { id: 'bw' + i, measureId: 'bodyweight', date: d, value: 80 });
  }
  await F.log([{ food: X.drink('coffee', 95), qty: 1, u: 'serving' }], C.addDays(today, -5), 480); // caffeine alone isn't a logged day
  await S.saveSettings({ foodDays: { [C.addDays(today, -1)]: 'part' } });
  const e = L.expenditure(today);
  assert.equal(e.ready, true); assert.equal(e.kcal, 2200); assert.equal(e.days, 21);
});
await t('targets add up, and a hard cut is held back', () => {
  const g = L.generate({ burn: 2600, kg: 80, rate: -0.5, protein: 2, fat: 0.3 });
  near(g.kcal, 2160, 5); assert.equal(g.p, 160); near(4 * g.p + 4 * g.c + 9 * g.f, g.kcal, 8); assert.equal(g.notes.length, 0);
  const h = L.generate({ burn: 1900, kg: 120, rate: -0.75, protein: 2, fat: 0.3 });
  assert.equal(h.kcal, 1500); assert.ok(h.notes.length >= 1);
  const low = L.generate({ burn: 1400, kg: 60, rate: -0.5, protein: 1.8, fat: 0.3 });
  assert.equal(low.kcal, 1400); // never above maintenance because of the floor
});
const st = [
  { food: food('chicken', 165, 31, 0, 3.6), qty: 150, u: 'g', max: 2 }, { food: food('rice', 130, 2.7, 28, 0.3), qty: 200, u: 'g', max: 2 },
  { food: food('shake', 400, 80, 8, 5, [{ l: 'scoop', g: 30 }]), qty: 1, u: 'scoop', max: 2 }, { food: food('oil', 884, 0, 0, 100, [{ l: 'tbsp', g: 14 }]), qty: 1, u: 'tbsp', max: 2 },
  { food: food('oats', 380, 13, 67, 7), qty: 50, u: 'g', max: 2 }, { food: food('banana', 89, 1.1, 23, 0.3, [{ l: 'medium', g: 118 }]), qty: 1, u: 'medium', max: 2 },
];
await t('fill: hits calories and protein without going over, whole units for counted foods', () => {
  const rem = { kcal: 800, p: 65, c: 90, f: 18 }, plans = L.fill(rem, st);
  assert.ok(plans.length >= 2);
  near(plans[0].n.kcal, 800, 80); assert.ok(plans[0].n.p >= 58, String(plans[0].n.p));
  for (const p of plans) { assert.ok(p.n.kcal <= 800 * 1.03 + 25); for (const i of p.items) if (i.u === 'scoop' || i.u === 'medium') assert.equal(i.qty % 1, 0); }
  assert.notDeepEqual(plans[0].items.map((x) => x.food.name), plans[1].items.map((x) => x.food.name));
  assert.deepEqual(L.fill({ kcal: 30, p: 40 }, st), []); assert.deepEqual(L.fill(rem, []), []);
  const lean = L.fill({ p: 48 }, st)[0]; assert.ok(lean.n.p >= 40); // a protein target alone works too
});
await t('fill stays quick with a full cupboard', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ ...st[i % 6], food: { ...st[i % 6].food, ref: 'my:x' + i, name: 'x' + i } }));
  const t0 = performance.now(); L.fill({ kcal: 1800, p: 150, c: 180, f: 55 }, many);
  const ms = performance.now() - t0; console.log(`  30 staples: ${Math.round(ms)} ms`); assert.ok(ms < 1500, `${ms} ms`);
});
await t('picked foods: servings, the same food twice, and the rest filled around them untouched', async () => {
  const d = '2026-09-09', egg = food('egg', 143, 12.6, 0.7, 9.5, [{ l: 'large', g: 50 }]), rice = st[1].food, shake = st[2].food;
  let e = L.pick(egg, { qty: 3, u: 'large' }); assert.equal(L.servingsOf(e), 3);
  e = L.servings(e, 2.5); assert.equal(e.qty, 2.5); near(F.nutrition(e).kcal, 178.75, 0.1);
  assert.equal(L.servingsOf(L.pick(egg, { qty: 100, u: 'g' })), 2); // two eggs by weight
  assert.deepEqual([L.pick(egg, { qty: 130, u: 'g' }).qty, L.servingsOf(L.pick(egg, { qty: 130, u: 'g' }))], [130, 1]); // an odd weight is its own serving
  assert.equal(L.servings(L.pick(rice, { qty: 150, u: 'g' }), 2).qty, 300);
  const two = L.pickAdd(L.pickAdd([], egg, { qty: 1, u: 'large' }), egg, { qty: 100, u: 'g' }); assert.equal(two.length, 1); assert.equal(L.servingsOf(two[0]), 3);
  const was = S.settings.foodTargets;
  await S.saveSettings({ foodTargets: [{ from: '2026-09-01', kcal: 2000, p: 150, c: 200, f: 65 }] });
  for (const s of st) await L.setStaple(s.food, { qty: s.qty, u: s.u, max: s.max });
  const picks = [L.pick(shake, { qty: 1, u: 'scoop' }), L.pick(rice, { qty: 300, u: 'g' })], own = F.sum(picks), r = L.around(d, picks);
  near(r.rem.kcal, 2000 - own.kcal, 0.01); assert.ok(r.plans.length >= 1);
  for (const p of r.plans) { assert.ok(p.items.every((i) => ![shake.ref, rice.ref].includes(i.food.ref))); assert.ok(p.n.kcal + own.kcal <= 2000 * 1.03 + 25); }
  assert.notDeepEqual(r.plans, L.around(d, []).plans);
  assert.deepEqual(L.around(d, [L.pick(rice, { qty: 2000, u: 'g' })]).plans, []); // nothing on top of a full day
  // the serving to start with: the usual one, less when it won't fit, more when protein is behind or it finishes the day
  const x = (f, rem) => L.servingsOf(L.suggest(f, rem)), chicken = st[0].food;
  assert.equal(x(chicken, { kcal: 2000, p: 100, c: 200, f: 60 }), 1);
  assert.equal(x(chicken, { kcal: 800, p: 110, c: 40, f: 25 }), 1.5);
  assert.equal(x(rice, { kcal: 140, p: 5, c: 30, f: 5 }), 0.5);
  assert.equal(x(rice, { kcal: 520, p: 10, c: 110, f: 10 }), 2);
  assert.equal(L.servingsOf(L.suggest(chicken, null)), 1);
  const rem = { kcal: 600, p: 60, c: 60, f: 15 }, nx = L.next(st, rem);
  assert.ok(nx.length >= 3 && ['chicken', 'shake'].includes(nx[0].food.name), nx.map((e) => e.food.name).join());
  assert.ok(nx.every((e) => F.nutrition(e).kcal <= 643)); assert.deepEqual(L.next(st, { kcal: 20, p: 40 }), []);
  assert.equal(L.servingsOf(L.next([{ food: chicken, max: 1 }], { kcal: 800, p: 110, c: 40, f: 25 })[0]), 1); // what's left of a staple's limit holds
  for (const s of st) await L.setStaple(s.food, null);
  await S.saveSettings({ foodTargets: was });
});
await t('staples: used up through the day, out of stock left out, favourites kept', async () => {
  const f = food('yogurt', 60, 10, 4, 0), d = '2026-04-01';
  await L.setStaple(f, { qty: 170, u: 'g', max: 2 });
  await F.log([{ food: f, qty: 170, u: 'g' }], d, 500);
  near(L.available(d)[0].max, 1, 0.01);
  await F.log([{ food: f, qty: 170, u: 'g' }], d, 900); assert.equal(L.available(d).length, 0);
  await F.toggleFav(f); await F.toggleFav(f); assert.ok(S.get('foods', f.ref).stock);
  await L.setStaple(f, { out: true }); assert.equal(L.available('2026-04-02').length, 0);
  await L.setStaple(f, null); assert.equal(S.get('foods', f.ref), undefined);
});
await t('supplements count toward the day, on their days, and keep history when changed', async () => {
  const d = '2026-04-06'; // a Monday
  await S.put('supps', { id: 's1', name: 'Multi', n: { ...F.zero(), vd: 25, kcal: 10 }, days: [] });
  await S.put('supps', { id: 's2', name: 'Pre', n: { ...F.zero(), caf: 150 }, days: [2] });
  assert.deepEqual(X.dueOn(d).map((s) => s.id), ['s1']); assert.equal(X.dueOn('2026-04-07').length, 2);
  await X.toggle(d, 's1', 480); assert.equal(F.dayTotal(d).vd, 25); assert.equal(F.logged(d), false);
  await S.put('supps', { ...S.get('supps', 's1'), n: { ...F.zero(), vd: 50 }, off: true });
  assert.equal(F.dayTotal(d).vd, 25); assert.equal(X.dueOn(d).length, 1); assert.equal(X.dueOn('2026-04-08').length, 0);
  await X.toggle(d, 's1'); assert.equal(F.dayTotal(d).vd, 0);
});
await t('caffeine: from drinks and supplements, halving every five hours', async () => {
  const d = '2026-04-07';
  await F.log([{ food: X.drink('Coffee', 100), qty: 2, u: 'serving' }], d, 480); await X.toggle(d, 's2', 780);
  assert.deepEqual(X.caffeineOn(d).map((x) => x.mg), [200, 150]);
  near(X.caffeineLeft(d, 780), 250); near(X.caffeineLeft(d, 1080), 125); near(X.caffeineLeft('2026-04-08', 480), 250 * 0.5 ** 3.8, 1);
});
await t('on target is within 5% either way, and past it for protein and fiber', () => {
  for (const [k, v, g, x] of [['kcal', 1900, 2000, true], ['kcal', 1899, 2000, false], ['kcal', 2100, 2000, true], ['kcal', 2101, 2000, false], ['p', 152, 160, true], ['p', 151, 160, false], ['p', 240, 160, true], ['fi', 60, 28, true], ['c', 211, 200, false], ['f', 63, 60, true], ['f', 5, 0, false], ['p', 5, null, false]]) assert.equal(F.hit(k, v, g), x, `${k} ${v}/${g}`);
});
await t('caffeine: what is in you now, and when it is gone', () => {
  const now = 600, one = (list) => X.cafCheck('2026-07-01', { list, now });
  assert.deepEqual([one([]).now, one([]).gone], [0, null]);
  let c = one([{ min: 300, mg: 160 }]); near(c.now, 80); near(c.gone, 600 + 900); // 80, 40, 20, 10: three half-lives, past midnight
  c = one([{ min: 600, mg: 9 }]); near(c.now, 9); assert.equal(c.gone, null);
  c = one([{ min: 900, mg: 40 }]); assert.equal(c.now, 0); near(c.gone, 1500); // still to come
  assert.equal(X.cafCheck('2026-07-01', { list: [{ min: 300, mg: 160 }] }).now, null);
});
await t('caffeine: okay or too much, for the day and at bedtime', async () => {
  const d = '2026-05-05', at = (h, mg, day = d) => F.log([{ food: X.drink(`Cup ${mg}`, mg), qty: 1, u: 'serving' }], day, h * 60);
  let c = X.cafCheck(d, { now: 18 * 60 }); assert.deepEqual([c.mg, c.day, c.night, c.clear], [0, 'ok', 'ok', null]); near(c.room, 100); // 11 PM is one half-life away
  // the two doses the bedtime line comes from: 100 mg four hours before bed, 400 mg twelve hours before
  await at(19, 100); c = X.cafCheck(d); near(c.left, 57.4, 0.1); assert.equal(c.night, 'near'); near(c.clear, 1440 - 60 + 60, 1.5);
  const e = '2026-05-08'; await at(11, 400, e); c = X.cafCheck(e, { now: 12 * 60 }); near(c.left, 75.8, 0.1); assert.deepEqual([c.day, c.night, c.room], ['near', 'over', 0]); // 400 is still the upper limit, not too much
  await at(6, 10, e); assert.equal(X.cafCheck(e).day, 'over');
  await S.saveSettings({ cafLimit: 500, cafBed: 90 }); c = X.cafCheck(e); assert.deepEqual([c.day, c.night], ['near', 'ok']);
  await S.saveSettings({ cafLimit: 0, cafBed: 0 });
  const day = (mg) => X.cafCheck('2026-06-01', { list: [{ min: 400, mg }] }).day;
  assert.deepEqual([299, 300, 400, 401].map(day), ['ok', 'near', 'near', 'over']);
  // a bedtime past midnight belongs to the day before it
  await S.saveSettings({ cafLimit: 0, cafBed: 0, bedtime: '00:30' }); assert.equal(X.bedMin(), 1470);
  assert.equal(X.cafCheck(e, { now: 1475 }).room, null);
  await S.saveSettings({ bedtime: '23:00' });
});
await t('common foods carry vitamins, minerals and caffeine', async () => {
  const rows = JSON.parse((await import('node:fs')).readFileSync('src/data/foods.json')).map(D.toRow);
  const by = (id) => rows.find((r) => r.food.ref === 'sr:' + id).food;
  near(by('14209').n.caf, 40, 0); near(by('09040').n.k, 358, 0); near(by('09040').n.vc, 8.7, 0.1); near(by('01123').n.vd, 2, 0.1);
  assert.equal(F.rank(rows, 'banana', 1)[0].name, 'Banana'); assert.equal(F.rank(rows, 'egg', 1)[0].name, 'Egg, whole');
});
await t('lookups: Open Food Facts, USDA brands and described meals', () => {
  const o = D.fromOff({ code: '0012', product_name: 'Bar', brands: 'Acme, Other', serving_quantity: 40, nutriments: { 'energy-kcal_100g': 400, proteins_100g: 50, carbohydrates_100g: 30, fat_100g: 10, sodium_100g: 0.5, caffeine_100g: 0.032 } });
  assert.equal(o.brand, 'Acme'); near(o.n.na, 500); near(o.n.caf, 32); near(F.nutrition({ food: o, qty: 1, u: 'serving' }).kcal, 160);
  assert.equal(D.fromOff({ code: '1', product_name: 'x', nutriments: {} }), null);
  const u = D.fromFdc({ fdcId: 9, description: 'PROTEIN CHIPS', brandOwner: 'ACME', servingSize: 32, servingSizeUnit: 'g', householdServingFullText: '20 chips', foodNutrients: [{ nutrientId: 1008, value: 440 }, { nutrientId: 1003, value: 60 }] });
  assert.equal(u.name, 'Protein Chips'); near(F.nutrition({ food: u, qty: 20, u: 'chips' }).kcal, 140.8);
  const x = D.fromDescribed({ name: 'Eggs', measure: 'egg', count: 2, grams: 100, kcal: 143, protein: 12.6, carbs: 0.7, fat: 9.5 });
  near(F.nutrition(x).kcal, 143); assert.equal(x.u, 'egg');
  assert.equal(F.normCode('0012345'), F.normCode('12345'));
});
await t('USDA lists: older nutrient numbers, survey codes, energy under another method, measures', () => {
  const nut = (o) => Object.entries(o).map(([number, amount]) => ({ number, amount }));
  const s = D.fromAbridged({ fdcId: 5, foodCode: 27510220, dataType: 'Survey (FNDDS)', description: 'Cheeseburger, NFS', foodNutrients: nut({ 208: 262, 203: 14.2, 204: 13.1, 205: 21.5, 291: 1.1, 307: 480, 301: 95 }) });
  assert.equal(s.name, 'Cheeseburger'); assert.equal(s.fc, '27510220'); assert.equal(s.ref, 'fdc:5'); near(s.n.kcal, 262); near(s.n.ca, 95); near(s.n.na, 480);
  const f = D.fromAbridged({ fdcId: 6, description: 'Beans, dry', foodNutrients: nut({ 957: 340, 958: 335, 203: 22, 204: 1.5, '205.2': 60, '269.3': 2 }) });
  near(f.n.kcal, 335); near(f.n.c, 60); near(f.n.su, 2);
  assert.equal(D.fromAbridged({ fdcId: 7, description: 'Salt sample', foodNutrients: nut({ 303: 1 }) }), null);
  assert.deepEqual(D.measures([{ portionDescription: 'Quantity not specified', gramWeight: 90, sequenceNumber: 9 }, { portionDescription: '1 cup, sliced', gramWeight: 150, sequenceNumber: 2 }, { amount: 2, measureUnit: { name: 'tablespoon' }, gramWeight: 32, sequenceNumber: 1 }, { amount: 1, measureUnit: { name: 'undetermined' }, modifier: '10205', gramWeight: 5 }]), [{ l: 'tbsp', g: 16, q: 2 }, { l: 'cup, sliced', g: 150 }]);
});
await t('search: typos and word order, brands told from foods', async () => {
  await D.loadCommon();
  const first = (q) => D.searchCommon(D.respelled(q) || q, 1)[0]?.name || '';
  for (const [q, re] of [['chiken breast', /^Chicken breast/], ['brocoli', /^Broccoli/], ['bananna', /^Banana/], ['yougrt greek', /^Greek yogurt/], ['breast chicken', /^Chicken breast/], ['avacado', /^Avocado/], ['blueberies', /^Blueberries/]]) assert.match(first(q), re, q);
  for (const q of ['chicken', 'chick', 'rice', 'egg']) assert.equal(D.respelled(q), null, q);
  const brand = (name, b) => ({ name, brand: b });
  assert.equal(D.typedBrand('chobani vanilla', [brand('Greek Yogurt', 'Chobani')]), true);
  assert.equal(D.typedBrand('chicken', [brand('Tuna', 'Chicken of the Sea')]), false);
  assert.equal(F.slips('chiken', 'chicken'), 1); assert.equal(F.slips('yougrt', 'yogurt'), 1);
});
await t('fits what\'s left: usual portion within calories, carbs and fat; protein first while it\'s short', () => {
  const l = [food('rice', 130, 2.7, 28, 0.3), food('chicken', 165, 31, 0, 3.6), food('butter', 717, 1, 0, 81), food('nuts', 600, 20, 20, 55)].map((f, i) => ({ ...f, ref: 'fit:' + i }));
  const names = (left) => F.fitting(l, left, 700).map((f) => f.name);
  assert.deepEqual(names({ kcal: 400, p: 50, c: 60, f: 10 }), ['chicken', 'rice']);
  assert.deepEqual(names({ kcal: 150, p: 0, c: 60, f: 10 }), ['rice']);
  assert.deepEqual(names({ kcal: 0, p: 20, c: 60, f: 10 }), []);
});
await t('best fit for a search: how well it matches counts with the protein, and asked-for kinds are understood', () => {
  const l = [['Egg, whole', 143, 12.6, 0.7, 9.5, 24], ['Egg, white, dried', 382, 81, 8, 0, 12], ['Egg, whole, cooked, fried', 196, 13.6, 0.8, 14.8, 12], ['Salad dressing, egg', 300, 1, 5, 9, 14]].map(([n, k, p, c, f, s], i) => ({ food: { ...food(n, k, p, c, f), ref: 'bf:' + i }, s }));
  const got = F.bestFit(l, { kcal: 1000, p: 100, c: 100, f: 40 }, 700, 'egg').map((f) => f.name);
  assert.deepEqual(got.slice(0, 2), ['Egg, whole', 'Egg, whole, cooked, fried']); assert.equal(got.length, 4);
  assert.equal(F.bestFit(l, { kcal: 50, p: 100, c: 100, f: 40 }, 700, 'egg').length, 0);
  assert.equal(F.wishes('egg'), null); assert.equal(F.wishes('McDonald\'s'), null);
  const w = F.wishes('High-protein chicken snack'); assert.equal(w.rest, 'chicken');
  assert.ok(w.ok({ kcal: 100, p: 20 }, { name: 'Jerky' })); assert.ok(!w.ok({ kcal: 100, p: 2 }, { name: 'Chips' })); assert.ok(!w.ok({ kcal: 500, p: 80 }, { name: 'Jerky' }));
  assert.equal(F.wishes('low carb').rest, ''); assert.ok(!F.wishes('low carb').ok({ c: 30 }));
});
await t('carbs and fat share a pool; protein and calories keep their own targets', async () => {
  const tg = { kcal: 1800, p: 175, c: 153, f: 54.3 }, at = (o) => { const n = { ...F.zero(), ...o }; n.kcal = o.kcal ?? F.kcalOf(n); return F.poolOf(tg, n); };
  assert.deepEqual([at({}).fat, at({}).carbs], [[40, 75], [105, 185]]); near(at({}).left.c, 153, 0.01);
  const more = at({ p: 60, c: 80, f: 64.3 }); assert.equal(more.left.f, 0); near(more.left.c, 73 - 22.5, 0.01); assert.equal(more.over, ''); // 10 g over on fat
  near(at({ p: 60, c: 173, f: 20 }).left.f, 34.3 - 80 / 9, 0.01); // 20 g over on carbs
  near(at({ p: 185, c: 153 }).left.f, 54.3 - 40 / 9, 0.01); near(at({ p: 100 }).left.c, 153, 0.01); // only protein past its target counts
  assert.equal(at({ f: 80 }).over, 'f'); assert.equal(at({ c: 190 }).over, 'c');
  const quick = at({ kcal: 500 }); near(4 * quick.left.c + 9 * quick.left.f, quick.all - 500, 0.1); // a quick add with calories alone
  const none = at({ p: 175, c: 200, f: 60 }); assert.equal(none.left.c + none.left.f, 0);
  assert.equal(F.poolOf({ kcal: 1800, p: 175 }), null); assert.deepEqual(F.moved({ kcal: 1800, p: 175 }, F.zero()), { kcal: 1800, p: 175 });
  const big = F.poolOf({ kcal: 3000, p: 175, c: 350, f: 100 }); assert.deepEqual(big.fat, [65, 125]); // the limits follow the target
  // an avocado past the fat target still fits while carbs can make room, until the soft limit
  const avo = [{ ...food('avocado', 160, 2, 9, 15), ref: 'fit:a' }], n = { ...F.zero(), p: 100, c: 60, f: 50, kcal: 1090 };
  assert.equal(F.fitting(avo, F.leftOf(tg, n), 700).length, 1); assert.equal(F.fitting(avo, F.leftOf(tg, { ...n, f: 70, kcal: 1270 }), 700).length, 0);
  assert.equal(F.fitting(avo, F.leftOf(tg, { ...n, c: 160, kcal: 1490 }), 700).length, 0);
});
await t('a corrected food stands in for the original', async () => {
  const o = { ...food('Fix me bar', 400, 20, 40, 15), ref: 'fdc:77' };
  await F.log([{ food: o, qty: 50, u: 'g' }], '2025-01-02', 600);
  await S.put('foods', { ...o, id: 'my:fx', ref: 'my:fx', kind: 'custom', from: 'fdc:77', n: { ...o.n, p: 30 } });
  assert.equal(F.fixed(o).ref, 'my:fx'); const m = F.searchMine('fix me'); assert.equal(m.history.length, 0); assert.equal(m.own[0].n.p, 30);
  assert.ok(!F.latest(400).some((f) => f.ref === 'fdc:77'));
  await S.del('foods', 'my:fx'); assert.ok(F.latest(400).some((f) => f.ref === 'fdc:77'));
});
await t('pills listed per pill, not per 100 g; pills with no weight; ones saved wrong before', async () => {
  const nut = (o) => Object.entries(o).map(([nutrientId, value]) => ({ nutrientId: Number(nutrientId), value }));
  const multi = { 1087: 200, 1090: 100, 1095: 10, 1106: 800, 1162: 90, 1114: 20, 1177: 400, 1178: 6 };
  const row = (o) => D.fromFdc({ fdcId: 1, description: 'DAILY MULTIVITAMIN SUPPLEMENT', servingSize: 1, servingSizeUnit: 'g', householdServingFullText: '1 tablet', foodNutrients: nut(multi), ...o });
  const one = (f) => F.nutrition({ food: f, ...F.usualAmount(f) });
  near(one(row({})).ca, 200); assert.equal(F.usualAmount(row({})).u, 'tablet');
  near(one(row({ foodNutrients: nut(Object.fromEntries(Object.entries(multi).map(([k, v]) => [k, v * 100]))) })).ca, 200); // properly per 100 g
  const oil = { description: 'FISH OIL', householdServingFullText: '1 softgel', foodNutrients: nut({ 1008: 900, 1004: 100 }) };
  near(one(row({ ...oil, servingSize: 1500, servingSizeUnit: 'MG' })).kcal, 13.5); assert.equal(row({ ...oil, servingSize: 1, servingSizeUnit: 'IU' }), null);
  const salt = row({ description: 'ELECTROLYTE CAPSULES', servingSize: 0.7, foodNutrients: nut({ 1092: 9000, 1087: 3100, 1090: 1500 }) }); near(one(salt).k, 63);
  const cinnamon = row({ description: 'GROUND CINNAMON', foodNutrients: nut({ 1008: 0, 1087: 1000, 1089: 8, 1092: 430, 1090: 60 }), householdServingFullText: '1 tsp' }); near(one(cinnamon).ca, 10);
  const wrong = { id: 'w1', name: 'Daily multi', dose: '1 serving (1 g)', n: { ...F.zero(), ca: 2, mg: 1, zn: 0.1, va: 8, vc: 0.9, fo: 4 }, days: [], at: null };
  await S.saveSettings({ dosesFixed: false });
  await S.put('supps', wrong); await S.put('supplog', { ...wrong, id: '2025-01-05|w1', supp: 'w1', date: '2025-01-05', min: 500 });
  await S.put('supps', { id: 'w2', name: 'Fish oil', dose: '100 g', n: { ...F.zero(), kcal: 900, f: 100 }, days: [], at: null }); await X.toggle('2025-01-05', 'w2', 500);
  await S.put('supps', { id: 'w3', name: 'Creatine', dose: '1 serving (5 g)', n: F.zero(), days: [], at: null });
  await X.mendSaved();
  assert.equal(S.get('supps', 'w1').n.ca, 200); assert.equal(S.get('supps', 'w3').dose, '1 serving (5 g)');
  near(F.dayTotal('2025-01-05').ca, 200); near(F.dayTotal('2025-01-05').kcal, 0);
  await X.setDose('w2', 18); near(S.get('supps', 'w2').n.f, 2); assert.equal(S.get('supps', 'w2').per100, undefined); near(F.dayTotal('2025-01-05').kcal, 18);
  await X.mendSaved(); assert.equal(S.get('supps', 'w1').n.ca, 200);
  for (const i of ['w1', 'w2', 'w3']) await S.del('supps', i);
  for (const l of [...F.suppsOn('2025-01-05')]) await S.del('supplog', l.id);
});
await t('real listings that mix up pills and 100 g: a multivitamin and fish oils, added fresh', () => {
  const one = (f) => F.nutrition({ food: f, ...F.usualAmount(f) });
  // as Open Food Facts has them (amounts in g per 100 g), 2026-12-27
  const multi = D.fromOff({ code: '0016500558415', product_name: 'Men’s Complete Multivitamin/multimineral Supplement', brands: 'Bayer, One A Day', serving_size: '1 tablet (1 g)', serving_quantity: 1, nutriments: { 'energy-kcal_100g': 0, calcium_100g: 0.21, magnesium_100g: 0.12, zinc_100g: 0.011, 'vitamin-a_100g': 0.0009, 'vitamin-c_100g': 0.099, 'vitamin-d_100g': 2.5e-5, 'vitamin-e_100g': 0.015, 'vitamin-b9_100g': 0.0004, 'vitamin-b12_100g': 6.24e-6, 'vitamin-b1_100g': 0.00132 } });
  const m = one(multi); near(m.ca, 210); near(m.vd, 25); near(m.b1, 1.32); near(m.cr, 35); near(m.b7, 43); assert.equal(F.amountText({ food: multi, ...F.usualAmount(multi) }), '1 tablet');
  const oil = (serving_size, serving_quantity, kcal, f, brands = 'Sports Research', product_name = 'Omega 3 Fish Oil') => D.fromOff({ code: '1', product_name, brands, serving_size, serving_quantity, nutriments: { 'energy-kcal_100g': kcal, fat_100g: f } });
  const o = one(oil('1 softgel (100 g)', 100, 833.333, 83.3333)); near(o.kcal, 15); near(o.f, 1.5); near(o.epa, 690);
  near(one(oil('1 softgel (1.7 g)', 1.7, 1500, 150)).kcal, 25.5); // its weight is given: taken at its word
  near(one(oil('', undefined, 15, 1.5, '', 'Fish Oil Omega-3, 1200 mg, Softgels')).kcal, 15); // no oil has 15 kcal in 100 g
  const no = oil('1 softgel (100 g)', 100, 1000, 100, 'Natrol'); near(one(no).kcal, 0); near(one(dosed(no, 10)).f, 1); assert.equal(dosed(no, 10).ask, undefined);
  // another multivitamin, not one we know by its label
  const other = D.fromOff({ code: '2', product_name: 'Multivitamin tablets', serving_size: '1.5 g', serving_quantity: 1.5, nutriments: { calcium_100g: 0.162, iron_100g: 0.018, magnesium_100g: 0.1, zinc_100g: 0.015, 'vitamin-c_100g': 0.06, selenium_100g: 2e-5 } });
  near(one(other).ca, 162); near(one(other).se, 20);
  // foods that only sound like them keep their 100 g
  for (const [product_name, kcal] of [['Omega-3 eggs', 143], ['Vitamin D milk', 61], ['Whey protein supplement', 380]]) { const f = D.fromOff({ code: '3', product_name, nutriments: { 'energy-kcal_100g': kcal, proteins_100g: 10 } }); assert.equal(f.base, 100); assert.ok(!f.ask); near(f.n.kcal, kcal); }
  assert.equal(X.searchCommon('one a day men')[0].brand, 'One A Day'); near(X.searchCommon('sports research omega')[0].n.kcal, 15);
  const d = D.fromDsld({ id: 1, fullName: 'Omega', ingredientRows: [{ name: 'EPA (Eicosapentaenoic Acid)', quantity: [{ quantity: 690, unit: 'mg' }] }, { name: 'Thiamin', quantity: [{ quantity: 1.2, unit: 'mg' }] }, { name: 'Selenium', quantity: [{ quantity: 55, unit: 'mcg' }] }] }); near(d.n.epa, 690); near(d.n.b1, 1.2); near(d.n.se, 55);
});
await t('ones already saved and logged wrong are put right once, and right ones are left alone', async () => {
  const day = '2025-01-06', low = { ...F.zero(), ca: 2.1, mg: 1.2, zn: 0.11, va: 9, vc: 0.99, vd: 0.25, ve: 0.15, b6: 0.02, fo: 4, b12: 0.06 };
  const put = async (id, r) => { await S.put('supps', { id, days: [], at: null, brand: '', ...r }); await X.toggle(day, id, 500); };
  await S.saveSettings({ dosesFixed: false });
  await put('m1', { name: 'Multi', dose: '1 serving (1 g)', n: low });
  await put('m2', { name: 'Multi typed over', dose: 'one a day', n: { ...low, ca: 210, vd: 25 } }); // half corrected by hand
  await put('m3', { name: 'Other multi', dose: '1 tablet', n: { ...F.zero(), ca: 1.62, fe: 0.18, mg: 1, zn: 0.15, vc: 0.6, va: 7 } });
  await put('m4', { name: 'Good multi', dose: '1 tablet', n: { ...F.zero(), ca: 162, fe: 18, mg: 100, zn: 15, vc: 60, va: 700 } });
  await put('o1', { name: 'Omega 3 Fish Oil', brand: 'Sports Research', dose: '1 serving (100 g)', n: { ...F.zero(), kcal: 833.33, f: 83.33 } });
  await put('o2', { name: 'Omega 3 Fish Oil', brand: 'Sports Research', dose: '', n: F.zero(), per100: { ...F.zero(), kcal: 833.33, f: 83.33 } });
  await put('o3', { name: 'Fish Oil', dose: '1 serving (100 g)', n: { ...F.zero(), kcal: 15, f: 1.5 } }); // calories corrected by hand
  await put('g1', { name: 'Mass gainer', dose: '1 serving (100 g)', n: { ...F.zero(), kcal: 380, p: 30 } });
  const old = { ref: 'off:9', name: 'Omega 3 Fish Oil', brand: 'Sports Research', base: 100, n: { ...F.zero(), kcal: 833.333, f: 83.3333 }, sv: [{ l: 'serving', g: 100 }] };
  const ate = await F.log([{ food: old, qty: 2, u: 'serving' }, { food: old, qty: 100, u: 'g' }, { food: food('Rice', 130, 2, 28, 0), qty: 100, u: 'g' }], day, 600);
  const check = () => {
    for (const from of [(i) => S.get('supps', i), (i) => X.taken(day, i)]) {
      for (const i of ['m1', 'm2']) { const { n } = from(i); near(n.ca, 210); near(n.b6, 2.17); near(n.iod, 150); }
      near(from('m3').n.ca, 162); near(from('m4').n.ca, 162);
      for (const i of ['o1', 'o2']) { near(from(i).n.kcal, 15); near(from(i).n.dha, 260); assert.equal(from(i).per100, undefined); assert.equal(from(i).dose, '1 softgel'); }
      near(from('o3').n.kcal, 15); near(from('g1').n.kcal, 380);
    }
    assert.deepEqual(ate.map((e) => Math.round(F.nutrition(S.get('foodlog', e.id)).kcal)), [30, 15, 130]);
  };
  await X.mendSaved(); check();
  await S.saveSettings({ dosesFixed: false }); await X.mendSaved(); check(); // a second pass changes nothing
  await S.delMany('foodlog', ate.map((e) => e.id));
  for (const i of ['m1', 'm2', 'm3', 'm4', 'o1', 'o2', 'o3', 'g1']) { await S.del('supps', i); await S.del('supplog', `${day}|${i}`); }
});
await t('logged foods can go back to being planned', async () => {
  const day = '2025-01-08', [a, b] = await F.log([{ food: food('Oats', 380, 13, 67, 7), qty: 100, u: 'g' }, { food: food('Egg', 143, 13, 1, 10), qty: 100, u: 'g' }], day, 480);
  const back = await F.unhad([a.id]); near(F.dayTotal(day).kcal, 143); assert.equal(F.planOn(day)[0].min, 480);
  await back(); near(F.dayTotal(day).kcal, 523); assert.equal(F.planOn(day).length, 0);
  await F.unhad([a.id, b.id]); assert.equal(F.onDay(day).length, 0); await F.had([a.id], day, 700); near(F.dayTotal(day).kcal, 380);
  await S.delMany('foodlog', [a.id, b.id]);
});
await t('a corrected name follows a food everywhere; its numbers only when asked', async () => {
  const day = '2025-01-07', nums = { ...F.zero(), kcal: 695.4, p: 62 }, own = { id: 'my:r', ref: 'my:r', kind: 'custom', name: 'Rice', brand: 'BraimFood', base: 1, n: nums, sv: [{ l: '1', g: 1 }] };
  await S.put('foods', own);
  const [a, b] = await F.log([{ food: own, qty: 2, u: '1' }, { food: { ...own, n: { ...nums, kcal: 600 } }, qty: 1, u: '1' }], day, 600), [p] = await F.log([{ food: own, qty: 1, u: '1' }], day, 900, true);
  await S.put('foodsched', { id: 'sr', items: [{ food: F.bare(own), qty: 1, u: '1' }], min: 600, days: [], from: '2099-01-01', made: {} });
  await S.put('foods', { id: 'my:rc', kind: 'recipe', name: 'Bowl', serves: 1, items: [{ food: F.bare(own), qty: 1, u: '1' }] });
  await S.put('foods', { ...own, brand: 'BrainFood' }); // as an earlier build left it: only the food itself was renamed
  await F.tidyFoods();
  const e = (x) => S.get('foodlog', x.id), all = () => [e(a), e(b), e(p), S.get('foodsched', 'sr').items[0], S.get('foods', 'my:rc').items[0]];
  assert.deepEqual(all().map((x) => x.food.brand), Array(5).fill('BrainFood'));
  assert.deepEqual([F.amountText(e(a)), F.nutrition(e(a)).kcal, F.nutrition(e(b)).kcal], ['2 serving', 1390.8, 600]); assert.equal(e(p).plan, true);
  // new numbers, and weighed from now on
  const next = { ...S.get('foods', 'my:r'), base: 100, n: { ...F.zero(), kcal: 200 }, sv: [{ l: 'bowl', g: 350 }] };
  assert.equal(F.outdated(next).length, 3); await S.put('foods', next); await F.syncFoods([next]); assert.equal(F.nutrition(e(a)).kcal, 1390.8);
  await F.syncFoods([next], true); near(F.nutrition(e(a)).kcal, 1400); assert.equal(F.amountText(e(b)), '1 bowl (350 g)');
  // weighed entries of a food that loses its weight keep how many servings they were
  await S.put('foodlog', { ...e(a), qty: 700, u: 'g' }); const back = { ...next, base: 1, n: nums, sv: [{ l: 'bowl', g: 1 }] }; await S.put('foods', back); await F.syncFoods([back], true); assert.equal(F.amountText(e(a)), '2 bowl');
  assert.deepEqual(['1 bar', '1', '', '2 cookies', 'slice'].map(F.servingName), ['bar', 'serving', 'serving', '2 cookies', 'slice']);
  await S.delMany('foodlog', [a, b, p].map((x) => x.id)); await S.del('foodsched', 'sr'); await S.delMany('foods', ['my:r', 'my:rc']);
});
const cut = { id: 'p1', name: 'Cut', start: '2026-09-07', phases: [{ rate: -0.5, weeks: 2 }, { rate: 0, weeks: 1 }], burn: 2600, kg: 80, protein: 2, fat: 0.3, shift: 0, checkins: [] };
await t('program: weeks, phases, when a check-in is due, and the end', () => {
  const s = (d, p = cut) => N.status(p, d);
  assert.equal(s('2026-09-01').waiting, true); assert.equal(s('2026-09-13').week, 1); assert.equal(s('2026-09-13').due, 0);
  assert.equal(s('2026-09-14').due, 1); assert.equal(s('2026-09-14').week, 2); assert.equal(s('2026-09-21').phase.rate, 0);
  assert.equal(s('2026-09-21', { ...cut, checkins: [{ week: 2 }] }).due, 0);
  assert.equal(s('2026-09-28').due, 3); assert.equal(s('2026-10-20', { ...cut, checkins: [{ week: 3 }] }).finished, true);
  near(N.plannedKg(cut, '2026-09-28'), 79.2, 0.01);
});
await t('TDEE moves from the starting number to your logs as they build up', () => {
  const days = (k) => Array.from({ length: k }, (_, i) => ({ date: C.addDays('2026-02-01', i), kcal: 2000 })), w = (k) => Array.from({ length: k }, (_, i) => ({ date: C.addDays('2026-02-01', i), kg: 80 }));
  assert.equal(N.burnFrom(2600, [], []).kcal, 2600);
  const early = N.burnFrom(2600, days(7), w(7)); assert.ok(early.kcal < 2600 && early.kcal > 2450, String(early.kcal));
  assert.equal(N.burnFrom(2600, days(21), w(21)).kcal, 2000); assert.equal(N.burnFrom(2600, days(21), w(21)).share, 1);
});
await t('check-in: holds without data, steps within a phase, turns with it', async () => {
  await S.saveSettings({ foodTargets: [], foodDays: {} }); await S.del('records', 'x');
  for (const r of [...S.data.records]) await S.del('records', r.id);
  await S.put('foodprogs', cut); await F.setTarget({ kcal: 2160, p: 160, c: 218, f: 72, prog: 'p1' }, '2026-09-07');
  let c = N.checkin(cut, 1); assert.equal(c.hold, true); assert.match(c.why, /0 full days/);
  // eight weeks of eating 2,000 while weight holds: burn is really near 2,000, so the cut has to go lower, in steps
  for (let i = -28; i < 7; i++) { const d = C.addDays('2026-09-07', i); await F.log([{ food: food('meal', 100, 8, 10, 3), qty: 2000, u: 'g' }], d, 700); await S.put('records', { id: 'r' + i, measureId: 'bodyweight', date: d, value: 80 }); }
  c = N.checkin(cut, 1);
  assert.equal(c.burn.kcal, 2000); assert.equal(c.w.full, 7); near(c.w.change, 0, 0.01); assert.equal(c.before.kcal - c.after.kcal, N.MAX_STEP);
  await N.applyCheckin(cut, c, true, '2026-09-14');
  assert.equal(F.targetOn('2026-09-13').kcal, 2160); assert.equal(F.targetOn('2026-09-14').kcal, 1960);
  const p = S.get('foodprogs', 'p1'); assert.equal(p.checkins[0].applied, true); assert.equal(N.status(p, '2026-09-15').due, 0);
  for (let i = 7; i < 14; i++) await F.log([{ food: food('meal', 100, 8, 10, 3), qty: 2000, u: 'g' }], C.addDays('2026-09-07', i), 700);
  const turn = N.checkin(p, 2); assert.equal(turn.turn, true); assert.ok(turn.after.kcal >= 1950, String(turn.after.kcal)); // a new phase goes straight to its number
  const end = N.checkin(p, 3); assert.equal(end.last, true); assert.equal(end.next.phase.rate, 0);
  await N.applyCheckin(p, turn, false, '2026-09-21'); assert.equal(F.targetOn('2026-09-21').kcal, 1960); // declined: nothing changes
});
await t('a day under half its target is asked about, not counted', async () => {
  const d = '2026-09-22'; await F.log([{ food: food('snack', 100, 5, 10, 3), qty: 500, u: 'g' }], d, 700);
  assert.equal(F.dayState(d), 'check'); await F.markDay(d, 'full'); assert.equal(F.dayState(d), 'full'); await F.markDay(d, 'part'); assert.equal(F.dayState(d), 'part'); assert.equal(F.dayState('2026-09-25'), 'none');
});
await t('more on training days, same over the week, and not counted twice in the buffer', async () => {
  await F.setTarget({ kcal: 2100, p: 160, c: 200, f: 70, shift: 150, days: 4 }, '2026-10-05');
  await S.saveSettings({ foodTrain: { '2026-10-05': 1, '2026-10-06': 0 } });
  assert.equal(F.targetOn('2026-10-05').kcal, 2250); assert.equal(F.targetOn('2026-10-06').kcal, 1900);
  assert.equal(F.targetOn('2026-10-05').kcal * 4 + F.targetOn('2026-10-06').kcal * 3, 2100 * 7);
});
await t('planned food counts for nothing until it is ticked', async () => {
  const d = '2026-11-02'; await F.setTarget({ kcal: 2000, p: 150 }, d);
  const [a] = await F.log([{ food: food('dinner', 100, 10, 10, 2), qty: 900, u: 'g' }], d, 1140, true);
  assert.equal(F.dayTotal(d).kcal, 0); assert.equal(F.planOn(d).length, 1); assert.equal(L.remaining(d).kcal, 1100); // but filling the day leaves room for it
  assert.equal(F.logged(d), false); assert.equal((await F.had([a.id], '2026-11-01'), F.planOn(d).length), 1); // not before its day
  const undo = await F.had([a.id], d, 1000); assert.equal(F.dayTotal(d).kcal, 900); assert.equal(F.onDay(d)[0].min, 1000); // eaten early
  await undo(); assert.equal(F.planOn(d)[0].min, 1140);
  await F.transfer([a.id], '2026-11-03', null, false, true); assert.equal(F.planOn('2026-11-03').length, 1);
  await F.transfer([a.id], '2026-11-01', null, false); assert.equal(F.onDay('2026-11-01').length, 1);
});
await t('a past day with planned food never ticked is asked about', async () => {
  const d = '2026-01-15'; await F.log([{ food: food('lunch', 100, 10, 10, 2), qty: 1500, u: 'g' }], d, 700); assert.equal(F.dayState(d), 'full');
  await F.log([{ food: food('dinner', 100, 10, 10, 2), qty: 900, u: 'g' }], d, 1140, true); assert.equal(F.dayState(d), 'check');
});
await t('repeating plans: chosen days, removals stick, and stopping keeps what was eaten', async () => {
  const td = '2027-02-01', s = { id: 'scx', items: [{ food: food('shake', 120, 24, 3, 1), qty: 30, u: 'g' }], min: 480, days: [1, 3], from: td, made: {} }; // Mon and Wed
  await S.put('foodsched', s);
  for (let i = 0; i < 7; i++) F.ensurePlan(C.addDays(td, i), td);
  assert.deepEqual([0, 1, 2, 3].map((i) => F.planOn(C.addDays(td, i)).length), [1, 0, 1, 0]);
  await F.remove([F.planOn(td)[0].id]); F.ensurePlan(td, td); assert.equal(F.planOn(td).length, 0);
  F.ensurePlan('2027-01-25', td); assert.equal(F.planOn('2027-01-25').length, 0); // never backwards
  await F.had([F.planOn('2027-02-03')[0].id], '2027-02-03', 500); F.ensurePlan('2027-02-08', td); await F.stopRepeat('scx', td);
  assert.equal(F.onDay('2027-02-03').length, 1); assert.equal(F.planOn('2027-02-08').length, 0);
});
await t('supplements: found by name, kept as a daily, in the order of the day', async () => {
  for (const [q, want] of [['creatine', 'Creatine monohydrate'], ['vitamin d', 'Vitamin D3'], ['magnesium', 'Magnesium'], ['fish oil', 'Fish oil'], ['omega 3', ''], ['multivit', 'Multivitamin'], ['whey', 'Whey'], ['preworkout', 'Pre-workout'], ['psyllium', 'Psyllium']]) { const r = X.searchCommon(q); assert.ok(r.length && r[0].name.startsWith(want), `${q}: ${r[0]?.name}`); }
  const d3 = X.searchCommon('vitamin d3 2000')[0], r = await X.addDaily(d3, { qty: 2, u: 'softgel' });
  assert.equal(r.n.vd, 100); assert.equal(r.dose, '2 softgel');
  await S.put('supps', { ...r, at: 480 }); await X.addDaily(X.searchCommon('creatine')[0], { qty: 5, u: 'g' });
  assert.equal(X.dueOn('2026-11-02')[0].id, r.id);
});
await t('dailies are logged together, once, and can be moved or taken off one by one', async () => {
  const day = '2024-03-04', next = '2024-03-05', at = (id, x = day) => X.taken(x, id)?.min, n = X.dailiesOn(day).length;
  await S.put('supps', { id: 'da', name: 'A', n: { ...F.zero(), kcal: 15 }, days: [], at: null }); await S.put('supps', { id: 'db', name: 'B', n: F.zero(), days: [], at: 480 });
  await X.toggle(day, 'da', 400); const undo = await X.takeAll(day, 1090);
  assert.equal(at('da'), 400); assert.equal(at('db'), 1090); assert.equal(F.suppsOn(day).length, n + 2);
  assert.equal(await X.takeAll(day, 1200), null); assert.equal(at('db'), 1090); // a second tap changes nothing
  const back = await X.untake([`${day}|da`]); assert.equal(F.dayTotal(day).kcal, 0); assert.equal(F.suppsOn(day).length, n + 1); await back(); assert.equal(at('da'), 400);
  await X.toggle(next, 'da', 500); const unmove = await X.moveTaken([`${day}|da`, `${day}|db`], next, (l) => l.min + 10);
  assert.equal(at('da'), undefined); assert.equal(at('da', next), 410); assert.equal(at('db', next), 1100);
  await unmove(); assert.equal(at('da'), 400); assert.equal(at('da', next), 500); assert.equal(at('db', next), undefined);
  await X.toggle(next, 'da'); await undo(); assert.equal(at('db'), undefined); assert.equal(at('da'), 400);
  await X.toggle(day, 'da'); await S.delMany('supps', ['da', 'db']);
});
await t('supplements taken sometimes stay off the day until logged', async () => {
  const d = '2026-11-03', was = X.dueOn(d).length, next = X.dueOn('2026-11-04').length, pre = await X.addDaily(X.searchCommon('preworkout')[0], { qty: 1, u: 'scoop' }, true);
  assert.equal(X.dueOn(d).length, was); assert.equal(F.dayTotal(d).caf, 0);
  await X.toggle(d, pre.id, 1000); assert.equal(X.dueOn(d).length, was + 1); assert.equal(X.dailiesOn(d).length, was); assert.equal(F.dayTotal(d).caf, 200);
  assert.equal(X.dueOn('2026-11-04').length, next); // and only that day
  await X.setSome(pre.id, false); assert.equal(X.dueOn('2026-11-04').length, next + 1); // a daily now
  // ones saved before: only a pre-workout without days of its own is moved
  const { some, ...old } = pre; await S.put('supps', { ...old, id: 'pw2', days: [1] }); await S.saveSettings({ suppsSorted: false }); await X.sortSaved();
  assert.equal(S.get('supps', pre.id).some, true); assert.ok(!S.get('supps', 'pw2').some); assert.ok(X.active().filter((s) => s.some).length === 1);
  await X.setSome(pre.id, false); await X.sortSaved(); assert.ok(!S.get('supps', pre.id).some); // once
  await X.setSome(pre.id, true); await S.del('supps', pre.id); assert.equal(X.dailiesOn(d).length, was); assert.equal(X.isDaily(F.suppsOn(d)[0]), false); // deleted, still not a daily
  await X.toggle(d, pre.id); await S.del('supps', 'pw2');
});
await t('supplement labels: units, serving count and nested rows', () => {
  const x = D.fromDsld({ id: 7, fullName: 'DAILY CAPS', brandName: 'ACME', upcSku: '0 12345 67890 5', ingredientRows: [
    { name: 'Vitamin D3', quantity: [{ quantity: 2000, unit: 'IU', servingSizeQuantity: 2, servingSizeUnit: 'Capsule(s)' }] }, { name: 'Magnesium', quantity: [{ quantity: 200, unit: 'mg' }] }, { name: 'Vitamin B-12', quantity: [{ quantity: 6, unit: 'mcg' }] },
    { name: 'Total Carbohydrates', quantity: [{ quantity: 1, unit: 'Gram(s)' }] }, { name: 'Blend', quantity: [{ quantity: 500, unit: 'mg' }], nestedRows: [{ name: 'Caffeine', quantity: [{ quantity: 0.1, unit: 'g' }] }] }] });
  const n = F.nutrition({ food: x, ...F.usualAmount(x) });
  assert.equal(F.usualAmount(x).qty, 2); near(n.vd, 50, 0.01); near(n.mg, 200, 0.01); near(n.b12, 6, 0.01); near(n.c, 1, 0.01); near(n.caf, 100, 0.01); assert.match(x.about, /Blend 500/);
  assert.equal(D.fromDsld({}), null);
});
await t('body scans: two numbers are enough, and typos are caught', async () => {
  const ok = B.clean({ unit: 'lb', date: '2026-06-01', weight: 200, fat: 50, lean: 143, bone: 7, pct: 25 }).scan;
  near(ok.pct, 25, 0.01); near(ok.kg - ok.fat, 150 * B.LB, 0.01);
  near(B.clean({ unit: 'kg', date: '2026-06-01', weight: 80, pct: 20 }).scan.fat, 16, 0.01);
  for (const x of [{ weight: 200, pct: 25 }, { date: '2026-06-01', pct: 25 }, { date: '2026-06-01', weight: 200 }, { date: '2026-06-01', weight: 200, pct: 25, fat: 80 }, { date: '2026-06-01', weight: 200, fat: 50, lean: 110, bone: 7 }, { date: '2199-01-01', weight: 200, pct: 25 }]) assert.ok(B.clean({ unit: 'lb', ...x }).err, JSON.stringify(x));
});
await t('recomposition numbers slide with body fat', () => {
  assert.equal(B.proteinPerLb(8, 'm'), 1.6); near(B.proteinPerLb(10, 'm'), 1.5, 0.051); assert.equal(B.proteinPerLb(25, 'm'), 1.2); assert.equal(B.proteinPerLb(18, 'f'), 1.6); assert.equal(B.proteinPerLb(30, 'f'), 1.2);
  near(B.recomp(32, 'm').cal, -0.2, 1e-9); near(B.recomp(15, 'm').cal, -0.1, 1e-9); assert.ok(B.recomp(10, 'm').cal > 0); near(B.recomp(25, 'f').cal, -0.1, 1e-9);
  assert.equal(B.fatShare(35, 'm'), 0.35); assert.equal(B.fatShare(10, 'm'), 0.25);
});
await t('check-in with one weigh-in a week: goes by the trend, never by a single reading, and only when accepted', async () => {
  const wipe = async () => { for (const c of ['records', 'foodlog', 'foodprogs']) await S.delMany(c, S.data[c].map((x) => x.id)); await S.saveSettings({ foodTargets: [], foodDays: {} }); };
  const start = '2026-05-04', p = { ...cut, id: 'pw', start, phases: [{ rate: -0.5, weeks: 12 }] }, end = (wk) => C.addDays(start, 7 * wk);
  const seed = async (weeks, wk, { kg = (i) => 80 - i * 0.3, skip = [] } = {}) => {
    await wipe(); await S.put('foodprogs', p); await F.setTarget({ kcal: 2160, p: 160, c: 218, f: 72, prog: 'pw' }, start);
    for (let i = 0; i < weeks * 7; i++) await F.log([{ food: food('meal', 100, 8, 10, 3), qty: 2000, u: 'g' }], C.addDays(end(wk), -1 - i), 700);
    for (let i = 0; i < weeks; i++) if (!skip.includes(weeks - 1 - i)) await S.put('records', { id: 'w' + i, measureId: 'bodyweight', date: C.addDays(end(wk), -3 - 7 * (weeks - 1 - i)), value: kg(i) });
  };
  await seed(3, 3); let c = N.checkin(p, 3); assert.equal(c.w.weighs, 1); assert.equal(c.hold, true); assert.equal(c.trend, false); assert.match(c.why, /one a week for about four/);
  await seed(4, 4); c = N.checkin(p, 4); assert.equal(c.trend, true); near(c.change, -0.3, 0.001); assert.equal(c.hold, undefined); assert.notEqual(c.after.kcal, 2160); assert.ok(Math.abs(c.after.kcal - 2160) <= N.MAX_STEP);
  assert.equal(F.targetOn(end(4)).kcal, 2160); // proposed, not set
  await N.applyCheckin(p, c, false, end(4)); assert.equal(F.targetOn(end(4)).kcal, 2160); assert.equal(S.get('foodprogs', 'pw').checkins[0].trend, true);
  await seed(8, 8); let b = N.burnNow(p, end(8)); assert.equal(b.weighs, 8); assert.equal(b.share, 1); near(b.kcal, 2000 + (0.3 * 7700) / 7, 6); // eight weeks of them count in full
  await seed(6, 6, { skip: [0] }); c = N.checkin(p, 6); assert.equal(c.w.weighs, 0); assert.equal(c.trend, true); // a few days late is fine
  await seed(6, 6, { skip: [0, 1] }); c = N.checkin(p, 6); assert.equal(c.trend, false); assert.equal(c.hold, true); // two weeks without isn't
  await seed(8, 8); await S.delMany('foodlog', S.data.foodlog.filter((e) => e.date < C.addDays(end(8), -21)).map((e) => e.id)); b = N.burnNow(p, end(8)); assert.ok(b.share < 0.6, String(b.share)); // three weeks of food can't speak for eight of weight
  await wipe();
});
await t('a program works from lean mass, and follows your weight and scans', async () => {
  for (const r of [...S.data.records]) await S.del('records', r.id);
  await S.saveSettings({ sex: 'm' });
  const id = await B.save(B.clean({ unit: 'lb', date: '2026-03-01', weight: 200, pct: 25 }).scan);
  assert.equal(S.data.records.length, 2); // it is a weigh-in and a body fat entry too
  const kg = 200 * B.LB, me = B.at(kg, B.base('2026-03-02')); near(me.lean, 150 * B.LB, 0.01);
  near(B.at(190 * B.LB, B.base('2026-03-02')).lean, 147.5 * B.LB, 0.01); // a quarter of what's lost
  const p = { id: 'px', start: '2026-03-02', how: 'guess', act: 1.375, burn: 2530, kg, per: 'lean', lean: 'auto', protein: 1.8, fat: 0.3, phases: [{ rate: -0.4, cal: -0.2, weeks: 8 }], checkins: [] };
  const g = N.targetFor(p, 2500, kg, p.phases[0], '2026-03-02'); assert.equal(g.kcal, 2000); assert.equal(g.p, 180); // 1.2 g x 150 lb
  assert.equal(N.targetFor(p, 2210, kg, p.phases[0], '2026-03-02').kcal, 1840); // not below resting
  assert.equal(N.targetFor({ ...p, per: 'weight' }, 2500, kg, p.phases[0]).p, Math.round((1.8 * kg) / 5) * 5);
  near(N.priorNow(p, '2026-03-02'), (370 + 21.6 * 150 * B.LB) * 1.375, 6);
  await S.put('records', { id: 'later', measureId: 'bodyweight', date: '2026-03-20', value: 180 * B.LB });
  assert.ok(N.priorNow(p, '2026-03-20') < N.priorNow(p, '2026-03-02'));
  near(N.paced(p.phases[0], 2500, kg).rate, (-500 * 7) / 7700 / kg * 100, 0.01);
  await B.remove(id); assert.equal(S.data.records.length, 1); assert.equal(B.base('2026-03-20'), null);
  await S.put('records', { id: 'bf', measureId: 'bodyfat', date: '2026-03-18', value: 20 }); near(B.base('2026-03-20').lean, 144 * B.LB, 0.01); // no scan: a body fat entry will do
});
await t('a scan pasted from Claude', () => {
  const r = B.parseScan('Here you go:\n```json\n{"format":"afs-lift-scan","version":1,"unit":"lb","date":"2026-06-01","weight":200,"fat":50,"lean":143,"bone":7,"pct":25,"plan":{"act":1.375,"phases":[{"cal":-0.6,"weeks":8}]}}\n```');
  assert.equal(r.fields.weight, 200); assert.equal(r.plan.phases[0].cal, -0.25); assert.ok(B.clean(r.fields).scan); // never a crash diet, whatever it says
  assert.ok(B.parseScan('hello').err); assert.ok(B.parseScan('{"format":"other"}').err);
});
await t('Cronometer weigh-ins: one a day, units, odd ones flagged, nothing overwritten', async () => {
  const csv = ['Day,Group,Metric,Unit,Amount', '2025-01-01,A,"Weight (Samsung Health)",lbs,201.2', '2025-01-01,A,"Weight",lbs,201.0', '2025-01-03,A,"Weight (Health Connect)",kg,90', '2025-01-03,A,"Heart Rate (Health Connect)",bpm,60', '2025-02-01,A,"Weight",lbs,230.0', '2025-03-01,A,"Weight",lbs,195.0', '2025-03-02,A,"Weight (Samsung Health)",lbs,190.0', '2025-03-02,A,"Weight",lbs,195.5', '2025-01-03,A,"Body Fat (Health Connect)",%,0.185', '2025-03-01,A,"Body Fat",%,20.0', ''].join('\r\n');
  const r = H.readCronometer(csv);
  assert.equal(r.weights.length, 5); near(r.weights[0].value / B.LB, 201, 0.01); near(r.weights[1].value, 90, 0.01); near(r.fat[0].value, 18.5, 0.01);
  assert.deepEqual(r.weights.filter((x) => x.odd).map((x) => x.date), ['2025-02-01']); assert.equal(r.weights[4].also.length, 1); assert.equal(r.weights[0].also.length, 0);
  await S.put('records', { id: 'mine', measureId: 'bodyweight', date: '2025-01-01', value: 91 });
  const p = H.plan(r, new Set(['2025-02-01'])); assert.equal(p.kept, 1); assert.equal(p.weights.length, 3);
  const n = S.data.records.length, base = B.base('2026-03-20'), burn = L.window('2026-03-20').weights.length, undo = await H.bringIn(p);
  assert.equal(S.data.records.length, n + 5); assert.equal(S.get('records', 'mine').value, 91); assert.equal(H.plan(r, new Set(['2025-02-01'])).weights.length, 0);
  assert.deepEqual(B.base('2026-03-20'), base); assert.equal(L.window('2026-03-20').weights.length, burn); // old history leaves today's numbers alone
  await undo(); assert.equal(S.data.records.length, n); assert.equal(S.get('measures', H.FAT.id), undefined);
  assert.throws(() => H.readCronometer('Date,Exercise\n2025-01-01,Squat'), /biometrics/);
});
// a small .xlsx: stored or deflated files in a zip, the way spreadsheets are
async function xlsx(sheets) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), strings = [];
  const cell = (v, c, r) => { const at = String.fromCharCode(65 + c) + r; if (v === '') return `<c r="${at}" s="1"/>`; if (typeof v === 'number') return `<c r="${at}" s="1"><v>${v}</v></c>`; strings.push(v); return `<c r="${at}" t="s"><v>${strings.length - 1}</v></c>`; };
  const names = Object.keys(sheets), files = { 'xl/workbook.xml': `<workbook><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`, 'xl/_rels/workbook.xml.rels': `<Relationships>${names.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>` };
  names.forEach((n, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet><sheetData>${sheets[n].map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, c, r + 1)).join('')}</row>`).join('')}</sheetData></worksheet>`; });
  files['xl/sharedStrings.xml'] = `<sst>${strings.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`;
  const parts = [], dir = []; let at = 0;
  for (const [i, [name, text]] of Object.entries(files).entries()) {
    const raw = Buffer.from(text), data = i % 2 ? raw : Buffer.from(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const h = Buffer.alloc(30), d = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(i % 2 ? 0 : 8, 8); h.writeUInt16LE(name.length, 26);
    d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(i % 2 ? 0 : 8, 10); d.writeUInt32LE(data.length, 20); d.writeUInt32LE(raw.length, 24); d.writeUInt16LE(name.length, 28); d.writeUInt32LE(at, 42);
    parts.push(h, Buffer.from(name), data); dir.push(d, Buffer.from(name)); at += 30 + name.length + data.length;
  }
  const e = Buffer.alloc(22), len = dir.reduce((a, b) => a + b.length, 0);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(dir.length / 2, 8); e.writeUInt16LE(dir.length / 2, 10); e.writeUInt32LE(len, 12); e.writeUInt32LE(at, 16);
  const b = Buffer.concat([...parts, ...dir, e]);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}
await t('MacroFactor: food history, custom foods and recipes', async () => {
  const head = 'Date,Time,Food Name,Serving Size,Serving Qty,Serving Weight (g),Calories (kcal),Fat (g),Carbs (g),Protein (g),Caffeine (mg),Sodium (mg)';
  const csv = [head, '2025-05-01,09:00 AM,Test Oats,cup,1.5,80,456,8,81,16,,6', '2025-05-01,12:30 PM,"Pear, Fresh","medium - 3"" long",1,178,101,0,27,1,,2', '2025-05-01,12:30 PM,"Pear, Fresh",g,89,1,51,0,14,0,,1', '2025-05-01,08:15 PM,Fizzy Tea,ml,355,0.28,10,0,2,0,120,', '2025-05-01,08:20 PM,Fizzy Tea,ml,355,0.28,10,0,2,0,120,',
    '2025-05-01,08:20 PM,Fizzy Tea,ml,355,0.28,10,0,2,0,120,', '2025-05-02,01:00 PM,House Curry,serving,2,100,1500,60,150,70,,', '2025-05-03,12:00 AM,Quick Add,serving,1,100,300,10,40,12,,', '2025-05-04,06:00 PM,Test Milk,fl oz,10,30.5,100,0,12,10,,', '2025-05-04,06:00 PM,Test Whey,scoop,1,32,1200,5,30,240,,', '2025-05-04,07:00 PM,Gym Bar Big Shake,shake,1,100,640,20,60,50,,'].join('\n');
  const log = M.readLog(csv), on = (d) => log.filter((e) => e.date === d);
  assert.equal(log.length, 11); assert.equal(new Set(log.map((e) => e.id)).size, 11);
  near(F.nutrition(log[0]).kcal, 456, 0.01); assert.equal(F.amountText(log[0]), '1.5 cup (120 g)'); assert.equal(log[0].min, 540);
  assert.equal(log[1].u, 'medium'); assert.ok(F.unitsOf(log[2].food).some((u) => u.u === 'medium' && u.g === 178)); // both ways to measure it
  assert.equal(F.amountText(log[3]), '355 ml'); near(F.nutrition(log[3]).caf, 120, 0.01);
  assert.equal(log[6].food.base, 1); assert.equal(F.amountText(log[6]), '2 serving'); near(F.nutrition(log[6]).p, 70, 0.01); // 100 g is a stand-in, not a weight
  assert.equal(log[7].min, 0); assert.equal(log[7].food.ref, ''); assert.equal(log[9].food.base, 1); // 1,200 kcal can't be in 32 g
  assert.throws(() => M.readLog('Date,Exercise\n2025-01-01,Squat'), /food log/);

  const cols = ['Calories (kcal)', 'Protein (g)', 'Fat (g)', 'Carbs (g)'], blank = ['', '', '', '', '', '', ''];
  const custom = await M.readCustom(await xlsx({
    Recipes: [['Recipe Name', 'Total Weight (g)', 'Serving Qty', 'Ingredients', ...cols], ['Double Shake', '', 1, 'Plain Shake (Nested Recipe) | 1 serving |\nTest Whey By Some Brand | 1 scoop | 32 g', 2480, 488, 10, 69.6], ['Plain Shake', '', 2, 'Test Milk By A & B | 8 fl oz |\nTest Whey | 1 scoop | 32 g', 2560, 496, 10, 79.2], ['Lost Soup', '', 4, 'Nobody Logged This | 1 cup |', 800, 40, 20, 100]],
    'Custom Foods': [['Food Name', 'Serving Size', 'Serving Qty', 'Serving Weight (g)', ...cols.slice(0, 1), 'Fat (g)', 'Carbs (g)', 'Protein (g)'], ['Plain Shake', 'serving', 1, 100, 1280, 5, 40, 248], ['House Curry', ...blank], ['Big Shake', ...blank], ['Never Eaten', ...blank], ['Label Bar', 'bar', 1, 60, 200, 7, 22, 20]],
    Favorites: [['Food Name']],
  }));
  await S.saveSettings({ foodTargets: [], foodDays: {} });
  const own = M.build(custom, log), by = Object.fromEntries([...own.recipes, ...own.foods].map((f) => [f.name, f]));
  assert.deepEqual(own.blank, ['Never Eaten']); assert.equal(own.foods.length, 3); assert.equal(by['House Curry'].filled, true); assert.equal(by['Big Shake'].via, 'Gym Bar Big Shake');
  near(F.recipeFood(by['Lost Soup']).n.kcal, 200, 0.01); assert.match(by['Lost Soup'].notes, /Nobody Logged This, 1 cup/); // its total, a quarter of it to a serving
  assert.equal(by['Plain Shake'].items.length, 1); // the ingredients come to half its total, so the total is kept
  near(F.nutrition({ food: F.asFood(by['Label Bar']), qty: 1, u: 'bar' }).kcal, 200, 0.01);
  custom.recipes[1].n.kcal = 1280; // now they add up, and the one made from it does too
  const fit = Object.fromEntries(M.build(custom, log).recipes.map((r) => [r.name, r]));
  assert.equal(fit['Plain Shake'].items.length, 2); assert.equal(fit['Double Shake'].items.length, 1);
  custom.recipes[0].n.kcal = 1840; assert.equal(M.build(custom, log).recipes.find((r) => r.name === 'Double Shake').items.length, 2);

  await F.log([{ food: log[0].food, qty: 1, u: 'cup' }], '2025-05-02', 600);
  const p = M.plan({ log, custom }), size = S.data.foodlog.length, foods = S.data.foods.length;
  assert.deepEqual(p.clash.map((d) => d.date), ['2025-05-02']); assert.equal(p.entries.length, 10); assert.deepEqual(p.days.filter((d) => d.light).map((d) => d.date), ['2025-05-01', '2025-05-03']);
  assert.equal(M.plan({ log, custom, also: new Set(['2025-05-02']) }).entries.length, 11);
  const undo = await M.bringIn(p, { '2025-05-01': true, '2025-05-04': false });
  assert.deepEqual(['2025-05-01', '2025-05-02', '2025-05-03', '2025-05-04', '2025-05-05'].map(F.dayState), ['full', 'full', 'part', 'part', 'none']);
  assert.equal(on('2025-05-01').length, F.onDay('2025-05-01').length); assert.equal(S.data.foods.length, foods + 6);
  assert.equal(F.searchMine('house curry').own.length, 1); assert.equal(F.searchMine('house curry').history.length, 0); // one row, not two
  const again = M.plan({ log, custom }); assert.equal(again.entries.length + again.foods.length + again.recipes.length, 0); assert.equal(again.had, 6);
  await undo(); assert.equal(S.data.foodlog.length, size); assert.equal(S.data.foods.length, foods); assert.deepEqual(S.settings.foodDays, {});
  await F.remove(F.onDay('2025-05-02').map((e) => e.id));
});
await t('the weight trend smooths, and starts over after a long gap', () => {
  const tr = H.trend([{ date: '2025-01-01', y: 200 }, { date: '2025-01-02', y: 204 }, { date: '2025-06-01', y: 180 }]);
  assert.ok(tr[1].y > 200 && tr[1].y < 201); assert.equal(tr[2].y, 180);
});
// ---- asking Claude what to eat
const taco = { name: 'Fish taco', measure: 'taco', count: 2, kcal: 430, protein: 28, carbs: 40, fat: 17, sodium: 900, basis: 'published', source_url: 'https://www.grill.test/menu/nutrition/?x=1#t' };
await t('a suggestion becomes a food you can change the amount of', () => {
  const x = Q.toItem({ ...taco, basis: 'estimate' }, { where: 'Grill' });
  assert.deepEqual([x.qty, x.u, x.basis, x.food.est, x.food.brand], [2, 'taco', 'estimate', true, 'Grill']);
  near(F.nutrition(x).kcal, 430); near(F.nutrition({ ...x, qty: 1 }).kcal, 215); near(F.nutrition(x).na, 900);
  const rice = Q.toItem({ name: 'Rice', grams: 158, measure: 'cup', count: 1, kcal: 205, protein: 4, carbs: 45, fat: 0.4 });
  near(F.nutrition(rice).kcal, 205); near(F.nutrition({ ...rice, qty: 79, u: 'g' }).kcal, 102.5);
  const beer = Q.toItem({ name: 'Beer', kcal: 150, protein: 1, carbs: 13, fat: 0, alcohol: 14 }); near(F.nutrition(beer).al, 14);
  assert.equal(Q.toItem({ name: 'Air', kcal: 0, protein: 0, carbs: 0, fat: 0 }), null);
});
await t('numbers only count as published when the search found that page', () => {
  const ok = Q.toItem(taco, { urls: ['https://grill.test/menu/nutrition'] });
  assert.deepEqual([ok.basis, ok.food.est, ok.food.web, F.bare(ok.food).web], ['published', undefined, 'grill.test', 'grill.test']);
  for (const urls of [[], ['https://grill.test/about'], ['https://other.test/menu/nutrition']]) { const no = Q.toItem(taco, { urls }); assert.deepEqual([no.basis, no.food.est, no.src], ['estimate', true, undefined]); }
  assert.equal(Q.toItem({ ...taco, source_url: 'javascript:alert(1)' }, { urls: ['javascript:alert(1)'] }).basis, 'estimate');
  assert.equal(Q.toItem({ ...taco, basis: 'menu' }, { pics: 0 }).basis, 'estimate'); assert.equal(Q.toItem({ ...taco, basis: 'menu' }, { pics: 1 }).basis, 'menu');
});
await t('a staple keeps its own numbers', () => {
  const s = food('Oats', 380, 13, 60, 7), x = Q.toItem({ name: 'Oats', staple: 'Oats', grams: 50, kcal: 999, protein: 1, carbs: 1, fat: 1 }, { staples: [s] });
  assert.equal(x.basis, 'yours'); near(F.nutrition(x).kcal, 190);
});
await t('the question carries the room for the meal and what you said', () => {
  const b = Q.budget({ kcal: 1000, p: 80, c: 90, f: null }, 0.5); assert.deepEqual(b, { kcal: 500, p: 40, c: 45 }); assert.equal(Q.budget(null), null); assert.equal(Q.budget({ kcal: null, p: 5 }), null);
  const q = Q.question({ kind: 'out', place: 'Grill', text: 'steak', rules: 'no shellfish', budget: b, pics: 2, before: ['Taco'], change: 'less salt' });
  for (const w of ['Grill', 'steak', 'no shellfish', '500 kcal', '40 g protein', '2 photos', 'Taco', 'less salt']) assert.ok(q.includes(w), w);
  assert.ok(Q.question({ kind: 'home', text: 'soup', budget: { kcal: 20 } }).includes('next to nothing'));
});
await t('an answer with nothing in it says why', () => {
  assert.throws(() => Q.readAnswer({ options: [], problem: 'The menu is too blurry to read.' }), /blurry/); assert.throws(() => Q.readAnswer(null), /didn't come back/);
  assert.equal(Q.sample({ kind: 'out' }).options[0].items[0].basis, 'published');
});
await t('asking: searches, a pause, words instead of the tool, and search switched off', async () => {
  await S.saveSettings({ apiKey: 'k' });
  const sent = [], real = globalThis.fetch, hit = { type: 'web_search_tool_result', tool_use_id: 's', content: [{ type: 'web_search_result', url: 'https://grill.test/menu/nutrition' }] };
  const use = { type: 'tool_use', id: 'u', name: 'suggest_meals', input: { where: 'Grill', options: [{ title: 'Tacos', foods: [taco] }] } };
  const play = (...l) => { sent.length = 0; globalThis.fetch = async (_, o) => { sent.push(JSON.parse(o.body)); const [status, j] = l.shift(); return new Response(JSON.stringify(j), { status }); }; };
  try {
    play([200, { stop_reason: 'pause_turn', content: [hit] }], [200, { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tacos!' }] }], [200, { stop_reason: 'tool_use', content: [use] }]);
    let r = await Q.suggest({ kind: 'out', place: 'Grill', pics: [] });
    assert.equal(r.options[0].items[0].basis, 'published'); assert.deepEqual(sent.map((b) => b.messages.length), [1, 2, 4]); assert.ok(sent[0].tools.some((x) => x.name === 'web_search') && !sent[0].tool_choice);
    play([400, { error: { message: 'Web search is not enabled for this organization.' } }], [200, { stop_reason: 'tool_use', content: [use] }]);
    r = await Q.suggest({ kind: 'out', place: 'Grill', pics: [] }); assert.equal(r.options[0].items[0].basis, 'estimate'); assert.ok(/search is off/.test(r.note)); assert.equal(sent[1].tools.length, 1);
    play([200, { stop_reason: 'tool_use', content: [use] }]); await Q.suggest({ kind: 'out', place: '', pics: ['AAA'] }); assert.equal(sent[0].tools.length, 1); assert.equal(sent[0].messages[0].content[0].type, 'image');
    play([401, { error: { message: 'invalid x-api-key' } }]); await assert.rejects(Q.suggest({ kind: 'out', place: 'Grill', pics: [] }), /x-api-key/);
  } finally { globalThis.fetch = real; await S.saveSettings({ apiKey: '' }); }
});
await t('an answer in pieces comes back whole, and says what it is doing', async () => {
  const ev = (...l) => l.map((x) => `event: ${x.type}\ndata: ${JSON.stringify(x)}\n\n`).join('');
  const block = (index, content_block, ...d) => ev({ type: 'content_block_start', index, content_block }, ...d.map((delta) => ({ type: 'content_block_delta', index, delta })), { type: 'content_block_stop', index });
  const input = JSON.stringify({ where: 'Café', options: [{ title: 'Tacos', foods: [taco] }] });
  const think = block(0, { type: 'thinking', thinking: '', signature: '' }, { type: 'signature_delta', signature: 'abc' }), ping = ev({ type: 'ping' });
  const search = block(1, { type: 'server_tool_use', id: 's', name: 'web_search', input: {} }, { type: 'input_json_delta', partial_json: '{"query":' }, { type: 'input_json_delta', partial_json: '"cafe menu"}' }) + block(2, { type: 'web_search_tool_result', tool_use_id: 's', content: [{ type: 'web_search_result', url: 'https://grill.test/menu/nutrition', encrypted_content: 'zz' }] });
  const text = block(3, { type: 'text', text: '' }, { type: 'text_delta', text: 'Hi ' }, { type: 'text_delta', text: 'you' }, { type: 'citations_delta', citation: { url: 'u' } });
  const end = (r) => ev({ type: 'message_delta', delta: { stop_reason: r } }, { type: 'message_stop' }), start = ev({ type: 'message_start', message: { id: 'm' } });
  const tool = block(0, { type: 'tool_use', id: 'u', name: 'suggest_meals', input: {} }, { type: 'input_json_delta', partial_json: input.slice(0, 20) }, { type: 'input_json_delta', partial_json: input.slice(20) });
  // cut every 7 bytes, so letters and lines break across pieces
  const res = (str) => { const by = new TextEncoder().encode(str); let i = 0; return new Response(new ReadableStream({ pull(c) { if (i >= by.length) return c.close(); c.enqueue(by.slice(i, i += 7)); } }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } }); };
  await S.saveSettings({ apiKey: 'k' });
  const real = globalThis.fetch, sent = [], steps = []; let l = [start + think + ping + search + text + end('pause_turn'), start + tool + end('tool_use')], heard = 0;
  globalThis.fetch = async (_, o) => { sent.push(JSON.parse(o.body)); return res(l.shift()); };
  try {
    const r = await Q.suggest({ kind: 'out', place: 'Café', pics: [] }, { step: (k, x) => steps.push(x ? `${k} ${x}` : k), heard: () => heard++ });
    assert.equal(r.where, 'Café'); assert.equal(r.options[0].items[0].basis, 'published'); assert.ok(heard > 50 && sent[0].stream === true);
    assert.deepEqual(steps, ['start', 'search cafe menu', 'found', 'start', 'answer']);
    // a paused turn goes back exactly as it came
    assert.deepEqual(sent[1].messages[1].content, [{ type: 'thinking', thinking: '', signature: 'abc' }, { type: 'server_tool_use', id: 's', name: 'web_search', input: { query: 'cafe menu' } }, { type: 'web_search_tool_result', tool_use_id: 's', content: [{ type: 'web_search_result', url: 'https://grill.test/menu/nutrition', encrypted_content: 'zz' }] }, { type: 'text', text: 'Hi you', citations: [{ url: 'u' }] }]);
    l = [start + tool]; await assert.rejects(Q.suggest({ kind: 'home', text: 'x' }, {}), /connection dropped/);
    l = [start + ev({ type: 'error', error: { message: 'Overloaded' } })]; await assert.rejects(Q.suggest({ kind: 'home', text: 'x' }, {}), /Overloaded/);
    l = [start + block(0, { type: 'tool_use', id: 'u', name: 'suggest_meals', input: {} }, { type: 'input_json_delta', partial_json: '{"opt' }) + end('max_tokens')]; await assert.rejects(Q.suggest({ kind: 'home', text: 'x' }, {}), /cut off/);
  } finally { globalThis.fetch = real; await S.saveSettings({ apiKey: '' }); }
});
console.log(`food checks passed (${n})`);

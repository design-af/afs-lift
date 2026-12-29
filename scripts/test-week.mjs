// The last 7 days of food: which days count, the averages, and whether lifting days need more.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as S from '../src/store.js';
import * as C from '../src/calc.js';
import * as F from '../src/food.js';
import * as W from '../src/foodweek.js';

await S.openStore();
let n = 0;
const t = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error('FAIL', name); throw e; } };
const near = (a, b, tol = 0.5) => assert.ok(Math.abs(a - b) <= tol, `${a} is not near ${b}`);
const meal = { ref: 'my:m', name: 'meal', brand: '', base: 100, n: { ...F.zero(), kcal: 100, p: 8, c: 10, f: 3, fi: 1 }, sv: [] };
const eat = (date, kcal, plan) => F.log([{ food: meal, qty: kcal, u: 'g' }], date, 700, plan);
const today = C.isoDate(new Date()), ago = (k) => C.addDays(today, -k);
const wipe = async () => { for (const c of ['foodlog', 'records', 'sets', 'foodprogs', 'notes']) await S.delMany(c, S.data[c].map((x) => x.id)); await S.saveSettings({ foodTargets: [], foodDays: {}, foodTrain: {} }); };
await S.putMany('exercises', [...Array.from({ length: 4 }, (_, i) => ({ id: 'x' + i, name: 'Lift ' + i, type: 'weight_reps' })), { id: 'walk', name: 'Walk', type: 'distance_time' }]);
const lift = (date, kg = 100) => S.putMany('sets', [0, 1, 2, 3].map((i) => ({ id: `${date}-${i}`, exerciseId: 'x' + i, date, kg, reps: 5, done: true, t: i })));

await t('today counts once it is closed, and only full days are averaged', async () => {
  await wipe(); await F.setTarget({ kcal: 2000, p: 160, c: 200, f: 60 }, ago(60));
  for (let i = 1; i <= 8; i++) await eat(ago(i), 2000);
  await eat(today, 1500);
  let w = W.last7(W.endFor(today));
  assert.equal(w.end, ago(1)); assert.equal(w.from, ago(7)); assert.equal(w.full, 7); near(w.avg.kcal, 2000); near(w.avg.p, 160); near(w.target.fi, 28);
  await F.markDay(today, 'full'); w = W.last7(W.endFor(today)); assert.equal(w.end, today); near(w.avg.kcal, (6 * 2000 + 1500) / 7);
  await F.markDay(today, 'part'); assert.equal(W.endFor(today), ago(1));
  await F.markDay(ago(2), 'part'); await F.remove(F.onDay(ago(3)).map((e) => e.id)); await F.remove(F.onDay(ago(4)).map((e) => e.id)); await eat(ago(4), 400);
  w = W.last7(ago(1)); assert.deepEqual(w.days.map((d) => d.state), ['full', 'full', 'full', 'check', 'none', 'part', 'full']); assert.equal(w.full, 4); near(w.avg.kcal, 2000);
  assert.equal(W.endFor(ago(5)), ago(5)); assert.equal(W.endFor(C.addDays(today, 3)), ago(1));
});
await t('close to target counts as on it; protein and fiber cannot be over', () => {
  assert.equal(W.off('kcal', 2090, 2000), 0); assert.equal(W.off('kcal', 1880, 2000), -120); assert.equal(W.off('p', 200, 160), 0); assert.equal(W.off('p', 140, 160), -20); assert.equal(W.off('f', 80, 60), 20); assert.equal(W.off('p', 140, null), null);
});
await t('a rolling point needs four full days', async () => {
  await wipe(); for (let i = 1; i <= 6; i++) await eat(ago(i), 2000 + i * 10);
  const r = W.rolling(ago(1)); assert.equal(r.points.length, 3); near(r.points.at(-1).y, 2035); assert.equal(r.before.full, 0);
});
await t('a walk is not lifting', async () => {
  await wipe(); await S.put('sets', { id: 'w', exerciseId: 'walk', date: ago(2), kg: 3, reps: 0, secs: 1800, done: true }); await S.put('sets', { id: 'wu', exerciseId: 'x0', date: ago(4), kg: 20, reps: 5, kind: 'warm', done: true }); await lift(ago(3));
  assert.deepEqual([...W.liftDays(ago(7), today)], [ago(3)]);
});
// four weeks: lifting every other day, weight moving `perWeek` kg, on a plan of -0.5% a week from 80 kg
const month = async ({ perWeek, eatLift = 2000, eatRest = 2000, late = 100, prog = true }) => {
  await wipe(); await F.setTarget({ kcal: 2000, p: 160, c: 200, f: 60 }, ago(60));
  if (prog) await S.put('foodprogs', { id: 'p', name: 'Cut', start: ago(40), kg: 80, burn: 2500, phases: [{ rate: -0.5, weeks: 12 }], checkins: [] });
  for (let i = 1; i <= 28; i++) {
    const on = i % 2 === 0; await eat(ago(i), on ? eatLift : eatRest);
    if (on) await lift(ago(i), i <= 14 ? late : 100);
    if (perWeek != null) await S.put('records', { id: 'b' + i, measureId: 'bodyweight', date: ago(i), value: 80 - (perWeek * i) / 7 });
  }
  return W.liftFood(ago(1));
};
await t('lifting days: what the logs support', async () => {
  let x = await month({ perWeek: -0.4 }); assert.equal(x.say, 'no'); assert.equal(x.lift.full, 14); assert.equal(x.rest.full, 14); near(x.weight.perWeek, -0.4, 0.01); near(x.weight.plan, -0.4, 0.01);
  x = await month({ perWeek: -0.9 }); assert.equal(x.say, 'more'); assert.equal(x.more, 500); // capped
  x = await month({ perWeek: -0.65 }); assert.equal(x.week, 1900); assert.equal(x.more, 500);
  x = await month({ perWeek: -0.9, eatLift: 1700 }); assert.equal(x.say, 'reach'); near(x.short, 300);
  x = await month({ perWeek: 0.1 }); assert.equal(x.say, 'over');
  x = await month({ perWeek: -0.4, late: 92 }); assert.equal(x.say, 'shift'); near(x.trend.by, -0.08, 0.001);
  x = await month({ prog: false, perWeek: null }); assert.equal(x.say, 'no'); assert.equal(x.weight, null);
  await S.delMany('sets', S.data.sets.filter((s) => s.date < ago(8)).map((s) => s.id)); assert.equal(W.liftFood(ago(1)).say, 'unknown');
  await S.delMany('sets', S.data.sets.filter((s) => s.date < ago(5)).map((s) => s.id)); assert.equal(W.liftFood(ago(1)).say, 'wait');
});
console.log(`last 7 days checks passed (${n})`);

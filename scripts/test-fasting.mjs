// The rolling fast: windows from the log, the current state, the windows ahead and the reminders.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as S from '../src/store.js';
import * as F from '../src/food.js';
import * as T from '../src/fasting.js';

await S.openStore();
let n = 0;
const t = async (name, fn) => { await S.clear(['foodlog', 'supplog']); await S.saveSettings({ fast: { on: true, hours: 16 }, fastMarks: [], foodDays: {} }); try { await fn(); n++; } catch (e) { console.error('FAIL', name); throw e; } };
const D = '2026-03-10', D1 = '2026-03-11', D2 = '2026-03-12';
const at = (d, h, m = 0) => T.stamp(d, h * 60 + m);
const meal = (d, h, kcal = 500, plan = false) => F.log([{ food: { ref: 'my:x', name: 'x', base: 1, n: { ...F.zero(), kcal } }, qty: 1, u: 'serving' }], d, Math.round(h * 60), plan);

await t('nothing logged: nothing to count', () => { assert.equal(T.status(at(D, 12)).state, 'none'); assert.deepEqual(T.ahead(7, at(D, 12)), []); });
await t('the window runs from the first bite, the fast from the last', async () => {
  await meal(D, 12); await meal(D, 18);
  let s = T.status(at(D, 19)); assert.equal(s.state, 'open'); assert.equal(s.closes, at(D, 20)); assert.equal(s.since, 1);
  s = T.status(at(D, 22)); assert.equal(s.state, 'fast'); assert.equal(s.opens, at(D1, 10)); assert.equal(s.since, 4);
  s = T.status(at(D1, 11)); assert.equal(s.state, 'ready'); assert.equal(s.since, 17);
});
await t('it rolls: a late bite moves the next window', async () => {
  await meal(D, 12); await meal(D, 22);
  assert.equal(T.status(at(D, 23)).opens, at(D1, 14)); assert.equal(T.status(at(D, 23)).first, at(D, 12));
});
await t('eating early starts a new window', async () => {
  await meal(D, 12); await meal(D, 20); await meal(D1, 8);
  const s = T.status(at(D1, 9)); assert.equal(s.first, at(D1, 8)); assert.equal(s.fast, 12); assert.equal(s.closes, at(D1, 16));
});
await t('long gaps between meals stay in a long window', async () => {
  await S.saveSettings({ fast: { on: true, hours: 12 } }); await meal(D, 8); await meal(D, 17);
  assert.equal(T.status(at(D, 18)).first, at(D, 8));
});
await t('black coffee and small supplements do not end a fast; together they can', async () => {
  await meal(D, 12); await meal(D1, 6, 5);
  await S.put('supplog', { id: 'a', date: D1, min: 420, supp: 'a', n: { kcal: 15 } });
  assert.equal(T.status(at(D1, 8)).last, at(D, 12));
  await meal(D1, 7, 15); assert.equal(T.status(at(D1, 8)).last, at(D1, 7));
});
await t('planned and future food does not count', async () => { await meal(D, 12); await meal(D, 13, 500, true); await meal(D, 23); assert.equal(T.status(at(D, 14)).last, at(D, 12)); });
await t('a hole in the log is not a fast', async () => {
  await meal(D, 12); assert.equal(T.status(at(D1, 19)).state, 'stale'); assert.deepEqual(T.ahead(7, at(D1, 19)), []);
  await meal(D2, 12); assert.equal(T.history(7, at(D2, 13)).at(-1).fast, null);
});
await t('food not logged can be marked, and unmarked', async () => {
  await meal(D, 12); await T.mark(at(D, 21)); assert.equal(T.status(at(D, 22)).last, at(D, 21));
  await T.unmark(at(D, 21)); assert.equal(T.status(at(D, 22)).last, at(D, 12));
});
await t('done eating for the day ends the window', async () => {
  await meal(D, 12); await meal(D, 15); await F.markDay(D, 'full'); assert.equal(T.status(at(D, 16)).state, 'fast');
});
await t('the windows ahead follow each other', async () => {
  await meal(D, 12);
  const a = T.ahead(3, at(D, 13)); assert.equal(a.length, 3);
  assert.deepEqual(a.map((w) => [w.open, w.close]), [[at(D, 12), at(D, 20)], [at(D1, 12), at(D1, 20)], [at(D2, 12), at(D2, 20)]]);
});
await t('planned food in a fast is found and can be moved in', async () => {
  await meal(D, 12); await meal(D, 21, 500, true); await meal(D1, 8, 500, true);
  let a = T.ahead(2, at(D, 13));
  assert.deepEqual(a[0].out.map((o) => [o.t, o.to]), [[at(D, 21), at(D, 20)]]);
  assert.deepEqual(a[1].out.map((o) => [o.t, o.to]), [[at(D1, 8), at(D1, 12)]]);
  const undo = await T.fit(a.flatMap((w) => w.out)); a = T.ahead(2, at(D, 13));
  assert.equal(a.flatMap((w) => w.out).length, 0); assert.equal(F.planOn(D)[0].min, 1200);
  await undo(); assert.equal(T.ahead(2, at(D, 13))[0].out.length, 1);
});
await t('picking when to eat next moves when to stop', async () => {
  await meal(D, 13); await T.save({ aim: at(D1, 10) });
  assert.equal(T.status(at(D, 14)).closes, at(D, 18));
  const a = T.ahead(3, at(D, 14)); assert.equal(a[1].open, at(D1, 10)); assert.equal(a[2].open, at(D2, 10));
  await T.save({ aim: at(D1, 5) }); assert.equal(T.status(at(D, 14)).closes, at(D, 21), 'one that leaves no time to eat is ignored');
});
await t('a window past midnight', async () => { await meal(D, 18); const s = T.status(at(D1, 1)); assert.equal(s.state, 'open'); assert.equal(s.closes, at(D1, 2)); });
await t('reminders', async () => {
  await meal(D, 12); assert.deepEqual(T.reminders(at(D, 13)), []);
  await T.save({ notifyOpen: true, notifyClose: true });
  assert.deepEqual(T.reminders(at(D, 13)).map((r) => [r.key, r.at]), [['open', at(D1, 4)], ['close', at(D, 19, 30)]]);
  await T.save({ on: false }); assert.deepEqual(T.reminders(at(D, 13)), []);
});
console.log(`fasting checks passed (${n})`);

// Fasting: windows from the log, closing the day, the current state, the windows ahead and the reminders.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as S from '../src/store.js';
import * as F from '../src/food.js';
import * as T from '../src/fasting.js';

await S.openStore();
let n = 0;
const t = async (name, fn) => { await S.clear(['foodlog', 'supplog']); await S.saveSettings({ fast: { on: true, hours: 16 }, fastDays: {}, fastGoals: [], foodDays: {} }); try { await fn(); n++; } catch (e) { console.error('FAIL', name); throw e; } };
const D = '2026-03-10', D1 = '2026-03-11', D2 = '2026-03-12';
const at = (d, h, m = 0) => T.stamp(d, h * 60 + m);
const meal = (d, h, kcal = 500, plan = false) => F.log([{ food: { ref: 'my:x', name: 'x', base: 1, n: { ...F.zero(), kcal } }, qty: 1, u: 'serving' }], d, Math.round(h * 60), plan);
const close = async (d, when, v = 'full') => { await F.markDay(d, v); await T.closeDay(d, v, when); };
const is = (now, state, o = {}) => { const s = T.status(now); assert.equal(s.state, state); for (const k in o) assert.equal(s[k], o[k], k); };

await t('nothing logged: nothing to count', () => { is(at(D, 12), 'none'); assert.deepEqual(T.ahead(7, at(D, 12)), []); });
await t('the first food opens the window; when it runs out the fast starts', async () => {
  await meal(D, 12); await meal(D, 18);
  is(at(D, 19), 'open', { open: at(D, 12), start: at(D, 20) });
  is(at(D, 22), 'fast', { since: 2, goal: at(D1, 12) });
  is(at(D1, 13), 'ready', { since: 17 });
});
await t('closing the day starts the fast there, and opening it again undoes that', async () => {
  await meal(D, 12); await close(D, at(D, 17)); is(at(D, 18), 'fast', { since: 1, goal: at(D1, 9) });
  await close(D, 0, ''); is(at(D, 18), 'open', { start: at(D, 20) });
});
await t('closing it after the window ran out changes nothing', async () => { await meal(D, 12); await close(D, at(D, 23)); is(at(D, 23, 30), 'fast', { start: at(D, 20) }); });
await t('a day closed as missing some counts too', async () => { await meal(D, 12); await close(D, at(D, 17), 'part'); is(at(D, 18), 'fast', { start: at(D, 17) }); });
await t('food after closing starts the fast over', async () => { await meal(D, 12); await close(D, at(D, 17)); await meal(D, 21); is(at(D, 22), 'fast', { start: at(D, 21), late: true }); });
await t('a snack after midnight is still the day before', async () => { await meal(D, 12); await meal(D1, 1); is(at(D1, 2), 'fast', { day: D, start: at(D1, 1) }); });
await t('the next day opens with its first food, however long the fast was', async () => {
  await meal(D, 12); await meal(D1, 8); is(at(D1, 9), 'open', { open: at(D1, 8), fast: 12, start: at(D1, 16) });
});
await t('black coffee and small supplements do not open a window; together they can', async () => {
  await meal(D, 12); await meal(D1, 6, 5); await S.put('supplog', { id: 'a', date: D1, min: 420, supp: 'a', n: { kcal: 15 } });
  is(at(D1, 8), 'fast', { day: D }); await meal(D1, 7, 15); is(at(D1, 8), 'open', { open: at(D1, 7) });
});
await t('planned and future food does not count', async () => { await meal(D, 13, 500, true); await meal(D, 23); is(at(D, 14), 'none'); });
await t('food changed back to a plan takes back the window it opened', async () => {
  await meal(D, 12); await close(D, at(D, 17)); const [e] = await meal(D1, 6); is(at(D1, 7), 'open', { day: D1 });
  await F.unhad([e.id]); is(at(D1, 7), 'fast', { day: D, start: at(D, 17), since: 14 });
});
await t('a hole in the log is not a fast', async () => {
  await meal(D, 12); is(at(D2, 3), 'stale'); assert.deepEqual(T.ahead(7, at(D2, 3)), []);
  await meal(D2, 12); assert.equal(T.history(7, at(D2, 13)).at(-1).fast, null);
});
await t('times can be put right by hand', async () => {
  await T.setOpen(D, at(D, 10)); is(at(D, 11), 'open', { open: at(D, 10) }); await meal(D, 12); is(at(D, 13), 'open', { start: at(D, 18) });
  await T.setStart(D, at(D, 15)); is(at(D, 16), 'fast', { start: at(D, 15) });
});
await t('a day marked complete before there was a time for it ended with its last food', async () => { await meal(D, 12); await meal(D, 15); await F.markDay(D, 'full'); is(at(D, 16), 'fast', { start: at(D, 15) }); });
await t('the windows ahead follow each other, or the first food planned', async () => {
  await meal(D, 12); let a = T.ahead(3, at(D, 13));
  assert.deepEqual(a.map((w) => [w.open, w.close]), [[at(D, 12), at(D, 20)], [at(D1, 12), at(D1, 20)], [at(D2, 12), at(D2, 20)]]);
  await meal(D1, 14, 500, true); a = T.ahead(3, at(D, 13)); assert.equal(a[1].open, at(D1, 14)); assert.equal(a[2].open, at(D2, 14));
});
await t('planned food in a fast is found and can be moved in', async () => {
  await meal(D, 12); await meal(D, 21, 500, true); await meal(D1, 8, 500, true);
  let a = T.ahead(2, at(D, 13));
  assert.deepEqual(a.map((w) => w.out.map((o) => [o.t, o.to])), [[[at(D, 21), at(D, 20)]], [[at(D1, 8), at(D1, 12)]]]);
  const undo = await T.fit(a.flatMap((w) => w.out)); assert.equal(T.ahead(2, at(D, 13)).flatMap((w) => w.out).length, 0); assert.equal(F.planOn(D)[0].min, 1200);
  await undo(); assert.equal(T.ahead(2, at(D, 13))[0].out.length, 1);
});
await t('what the widgets read', async () => {
  assert.deepEqual(T.spans(at(D, 13)), []); await meal(D, 12); assert.equal(T.closed(D), false);
  assert.deepEqual(T.spans(at(D, 13)), [{ k: 'open', from: at(D, 12), to: at(D, 20) }, { k: 'fast', from: at(D, 20), to: at(D1, 12) }]);
  await close(D, at(D, 17)); assert.deepEqual(T.spans(at(D, 18)), [{ k: 'fast', from: at(D, 17), to: at(D1, 9) }]); assert.equal(T.closed(D), true);
  await T.save({ on: false }); assert.deepEqual(T.spans(at(D, 18)), []); assert.equal(T.closed(D), true);
});
await t('reminders', async () => {
  await meal(D, 12); assert.deepEqual(T.reminders(at(D, 13)), []);
  await T.save({ notifyOpen: true, notifyClose: true });
  assert.deepEqual(T.reminders(at(D, 13)).map((r) => [r.key, r.at]), [['open', at(D1, 12)], ['close', at(D, 19, 30)]]);
  await close(D, at(D, 17)); assert.deepEqual(T.reminders(at(D, 18)).map((r) => [r.key, r.at]), [['open', at(D1, 9)]]);
  await T.save({ on: false }); assert.deepEqual(T.reminders(at(D, 13)), []);
});
await t('each day against its target: met, missed, still going, not known', async () => {
  await meal(D, 12); await meal(D1, 11); const one = (d, now) => T.byDay(D, D2, now).get(d);
  assert.deepEqual(one(D1, at(D1, 12)), { fast: 15, goal: 16, met: false, live: false }); assert.equal(one(D, at(D1, 12)), undefined);
  assert.deepEqual(one(D2, at(D2, 10)), { fast: 15, goal: 16, met: false, live: true }); assert.equal(one(D2, at(D2, 11)).met, true); // fasted long enough before eating
  await meal(D2, 12); assert.deepEqual(one(D2, at(D2, 13)), { fast: 17, goal: 16, met: true, live: false });
});
await t('picking other hours leaves the days before as they were', async () => {
  await meal(D, 12); await meal(D1, 12); await T.save({ hours: 18 }, at(D2, 9));
  assert.equal(T.goalOn(D1), 16); assert.equal(T.goalOn(D2), 18); assert.equal(T.byDay(D, D2, at(D2, 9)).get(D1).met, true);
  is(at(D2, 9), 'fast', { start: at(D1, 20), goal: at(D2, 14) }); await meal(D2, 13); assert.deepEqual(T.byDay(D, D2, at(D2, 14)).get(D2), { fast: 17, goal: 18, met: false, live: false });
  await T.save({ hours: 14 }, at(D2, 14)); assert.equal(T.byDay(D, D2, at(D2, 14)).get(D2).met, true); assert.equal(S.settings.fastGoals.length, 2);
});
console.log(`fasting checks passed (${n})`);

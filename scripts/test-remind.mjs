// Weigh-in and check-in reminders: once a week, only while one is owed, and never when switched off.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as S from '../src/store.js';
import * as C from '../src/calc.js';
import * as R from '../src/remind.js';

await S.openStore();
const on = (d, h = 10) => +new Date(`${d}T${String(h).padStart(2, '0')}:00:00`);
const list = (now) => R.reminders(now).map((r) => `${r.week ? `check ${r.week}` : 'weigh'}${r.weigh ? '+' : ''} ${C.isoDate(new Date(r.at))} ${new Date(r.at).getHours()}`);
const weigh = (date) => S.put('records', { id: 'w' + date, measureId: 'bodyweight', date, value: 80 });
const now = on('2027-01-06');

assert.deepEqual(list(now), []); assert.equal(R.weighDue('2027-01-06'), false); // nothing to go on: silent
await weigh('2027-01-04');
assert.deepEqual(list(now), ['weigh 2027-01-11 8', 'weigh 2027-01-18 8', 'weigh 2027-01-25 8', 'weigh 2027-02-01 8']);
assert.equal(R.weighDue('2027-01-10'), false); assert.equal(R.weighDue('2027-01-11'), true);
// missed: still once a week, however often the app is opened
assert.equal(list(on('2027-01-11', 7))[0], 'weigh 2027-01-11 8'); assert.equal(list(on('2027-01-11', 9))[0], 'weigh 2027-01-18 8'); assert.equal(list(on('2027-01-14'))[0], 'weigh 2027-01-18 8');
await weigh('2027-01-06'); assert.equal(list(now)[0], 'weigh 2027-01-13 8'); // one logged puts it off
const p = { id: 'np', name: 'Cut', start: '2026-12-30', phases: [{ rate: -0.5, weeks: 3 }], checkins: [], ended: null };
await S.put('foodprogs', p);
assert.deepEqual(list(now).slice(0, 2), ['check 2+ 2027-01-13 8', 'check 3+ 2027-01-20 8']); // the same day shares one, and week 1's has passed
assert.deepEqual(list(now), ['check 2+ 2027-01-13 8', 'check 3+ 2027-01-20 8', 'weigh 2027-01-27 8', 'weigh 2027-02-03 8']);
await S.put('foodprogs', { ...p, checkins: [{ week: 2 }] }); assert.equal(list(now)[0], 'check 3+ 2027-01-20 8');
await S.put('foodprogs', p);
await R.save({ weigh: false, at: 1230 }); assert.deepEqual(list(now), ['check 1 2027-01-06 20', 'check 2 2027-01-13 20', 'check 3 2027-01-20 20']);
await R.save({ check: false }); assert.deepEqual(list(now), []);
await R.save({ weigh: true }); assert.equal(list(now).length, 4);
assert.equal(new Set(R.reminders(now).map((r) => r.key)).size, 4);
console.log('reminder checks passed');

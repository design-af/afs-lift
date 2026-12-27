// Calendar plan: nothing shows until it's built out; weekly rest days; push back / pull in by several days.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as S from '../src/store.js';
import * as C from '../src/calc.js';
import * as P from '../src/programs.js';

await S.openStore();
await S.put('exercises', { id: 'bp', name: 'Bench Press', type: 'weight_reps' });
const items = [{ id: 'it1', exerciseId: 'bp', sets: 1, reps: 8, mode: 'progress', rule: 'linear', startKg: 60 }];
const start = (weeks) => S.put('programs', { id: 'p1', name: 'Test', weeks, deloadWeeks: [], run: { id: 'r1', start: '2026-01-01' }, days: ['A', 'B', 'C'].map((name, i) => ({ name, items: items.map((x) => ({ ...x, id: x.id + i })) })) });
const t = C.isoDate(new Date()), at = (n) => C.addDays(t, n), far = at(120);
const snap = () => JSON.stringify([S.settings.restDays || {}, P.builtUntil(), [...P.forecast(far)], S.data.notes, S.data.sets]);

await start(0);
assert.equal(P.forecast(far).size, 0, 'empty until built out');
assert.ok(P.forecast(far, { all: true }).size > 100, 'the order is still known');

// 4 weeks resting on tomorrow's weekday
const dow = C.parseIso(at(1)).getDay();
const empty = snap();
const undoBuild = await P.buildPlan(4, [dow]);
let fc = P.forecast(far);
assert.equal(fc.size, 24);
assert.deepEqual([1, 8, 15, 22].map((n) => [P.isRestDay(at(n)), fc.has(at(n))]), Array(4).fill([true, false]));
assert.equal([...fc.keys()].pop(), at(27), 'stops at the end of the stretch');
await undoBuild();
assert.equal(snap(), empty, 'undo empties it again');

// building again replaces the old rest days, also past a shorter stretch
await P.buildPlan(4, [dow]);
await P.buildPlan(2, [(dow + 1) % 7]);
assert.deepEqual(Object.keys(S.settings.restDays).sort(), [at(2), at(9)]);
assert.equal(P.forecast(far).size, 12);

// push back 3 days: 3 rest days, everything later moves by 3, nothing falls off the end
await S.put('notes', { id: at(5), text: 'mine' });
const before = snap(), days = [...P.forecast(far)];
const undoPush = await P.shiftPlan(at(3), 3);
assert.deepEqual([3, 4, 5].map((n) => P.isRestDay(at(n))), [true, true, true]);
assert.deepEqual([...P.forecast(far)], days.map(([d, f]) => [d >= at(3) ? C.addDays(d, 3) : d, f]));
assert.equal(S.get('notes', at(8)).text, 'mine');
// pull in 3 is the exact opposite; more rest days than there are is refused
assert.equal(P.restRun(at(3)), 3);
assert.match(P.shiftCheck(at(3), -4), /rest day/);
const pushed = snap();
await S.put('notes', { id: at(4), text: 'on a rest day' });
await S.put('notes', { id: at(7), text: 'lands on it' });
const undoPull = await P.shiftPlan(at(3), -3);
assert.deepEqual([...P.forecast(far)], days);
assert.equal(S.get('notes', at(4)).text, 'on a rest day\nlands on it', 'both notes are kept');
await undoPull();
assert.equal(S.get('notes', at(4)).text, 'on a rest day');
await S.delMany('notes', [at(4), at(7)]);
assert.equal(snap(), pushed);
await undoPush();
assert.equal(snap(), before, 'undo puts it all back');
await S.del('notes', at(5));

// a workout already set up keeps its day, even on the weekly rest day and past the built stretch
await P.clearPlan();
assert.equal(P.forecast(far).size, 0);
await P.startSession(S.get('programs', 'p1'), 1, 0, at(1));
assert.deepEqual([...P.forecast(far)], [[at(1), { wk: 1, dy: 0, setUp: true }]]);
await P.buildPlan(1, [dow]);
assert.equal(P.isRestDay(at(1)), false);
assert.equal(P.forecast(far).size, 7);
await P.clearPlan();
await S.delMany('sets', S.data.sets.map((s) => s.id));

// a program that ends inside the stretch: no rest days after its last workout
await start(2);
const o = P.planOut(4, [dow]);
assert.deepEqual([o.days.size, o.nRest, o.ends, o.last], [6, 1, true, at(6)]);
assert.equal(P.planOut(1, [0, 1, 2, 3, 4, 5, 6]).days.size, 0);
assert.equal(P.planOut(1, []).ends, true);
// once today is logged, the stretch starts tomorrow
await S.put('sets', { id: 'x', date: t, exerciseId: 'bp', kg: 60, reps: 8, done: true });
assert.equal(P.planOut(1, []).from, at(1));
console.log('plan checks passed');

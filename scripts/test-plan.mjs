// Calendar plan: nothing shows until it's built out; rest days follow program days; push back / pull in.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as S from '../src/store.js';
import * as C from '../src/calc.js';
import * as P from '../src/programs.js';

await S.openStore();
await S.put('exercises', { id: 'bp', name: 'Bench Press', type: 'weight_reps' });
const start = async (weeks, names = ['A', 'B', 'C', 'D']) => {
  await S.delMany('sets', S.data.sets.map((s) => s.id));
  await S.saveSettings({ restDays: {} });
  await S.put('programs', { id: 'p1', name: 'Test', weeks, deloadWeeks: [], run: { id: 'r1', start: '2026-01-01' }, days: names.map((name, i) => ({ name, items: [{ id: 'it' + i, exerciseId: 'bp', sets: 1, reps: 8, mode: 'progress', rule: 'linear', startKg: 60 }] })) });
};
const t = C.isoDate(new Date()), at = (n) => C.addDays(t, n), far = at(400);
const did = (n, wk, dy) => S.put('sets', { id: `d${wk}${dy}`, date: at(n), exerciseId: 'bp', kg: 60, reps: 8, done: true, prog: 'p1', run: 'r1', wk, dy, item: 'it' + dy });
// the coming days as text from today: a letter per workout, r for rest, . for empty
const line = (n) => { const f = P.forecast(far); return Array.from({ length: n }, (_, i) => (f.has(at(i)) ? 'ABCD'[f.get(at(i)).dy] : P.isRestDay(at(i)) ? 'r' : '.')).join(''); };
const snap = () => JSON.stringify([S.settings.restDays || {}, line(60), S.data.notes, S.data.sets]);
const rest = [0, 1, 0, 2]; // A B rest C D rest rest

await start(0);
assert.equal(line(9), '.........', 'empty until built out');
assert.deepEqual(P.nextUnplanned(), { wk: 1, dy: 0 });

// starts the day after the selected one, and the next build carries on after the first with its rest days
const empty = snap();
const undoBuild = await P.buildPlan(1, rest, t);
assert.equal(line(10), '.ABrCDrr..');
assert.equal(P.planEnd(), at(7));
await P.buildPlan(1, rest, at(2));
assert.equal(line(17), '.ABrCDrrABrCDrr..', 'after what is planned, whatever day is selected before it');
await P.buildPlan(1, rest, at(16));
assert.equal(line(25), '.ABrCDrrABrCDrr..ABrCDrr.', 'a later selected day leaves the days between empty');
await undoBuild();
assert.equal(snap(), empty, 'undo empties it again');
await P.buildPlan(1, rest, at(-5));
assert.equal(line(8), 'ABrCDrr.', 'never before today');

// push back 3 from B, pull in, undo
const before = snap();
const undoPush = await P.shiftPlan(at(1), 3);
assert.equal(line(11), 'ArrrBrCDrr.');
assert.equal(P.restRun(at(1)), 3);
assert.match(P.shiftCheck(at(1), -4), /rest day/);
await P.shiftPlan(at(1), -2);
assert.equal(line(9), 'ArBrCDrr.');
await P.shiftPlan(at(1), -1);
assert.equal(line(8), 'ABrCDrr.');
await undoPush();
assert.equal(snap(), before);
// from the first planned day, and from inside a rest
await P.shiftPlan(at(0), 2);
assert.equal(line(10), 'rrABrCDrr.');
await P.shiftPlan(at(0), -2);
await P.shiftPlan(at(2), 1);
assert.equal(line(9), 'ABrrCDrr.');
await P.shiftPlan(at(3), -1);
// notes move, and one already on the filled rest day is kept
await S.put('notes', { id: at(2), text: 'on a rest day' });
await S.put('notes', { id: at(3), text: 'lands on it' });
const undoPull = await P.shiftPlan(at(2), -1);
assert.equal(line(7), 'ABCDrr.');
assert.equal(S.get('notes', at(2)).text, 'on a rest day\nlands on it');
await undoPull();
assert.equal(line(8), 'ABrCDrr.');
assert.equal(S.get('notes', at(2)).text, 'on a rest day');
await S.delMany('notes', [at(2), at(3)]);

// a rest day you mark or unmark yourself
await P.setRestDay(at(1), true);
assert.equal(line(9), 'ArBrCDrr.', 'the plan steps over it, rest days still follow B');
await P.setRestDay(at(1), false);
await P.setRestDay(at(2), false);
assert.equal(line(8), 'AB.CDrr.');
await P.clearPlan();
assert.equal(line(8), '........');
assert.deepEqual(S.settings.restDays, {});

// skipping a workout: the next one takes its day
await P.buildPlan(2, rest, at(-1));
await P.skip(S.get('programs', 'p1'), 1, 1);
assert.equal(line(13), 'ACDrrABrCDrr.');

// a missed day: everything waits, rest stays after its workout
await start(0);
const setPlan = (off) => S.put('programs', { ...S.get('programs', 'p1'), run: { id: 'r1', start: '2026-01-01', sched: [[0, 0], [1, 1], [3, 0], [4, 2], [7, 0], [8, 1]].map(([n, r], i) => ({ wk: 1 + (i >> 2), dy: i % 4, d: at(off + n), r })) } });
await setPlan(-2); // A was due two days ago, not done
assert.equal(line(10), 'ABrCDrrABr');
await did(-1, 1, 0); // A done a day late: B lands today, then rest
assert.equal(line(9), 'BrCDrrABr');
await did(0, 1, 1); // B done today: rest tomorrow
assert.equal(line(9), '.rCDrrABr');
// done early: the rest comes forward too
await start(0);
await setPlan(1); // A tomorrow
await did(0, 1, 0);
assert.equal(line(9), '.BrCDrrAB');

// the last workout you did rests first; a set-up workout keeps its day and counts as planned
await start(0);
await did(-1, 1, 0); await did(0, 1, 1);
await P.buildPlan(1, rest, t);
assert.equal(line(10), '.rCDrrABr.');
await start(0);
await P.startSession(S.get('programs', 'p1'), 1, 0, at(2));
await P.buildPlan(1, rest, t);
assert.equal(line(11), '..ABrCDrrA.');
await P.clearPlan();
assert.equal(line(5), '..A..', 'set-up workouts stay');

// the program's end, and what the rest picker starts from
await start(2, ['A', 'B', 'C']);
let o = P.planOut(4, [0, 0, 1], t);
assert.deepEqual([o.workouts, o.nRest, o.ends], [6, 2, true]);
assert.equal(P.planOut(1, [0, 0, 1], t).ends, false);
await P.buildPlan(4, [0, 0, 1], t);
assert.equal(P.planOut(1, [0, 0, 1], t).workouts, 0);
assert.deepEqual(P.restPattern(S.get('programs', 'p1')), [0, 0, 1], 'remembers your choice');
await start(0);
await S.put('programs', { ...S.get('programs', 'p1'), restAfter: undefined });
assert.equal(P.restPattern(P.active()).reduce((a, b) => a + b), 3, 'a 7-day week to begin with');
for (const [n, wk, dy] of [[-14, 1, 0], [-13, 1, 1], [-11, 1, 2], [-10, 1, 3], [-7, 2, 0]]) await did(n, wk, dy);
assert.deepEqual(P.restPattern(P.active()), [0, 1, 0, 2], 'then what you have been doing');

// Rest: a planned workout makes room, tapping again fills it; an empty day is only marked
await start(0);
await P.buildPlan(1, rest, at(-1));
let was = snap();
let undo = await P.toggleRest(at(1));
assert.equal(line(9), 'ArBrCDrr.');
await undo();
assert.equal(snap(), was);
await P.toggleRest(at(1)); await P.toggleRest(at(1));
assert.equal(line(9), 'ABrCDrr..');
await P.toggleRest(at(8));
assert.equal(line(10), 'ABrCDrr.r.');
await P.toggleRest(at(8));
assert.equal(line(10), 'ABrCDrr...');

// Delete: the day empties and nothing moves; the program goes on past it while later days are planned
const skipped = () => P.active().run.skipped || [];
undo = await P.deletePlanned(at(1));
assert.equal(line(8), 'A..CDrr.');
assert.deepEqual(skipped(), ['1|1']);
await undo();
assert.equal(line(8), 'ABrCDrr.');
assert.deepEqual(skipped(), []);
await P.deletePlanned(at(2));
assert.equal(line(8), 'AB.CDrr.', 'a rest day');
await P.deletePlanned(at(4));
assert.deepEqual(skipped(), [], 'the last one is only unplanned');
await P.deletePlanned(at(1)); await P.deletePlanned(at(3));
assert.equal(line(8), 'A.......');
assert.deepEqual(skipped(), [], 'nothing planned after them: none are lost');
assert.deepEqual(P.nextUnplanned(), { wk: 1, dy: 1 });
// a set-up day loses its sets, and undo brings them back
await P.clearPlan();
await P.startSession(P.active(), 1, 0, at(1));
was = snap();
undo = await P.deletePlanned(at(1));
assert.equal(S.data.sets.length, 0);
await undo();
assert.equal(snap(), was);
console.log('plan checks passed');

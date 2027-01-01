// Moving what's unfinished to another day, and the workout clock staying on the day it ran.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as S from '../src/store.js';
import * as C from '../src/calc.js';
import * as P from '../src/programs.js';
import * as T from '../src/programTag.js';
import * as K from '../src/clock.js';
import { planSets, tookMins, usualTime } from '../src/usual.js';

await S.openStore();
const t = C.isoDate(new Date()), at = (n) => C.addDays(t, n), y = at(-1), H = 3600e3;
const y0 = K.dayStart(y) + 10 * H; // yesterday 10:00
const now = Date.now();
await S.putMany('exercises', ['a', 'b', 'c'].map((id) => ({ id, name: id, type: 'weight_reps' })));
await S.put('programs', { id: 'p1', name: 'Test', weeks: 0, deloadWeeks: [], run: { id: 'r1', start: y }, days: ['A', 'B'].map((name, d) => ({ name, items: ['a', 'b', 'c'].map((x) => ({ id: `${x}${d}`, exerciseId: x, sets: 2, reps: 8, mode: 'progress', rule: 'linear', startKg: 60 })) })) });
const set = (id, date, i, done, ms) => ({ id, date, exerciseId: id[0], kg: 60, reps: 8, t: i, done, ...(ms ? { at: ms } : {}), prog: 'p1', run: 'r1', wk: 1, dy: 0, item: id[0] + '0' });
// yesterday: a done, b half done, c not started; reordered c before b, b and c a superset
const seed = async (notes = []) => {
  await S.delMany('sets', S.data.sets.map((s) => s.id));
  await S.delMany('notes', S.data.notes.map((n) => n.id));
  await S.putMany('sets', [set('a1', y, 1, true, y0), set('a2', y, 2, true, y0 + 3e5), set('b1', y, 3, true, y0 + 6e5), set('b2', y, 4, false), set('c1', y, 5, false), set('c2', y, 6, false)]);
  await S.putMany('notes', [{ id: 'w|' + y, start: y0 - 12e4, end: y0 + H }, { id: 'ord|' + y, order: ['a', 'c', 'b'] }, { id: 'ss|' + y, groups: [['b', 'c']] }, { id: `${y}|b`, text: 'tight' }, { id: `${y}|c`, text: 'slow' }, ...notes]);
};
const ids = (d) => S.data.sets.filter((s) => s.date === d).sort(C.setOrder).map((s) => s.id).join(' ');
const snap = () => JSON.stringify([S.data.sets, S.data.notes].map((l) => [...l].sort((a, b) => (a.id < b.id ? -1 : 1))));

// what's unfinished moves; what's logged, and its time, stay
await seed();
assert.deepEqual([T.leftOver(t).date, T.leftOver(t).sets.length], [y, 3]);
let was = snap();
let r = await T.moveDay(y, t, null, true);
assert.deepEqual([r.sets, r.whole, ids(y), ids(t)], [3, false, 'a1 a2 b1', 'c1 c2 b2']);
assert.equal(K.clockOf(y).end, y0 + H);
assert.equal(K.clockOf(t), undefined, 'today has no clock until you start');
assert.deepEqual(K.ticks(t), []);
assert.deepEqual(P.supersets(t), [['b', 'c']]);
assert.ok(S.get('notes', `${y}|b`) && !S.get('notes', `${t}|b`), 'b keeps its note with its logged set');
assert.ok(!S.get('notes', `${y}|c`) && S.get('notes', `${t}|c`), "c's note goes with it");
assert.deepEqual(P.movedOut(y).map((m) => [m.exId, m.done]).sort(), [['b', false], ['c', false]]);
assert.equal(T.leftOver(t), null);
const next = P.status(S.get('programs', 'p1')).next;
assert.deepEqual([next.wk, next.dy], [1, 1], 'the program goes on to its next day');
await r.undo();
assert.equal(snap(), was);

// chosen ones only, onto a day with its own program day: they join the end and the day keeps its name
await seed();
await S.put('sets', { ...set('a9', t, now, false), dy: 1, item: 'a1' });
await T.moveDay(y, t, ['c'], true);
assert.equal(ids(t), 'a9 c1 c2');
assert.equal(P.dayTag(S.data.sets.filter((s) => s.date === t).reverse()).dy, 1);
await T.leaveOver(y);
assert.equal(T.leftOver(t), null, 'left alone once you say so');

// everything, logged sets too: the time already spent doesn't start today's clock
for (const w of [{ start: y0 - 12e4 }, { start: y0 - 12e4, end: y0 + H }]) {
  await seed(); await S.put('notes', { id: 'w|' + y, ...w });
  was = snap();
  r = await T.moveDay(y, t);
  assert.deepEqual([r.whole, ids(y)], [true, '']);
  assert.ok(!S.get('notes', 'w|' + t) && !S.get('notes', 'w|' + y));
  assert.deepEqual(K.ticks(t), []);
  await r.undo();
  assert.equal(snap(), was);
}
// correcting the date of a past workout keeps how long it took
await seed();
await T.moveDay(y, at(-3));
assert.equal(K.clockOf(at(-3)).end - K.clockOf(at(-3)).start, H + 12e4);
await T.moveDay(at(-3), at(-2));
assert.equal(K.clockOf(at(-2)).end - K.clockOf(at(-2)).start, H + 12e4);

// days already saved with an earlier day's clock put themselves right
const w = 'w|' + t, day0 = K.dayStart(t);
await seed();
assert.deepEqual(K.fit({ id: w, start: y0 }, t), { id: w });
assert.deepEqual(K.fit({ id: w, start: y0, end: y0 + H, pausedMs: 5 }, t), { id: w });
await S.put('sets', set('a8', t, now, true, day0 + 1000));
assert.deepEqual(K.fit({ id: w, start: y0, end: day0 + H, pausedMs: 5 }, t), { id: w, start: day0 + 1000 - 12e4, end: day0 + H });
assert.deepEqual(K.fit({ id: w, start: day0 + 5, pausedMs: 5 }, t), { id: w, start: day0 + 5, pausedMs: 5 }, 'its own is left alone');
// a workout past midnight keeps its late sets
await S.put('sets', set('b7', y, now, true, day0 + H));
assert.ok(K.ticks(y).includes(day0 + H));
// how long a program day takes you
const day = async (n, dy, mins, { sets = 6, lastAt = mins - 2, ...x } = {}) => {
  const d = at(-n), s0 = K.dayStart(d) + 10 * H;
  await S.putMany('sets', Array.from({ length: sets }, (_, i) => ({ id: `u${n}-${i}`, date: d, exerciseId: 'a', kg: 60, reps: 8, done: true, at: s0 + ((lastAt * (i + 1)) / sets) * 6e4, prog: 'p1', run: 'r0', wk: 1, dy, ...x })));
  if (mins) await S.put('notes', { id: 'w|' + d, start: s0, end: s0 + mins * 6e4 });
  return d;
};
const P1 = S.get('programs', 'p1');
await S.delMany('sets', S.data.sets.map((s) => s.id)); await S.delMany('notes', S.data.notes.map((n) => n.id));
assert.equal(usualTime(P1, 0, t), null);
await day(20, 1, 90);
assert.deepEqual(usualTime(P1, 0, t), { mins: 90, n: 1, day: false }, 'this day never done: any workout');
await day(15, 0, 60); await day(10, 0, 70);
assert.deepEqual(usualTime(P1, 0, t), { mins: 65, n: 2, day: true });
assert.equal(planSets(P1, 0, 1), 6);
await day(8, 0, 20, { sets: 1 });
assert.equal(usualTime(P1, 0, t).n, 2, 'one cut short is left out');
const left = await day(6, 0, 280, { lastAt: 50 });
assert.equal(Math.round(tookMins(left)), 80, 'a clock left running stops 30 min after the last set');
await day(5, 0, 0, { at: undefined });
assert.equal(usualTime(P1, 0, t).n, 3, 'no time known: left out');
assert.equal(usualTime(P1, 0, at(-9)).mins, 65, 'only workouts before the day shown');
// skipping an exercise: the day counts whole, at that day's pace
await S.delMany('sets', S.data.sets.map((s) => s.id)); await S.delMany('notes', S.data.notes.map((n) => n.id));
await day(12, 0, 60, { sets: 6 }); await day(9, 0, 50, { sets: 5 });
assert.equal(usualTime(P1, 0, t).mins, 60, '5 of 6 sets in 50 min is 60');
await day(7, 0, 90, { sets: 9 });
assert.equal(usualTime(P1, 0, t).mins, 70, 'extra sets are left as they were');
await day(4, 0, 20, { sets: 2 });
assert.equal(usualTime(P1, 0, t).n, 3, 'under half the sets is left out');

console.log('move and clock checks passed');

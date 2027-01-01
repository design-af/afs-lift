// Swapping an exercise in the middle of a workout: its sets and weights, the program, and undo.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as S from '../src/store.js';
import * as C from '../src/calc.js';
import * as P from '../src/programs.js';

await S.openStore();
const t = C.isoDate(new Date()), ago = (n) => C.addDays(t, -n);
const kg = (lb) => lb * C.KG_PER_LB, lb = (x) => Math.round(x / C.KG_PER_LB);
await S.putMany('exercises', [['one', 'One-Arm Lat Pulldown', 90], ['mach', 'Pulldown Machine'], ['row', 'Seated Cable Row', 150], ['odd', 'Jungle Gym Thing'], ['curl', 'Hammer Curl', 50]].map(([id, name, max]) => ({ id, name, type: 'weight_reps', ...(max ? { max1rm: kg(max), maxDate: ago(5) } : {}) })));
const block = (id, sets, reps) => ({ id, name: id, sets, reps, repMax: 0, mode: 'rpe', rpe: 9, rule: 'none', startKg: 0 });
const item = (id, exerciseId, blocks) => ({ id, exerciseId, blocks, sets: blocks[0].sets, reps: blocks[0].reps, note: 'Cue' });
const program = () => ({ id: 'p', name: 'Plan', weeks: 6, deloadWeeks: [], history: [], run: { id: 'r', start: ago(1) }, days: [{ id: 'd', name: 'Pull', items: [item('i1', 'one', [block('main', 2, 10), block('back', 1, 20)]), item('i2', 'curl', [block('c', 2, 12)])] }] });
const day = (id, d = t) => S.data.sets.filter((s) => s.date === d && (!id || s.exerciseId === id)).sort(C.setOrder);
const open = (id) => day(id).filter((s) => !C.isDone(s));
const shape = (l) => l.map((s) => `${s.block || s.kind}:${s.reps}`).join(' ');
async function start(done = 0, p = program()) {
  await S.delMany('sets', S.data.sets.map((s) => s.id)); await S.delMany('notes', S.data.notes.map((n) => n.id));
  await S.put('programs', p); await P.startSession(p, 1, 0, t);
  await S.putMany('sets', day('one').slice(0, done).map((s, i) => ({ ...s, done: true, at: Date.now() + i })));
}
const snap = () => JSON.stringify([S.data.sets, S.data.notes, S.data.programs].map((l) => [...l].sort((a, b) => (a.id < b.id ? -1 : 1))));
const prog = () => S.get('programs', 'p');

// one-arm pulldown to the pulldown machine, in the program, after every set was logged: the machine gets the slot's sets
await start(3);
let was = snap();
let r = await P.swapExercise(t, 'one', 'mach', 'program');
assert.deepEqual([r.moved, r.added, shape(open('mach'))], [0, 3, 'main:10 main:10 back:20']);
assert.ok(day('one').length === 3 && day('one').every(C.isDone), 'what was logged stays');
assert.ok(open('mach').every((s) => s.kg > 0 && s.tkg === s.kg), 'with weights, though the machine was never done');
// 90 lb one-arm max x 180/121 x 0.9 = 120 lb max on the machine; 10 reps at RPE 9 is 73%
assert.equal(lb(open('mach')[0].kg), 90);
assert.equal(prog().days[0].items[0].exerciseId, 'mach');
await P.refreshSession(prog(), 1, 0, t);
assert.equal(shape(open('mach')), 'main:10 main:10 back:20', 'still there when the day is planned again');
await S.putMany('sets', open('mach').slice(0, 1).map((s) => ({ ...s, done: true }))); await P.refreshSession(prog(), 1, 0, t);
assert.equal(shape(open('mach')), 'main:10 back:20');
await r.undo(); assert.equal(snap(), was, 'undo puts everything back');

// partway: the sets left move, nothing else is planned again, and the order and superset follow
await start(1);
await S.put('sets', { ...day('curl')[0], kg: 33, edited: true });
await S.put('sets', { ...day('curl')[1], id: 'x', t: day('curl')[1].t + 1, extra: true });
await S.put('notes', { id: 'ord|' + t, order: ['one', 'curl'] }); await P.setSupersets(t, [['one', 'curl']]);
const curls = JSON.stringify(day('curl')); was = snap();
r = await P.swapExercise(t, 'one', 'mach', 'program');
assert.deepEqual([r.moved, day('one').length, shape(open('mach'))], [2, 1, 'main:10 back:20']);
assert.equal(JSON.stringify(day('curl')), curls, 'other exercises are left alone');
assert.deepEqual([S.get('notes', 'ord|' + t).order, P.supersets(t)], [['one', 'mach', 'curl'], [['one', 'mach', 'curl']]]);
await r.undo(); assert.equal(snap(), was);

// the logged sets were the new exercise all along: nothing of the old one is left, and it keeps its place
await start(1, program()); await S.put('notes', { id: 'ord|' + t, order: ['one', 'curl'] }); await S.put('notes', { id: `${t}|one`, text: 'grip' });
was = snap(); const did = day('one')[0];
r = await P.swapExercise(t, 'one', 'mach', 'program', 'move');
assert.deepEqual([r.moved, r.added, day('one').length, shape(day('mach')), S.get('notes', 'ord|' + t).order], [3, 0, 0, 'main:10 main:10 back:20', ['mach', 'curl']]);
assert.deepEqual([day('mach')[0].kg, day('mach')[0].done, S.get('notes', `${t}|mach`).text], [did.kg, true, 'grip']);
await r.undo(); assert.equal(snap(), was);
await start(3); r = await P.swapExercise(t, 'one', 'mach', 'program', 'move');
assert.deepEqual([day('one').length, day('mach').length, open('mach').length, prog().days[0].items[0].exerciseId], [0, 3, 0, 'mach'], 'all logged: renamed, nothing added');
await start(1);

// next week: the sets done as the other exercise weren't missed
const hit = async () => { await S.putMany('sets', open('mach').map((s) => ({ ...s, done: true }))); await S.putMany('sets', day().map((s) => ({ ...s, date: ago(7) }))); };
await P.swapExercise(t, 'one', 'mach', 'program'); await hit();
let pl = P.plannedBlocks(prog(), prog().days[0].items[0], 2, t)[0];
assert.equal(pl.last, 'hit');
assert.ok(pl.kg > pl.prevTop, 'so the weight goes up');

// a 1RM entered for the new exercise replaces the estimate in today's sets
await start(1); await P.swapExercise(t, 'one', 'mach', 'once'); const before = open('mach')[0].kg;
await S.put('exercises', { ...S.get('exercises', 'mach'), max1rm: kg(200), maxDate: t }); await P.replanPending('mach');
assert.ok(open('mach').length === 2 && open('mach')[0].kg > before);
await S.put('exercises', { ...S.get('exercises', 'mach'), max1rm: 0 });

// a skipped exercise can be swapped: its sets come back as the new one
await start(0); await P.skipExercise(t, 'one'); await P.swapExercise(t, 'one', 'mach', 'once');
assert.ok(open('mach').length === 3 && open('mach').every((s) => !s.skipped && !s.carry) && !day('one').length);

// just today: the program keeps its exercise, and today keeps the swap when planned again, even without weights
await start(0); await P.swapExercise(t, 'one', 'odd', 'once');
assert.ok(open('odd').every((s) => !(s.kg > 0)), 'no max and no standard: no made-up weight');
await P.refreshSession(prog(), 1, 0, t);
assert.deepEqual([open('odd').length, day('one').length, prog().days[0].items[0].exerciseId], [3, 0, 'one']);
await P.swapExercise(t, 'odd', 'one', 'program');
assert.deepEqual([open('one').length, day('odd').length, prog().days[0].items[0].exerciseId], [3, 0, 'one'], 'and back');

// a logged warm-up isn't one of the sets done, and a start weight typed in for the old exercise isn't the new one's
const q = program(); Object.assign(q.days[0].items[0], { blocks: undefined, sets: 3, reps: 8, mode: 'weight', rule: 'linear', startKg: kg(200), warmup: true, warmupSets: 2 });
await start(2, q); assert.equal(day('one')[1].kind, 'warm');
await P.swapExercise(t, 'one', 'mach', 'program');
assert.equal(open('mach').length, 3); assert.ok(!day('one').length, 'warm-ups alone do not keep the old one'); assert.ok(lb(open('mach')[0].kg) < 120);
await start(2, structuredClone(q)); await P.swapExercise(t, 'one', 'mach', 'keep');
assert.equal(lb(open('mach')[0].kg), 200, 'unless you carry it on');

// warm-ups left go along, ramped to the new weight
await start(0, structuredClone(q)); await P.swapExercise(t, 'one', 'mach', 'program');
assert.ok(!day('one').length); const w = day('mach').filter((s) => s.kind === 'warm');
assert.ok(w.length === 2 && w.every((s) => s.kg < open('mach').at(-1).kg));

// a later week where the program itself has another exercise here keeps it
const z = program(); z.days[0].items[0].byWeek = { 4: { exerciseId: 'row' }, 5: { exerciseId: 'row' } };
await start(0, z); await P.swapExercise(t, 'one', 'mach', 'program');
assert.deepEqual([1, 2, 3, 4, 5, 6].map((k) => P.itemAt(prog().days[0].items[0], k).exerciseId), ['mach', 'mach', 'mach', 'row', 'row', 'mach']);

// outside a program: the new exercise's own weight, not the old one's
await S.delMany('sets', S.data.sets.map((s) => s.id));
const free = (id, ex, d, done, k) => ({ id, date: d, exerciseId: ex, kg: kg(k), reps: 10, tkg: kg(k), treps: 10, t: 1, done });
await S.putMany('sets', [free('a', 'one', t, false, 70), free('b', 'row', ago(3), true, 120)]);
await P.swapExercise(t, 'one', 'row', 'once');
assert.equal(lb(day('row')[0].kg), 120);
console.log('swap checks passed');

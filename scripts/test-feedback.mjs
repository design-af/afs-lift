// Feedback → next session: a rough day holds the weight; a normal day progresses.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as S from '../src/store.js';
import * as P from '../src/programs.js';
import * as F from '../src/feedback.js';
import * as L from '../src/loading.js';

await S.openStore();
await S.put('categories', { id: 'c1', name: 'Chest', muscle: 'chest' });
await S.put('exercises', { id: 'bp', name: 'Bench Press', categoryId: 'c1', type: 'weight_reps', muscles: { primary: ['chest'], secondary: [] } });
const item = { id: 'it1', exerciseId: 'bp', sets: 3, reps: 8, mode: 'progress', rule: 'linear', inc: 2.5, startKg: 60 };
const p = { id: 'p1', name: 'Test', run: { id: 'r1', start: '2026-12-01' }, days: [{ name: 'A', items: [item] }], deloadWeeks: [] };
await S.put('programs', p);
// last session: 3×8 at 60 kg, all hit → the plan would add 2.5 kg
for (let i = 0; i < 3; i++) await S.put('sets', { id: 's' + i, date: '2026-12-14', exerciseId: 'bp', kg: 60, reps: 8, done: true, prog: 'p1', run: 'r1', wk: 1, dy: 0, item: 'it1', at: i });
const plan = () => P.plannedBlock(p, item, P.blocksOf(item)[0], 2, '2026-12-21');
let r = plan();
assert.equal(r.kg, 62.5, 'no feedback: progresses');
// workload too much → hold at 60
await F.saveFeedback('2026-12-14', { muscles: { chest: { work: 3, pump: 2 } }, joints: {} });
r = plan();
assert.equal(r.kg, 60, 'too much: holds');
assert.equal(r.fb?.act, 'hold');
assert.match(S.get('notes', '2026-12-14').text, /Chest: pump great, workload too much/);
// joint pain a lot → hold
await F.saveFeedback('2026-12-14', { muscles: { chest: { work: 1 } }, joints: { bp: 3 } });
assert.equal(plan().kg, 60, 'joint pain: holds');
// about right → progresses
await F.saveFeedback('2026-12-14', { muscles: { chest: { work: 1, pump: 1 } }, joints: {} });
assert.equal(plan().kg, 62.5, 'about right: progresses');
// easy + recovered early + low pump → push advice, still progresses
await F.saveFeedback('2026-12-14', { muscles: { chest: { work: 0, sore: 1, pump: 0 } }, joints: {} });
assert.equal(plan().fb?.act, 'push');
// the note keeps your own text and replaces the old summary
await S.put('notes', { ...S.get('notes', '2026-12-14'), text: 'Great session\n\n— Feedback —\nold' });
await F.saveFeedback('2026-12-14', { muscles: { chest: { work: 2 } }, joints: {}, note: 'tired' });
assert.equal(S.get('notes', '2026-12-14').text, 'Great session\n\n— Feedback —\nChest: workload pushed my limits\ntired');
// an extra on program day A aims from the last time it was an extra on day A, not day B's program slot
await S.put('exercises', { id: 'cc', name: 'Cable Crunch', categoryId: 'c1', type: 'weight_reps' });
const put = (id, date, extra) => S.put('sets', { id, date, exerciseId: 'cc', kg: 30, reps: 8, done: true, ...extra });
await S.put('sets', { id: 'a1', date: '2026-12-02', exerciseId: 'bp', kg: 60, reps: 8, done: true, prog: 'p1', run: 'r1', wk: 1, dy: 0, item: 'it1' });
await put('c1', '2026-12-02', {}); // extra on day A
await S.put('sets', { id: 'b1', date: '2026-12-04', exerciseId: 'bp', kg: 60, reps: 8, done: true, prog: 'p1', run: 'r1', wk: 1, dy: 1, item: 'it2' });
await put('c2', '2026-12-04', { prog: 'p1', run: 'r1', wk: 1, dy: 1, item: 'it3' }); // program slot on day B
await S.put('sets', { id: 'a2', date: '2026-12-09', exerciseId: 'bp', kg: 60, reps: 8, done: false, prog: 'p1', run: 'r1', wk: 2, dy: 0, item: 'it1' });
assert.equal(P.lastFreeDay('cc', '2026-12-09'), '2026-12-02', 'extra follows its own program day');
assert.equal(P.lastFreeDay('cc', '2026-12-30'), '2026-12-02', 'a free workout skips program slots when it can');
// imported days linked to the program don't drive progression: a slot's first session here comes from the 1RM
await S.put('exercises', { id: 'vcp', name: 'Vertical Chest Press', categoryId: 'c1', type: 'weight_reps' });
const vItem = { id: 'v1', exerciseId: 'vcp', blocks: [
  { id: 'vb1', name: 'Working sets', sets: 2, reps: 4, repMax: 6, rule: 'double', mode: 'progress', rpe: 10, inc: 2.27 },
  { id: 'vb2', name: 'Back-off', sets: 1, reps: 20, mode: 'progress', rule: 'linear', rpe: 10, inc: 2.27 }] };
const vp = { id: 'p2', name: 'MM', run: { id: 'r2', start: '2026-12-01' }, days: [{ name: 'Upper', items: [vItem] }], deloadWeeks: [] };
await S.put('programs', vp);
const lb = (x) => x / 2.20462;
const dec18 = [[100, 8, 'vb1'], [140, 5, 'vb1'], [180, 3, 'vb2'], [195, 6, 'vb2'], [195, 6, 'vb2'], [120, 20, 'vb2']];
for (const [i, [w, r, b]] of dec18.entries()) await S.put('sets', { id: 'fn' + i, date: '2026-12-18', exerciseId: 'vcp', kg: lb(w), reps: r, done: true, imported: true, t: i, prog: 'p2', run: 'r2', wk: 3, dy: 0, item: 'v1', block: b });
const work = P.plannedBlock(vp, vItem, vItem.blocks[0], 4, '2026-12-24');
const back = P.plannedBlock(vp, vItem, vItem.blocks[1], 4, '2026-12-24');
assert.equal(work.source, 'e1rm', 'working sets start from the 1RM');
assert.ok(work.kg > lb(180) && back.kg < work.kg, `working ${work.kg * 2.20462} lb, back-off ${back.kg * 2.20462} lb`);
console.log('vcp plan:', Math.round(work.kg * 2.20462), 'x', work.reps, '| back-off', Math.round(back.kg * 2.20462), 'x', back.reps);
// a day's 1RM comes from its top working set: 190×12 after an unmarked 120×10 warm-up, not the warm-up
await S.put('exercises', { id: 'pf', name: 'Pec Fly', categoryId: 'c1', type: 'weight_reps' });
for (const [i, [w, r]] of [[120, 10], [190, 12], [190, 12]].entries()) await S.put('sets', { id: 'fnpf' + i, date: '2026-11-29', exerciseId: 'pf', kg: lb(w), reps: r, done: true, imported: true, t: i });
const pf = P.maxOf('pf', null, { from: '2026-11-29' });
assert.equal(Math.round(pf.set.kg * 2.20462), 190, 'top set, not the first set');
assert.equal(pf.set.reps, 12);
// program targets round to what you can load once the exercise's loading is set up
await S.saveSettings({ unit: 'lb' });
const near = (kg, lbs) => Math.abs(kg * 2.20462 - lbs) < 0.01;
await S.put('exercises', { id: 'dbb', name: 'Dumbbell Bench', categoryId: 'c1', type: 'weight_reps', loading: { kind: 'db2', log: 'each', rack: 'db' } });
assert.ok(near(L.snapLoad('dbb', lb(52)), 50) && near(L.snapLoad('dbb', lb(22)), 22.5) && near(L.snapLoad('dbb', lb(27)), 25) && near(L.snapLoad('dbb', lb(28)), 30), 'dumbbells: 2.5s to 25, then 5s');
await S.put('exercises', { ...S.get('exercises', 'dbb'), loading: { kind: 'db2', log: 'total', rack: 'db' } });
assert.ok(near(L.snapLoad('dbb', lb(107.5)), 110), 'two dumbbells logged together: 107.5 → two 55s');
await S.put('exercises', { id: 'lpd', name: 'Lat Pulldown', categoryId: 'c1', type: 'weight_reps', loading: { kind: 'stack' } });
assert.ok(near(L.snapLoad('lpd', lb(155)), 160) && near(L.snapLoad('lpd', lb(152.5)), 150), 'stack: nearest pin, ties up');
await S.put('exercises', { id: 'sq', name: 'Squat', categoryId: 'c1', type: 'weight_reps', loading: { kind: 'barbell', base: lb(45) } });
assert.ok(near(L.snapLoad('sq', lb(226)), 225) && near(L.snapLoad('sq', lb(500)), 500), 'barbell: rounds to plates, never caps past what you own');
assert.ok(near(L.snapLoad('bp', 61), 61 * 2.20462), 'no loading set up: left alone');
// a progression that rounding would undo goes to the next loadable weight up
await S.put('exercises', { ...S.get('exercises', 'bp'), loading: { kind: 'stack' } });
await F.saveFeedback('2026-12-14', { muscles: { chest: { work: 1, pump: 1 } }, joints: {} });
for (let i = 0; i < 3; i++) await S.put('sets', { ...S.get('sets', 's' + i), kg: lb(150) });
const stepped = P.plannedBlock(p, { ...item, startKg: 0 }, P.blocksOf(item)[0], 2, '2026-12-21');
assert.ok(near(stepped.kg, 160), `progression on a 10 lb stack goes 150 → 160 (got ${stepped.kg * 2.20462})`);
console.log('feedback checks passed (19)');

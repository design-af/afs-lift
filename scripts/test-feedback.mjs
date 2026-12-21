// Feedback → next session: a rough day holds the weight; a normal day progresses.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as S from '../src/store.js';
import * as P from '../src/programs.js';
import * as F from '../src/feedback.js';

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
console.log('feedback checks passed (7)');

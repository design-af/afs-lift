// Lifts that come in under their 1RM: which get asked about, and what each answer does.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as S from '../src/store.js';
import * as C from '../src/calc.js';
import * as P from '../src/programs.js';
import { answerDrop, dropFor, drops } from '../src/anomalies.js';
import { liftTrend } from '../src/foodweek.js';

await S.openStore();
await S.saveSettings({ unit: 'lb' });
const today = C.isoDate(new Date()), ago = (n) => C.addDays(today, -n), kg = (w) => C.fromUnit(w, 'lb'), lb = (x) => Math.round(C.toUnit(x, 'lb'));
let n = 0;
const prsFor = (id) => C.markPRs(S.data.sets.filter((s) => s.exerciseId === id), S.get('exercises', id).logSince);
// days: [days ago, weight, reps, more]
async function lift(days, ex = {}) {
  const id = 'e' + n++;
  await S.put('exercises', { id, name: id, type: 'weight_reps', increment: kg(5), ...ex });
  await S.putMany('sets', days.flatMap(([d, w, reps, more]) => [0, 1].map((i) => ({ id: `${id}-${d}-${i}`, exerciseId: id, date: ago(d), kg: kg(w), reps, done: true, t: i, ...more }))));
  return id;
}
const asks = async (days, ex) => !!dropFor(await lift(days, ex));
const HIGH = [[60, 200, 10], [53, 200, 10]];

// ---- what gets asked about
assert.equal(await asks([...HIGH, [20, 120, 10], [13, 120, 10]]), true, 'far under, twice');
assert.equal(await asks([...HIGH, [20, 120, 10]]), false, 'one bad day');
assert.equal(await asks([...HIGH, [20, 170, 10], [13, 170, 10]]), false, 'a bit under, twice');
assert.equal(await asks([...HIGH, [20, 170, 10], [13, 170, 10], [6, 170, 10]]), true, 'a bit under, three times');
assert.equal(await asks([...HIGH, [20, 120, 10], [13, 120, 10], [6, 200, 10]]), false, 'back up again');
assert.equal(await asks([...HIGH, [20, 185, 10], [13, 185, 10], [6, 185, 10]]), false, 'within 10%');
assert.equal(await asks([[70, 150, 12], [60, 205, 5], [20, 150, 12], [13, 150, 12], [6, 150, 12]]), false, 'as heavy as ever for those reps');
assert.equal(await asks([...HIGH, [20, 140, 5, { rpe: 6 }], [13, 140, 5, { rpe: 6 }], [6, 140, 5, { rpe: 6 }]]), false, 'easy on purpose');
assert.equal(await asks([[300, 200, 10], [200, 120, 10], [193, 120, 10], [186, 120, 10]]), false, 'not done lately');
assert.equal(await asks([...HIGH, [7, 120, 10], [0, 120, 10]]), false, "today's workout isn't finished");
await S.put('notes', { id: 'w|' + today, start: Date.now() - 1000, end: Date.now() });
assert.ok(dropFor('e' + (n - 1)), 'and counts once it is');
await S.del('notes', 'w|' + today);

// ---- programs: a deload, and sets written as a % of the max, say nothing
const block = (mode) => ({ id: 'b1', name: 'Top', sets: 2, reps: 5, repMax: 0, mode, pctOf: '1rm', pct: 70, rule: 'none', rpe: 0, inc: 0, startKg: 0, byWeek: {} });
await S.put('programs', { id: 'p1', name: 'T', weeks: 6, deloadWeeks: [4, 5, 6], phases: [], days: [{ name: 'A', items: [{ id: 'it', exerciseId: 'x', sets: 2, reps: 5, byWeek: {}, blocks: [block('pct')] }] }], run: null, history: [] });
const tag = (wk, more) => ({ prog: 'p1', run: 'r', wk, dy: 0, item: 'it', block: 'b1', tkg: kg(150), treps: 5, ...more });
assert.equal(await asks([...HIGH, [20, 150, 5, tag(1)], [13, 150, 5, tag(2)], [6, 150, 5, tag(3)]]), false, 'done as a % of the max');
assert.equal(await asks([...HIGH, [20, 150, 5, tag(1, { tkg: kg(190) })], [13, 150, 5, tag(2, { tkg: kg(190) })], [6, 150, 5, tag(3, { tkg: kg(190) })]]), true, 'lighter than that asked for');
assert.equal(await asks([...HIGH, [20, 120, 5, tag(4, { tkg: 0 })], [13, 120, 5, tag(5, { tkg: 0 })], [6, 120, 5, tag(6, { tkg: 0 })]]), false, 'deload weeks');

// ---- it came down in steps: goes by where it settled, so answering doesn't bring up the next question
const steps = await lift([...HIGH, [46, 150, 10], [40, 150, 10], [34, 150, 10], [20, 100, 10], [13, 100, 10], [6, 100, 10]]);
assert.deepEqual([dropFor(steps).date, lb(dropFor(steps).to), dropFor(steps).n], [ago(20), lb(C.e1rm(kg(100), 10)), 3]);
await answerDrop(dropFor(steps), 'less');
assert.equal(dropFor(steps), null);

// ---- the answers
const days = [...HIGH, [20, 120, 10], [13, 120, 10], [6, 125, 10]], old = (id) => `${id}-60-0`;
const a = await lift(days, { max1rm: kg(300), maxDate: ago(50) }), b = await lift(days), c = await lift(days), low = lb(C.e1rm(kg(125), 10));
assert.equal(lb(dropFor(a).from), 300, 'a 1RM typed in counts as the one in use');
let r = await answerDrop(dropFor(a), 'log');
assert.equal(lb(P.maxOf(a).value), low, 'logged differently: a new 1RM, over the typed one too');
assert.deepEqual([prsFor(a).has(old(a)), prsFor(a).has(`${a}-20-0`), prsFor(a).has(`${a}-6-0`)], [false, false, true], 'older sets leave the PRs; the first new day is what the next has to beat');
await r.undo();
assert.deepEqual([lb(P.maxOf(a).value), prsFor(a).has(old(a)), !!dropFor(a)], [300, true, true], 'undone');
await answerDrop(dropFor(b), 'less');
assert.deepEqual([lb(P.maxOf(b).value), prsFor(b).has(old(b)), prsFor(b).has(`${b}-6-0`)], [low, true, false], 'lowered: a new 1RM, the PRs stay');
await answerDrop(dropFor(c), 'off');
assert.deepEqual([P.maxOf(c).value > kg(260), dropFor(c)], [true, null], 'off days: nothing changes');
await S.putMany('sets', [4, 3].map((d) => ({ id: `${c}-${d}`, exerciseId: c, date: ago(d), kg: kg(120), reps: 10, done: true })));
assert.equal(dropFor(c), null);
await S.put('sets', { id: `${c}-2`, exerciseId: c, date: ago(2), kg: kg(120), reps: 10, done: true });
assert.ok(dropFor(c), 'asks again when it keeps going');
await answerDrop(dropFor(c), 'off');
assert.equal(S.get('exercises', c).dropQuiet.more, 6, 'and waits longer after that');

// ---- a program set not logged yet is worked out again
const d = await lift([...HIGH, [20, 120, 10], [13, 120, 10]]);
const p2 = { id: 'p2', name: 'U', weeks: 4, deloadWeeks: [], phases: [], history: [], days: [{ name: 'A', items: [{ id: 'i2', exerciseId: d, sets: 1, reps: 5, rule: 'none', inc: 0, byWeek: {}, blocks: [{ ...block('pct'), sets: 1, rule: 'none', pct: 80 }] }] }] };
await P.startRun(p2, today);
await P.startSession(S.get('programs', 'p2'), 1, 0, today);
const open = () => S.data.sets.find((s) => s.exerciseId === d && !C.isDone(s) && s.kind !== 'warm');
const was = lb(open().kg);
r = await answerDrop(dropFor(d), 'less');
assert.ok(r.n > 0 && lb(open().kg) === 130 && was > 200, `${was} -> ${lb(open().kg)}`);

// ---- a change in logging isn't read as losing strength
for (const s of [...S.data.exercises]) await S.del('exercises', s.id);
await S.delMany('sets', S.data.sets.map((s) => s.id));
const ids = [];
for (let i = 0; i < 4; i++) ids.push(await lift([[20, 200, 10], [5, 120, 10]]));
assert.ok(liftTrend(today).by < -0.3);
for (const id of ids) await S.put('exercises', { ...S.get('exercises', id), logSince: ago(5) });
assert.equal(liftTrend(today), null);
assert.ok(Array.isArray(drops()));
console.log('Anomaly checks passed');

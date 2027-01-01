// Fixed reps at a target RPE (how most programs write a top set and its back-off): each block goes by its
// own last result, never by a max estimated from the other one.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import * as S from '../src/store.js';
import * as C from '../src/calc.js';
import * as P from '../src/programs.js';

await S.openStore();
await S.saveSettings({ unit: 'lb' });
await S.put('exercises', { id: 'mp', name: 'Machine Press', type: 'weight_reps', increment: C.fromUnit(10, 'lb') });
// as the importer builds it: a set of 10 and a back-off of 20 at RPE 10; week 4 eases off, week 5 asks for 12 reps
const block = (id, reps, byWeek) => ({ id, name: id, sets: 1, reps, repMax: 0, mode: 'rpe', rule: 'none', rpe: 10, rpeBySet: [10], inc: 0, failLimit: 0, deloadPct: 0.1, startKg: 0, tmKg: 0, ref: '', relKg: 0, byWeek });
const easy = { rpe: 8, rpeBySet: [8] };
const program = { id: 'p1', name: 'T', weeks: 7, deloadWeeks: [6], deloadPct: 0, phases: [], days: [{ name: 'Push', items: [{ id: 'it', exerciseId: 'mp', sets: 1, reps: 10, rule: 'none', inc: 0, byWeek: {}, blocks: [block('main', 10, { 4: easy }), block('b2', 20, { 4: easy, 5: { reps: 12 } })] }] }] };
await P.startRun(program, '2026-12-01');
const p = () => S.get('programs', program.id);
const item = () => p().days[0].items[0];
const lb = (kg) => Math.round(C.toUnit(kg, 'lb') * 10) / 10;
const aim = (wk, date = '2026-12-31') => P.plannedBlocks(p(), item(), wk, date);
const show = (wk, date) => aim(wk, date).map((x) => `${lb(x.kg)}x${x.reps}`).join(' ');
const log = (wk, i, w, reps, more = {}) => S.put('sets', { id: `s${wk}${i}`, date: `2026-12-${String(wk * 5).padStart(2, '0')}`, exerciseId: 'mp', kg: C.fromUnit(w, 'lb'), reps, done: true, prog: program.id, run: p().run.id, wk, dy: 0, item: item().id, block: item().blocks[i].id, treps: i ? 20 : 10, rpeTarget: 10, ...more });

await log(1, 0, 260, 10);
assert.equal(show(2), '270x10 210x20', 'a block with no result yet starts from the max');
await log(1, 1, 160, 20);
assert.equal(show(2), '270x10 170x20', 'then goes by its own last result');
assert.equal(aim(2)[1].last, 'hit');

await log(2, 1, 170, 18);
assert.equal(show(3), '270x10 170x20', 'short by a couple: same weight');
await log(2, 1, 210, 8);
assert.equal(show(3), '270x10 160x20', 'far short: what those reps say about 20');
await log(2, 1, 170, 20, { rpeTarget: 9, rpe: 10 });
assert.equal(aim(3)[1].last !== 'hit', true, 'harder than the target: no step up');
await log(2, 1, 170, 20, { adjusted: true });
assert.equal(show(3), '270x10 170x20', 'a one-off change: no step up');
await log(2, 1, 170, 20);
assert.equal(show(3), '270x10 180x20');

// today's own sets don't move today's target
await log(3, 1, 180, 20);
assert.equal(show(3, '2026-12-15'), '270x10 180x20');

// weeks that ask for something else
assert.equal(lb(aim(4)[1].kg) < 180, true, 'two reps in reserve: lighter');
assert.equal(show(5), '270x10 210x12', 'fewer reps: heavier, from this block');
assert.equal(show(6), '260x10 180x20', 'a deload week never steps up');
await log(6, 1, 100, 20);
assert.equal(show(7), '270x10 190x20', "a deload week's weight isn't carried on");

// a pin stack with add-on weights
const L = await import('../src/loading.js');
const stack = { kind: 'stack', stack: { lb: { min: 10, step: 10, max: 100 } }, adds: { lb: [5, 2.5] } };
assert.deepEqual(L.onStack(97.5, stack, 'lb'), { v: '97.5', ok: true, lo: '97.5', hi: '97.5', pin: 90, add: [5, 2.5] });
assert.equal(L.stackList(stack, 'lb').at(-1).w, 107.5, 'past the last plate');
assert.equal(L.loadableIn(stack, 'lb', 44), 45);
assert.equal(L.loadableIn(stack, 'lb', 44, 0, true), 40, 'warm-ups stay on the pin');
assert.equal(L.loadableIn({ ...stack, kind: 'stack1' }, 'lb', 52.5), 52.5, 'a 5 is 2.5 for one arm');
assert.deepEqual(L.onStack(55, { ...stack, stack: { lb: { min: 5, step: 5, max: 100 } } }, 'lb').add, [], 'the pin alone when it can');

// turning a 5 on: a planned set the stack had rounded up goes to what the program asked for; a logged one stays
const set = (w) => S.put('exercises', { ...S.get('exercises', 'mp'), increment: C.fromUnit(5, 'lb'), loading: { ...stack, stack: { lb: { min: 10, step: 10, max: 300 } }, adds: { lb: w } } });
await set([]);
const day = '2026-12-31', pl = aim(7)[0];
assert.ok(pl.rawKg > 0, `rounded: ${lb(pl.rawKg)} to ${lb(pl.kg)}`);
const todo = { date: day, exerciseId: 'mp', kg: pl.kg, tkg: pl.kg, reps: 10, prog: program.id, run: p().run.id, wk: 7, dy: 0, item: item().id, block: item().blocks[0].id };
await S.putMany('sets', [{ ...todo, id: 'open', done: false }, { ...todo, id: 'typed', done: false, edited: true, kg: C.fromUnit(111, 'lb') }]);
const was = P.planAims('mp', day);
await set([5, 2.5]);
await P.refitSets('mp', day, was);
const near = L.snapLoad('mp', pl.rawKg);
assert.equal(lb(S.get('sets', 'open').kg), lb(near));
assert.notEqual(lb(near), lb(pl.kg));
assert.equal(lb(S.get('sets', 'typed').kg), 111);
console.log('back-off tests passed');

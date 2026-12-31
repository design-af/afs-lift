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
console.log('back-off tests passed');

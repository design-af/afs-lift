// Lifts far off your usual strength level, and the logging slip suggested for each.
import assert from 'node:assert/strict';
import { outliers, slip, usual } from '../src/levels.js';

const today = '2026-12-31';
const row = (id, ratio, more = {}) => ({ id, e1: 100, per: 1, off: 0, ratio, asked: ratio, days: 5, last: '2026-12-20', how: '', kind: 'stack', bar: 20, ...more });
const base = [0.9, 0.95, 1, 1, 1, 1.05, 1.1, 1.2].map((r, i) => row('b' + i, r));
const ask = (r) => outliers([...base, r], today).find((x) => x.id === r.id);

assert.equal(usual(base), 1);
assert.equal(usual(base.slice(1)), 0, 'too few lifts to know');
assert.equal(ask(row('x', 1.4)), undefined, 'just good at it');
assert.equal(ask(row('x', 0.7)), undefined, 'just behind');
assert.equal(ask(row('x', 2, { days: 2 })), undefined, 'tried twice');
assert.equal(ask(row('x', 2, { last: '2026-08-01' })), undefined, 'not done lately');
assert.equal(ask(row('x', 2, { asked: 0 })), undefined);

// too high
assert.deepEqual([ask(row('x', 2)).how.key, Math.round(ask(row('x', 2)).want)], ['sides', 50]);
assert.equal(ask(row('x', 2, { kind: 'db2', how: 'db' })).how.key, 'both');
assert.equal(ask(row('x', 2, { kind: 'stack2', per: 0.5 })).how.key, 'stacks');
assert.equal(ask(row('x', 2, { one: true })).how, null, 'one arm at a time: no sides to add up');
assert.equal(ask(row('x', 2, { kind: 'barbell' })).how, null, 'nothing about a bar doubles it');
assert.equal(ask(row('x', 4)).how, null, 'half is still far off: no guess');
assert.equal(ask(row('x', 2, { second: 55 })).how.key, 'set', 'one day far above the rest');
assert.equal(ask(row('x', 2, { typed: true })).how.key, 'typed');
// too low
assert.equal(ask(row('x', 0.5, { kind: 'plates' })).how.key, 'plates');
assert.equal(ask(row('x', 0.5, { kind: 'db2', how: 'db', per: 2 })).how.key, 'one');
assert.equal(ask(row('x', 0.6, { kind: 'barbell', e1: 30 })).how.key, 'bar');
assert.equal(ask(row('x', 0.4, { kind: 'barbell', e1: 100 })).how.key, 'side');
assert.equal(ask(row('x', 0.5)).how, null, 'a pin stack: no slip halves it');
// one arm on a shared stack: the other of arm and pin, and nothing when that's what it's set to
assert.equal(ask(row('x', 2, { kind: 'stack1', log: 'each', per: 0.5 })).how.key, 'pin');
assert.equal(ask(row('x', 0.5, { kind: 'stack1', log: 'total' })).how.key, 'arm');
assert.equal(ask(row('x', 2, { kind: 'stack1', log: 'total' })).how, null);
// the fix it offers brings the lift to where it says
const s = slip({ ...row('x', 0.4, { kind: 'barbell' }), f: 0.4 });
assert.ok(Math.abs(s.f - 0.4 * (100 + 10) / 0.5 / 100) < 1e-9);
// "it's right" holds until it moves much further out
assert.equal(ask(row('x', 2.1, { ok: 2 })), undefined);
assert.ok(ask(row('x', 2.7, { ok: 2 })));
assert.ok(ask(row('x', 0.5, { ok: 2 })), 'the other way is a new question');
assert.deepEqual(outliers([...base, row('x', 1.8), row('y', 0.4)], today).map((r) => r.id), ['y', 'x'], 'the furthest off first');
console.log('Level checks passed');

// Checks the pure logic (units, PRs, plates, CSV import) before every build.
import assert from 'node:assert/strict';
import * as C from '../src/calc.js';

let n = 0;
const t = (name, fn) => { fn(); n++; };

t('unit round trip', () => {
  assert.equal(C.round(C.toUnit(C.fromUnit(225, 'lb'), 'lb'), 6), 225);
  assert.equal(C.fmtW(100, 'kg'), '100');
});
t('durations', () => {
  assert.equal(C.parseDuration('1:02:03'), 3723);
  assert.equal(C.parseDuration('5:30'), 330);
  assert.equal(C.parseDuration('90'), 90);
  assert.equal(C.fmtDuration(3723), '1:02:03');
  assert.equal(C.fmtDuration(330), '5:30');
});
t('dates', () => {
  assert.equal(C.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(C.normaliseDate('2026-3-7'), '2026-03-07');
  assert.equal(C.normaliseDate('03/07/2026'), '2026-03-07');
});
t('e1rm', () => {
  assert.equal(C.e1rm(100, 1), 100);
  assert.equal(C.round(C.e1rm(100, 5), 2), 116.67);
});
t('plates', () => {
  const r = C.platesPerSide(100, 20, [25, 20, 15, 10, 5, 2.5, 1.25]);
  assert.deepEqual(r.plates, [25, 15]);
  assert.ok(r.ok);
  const lb = C.platesPerSide(225, 45, [45, 35, 25, 10, 5, 2.5]);
  assert.deepEqual(lb.plates, [45, 45]);
  assert.equal(C.platesPerSide(101, 20, [25, 20, 15, 10, 5, 2.5, 1.25]).ok, false);
});
t('PRs', () => {
  const s = (id, date, kg, reps, t = 0) => ({ id, date, kg, reps, t });
  const prs = C.markPRs([s('a', '2026-01-01', 100, 5), s('b', '2026-01-01', 100, 5, 1), s('c', '2026-01-08', 100, 6), s('d', '2026-01-08', 95, 6, 1), s('e', '2026-01-15', 110, 1), { ...s('f', '2026-01-20', 200, 1), done: false }]);
  assert.deepEqual([...prs].sort(), ['a', 'c', 'e']);
  const rm = C.repMaxes([s('a', '2026-01-01', 100, 5), s('e', '2026-01-15', 110, 1)], 6);
  assert.equal(rm[0].set.kg, 110);
  assert.equal(rm[4].set.kg, 100);
  assert.equal(rm[5].set, null);
});
t('series', () => {
  const sets = [{ date: '2026-01-01', kg: 100, reps: 5 }, { date: '2026-01-01', kg: 90, reps: 8 }, { date: '2026-01-05', kg: 105, reps: 3 }];
  const v = C.series(sets, 'volume');
  assert.deepEqual(v.map((p) => p.y), [1220, 315]);
});
t('FitNotes-style CSV', () => {
  const csv = 'Date,Exercise,Category,Weight (lbs),Reps,Distance,Distance Unit,Time\n2026-01-02,Flat Barbell Bench Press,Chest,225.0,5,,,\n2026-01-02,"Run, Easy",Cardio,,,5.0,km,0:25:30\n';
  const { rows } = C.readWorkoutCSV(csv);
  assert.equal(rows.length, 2);
  assert.equal(C.round(rows[0].kg, 3), 102.058);
  assert.equal(rows[0].reps, 5);
  assert.equal(rows[1].exercise, 'Run, Easy');
  assert.equal(rows[1].dist, 5000);
  assert.equal(rows[1].secs, 1530);
  assert.equal(C.inferType([rows[1]]), 'distance_time');
});
t('own CSV export layout', () => {
  const { rows } = C.readWorkoutCSV('Date,Exercise,Category,Weight (kg),Reps,Distance,Distance Unit,Time,Note\n2026-02-01,Squat,Legs,140,3,,,,"felt ""easy"""');
  assert.equal(rows[0].kg, 140);
  assert.equal(rows[0].note, 'felt "easy"');
});
t('argb colour', () => assert.equal(C.argbToHex(-16776961), '#0000ff'));

console.log(`core checks passed (${n})`);

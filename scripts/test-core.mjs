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

t('linear progression', () => {
  const item = { sets: 3, reps: 5, rule: 'linear', inc: 2.5, failLimit: 3, deloadPct: 0.1 };
  const sess = (kg, reps) => ({ deload: false, sets: reps.map((r) => ({ kg, reps: r })) });
  assert.equal(C.progress(item, [], 100, 2.5).kg, 100);
  let r = C.progress(item, [sess(100, [5, 5, 5])], 100, 2.5);
  assert.equal(r.kg, 102.5); assert.equal(r.last, 'hit');
  r = C.progress(item, [sess(100, [5, 5, 5]), sess(102.5, [5, 5, 4])], 100, 2.5);
  assert.equal(r.kg, 102.5); assert.equal(r.fails, 1);
  r = C.progress(item, [sess(102.5, [5, 4, 4]), sess(102.5, [5, 5, 3]), sess(102.5, [4, 4, 4])], 100, 2.5);
  assert.equal(r.last, 'deload'); assert.equal(r.kg, 92.5);
  r = C.progress(item, [{ deload: true, sets: [{ kg: 90, reps: 5 }] }], 100, 2.5);
  assert.equal(r.kg, 100);
  assert.equal(C.progress(item, [], 12, 2.5).kg, 12); // start weight is never rounded
});
t('double progression', () => {
  const item = { sets: 3, reps: 8, repMax: 12, rule: 'double', inc: 2.5 };
  const sess = (kg, reps) => ({ sets: reps.map((r) => ({ kg, reps: r })) });
  let r = C.progress(item, [sess(20, [9, 9, 8])], 20, 2.5);
  assert.equal(r.kg, 20); assert.equal(r.reps, 9);
  r = C.progress({ ...item, failLimit: 2 }, [sess(20, [8, 8, 8]), sess(20, [9, 9, 9]), sess(20, [10, 10, 10])], 20, 2.5);
  assert.equal(r.kg, 20); assert.equal(r.reps, 11); assert.equal(r.fails, 0);
  r = C.progress({ ...item, failLimit: 2 }, [sess(20, [9, 9, 9]), sess(20, [8, 8, 7]), sess(20, [8, 7, 7])], 20, 2.5);
  assert.equal(r.last, 'deload');
  r = C.progress(item, [sess(20, [12, 12, 12])], 20, 2.5);
  assert.equal(r.kg, 22.5); assert.equal(r.reps, 8);
});
t('free suggestion', () => {
  const s = C.suggestFree([{ kg: 100, reps: 5, t: 1 }, { kg: 100, reps: 5, t: 2 }, { kg: 100, reps: 5, t: 3 }], 2.5);
  assert.equal(s.kg, 102.5); assert.ok(s.up);
  const m = C.suggestFree([{ kg: 100, reps: 5, t: 1 }, { kg: 100, reps: 3, t: 2 }], 2.5);
  assert.equal(m.kg, 100); assert.ok(!m.up);
});

t('streaks and effort', () => {
  // weeks start Sunday; 2026-12-20 is a Sunday
  assert.equal(C.weekStartOf('2026-12-23', 0), '2026-12-20');
  assert.equal(C.weekStartOf('2026-12-23', 1), '2026-12-21');
  assert.equal(C.weekStreak(['2026-12-01', '2026-12-08', '2026-12-15'], '2026-12-21'), 3);
  assert.equal(C.weekStreak(['2026-12-01', '2026-12-15', '2026-12-21'], '2026-12-21'), 2);
  assert.equal(C.weekStreak(['2026-11-01'], '2026-12-21'), 0);
  assert.equal(C.effortLabel(8, 'rpe'), 'RPE 8');
  assert.equal(C.effortLabel(8, 'rir'), '2 RIR');
  assert.equal(C.effortLabel(8, 'off'), '');
  const sets = [{ date: '2026-12-21', exerciseId: 'a', reps: 5 }, { date: '2026-12-21', exerciseId: 'b', reps: 5 }, { date: '2026-12-10', exerciseId: 'a', reps: 5 }];
  const m = C.setsByCategory(sets, (id) => ({ a: { categoryId: 'legs' }, b: { categoryId: 'chest' } })[id], '2026-12-20', '2026-12-27');
  assert.equal(m.get('legs'), 1);
});

t('warm-ups, prescriptions, body, score', () => {
  const w = C.warmupSets(100, 20, 2.5);
  assert.deepEqual(w.map((s) => s.kg), [20, 40, 60, 80]);
  assert.deepEqual(C.warmupSets(22.5, 20, 2.5), []);
  assert.equal(C.round(C.pctFor(5, 10), 3), 0.857);
  assert.ok(C.pctFor(5, 8) < C.pctFor(5, 10));
  assert.equal(C.pctFor(1, 10), 1);
  const ma = C.movingAverage([{ date: 'a', y: 80 }, { date: 'b', y: 82 }, { date: 'c', y: 84 }], 2);
  assert.deepEqual(ma.map((p) => p.y), [80, 81, 83]);
  assert.equal(C.liftScore(140, 80, 'squat', 'm', 30), 75);
  assert.ok(C.liftScore(200, 80, 'squat') < 100 && C.liftScore(200, 80, 'squat') > 85);
  assert.ok(C.liftScore(140, 80, 'squat', 'm', 60) > 75);
  assert.equal(C.scoreLevel(75), 'Advanced');
  assert.ok(C.isWork({ reps: 5 }) && !C.isWork({ reps: 5, kind: 'warm' }));
});

t('rpe-aware e1rm', () => {
  assert.equal(C.round(C.e1rmAt(100, 5, 10), 2), C.round(C.e1rm(100, 5), 2));
  assert.ok(C.e1rmAt(100, 5, 8) > C.e1rmAt(100, 5, 10));
  assert.equal(C.round(C.e1rmAt(100, 3, 8), 2), C.round(C.e1rm(100, 5), 2));
});

t('skipped and extra sets', () => {
  const item = { sets: 3, reps: 5, rule: 'linear', inc: 2.5 };
  const r = C.progress(item, [{ sets: [{ kg: 100, reps: 5 }, { kg: 100, reps: 5 }, { kg: 100, reps: 5, skipped: true, done: false }] }], 100, 2.5);
  assert.equal(r.last, 'hit');
  const r2 = C.progress(item, [{ sets: [{ kg: 100, reps: 5 }, { kg: 100, reps: 5 }, { kg: 100, reps: 5 }, { kg: 100, reps: 3, extra: true }] }], 100, 2.5);
  assert.equal(r2.last, 'hit');
});

t('warm-up templates', () => {
  assert.deepEqual(C.warmupFromTemplate(100, [[50, 5], [75, 3]], 20, 2.5).map((x) => x.kg), [50, 75]);
  assert.deepEqual(C.warmupFromTemplate(30, [[0, 10], [40, 5]], 20, 2.5).map((x) => x.kg), [20, 20]);
  assert.deepEqual(C.parseWarmupTemplate('bar x10, 40%x5, 60 x 3'), [[0, 10], [40, 5], [60, 3]]);
  assert.equal(C.formatWarmupTemplate([[0, 10], [40, 5]]), 'bar x10, 40% x5');
});

t('1000 lb club', () => {
  const lb = (x) => x * C.KG_PER_LB;
  const tg = C.clubTargets({ squat: lb(300), hpress: lb(280), deadlift: lb(380) });
  assert.equal(Math.round(tg.hpress / C.KG_PER_LB), 280); // past its 250 share: keeps 280
  assert.equal(Math.round((tg.squat + tg.deadlift) / C.KG_PER_LB), 720);
  assert.equal(Math.round(C.weeksToClub({ squat: lb(300), hpress: lb(200), deadlift: lb(400) }, { squat: lb(2), hpress: lb(1), deadlift: lb(2) })), 20);
  assert.equal(C.weeksToClub({ squat: lb(300), hpress: lb(200), deadlift: lb(400) }, { squat: 0, hpress: -1, deadlift: 0 }), null);
  assert.equal(Math.round(C.weeksToClub({ squat: lb(300), hpress: lb(200), deadlift: lb(400) }, { squat: lb(2), hpress: lb(1), deadlift: lb(2) }, lb(1250))), 70);
  assert.equal(Math.round(C.clubTargets({ squat: 0, hpress: 0, deadlift: 0 }, lb(1500)).deadlift / C.KG_PER_LB), 600);
  const pts = [0, 7, 14, 21, 28].map((d, i) => ({ date: C.addDays('2026-01-05', d), y: 100 + i * 2 }));
  assert.ok(Math.abs(C.trendPerWeek(pts, '2026-01-01') - 2) < 1e-9);
});

t('plate loading', () => {
  const lb = [45, 35, 25, 10, 5, 2.5];
  assert.deepEqual(C.loadPlan(310, { base: 50, plates: lb }).side, [45, 45, 35, 5]);
  assert.deepEqual(C.loadPlan(310, { base: 50, plates: [45, 25, 10, 5, 2.5] }).side, [45, 45, 25, 10, 5]);
  assert.deepEqual(C.loadPlan(310, { base: 50, plates: lb, limits: { 45: 1, 35: 0 } }).side, [45, 25, 25, 25, 10]);
  assert.deepEqual(C.loadPlan(135, { base: 45, sides: 1, plates: lb }).side, [45, 45]); // landmine: all on one side
  assert.deepEqual(C.loadPlan(100, { base: 10, ratio: 2, plates: lb }).side, [45, 45]); // 2:1 pulley: log half
  const r = C.loadPlan(312, { base: 45, plates: lb });
  assert.equal(r.ok, false); assert.equal(r.under.logged, 310); assert.equal(r.over.logged, 315);
});

t('compound progress gated to progressing time', () => {
  // +1%/week for 4 weeks, flat 10 weeks, +1%/week for 3 weeks
  const ys = [100]; for (let i = 0; i < 4; i++) ys.push(ys[ys.length - 1] * 1.01);
  for (let i = 0; i < 10; i++) ys.push(ys[ys.length - 1]);
  for (let i = 0; i < 3; i++) ys.push(ys[ys.length - 1] * 1.01);
  const pts = ys.map((y, i) => ({ date: C.addDays('2026-01-05', i * 7), y }));
  const r = C.progressRate(pts, '2026-01-01', pts[pts.length - 1].date);
  assert.ok(r.pct > 0.0075 && r.pct <= 0.0101, r.pct); // the 10 flat weeks only count as 3
  assert.equal(Math.round(C.progressRate(pts.slice(0, 15), '2026-01-01', pts[14].date).sinceBest), 10);
  // diminishing returns: 1%/week now, trained 52 weeks → rate halves after another 52 weeks
  assert.ok(Math.abs(C.rateAfter(0.01, 52, 52) - 0.005) < 1e-12);
  const t10 = C.weeksAt(100, 110, 0.01, 52);
  assert.ok(t10 > 10 && t10 < 13, t10); // slower than 10 straight weeks at 1%
  assert.ok(Math.abs(C.projectLift(100, 0.01, 52, t10) - 110) < 1e-6);
  const g1 = C.projectLift(100, 0.01, 52, 52) - 100, g2 = C.projectLift(100, 0.01, 52, 104) - C.projectLift(100, 0.01, 52, 52);
  assert.ok(g2 < g1 * 0.8, [g1, g2]); // the second year gains less than the first
  const lb = (x) => x * C.KG_PER_LB;
  const w = C.weeksToClubCompound({ squat: lb(300), hpress: lb(200), deadlift: lb(400) }, { squat: 0.01, hpress: 0.01, deadlift: 0.01 }, C.CLUB_KG, { squat: 52, hpress: 52, deadlift: 52 });
  assert.ok(w > 10.6 && w < 14, w);
});

console.log(`core checks passed (${n})`);

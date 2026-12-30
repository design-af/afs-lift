// Checks the pure logic (units, PRs, plates, CSV import) before every build.
import assert from 'node:assert/strict';
import { standardFor } from '../src/standards.js';
import * as C from '../src/calc.js';
import { expandCompact } from '../src/programImport.js';
import { softKey } from '../src/exlib.js';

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

t('which strength standard an exercise is scored against', () => {
  const as = Object.fromEntries(Object.entries({
    'Seated Leg Curl Machine': 'Seated leg curl', 'Seated Machine Fly': 'Machine chest fly', 'Rear Delt Machine Fly': 'Machine reverse fly', 'Flat Dumbell Bench Press': 'Dumbbell bench press', 'Preacher Curl Machine': 'Machine biceps curl',
    'Leg Press Calf Raise': 'Leg press calf raise', 'Leg Press (In/Middle)': 'Sled leg press', 'Lateral Leg Press Machine': 'Sled leg press', 'Lat Pulldown (Cable, Single Arm)': 'One-arm lat pulldown', 'Upright Row': 'Upright row', 'Iso Lateral Bench Press': 'Machine chest press',
    'DB RDL': 'Dumbbell Romanian deadlift', 'Close Grip Barbell Bench Press': 'Close-grip bench press', 'Barbell Bench Press': 'Bench press', 'Back Squat': 'Squat', 'Triceps Pushdown': 'Triceps pushdown', 'Skull Crusher': 'Lying triceps extension', 'Pull-Ups': 'Pull-up', 'Machine Crunch': 'Machine crunch',
    'Rotary Torso Machine': null, 'Cable Fly': null, 'Tricep Cable (Single Arm)': null, 'Deficit Deadlift': null, 'Kettlebell Shrug': null, 'Plank': null, 'Nordic Ham Curl': null, 'Bulgarian Split Squat': null, 'Reverse Lunge': null,
  }).map(([n, want]) => [n, [standardFor(n)?.label ?? null, want]]));
  for (const [n, [got, want]] of Object.entries(as)) assert.equal(got, want, n);
  // the Score page's lifts sit on the same scale here
  for (const [n, k] of [['Barbell Squat', 'squat'], ['Deadlift', 'deadlift'], ['Bench Press', 'hpress'], ['Overhead Press', 'vpress'], ['Pull-Up', 'pull']]) for (const x of ['m', 'f']) assert.ok(Math.abs(standardFor(n).ref[x] - C.SCORE_LIFTS[k].ref[x]) < 0.001, n + x);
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
  assert.deepEqual([0, 29, 30, 50, 70, 85, 99].map(C.scoreLevel), ['Beginner', 'Beginner', 'Novice', 'Intermediate', 'Advanced', 'Elite', 'Elite']);
  // the weight each level starts at is where the score's level changes, for every lift, sex and age
  for (const k of Object.keys(C.SCORE_LIFTS)) for (const sex of ['m', 'f']) for (const age of [0, 16, 35, 62]) {
    for (const l of C.levelMaxes(92, k, sex, age)) {
      assert.equal(C.scoreLevel(C.liftScore(l.kg + 0.05, 92, k, sex, age)), l.name);
      assert.notEqual(C.scoreLevel(C.liftScore(l.kg - 0.05, 92, k, sex, age)), l.name);
    }
  }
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
  // FitNotes days have no warm-up marks: the ramp before the first heaviest set is warm-up, back-offs aren't
  const day = [[100, 8], [140, 5], [180, 3], [195, 6], [195, 6], [120, 20]].map(([kg, reps], i) => ({ id: 'w' + i, kg, reps, t: i }));
  assert.deepEqual([...C.likelyWarmups(day)].sort(), ['w0', 'w1', 'w2']);
  assert.equal(C.likelyWarmups([[140, 15], [125, 15], [125, 15]].map(([kg, reps], i) => ({ id: 'd' + i, kg, reps, t: i }))).size, 0);
  assert.deepEqual([...C.likelyWarmups([[185, 5], [195, 5], [205, 5], [215, 5]].map(([kg, reps], i) => ({ id: 'p' + i, kg, reps, t: i })))], [], 'a working ramp of equal reps above 85% stays work');
  // no bar (dumbbells, cables): no 'bar' set, and the lightest is one step, not 45 lb
  assert.deepEqual(C.warmupFromTemplate(20, [[0, 10], [50, 10]], 0, 1).map((x) => x.kg), [10]);
  assert.deepEqual(C.warmupFromTemplate(4, [[25, 10]], 0, 2).map((x) => x.kg), [2]);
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

t('+ and − stop at every weight the plates can make', () => {
  // the hack squat: 50 empty, no 5s or 2.5s, so 320 goes to 330 with another 25
  const lims = { 45: 5, 35: 0, 25: 3, 10: 2, 5: 0, 2.5: 0 }, plates = [45, 35, 25, 10, 5, 2.5];
  assert.equal(C.nextLoad(320, { base: 50, plates, limits: lims }, 1), 330);
  assert.equal(C.nextLoad(330, { base: 50, plates, limits: lims }, -1), 320);
  const two = Object.fromEntries(plates.map((p) => [p, 2]));
  for (const opt of [{ base: 50, plates, limits: lims }, { base: 45, plates, limits: two }, { base: 0, sides: 1, plates, limits: lims }, { base: 10, ratio: 2, plates, limits: lims }, { base: 20, plates: [25, 20, 15, 10, 5, 2.5, 1.25], limits: { 25: 2, 20: 0, 15: 1, 10: 1, 5: 1, 2.5: 0, 1.25: 1 } }]) {
    let sums = new Set([0]);
    for (const p of opt.plates) sums = new Set([...sums].flatMap((x) => Array.from({ length: opt.limits[p] + 1 }, (_, k) => x + k * p)));
    const all = [...sums].sort((a, b) => a - b).map((x) => opt.base + (x * (opt.sides || 2)) / (opt.ratio || 1));
    all.forEach((v, i) => {
      assert.equal(C.nextLoad(v, opt, 1), all[i + 1] ?? null, `up from ${v}`);
      assert.equal(C.nextLoad(v, opt, -1), all[i - 1] ?? opt.base, `down from ${v}`);
    });
  }
  assert.equal(C.nextLoad(0, { base: 45, plates, limits: two }, 1), 45);
  assert.equal(C.nextLoad(0, { base: 0, plates, limits: two }, 1), 5);
});
t('plates planned over a whole exercise', () => {
  const lb = [45, 35, 25, 10, 5, 2.5], two = Object.fromEntries(lb.map((p) => [p, 2]));
  const plan = (sums, o = {}) => C.planLoads(sums, { plates: lb, limits: two, ...o });
  // the row machine: 45, 70, 95 a side is one more 25, not a swap for 45 and 5
  assert.deepEqual(plan([45, 70, 95, 95]), [[45], [45, 25], [45, 25, 25], [45, 25, 25]]);
  assert.deepEqual(plan([45, 70, 95], { limits: { ...two, 25: 1 } }).at(-1).reduce((a, p) => a + p), 95); // only one 25 a side
  assert.deepEqual(plan([95]), [[45, 45, 5]]); // on its own: fewest plates
  assert.deepEqual(plan([0, 45, 45]), [[], [45], [45]]);
  assert.deepEqual(plan([]), []);
  // already loaded: carries on from what's on, taking plates off from the outside
  assert.deepEqual(plan([95, 100], { start: [45, 25] }), [[45, 25, 25], [45, 25, 25, 5]]);
  assert.deepEqual(plan([45], { start: [45, 25, 25] }), [[45]]);
  assert.deepEqual(plan([25], { start: [45] }), [[25]]);
  assert.deepEqual(C.plateChange([45, 25, 5], [45, 45]), { off: [5, 25], on: [45] });
  // the pullover: the 5 comes off before another 25 goes on, never 45·25·5·25·10
  const no35 = { limits: { ...two, 35: 0 } };
  assert.deepEqual(plan([55, 75, 110, 82.5], no35), [[45, 10], [45, 25, 5], [45, 25, 25, 10, 5], [45, 25, 10, 2.5]]);
  assert.deepEqual(plan([110], { ...no35, start: [45, 25, 5] }), [[45, 25, 25, 10, 5]]); // with the warm-ups logged
  assert.deepEqual(plan([25, 70]), [[25], [45, 25]]);
  // against every way of loading three sets, with the plates stepping down in size
  const few = [25, 10, 5], lim = { 25: 2, 10: 2, 5: 2 }, all = [[]];
  for (const s of all) for (const p of few) if (s.length < 6 && !(p > s.at(-1)) && s.filter((x) => x === p).length < 2) all.push([...s, p]);
  const sum = (s) => s.reduce((a, p) => a + p, 0), puts = (seq) => seq.reduce((a, s, i) => a + C.plateChange(seq[i - 1] || [], s).on.length, 0);
  for (const sums of [[10, 25, 40], [15, 30, 45], [25, 35, 20], [30, 15, 40], [5, 35, 60], [40, 30, 20]]) {
    const [a, b, c] = sums.map((x) => all.filter((s) => sum(s) === x));
    let best = Infinity;
    for (const x of a) for (const y of b) { const xy = puts([x, y]); if (xy < best) for (const z of c) best = Math.min(best, xy + C.plateChange(y, z).on.length); }
    const got = C.planLoads(sums, { plates: few, limits: lim });
    assert.ok(got.every((x) => x.every((p, i) => !i || p <= x[i - 1])), 'heaviest inside');
    assert.deepEqual(got.map(sum), sums); assert.equal(puts(got), best, sums.join());
  }
  // a long pyramid with plenty of plates stays quick
  const at = Date.now();
  plan([45, 90, 135, 160, 182.5, 205, 227.5, 180, 137.5], { limits: Object.fromEntries(lb.map((p) => [p, 6])) });
  assert.ok(Date.now() - at < 400, `${Date.now() - at} ms`);
});
t('progress curve: training-gated, plateaus out, slowing', () => {
  // weekly bests following 100 + 10·ln(t), then a 10-week plateau, then a 6-week break, then more progress
  const ys = [];
  for (let t = 1; t <= 20; t++) ys.push(100 + 10 * Math.log(t));
  for (let i = 0; i < 10; i++) ys.push(ys[ys.length - 1]);
  const pts = ys.map((y, i) => ({ date: C.addDays('2025-01-06', i * 7), y }));
  for (let t = 21; t <= 26; t++) pts.push({ date: C.addDays('2025-01-06', (t + 10 + 6) * 7), y: 100 + 10 * Math.log(t) });
  const c = C.progressCurve(pts);
  assert.equal(c.tNow, 20 + 3 + 6); // 10 plateau weeks count as 3; the break counts as 0
  assert.ok(Math.abs(c.b - 10) < 1.5, c.b);
  // a light first week doesn't inflate anything
  const light = [{ date: '2024-12-30', y: 60 }, ...pts];
  assert.ok(C.progressCurve(light).b < 25);
  // gains slow down: the second 52 weeks add much less than the first
  const g1 = C.projectLift(200, 10, 30, 52) - 200, g2 = C.projectLift(200, 10, 30, 104) - C.projectLift(200, 10, 30, 52);
  assert.ok(g2 < g1 * 0.7, [g1, g2]);
  const x = C.weeksAt(200, 210, 10, 30);
  assert.ok(Math.abs(C.projectLift(200, 10, 30, x) - 210) < 1e-6);
  const lb = (v) => v * C.KG_PER_LB;
  const cv = { squat: { b: 15, tNow: 40 }, hpress: { b: 10, tNow: 40 }, deadlift: { b: 18, tNow: 40 } };
  const w = C.weeksToClubCurve({ squat: lb(300), hpress: lb(200), deadlift: lb(400) }, cv);
  assert.ok(Math.abs(C.projectTotal({ squat: lb(300), hpress: lb(200), deadlift: lb(400) }, cv, w) - C.CLUB_KG) < 1e-3);
});

t('compact program files expand week by week', () => {
  const doc = expandCompact({ format: 'afs-lift-program', version: 1, program: { name: 'T', weeks: 3 }, days: [{ key: 'a', name: 'A' }],
    template: [{ day: 'a', items: [{ slot: 'a-1', exercise: 'Squat', blocks: [{ key: 'top', sets: 1, reps: 5, rpe: 8 }] }, { slot: 'a-2', exercise: 'Curl', blocks: [{ key: 'main', sets: 3, reps: 12 }] }] }],
    changes: [{ weeks: [2], day: 'a', slot: 'a-1', block: 'top', set: { reps: 3, rpe: 9 } }, { from: 3, to: 3, day: 'a', slot: 'a-2', remove: true, deload: true }, { weeks: [3], day: 'a', add: { slot: 'a-3', exercise: 'Plank', blocks: [{ sets: 2, reps: 1 }] } }] });
  assert.equal(doc.weeks.length, 3);
  assert.equal(doc.weeks[0].days[0].items[0].blocks[0].reps, 5);
  assert.equal(doc.weeks[1].days[0].items[0].blocks[0].reps, 3);
  assert.deepEqual(doc.weeks[2].days[0].items.map((i) => i.slot), ['a-1', 'a-3']);
  assert.equal(doc.weeks[2].deload, true);
  assert.equal(doc.template, undefined);
});

t('muscle recovery: old categories use 48 h rested, 72 h well rested', () => {
  const now = Date.parse('2026-12-21T12:00:00');
  const exs = { sq: { categoryId: 'legs' }, bp: { categoryId: 'chest' }, row: { categoryId: 'back' } };
  const sets = [
    { exerciseId: 'sq', date: '2026-12-20', reps: 5, kg: 100, done: true, at: Date.parse('2026-12-20T18:00:00') },
    { exerciseId: 'bp', date: '2026-12-19', reps: 5, kg: 80, done: true, at: Date.parse('2026-12-19T10:00:00') },
    { exerciseId: 'row', date: '2026-12-17', reps: 8, kg: 60, done: true },
    { exerciseId: 'sq', date: '2026-12-21', reps: 5, kg: 100, kind: 'warm', done: true, at: now - 3600e3 },
  ];
  const r = C.recovery(sets, (id) => exs[id], now);
  assert.equal(r.get('legs').state, 'recovering'); assert.equal(Math.round(r.get('legs').hours), 18); // warm-up ignored
  assert.equal(r.get('chest').state, 'rested');
  assert.equal(r.get('back').state, 'well');
  // muscles: a deadlift works hamstrings fully and lower back as a secondary (24 h head start)
  const dl = { muscles: { primary: ['hamstrings'], secondary: ['lower back'] } };
  const mo = (e) => [...e.muscles.primary.map((key) => ({ key, primary: true })), ...e.muscles.secondary.map((key) => ({ key, primary: false }))];
  const r2 = C.recovery([{ exerciseId: 'dl', date: '2026-12-20', reps: 5, kg: 140, done: true, at: Date.parse('2026-12-20T12:00:00') }], () => dl, now, mo);
  assert.equal(r2.get('hamstrings').state, 'recovering');
  assert.equal(r2.get('lower back').state, 'recovering'); // 24 h + 24 h head start = 48 h, lower back needs 72
  assert.equal(r2.get('lower back').restedH, 72);
  assert.equal(Math.round(r2.get('lower back').hours), 24); assert.equal(r2.get('lower back').light, true);
});

t('recovery windows differ by muscle: arms 36 h, chest 48 h, legs 72 h', () => {
  const now = Date.parse('2026-12-21T12:00:00');
  const e = { muscles: ['biceps', 'chest', 'quadriceps'] };
  const mo = (x) => x.muscles.map((key) => ({ key, primary: true }));
  const r = C.recovery([{ exerciseId: 'x', date: '2026-12-19', reps: 8, kg: 40, done: true, at: Date.parse('2026-12-19T18:00:00') }], () => e, now, mo); // 42 h ago
  assert.equal(r.get('biceps').state, 'rested');
  assert.equal(r.get('chest').state, 'recovering');
  assert.equal(r.get('quadriceps').state, 'recovering');
  assert.deepEqual([r.get('biceps').restedH, r.get('chest').restedH, r.get('quadriceps').restedH], [36, 48, 72]);
  // "still sore" on biceps: +24 h on this recovery only (keyed to the last set's time)
  const last = Date.parse('2026-12-19T18:00:00');
  const r2 = C.recovery([{ exerciseId: 'x', date: '2026-12-19', reps: 8, kg: 40, done: true, at: last }], () => e, now, mo, (k, t) => (k === 'biceps' && t === last ? 24 : 0));
  assert.equal(r2.get('biceps').state, 'recovering'); assert.equal(r2.get('biceps').restedH, 60); assert.equal(r2.get('biceps').sore, 24);
  assert.equal(r2.get('chest').sore, 0);
});

t('squats and lunges also work the abductors', async () => {
  const { supplement } = await import('../src/muscles.js').catch(() => ({}));
  if (!supplement) return; // muscles.js needs the store (browser); covered by the UI suite
  assert.deepEqual(supplement('Barbell Squat', { primary: ['quadriceps'], secondary: ['glutes'] }).secondary, ['glutes', 'abductors']);
});

t('duplicate names: filler words ignored, real variants kept apart', () => {
  for (const [a, b] of [['Flat Barbell Bench Press', 'Bench Press'], ['Barbell Squat', 'Squat'], ['DB Curls', 'Dumbbell Curl'], ['Lat Pulldowns', 'Lat Pull-Down']]) assert.equal(softKey(a), softKey(b), a);
  for (const [a, b] of [['Incline Bench Press', 'Bench Press'], ['Romanian Deadlift', 'Deadlift'], ['Front Squat', 'Squat'], ['Bent Over Lateral Raise', 'Lateral Raise']]) assert.notEqual(softKey(a), softKey(b), a);
});
console.log(`core checks passed (${n})`);

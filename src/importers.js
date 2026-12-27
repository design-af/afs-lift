// Brings in the user's own history: a FitNotes backup file, or a workout list (CSV)
// from FitNotes or from this app.
import * as S from './store.js';
import { readWorkoutCSV, inferType, hashStr, argbToHex, normaliseDate, isDone as C_isDone } from './calc.js';
import { ensureCategory } from './seed.js';
import { norm } from './exlib.js';

// Same lift under a slightly different name ("DB" vs "Dumbbell", plurals) counts as one exercise.
const findByName = (name) => { const l = String(name).toLowerCase(), n = norm(name); return S.data.exercises.find((e) => e.name.toLowerCase() === l || (e.aliases || []).some((a) => a.toLowerCase() === l)) || S.data.exercises.find((e) => norm(e.name) === n); };

const LOG_COLLS = ['sets', 'notes'];

// What to bring in. only: Set of lower-case exercise names (null = all logged ones); from/to: ISO dates;
// notes / routines / body: the backup's other data. Missing options mean "everything".
const wants = (opts, name, date) => (!opts.only || opts.only.has(String(name).toLowerCase())) && (!opts.from || !date || date >= opts.from) && (!opts.to || !date || date <= opts.to);
const isSqliteFile = async (file) => new TextDecoder().decode(new Uint8Array(await file.slice(0, 16).arrayBuffer())).startsWith('SQLite format 3');

async function openDb(buffer) {
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
    import('sql.js'),
    import('sql.js/dist/sql-wasm.wasm?url'),
  ]);
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const db = new SQL.Database(new Uint8Array(buffer));
  const rows = (sql) => {
    try {
      const r = db.exec(sql);
      if (!r.length) return [];
      const { columns, values } = r[0];
      return values.map((v) => Object.fromEntries(columns.map((c, i) => [c, v[i]])));
    } catch {
      return [];
    }
  };
  const tables = new Set(rows("SELECT name FROM sqlite_master WHERE type='table'").map((r) => r.name));
  if (!tables.has('training_log') || !tables.has('exercise')) {
    db.close();
    throw new Error("This doesn't look like a FitNotes backup.");
  }
  return { rows, close: () => db.close() };
}

// Read a file without importing: what's in it, for choosing what to bring in.
// { kind, exercises: [{ name, category, color, sets, first, last, match }], notes, routines: [names], body }
export async function previewFile(file) {
  if (await isSqliteFile(file)) {
    const { rows, close } = await openDb(await file.arrayBuffer());
    const ex = rows(`SELECT e.name AS name, c.name AS cat, c.colour AS colour, COUNT(t._id) AS n, MIN(t.date) AS first, MAX(t.date) AS last
      FROM exercise e LEFT JOIN Category c ON c._id = e.category_id LEFT JOIN training_log t ON t.exercise_id = e._id GROUP BY e._id`);
    const days = new Map();
    for (const r of rows('SELECT e.name AS name, t.date AS date, COUNT(*) AS n FROM training_log t JOIN exercise e ON e._id = t.exercise_id GROUP BY t.exercise_id, t.date')) {
      const k = String(r.name);
      if (!days.has(k)) days.set(k, []);
      days.get(k).push([normaliseDate(r.date), Number(r.n)]);
    }
    const out = {
      kind: 'FitNotes backup',
      exercises: ex.map((e) => ({ name: String(e.name), category: e.cat || 'Uncategorised', color: e.colour ? argbToHex(e.colour) : '', sets: Number(e.n) || 0, first: normaliseDate(e.first) || '', last: normaliseDate(e.last) || '', match: findByName(e.name)?.name || '', days: days.get(String(e.name)) || [] })),
      notes: Number(rows('SELECT COUNT(*) AS n FROM WorkoutComment')[0]?.n) || 0,
      routines: rows('SELECT name FROM Routine').map((r) => String(r.name)),
      body: (Number(rows('SELECT COUNT(*) AS n FROM BodyWeight')[0]?.n) || 0) + (Number(rows('SELECT COUNT(*) AS n FROM MeasurementRecord')[0]?.n) || 0),
      times: Number(rows('SELECT COUNT(*) AS n FROM WorkoutTime')[0]?.n) || 0,
    };
    close();
    return out;
  }
  const text = await file.text();
  const { rows } = readWorkoutCSV(text);
  if (!rows.length) throw new Error('No workout rows found in this CSV.');
  const m = new Map();
  for (const r of rows) {
    if (!m.has(r.exercise)) m.set(r.exercise, { name: r.exercise, category: r.category || 'Uncategorised', color: '', sets: 0, first: r.date, last: r.date, match: findByName(r.exercise)?.name || '', byDay: new Map() });
    const e = m.get(r.exercise);
    e.sets++;
    e.byDay.set(r.date, (e.byDay.get(r.date) || 0) + 1);
    if (r.date < e.first) e.first = r.date;
    if (r.date > e.last) e.last = r.date;
  }
  return { kind: 'workout CSV', exercises: [...m.values()].map(({ byDay, ...e }) => ({ ...e, days: [...byDay] })), notes: 0, routines: [], body: 0 };
}

export async function importFile(file, mode, opts = {}) {
  if (await isSqliteFile(file)) return importFitNotesBackup(await file.arrayBuffer(), mode, opts);
  return importWorkoutCSV(await file.text(), mode, opts);
}

async function findOrMakeExercise(name, categoryName, type) {
  let ex = findByName(name);
  if (!ex) {
    const cat = await ensureCategory(categoryName);
    ex = { id: S.uid(), name, categoryId: cat.id, type, notes: '', increment: 0, rest: 0, fav: false };
    await S.put('exercises', ex);
  }
  return ex;
}

export async function importWorkoutCSV(text, mode, opts = {}) {
  const read = readWorkoutCSV(text);
  const { skipped } = read;
  if (!read.rows.length) throw new Error('No workout rows found in this CSV.');
  const rows = read.rows.filter((r) => wants(opts, r.exercise, r.date));
  if (mode === 'replace') await S.clear(LOG_COLLS);

  const byEx = new Map();
  for (const r of rows) {
    if (!byEx.has(r.exercise)) byEx.set(r.exercise, []);
    byEx.get(r.exercise).push(r);
  }
  const exIds = new Map();
  let newExercises = 0;
  for (const [name, list] of byEx) {
    const before = S.data.exercises.length;
    const ex = await findOrMakeExercise(name, list[0].category, inferType(list));
    if (S.data.exercises.length > before) newExercises++;
    exIds.set(name, ex.id);
  }

  const seen = new Map();
  const sets = [];
  // sets that are here already, however they got here: this app's own list, or a FitNotes backup, has them too
  const here = new Map(), dayKey = (date, exId) => `${date}|${exId}`;
  for (const s of S.data.sets) if (C_isDone(s)) { const k = dayKey(s.date, s.exerciseId); if (!here.has(k)) here.set(k, new Set()); here.get(k).add(s); }
  const twin = (r, exId) => {
    const l = here.get(dayKey(r.date, exId)), s = l && [...l].find((x) => (x.reps || 0) === r.reps && Math.abs((x.kg || 0) - r.kg) < 0.06 && Math.abs((x.secs || 0) - r.secs) < 1 && Math.abs((x.dist || 0) - r.dist) < 10);
    if (s) l.delete(s);
    return !!s;
  };
  rows.forEach((r, i) => {
    const key = `${r.date}|${r.exercise}|${r.kg.toFixed(3)}|${r.reps}|${Math.round(r.dist)}|${r.secs}`;
    const n = (seen.get(key) || 0) + 1; // repeated identical sets on one day stay distinct
    seen.set(key, n);
    const id = 'csv' + hashStr(key + '#' + n);
    const old = S.get('sets', id), exId = exIds.get(r.exercise);
    if (old) { here.get(dayKey(old.date, old.exerciseId))?.delete(old); return; } // already imported
    if (twin(r, exId)) return;
    sets.push({ id, date: r.date, exerciseId: exId, kg: r.kg, reps: r.reps, dist: r.dist, secs: r.secs, note: r.note, rpe: r.rpe || 0, t: i, done: true, imported: true });
  });
  await S.putMany('sets', sets);
  return { kind: 'workout CSV', sets: sets.length, exercises: newExercises, skipped };
}

// FitNotes backups are SQLite databases. sql.js (WebAssembly SQLite) reads them in the app.
export async function importFitNotesBackup(buffer, mode, opts = {}) {
  const { rows, close } = await openDb(buffer);
  const db = { close };

  // replacing is about workouts: only what an earlier FitNotes import brought in goes from the rest, so your
  // programs, scans and weigh-ins from elsewhere stay
  if (mode === 'replace') {
    await S.clear(LOG_COLLS);
    if (opts.body !== false) await S.delMany('records', S.data.records.filter((r) => /^fn/.test(r.id)).map((r) => r.id));
    if (opts.routines !== false) await S.delMany('programs', S.data.programs.filter((p) => /^fnr/.test(p.id) && !p.run).map((p) => p.id));
  }

  // Categories and exercises, matched to existing ones by name.
  // categories are made only when an imported exercise needs one
  const catRows = new Map(rows('SELECT * FROM Category').map((c) => [c._id, c]));
  const catMap = { get: async (id) => { const c = catRows.get(id); return c ? ensureCategory(c.name, c.colour ? argbToHex(c.colour) : undefined) : null; } };
  const exNames = new Map(rows('SELECT _id, name FROM exercise').map((e) => [e._id, String(e.name)]));
  const logs = rows('SELECT * FROM training_log ORDER BY date, _id').filter((l) => wants(opts, exNames.get(l.exercise_id), normaliseDate(l.date)));
  const logged = new Set(logs.map((l) => l.exercise_id));

  // Distances: assume metres, but scale down if they're clearly stored 1000x larger.
  const dists = logs.map((l) => Number(l.distance) || 0).filter((d) => d > 0).sort((a, b) => a - b);
  const distScale = dists.length && dists[Math.floor(dists.length / 2)] > 100000 ? 1 / 1000 : 1;

  // FitNotes settings: its unit (for weight steps) and whether sets had to be ticked off
  const fset = rows('SELECT * FROM settings')[0] || {};
  const appLb = fset.metric === 0 || fset.metric === '0';
  const ticking = Number(fset.mark_sets_complete) === 1;
  const KG_LB = 0.45359237;
  const toKg = (v, lb) => (lb ? v * KG_LB : v);
  const bars = new Map(rows('SELECT * FROM Barbell').map((b) => [b.exercise_id, b]));
  let steps = 0, barsSet = 0;

  const exMap = new Map();
  let newExercises = 0;
  // only the chosen exercises (default: the ones with sets) are created or linked
  const exRows = rows('SELECT * FROM exercise').filter((e) => (opts.only ? opts.only.has(String(e.name).toLowerCase()) : logged.has(e._id)));
  for (const e of exRows) {
    const its = logs.filter((l) => l.exercise_id === e._id).map((l) => ({ kg: +l.metric_weight || 0, reps: +l.reps || 0, dist: +l.distance || 0, secs: +l.duration_seconds || 0 }));
    let ex = findByName(e.name);
    if (!ex) {
      const cat = (await catMap.get(e.category_id)) || (await ensureCategory('Uncategorised'));
      const rest = Number(e.default_rest_time) || 0;
      ex = { id: S.uid(), name: e.name, categoryId: cat.id, type: its.length ? inferType(its) : 'weight_reps', notes: e.notes || '', increment: 0, rest: rest >= 10 && rest <= 900 ? rest : 0, fav: !!e.is_favourite };
      await S.put('exercises', ex);
      newExercises++;
    }
    // its weight step (in FitNotes' unit, or the exercise's own: 1 kg, 2 lb) and bar/handle weight (0 kg, 1 lb),
    // where AFS Lift doesn't have one yet
    const upd = {};
    const inc = Number(e.weight_increment) || 0;
    if (inc > 0 && !(ex.increment > 0)) { upd.increment = toKg(inc, Number(e.weight_unit_id) === 2 || (Number(e.weight_unit_id) !== 1 && appLb)); steps++; }
    const bar = bars.get(e._id);
    if (bar && ex.loading?.base == null) { upd.loading = { ...(ex.loading || {}), base: toKg(Number(bar.weight) || 0, Number(bar.unit) === 1) }; barsSet++; }
    if (Object.keys(upd).length) { ex = { ...S.get('exercises', ex.id), ...upd }; await S.put('exercises', ex); }
    exMap.set(e._id, ex.id);
  }

  // set comments (FitNotes' Comment table, owner type 1 = a set)
  const setNotes = new Map(rows('SELECT * FROM Comment').filter((c) => Number(c.owner_type_id) === 1 && c.comment).map((c) => [c.owner_id, String(c.comment)]));
  const sets = [];
  const fixes = []; // sets imported before: bring them up to date (ticked or not, comment)
  let unticked = 0;
  for (const l of logs) {
    const exerciseId = exMap.get(l.exercise_id);
    const date = normaliseDate(l.date);
    if (!exerciseId || !date) continue;
    const id = 'fn' + l._id;
    // a set never ticked off (with ticking on) wasn't done: it comes in as skipped, so it counts for nothing
    const skip = ticking && l.is_complete != null && Number(l.is_complete) === 0;
    const note = setNotes.get(l._id) || '';
    const old = S.get('sets', id);
    if (old) {
      if (old.imported && (C_isDone(old) === skip || (note && !old.note))) {
        if (skip && C_isDone(old)) unticked++; // counted only when it changes
        fixes.push({ ...old, done: !skip, skipped: skip || undefined, note: old.note || note });
      }
      continue;
    }
    if (skip) unticked++;
    sets.push({ id, date, exerciseId, kg: Number(l.metric_weight) || 0, reps: Number(l.reps) || 0, tkg: skip ? Number(l.metric_weight) || 0 : undefined, treps: skip ? Number(l.reps) || 0 : undefined, dist: (Number(l.distance) || 0) * distScale, secs: Number(l.duration_seconds) || 0, note, t: l._id, done: !skip, skipped: skip || undefined, imported: true });
  }
  await S.putMany('sets', [...sets, ...fixes]);

  // FitNotes groups (exercises done together) become that day's supersets, unless the day already has some
  const byGroup = new Map();
  for (const g of rows('SELECT * FROM WorkoutGroupExercise')) {
    const exId = exMap.get(g.exercise_id), date = normaliseDate(g.date);
    if (!exId || !date || !wants({ from: opts.from, to: opts.to }, '', date)) continue;
    const k = `${date}|${g.workout_group_id}`;
    if (!byGroup.has(k)) byGroup.set(k, { date, ids: [] });
    if (!byGroup.get(k).ids.includes(exId)) byGroup.get(k).ids.push(exId);
  }
  const ssByDate = new Map();
  for (const { date, ids } of byGroup.values()) if (ids.length > 1 && S.data.sets.some((x) => x.date === date)) (ssByDate.get(date) || ssByDate.set(date, []).get(date)).push(ids);
  const ssNotes = [...ssByDate].filter(([date]) => !S.get('notes', 'ss|' + date)).map(([date, groups]) => ({ id: 'ss|' + date, groups }));
  await S.putMany('notes', ssNotes);

  // Workout notes
  const notes = [];
  if (opts.notes !== false) for (const c of rows('SELECT * FROM WorkoutComment')) {
    const date = normaliseDate(c.date);
    if (date && c.comment && wants({ from: opts.from, to: opts.to }, '', date)) notes.push({ id: date, text: String(c.comment) });
  }
  const newNotes = notes.filter((n) => !S.get('notes', n.id));
  await S.putMany('notes', newNotes); // one you've changed since stays as you left it

  // Routines become programs; each routine section becomes a program day.
  const programs = [];
  if (opts.routines !== false) for (const r of rows('SELECT * FROM Routine')) {
    const days = [];
    const sections = rows(`SELECT * FROM RoutineSection WHERE routine_id=${Number(r._id)} ORDER BY sort_order`);
    for (const sec of sections) {
      const items = [];
      for (const rse of rows(`SELECT * FROM RoutineSectionExercise WHERE routine_section_id=${Number(sec._id)} ORDER BY sort_order`)) {
        const exerciseId = exMap.get(rse.exercise_id);
        if (!exerciseId) continue;
        const planned = rows(`SELECT * FROM RoutineSectionExerciseSet WHERE routine_section_exercise_id=${Number(rse._id)} ORDER BY sort_order`);
        const exType = S.get('exercises', exerciseId)?.type;
        items.push({
          id: 'fni' + rse._id, exerciseId, sets: Math.max(1, planned.length || 3), reps: Number(planned[0]?.reps) || (exType === 'weight_reps' ? 5 : 0), repMax: 0,
          rule: exType === 'weight_reps' ? 'linear' : 'none', inc: 0, failLimit: 3, deloadPct: 0.1, startKg: 0, note: '',
        });
      }
      days.push({ id: 'fnd' + sec._id, name: sec.name || `Day ${days.length + 1}`, notes: '', items });
    }
    programs.push({ id: 'fnr' + r._id, name: r.name, notes: r.notes || '', weeks: 0, deloadWeeks: [], deloadPct: 0.2, days: days.length ? days : [{ id: S.uid(), name: 'Day 1', notes: '', items: [] }], run: null, history: [] });
  }
  const newRoutines = programs.filter((r) => !S.get('programs', r.id));
  await S.putMany('programs', newRoutines);

  // Body weight, body fat and custom measurements
  const records = [];
  if (opts.body !== false) for (const b of rows('SELECT * FROM BodyWeight')) {
    const date = normaliseDate(b.date);
    if (!date) continue;
    if (b.body_weight_metric > 0) records.push({ id: 'fnbw' + b._id, measureId: 'bodyweight', date, value: Number(b.body_weight_metric), note: b.comments || '' });
    if (b.body_fat > 0) records.push({ id: 'fnbf' + b._id, measureId: 'bodyfat', date, value: Number(b.body_fat), note: '' });
  }
  if (opts.body !== false) for (const m of rows('SELECT * FROM Measurement')) {
    const recs = rows(`SELECT * FROM MeasurementRecord WHERE measurement_id=${Number(m._id)}`);
    if (!recs.length) continue;
    let measure = S.data.measures.find((x) => x.name.toLowerCase() === String(m.name).toLowerCase());
    if (!measure) {
      measure = { id: 'fnm' + m._id, name: m.name, unit: '', order: S.data.measures.length };
      await S.put('measures', measure);
    }
    for (const r of recs) {
      const date = normaliseDate(r.date);
      if (date) records.push({ id: 'fnmr' + r._id, measureId: measure.id, date, value: Number(r.value), note: r.comment || '' });
    }
  }
  for (const id of ['bodyweight', 'bodyfat']) {
    if (!S.get('measures', id) && records.some((r) => r.measureId === id)) {
      await S.put('measures', { id, name: id === 'bodyweight' ? 'Body weight' : 'Body fat', unit: id === 'bodyweight' ? 'weight' : '%', order: 0 });
    }
  }
  // a day that already has a weigh-in (typed, from a scan, Cronometer or Health Connect) keeps that one
  const haveRec = new Set(S.data.records.map((r) => `${r.measureId}|${r.date}`));
  const newRecords = records.filter((r) => !S.get('records', r.id) && !haveRec.has(`${r.measureId}|${r.date}`));
  await S.putMany('records', newRecords);

  // Workout start and end times (FitNotes' workout timer), for days that have sets. Times you logged in
  // AFS Lift win. Marked as already handled for Health Connect so old workouts aren't sent there.
  const times = [];
  if (opts.times !== false) for (const w of rows('SELECT * FROM WorkoutTime')) {
    const date = normaliseDate(w.workout_date);
    if (!date || !wants({ from: opts.from, to: opts.to }, '', date)) continue;
    const start = Date.parse(w.start_date_time), end = Date.parse(w.end_date_time);
    if (!(start > 0) || !(end > start) || end - start > 12 * 3600e3) continue;
    if (S.get('notes', 'w|' + date)?.start || !S.data.sets.some((s) => s.date === date)) continue;
    times.push({ id: 'w|' + date, start, end, pausedMs: 0, hc: true, imported: true });
  }
  await S.putMany('notes', times);
  db.close();

  return {
    kind: 'FitNotes backup',
    times: times.length,
    unticked, supersets: ssNotes.length, setNotes: [...sets, ...fixes].filter((x) => x.note).length, steps, bars: barsSet, fixed: fixes.length,
    sets: sets.length,
    exercises: newExercises,
    routines: newRoutines.length,
    body: newRecords.length,
    notes: newNotes.length,
    cardio: sets.some((s) => s.dist > 0),
  };
}

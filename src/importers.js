// Brings in the user's own history: a FitNotes CSV export, a FitNotes backup file, or an AFS Lift backup.
import * as S from './store.js';
import { readWorkoutCSV, inferType, hashStr, argbToHex, normaliseDate } from './calc.js';
import { ensureCategory } from './seed.js';
import { norm } from './exlib.js';

// Same lift under a slightly different name ("DB" vs "Dumbbell", plurals) counts as one exercise.
const findByName = (name) => { const l = String(name).toLowerCase(), n = norm(name); return S.data.exercises.find((e) => e.name.toLowerCase() === l || (e.aliases || []).some((a) => a.toLowerCase() === l)) || S.data.exercises.find((e) => norm(e.name) === n); };

const LOG_COLLS = ['sets', 'notes'];

export async function importFile(file, mode) {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const isSqlite = new TextDecoder().decode(head).startsWith('SQLite format 3');
  if (isSqlite) return importFitNotesBackup(await file.arrayBuffer(), mode);
  const text = await file.text();
  const trimmed = text.trimStart();
  if (trimmed.startsWith('{')) {
    if (mode !== 'replace') throw new Error('AFS Lift backups restore everything, so choose "Replace" for them.');
    await S.restore(JSON.parse(text));
    return { kind: 'AFS Lift backup', sets: S.data.sets.length, exercises: S.data.exercises.length };
  }
  return importWorkoutCSV(text, mode);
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

export async function importWorkoutCSV(text, mode) {
  const { rows, skipped } = readWorkoutCSV(text);
  if (!rows.length) throw new Error('No workout rows found in this CSV.');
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
  rows.forEach((r, i) => {
    const key = `${r.date}|${r.exercise}|${r.kg.toFixed(3)}|${r.reps}|${Math.round(r.dist)}|${r.secs}`;
    const n = (seen.get(key) || 0) + 1; // repeated identical sets on one day stay distinct
    seen.set(key, n);
    const id = 'csv' + hashStr(key + '#' + n);
    if (S.get('sets', id)) return; // already imported
    sets.push({ id, date: r.date, exerciseId: exIds.get(r.exercise), kg: r.kg, reps: r.reps, dist: r.dist, secs: r.secs, note: r.note, rpe: r.rpe || 0, t: i, done: true, imported: true });
  });
  await S.putMany('sets', sets);
  return { kind: 'workout CSV', sets: sets.length, exercises: newExercises, skipped };
}

// FitNotes backups are SQLite databases. sql.js (WebAssembly SQLite) reads them in the app.
export async function importFitNotesBackup(buffer, mode) {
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

  if (mode === 'replace') await S.clear(['sets', 'notes', 'programs', 'records']);

  // Categories and exercises, matched to existing ones by name.
  const catMap = new Map();
  for (const c of rows('SELECT * FROM Category')) {
    const color = c.colour ? argbToHex(c.colour) : undefined;
    catMap.set(c._id, await ensureCategory(c.name, color));
  }
  const logs = rows('SELECT * FROM training_log ORDER BY date, _id');

  // Distances: assume metres, but scale down if they're clearly stored 1000x larger.
  const dists = logs.map((l) => Number(l.distance) || 0).filter((d) => d > 0).sort((a, b) => a - b);
  const distScale = dists.length && dists[Math.floor(dists.length / 2)] > 100000 ? 1 / 1000 : 1;

  const exMap = new Map();
  let newExercises = 0;
  const exRows = rows('SELECT * FROM exercise');
  for (const e of exRows) {
    const its = logs.filter((l) => l.exercise_id === e._id).map((l) => ({ kg: +l.metric_weight || 0, reps: +l.reps || 0, dist: +l.distance || 0, secs: +l.duration_seconds || 0 }));
    let ex = findByName(e.name);
    if (!ex) {
      const cat = catMap.get(e.category_id) || (await ensureCategory('Uncategorised'));
      const rest = Number(e.default_rest_time) || 0;
      ex = { id: S.uid(), name: e.name, categoryId: cat.id, type: its.length ? inferType(its) : 'weight_reps', notes: e.notes || '', increment: 0, rest: rest >= 10 && rest <= 900 ? rest : 0, fav: !!e.is_favourite };
      await S.put('exercises', ex);
      newExercises++;
    }
    exMap.set(e._id, ex.id);
  }

  const sets = [];
  for (const l of logs) {
    const exerciseId = exMap.get(l.exercise_id);
    const date = normaliseDate(l.date);
    if (!exerciseId || !date) continue;
    const id = 'fn' + l._id;
    if (S.get('sets', id)) continue;
    sets.push({ id, date, exerciseId, kg: Number(l.metric_weight) || 0, reps: Number(l.reps) || 0, dist: (Number(l.distance) || 0) * distScale, secs: Number(l.duration_seconds) || 0, note: '', t: l._id, done: true, imported: true });
  }
  await S.putMany('sets', sets);

  // Workout notes
  const notes = [];
  for (const c of rows('SELECT * FROM WorkoutComment')) {
    const date = normaliseDate(c.date);
    if (date && c.comment) notes.push({ id: date, text: String(c.comment) });
  }
  const newNotes = notes.filter((n) => !S.get('notes', n.id));
  await S.putMany('notes', notes);

  // Routines become programs; each routine section becomes a program day.
  const programs = [];
  for (const r of rows('SELECT * FROM Routine')) {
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
  for (const b of rows('SELECT * FROM BodyWeight')) {
    const date = normaliseDate(b.date);
    if (!date) continue;
    if (b.body_weight_metric > 0) records.push({ id: 'fnbw' + b._id, measureId: 'bodyweight', date, value: Number(b.body_weight_metric), note: b.comments || '' });
    if (b.body_fat > 0) records.push({ id: 'fnbf' + b._id, measureId: 'bodyfat', date, value: Number(b.body_fat), note: '' });
  }
  for (const m of rows('SELECT * FROM Measurement')) {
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
  const newRecords = records.filter((r) => !S.get('records', r.id));
  await S.putMany('records', newRecords);
  db.close();

  return {
    kind: 'FitNotes backup',
    sets: sets.length,
    exercises: newExercises,
    routines: newRoutines.length,
    body: newRecords.length,
    notes: newNotes.length,
    cardio: sets.some((s) => s.dist > 0),
  };
}

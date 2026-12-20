// Programs: multi-week plans with days, per-exercise progression rules, deload weeks and runs.
// Progress is never stored separately: it's replayed from the sets logged in the current run,
// so editing or deleting a logged set always keeps the plan consistent.
import * as S from './store.js';
import * as C from './calc.js';

export const key = (wk, dy) => `${wk}|${dy}`;

export function newItem(exerciseId) {
  return { id: S.uid(), exerciseId, sets: 3, reps: 5, repMax: 0, rule: 'linear', inc: 0, failLimit: 3, deloadPct: 0.1, startKg: 0, note: '' };
}
export function newProgram() {
  return { id: S.uid(), name: '', notes: '', weeks: 0, deloadWeeks: [], deloadPct: 0.2, days: [{ id: S.uid(), name: 'Day 1', notes: '', items: [] }], run: null, history: [] };
}

export const active = () => S.data.programs.find((p) => p.run && !p.run.ended) || null;

export function stepKg(item) {
  const e = S.get('exercises', item.exerciseId);
  return item.inc > 0 ? item.inc : e?.increment > 0 ? e.increment : C.defaultStepKg(S.settings.unit);
}

export function runSets(p, runId = p.run?.id) {
  return runId ? S.data.sets.filter((s) => s.run === runId) : [];
}

// Map "wk|dy" → {wk, dy, date, sets}
export function sessions(p, runId) {
  const m = new Map();
  for (const s of runSets(p, runId)) {
    const k = key(s.wk, s.dy);
    if (!m.has(k)) m.set(k, { wk: s.wk, dy: s.dy, date: s.date, sets: [] });
    const g = m.get(k);
    g.sets.push(s);
    if (s.date < g.date) g.date = s.date;
  }
  return m;
}
export const sessionDone = (g) => !!g && g.sets.some(C.isDone);

export function status(p) {
  if (!p.run) return null;
  const m = sessions(p);
  const skipped = new Set(p.run.skipped || []);
  const nd = p.days.length;
  let done = 0, skip = 0, next = null;
  const maxW = p.weeks > 0 ? p.weeks : 5000;
  outer: for (let w = 1; w <= maxW; w++) {
    for (let d = 0; d < nd; d++) {
      const k = key(w, d);
      if (skipped.has(k)) { skip++; continue; }
      if (sessionDone(m.get(k))) { done++; continue; }
      next = { wk: w, dy: d, pending: m.get(k) || null };
      break outer;
    }
  }
  const total = p.weeks > 0 ? p.weeks * nd : 0;
  return { done, skipped: skip, next, total, finished: !next && total > 0, week: next ? next.wk : p.weeks };
}

function startKgFor(p, item) {
  if (item.startKg > 0) return item.startKg;
  const before = S.data.sets.filter((s) => s.exerciseId === item.exerciseId && C.isDone(s) && s.kg > 0 && (!p.run || s.date <= p.run.start) && s.run !== p.run?.id);
  if (!before.length) return 0;
  const lastDate = before.reduce((a, s) => (s.date > a ? s.date : a), '');
  return Math.max(...before.filter((s) => s.date === lastDate).map((s) => s.kg));
}

// Next target for a program item, optionally for a specific week (deload weeks lighten it).
export function planned(p, item, wk) {
  const step = stepKg(item);
  const deload = new Set(p.deloadWeeks || []);
  const sess = [...sessions(p).values()]
    .filter((g) => sessionDone(g) && g.sets.some((s) => s.item === item.id))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.wk - b.wk || a.dy - b.dy))
    .map((g) => ({ wk: g.wk, deload: deload.has(g.wk), sets: g.sets.filter((s) => s.item === item.id) }));
  const start = startKgFor(p, item);
  const r = C.progress(item, sess, start, step);
  let kg = r.kg;
  const isDeload = wk && deload.has(wk);
  if (isDeload) kg = C.roundToStep(kg * (1 - (p.deloadPct ?? 0.2)), step);
  return { ...r, kg, deload: !!isDeload, start, step, sessions: sess.length };
}

export async function startRun(p, date) {
  const run = { id: S.uid(), start: date, skipped: [], ended: null };
  await S.put('programs', { ...p, run });
}

export async function endRun(p, date) {
  const st = status(p);
  const entry = { id: p.run.id, start: p.run.start, ended: date, done: st.done, skipped: st.skipped };
  await S.put('programs', { ...p, run: null, history: [...(p.history || []), entry] });
}

export async function skip(p, wk, dy) {
  await S.put('programs', { ...p, run: { ...p.run, skipped: [...(p.run.skipped || []), key(wk, dy)] } });
}

// Puts a program day into the log as planned sets. Returns the sets (existing ones if already started).
export async function startSession(p, wk, dy, date) {
  const existing = runSets(p).filter((s) => s.wk === wk && s.dy === dy);
  if (existing.length) return existing;
  const day = p.days[dy];
  const base = Date.now();
  const out = [];
  day.items.forEach((item, ii) => {
    const t = planned(p, item, wk);
    for (let i = 0; i < (item.sets || 1); i++) {
      out.push({ id: S.uid() + ii + '_' + i, date, exerciseId: item.exerciseId, kg: t.kg, reps: t.reps, dist: 0, secs: 0, note: '', t: base + ii * 100 + i, done: false, prog: p.id, run: p.run.id, wk, dy, item: item.id });
    }
  });
  await S.putMany('sets', out);
  return out;
}

export function findItem(p, itemId) {
  for (const d of p.days) for (const it of d.items) if (it.id === itemId) return it;
  return null;
}

// Numbers for the program's Stats tab.
export function stats(p) {
  const sets = runSets(p).filter(C.isDone);
  const st = status(p);
  const exIds = [...new Set(p.days.flatMap((d) => d.items.map((i) => i.exerciseId)))];
  const rows = exIds.map((exId) => {
    const item = p.days.flatMap((d) => d.items).find((i) => i.exerciseId === exId);
    const mine = sets.filter((s) => s.exerciseId === exId);
    const before = S.data.sets.filter((s) => s.exerciseId === exId && C.isDone(s) && s.date < p.run.start);
    const best = (list) => list.reduce((a, s) => Math.max(a, C.e1rm(s.kg, s.reps)), 0);
    return { exId, start: startKgFor(p, item), next: planned(p, item).kg, e1Before: best(before), e1Now: best(mine), sets: mine.length, volume: mine.reduce((a, s) => a + (s.kg || 0) * (s.reps || 0), 0) };
  });
  return { st, rows, totalSets: sets.length, volume: sets.reduce((a, s) => a + (s.kg || 0) * (s.reps || 0), 0) };
}

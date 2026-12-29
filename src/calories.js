// AFS Lift: calories for a workout, two ways.
// 1. The app's estimate: MET × body weight (kg) × hours, using the 2024 Adult Compendium of Physical
//    Activities (1 MET ≈ 1 kcal per kg per hour). The MET is picked from what you logged:
//      3.5  resistance training, multiple exercises, 8–15 reps (02054)
//      5.0  heavy lifting: squats, deadlifts, low reps (02052)
//      5.8  circuit / reciprocal supersets (02055)
//      6.0  vigorous weight lifting or bodybuilding (02050)
//    Only the time your sets account for counts, not the whole clock: each working set is its reps at ~4 s
//    a rep plus up to 2 minutes of rest (the rest the measured studies used), each warm-up its reps plus
//    1 minute. Waiting longer than that (a busy gym, a long chat) adds nothing. "Active" leaves out the 1 MET
//    you'd burn anyway.
//    Expect it to be off by 25–30% either way.
// 2. Your watch: what Health Connect has for the workout's time window (active and total kcal, heart
//    rate), read when you look and kept on the workout once found (watches sync late). Active kcal are often
//    only the step counter's, so a number counts as lifting only when the watch logged a lifting session then.
import * as S from './store.js';
import * as C from './calc.js';
import * as P from './programs.js';
import { clockOf, ticks } from './clock.js';

export function bodyKgOn(date) {
  let best = null, any = null;
  for (const r of S.data.records || []) {
    if (r.measureId !== 'bodyweight' || !(r.value > 0)) continue;
    if (!any || r.date > any.date) any = r;
    if (r.date <= date && (!best || r.date > best.date)) best = r;
  }
  return (best || any)?.value || 0;
}

// the workout's start and end (ms) and minutes, from its clock, else from when sets were logged
export function workoutWindow(date) {
  const w = clockOf(date);
  if (w?.start && w?.end && w.end > w.start) return { start: w.start, end: w.end, mins: (w.end - w.start - (w.pausedMs || 0)) / 60000 };
  // still going: so far
  if (w?.start && !w.end && Date.now() - w.start < 12 * 3600e3) { const end = w.pausedAt || Date.now(); return { start: w.start, end, mins: (end - w.start - (w.pausedMs || 0)) / 60000, live: true }; }
  const ats = ticks(date);
  if (ats.length < 2) return null;
  const start = Math.min(...ats) - 120000, end = Math.max(...ats) + 60000;
  return { start, end, mins: (end - start) / 60000 };
}

export function metFor(date) {
  const work = S.data.sets.filter((s) => s.date === date && C.isDone(s) && s.kind !== 'warm' && !s.skipped);
  if (!work.length) return null;
  const why = [];
  let met = 3.5;
  const low = work.filter((s) => s.reps > 0 && s.reps <= 6).length / work.length;
  const rpes = work.map((s) => s.rpe).filter((r) => r > 0);
  const hard = rpes.length >= work.length / 2 && rpes.reduce((a, r) => a + r, 0) / rpes.length >= 8.5;
  const ssIds = new Set(P.supersets(date).flat());
  const ssShare = work.filter((s) => ssIds.has(s.exerciseId)).length / work.length;
  if (ssShare >= 0.5) { met = 5.8; why.push('mostly supersets'); }
  else if (hard && low >= 0.4) { met = 6.0; why.push('heavy, near failure'); }
  else if (hard) { met = 5.0; why.push('near failure'); }
  else if (low >= 0.4) { met = 5.0; why.push('heavy, low reps'); }
  else why.push('moderate lifting');
  return { met, why: why.join(', '), sets: work.length };
}

// { kcal, active, met, why, kg, mins } or { need: 'weight' | 'time' } when it can't be worked out
export function estimate(date) {
  const m = metFor(date);
  if (!m) return null;
  const win = workoutWindow(date);
  if (!win || (!win.live && win.mins < 5)) return { need: 'time' };
  const kg = bodyKgOn(date);
  if (!kg) return { need: 'weight' };
  const counted = Math.min(win.mins, setMinutes(date), 240);
  const h = counted / 60;
  return { kcal: Math.round(m.met * kg * h), active: Math.round((m.met - 1) * kg * h), met: m.met, why: m.why, kg, mins: Math.round(win.mins), counted: Math.round(counted), live: !!win.live };
}
// the minutes your logged sets account for: reps at ~4 s each, plus up to 2 min rest per working set
// (1 min per warm-up)
export function setMinutes(date) {
  let secs = 0;
  for (const s of S.data.sets) {
    if (s.date !== date || !C.isDone(s) || s.skipped) continue;
    const reps = s.reps > 0 ? s.reps : s.secs > 0 ? s.secs / 4 : 8;
    secs += Math.max(20, reps * 4) + (s.kind === 'warm' ? 60 : 120);
  }
  return secs / 60;
}

// ---- the watch's number (Health Connect), kept on the workout record as `watch`
// Health Connect's exercise types that can be a lifting session: other workout, boot camp, calisthenics,
// HIIT, strength training, weightlifting
const LIFTS = new Set([0, 10, 13, 36, 70, 81]);
const MOVES = { 8: 'cycling', 9: 'cycling', 25: 'the elliptical', 37: 'hiking', 53: 'rowing', 54: 'rowing', 56: 'running', 57: 'running', 68: 'stairs', 69: 'stairs', 79: 'walking' };
export const lifted = (types) => (types || []).some((k) => LIFTS.has(k));
export const moveName = (types) => [...new Set((types || []).map((k) => MOVES[k]).filter(Boolean))].join(' and ');
// What the watch's own lifting sessions burned (active kcal), or null when it logged none for at least half of
// the workout. Samsung Health and others write a session's calories as a total and leave active kcal to the
// step counter, so the total less what you'd burn at rest (1 MET) counts when it's higher.
export function liftKcal(sessions, win, kg) {
  const by = new Map();
  for (const x of sessions || []) {
    const mins = (Math.min(x.end, win.end) - Math.max(x.start, win.start)) / 60000;
    if (!LIFTS.has(x.type) || !(mins > 0)) continue;
    const worked = x.total > 0 && kg ? x.total - (kg * mins) / 60 : 0, kcal = Math.max(x.active || 0, worked);
    const o = by.get(x.source) || { mins: 0, kcal: 0 };
    o.mins += mins; if (kcal > 0) o.kcal += kcal;
    by.set(x.source, o);
  }
  // the same workout can come through two apps: take the fuller one, never their sum
  const best = [...by.values()].filter((o) => o.kcal > 0 && o.mins >= (win.end - win.start) / 120000).sort((a, b) => b.mins - a.mins)[0];
  return best ? Math.round(best.kcal) : null;
}
export const watchKept = (date) => clockOf(date)?.watch || null;
const fresh = new Map(); // date → time asked this session
export const askAgain = () => fresh.clear();
export async function refreshWatch(date, read) {
  if (!S.settings.hcCalories || !read) return watchKept(date);
  const win = workoutWindow(date);
  if (!win) return null;
  const kept = watchKept(date);
  // settled once it's a day old and we know what the numbers were from; otherwise ask again at most every 5 minutes
  if (kept?.seen && Date.now() - win.end > 24 * 3600e3) return kept;
  if (Date.now() - (fresh.get(date) || 0) < 5 * 60e3) return kept;
  fresh.set(date, Date.now());
  let r;
  try { r = await read(win.start, win.end); } catch { return kept; }
  if (!r) return kept;
  const got = { active: r.active != null ? Math.round(r.active) : null, total: r.total != null ? Math.round(r.total) : null, hrAvg: r.hrAvg ?? null, hrMax: r.hrMax ?? null, sources: r.sources || [], at: Date.now(),
    // lift: kcal from lifting; seen: the kinds of exercise the watch logged, null when we may not look
    lift: liftKcal(r.sessions, win, bodyKgOn(date)), seen: r.sessions ? r.sessions.map((x) => x.type) : null };
  if (got.active == null && got.total == null && got.hrAvg == null && got.lift == null) return kept;
  const rec = clockOf(date) || { id: 'w|' + date, start: win.start, end: win.end };
  await S.put('notes', { ...rec, watch: got });
  return got;
}

// the source app's name for a package (the common ones)
export function sourceName(pkgs = []) {
  const names = { 'com.sec.android.app.shealth': 'Samsung Health', 'com.google.android.apps.fitness': 'Google Fit', 'com.fitbit.FitbitMobile': 'Fitbit', 'com.garmin.android.apps.connectmobile': 'Garmin Connect', 'com.google.android.apps.healthdata': 'Health Connect', 'com.whoop.android': 'WHOOP', 'com.ouraring.oura': 'Oura', 'com.polar.beat': 'Polar', 'com.polar.polarflow': 'Polar Flow', 'com.coros.coros': 'COROS', 'com.huawei.health': 'Huawei Health' };
  const list = pkgs.map((p) => names[p] || p.split('.').slice(-1)[0]);
  return list.length ? [...new Set(list)].join(', ') : '';
}

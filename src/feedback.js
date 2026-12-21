// AFS Lift: post-workout feedback — how each muscle recovered, its pump and the workload, plus joint pain
// per exercise. Kept as a note record 'fb|<date>' (so it travels with backups), summarised into the day's
// note, and read by the planner: the next time an exercise comes round, a rough day holds the weight.
import * as S from './store.js';
import * as C from './calc.js';
import { musclesOf, muscleLabel } from './muscles.js';

// Answer scales, low = easy on you. Index is what's stored.
export const Q = {
  sore: { label: 'Recovery', ask: (m) => `How had your ${m} recovered from the last time you trained them?`, opts: ['Never got sore', 'Recovered early', 'Recovered just in time', 'Still sore'] },
  pump: { label: 'Pump', ask: (m) => `How was the pump in your ${m}?`, opts: ['Low', 'Moderate', 'Great'] },
  work: { label: 'Workload', ask: (m) => `How did the workload feel for your ${m}?`, opts: ['Easy', 'About right', 'Pushed my limits', 'Too much'] },
  joint: { label: 'Joints', ask: (e) => `Any joint pain during ${e}?`, opts: ['None', 'Mild', 'Moderate', 'A lot'] },
};

export const fbOf = (date) => S.get('notes', 'fb|' + date) || null;

// What today's session asks about: each exercise with logged work sets, and each main muscle they trained
// (in the order you did them).
export function surveyFor(date) {
  const sets = S.data.sets.filter((s) => s.date === date && C.isDone(s) && s.kind !== 'warm').sort(C.setOrder);
  const exIds = [...new Set(sets.map((s) => s.exerciseId))];
  const muscles = [];
  const exByMuscle = {};
  for (const id of exIds) {
    const e = S.get('exercises', id);
    for (const m of musclesOf(e).filter((x) => x.primary)) {
      if (!muscles.includes(m.key)) muscles.push(m.key);
      (exByMuscle[m.key] ||= []).push(id);
    }
  }
  return { exIds, muscles, exByMuscle };
}

// The day is finished when it has work sets and none are left to do.
export function dayComplete(date) {
  const all = S.data.sets.filter((s) => s.date === date && s.kind !== 'warm');
  return all.length > 0 && all.every((s) => C.isDone(s) || s.skipped) && all.some(C.isDone);
}

const lc = (k) => muscleLabel(k).toLowerCase();
export function summaryText(fb) {
  const lines = [];
  for (const [k, a] of Object.entries(fb.muscles || {})) {
    const bits = ['sore', 'pump', 'work'].filter((q) => a[q] != null).map((q) => `${Q[q].label.toLowerCase()} ${Q[q].opts[a[q]].toLowerCase()}`);
    if (bits.length) lines.push(`${muscleLabel(k)}: ${bits.join(', ')}`);
  }
  const joints = Object.entries(fb.joints || {}).filter(([, v]) => v > 0).map(([id, v]) => `${S.get('exercises', id)?.name || 'exercise'} ${Q.joint.opts[v].toLowerCase()}`);
  if (joints.length) lines.push(`Joint pain: ${joints.join(', ')}`);
  if (fb.note) lines.push(fb.note);
  return lines.join('\n');
}

// Save the answers and put a summary in the day's note (replacing any earlier summary, keeping your own text).
const MARK = '— Feedback —';
export async function saveFeedback(date, fb) {
  await S.put('notes', { id: 'fb|' + date, ...fb, at: Date.now() });
  const note = S.get('notes', date);
  const own = (note?.text || '').split(MARK)[0].trim();
  const sum = summaryText(fb);
  const text = [own, sum ? `${MARK}\n${sum}` : ''].filter(Boolean).join('\n\n');
  if (text) await S.put('notes', { ...(note || {}), id: date, text }); else if (note) await S.del('notes', date);
}

// What the last session's feedback means for this exercise next time.
//   hold: don't add weight (rough day: too much work, still sore going in, or joint pain)
//   push: easy, healed early, little pump — there's room for more (a set or a bigger step)
export function verdict(exId, date) {
  const fb = date && fbOf(date);
  if (!fb) return null;
  const e = S.get('exercises', exId);
  const mus = musclesOf(e).filter((m) => m.primary).map((m) => m.key);
  const ans = mus.map((k) => fb.muscles?.[k]).filter(Boolean);
  const max = (q) => Math.max(-1, ...ans.map((a) => (a[q] == null ? -1 : a[q])));
  const min = (q) => Math.min(9, ...ans.map((a) => (a[q] == null ? 9 : a[q])));
  const joint = fb.joints?.[exId] ?? -1;
  const work = max('work'), sore = max('sore');
  const name = lc(mus[0] || '');
  if (joint >= 3) return { act: 'hold', why: `a lot of joint pain on ${shortDate(date)}`, date };
  if (work >= 3) return { act: 'hold', why: `the ${name} workload was too much on ${shortDate(date)}`, date };
  if (sore >= 3) return { act: 'hold', why: `your ${name} were still sore going into ${shortDate(date)}`, date };
  if (joint >= 2 && work >= 2) return { act: 'hold', why: `joint pain and a hard workload on ${shortDate(date)}`, date };
  if (ans.length && work === 0 && sore <= 1 && min('pump') <= 1 && joint <= 0) return { act: 'push', why: `${shortDate(date)} felt easy and your ${name} recovered early`, date };
  return null;
}
const shortDate = (d) => new Date(d + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

// The last day (before `before`) this exercise had logged work sets.
export function lastDayOf(exId, before) {
  let d = null;
  for (const s of S.data.sets) if (s.exerciseId === exId && s.date < before && C.isDone(s) && s.kind !== 'warm' && (!d || s.date > d)) d = s.date;
  return d;
}

// A free (non-program) suggestion after a rough day: repeat last time instead of stepping up.
export function adjustFree(sg, exId, date) {
  const v = sg && verdict(exId, lastDayOf(exId, date));
  if (v?.act === 'hold' && sg.up && sg.from) return { ...sg, kg: sg.from.kg, reps: sg.from.reps, up: false, held: true, fb: v };
  return sg && v ? { ...sg, fb: v } : sg;
}

// Everything answered, oldest first, for the analysis page.
export function allFeedback() {
  return S.data.notes.filter((n) => typeof n.id === 'string' && n.id.startsWith('fb|')).map((n) => ({ ...n, date: n.id.slice(3) })).sort((a, b) => (a.date < b.date ? -1 : 1));
}

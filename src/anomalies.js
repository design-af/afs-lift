// AFS Lift: lifts whose logged sets no longer match the 1RM in use. The 1RM is the best of the last 12 months, so
// it can't come down by itself when you start logging a lift another way or go lighter on purpose. This only finds
// those lifts; you say what changed, and nothing moves until you do.
import * as S from './store.js';
import * as C from './calc.js';
import * as P from './programs.js';
import { clockOf } from './clock.js';

// Tried on two and a half years of real training without RPEs: asking after any two workouts 10% under was wrong
// almost half the time (a light day, a day of higher reps). Comparing like with like and waiting for a third
// workout, unless the gap is big, was wrong about a quarter of the time and still found the same lifts.
export const LOW = 0.1;   // this far under the 1RM is low
export const FAR = 0.2;   // this far under needs only two workouts
const LIGHTER = 0.05;     // and lighter than you've done for as many reps
const RECENT = 90;        // days: a lift you've stopped doing isn't asked about

// did this set come from a plan written as a % of the max, and get done as planned? Then it says nothing new.
function pctPlanned(s) {
  if (!s.prog || !s.item || !(s.tkg > 0) || s.kg < s.tkg - 1e-6 || s.reps < (s.treps || 0)) return false;
  const p = S.get('programs', s.prog), item = p && P.findItem(p, s.item);
  const b = item && P.blocksOf(item).find((x) => x.id === (s.block || s.item));
  return !!b && P.blockAt(b, s.wk).mode === 'pct';
}
const effort = (s) => (s.rpe > 0 ? s.rpe : s.reps <= (s.treps || 0) ? s.rpeTarget || 0 : 0);

// Each workout of one exercise, oldest first: { date, use (what the 1RM counts that day), best (the most any set
// that day shows), sets, skip (a day that can't tell: a deload, easy on purpose, or done as a % of the max) }
export function sessions(sets) {
  const days = new Map(), out = [];
  for (const s of sets) if (C.isWork(s) && s.kg > 0 && s.reps > 0) days.has(s.date) ? days.get(s.date).push(s) : days.set(s.date, [s]);
  for (const [date, list] of days) {
    const top = C.dayTop(list);
    if (!top || top.reps > 15) continue;
    const ramp = C.likelyWarmups(list), work = list.filter((s) => s.reps <= 15 && !ramp.has(s.id));
    const deload = work.some((s) => s.prog && s.wk && (S.get('programs', s.prog)?.deloadWeeks || []).includes(s.wk));
    const easy = work.every((s) => effort(s) > 0 && effort(s) <= 7);
    out.push({ date, sets: work, use: C.e1rmAt(top.kg, top.reps, top.rpe), best: Math.max(...work.map((s) => C.e1rmAt(s.kg, s.reps, effort(s)))), skip: deload || easy || work.some(pctPlanned) });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}
// The latest workouts in a row that came in under `max`, when there are enough of them to ask.
function lowRun(list, max) {
  let run = [];
  list.forEach((d, i) => {
    const drop = 1 - d.best / max;
    if (drop > LOW && d.skip) return;
    const since = C.addDays(d.date, -365), before = list.slice(0, i).filter((x) => x.date >= since);
    const like = drop >= FAR || d.sets.every((s) => before.some((x) => x.sets.some((y) => y.reps >= s.reps && y.kg * (1 - LIGHTER) >= s.kg)));
    run = drop > LOW && like ? [...run, { ...d, drop }] : [];
  });
  return run.length >= 3 || (run.length === 2 && run.every((d) => d.drop >= FAR)) ? run : null;
}
// One exercise → { id, from, to, date (the first lower day), last, n } or null.
export function dropOf(e, sets, today = C.isoDate(new Date())) {
  const open = !clockOf(today)?.end; // today's workout counts once it's finished
  const mine = sets.filter((s) => s.date >= (e.maxSince || '') && (s.date < today || (s.date === today && !open)));
  const last = mine.reduce((a, s) => (C.isWork(s) && s.date > a ? s.date : a), '');
  if (!last || last < C.addDays(today, -RECENT)) return null;
  const m = P.maxOf(e.id), typed = m.source === 'entered' ? m.manualDate : '';
  const all = sessions(mine);
  let run = m.value && lowRun(all, m.value);
  if (run && typed) { run = run.filter((d) => d.date >= typed); if (run.length < 2 || (run.length < 3 && run.some((d) => d.drop < FAR))) run = null; }
  if (!run) return null;
  // "just off days": quiet until that many more come in
  if (e.dropQuiet && run.filter((d) => d.date > e.dropQuiet.date).length < (run[0].date > e.dropQuiet.date ? 0 : e.dropQuiet.more)) return null;
  // it may have come down in steps: go by where it has settled
  for (let next = run; next;) {
    run = next;
    next = lowRun(all, Math.max(...all.filter((d) => d.date >= run[0].date).map((d) => d.use)));
    if (next && next[0].date <= run[0].date) next = null;
  }
  const to = P.maxOf(e.id, null, { from: run[0].date }).logged;
  return to > 0 && to < m.value ? { id: e.id, from: m.value, to, date: run[0].date, last: run.at(-1).date, n: run.length } : null;
}
let cache = {};
const fresh = () => { const today = C.isoDate(new Date()); if (cache.v !== S.changed() || cache.today !== today) cache = { v: S.changed(), today, one: new Map(), list: null }; return cache; };
// One lift alone: a workout redraws after every set, so it doesn't go through them all.
export function dropFor(exId) {
  const c = fresh(), e = S.get('exercises', exId);
  if (!c.one.has(exId)) c.one.set(exId, e?.type === 'weight_reps' ? dropOf(e, S.data.sets.filter((s) => s.exerciseId === exId), c.today) : null);
  return c.one.get(exId);
}
// Every lift to ask about, the biggest drop first.
export function drops() {
  const c = fresh();
  if (c.list) return c.list;
  const by = new Map();
  for (const s of S.data.sets) by.has(s.exerciseId) ? by.get(s.exerciseId).push(s) : by.set(s.exerciseId, [s]);
  for (const e of S.data.exercises) if (!c.one.has(e.id)) c.one.set(e.id, e.type === 'weight_reps' && by.has(e.id) ? dropOf(e, by.get(e.id), c.today) : null);
  c.list = [...c.one.values()].filter(Boolean).sort((a, b) => a.to / a.from - b.to / b.from);
  return c.list;
}

// What changed: 'log' (it's logged another way now: older sets leave the 1RM and the PRs), 'less' (lighter on
// purpose: a new 1RM, the PRs stay) or 'off' (just off days). Sets not logged yet are worked out again.
// Returns { n: sets changed, undo }.
export async function answerDrop(d, how) {
  const e = S.get('exercises', d.id), was = { maxSince: e.maxSince, logSince: e.logSince, max1rm: e.max1rm, maxDate: e.maxDate, dropQuiet: e.dropQuiet };
  const put = async (x) => { await S.put('exercises', { ...S.get('exercises', d.id), ...x }); return how === 'off' ? 0 : P.replanPending(d.id); };
  const typed = e.max1rm > d.to ? { max1rm: 0, maxDate: '' } : {};
  const n = await put(how === 'off' ? { dropQuiet: { date: d.last, more: e.dropQuiet && e.dropQuiet.date >= d.date ? e.dropQuiet.more * 2 : 3 } }
    : { maxSince: d.date, dropQuiet: undefined, ...typed, ...(how === 'log' ? { logSince: d.date } : {}) });
  return { n, undo: () => put(was) };
}

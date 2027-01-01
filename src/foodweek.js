// AFS Lift: looking back over your food. The last 7 days as a rolling window, and whether lifting days need more.
// Only full days are averaged: one with nothing logged, or half logged, is not a light day. Today joins once it's closed.
import * as S from './store.js';
import * as C from './calc.js';
import * as F from './food.js';
import * as L from './foodplan.js';
import * as N from './foodprog.js';
import * as T from './fasting.js';

const iso = () => C.isoDate(new Date());
const mean = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);
const gap = (a, b) => Math.round((C.parseIso(b) - C.parseIso(a)) / 864e5);
export const KEYS = ['kcal', 'p', 'c', 'f', 'fi'];
export const MIN_DAYS = 4; // full days before an average stands for the week

// the last day a window can end on, looking from `date`
export function endFor(date, today = iso()) {
  if (date < today) return date;
  return S.settings.foodDays?.[today] === 'full' && F.logged(today) ? today : C.addDays(today, -1);
}
// days you lifted on: a working set of anything but cardio (a walk isn't lifting)
export function liftDays(from, to) {
  const out = new Set();
  for (const s of S.data.sets) if (s.date >= from && s.date <= to && !out.has(s.date) && C.isWork(s) && !s.skipped && !['distance_time', 'time'].includes(S.get('exercises', s.exerciseId)?.type)) out.add(s.date);
  return out;
}
const dayOf = (date) => ({ date, state: F.dayState(date), n: F.dayTotal(date), t: F.targetOn(date) });
const goal = (t, k) => (k === 'fi' ? (t?.kcal ? F.fiberGoal(t.kcal) : 0) : t?.[k] || 0);
// which targets a full day met, with carbs and fat where their shared pool put them, like the Macros tab
const hits = (d) => { const t = d.t && F.moved(d.t, d.n); return Object.fromEntries(KEYS.map((k) => [k, d.state === 'full' && F.hit(k, d.n[k], goal(t, k))])); };
// averages over the full days, each target averaged over the same days
function averages(days) {
  const full = days.filter((d) => d.state === 'full'), avg = {}, target = {};
  for (const k of KEYS) { avg[k] = mean(full.map((d) => d.n[k])); target[k] = mean(full.map((d) => goal(d.t, k)).filter((x) => x > 0)); }
  return { full: full.length, avg, target };
}
// the week's fasts against their targets: { days: Map, known, met, avg, goal (averages) }, null when fasting is off
export function fasts(from, end, now = Date.now()) {
  if (!T.cfg().on) return null;
  const days = T.byDay(from, end, now), l = [...days.values()].filter((f) => !f.live);
  return { days, known: l.length, met: l.filter((f) => f.met).length, avg: mean(l.map((f) => f.fast)), goal: mean(l.map((f) => f.goal)) };
}
const back = (end, n) => Array.from({ length: n }, (_, i) => dayOf(C.addDays(end, i - n + 1)));
export function last7(end) {
  const days = back(end, 7), lifted = liftDays(days[0].date, end);
  return { end, from: days[0].date, days: days.map((d) => ({ ...d, lift: lifted.has(d.date), goal: Object.fromEntries(KEYS.map((k) => [k, goal(d.t, k)])), hit: hits(d) })), ...averages(days) };
}
// a calendar week for the weekly report: its full days so far, and the average weigh-in against the week before.
// null when there's neither food nor a weigh-in in it
export function calendarWeek(ws) {
  const we = C.addDays(ws, 6), max = endFor(iso()), end = we < max ? we : max, days = [];
  for (let d = ws; d <= end; d = C.addDays(d, 1)) days.push(dayOf(d));
  const kg = (a, b) => mean(S.data.records.filter((r) => r.measureId === 'bodyweight' && r.value > 0 && r.date >= a && r.date <= b).map((r) => r.value));
  const now = kg(ws, we), was = kg(C.addDays(ws, -7), C.addDays(ws, -1)), a = averages(days);
  return a.full || now ? { ...a, end, kg: now, change: now && was ? now - was : null } : null;
}
// the 7 days before `end`'s, and the rolling average on each of the last `n` days
export function rolling(end, n = 28) {
  const days = back(end, n + 6), before = averages(days.slice(-14, -7)), points = [], target = [];
  for (let i = 6; i < days.length; i++) {
    const a = averages(days.slice(i - 6, i + 1));
    if (a.full < MIN_DAYS) continue;
    points.push({ date: days[i].date, y: a.avg.kcal });
    if (a.target.kcal) target.push({ date: days[i].date, y: a.target.kcal });
  }
  return { before, points, target };
}
// how far an average is from its target: 0 when it's on it (F.hit). Protein and fiber can't be over.
export function off(k, v, t) {
  if (v == null || !t) return null;
  return F.hit(k, v, t) ? 0 : Math.round(v) - Math.round(t);
}

// ---- do lifting days need more food?
// Four weeks, because one has too few of each kind of day. More food is called for when weight is dropping faster than
// the plan. When it isn't but the lifts are slipping, moving food over from rest days is worth a try. Nothing changes here.
export const SPAN = 28;
// the middle change in estimated max, the last two weeks against the two before, over exercises done in both
export function liftTrend(end) {
  const mid = C.addDays(end, -14), from = C.addDays(end, -27), best = new Map();
  for (const s of S.data.sets) {
    if (s.date < from || s.date > end || !C.isWork(s) || s.skipped || !(s.kg > 0) || !(s.reps > 0) || s.reps > 12 || s.date < (S.get('exercises', s.exerciseId)?.logSince || '')) continue;
    const r = best.get(s.exerciseId) || [0, 0], i = s.date > mid ? 1 : 0;
    r[i] = Math.max(r[i], C.e1rmAt(s.kg, s.reps, s.rpe)); best.set(s.exerciseId, r);
  }
  const l = [...best.values()].filter(([a, b]) => a && b).map(([a, b]) => b / a - 1).sort((a, b) => a - b), m = l.length >> 1;
  return l.length < 4 ? null : { n: l.length, by: l.length % 2 ? l[m] : (l[m - 1] + l[m]) / 2 };
}
export function weightPace(end) {
  const p = N.active(), first = C.addDays(end, 1 - SPAN), inPlan = p && gap(p.start > first ? p.start : first, end) >= 10;
  const from = inPlan && p.start > first ? p.start : first;
  const weights = S.data.records.filter((r) => r.measureId === 'bodyweight' && r.value > 0 && r.date >= from && r.date <= end).map((r) => ({ date: r.date, kg: r.value }));
  const e = L.expenditureFrom([], weights, { days: 0, weighs: 5, span: 10 });
  if (!e.ready) return null;
  return { perWeek: e.perWeek, kg: mean(weights.map((w) => w.kg)), plan: inPlan ? ((N.plannedKg(p, end) - N.plannedKg(p, from)) / gap(from, end)) * 7 : null };
}
export function liftFood(end) {
  const from = C.addDays(end, 1 - SPAN), lifted = liftDays(from, end), days = back(end, SPAN);
  const side = (on) => averages(days.filter((d) => lifted.has(d.date) === on));
  const lift = side(true), rest = side(false), weight = weightPace(end), trend = liftTrend(end);
  const burns = [...lifted].map((d) => L.buffer(d)).filter(Boolean).map((b) => b.kcal + (b.less || 0));
  const out = { lift, rest, weight, trend, burn: burns.length >= 3 ? mean(burns) : null, more: 0 };
  if (lift.full < 4 || rest.full < 3) return { ...out, say: 'wait' };
  const slip = trend && trend.by < -0.025, short = lift.target.kcal ? lift.target.kcal - lift.avg.kcal : 0;
  const ahead = weight?.plan != null ? weight.perWeek - weight.plan : null, tol = weight ? weight.kg * 0.0025 : 0; // kg a week; inside a quarter percent of body weight is on plan
  if (ahead != null && ahead < -tol) {
    const more = Math.min(500, Math.max(50, Math.round((-ahead * L.KCAL_PER_KG) / (lifted.size / (SPAN / 7)) / 50) * 50));
    return { ...out, say: short > 0 && !F.hit('kcal', lift.avg.kcal, lift.target.kcal) ? 'reach' : 'more', short, more, week: Math.round((-ahead * L.KCAL_PER_KG) / 100) * 100 };
  }
  if (slip) return { ...out, say: 'shift' };
  if (ahead == null && !trend) return { ...out, say: 'unknown' };
  return { ...out, say: ahead > tol ? 'over' : 'no' };
}

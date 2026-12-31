// AFS Lift: nutrition programs. Like a training program, one runs for weeks: phases (lose, maintain, gain) with
// a length and a pace. Your food log and weigh-ins keep working out what you burn (TDEE), and once a week a
// check-in compares the week with the plan and proposes the next week's calories and macros. Nothing changes
// until you accept it.
// Collection `foodprogs`: { id, name, start, phases: [{ rate, weeks, cal }], burn (starting maintenance), how, act,
// per ('lean' or 'weight'), lean (g per lb of lean mass, or 'auto'), protein (g per kg of weight), fat (share of calories), shift (extra kcal on training days), days (training days a week),
// checkins: [{ week, date, burn, kg, change, plan, full, kcal, p, before, after, applied }], ended }
import * as S from './store.js';
import * as C from './calc.js';
import * as F from './food.js';
import * as L from './foodplan.js';
import * as P from './programs.js';
import * as B from './scans.js';

export const PACES = [[-0.75, 'Lose faster'], [-0.5, 'Lose'], [-0.25, 'Lose slowly'], [0, 'Maintain'], [0.2, 'Gain slowly']];
// recomposition phases go by calories: a share under or over what you burn
export const CALS = [[-0.2, '20% under TDEE'], [-0.15, '15% under TDEE'], [-0.1, '10% under TDEE'], [0.05, '5% over TDEE'], [0.1, '10% over TDEE'], [0.15, '15% over TDEE']];
// the weekly pace (% of body weight) a phase works out to
export const paced = (x, burn, kg) => (x.cal != null && burn > 0 && kg > 0 ? { ...x, rate: Math.round((((x.cal * burn * 7) / L.KCAL_PER_KG / kg) * 100) * 100) / 100 } : x);
export const paceName = (r) => PACES.find(([v]) => v === Number(r))?.[1] || (r < 0 ? 'Lose' : r > 0 ? 'Gain' : 'Maintain');
export const TEMPLATES = [
  ['cut', 'Cut', [{ rate: -0.5, weeks: 8 }]],
  ['breaks', 'Cut with breaks', [{ rate: -0.5, weeks: 6 }, { rate: 0, weeks: 2 }, { rate: -0.5, weeks: 6 }, { rate: 0, weeks: 2 }]],
  ['hold', 'Hold steady', [{ rate: 0, weeks: 8 }]],
  ['gain', 'Lean gain', [{ rate: 0.2, weeks: 12 }]],
];
// body recomposition, set from how much fat there is to lose; ends in time for the next scan
export function recompPhases(pct) {
  const r = B.recomp(pct, S.settings.sex);
  return [{ rate: Math.sign(r.cal) * 0.4, cal: r.cal, weeks: r.goal === 'lose' ? 8 : 12 }];
}
const iso = () => C.isoDate(new Date());
const gap = (a, b) => Math.round((C.parseIso(b) - C.parseIso(a)) / 864e5);
export const active = () => S.data.foodprogs.find((p) => !p.ended) || null;
export const weeksOf = (p) => p.phases.reduce((a, x) => a + x.weeks, 0);
// which phase week n (from 1) is in: { i, phase, week (within it) }; past the end it stays in the last one
export function phaseAt(p, wk) {
  let n = wk;
  for (let i = 0; i < p.phases.length; i++) { if (n <= p.phases[i].weeks) return { i, phase: p.phases[i], week: n }; n -= p.phases[i].weeks; }
  const i = p.phases.length - 1;
  return { i, phase: p.phases[i], week: p.phases[i].weeks };
}
export function status(p, date = iso()) {
  const d = gap(p.start, date), weeks = weeksOf(p), done = Math.max(0, Math.floor(d / 7));
  const last = Math.max(0, ...(p.checkins || []).map((c) => c.week));
  const due = done >= 1 && last < Math.min(done, weeks) ? Math.min(done, weeks) : 0;
  return { waiting: d < 0, week: Math.min(done + 1, weeks), weeks, over: done >= weeks, finished: done >= weeks && !due, due, next: C.addDays(p.start, 7 * (done + 1)), ...phaseAt(p, Math.min(done + 1, weeks)) };
}

// ---- what you burn: the starting number, handed over to your own logs as they build up. The logs count in full
// after three weeks with at least 8 weigh-ins; until then it's a mix, so one salty dinner can't swing it.
// The food has to cover the time the weight does: three days in four.
export function burnFrom(prior, days, weights) {
  const e = L.expenditureFrom(days, weights, { days: 5, weighs: 3, span: 6 });
  if (!e.ready) return { kcal: prior, share: 0, ...e, own: null };
  const share = Math.min(1, e.days / Math.max(21, e.span * 0.75)) * Math.min(1, e.weighs / 8) * Math.min(1, e.span / 20);
  return { ...e, own: e.kcal, share, kcal: Math.round((e.kcal * share + prior * (1 - share)) / 10) * 10 };
}
// a starting number worked out from lean mass keeps up with your weight and your scans until the logs take over
export function priorNow(p, date = iso()) {
  const me = p.how === 'guess' && p.act && B.at(L.weightNow(date)?.kg, B.base(date));
  return me ? Math.round((B.resting(me.lean) * p.act) / 10) * 10 : p.burn;
}
// Someone who weighs in once a week has four readings in four weeks, and one off day tilts those by hundreds of
// calories. So with fewer than 8 it looks back eight weeks, which is about as steady as daily ones over four.
export const LONG = 56, STEADY = 8;
export function burnNow(p, date = iso()) {
  let w = L.window(date);
  if (new Set(w.weights.map((x) => x.date)).size < STEADY) w = L.window(date, LONG);
  return { ...burnFrom(priorNow(p, date), w.days, w.weights), lastWeigh: w.weights.reduce((a, x) => (x.date > a ? x.date : a), '') };
}
// enough to judge a week by the trend when the week itself has under two weigh-ins: four over three weeks, the last one recent
export const trendOk = (b, end) => b.own != null && b.weighs >= 4 && b.span >= 20 && gap(b.lastWeigh, end) <= 10;
// grams of protein for each kg you weigh, once it's worked out from lean mass
export function proteinAt(p, kg, date = iso()) {
  const me = p.per === 'lean' && B.at(kg, B.base(date));
  return me ? ((p.lean === 'auto' ? B.proteinPerLb(me.pct, S.settings.sex) : Number(p.lean)) / B.LB) * (me.lean / kg) : p.protein;
}

// ---- a program's targets for the week starting `date`
export function targetFor(p, burn, kg, x, date = iso()) {
  const me = B.at(kg, B.base(date)); // never under what your lean mass burns at rest
  return L.generate({ burn, kg, rate: x.rate, cal: x.cal, protein: proteinAt(p, kg, date), fat: p.fat, sex: S.settings.sex, rest: me ? Math.ceil(B.resting(me.lean) / 10) * 10 : 0 });
}
export const asTarget = (p, t) => ({ kcal: t.kcal, p: t.p, c: t.c, f: t.f, prog: p.id, ...(p.shift > 0 ? { shift: p.shift, days: p.days } : {}) });
// weight and calories at the end of each phase if it goes to plan
export function outlook(p, kg) {
  let w = kg;
  return p.phases.map((x) => {
    const t = targetFor(p, p.burn, w, x), start = w;
    w += (((t.kcal - p.burn) * 7) / L.KCAL_PER_KG) * x.weeks;
    return { ...x, target: t, from: start, to: w };
  });
}
// the weight the plan expects on a date, from the weight it started at
export function plannedKg(p, date) {
  let w = p.kg, left = Math.max(0, gap(p.start, date));
  for (const x of p.phases) { const d = Math.min(left, x.weeks * 7); w += ((x.rate / 100) * p.kg * d) / 7; left -= d; }
  return w;
}

// ---- the weekly check-in
const mean = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);
// today isn't over until you say so, so it stays out of the week's averages
const open = (d) => d === iso() && F.logged(d) && !S.settings.foodDays?.[d];
export function weekOf(p, wk) {
  const from = C.addDays(p.start, 7 * (wk - 1)), dates = Array.from({ length: 7 }, (_, i) => C.addDays(from, i));
  const states = dates.map((date) => ({ date, state: open(date) ? 'now' : F.dayState(date), n: F.dayTotal(date), t: F.targetOn(date) }));
  const full = states.filter((x) => x.state === 'full');
  const kgs = (a, b) => S.data.records.filter((r) => r.measureId === 'bodyweight' && r.value > 0 && r.date >= a && r.date < b).map((r) => r.value);
  const now = kgs(from, C.addDays(from, 7)), was = kgs(C.addDays(from, -7), from);
  return {
    states, full: full.length, weighs: now.length, kg: mean(now), change: now.length && was.length ? mean(now) - mean(was) : null,
    kcal: mean(full.map((x) => x.n.kcal)), p: mean(full.map((x) => x.n.p)), target: mean(full.filter((x) => x.t?.kcal).map((x) => x.t.kcal)), pTarget: mean(full.filter((x) => x.t?.p).map((x) => x.t.p)),
    trained: new Set(S.data.sets.filter((s) => s.date >= from && s.date < C.addDays(from, 7) && C.isDone(s)).map((s) => s.date)).size,
  };
}
export const MAX_STEP = 200;
const offBy = (w) => {
  const d = w.target ? Math.round((w.kcal - w.target) / 10) * 10 : 0;
  return !d || F.hit('kcal', w.kcal, w.target) ? 'On plan. Nothing to change.' : `You averaged ${Math.abs(d)} kcal ${d > 0 ? 'over' : 'under'} the target. The target itself still fits what you burn, so it stays.`;
};
// what the check-in for the week just finished says, and the targets it proposes
export function checkin(p, wk) {
  const w = weekOf(p, wk), end = C.addDays(p.start, 7 * wk), last = wk >= weeksOf(p);
  const was = phaseAt(p, wk), next = last ? { i: was.i, phase: { rate: 0, weeks: 0 }, week: 1 } : phaseAt(p, wk + 1);
  const b = burnNow(p, end), kg = L.weightNow(C.addDays(end, -1))?.kg || p.kg;
  const before = F.baseTarget(C.addDays(end, -1)), turn = last || next.i !== was.i;
  const plan = (was.phase.rate / 100) * (w.kg || kg);
  const trend = w.weighs < 2 && trendOk(b, end);
  const out = { week: wk, date: end, w, trend, change: trend ? b.perWeek : w.change, burn: b, kg, plan, before, last, turn, next, why: '' };
  // same phase and too little to go on: leave it
  if (!turn && before && (w.full < 4 || (w.weighs < 2 && !trend))) return { ...out, after: before, hold: true, why: w.full < 4 ? `Only ${w.full} full day${w.full === 1 ? '' : 's'} of food this week, so your targets stay as they are.` : 'Not enough weigh-ins to judge it, so your targets stay as they are. It takes two in the week, or one a week for about four weeks.' };
  let t = targetFor(p, b.kcal, kg, next.phase, end);
  // within a phase, move in steps you can live with
  if (!turn && before && Math.abs(t.kcal - before.kcal) > MAX_STEP) { t = { ...t, ...L.macros(before.kcal + Math.sign(t.kcal - before.kcal) * MAX_STEP, kg, proteinAt(p, kg, end), p.fat) }; out.why = `A bigger change is due. This takes ${MAX_STEP} kcal of it now and looks again next week.`; }
  if (!turn && before && Math.abs(t.kcal - before.kcal) < 30 && Math.abs(t.p - (before.p || 0)) < 10) return { ...out, after: before, hold: true, why: offBy(w) };
  return { ...out, after: asTarget(p, t), notes: t.notes };
}
export async function applyCheckin(p, c, accept, today = iso()) {
  const rec = { week: c.week, date: today, burn: c.burn.kcal, share: c.burn.share, kg: c.kg, change: c.change, ...(c.trend ? { trend: true } : {}), plan: c.plan, full: c.w.full, kcal: c.w.kcal, p: c.w.p, before: c.before?.kcal || 0, after: accept ? c.after.kcal : c.before?.kcal || 0, applied: !!accept && !c.hold };
  if (accept && !c.hold) await F.setTarget(c.after, today);
  await S.put('foodprogs', { ...p, checkins: [...(p.checkins || []).filter((x) => x.week !== c.week), rec] });
}
export async function start(p) {
  for (const o of S.data.foodprogs.filter((x) => !x.ended && x.id !== p.id)) await S.put('foodprogs', { ...o, ended: iso() });
  await S.put('foodprogs', p);
  const wk = status(p), b = p.checkins?.length ? burnNow(p).kcal : p.burn;
  const from = p.start > iso() ? p.start : iso();
  await F.setTarget(asTarget(p, targetFor(p, b, L.weightNow()?.kg || p.kg, wk.phase)), from);
}
export const end = (p) => S.put('foodprogs', { ...p, ended: iso() });
// the training program it can run alongside: days a week, and weeks left
export function training() {
  const t = P.active();
  if (!t) return null;
  const s = P.status(t);
  return { name: t.name, days: t.days.length, left: t.weeks ? Math.max(1, t.weeks - s.week + 1) : 0 };
}

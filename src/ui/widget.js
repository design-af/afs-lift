// AFS Lift UI: the two Home Screen widgets (native: LiftBarWidget.kt and MacroWidget.kt), and the app's start page.
// The app works out what they show and hands it over as JSON; they hand back button taps.
import { registerPlugin } from '@capacitor/core';
import * as S from '../store.js';
import * as C from '../calc.js';
import * as P from '../programs.js';
import { isNative, onRestOverTap } from '../native.js';
import * as F from '../food.js';
import * as L from '../foodplan.js';
import * as X from '../supps.js';
import { accentHex, onAccent } from './theme.js';
import { A, ui } from './state.js';
import { modal, render, renderLayer, today, unit } from './core.js';
import { clubData, bodyweightKg } from './sheets-insights.js';
import { recoveryData } from './sore.js';
import * as K from '../calories.js';
import * as T from '../fasting.js';
import { askFast, mayLog, syncFastAlerts } from './fasting.js';
import { openSets } from './actions-workout.js';
import { isRunning, workoutRec } from './sheets-workout.js';

const WidgetData = registerPlugin('WidgetData');

// Each insight: [key, label shown in Settings, (ctx) => {label, value} | null]
const Wr = (kg) => C.num(C.toUnit(kg, unit()), unit() === 'lb' ? 0 : 1);
export const INSIGHTS = [
  ['streak', 'Week streak', () => {
    const dates = [...new Set(S.data.sets.filter(C.isDone).map((s) => s.date))];
    const n = C.weekStreak(dates, today(), S.settings.weekStart);
    return { label: 'Streak', value: `${n} wk` };
  }],
  ['week', 'This week', () => {
    const ws = C.weekStartOf(today(), S.settings.weekStart);
    const sets = S.data.sets.filter((s) => s.date >= ws && C.isDone(s) && C.isWork(s));
    const days = new Set(sets.map((s) => s.date)).size;
    return { label: 'This week', value: `${days} workout${days === 1 ? '' : 's'} · ${sets.length} sets` };
  }],
  ['club', 'Lifting club', () => {
    const d = clubData();
    const total = C.CLUB_LIFTS.reduce((a, k) => a + (d[k].cur || 0), 0);
    if (!total) return null;
    const goal = C.CLUBS_LB.find((lb) => total < lb * C.KG_PER_LB) || C.CLUBS_LB[C.CLUBS_LB.length - 1];
    return { label: `${goal} lb club`, value: `${Wr(total)} / ${goal}` };
  }],
  ['maxes', 'Squat / bench / deadlift maxes', () => {
    const d = clubData();
    if (!C.CLUB_LIFTS.some((k) => d[k].cur)) return null;
    return { label: 'S / B / D', value: C.CLUB_LIFTS.map((k) => (d[k].cur ? Wr(d[k].cur) : '—')).join(' / ') };
  }],
  ['body', 'Body weight', () => {
    const bw = bodyweightKg();
    return bw ? { label: 'Body weight', value: `${C.num(C.toUnit(bw, unit()), 1)} ${unit()}` } : null;
  }],
  ['ready', 'Muscles ready to train', () => {
    const r = recoveryData().filter((x) => x.hours < C.NOT_TRAINED_H);
    if (!r.length) return null;
    const ok = r.filter((x) => x.state !== 'recovering').map((x) => x.c.name);
    return { label: 'Rested', value: ok.length ? ok.slice(0, 3).join(', ') + (ok.length > 3 ? ` +${ok.length - 3}` : '') : 'Nothing yet' };
  }],
  ['recovering', 'Muscles still recovering', () => {
    const r = recoveryData().filter((x) => x.state === 'recovering').sort((a, b) => (b.restedH - b.effHours) - (a.restedH - a.effHours));
    if (!r.length) return { label: 'Recovering', value: 'All rested' };
    return { label: 'Recovering', value: r.slice(0, 2).map((x) => `${x.c.name} ${Math.ceil(x.restedH - x.effHours)}h left`).join(', ') + (r.length > 2 ? ` +${r.length - 2}` : '') };
  }],
  ['last', 'Last workout', () => {
    const last = S.data.sets.filter(C.isDone).reduce((a, s) => (s.date > a ? s.date : a), '');
    if (!last) return null;
    const days = Math.round((C.parseIso(today()) - C.parseIso(last)) / 864e5);
    return { label: 'Last workout', value: days === 0 ? 'Today' : days === 1 ? 'Yesterday' : `${days} days ago` };
  }],
];
export const DEFAULT_WIDGET = ['streak', 'week'];
// up to two; anything picked for the widget that used to show four rows is cut to that
export const widgetPick = () => { const l = (S.settings.widgetItems || []).filter((k) => INSIGHTS.some((x) => x[0] === k)); return (l.length ? l : DEFAULT_WIDGET).slice(0, 2); };

// ---- the one-row bar widget (LiftBarWidget.kt): an entry per day for the next week, keyed by date, as it
// should read on that day, plus this week's and next week's dots.
const short = (k) => {
  const f = INSIGHTS.find((x) => x[0] === k);
  const r = f && (() => { try { return f[2](); } catch { return null; } })();
  if (!r) return '';
  if (k === 'streak') return `${r.value.replace(' wk', '')}-wk streak`;
  if (k === 'week') return `${parseInt(r.value, 10)} this week`;
  if (k === 'club') return `${r.value} lb`;
  return r.value;
};
export function barData() {
  const t = today();
  const p = P.active();
  const fc = P.forecast(C.addDays(t, 14));
  // a day with nothing planned isn't a rest day: it shows the program day that's up next
  const loose = P.nextUnplanned();
  const stats = widgetPick().map(short).filter(Boolean).join(' · ');
  const dayName = (f) => (p && p.days[f.dy]?.name) || 'Workout';
  const whenOf = (d, from) => (d === from ? 'today' : d === C.addDays(from, 1) ? 'tomorrow' : C.parseIso(d).toLocaleDateString(undefined, { weekday: 'long' }));
  const days = {};
  for (let i = 0; i < 7; i++) {
    const d = C.addDays(t, i);
    const sets = S.data.sets.filter((x) => x.date === d);
    const done = sets.filter(C.isDone);
    if (i === 0 && done.length) {
      const w = S.get('notes', 'w|' + d);
      const tag = P.dayTag(sets);
      const prog = tag && S.get('programs', tag.prog);
      const name = prog ? prog.days[tag.dy]?.name || 'Workout' : 'Workout';
      if (w?.end) {
        const mins = Math.round((w.end - w.start - (w.pausedMs || 0)) / 60000);
        const k = K.estimate(d);
        days[d] = { k: 'DONE TODAY', t: name, s: [`${done.filter(C.isWork).length} sets`, mins > 0 ? `${mins} min` : '', k?.kcal ? `≈${k.kcal} kcal` : ''].filter(Boolean).join(' · ') };
      } else days[d] = { k: 'IN PROGRESS', t: `${done.length} of ${sets.length} sets`, s: name };
      continue;
    }
    const f = fc.get(d);
    if (f) { days[d] = { k: 'TODAY', t: `${dayName(f)} · Week ${f.wk}`, s: stats }; continue; }
    if (!p) { days[d] = { k: 'AFS LIFT', t: 'Free training', s: stats }; continue; }
    const nx = [...fc].find(([dd]) => dd > d);
    const up = nx ? nx[1] : loose;
    if (up && !P.isRestDay(d)) { days[d] = { k: 'UP NEXT', t: `${dayName(up)} · Week ${up.wk}`, s: stats }; continue; }
    days[d] = { k: 'REST DAY', t: nx ? `Next: ${dayName(nx[1])}, ${whenOf(nx[0], d)}` : loose ? `Next: ${dayName(loose)}` : 'Rest', s: stats };
  }
  const ws = C.weekStartOf(t, S.settings.weekStart);
  const dots = {};
  for (let i = 0; i < 14; i++) {
    const d = C.addDays(ws, i);
    dots[d] = S.data.sets.some((x) => x.date === d && C.isDone(x)) ? 'done' : fc.has(d) ? 'plan' : P.isRestDay(d) ? 'rest' : '';
  }
  return { days, dots, weekStart: S.settings.weekStart || 0 };
}

// ---- the calories and macros widget (MacroWidget.kt): a week of days keyed by date. Each has the targets (t), how
// many supplements are due (s, with ask when they'd start a fast over), what's planned and not eaten yet (plan), and what's eaten (n) and ticked (k) now, and with every supplement ticked (on), so
// its supplement button can move the numbers without the app.
const KEYS = ['kcal', 'p', 'c', 'f', 'fi'];
const slim = (n) => Object.fromEntries(KEYS.map((k) => [k, Math.round(n[k] || 0)]));
export function macroDay(date) {
  const n = F.dayTotal(date), set = F.targetOn(date), t = F.moved(set, n), due = X.dailiesOn(date), k = due.filter((s) => X.taken(date, s.id)).length, pl = F.planOn(date), c = T.cfg(), todo = due.filter((s) => !X.taken(date, s.id));
  const plus = (list) => { const o = { ...n }; for (const x of list) for (const key of KEYS) o[key] += x.n?.[key] || 0; const m = F.moved(set, o); return { n: slim(o), ...(m && m !== set ? { t: { c: m.c, f: m.f } } : {}) }; }; // carbs and fat move with the supplements too
  return {
    t: { ...(t ? { kcal: t.kcal || 0, p: t.p || 0, c: t.c || 0, f: t.f || 0 } : {}), fi: t ? F.fiberGoal(t.kcal) : 0, spare: L.buffer(date)?.kcal || 0 },
    s: { due: due.length, ...(c.on && c.ask && todo.reduce((k, s) => k + (s.n?.kcal || 0), 0) >= c.min ? { ask: true } : {}) }, ...(pl.length ? { plan: slim(F.sum(pl)) } : {}),
    now: { n: slim(n), k }, on: { ...plus(todo), k: due.length },
  };
}
const macroData = () => Object.fromEntries(Array.from({ length: 7 }, (_, i) => C.addDays(today(), i)).map((d) => { F.ensurePlan(d); return [d, macroDay(d)]; })); // repeating plans too, for a day the app isn't opened
// the eating window and the fast, now and next; null when fasting is off and fiber is there instead
export const fastSpans = () => (T.cfg().on ? T.spans() : null);
// The day was closed as complete: { from, to, day } with day how it went ({ date, n: eaten, t: targets }), and the fast it started, which the widget times until the eating
// window opens again. With no fast to time it's whole until midnight. Missed some isn't complete.
const went = (date) => { const d = macroDay(date), t = { ...d.t, ...d.now.t }; return { date, n: d.now.n, t: Object.fromEntries(KEYS.map((k) => [k, Math.round(t[k] || 0)])) }; };
export function closedNow(now = Date.now()) {
  const full = (d) => S.settings.foodDays?.[d] === 'full', st = T.cfg().on ? T.status(now) : { state: 'none' };
  if (st.state === 'fast') return full(st.day) ? { from: st.start, to: st.goal, day: went(st.day) } : null;
  return st.state !== 'ready' && full(today()) ? { from: 0, to: T.stamp(C.addDays(today(), 1), 0), day: went(today()) } : null;
}
let last = '';
let timer = null;
const attempt = (fn) => { try { return fn(); } catch { return null; } };
export const widgetData = () => ({ accent: accentHex(), accentFg: onAccent(accentHex()), iconSide: S.settings.widgetIcon || 'left', bar: attempt(barData), food: attempt(macroData), fast: attempt(fastSpans), closed: attempt(closedNow) });
async function send() {
  clearTimeout(timer);
  const json = JSON.stringify(widgetData());
  if (json === last) return;
  last = json;
  await WidgetData.update({ json }).catch(() => { last = ''; });
}
// Called after every render; sends new content at most every 2 s, and only when it changed.
export function scheduleWidgetUpdate() {
  if (!isNative) return;
  clearTimeout(timer);
  timer = setTimeout(() => { send(); syncFastAlerts(); }, 2000); // both follow whatever just changed
}

// ---- what comes back from them
// Supplement ticks made on the Home Screen: { date: { on, min } }. The widget keeps them until they're logged here.
export async function applyTaps(taps) {
  const days = Object.entries(taps || {});
  for (const [date, t] of days) if (t.on) await X.takeAll(date, t.min);
  return days.length;
}
export async function drainTaps() {
  if (!isNative) return;
  try {
    const { taps } = await WidgetData.taps();
    if (!(await applyTaps(JSON.parse(taps || '{}')))) return;
    await send();
    await WidgetData.clearTaps({ taps });
    scheduleWidgetUpdate(); // a shake can end a fast: its reminders follow, whatever page is open
    if (ui.stack.length) { if (['supps', 'caffeine', 'nutrients', 'fasting', 'settings'].includes(ui.stack.at(-1).type)) renderLayer(); } else render();
  } catch (e) { console.warn('widget taps', e); }
}
// The page a widget button or the workout notification asks for.
export function openFromWidget(go) {
  if (document.querySelector('.modal')) modal.close?.();
  if (go === 'sets') return openSets();
  ui.stack = [];
  if (go === 'workout') { ui.tab = 'log'; ui.date = today(); return render(); }
  ui.tab = 'food'; ui.food.date = today(); ui.food.sel.clear();
  render();
  if (go === 'log') A.foodadd({});
  if (go === 'camera') A.foodadd({ tab: 'scan', pick: 1 });
  if (go === 'supps') A.supps();
  if (go === 'daily') (mayLog() ? Promise.resolve(true) : askFast('Log supplements', 'Taking these now')).then((yes) => { if (yes) A.suppsall({ date: today() }); });
}
async function takeGo() { try { const { go } = await WidgetData.takeGo(); if (go) openFromWidget(go); } catch (e) { console.warn('widget page', e); } }
// call once the first screen is up
export function listenToWidgets() {
  if (!isNative) return;
  WidgetData.addListener('go', takeGo).catch?.(() => {});
  WidgetData.addListener('supps', drainTaps).catch?.(() => {});
  // "Rest is over" comes from another plugin, which can repeat an old tap when Android restarts the app
  onRestOverTap(() => { if ([today(), C.addDays(today(), -1)].some((d) => isRunning(workoutRec(d)))) openFromWidget('sets'); });
  takeGo(); drainTaps();
}

// ---- start page
export const START_PAGES = [
  ['home', 'Home'], ['log', 'Workout (today)'], ['cal', 'Calendar'], ['programs', 'Programs'], ['food', 'Macros'], ['prog', 'Progress'],
  ['club', 'Lifting clubs'], ['maxes', 'My maxes'], ['report', 'Weekly report'], ['strength', 'Strength score'],
];
const TABS = new Set(['home', 'log', 'cal', 'programs', 'food', 'more']);
export function applyStartPage() {
  const p = S.settings.startPage || 'home';
  if (TABS.has(p)) { ui.tab = p; ui.stack = []; return; }
  ui.tab = 'more';
  ui.stack = [{ type: p }];
}

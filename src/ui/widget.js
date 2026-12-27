// AFS Lift UI: what the Home Screen widget shows, and the app's start page.
// The widget is native (InsightsWidget.kt); the app works out the rows and hands them over as JSON.
import { registerPlugin } from '@capacitor/core';
import * as S from '../store.js';
import * as C from '../calc.js';
import * as P from '../programs.js';
import { isNative } from '../native.js';
import { accentHex } from './theme.js';
import { ui } from './state.js';
import { today, unit } from './core.js';
import { clubData, bodyweightKg } from './sheets-insights.js';
import { recoveryData } from './sore.js';
import * as K from '../calories.js';

const WidgetData = registerPlugin('WidgetData');

// Each insight: [key, label shown in Settings, (ctx) => {label, value} | null]
const Wr = (kg) => C.num(C.toUnit(kg, unit()), unit() === 'lb' ? 0 : 1);
export const INSIGHTS = [
  ['next', 'Next workout', () => {
    const p = P.active();
    if (!p) return { label: 'Next workout', value: 'No program running' };
    const st = P.status(p);
    if (!st.next) return { label: p.name, value: 'Program complete' };
    return { label: `Next · week ${st.next.wk}`, value: p.days[st.next.dy]?.name || `Day ${st.next.dy + 1}` };
  }],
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
export const DEFAULT_WIDGET = ['next', 'streak', 'week', 'club'];

export const widgetBar = () => barData();
export function widgetRows() {
  const pick = (S.settings.widgetItems?.length ? S.settings.widgetItems : DEFAULT_WIDGET).slice(0, 4);
  return pick.map((k) => INSIGHTS.find((x) => x[0] === k)).filter(Boolean).map(([, , fn]) => { try { return fn(); } catch { return null; } }).filter(Boolean);
}

// ---- the one-row bar widget (LiftBarWidget.kt): an entry per day for the next week, keyed by date, as it
// should read on that day, plus this week's and next week's dots.
const short = (k) => {
  const f = INSIGHTS.find((x) => x[0] === k);
  const r = f && (() => { try { return f[2](); } catch { return null; } })();
  if (!r) return '';
  if (k === 'streak') return `${r.value.replace(' wk', '')}-wk streak`;
  if (k === 'week') return `${r.value.split(' · ')[0]} this week`;
  if (k === 'club') return `${r.value} lb`;
  return r.value;
};
function barData() {
  const t = today();
  const p = P.active();
  const fc = P.forecast(C.addDays(t, 14));
  // past where the plan is built out, a day isn't a rest day: it shows the program day that's up next
  const until = P.builtUntil();
  const loose = [...P.forecast(C.addDays(t, 14), { all: true })].find(([d]) => d > until && !fc.has(d))?.[1];
  const pick = (S.settings.widgetItems?.length ? S.settings.widgetItems : DEFAULT_WIDGET).filter((k) => k !== 'next');
  const stats = pick.map(short).filter(Boolean).slice(0, 2).join(' · ');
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
    if (loose && d > until && S.settings.restDays?.[d] !== 1) { days[d] = { k: 'UP NEXT', t: `${dayName(loose)} · Week ${loose.wk}`, s: stats }; continue; }
    const nx = [...fc].find(([dd]) => dd > d);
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

let last = '';
let timer = null;
// Called after every render; sends new content at most every 2 s, and only when it changed.
export function scheduleWidgetUpdate() {
  if (!isNative) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    const rows = widgetRows();
    let bar = null;
    try { bar = barData(); } catch { bar = null; }
    const body = JSON.stringify({ title: 'AFS Lift', rows, accent: accentHex(), bar });
    if (body === last) return;
    last = body;
    const updated = new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    WidgetData.update({ json: JSON.stringify({ title: 'AFS Lift', rows, updated, accent: accentHex(), bar }) }).catch(() => { last = ''; });
  }, 2000);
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

// AFS Lift UI: views. Split from main.js; see src/main.js for boot.
import * as F from '../feedback.js';
import { weeklyCard } from './weekly.js';
import * as S from '../store.js';
import * as C from '../calc.js';
import { bodyMapBlock } from './bodymap.js';
import * as P from '../programs.js';
import { lineChart } from '../chart.js';
import { ui } from './state.js';
import { cat, dUnit, esc, ex, fmtSet, icon, prsFor, setsFor, shortDate, today, unit, uOf } from './core.js';
import { weekSummary } from './sheets-insights.js';

// ---------------------------------------------------------------- Calendar
export function viewCalendar() {
  const [y, m] = ui.month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const days = new Date(y, m, 0).getDate();
  const lead = (first.getDay() - S.settings.weekStart + 7) % 7;
  const byDate = new Map();
  for (const s of S.data.sets) {
    if (!s.date.startsWith(ui.month) || !C.isDone(s)) continue;
    if (!byDate.has(s.date)) byDate.set(s.date, new Set());
    byDate.get(s.date).add(cat(ex(s.exerciseId)).color);
  }
  const names = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const head = Array.from({ length: 7 }, (_, i) => `<div class="dow">${names[(i + S.settings.weekStart) % 7]}</div>`).join('');
  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<div></div>';
  for (let d = 1; d <= days; d++) {
    const iso = `${ui.month}-${String(d).padStart(2, '0')}`;
    const cols = [...(byDate.get(iso) || [])].slice(0, 4);
    cells += `<button class="day ${iso === today() ? 'today' : ''} ${iso === ui.date ? 'sel' : ''} ${cols.length ? 'has' : ''}" data-act="calday" data-date="${iso}">
      <span>${d}</span><i>${cols.map((c) => `<b style="background:${c}"></b>`).join('')}</i></button>`;
  }
  const monthLabel = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const usedCats = new Map();
  for (const s of S.data.sets) if (s.date.startsWith(ui.month) && C.isDone(s)) { const c = cat(ex(s.exerciseId)); usedCats.set(c.name, c.color); }
  return `<header class="top daybar">
      <button class="icon" data-act="month" data-d="-1">${icon('back')}</button>
      <div class="title"><span>${monthLabel}</span></div>
      <button class="icon flip" data-act="month" data-d="1">${icon('back')}</button>
    </header>
    <div class="scroll">
      <div class="calgrid">${head}${cells}</div>
      <p class="muted center">${byDate.size} workout${byDate.size === 1 ? '' : 's'} this month</p>
      <div class="legend">${[...usedCats].map(([n, c]) => `<span><b style="background:${c}"></b>${esc(n)}</span>`).join('')}</div>
    </div>`;
}

// ---------------------------------------------------------------- Programs
export function progBar(st) {
  if (!st || !st.total) return '';
  return `<div class="pbar"><i style="width:${Math.round((100 * (st.done + st.skipped)) / st.total)}%"></i></div>`;
}
export function viewPrograms() {
  const act = P.active();
  const list = [...S.data.programs].filter((p) => p !== act).sort((a, b) => a.name.localeCompare(b.name));
  const card = (p) => {
    const nEx = p.days.reduce((a, d) => a + d.items.length, 0);
    return `<section class="card progcard" data-act="openprog" data-id="${p.id}">
      <h3>${esc(p.name)}</h3>
      <span class="muted small">${p.weeks ? `${p.weeks} weeks` : 'Repeating'} · ${p.days.length} day${p.days.length === 1 ? '' : 's'} a week · ${nEx} exercises${p.history?.length ? ` · run ${p.history.length}×` : ''}</span>
      ${p.notes ? `<p class="muted small clamp">${esc(p.notes)}</p>` : ''}</section>`;
  };
  let activeHtml = '';
  if (act) {
    const st = P.status(act);
    activeHtml = `<h2>Running</h2><section class="card progcard active" data-act="openprog" data-id="${act.id}">
      <h3>${esc(act.name)}</h3>
      <span class="muted small">${st.finished ? 'Complete' : `Week ${st.week}${act.weeks ? ` of ${act.weeks}` : ''} · next: ${esc(act.days[st.next.dy].name)}`} · ${st.done} workouts done</span>
      ${progBar(st)}</section>`;
  }
  return `<header class="top"><h1>Programs</h1><button class="chip ghost" data-act="open" data-sheet="progimport">Import</button><button class="chip ghost" data-act="open" data-sheet="generate">Generate</button><button class="chip" data-act="newprog">+ New</button></header>
    <div class="scroll">
      ${activeHtml}
      ${list.length ? `<h2>${act ? 'Other programs' : 'Your programs'}</h2>` : ''}
      ${list.map(card).join('')}
      ${!S.data.programs.length ? `<div class="empty"><p class="big">No programs yet.</p>
        <p class="muted">A program is a plan you follow for weeks: training days, sets and reps, and a progression rule for each lift. AFS Lift works out your weights each session and moves you through it.</p>
        <button class="primary wide" data-act="newprog">Build a program</button><button class="wide" data-act="open" data-sheet="generate">Have Claude draft one</button></div>` : ''}
    </div>`;
}

// ---------------------------------------------------------------- Progress
export function defaultProgressExercise() {
  const counts = new Map();
  for (const s of S.data.sets) if (C.isDone(s)) counts.set(s.exerciseId, (counts.get(s.exerciseId) || 0) + 1);
  let best = null;
  for (const [id, n] of counts) if (ex(id) && (!best || n > best[1])) best = [id, n];
  return best?.[0] || null;
}

export function graphBlock(e, st) {
  const unit = () => uOf(e);
  const metrics = C.METRICS_BY_TYPE[e.type] || C.METRICS_BY_TYPE.weight_reps;
  if (!metrics.includes(st.metric)) st.metric = metrics[0];
  const ranges = { '1m': 30, '3m': 91, '6m': 182, '1y': 365, all: 0 };
  const since = ranges[st.range] ? C.addDays(today(), -ranges[st.range]) : null;
  const m = C.METRICS[st.metric];
  let pts = C.series(setsFor(e.id), st.metric, since);
  let fmt = (v) => C.num(v, 0);
  if (m.weight) { pts = pts.map((p) => ({ ...p, y: C.toUnit(p.y, unit()) })); fmt = (v) => C.num(v, v < 100 ? 1 : 0); }
  if (m.dist) { pts = pts.map((p) => ({ ...p, y: C.fromMetres(p.y, dUnit()) })); fmt = (v) => C.num(v, 1); }
  if (m.time) fmt = (v) => C.fmtDuration(v);
  if (st.metric === 'pace') fmt = (v) => C.fmtDuration(v * 60);
  const suffix = m.weight ? ' ' + unit() : m.dist ? ' ' + dUnit() : '';
  const best = pts.length ? pts.reduce((a, p) => ((st.metric === 'pace' ? p.y < a.y : p.y > a.y) ? p : a)) : null;
  const last = pts[pts.length - 1];
  return `<div class="chips">${metrics.map((k) => `<button class="chip ${st.metric === k ? 'on' : ''}" data-act="metric" data-m="${k}">${C.METRICS[k].label}</button>`).join('')}</div>
    <div class="chips">${Object.keys(ranges).map((k) => `<button class="chip sm ${st.range === k ? 'on' : ''}" data-act="range" data-r="${k}">${k === 'all' ? 'All' : k.toUpperCase()}</button>`).join('')}</div>
    <div class="card chartcard">${lineChart(pts, { fmt, color: cat(e).color })}<div class="readout" id="readout">Tap a point for its value</div></div>
    ${pts.length ? `<div class="daystats"><div><b>${fmt(best.y)}${suffix}</b><span>best · ${shortDate(best.date)}</span></div><div><b>${fmt(last.y)}${suffix}</b><span>latest · ${shortDate(last.date)}</span></div><div><b>${pts.length}</b><span>sessions</span></div></div>` : ''}`;
}

// Working sets per muscle group (category): this week vs last week, with a 4-week average tick.
export function muscleBlock() {
  ui.mv ||= 'this';
  const ws = C.weekStartOf(today(), S.settings.weekStart);
  const from = ui.mv === 'this' ? ws : C.addDays(ws, -7);
  const to = C.addDays(from, 7);
  const cur = C.setsByCategory(S.data.sets, ex, from, to);
  const prev = C.setsByCategory(S.data.sets, ex, C.addDays(from, -7), from);
  const four = C.setsByCategory(S.data.sets, ex, C.addDays(from, -28), from);
  const cats = S.data.categories.filter((c) => (cur.get(c.id) || prev.get(c.id) || four.get(c.id)) && S.data.exercises.some((e) => e.categoryId === c.id && e.type !== 'distance_time' && e.type !== 'time'));
  if (!cats.length) return '';
  const max = Math.max(...cats.map((c) => Math.max(cur.get(c.id) || 0, (four.get(c.id) || 0) / 4, prev.get(c.id) || 0)), 1);
  cats.sort((a, b) => (cur.get(b.id) || 0) - (cur.get(a.id) || 0));
  const rows = cats.map((c) => {
    const n = cur.get(c.id) || 0, p = prev.get(c.id) || 0, avg = (four.get(c.id) || 0) / 4;
    const diff = n - p;
    return `<div class="mrow"><span class="mname">${esc(c.name)}</span>
      <div class="mbar"><i style="width:${(n / max) * 100}%;background:${c.color}"></i>${avg ? `<em style="left:${(avg / max) * 100}%"></em>` : ''}</div>
      <b>${n}</b><span class="mdiff ${diff > 0 ? 'up' : diff < 0 ? 'down' : 'muted'}">${diff > 0 ? '+' : ''}${diff || '='}</span></div>`;
  }).join('');
  return `<h2>Sets per muscle group</h2>
    <div class="chips"><button class="chip sm ${ui.mv === 'this' ? 'on' : ''}" data-act="mv" data-v="this">This week</button><button class="chip sm ${ui.mv === 'last' ? 'on' : ''}" data-act="mv" data-v="last">Last week</button></div>
    <div class="card mcard">${rows}<p class="muted small">Working sets by category. ± is against the week before; the tick is your 4-week average.</p></div>`;
}

export function viewProgress() {
  if (!ui.prog.exId || !ex(ui.prog.exId)) ui.prog.exId = defaultProgressExercise();
  const e = ex(ui.prog.exId);
  const since = C.addDays(today(), -30);
  const recent = [];
  const exIds = new Set(S.data.sets.filter((s) => s.date >= since).map((s) => s.exerciseId));
  for (const id of exIds) {
    const prs = prsFor(id);
    for (const s of setsFor(id)) if (s.date >= since && prs.has(s.id)) recent.push(s);
  }
  recent.sort((a, b) => C.setOrder(b, a));
  const weekStart = C.weekStartOf(today(), S.settings.weekStart);
  const weekSets = S.data.sets.filter((s) => s.date >= weekStart && C.isDone(s));
  const weekDays = new Set(weekSets.map((s) => s.date)).size;
  const doneDates = [...new Set(S.data.sets.filter(C.isDone).map((s) => s.date))];
  const streak = C.weekStreak(doneDates, today(), S.settings.weekStart);
  const yearDays = doneDates.filter((d) => d.startsWith(today().slice(0, 4))).length;
  return `<header class="top"><h1>Progress</h1></header>
    <div class="scroll">
      <div class="daystats"><div><b>${weekDays}</b><span>workouts this week</span></div><div><b>${streak}</b><span>week streak${streak >= 4 ? ' 🔥' : ''}</span></div><div><b>${yearDays}</b><span>workouts in ${today().slice(0, 4)}</span></div></div>
      ${(() => { const w = weekSummary(C.addDays(weekStart, -7)); return w.dates.length ? `<button class="card listbtn reportcard" data-act="open" data-sheet="report"><span class="muted small">LAST WEEK</span><b>${w.dates.length} workouts · ${C.num(C.toUnit(w.vol, unit()) / 1000, 1)}k ${unit()} · ${w.prs.length} PR${w.prs.length === 1 ? '' : 's'}</b><span class="muted small">See the weekly report</span></button>` : ''; })()}
      ${weeklyCard()}
      ${(() => { const fb = F.allFeedback(); return fb.length ? `<button class="card listbtn reportcard" data-act="open" data-sheet="fbreport"><span class="muted small">WORKOUT FEEDBACK</span><b>${fb.length} workout${fb.length === 1 ? '' : 's'} answered · last ${shortDate(fb[fb.length - 1].date)}</b><span class="muted small">Recovery, pump, workload and joint pain over time</span></button>` : ''; })()}
      ${bodyMapBlock()}
      ${e ? `<button class="exselect" data-act="progpick" style="--cat:${cat(e).color}"><span class="muted small">${esc(cat(e).name)}</span><b>${esc(e.name)}</b>${icon('down')}</button>
        ${graphBlock(e, ui.prog)}` : `<div class="empty"><p class="muted">Log some sets and your graphs show up here.</p></div>`}
      <h2>PRs in the last 30 days</h2>
      ${recent.length ? recent.slice(0, 25).map((s) => `<div class="card prrow" data-act="openex" data-id="${s.exerciseId}" data-date="${s.date}" style="--cat:${cat(ex(s.exerciseId)).color}">
        <span class="pr">${icon('trophy')}</span><div><b>${esc(ex(s.exerciseId)?.name)}</b><span class="muted small">${shortDate(s.date)}</span></div><span>${fmtSet(s, ex(s.exerciseId))}</span></div>`).join('') : '<p class="muted">None yet. Keep pushing.</p>'}
    </div>`;
}

// ---------------------------------------------------------------- More
export function viewMore() {
  const items = [
    ['report', 'Weekly report', 'Workouts, time, volume, PRs and muscles for any week'],
    ['weekly', 'Sets this week', 'Working sets per muscle against a target range, live as you log'],
    ['fbreport', 'Workout feedback', 'Recovery, pump, workload and joint pain from your post-workout answers'],
    ['maxes', 'My maxes', 'The 1RMs your programs plan from, updated as you log'],
    ['club', 'Lifting clubs', '1000 / 1250 / 1500 lb: your squat + bench + deadlift total, when you\'ll get there, what\'s holding it back'],
    ['strength', 'Strength score', 'Your main lifts against your body weight: level, maxes, balance'],
    ['body', 'Body tracker', 'Body weight, measurements and progress photos'],
    ['plates', 'Plate calculator', 'What to load on each side of the bar'],
    ['onerm', '1RM calculator', 'Estimated max and a percentage table'],
    ['library', 'Exercises', 'Edit, add or remove exercises and categories'],
    ['exnames', 'Exercise names', 'Merge duplicates (same lift, different names) and edit every pairing'],
    ['progimport', 'Import a program', 'An AFS Lift program file (.json), e.g. converted from a PDF'],
    ['import', 'Import from FitNotes', 'Bring in your CSV export or backup file'],
    ['export', 'Export & backup', 'CSV for spreadsheets, full backup to restore'],
    ['settings', 'Settings', 'Units, rest timer, bar and plates'],
    ['about', 'About & updates', ''],
  ];
  return `<header class="top"><h1>More</h1></header>
    <div class="scroll">${items.map(([k, t, d]) => `<button class="card listbtn" data-act="open" data-sheet="${k}"><b>${t}</b>${d ? `<span class="muted small">${d}</span>` : ''}</button>`).join('')}</div>`;
}

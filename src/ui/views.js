// AFS Lift UI: views. Split from main.js; see src/main.js for boot.
import * as F from '../feedback.js';
import { weeklySummary } from './weekly.js';
import * as S from '../store.js';
import * as C from '../calc.js';
import { bodyMapBlock } from './bodymap.js';
import * as P from '../programs.js';
import { lineChart } from '../chart.js';
import { ui } from './state.js';
import { cat, dUnit, dateLabel, esc, ex, fmtSet, icon, prsFor, setsFor, sheetHead, shortDate, today, unit, uOf } from './core.js';
import { weekSummary, clubData } from './sheets-insights.js';
import { targetLines } from './log.js';
import { kcalLine, kcalRefresh } from './kcal-ui.js';
import { short } from './log.js';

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
  // the running program's coming days (planned, not logged): faint dots in its exercises' colours
  const fc = P.forecast(`${ui.month}-31`);
  const planDots = (iso) => {
    const f = fc.get(iso);
    if (!f) return [];
    const p = P.active();
    return [...new Set(P.itemsFor(p, f.dy, f.wk).map((it) => cat(ex((p.run.swaps || {})[it.id] || P.itemAt(it, f.wk).exerciseId)).color))];
  };
  const names = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  // the selected day (shown under the month): what you tapped, else the workout day you're on
  if (!ui.calSel?.startsWith(ui.month)) ui.calSel = ui.date.startsWith(ui.month) ? ui.date : null;
  const sel = ui.calSel;
  const head = Array.from({ length: 7 }, (_, i) => `<div class="dow">${names[(i + S.settings.weekStart) % 7]}</div>`).join('');
  let cells = '';
  let nRest = 0;
  for (let i = 0; i < lead; i++) cells += '<div></div>';
  for (let d = 1; d <= days; d++) {
    const iso = `${ui.month}-${String(d).padStart(2, '0')}`;
    const logged = [...(byDate.get(iso) || [])];
    const plan = logged.length ? [] : planDots(iso);
    const cols = (logged.length ? logged : plan).slice(0, 4);
    const rest = !cols.length && P.isRestDay(iso);
    if (rest) nRest++;
    cells += `<button class="day ${iso === today() ? 'today' : ''} ${iso === sel ? 'sel' : ''} ${logged.length ? 'has' : ''} ${plan.length ? 'plan' : ''} ${rest ? 'rest' : ''}" data-act="calday" data-date="${iso}" ${rest ? 'aria-label="Rest day"' : plan.length ? 'aria-label="Planned"' : ''}>
      <span>${d}</span><i>${rest ? icon('moon') : cols.map((c) => `<b style="${plan.length ? 'color' : 'background'}:${c}"></b>`).join('')}</i></button>`;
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
      <p class="muted center small">${byDate.size} workout${byDate.size === 1 ? '' : 's'}${nRest ? ` · ${nRest} rest day${nRest === 1 ? '' : 's'}` : ''} this month</p>
      ${sel ? calDayCard(sel) : ''}
    </div>`;
}
// What you did on the selected day: each exercise's sets in one line, the note, and a way in.
export function calDayCard(date) {
  const sets = S.data.sets.filter((s) => s.date === date).sort(C.setOrder);
  const done = sets.filter(C.isDone);
  const note = S.get('notes', date)?.text?.split('— Feedback —')[0].trim();
  const tagged = P.dayTag(sets);
  const prog = tagged && S.get('programs', tagged.prog);
  const day = prog && prog.days?.[tagged.dy];
  const exIds = [...new Set(done.map((s) => s.exerciseId))];
  const line = (id) => {
    const e = ex(id);
    const parts = [];
    for (const s of done.filter((x) => x.exerciseId === id && x.kind !== 'warm')) { const t = short(s, e); const l = parts[parts.length - 1]; if (l && l.t === t) l.n++; else parts.push({ t, n: 1 }); }
    return `<div class="caldex" style="--cat:${cat(e).color}"><b>${esc(e?.name || 'Deleted exercise')}</b><span>${parts.map((p) => `${esc(p.t)}${p.n > 1 ? ` <small>×${p.n}</small>` : ''}`).join(' · ') || '<span class="muted">warm-ups only</span>'}</span></div>`;
  };
  // a coming day the program lands on: its exercises and targets
  const f = !exIds.length ? P.forecast(date).get(date) : null;
  const fp = f && P.active();
  const fday = fp && fp.days[f.dy];
  const fitems = fday ? P.itemsFor(fp, f.dy, f.wk) : [];
  const fline = (it0) => {
    const it = P.itemAt(it0, f.wk);
    const e = ex((fp.run.swaps || {})[it.id] || it.exerciseId);
    const sch = targetLines(fp, it0, f.wk).join(' · ');
    return `<div class="caldex plan" style="--cat:${cat(e).color}"><b>${esc(e?.name || '?')}</b><span>${esc(sch)}</span></div>`;
  };
  if (exIds.length) queueMicrotask(() => kcalRefresh(date));
  const rest = P.isRestDay(date);
  const future = date >= today();
  const pushWhy = future ? P.shiftCheck(date, 1) : '';
  const canPush = future && !pushWhy, canPull = future && rest && !P.shiftCheck(date, -1);
  const title = prog ? `${esc(prog.name)}${day ? ` · ${esc(day.name)}` : ''}` : fday ? `${esc(fp.name)} · ${esc(fday.name)}` : exIds.length ? 'Workout' : sets.length ? 'Planned' : rest ? 'Rest day' : 'No workout';
  const body = exIds.length ? exIds.map(line).join('')
    : fday ? `<p class="muted small">${f.setUp ? 'Set up' : 'Planned'} · week ${f.wk}${(fp.deloadWeeks || []).includes(f.wk) ? ' · deload' : ''}</p>${fitems.map(fline).join('')}`
    : sets.length ? `<p class="muted small">${sets.length} sets planned, none logged.</p>`
    : rest ? `<p class="muted small">${P.autoRest(date) ? 'Nothing logged, so it counts as a rest day.' : 'Marked as a rest day.'}</p>` : '<p class="muted small">Nothing logged.</p>';
  return `<section class="card calday">
    <div class="caldhead"><div><span class="muted small">${esc(dateLabel(date))}${dateLabel(date).includes(',') ? '' : ` · ${shortDate(date)}`}</span><h3>${title}</h3></div>
      <button class="chip" data-act="gotodate" data-date="${date}">${sets.length ? 'Open' : 'Log'} →</button></div>
    ${canPush || canPull ? `<div class="btns calshift">${canPush ? `<button data-act="calshift" data-date="${date}" data-dir="1">Push back a day</button>` : ''}${canPull ? `<button data-act="calshift" data-date="${date}" data-dir="-1">Pull in a day</button>` : ''}</div>` : ''}
    ${future && pushWhy && (fday || rest) ? `<p class="muted small">${esc(pushWhy)}</p>` : ''}
    ${exIds.length ? kcalLine(date) : ''}
    ${body}
    ${note ? `<p class="small calnote">${esc(note)}</p>` : ''}
  </section>`;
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

// Progress page: once it's laid out, redraw the chart as tall as the space left above the tab bar.
let gLast = null;
export function fitChart() {
  const box = document.querySelector('#main .progfit'), g = box?.querySelector('.gchart');
  if (!g || !gLast) return;
  const card = g.closest('.pgraph'), ro = card.querySelector('.readout');
  // down to the tab bar, or the rest timer's bar when it's showing above it
  const tops = ['nav', 'timerbar'].map((id) => document.getElementById(id)).filter((el) => el && !el.hidden && el.getBoundingClientRect().height > 0).map((el) => el.getBoundingClientRect().top).filter((t) => t > 0);
  const bottom = (tops.length ? Math.min(...tops) : box.getBoundingClientRect().bottom) - 8;
  const avail = bottom - g.getBoundingClientRect().top - ro.offsetHeight - parseFloat(getComputedStyle(card).paddingBottom || 0) - 10;
  const h = Math.round(Math.max(80, Math.min(340, (avail * 340) / Math.max(200, g.clientWidth))));
  g.innerHTML = lineChart(gLast.pts, { fmt: gLast.fmt, color: gLast.color, h });
  // it fits above the tab bar, so no scroll; if a very short screen still can't fit it, it scrolls clear of the bar
  box.classList.toggle('over', box.scrollHeight > box.clientHeight + 1);
}
export function graphBlock(e, st, opt = {}) {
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
  if (opt.compact) {
    // one row of metrics, one of ranges, the chart, and best / latest / sessions on a line
    gLast = { pts, fmt, color: cat(e).color };
    return `<div class="chips gmetrics">${metrics.map((k) => `<button class="chip sm ${st.metric === k ? 'on' : ''}" data-act="metric" data-m="${k}">${C.METRICS[k].label}</button>`).join('')}</div>
      <div class="chips granges">${Object.keys(ranges).map((k) => `<button class="chip sm ${st.range === k ? 'on' : ''}" data-act="range" data-r="${k}">${k === 'all' ? 'All' : k.toUpperCase()}</button>`).join('')}</div>
      <div class="gchart">${lineChart(pts, { fmt, color: cat(e).color, h: opt.h })}</div>
      <div class="readout" id="readout">${pts.length ? `Best <b>${fmt(best.y)}${suffix}</b> ${shortDate(best.date)} · latest <b>${fmt(last.y)}${suffix}</b> · ${pts.length} sessions` : ''}</div>`;
  }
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

// The 30-day PR list (its own page; Progress shows the count).
function recentPRs() {
  const since = C.addDays(today(), -30);
  const recent = [];
  const exIds = new Set(S.data.sets.filter((s) => s.date >= since).map((s) => s.exerciseId));
  for (const id of exIds) {
    const prs = prsFor(id);
    for (const s of setsFor(id)) if (s.date >= since && prs.has(s.id)) recent.push(s);
  }
  return recent.sort((a, b) => C.setOrder(b, a));
}
export function sheetPRs() {
  const recent = recentPRs();
  return `${sheetHead('PRs · last 30 days')}<div class="scroll">
    ${recent.length ? recent.map((s) => `<div class="card prrow" data-act="openex" data-id="${s.exerciseId}" data-date="${s.date}" style="--cat:${cat(ex(s.exerciseId)).color}">
      <span class="pr">${icon('trophy')}</span><div><b>${esc(ex(s.exerciseId)?.name)}</b><span class="muted small">${shortDate(s.date)}</span></div><span>${fmtSet(s, ex(s.exerciseId))}</span></div>`).join('') : '<p class="muted">None yet. Keep pushing.</p>'}</div>`;
}
// One exercise's graph (picked from Progress).
export function sheetGraphs() {
  if (!ui.prog.exId || !ex(ui.prog.exId)) ui.prog.exId = defaultProgressExercise();
  const e = ex(ui.prog.exId);
  return `${sheetHead('Exercise graphs')}<div class="scroll">
    ${e ? `<button class="exselect" data-act="progpick" style="--cat:${cat(e).color}"><span class="muted small">${esc(cat(e).name)}</span><b>${esc(e.name)}</b>${icon('down')}</button>
      ${graphBlock(e, ui.prog)}` : `<div class="empty"><p class="muted">Log some sets and your graphs show up here.</p></div>`}</div>`;
}
export function sheetBodyMap() { return `${sheetHead('Muscles worked')}<div class="scroll">${bodyMapBlock()}</div>`; }

// Progress: the numbers up top, a tile per page, then the exercise graph and the body map right on the page.
export function viewProgress() {
  if (!ui.prog.exId || !ex(ui.prog.exId)) ui.prog.exId = defaultProgressExercise();
  const e = ex(ui.prog.exId);
  const weekStart = C.weekStartOf(today(), S.settings.weekStart);
  const weekSets = S.data.sets.filter((s) => s.date >= weekStart && C.isDone(s));
  const weekDays = new Set(weekSets.map((s) => s.date)).size;
  const workSets = weekSets.filter((s) => C.isWork(s)).length;
  const doneDates = [...new Set(S.data.sets.filter(C.isDone).map((s) => s.date))];
  const streak = C.weekStreak(doneDates, today(), S.settings.weekStart);
  const yearDays = doneDates.filter((d) => d.startsWith(today().slice(0, 4))).length;
  const w = weekSummary(C.addDays(weekStart, -7));
  const wk = weeklySummary();
  const fb = F.allFeedback();
  const prs = recentPRs();
  const cd = clubData();
  const total = C.CLUB_LIFTS.reduce((a, k) => a + (cd[k].cur || 0), 0);
  const goal = C.CLUBS_LB.find((lb) => total < lb * C.KG_PER_LB) || C.CLUBS_LB[C.CLUBS_LB.length - 1];
  const bw = latestBodyWeight();
  const tile = (sheet, label, big, sub) => `<button class="ptile" data-act="open" data-sheet="${sheet}"><span class="ptlab">${label}</span><b>${big}</b><span class="ptsub">${sub}</span></button>`;
  // one screen: this week, six tiles to the deeper pages, and the exercise graph filling the rest
  // (the chart is drawn tall enough to use the space the phone has; the body map lives under Muscles)
  requestAnimationFrame(fitChart);
  return `<header class="top"><h1>Progress</h1></header>
    <div class="scroll progfit">
      <div class="pweek"><div><b>${weekDays}</b><span>workout${weekDays === 1 ? '' : 's'} this wk</span></div><div><b>${workSets}</b><span>sets this wk</span></div><div><b>${streak}</b><span>week streak${streak >= 4 ? ' 🔥' : ''}</span></div></div>
      <div class="ptiles">
        ${tile('hub:muscles', 'Muscles', wk.keys ? `${wk.ok}<small>/${wk.keys}</small>` : '—', wk.keys ? (wk.under ? `${wk.under} short` : 'all in range') : 'sets per muscle')}
        ${tile('report', 'Last week', w.dates.length ? `${w.dates.length}<small> wkts</small>` : '—', w.dates.length ? `${C.num(C.toUnit(w.vol, unit()) / 1000, 1)}k ${unit()} last wk` : 'none last week')}
        ${tile('prs', 'PRs', `${prs.length}`, 'last 30 days')}
        ${tile('hub:strength:club', 'Strength', total ? `${C.num(C.toUnit(total, unit()), unit() === 'lb' ? 0 : 1)}` : '—', total ? `of the ${goal} lb club` : 'maxes, clubs')}
        ${tile('body', 'Body', bw ? `${bw.v}<small> ${bw.u}</small>` : '—', bw ? `${shortDate(bw.date)}` : 'weight, photos')}
        ${tile('fbreport', 'Feedback', fb.length ? `${fb.length}` : '—', fb.length ? `last ${shortDate(fb[fb.length - 1].date)}` : 'after workouts')}
      </div>
      ${e ? `<section class="card pgraph">
        <button class="exselect" data-act="progpick" style="--cat:${cat(e).color}"><span class="muted small">${esc(cat(e).name)}</span><b>${esc(e.name)}</b>${icon('down')}</button>
        ${graphBlock(e, ui.prog, { compact: true, h: 120 })}
      </section>` : ''}
    </div>`;
}
function latestBodyWeight() {
  const m = S.data.measures.find((x) => x.unit === 'weight');
  const r = m && S.data.records.filter((x) => x.measureId === m.id).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  return r ? { v: C.num(C.toUnit(r.value, unit()), 1), u: unit(), date: r.date } : null;
}

// ---------------------------------------------------------------- More
export function viewMore() {
  const items = [
    ['hub:strength', 'Strength', 'My maxes, lifting clubs and strength score'],
    ['body', 'Body tracker', 'Body weight, measurements and progress photos'],
    ['hub:exercises', 'Exercises', 'Your exercise library, and merging names that are the same lift'],
    ['hub:data', 'Data', 'Backup and export, import from FitNotes, import a program'],
    ['settings', 'Settings', 'Units, timers, warm-ups, widget, Health Connect, about'],
  ];
  return `<header class="top"><h1>More</h1></header>
    <div class="scroll">${items.map(([k, t, d]) => `<button class="card listbtn" data-act="open" data-sheet="${k}"><b>${t}</b>${d ? `<span class="muted small">${d}</span>` : ''}</button>`).join('')}</div>`;
}

import './style.css';
import { App } from '@capacitor/app';
import * as S from './store.js';
import * as C from './calc.js';
import { lineChart } from './chart.js';
import * as Timer from './timer.js';
import { shareFile, tap, isNative } from './native.js';
import { importFile } from './importers.js';
import * as P from './programs.js';
import { seedIfEmpty, ensureCategory, PALETTE } from './seed.js';
import { checkForUpdate, installUpdate, currentBuild } from './updater.js';

// ---------------------------------------------------------------- helpers
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const today = () => C.isoDate(new Date());
const unit = () => S.settings.unit;
const dUnit = () => S.settings.distUnit;
const W = (kg) => C.fmtW(kg, unit());
const ex = (id) => S.get('exercises', id);
const cat = (e) => (e && S.get('categories', e.categoryId)) || { name: 'Uncategorised', color: '#777' };
const isWeighted = (e) => e?.type === 'weight_reps';

const ui = {
  tab: 'log',
  date: today(),
  month: today().slice(0, 7),
  stack: [],
  prog: { exId: null, metric: null, range: '6m' },
};
const top = () => ui.stack[ui.stack.length - 1];

function dateLabel(iso, long = false) {
  const t = today();
  if (iso === t) return 'Today';
  if (iso === C.addDays(t, -1)) return 'Yesterday';
  if (iso === C.addDays(t, 1)) return 'Tomorrow';
  const d = C.parseIso(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { weekday: long ? 'long' : 'short', month: 'short', day: 'numeric', year: sameYear ? undefined : 'numeric' });
}
function shortDate(iso) {
  const d = C.parseIso(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

function fmtSet(s, e) {
  const parts = [];
  if (e?.type === 'distance_time' || e?.type === 'time') {
    if (s.dist > 0) parts.push(`${C.num(C.fromMetres(s.dist, dUnit()), 2)} ${dUnit()}`);
    if (s.secs > 0) parts.push(C.fmtDuration(s.secs));
    if (s.kg > 0) parts.push(`${W(s.kg)} ${unit()}`);
    return parts.join(' · ') || '—';
  }
  const eff = C.effortLabel(s.rpe, S.settings.effort);
  const tail = eff ? ` <span class="rpe">${eff}</span>` : '';
  if (e?.type === 'reps') return (s.kg > 0 ? `${W(s.kg)} ${unit()} × ` : '') + `${s.reps} reps${tail}`;
  return `<b>${W(s.kg)}</b> ${unit()} × <b>${s.reps}</b>${tail}`;
}

let prCache = { v: -1, map: new Map() };
function prsFor(exId) {
  if (prCache.v !== S.changed()) prCache = { v: S.changed(), map: new Map() };
  if (!prCache.map.has(exId)) prCache.map.set(exId, C.markPRs(setsFor(exId)));
  return prCache.map.get(exId);
}
const setsFor = (exId) => S.data.sets.filter((s) => s.exerciseId === exId);
const setsOn = (date, exId) => S.data.sets.filter((s) => s.date === date && (!exId || s.exerciseId === exId)).sort(C.setOrder);

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.h);
  toast.h = setTimeout(() => (t.hidden = true), 2200);
}

function modal(html) {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="modal-box">${html}</div>`;
    m.addEventListener('click', (e) => {
      const b = e.target.closest('[data-m]');
      if (e.target === m) { m.remove(); resolve(null); }
      else if (b) { const v = b.dataset.m; const inp = $('input,select', m); m.remove(); resolve(v === 'ok' ? (inp ? inp.value : true) : null); }
    });
    document.body.append(m);
    modal.close = () => { m.remove(); resolve(null); };
    $('input', m)?.focus();
  });
}
const confirmBox = (msg, ok = 'OK', danger = false) =>
  modal(`<p>${msg}</p><div class="btns"><button data-m="no">Cancel</button><button class="${danger ? 'danger' : 'primary'}" data-m="ok">${ok}</button></div>`);
const promptBox = (msg, value = '', type = 'text') =>
  modal(`<p>${msg}</p><input type="${type}" value="${esc(value)}"><div class="btns"><button data-m="no">Cancel</button><button class="primary" data-m="ok">OK</button></div>`);

// ---------------------------------------------------------------- icons (drawn for this app)
const I = {
  log: '<path d="M5 4h14v16H5z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 9h8M8 13h8M8 17h5" stroke="currentColor" stroke-width="2"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 10h16M9 3v4M15 3v4" stroke="currentColor" stroke-width="2"/>',
  programs: '<path d="M5 6h3M5 12h3M5 18h3M11 6h8M11 12h8M11 18h8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  prog: '<path d="M4 19h16" stroke="currentColor" stroke-width="2"/><path d="M5 15l4-5 4 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>',
  more: '<circle cx="6" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="18" cy="12" r="2" fill="currentColor"/>',
  back: '<path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  timer: '<circle cx="12" cy="13" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 13V9M10 3h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" fill="currentColor"/>',
  trophy: '<path d="M7 4h10v4a5 5 0 01-10 0zM12 13v4M8 20h8M7 6H4a3 3 0 003 4M17 6h3a3 3 0 01-3 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  x: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  up: '<path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  down: '<path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  note: '<path d="M5 4h10l4 4v12H5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8 12h8M8 16h6" stroke="currentColor" stroke-width="2"/>',
};
const icon = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;

// ---------------------------------------------------------------- nav + tabs
const TABS = [['log', 'Log'], ['cal', 'Calendar'], ['programs', 'Programs'], ['prog', 'Progress'], ['more', 'More']];

function renderNav() {
  $('#nav').innerHTML = TABS.map(([k, label]) => `<button class="${ui.tab === k ? 'on' : ''}" data-act="tab" data-tab="${k}">${icon(k)}<span>${label}</span></button>`).join('');
}

function render() {
  renderNav();
  const views = { log: viewLog, cal: viewCalendar, programs: viewPrograms, prog: viewProgress, more: viewMore };
  $('#main').innerHTML = views[ui.tab]();
  renderLayer();
}

// ---------------------------------------------------------------- Log
function viewLog() {
  const sets = setsOn(ui.date);
  const groups = new Map();
  for (const s of sets) {
    if (!groups.has(s.exerciseId)) groups.set(s.exerciseId, []);
    groups.get(s.exerciseId).push(s);
  }
  const note = S.get('notes', ui.date);
  const cards = [...groups].map(([exId, list]) => {
    const e = ex(exId);
    const prs = prsFor(exId);
    const exNote = S.get('notes', `${ui.date}|${exId}`);
    const tagged = list.find((s) => s.prog);
    const prog = tagged && S.get('programs', tagged.prog);
    return `<section class="card excard" data-act="openex" data-id="${exId}" style="--cat:${cat(e).color}">
      <h3>${esc(e?.name || 'Deleted exercise')}${prog ? `<span class="progtag">${esc(prog.name)} · W${tagged.wk}</span>` : ''}</h3>
      ${exNote ? `<p class="exnote">${esc(exNote.text)}</p>` : ''}
      ${list.map((s) => `<div class="setrow ${C.isDone(s) ? '' : 'planned'}" ${C.isDone(s) ? '' : `data-act="checkset" data-id="${s.id}"`}>
        ${C.isDone(s) ? '' : `<span class="tick">${icon('check')}</span>`}
        <span>${fmtSet(s, e)}</span>
        ${prs.has(s.id) ? `<span class="pr">${icon('trophy')}PR</span>` : ''}
        ${s.note ? `<span class="snote">${esc(s.note)}</span>` : ''}
      </div>`).join('')}
    </section>`;
  });
  const done = sets.filter(C.isDone);
  const vol = done.reduce((a, s) => a + (s.kg || 0) * (s.reps || 0), 0);
  return `<header class="top daybar">
      <button class="icon" data-act="day" data-d="-1" aria-label="Previous day">${icon('back')}</button>
      <button class="title" data-act="pickdate"><span>${dateLabel(ui.date, true)}</span>${ui.date !== today() ? `<small>${shortDate(ui.date)}</small>` : ''}</button>
      <button class="icon flip" data-act="day" data-d="1" aria-label="Next day">${icon('back')}</button>
    </header>
    <div class="scroll">
      ${ui.date !== today() ? `<button class="chip ghost" data-act="today">Jump to today</button>` : ''}
      ${upNextCard()}
      ${done.length ? `<div class="daystats"><div><b>${groups.size}</b><span>exercises</span></div><div><b>${done.length}</b><span>sets</span></div><div><b>${C.num(C.toUnit(vol, unit()), 0)}</b><span>${unit()} volume</span></div></div>` : ''}
      ${note ? `<div class="card notecard" data-act="note">${icon('note')}<p>${esc(note.text)}</p></div>` : ''}
      ${cards.join('')}
      ${!sets.length ? `<div class="empty">
          <p class="big">Nothing logged ${ui.date === today() ? 'yet today' : 'on this day'}.</p>
          <button class="primary wide" data-act="add">Add an exercise</button>
          ${S.data.programs.length && !P.active() ? `<button class="wide" data-act="tab" data-tab="programs">Start a program</button>` : ''}
          ${lastWorkoutBefore(ui.date) ? `<button class="wide" data-act="repeat">Repeat ${dateLabel(lastWorkoutBefore(ui.date)).toLowerCase() === 'yesterday' ? "yesterday's" : 'last'} workout (${shortDate(lastWorkoutBefore(ui.date))})</button>` : ''}
        </div>` : ''}
      ${sets.length && !note ? `<button class="chip ghost" data-act="note">${icon('note')} Add a workout note</button>` : ''}
    </div>
    <button class="fab" data-act="add" aria-label="Add exercise">+</button>`;
}

function upNextCard() {
  const p = P.active();
  if (!p) return '';
  const st = P.status(p);
  if (st.finished) return `<section class="card upnext"><span class="muted small">PROGRAM COMPLETE</span><h3>${esc(p.name)}</h3><p class="muted">${st.done} workouts done${st.skipped ? `, ${st.skipped} skipped` : ''}. Open it to see your results.</p><button class="wide" data-act="openprog" data-id="${p.id}">See results</button></section>`;
  const n = st.next;
  const day = p.days[n.dy];
  if (n.pending && n.pending.date === ui.date) return '';
  const deload = (p.deloadWeeks || []).includes(n.wk);
  const items = day.items.slice(0, 6).map((it) => {
    const e = ex(it.exerciseId);
    return `<li><span>${esc(e?.name || '?')}</span><span class="muted">${itemTargetLine(p, it, n.wk)}</span></li>`;
  }).join('');
  return `<section class="card upnext">
    <div class="unhead" data-act="openprog" data-id="${p.id}"><span class="muted small">UP NEXT · ${esc(p.name).toUpperCase()}</span>
      <h3>${esc(day.name)}</h3><span class="muted small">Week ${n.wk}${p.weeks ? ` of ${p.weeks}` : ''}${deload ? ' · deload week' : ''}${n.pending ? ` · started ${shortDate(n.pending.date)}` : ''}</span></div>
    <ul class="unlist">${items}${day.items.length > 6 ? `<li class="muted">+${day.items.length - 6} more</li>` : ''}</ul>
    <div class="btns"><button class="primary" data-act="startday" data-id="${p.id}">${n.pending ? 'Continue' : 'Start workout'}</button><button data-act="skipday" data-id="${p.id}">Skip</button></div>
  </section>`;
}

function lastWorkoutBefore(date) {
  let best = null;
  for (const s of S.data.sets) if (s.date < date && C.isDone(s) && (!best || s.date > best)) best = s.date;
  return best;
}

// ---------------------------------------------------------------- Calendar
function viewCalendar() {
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
function progBar(st) {
  if (!st || !st.total) return '';
  return `<div class="pbar"><i style="width:${Math.round((100 * (st.done + st.skipped)) / st.total)}%"></i></div>`;
}
function viewPrograms() {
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
  return `<header class="top"><h1>Programs</h1><button class="chip" data-act="newprog">+ New</button></header>
    <div class="scroll">
      ${activeHtml}
      ${list.length ? `<h2>${act ? 'Other programs' : 'Your programs'}</h2>` : ''}
      ${list.map(card).join('')}
      ${!S.data.programs.length ? `<div class="empty"><p class="big">No programs yet.</p>
        <p class="muted">A program is a plan you follow for weeks: training days, sets and reps, and a progression rule for each lift. AFS Lift works out your weights each session and moves you through it.</p>
        <button class="primary wide" data-act="newprog">Build a program</button></div>` : ''}
    </div>`;
}

// ---------------------------------------------------------------- Progress
function defaultProgressExercise() {
  const counts = new Map();
  for (const s of S.data.sets) if (C.isDone(s)) counts.set(s.exerciseId, (counts.get(s.exerciseId) || 0) + 1);
  let best = null;
  for (const [id, n] of counts) if (ex(id) && (!best || n > best[1])) best = [id, n];
  return best?.[0] || null;
}

function graphBlock(e, st) {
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
function muscleBlock() {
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

function viewProgress() {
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
      ${muscleBlock()}
      ${e ? `<button class="exselect" data-act="progpick" style="--cat:${cat(e).color}"><span class="muted small">${esc(cat(e).name)}</span><b>${esc(e.name)}</b>${icon('down')}</button>
        ${graphBlock(e, ui.prog)}` : `<div class="empty"><p class="muted">Log some sets and your graphs show up here.</p></div>`}
      <h2>PRs in the last 30 days</h2>
      ${recent.length ? recent.slice(0, 25).map((s) => `<div class="card prrow" data-act="openex" data-id="${s.exerciseId}" data-date="${s.date}" style="--cat:${cat(ex(s.exerciseId)).color}">
        <span class="pr">${icon('trophy')}</span><div><b>${esc(ex(s.exerciseId)?.name)}</b><span class="muted small">${shortDate(s.date)}</span></div><span>${fmtSet(s, ex(s.exerciseId))}</span></div>`).join('') : '<p class="muted">None yet. Keep pushing.</p>'}
    </div>`;
}

// ---------------------------------------------------------------- More
function viewMore() {
  const items = [
    ['body', 'Body tracker', 'Body weight, body fat and your own measurements'],
    ['plates', 'Plate calculator', 'What to load on each side of the bar'],
    ['onerm', '1RM calculator', 'Estimated max and a percentage table'],
    ['library', 'Exercises', 'Edit, add or remove exercises and categories'],
    ['import', 'Import from FitNotes', 'Bring in your CSV export or backup file'],
    ['export', 'Export & backup', 'CSV for spreadsheets, full backup to restore'],
    ['settings', 'Settings', 'Units, rest timer, bar and plates'],
    ['about', 'About & updates', ''],
  ];
  return `<header class="top"><h1>More</h1></header>
    <div class="scroll">${items.map(([k, t, d]) => `<button class="card listbtn" data-act="open" data-sheet="${k}"><b>${t}</b>${d ? `<span class="muted small">${d}</span>` : ''}</button>`).join('')}</div>`;
}

// ---------------------------------------------------------------- sheets (overlay stack)
function push(sheet) { ui.stack.push(sheet); renderLayer(); }
function pop() { ui.stack.pop(); render(); }

function sheetHead(title, extra = '') {
  return `<header class="top"><button class="icon" data-act="back" aria-label="Back">${icon('back')}</button><h1 class="grow">${title}</h1>${extra}</header>`;
}

function renderLayer() {
  const layer = $('#layer');
  const st = top();
  if (!st) { layer.innerHTML = ''; layer.className = ''; return; }
  const fn = SHEETS[st.type];
  layer.className = 'open';
  layer.innerHTML = `<div class="sheet">${fn(st)}</div>`;
  st.after?.(layer);
}

const SHEETS = {
  picker: sheetPicker,
  exercise: sheetExercise,
  exedit: sheetExEdit,
  program: sheetProgram,
  progedit: sheetProgEdit,
  body: sheetBody,
  plates: sheetPlates,
  onerm: sheet1RM,
  library: sheetLibrary,
  import: sheetImport,
  export: sheetExport,
  settings: sheetSettings,
  about: sheetAbout,
  note: sheetNote,
  datepick: sheetDatePick,
};

// ---- exercise picker
function pickerList(st) {
  const q = (st.q || '').trim().toLowerCase();
  const row = (e) => `<button class="pickrow" data-act="pick" data-id="${e.id}" style="--cat:${cat(e).color}"><span>${esc(e.name)}</span>${e.fav ? `<span class="fav">${icon('star')}</span>` : ''}</button>`;
  if (q) {
    const hits = S.data.exercises.filter((e) => e.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
    return (hits.map(row).join('') || `<p class="muted">No match.</p>`) + `<button class="wide" data-act="newex" data-name="${esc(st.q)}">+ New exercise “${esc(st.q)}”</button>`;
  }
  if (st.cat) {
    const list = S.data.exercises.filter((e) => e.categoryId === st.cat).sort((a, b) => a.name.localeCompare(b.name));
    return list.map(row).join('') + `<button class="wide" data-act="newex">+ New exercise</button>`;
  }
  const favs = S.data.exercises.filter((e) => e.fav).sort((a, b) => a.name.localeCompare(b.name));
  const recentIds = [...new Set([...S.data.sets].sort((a, b) => C.setOrder(b, a)).slice(0, 300).map((s) => s.exerciseId))].filter((id) => ex(id)).slice(0, 6);
  const cats = [...S.data.categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return `${favs.length ? `<h2>Favourites</h2>${favs.map(row).join('')}` : ''}
    ${recentIds.length ? `<h2>Recent</h2>${recentIds.map((id) => row(ex(id))).join('')}` : ''}
    <h2>Categories</h2>
    ${cats.map((c) => `<button class="pickrow cat" data-act="pickcat" data-id="${c.id}" style="--cat:${c.color}"><span>${esc(c.name)}</span><span class="muted">${S.data.exercises.filter((e) => e.categoryId === c.id).length}</span></button>`).join('')}
    <button class="wide" data-act="newex">+ New exercise</button>`;
}
function sheetPicker(st) {
  const c = st.cat && S.get('categories', st.cat);
  st.after = (layer) => { if (!st.cat) $('#pick-q', layer)?.focus({ preventScroll: true }); };
  return `${sheetHead(c ? esc(c.name) : 'Choose exercise')}
    <div class="searchwrap"><input id="pick-q" type="search" placeholder="Search exercises" value="${esc(st.q || '')}" autocomplete="off"></div>
    <div class="scroll" id="pick-list">${pickerList(st)}</div>`;
}

// ---- exercise screen: track / history / graph / records
function prefill(st, e) {
  const sel = st.sel && S.get('sets', st.sel);
  if (sel) return sel;
  const todays = setsOn(st.date, e.id);
  const planned = todays.find((s) => !C.isDone(s));
  if (planned && (planned.kg || planned.reps || planned.dist || planned.secs)) return planned;
  const doneToday = todays.filter(C.isDone);
  if (doneToday.length) return doneToday[doneToday.length - 1];
  const prev = setsFor(e.id).filter((s) => s.date < st.date && C.isDone(s)).sort(C.setOrder);
  return prev[prev.length - 1] || { kg: 0, reps: 0, dist: 0, secs: 0 };
}

function entryForm(st, e) {
  const p = prefill(st, e);
  const sel = st.sel && S.get('sets', st.sel);
  const h = Math.floor((p.secs || 0) / 3600), m = Math.floor(((p.secs || 0) % 3600) / 60), s = (p.secs || 0) % 60;
  const stepper = (id, label, val, mode) => `<label class="lab">${label}</label><div class="stepper">
      <button data-act="step" data-f="${id}" data-d="-1" aria-label="Less">−</button>
      <input id="${id}" inputmode="${mode}" value="${val}" autocomplete="off">
      <button data-act="step" data-f="${id}" data-d="1" aria-label="More">+</button></div>`;
  let fields = '';
  if (e.type === 'weight_reps') fields = stepper('in-w', `Weight (${unit()})`, p.kg ? W(p.kg) : '', 'decimal') + stepper('in-r', 'Reps', p.reps || '', 'numeric');
  else if (e.type === 'reps') fields = stepper('in-r', 'Reps', p.reps || '', 'numeric') + `<details class="addw"><summary>Add weight</summary>${stepper('in-w', `Added weight (${unit()})`, p.kg ? W(p.kg) : '', 'decimal')}</details>`;
  else {
    if (e.type === 'distance_time') fields += stepper('in-d', `Distance (${dUnit()})`, p.dist ? C.num(C.fromMetres(p.dist, dUnit()), 2) : '', 'decimal');
    fields += `<label class="lab">Time</label><div class="hms">
      <input id="in-h" inputmode="numeric" value="${h || ''}" placeholder="0"><span>h</span>
      <input id="in-m" inputmode="numeric" value="${m || ''}" placeholder="0"><span>m</span>
      <input id="in-s" inputmode="numeric" value="${s || ''}" placeholder="0"><span>s</span></div>`;
  }
  const isPlanned = sel && !C.isDone(sel);
  const mode = S.settings.effort;
  if (st.effort === undefined) st.effort = sel?.rpe || 0;
  if ((e.type === 'weight_reps' || e.type === 'reps') && mode !== 'off') {
    const choices = mode === 'rir' ? C.RIR_CHOICES.map((r) => [10 - r, r >= 5 ? '5+' : String(r)]) : C.RPE_CHOICES.map((r) => [r, String(r)]);
    fields += `<label class="lab">${mode === 'rir' ? 'Reps in reserve' : 'RPE'} <span class="muted small">optional${mode === 'rpe' ? ' · 10 = nothing left, 8 = 2 more in the tank' : ' · how many more you could have done'}</span></label>
      <div class="effort">${choices.map(([v, l]) => `<button class="${st.effort === v ? 'on' : ''}" data-act="effort" data-v="${v}">${l}</button>`).join('')}</div>`;
  }
  return `<div class="entry">${fields}
    <input id="in-note" class="notein" placeholder="Note (optional)" value="${esc(sel?.note || '')}">
    <div class="btns">${sel
      ? `<button class="primary" data-act="saveset">${isPlanned ? 'Log it' : 'Update'}</button><button data-act="delset" class="danger">Delete</button><button data-act="unsel">Cancel</button>`
      : `<button class="primary" data-act="saveset">Save set</button><button data-act="clearset">Clear</button>`}</div></div>`;
}

function trackTab(st, e) {
  const list = setsOn(st.date, e.id);
  const prs = prsFor(e.id);
  const prevDate = (() => { let d = null; for (const s of setsFor(e.id)) if (s.date < st.date && C.isDone(s) && (!d || s.date > d)) d = s.date; return d; })();
  const prev = prevDate ? setsOn(prevDate, e.id).filter(C.isDone) : [];
  const exNote = S.get('notes', `${st.date}|${e.id}`);
  return `${programBanner(st, e, list)}${suggestionChip(st, e, list, prev)}${entryForm(st, e)}
    ${e.notes ? `<p class="exnotes">${esc(e.notes)}</p>` : ''}
    <label class="lab">Note for this exercise today</label>
    <textarea id="ex-note" rows="2" placeholder="How it felt, form cues, what to change next time">${esc(exNote?.text || '')}</textarea>
    <ol class="sets">${list.map((s, i) => `<li class="${st.sel === s.id ? 'sel' : ''} ${C.isDone(s) ? '' : 'planned'}" data-act="selset" data-id="${s.id}">
      <span class="n">${i + 1}</span><span class="v">${fmtSet(s, e)}</span>
      ${prs.has(s.id) ? `<span class="pr">${icon('trophy')}PR</span>` : ''}${!C.isDone(s) ? '<span class="muted small">planned</span>' : ''}
      ${s.note ? `<span class="snote">${esc(s.note)}</span>` : ''}</li>`).join('')}</ol>
    ${prev.length ? `<div class="lasttime"><span class="muted small">Last time · ${shortDate(prevDate)}</span><p>${prev.map((s) => fmtSet(s, e)).join('<i>,</i> ')}</p></div>` : ''}`;
}

// Program context shown above the entry form when today's sets came from a program.
function programBanner(st, e, list) {
  const tagged = list.find((s) => s.prog && s.run);
  if (!tagged) return '';
  const p = S.get('programs', tagged.prog);
  const item = p && P.findItem(p, tagged.item);
  if (!p || !item) return '';
  const t = P.planned(p, item, tagged.wk);
  const why = {
    start: t.start ? 'Starting weight' : 'Pick a starting weight; it carries forward from here',
    hit: `You hit every rep last time: +${W(P.stepKg(item))} ${unit()}`,
    miss: `Missed reps last time: same weight${item.failLimit ? ` (${t.fails} of ${item.failLimit} misses before a reset)` : ''}`,
    reps: `Rep range: beat ${t.reps - 1} reps, then the weight goes up`,
    deload: `Missed ${item.failLimit}× in a row: reset ${Math.round((item.deloadPct ?? 0.1) * 100)}% lighter`,
    same: 'Fixed weight',
  }[t.last];
  const target = `${item.sets}×${item.rule === 'double' ? `${t.reps} (range ${item.reps}–${item.repMax})` : t.reps}${e.type === 'weight_reps' && t.kg > 0 ? ` @ ${W(t.kg)} ${unit()}` : ''}`;
  return `<div class="progbanner"><div class="pbtop"><span>${esc(p.name)} · ${esc(p.days[tagged.dy]?.name || '')} · W${tagged.wk}</span>${t.deload ? '<span class="progtag">deload</span>' : ''}</div>
    <b>${target}</b>${e.type === 'weight_reps' && !t.deload ? `<span class="muted small">${why}</span>` : t.deload ? `<span class="muted small">Deload week: ${Math.round((p.deloadPct ?? 0.2) * 100)}% lighter. Progression picks up after.</span>` : ''}
    ${item.note ? `<p class="coach">${esc(item.note)}</p>` : ''}</div>`;
}

// Outside programs: suggest the next weight from last session, tap to fill.
function suggestionChip(st, e, list, prev) {
  if (e.type !== 'weight_reps' || list.some((s) => s.prog) || list.some(C.isDone) || st.sel || !prev.length) return '';
  const step = e.increment > 0 ? e.increment : C.defaultStepKg(unit());
  const sg = C.suggestFree(prev, step);
  if (!sg) return '';
  return `<button class="suggest" data-act="usesuggest" data-kg="${sg.kg}" data-reps="${sg.reps}">
    <span class="muted small">${sg.up ? `Last time: ${sg.from.sets}×${sg.from.reps} @ ${W(sg.from.kg)}, all reps held` : `Last time: reps dropped at ${W(sg.from.kg)}`}</span>
    <b>Try ${W(sg.kg)} ${unit()} × ${sg.reps}${sg.up ? ` (+${W(step)})` : ''}</b><span class="use">Use</span></button>`;
}

function historyTab(st, e) {
  const by = new Map();
  for (const s of setsFor(e.id).filter(C.isDone).sort((a, b) => C.setOrder(b, a))) {
    if (!by.has(s.date)) by.set(s.date, []);
    by.get(s.date).push(s);
  }
  const dates = [...by.keys()];
  const limit = st.histLimit || 30;
  const prs = prsFor(e.id);
  if (!dates.length) return '<p class="muted pad">No history yet.</p>';
  return dates.slice(0, limit).map((d) => {
    const list = by.get(d).sort(C.setOrder);
    const best = isWeighted(e) ? Math.max(...list.map((s) => C.e1rm(s.kg, s.reps))) : 0;
    const hn = S.get('notes', `${d}|${e.id}`);
    return `<section class="card hist" data-act="gotodate" data-date="${d}">${hn ? `<p class="exnote">${esc(hn.text)}</p>` : ''}<div class="hhead"><b>${dateLabel(d)}${dateLabel(d).includes(',') ? '' : ` · ${shortDate(d)}`}</b>${best ? `<span class="muted small">e1RM ${W(best)} ${unit()}</span>` : ''}</div>
      ${list.map((s) => `<div class="setrow"><span>${fmtSet(s, e)}</span>${prs.has(s.id) ? `<span class="pr">${icon('trophy')}</span>` : ''}${s.note ? `<span class="snote">${esc(s.note)}</span>` : ''}</div>`).join('')}</section>`;
  }).join('') + (dates.length > limit ? `<button class="wide" data-act="morehist">Show more</button>` : '');
}

function recordsTab(e) {
  const sets = setsFor(e.id).filter(C.isDone);
  if (!sets.length) return '<p class="muted pad">No records yet.</p>';
  if (e.type === 'weight_reps') {
    const rm = C.repMaxes(sets, 15).filter((r) => r.set);
    let bestE = null;
    for (const s of sets) if (!bestE || C.e1rm(s.kg, s.reps) > C.e1rm(bestE.kg, bestE.reps)) bestE = s;
    const vol = C.series(sets, 'volume').reduce((a, p) => (p.y > a.y ? p : a), { y: 0 });
    return `<div class="daystats"><div><b>${W(C.e1rm(bestE.kg, bestE.reps))}</b><span>best est. 1RM (${unit()})</span></div><div><b>${C.num(C.toUnit(vol.y, unit()), 0)}</b><span>best day volume</span></div></div>
      <table class="rmtable"><thead><tr><th>Reps</th><th>Best (${unit()})</th><th>Set</th><th>Date</th></tr></thead><tbody>
      ${rm.map((r) => `<tr data-act="gotodate" data-date="${r.set.date}"><td>${r.reps}RM</td><td><b>${W(r.set.kg)}</b></td><td class="muted">${W(r.set.kg)}×${r.set.reps}</td><td class="muted">${shortDate(r.set.date)}</td></tr>`).join('')}
      </tbody></table><p class="muted small pad">Heaviest weight lifted for at least that many reps.</p>`;
  }
  const maxBy = (f) => sets.reduce((a, s) => (f(s) > f(a) ? s : a));
  const rows = [];
  if (sets.some((s) => s.reps > 0)) { const s = maxBy((x) => x.reps); rows.push(['Most reps in a set', `${s.reps}`, s.date]); }
  if (sets.some((s) => s.dist > 0)) { const s = maxBy((x) => x.dist); rows.push(['Longest distance', `${C.num(C.fromMetres(s.dist, dUnit()), 2)} ${dUnit()}`, s.date]); }
  if (sets.some((s) => s.secs > 0)) { const s = maxBy((x) => x.secs); rows.push(['Longest time', C.fmtDuration(s.secs), s.date]); }
  const paced = sets.filter((s) => s.dist > 0 && s.secs > 0);
  if (paced.length) { const s = paced.reduce((a, x) => (x.secs / x.dist < a.secs / a.dist ? x : a)); rows.push(['Best pace', `${C.fmtDuration((s.secs / (s.dist / 1000)))} /km`, s.date]); }
  return `<table class="rmtable"><tbody>${rows.map(([a, b, d]) => `<tr data-act="gotodate" data-date="${d}"><td>${a}</td><td><b>${b}</b></td><td class="muted">${shortDate(d)}</td></tr>`).join('')}</tbody></table>`;
}

function sheetExercise(st) {
  const e = ex(st.exId);
  if (!e) return sheetHead('Exercise') + '<p class="pad">This exercise was deleted.</p>';
  st.tab ||= 'track';
  st.graph ||= { metric: null, range: '6m' };
  const tabs = [['track', 'Track'], ['history', 'History'], ['graph', 'Graph'], ['records', 'Records']];
  const body = st.tab === 'track' ? trackTab(st, e) : st.tab === 'history' ? historyTab(st, e) : st.tab === 'graph' ? graphBlock(e, st.graph) : recordsTab(e);
  return `${sheetHead(`<span class="dot" style="background:${cat(e).color}"></span><span class="ell">${esc(e.name)}</span>`,
      `<button class="icon" data-act="manualtimer" aria-label="Rest timer">${icon('timer')}</button><button class="icon" data-act="editex" aria-label="Edit exercise">${icon('edit')}</button>`)}
    ${st.date !== today() && st.tab === 'track' ? `<div class="subhead">Logging for ${dateLabel(st.date, true)}${dateLabel(st.date).includes(',') ? '' : `, ${shortDate(st.date)}`}</div>` : ''}
    <div class="tabs">${tabs.map(([k, l]) => `<button class="${st.tab === k ? 'on' : ''}" data-act="extab" data-t="${k}">${l}</button>`).join('')}</div>
    <div class="scroll">${body}</div>`;
}

// ---- exercise editor
function sheetExEdit(st) {
  const e = st.exId ? ex(st.exId) : { name: st.name || '', categoryId: st.catId || S.data.categories[0]?.id, type: 'weight_reps', notes: '', increment: 0, rest: 0, fav: false };
  const cats = [...S.data.categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const types = [['weight_reps', 'Weight and reps'], ['reps', 'Reps (bodyweight)'], ['distance_time', 'Distance and time'], ['time', 'Time only']];
  const count = st.exId ? setsFor(st.exId).length : 0;
  return `${sheetHead(st.exId ? 'Edit exercise' : 'New exercise')}
    <div class="scroll form">
      <label class="lab">Name</label><input id="ee-name" value="${esc(e.name)}" placeholder="e.g. Paused Squat">
      <label class="lab">Category</label><select id="ee-cat">${cats.map((c) => `<option value="${c.id}" ${c.id === e.categoryId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}<option value="__new">+ New category…</option></select>
      <label class="lab">Tracks</label><select id="ee-type">${types.map(([k, l]) => `<option value="${k}" ${k === e.type ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label class="lab">Weight step (${unit()}) <span class="muted small">blank = default</span></label><input id="ee-inc" inputmode="decimal" value="${e.increment ? W(e.increment) : ''}">
      <label class="lab">Rest timer (seconds) <span class="muted small">blank = ${S.settings.rest}s default</span></label><input id="ee-rest" inputmode="numeric" value="${e.rest || ''}">
      <label class="lab">Notes</label><textarea id="ee-notes" rows="3" placeholder="Setup cues, seat height…">${esc(e.notes)}</textarea>
      <label class="check"><input type="checkbox" id="ee-fav" ${e.fav ? 'checked' : ''}> Favourite</label>
      <div class="btns"><button class="primary" data-act="saveex">Save</button>${st.exId ? `<button class="danger" data-act="delex" data-count="${count}">Delete</button>` : ''}</div>
    </div>`;
}

// ---- program: its own space (overview / schedule / history / stats)
const RULE_LABEL = { linear: 'Add weight when all reps are hit', double: 'Rep range, then add weight', none: 'Fixed (no auto progression)' };
const ruleShort = (it) => (it.rule === 'linear' ? 'Linear' : it.rule === 'double' ? `Reps ${it.reps}–${it.repMax || it.reps}` : 'Fixed');

function itemTargetLine(p, it, wk) {
  const e = ex(it.exerciseId);
  const t = e?.type === 'weight_reps' || it.rule === 'double' ? P.planned(p, it, wk) : null;
  const reps = it.rule === 'double' && it.repMax > it.reps ? `${t.reps} (${it.reps}–${it.repMax})` : it.reps;
  let line = `${it.sets}×${reps || '—'}`;
  if (e?.type === 'weight_reps') {
    if (t.kg > 0) line += ` @ ${W(t.kg)} ${unit()}`;
    else line += ' · weight: you choose';
  }
  return line;
}

function sheetProgram(st) {
  const p = S.get('programs', st.id);
  if (!p) return sheetHead('Program') + '<p class="pad">This program was deleted.</p>';
  st.tab ||= 'overview';
  const running = !!(p.run && !p.run.ended);
  const tabs = [['overview', 'Overview'], ['schedule', 'Schedule'], ['history', 'History'], ['stats', 'Stats']];
  let body = '';
  if (st.tab === 'overview') body = progOverview(p, running);
  else if (!running && st.tab !== 'history') body = `<div class="empty"><p class="muted">Start the program to see its ${st.tab}.</p><button class="primary wide" data-act="startprog" data-id="${p.id}">Start program</button></div>`;
  else if (st.tab === 'schedule') body = progSchedule(p);
  else if (st.tab === 'history') body = progHistory(p);
  else body = progStats(p);
  return `${sheetHead(`<span class="ell">${esc(p.name)}</span>`, `<button class="icon" data-act="editprog" data-id="${p.id}" aria-label="Edit program">${icon('edit')}</button>`)}
    <div class="tabs">${tabs.map(([k, l]) => `<button class="${st.tab === k ? 'on' : ''}" data-act="progtab" data-t="${k}">${l}</button>`).join('')}</div>
    <div class="scroll">${body}</div>`;
}

function progOverview(p, running) {
  const st = running ? P.status(p) : null;
  const other = P.active();
  const nextWk = st?.next?.wk;
  let head;
  if (running && st.finished) {
    head = `<section class="card upnext"><span class="muted small">COMPLETE</span><h3>${st.done} workouts done${st.skipped ? `, ${st.skipped} skipped` : ''}</h3>
      <p class="muted">See the Stats tab for what moved. Finish the program to file this run in its history, then you can run it again.</p>
      <button class="primary wide" data-act="endprog" data-id="${p.id}">Finish program</button></section>`;
  } else if (running) {
    const day = p.days[st.next.dy];
    head = `<section class="card upnext"><span class="muted small">WEEK ${st.next.wk}${p.weeks ? ` OF ${p.weeks}` : ''} · STARTED ${shortDate(p.run.start).toUpperCase()}</span>
      ${progBar(st)}
      <h3>Next: ${esc(day.name)}${(p.deloadWeeks || []).includes(st.next.wk) ? ' <span class="progtag">deload</span>' : ''}</h3>
      <div class="btns"><button class="primary" data-act="startday" data-id="${p.id}">${st.next.pending ? 'Continue workout' : `Start on ${dateLabel(ui.date).toLowerCase()}`}</button><button data-act="skipday" data-id="${p.id}">Skip</button></div>
      <button class="chip ghost" data-act="endprog" data-id="${p.id}">End program early</button></section>`;
  } else {
    head = `<button class="primary wide" data-act="startprog" data-id="${p.id}">Start program${other ? ` (ends ${esc(other.name)})` : ''}</button>`;
  }
  const meta = `${p.weeks ? `${p.weeks} weeks` : 'Repeats until you end it'} · ${p.days.length} day${p.days.length === 1 ? '' : 's'} per week${(p.deloadWeeks || []).length ? ` · deload week${p.deloadWeeks.length > 1 ? 's' : ''} ${p.deloadWeeks.join(', ')} at −${Math.round((p.deloadPct ?? 0.2) * 100)}%` : ''}`;
  const days = p.days.map((d, di) => `<section class="card pday">
      <h3>${esc(d.name)}${running && st.next && st.next.dy === di ? ' <span class="progtag">next</span>' : ''}</h3>
      ${d.notes ? `<p class="exnotes">${esc(d.notes)}</p>` : ''}
      ${d.items.map((it) => {
        const e = ex(it.exerciseId);
        return `<div class="pitem" style="--cat:${cat(e).color}"><div><b>${esc(e?.name || 'Deleted exercise')}</b><span class="muted small">${ruleShort(it)}${it.rule !== 'none' && e?.type === 'weight_reps' ? ` · +${W(P.stepKg(it))} ${unit()}` : ''}</span>${it.note ? `<span class="coach">${esc(it.note)}</span>` : ''}</div><span class="tgt">${itemTargetLine(p, it, running ? nextWk : undefined)}</span></div>`;
      }).join('') || '<p class="muted small">No exercises yet.</p>'}
    </section>`).join('');
  const runs = (p.history || []).slice().reverse().map((h) => `<div class="card brow"><span>${shortDate(h.start)} → ${shortDate(h.ended)}</span><b>${h.done} workouts</b></div>`).join('');
  return `${head}
    ${p.notes ? `<p class="prognotes">${esc(p.notes)}</p>` : ''}
    <p class="muted small">${meta}</p>
    ${days}
    ${runs ? `<h2>Past runs</h2>${runs}` : ''}
    <div class="btns"><button data-act="dupprog" data-id="${p.id}">Duplicate</button><button class="danger" data-act="delprog" data-id="${p.id}">Delete</button></div>`;
}

function progSchedule(p) {
  const st = P.status(p);
  const m = P.sessions(p);
  const skipped = new Set(p.run.skipped || []);
  const lastW = p.weeks > 0 ? p.weeks : Math.max(st.week + 1, 2);
  const deload = new Set(p.deloadWeeks || []);
  let rows = '';
  for (let w = 1; w <= lastW; w++) {
    const cells = p.days.map((d, di) => {
      const k = P.key(w, di);
      const g = m.get(k);
      const isNext = st.next && st.next.wk === w && st.next.dy === di;
      if (P.sessionDone(g)) return `<button class="scell done" data-act="gotodate" data-date="${g.date}">${icon('check')}<span>${shortDate(g.date)}</span></button>`;
      if (skipped.has(k)) return `<div class="scell skip"><span>skipped</span></div>`;
      if (isNext) return `<button class="scell next" data-act="startday" data-id="${p.id}"><b>${esc(d.name)}</b><span>${g ? 'in progress' : 'next'}</span></button>`;
      return `<div class="scell"><span>${esc(d.name)}</span></div>`;
    }).join('');
    rows += `<div class="srow"><div class="swk">W${w}${deload.has(w) ? '<i>deload</i>' : ''}</div><div class="scells" style="grid-template-columns:repeat(${p.days.length},1fr)">${cells}</div></div>`;
  }
  return `<p class="muted small">${st.done} done · ${st.skipped} skipped${st.total ? ` · ${st.total - st.done - st.skipped} to go` : ''}</p>${progBar(st)}<div class="sched">${rows}</div>`;
}

function progHistory(p) {
  const runs = [];
  if (p.run) runs.push({ id: p.run.id, label: 'Current run' });
  for (const h of (p.history || []).slice().reverse()) runs.push({ id: h.id, label: `Run from ${shortDate(h.start)}` });
  const out = runs.map((r) => {
    const list = [...P.sessions(p, r.id).values()].filter(P.sessionDone).sort((a, b) => (a.date < b.date ? 1 : -1));
    if (!list.length) return `<h2>${r.label}</h2><p class="muted small">No workouts logged yet.</p>`;
    return `<h2>${r.label}</h2>` + list.map((g) => {
      const done = g.sets.filter(C.isDone);
      const exIds = [...new Set(done.map((s) => s.exerciseId))];
      const note = S.get('notes', g.date);
      return `<section class="card hist" data-act="gotodate" data-date="${g.date}">
        <div class="hhead"><b>${esc(p.days[g.dy]?.name || 'Day')} · W${g.wk}</b><span class="muted small">${shortDate(g.date)}</span></div>
        <p class="muted small">${exIds.map((id) => esc(ex(id)?.name || '?')).join(', ')} · ${done.length} set${done.length === 1 ? '' : 's'}</p>
        ${note ? `<p class="snote">${esc(note.text)}</p>` : ''}</section>`;
    }).join('');
  }).join('');
  return out || '<p class="muted pad">Nothing yet.</p>';
}

function progStats(p) {
  const s = P.stats(p);
  const rows = s.rows.filter((r) => ex(r.exId)?.type === 'weight_reps').map((r) => {
    const gain = r.e1Before > 0 && r.e1Now > 0 ? ((r.e1Now / r.e1Before - 1) * 100) : null;
    return `<tr data-act="openex" data-id="${r.exId}"><td><b>${esc(ex(r.exId)?.name)}</b><span class="muted small block">${r.sets} sets</span></td>
      <td>${r.start ? W(r.start) : '—'} → <b>${r.next ? W(r.next) : '—'}</b></td>
      <td>${r.e1Now ? C.num(C.toUnit(r.e1Now, unit()), 1) : '—'}${gain !== null ? `<span class="${gain >= 0 ? 'up' : 'down'} block">${gain >= 0 ? '+' : ''}${C.num(gain, 1)}%</span>` : ''}</td></tr>`;
  }).join('');
  const adher = s.st.done + s.st.skipped ? Math.round((100 * s.st.done) / (s.st.done + s.st.skipped)) : 100;
  return `<div class="daystats"><div><b>${s.st.done}</b><span>workouts</span></div><div><b>${adher}%</b><span>attendance</span></div><div><b>${C.num(C.toUnit(s.volume, unit()) / 1000, 1)}k</b><span>${unit()} lifted</span></div></div>
    ${rows ? `<table class="rmtable"><thead><tr><th>Lift</th><th>Working (${unit()})</th><th>Best e1RM</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="muted small">Working weight: where the lift started in this program → what it'll be next session. e1RM % compares your best in this program with your best before it.</p>` : '<p class="muted">Log a few workouts and the numbers show up here.</p>'}`;
}

// ---- program editor
function sheetProgEdit(st) {
  const d = st.draft;
  st.di = Math.min(st.di || 0, d.days.length - 1);
  const day = d.days[st.di];
  const u = unit();
  const itemRow = (it, ii) => {
    const e = ex(it.exerciseId);
    const open = st.open === it.id;
    const f = (k, v, mode = 'numeric', ph = '') => `<input data-bind="pitem" data-ii="${ii}" data-f="${k}" inputmode="${mode}" value="${v}" placeholder="${ph}">`;
    const weighted = e?.type === 'weight_reps';
    return `<section class="card ritem" style="--cat:${cat(e).color}">
      <div class="rihead" data-act="pgopen" data-id="${it.id}"><div class="grow col"><b>${esc(e?.name || 'Deleted exercise')}</b><span class="muted small">${it.sets}×${it.rule === 'double' ? `${it.reps}–${it.repMax || it.reps}` : it.reps || '—'} · ${ruleShort(it)}</span></div>${icon(open ? 'up' : 'down')}</div>
      ${open ? `<div class="iedit">
        <div class="row3"><div><label class="lab">Sets</label>${f('sets', it.sets)}</div>
          <div><label class="lab">${it.rule === 'double' ? 'Reps from' : 'Reps'}</label>${f('reps', it.reps || '')}</div>
          ${it.rule === 'double' ? `<div><label class="lab">to</label>${f('repMax', it.repMax || '')}</div>` : '<div></div>'}</div>
        ${weighted ? `<label class="lab">Progression</label><select data-bind="pitem" data-ii="${ii}" data-f="rule">${Object.entries(RULE_LABEL).map(([k, l]) => `<option value="${k}" ${it.rule === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        ${it.rule !== 'none' ? `<div class="row3"><div><label class="lab">Add (${u})</label>${f('inc', it.inc ? W(it.inc) : '', 'decimal', W(P.stepKg({ ...it, inc: 0 })))}</div>
          <div><label class="lab">Misses before reset</label>${f('failLimit', it.failLimit || '', 'numeric', 'never')}</div>
          <div><label class="lab">Reset by %</label>${f('deloadPct', it.failLimit ? Math.round((it.deloadPct ?? 0.1) * 100) : '', 'numeric', '10')}</div></div>` : ''}
        <label class="lab">Starting weight (${u}) <span class="muted small">blank = what you last lifted</span></label>${f('startKg', it.startKg ? W(it.startKg) : '', 'decimal')}` : ''}
        <label class="lab">Note for this exercise <span class="muted small">shown while you log it</span></label>
        <textarea data-bind="pitem" data-ii="${ii}" data-f="note" rows="2" placeholder="e.g. 2-second pause, belt on last set">${esc(it.note || '')}</textarea>
        <div class="btns"><button data-act="pgmove" data-ii="${ii}" data-d="-1">${icon('up')}</button><button data-act="pgmove" data-ii="${ii}" data-d="1">${icon('down')}</button><button class="danger" data-act="pgdelitem" data-ii="${ii}">Remove</button></div>
      </div>` : ''}
    </section>`;
  };
  return `${sheetHead(st.id ? 'Edit program' : 'New program')}
    <div class="scroll form">
      <label class="lab">Name</label><input data-bind="pg" data-f="name" value="${esc(d.name)}" placeholder="e.g. Strength block, Upper/Lower">
      <label class="lab">About this program</label><textarea data-bind="pg" data-f="notes" rows="3" placeholder="Goal, how to warm up, what to do when you miss…">${esc(d.notes || '')}</textarea>
      <div class="row3"><div><label class="lab">Weeks</label><input data-bind="pg" data-f="weeks" inputmode="numeric" value="${d.weeks || ''}" placeholder="repeat"></div>
        <div><label class="lab">Deload weeks</label><input data-bind="pg" data-f="deloadWeeks" value="${(d.deloadWeeks || []).join(', ')}" placeholder="e.g. 4, 8"></div>
        <div><label class="lab">Deload −%</label><input data-bind="pg" data-f="deloadPct" inputmode="numeric" value="${Math.round((d.deloadPct ?? 0.2) * 100)}"></div></div>
      <h2>Training days</h2>
      <div class="chips">${d.days.map((x, i) => `<button class="chip ${i === st.di ? 'on' : ''}" data-act="pgday" data-i="${i}">${esc(x.name || `Day ${i + 1}`)}</button>`).join('')}<button class="chip ghost" data-act="pgaddday">+ Day</button></div>
      <div class="card dayedit">
        <label class="lab">Day name</label><input data-bind="pday" data-f="name" value="${esc(day.name)}">
        <label class="lab">Day notes</label><input data-bind="pday" data-f="notes" value="${esc(day.notes || '')}" placeholder="Optional">
        ${d.days.length > 1 ? `<button class="chip ghost" data-act="pgdelday">Remove this day</button>` : ''}
      </div>
      ${day.items.map(itemRow).join('')}
      <button class="wide" data-act="pgaddex">+ Add exercise to ${esc(day.name || 'this day')}</button>
      <div class="btns"><button class="primary" data-act="saveprog">Save program</button></div>
    </div>`;
}

// ---- body tracker
function sheetBody(st) {
  const measures = [...S.data.measures].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  if (!st.mid || !S.get('measures', st.mid)) st.mid = measures[0]?.id;
  const m = S.get('measures', st.mid);
  const isW = m?.unit === 'weight';
  const recs = S.data.records.filter((r) => r.measureId === st.mid).sort((a, b) => (a.date < b.date ? 1 : -1));
  const show = (v) => (isW ? W(v) : C.num(v, 2));
  const u = isW ? unit() : m?.unit || '';
  const pts = [...recs].reverse().map((r) => ({ date: r.date, y: isW ? C.toUnit(r.value, unit()) : r.value }));
  return `${sheetHead('Body tracker')}
    <div class="chips pad">${measures.map((x) => `<button class="chip ${x.id === st.mid ? 'on' : ''}" data-act="bodym" data-id="${x.id}">${esc(x.name)}</button>`).join('')}<button class="chip ghost" data-act="addmeasure">+ Measure</button></div>
    <div class="scroll">
      ${m ? `<div class="card entry">
        <label class="lab">${esc(m.name)}${u ? ` (${esc(u)})` : ''}</label>
        <div class="row2"><input id="b-val" inputmode="decimal" placeholder="${recs[0] ? show(recs[0].value) : ''}"><input id="b-date" type="date" value="${ui.date}"></div>
        <div class="btns"><button class="primary" data-act="savebody">Save</button>${!['bodyweight', 'bodyfat'].includes(m.id) ? '<button class="danger" data-act="delmeasure">Delete measure</button>' : ''}</div></div>
        <div class="card chartcard">${lineChart(pts, { fmt: (v) => C.num(v, 1) })}<div class="readout" id="readout">Tap a point for its value</div></div>
        ${recs.map((r) => `<div class="card brow"><span>${shortDate(r.date)}</span><b>${show(r.value)} ${esc(u)}</b><button class="icon sm" data-act="delrec" data-id="${r.id}" aria-label="Delete">${icon('x')}</button></div>`).join('')}` : ''}
    </div>`;
}

// ---- plate calculator
function sheetPlates(st) {
  const u = unit();
  const plates = S.settings.plates[u] || [];
  st.bar ??= C.num(C.toUnit(S.settings.bar, u), 2);
  st.target ??= '';
  const t = parseFloat(st.target);
  let result = '';
  if (t > 0) {
    const r = C.platesPerSide(t, parseFloat(st.bar) || 0, plates);
    const max = Math.max(...plates, 1);
    const colors = PALETTE;
    result = r.plates.length || r.ok
      ? `<div class="barviz"><div class="sleeve"></div>${r.plates.map((p) => `<div class="plate" style="height:${40 + (p / max) * 90}px;background:${colors[plates.indexOf(p) % colors.length]}">${C.num(p, 2)}</div>`).join('')}</div>
        <p class="center"><b>Each side:</b> ${r.plates.length ? r.plates.map((p) => C.num(p, 2)).join(' + ') : 'nothing — just the bar'}</p>
        ${r.ok ? '' : `<p class="center warn">${C.num(Math.abs(r.remainder), 2)} ${u} short of the target with these plates.</p>`}`
      : `<p class="center warn">That's lighter than the bar.</p>`;
  }
  return `${sheetHead('Plate calculator')}
    <div class="scroll form">
      <label class="lab">Target weight (${u})</label><input id="pl-t" data-bind="pl" data-f="target" inputmode="decimal" value="${esc(st.target)}" placeholder="e.g. ${u === 'kg' ? 100 : 225}">
      <label class="lab">Bar (${u})</label><input id="pl-b" data-bind="pl" data-f="bar" inputmode="decimal" value="${esc(st.bar)}">
      <div id="pl-out">${result}</div>
      <p class="muted small">Plates available: ${plates.map((p) => C.num(p, 2)).join(', ')} ${u}. Change them in Settings.</p>
    </div>`;
}

// ---- 1RM calculator
function sheet1RM(st) {
  st.w ??= ''; st.r ??= '';
  const w = parseFloat(st.w), r = parseInt(st.r, 10);
  let out = '';
  if (w > 0 && r > 0) {
    const est = r === 1 ? w : (C.e1rm(w, r) + (C.brzycki(w, r) || C.e1rm(w, r))) / 2;
    const rows = [100, 95, 90, 85, 80, 75, 70, 65, 60, 55, 50].map((p) => `<tr><td>${p}%</td><td><b>${C.num(est * p / 100, 1)}</b></td><td class="muted">~${C.repsAtPercent(p / 100)} reps</td></tr>`).join('');
    out = `<div class="big1rm"><b>${C.num(est, 1)}</b> ${unit()}<span class="muted small">estimated one-rep max</span></div>
      <table class="rmtable"><tbody>${rows}</tbody></table><p class="muted small">Average of the Epley and Brzycki formulas. Estimates get rougher past about 10 reps.</p>`;
  }
  return `${sheetHead('1RM calculator')}
    <div class="scroll form">
      <div class="row2"><div><label class="lab">Weight (${unit()})</label><input data-bind="rm" data-f="w" inputmode="decimal" value="${esc(st.w)}"></div>
      <div><label class="lab">Reps</label><input data-bind="rm" data-f="r" inputmode="numeric" value="${esc(st.r)}"></div></div>
      <div id="rm-out">${out}</div>
    </div>`;
}

// ---- exercise library
function sheetLibrary() {
  const cats = [...S.data.categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return `${sheetHead('Exercises', '<button class="chip" data-act="newex">+ New</button>')}
    <div class="scroll">
      ${cats.map((c) => `<h2 class="cathead"><span class="dot" style="background:${c.color}"></span>${esc(c.name)}
        <button class="icon sm" data-act="editcat" data-id="${c.id}" aria-label="Edit category">${icon('edit')}</button></h2>
        ${S.data.exercises.filter((e) => e.categoryId === c.id).sort((a, b) => a.name.localeCompare(b.name)).map((e) => `<button class="pickrow" data-act="editexid" data-id="${e.id}" style="--cat:${c.color}"><span>${esc(e.name)}</span><span class="muted small">${setsFor(e.id).length || ''}</span></button>`).join('')}`).join('')}
      <button class="wide" data-act="newcat">+ New category</button>
    </div>`;
}

// ---- import / export
function sheetImport(st) {
  return `${sheetHead('Import from FitNotes')}
    <div class="scroll form">
      <p>Bring your FitNotes history into AFS Lift. Either file works:</p>
      <ol class="steps">
        <li><b>Backup file (best)</b>: in FitNotes go to <i>Settings → Backup → Back up now</i> (or share the backup to your phone), then pick that file here. Brings workouts, routines, body weight, measurements and workout notes.</li>
        <li><b>CSV export</b>: in FitNotes go to <i>Settings → Spreadsheet export</i> and export workouts. Brings workouts only.</li>
      </ol>
      <label class="lab">If you already have data here</label>
      <label class="check"><input type="radio" name="imode" value="merge" ${st.mode !== 'replace' ? 'checked' : ''}> Merge (skips anything already imported)</label>
      <label class="check"><input type="radio" name="imode" value="replace" ${st.mode === 'replace' ? 'checked' : ''}> Replace my logged workouts</label>
      <label class="filebtn primary">Choose file<input type="file" id="imp-file" hidden></label>
      <div id="imp-out">${st.result || ''}</div>
    </div>`;
}
function sheetExport() {
  return `${sheetHead('Export & backup')}
    <div class="scroll form">
      <button class="card listbtn" data-act="expcsv"><b>Export workouts as CSV</b><span class="muted small">Open in Excel or Google Sheets</span></button>
      <button class="card listbtn" data-act="expjson"><b>Full backup</b><span class="muted small">Everything: workouts, exercises, programs, body data, settings. Keep it somewhere safe.</span></button>
      <label class="card listbtn filebtn"><b>Restore a backup</b><span class="muted small">Replaces everything on this phone with the backup</span><input type="file" id="restore-file" accept=".json,application/json" hidden></label>
      <p class="muted small">${S.data.sets.length} sets · ${S.data.exercises.length} exercises · ${S.data.programs.length} programs stored on this phone.</p>
    </div>`;
}

// ---- settings
function sheetSettings() {
  const s = S.settings;
  const sel = (id, opts, val) => `<select id="${id}" data-setting>${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  return `${sheetHead('Settings')}
    <div class="scroll form">
      <label class="lab">Weight unit</label>${sel('st-unit', [['kg', 'Kilograms (kg)'], ['lb', 'Pounds (lb)']], s.unit)}
      <label class="lab">Distance unit</label>${sel('st-dunit', [['km', 'Kilometres'], ['mi', 'Miles'], ['m', 'Metres']], s.distUnit)}
      <label class="lab">Default rest (seconds)</label><input id="st-rest" data-setting inputmode="numeric" value="${s.rest}">
      <label class="check"><input type="checkbox" id="st-auto" data-setting ${s.autoTimer ? 'checked' : ''}> Start the rest timer when I save a set</label>
      <label class="lab">Bar weight (${s.unit})</label><input id="st-bar" data-setting inputmode="decimal" value="${C.num(C.toUnit(s.bar, s.unit), 2)}">
      <label class="lab">Plates I have (${s.unit}, comma separated)</label><input id="st-plates" data-setting value="${(s.plates[s.unit] || []).join(', ')}">
      <label class="lab">Effort per set</label>${sel('st-effort', [['rpe', 'RPE (6–10)'], ['rir', 'Reps in reserve'], ['off', 'Off']], s.effort)}
      <label class="lab">Week starts on</label>${sel('st-week', [[0, 'Sunday'], [1, 'Monday']], s.weekStart)}
      <p class="muted small">Weights are stored in kilograms, so switching units never loses precision.</p>
    </div>`;
}
function sheetAbout(st) {
  st.after = async (layer) => {
    if (st.build) return;
    st.build = await currentBuild();
    const el = $('#ab-ver', layer);
    if (el) el.textContent = st.build.build ? `Version ${st.build.version} (build ${st.build.build})` : 'Running in a browser';
  };
  return `${sheetHead('About')}
    <div class="scroll form center">
      <div class="logo">${appGlyph()}</div>
      <h2>AFS Lift</h2>
      <p class="muted" id="ab-ver">${st.build ? `Version ${st.build.version} (build ${st.build.build})` : '…'}</p>
      <p>A personal workout log. Your data stays on this phone unless you export it.</p>
      <button class="wide" data-act="checkupdate">Check for updates</button>
      <div id="ab-upd"></div>
      <p class="muted small">Updates also arrive through Obtainium. An independent app, not affiliated with FitNotes.</p>
    </div>`;
}
function appGlyph() {
  return `<svg viewBox="0 0 64 64" width="72" height="72"><rect width="64" height="64" rx="14" fill="#000"/><rect x="8" y="29" width="48" height="6" rx="2" fill="#fff"/><rect x="14" y="18" width="7" height="28" rx="2" fill="#fff"/><rect x="43" y="18" width="7" height="28" rx="2" fill="#fff"/><rect x="22" y="22" width="5" height="20" rx="2" fill="#ff6b2c"/><rect x="37" y="22" width="5" height="20" rx="2" fill="#ff6b2c"/></svg>`;
}

// ---- workout note / date jump
function sheetNote(st) {
  const n = S.get('notes', st.date);
  return `${sheetHead('Workout note')}
    <div class="scroll form"><p class="muted">${dateLabel(st.date, true)}${dateLabel(st.date).includes(',') ? '' : `, ${shortDate(st.date)}`}</p>
      <textarea id="note-text" rows="8" placeholder="How did it feel? Sleep, energy, anything worth remembering.">${esc(n?.text || '')}</textarea>
      <div class="btns"><button class="primary" data-act="savenote">Save</button>${n ? '<button class="danger" data-act="delnote">Delete</button>' : ''}</div></div>`;
}
function sheetDatePick() {
  return `${sheetHead('Go to date')}
    <div class="scroll form"><input id="dp" type="date" value="${ui.date}"><div class="btns"><button class="primary" data-act="godate">Go</button><button data-act="today">Today</button></div></div>`;
}

// ---------------------------------------------------------------- actions
const A = {};

A.tab = (d) => { ui.tab = d.tab; ui.stack = []; render(); $('#main .scroll')?.scrollTo(0, 0); };
A.day = (d) => { ui.date = C.addDays(ui.date, Number(d.d)); render(); };
A.today = () => { ui.date = today(); ui.stack = []; ui.tab = 'log'; render(); };
A.pickdate = () => push({ type: 'datepick' });
A.godate = () => { const v = $('#dp').value; if (v) { ui.date = v; ui.stack = []; ui.tab = 'log'; render(); } };
A.month = (d) => { const [y, m] = ui.month.split('-').map(Number); const dt = new Date(y, m - 1 + Number(d.d), 1); ui.month = C.isoDate(dt).slice(0, 7); render(); };
A.calday = (d) => { ui.date = d.date; ui.tab = 'log'; render(); };
A.back = () => pop();
A.open = (d) => push({ type: d.sheet });
A.note = () => push({ type: 'note', date: ui.date });
A.savenote = async () => {
  const st = top();
  const text = $('#note-text').value.trim();
  if (text) await S.put('notes', { id: st.date, text }); else await S.del('notes', st.date);
  pop();
};
A.delnote = async () => { await S.del('notes', top().date); pop(); };

A.add = () => push({ type: 'picker', purpose: 'log' });
A.pickcat = (d) => { top().cat = d.id; top().q = ''; renderLayer(); };
A.pick = (d) => {
  const st = top();
  if (st.purpose === 'program') {
    ui.stack.pop();
    const ed = top();
    const item = P.newItem(d.id);
    const e = ex(d.id);
    if (e?.type !== 'weight_reps') { item.rule = 'none'; item.reps = e?.type === 'reps' ? 10 : 0; }
    ed.draft.days[ed.di].items.push(item);
    ed.open = item.id;
    renderLayer();
  } else if (st.purpose === 'progress') {
    ui.prog.exId = d.id; ui.prog.metric = null; pop();
  } else {
    ui.stack.pop();
    push({ type: 'exercise', exId: d.id, date: ui.date });
  }
};
A.newex = (d) => {
  const st = top();
  push({ type: 'exedit', name: d.name || '', catId: st?.cat, returnTo: st?.type === 'picker' ? st.purpose : null });
};
A.openex = (d) => push({ type: 'exercise', exId: d.id, date: d.date || ui.date });
A.gotodate = (d) => { ui.date = d.date; ui.stack = []; ui.tab = 'log'; render(); };
A.extab = (d) => { top().tab = d.t; top().sel = null; renderLayer(); };
A.morehist = () => { top().histLimit = (top().histLimit || 30) + 30; renderLayer(); };
A.metric = (d) => { const st = top()?.type === 'exercise' ? top().graph : ui.prog; st.metric = d.m; top()?.type === 'exercise' ? renderLayer() : render(); };
A.range = (d) => { const st = top()?.type === 'exercise' ? top().graph : ui.prog; st.range = d.r; top()?.type === 'exercise' ? renderLayer() : render(); };
A.chartpt = (d) => { const [date, v] = d.tip.split('|'); const r = $(top() ? '#layer #readout' : '#main #readout'); if (r) r.textContent = `${shortDate(date)}: ${v}`; };
A.progpick = () => push({ type: 'picker', purpose: 'progress' });
A.mv = (d) => { ui.mv = d.v; render(); };

A.step = (d) => {
  const inp = $('#' + d.f);
  const e = ex(top().exId);
  let step = 1;
  if (d.f === 'in-w') step = e.increment ? C.toUnit(e.increment, unit()) : unit() === 'lb' ? 5 : 2.5;
  if (d.f === 'in-d') step = dUnit() === 'm' ? 100 : 0.1;
  const v = Math.max(0, (parseFloat(inp.value) || 0) + step * Number(d.d));
  inp.value = C.num(v, 2);
  tap();
};
A.clearset = () => { top().effort = 0; document.querySelectorAll('.effort button').forEach((b) => b.classList.remove('on')); for (const id of ['in-w', 'in-r', 'in-d', 'in-h', 'in-m', 'in-s', 'in-note']) { const el = $('#' + id); if (el) el.value = ''; } };
A.selset = (d) => { const st = top(); st.sel = st.sel === d.id ? null : d.id; st.effort = undefined; renderLayer(); };
A.unsel = () => { top().sel = null; top().effort = undefined; renderLayer(); };
A.effort = (d, el) => {
  const st = top();
  const v = Number(d.v);
  st.effort = st.effort === v ? 0 : v;
  el.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) === st.effort));
  tap();
};

function readEntry(e) {
  const v = (id) => parseFloat($('#' + id)?.value) || 0;
  const vals = { kg: 0, reps: 0, dist: 0, secs: 0, note: ($('#in-note')?.value || '').trim(), rpe: top().effort || 0 };
  if ($('#in-w')) vals.kg = C.fromUnit(v('in-w'), unit());
  if ($('#in-r')) vals.reps = Math.round(v('in-r'));
  if ($('#in-d')) vals.dist = C.toMetres(v('in-d'), dUnit());
  if ($('#in-m')) vals.secs = Math.round(v('in-h') * 3600 + v('in-m') * 60 + v('in-s'));
  if (e.type === 'weight_reps' && !(vals.reps > 0)) return [null, 'Enter the reps.'];
  if (e.type === 'reps' && !(vals.reps > 0)) return [null, 'Enter the reps.'];
  if (e.type === 'distance_time' && !(vals.dist > 0) && !(vals.secs > 0)) return [null, 'Enter a distance or time.'];
  if (e.type === 'time' && !(vals.secs > 0)) return [null, 'Enter a time.'];
  return [vals, null];
}

A.saveset = async () => {
  const st = top();
  const e = ex(st.exId);
  const [vals, err] = readEntry(e);
  if (err) return toast(err);
  let set;
  const sel = st.sel && S.get('sets', st.sel);
  if (sel) set = { ...sel, ...vals, done: true };
  else {
    const planned = setsOn(st.date, e.id).find((s) => !C.isDone(s));
    set = planned ? { ...planned, ...vals, done: true } : { id: S.uid(), date: st.date, exerciseId: e.id, ...vals, t: Date.now(), done: true };
  }
  const wasEdit = sel && C.isDone(sel);
  await S.put('sets', set);
  st.sel = null;
  st.effort = undefined;
  if (!wasEdit && S.settings.autoTimer) Timer.start(e.rest || S.settings.rest);
  toast(prsFor(e.id).has(set.id) ? 'New PR! Saved.' : wasEdit ? 'Updated' : 'Saved');
  renderLayer();
};
A.delset = async () => {
  const st = top();
  await S.del('sets', st.sel);
  st.sel = null;
  renderLayer();
};
A.checkset = async (d) => {
  const s = S.get('sets', d.id);
  const e = ex(s.exerciseId);
  if ((e.type === 'weight_reps' || e.type === 'reps') && !(s.reps > 0)) return push({ type: 'exercise', exId: s.exerciseId, date: s.date, sel: s.id });
  await S.put('sets', { ...s, done: true });
  if (S.settings.autoTimer) Timer.start(e.rest || S.settings.rest);
  render();
};
A.usesuggest = (d) => {
  const w = $('#in-w'), r = $('#in-r');
  if (w) w.value = C.fmtW(Number(d.kg), unit());
  if (r) r.value = d.reps;
  tap();
};
A.manualtimer = () => { const e = ex(top().exId); Timer.start(e.rest || S.settings.rest); };
A.repeat = async () => {
  const from = lastWorkoutBefore(ui.date);
  const src = setsOn(from).filter(C.isDone);
  const base = Date.now();
  await S.putMany('sets', src.map((s, i) => ({ ...s, id: S.uid() + i, date: ui.date, done: false, note: '', t: base + i })));
  toast(`Copied ${src.length} sets as planned. Tap each to log it.`);
  render();
};

// exercise edit
A.editex = () => push({ type: 'exedit', exId: top().exId });
A.editexid = (d) => push({ type: 'exedit', exId: d.id });
A.saveex = async () => {
  const st = top();
  const name = $('#ee-name').value.trim();
  if (!name) return toast('Give it a name.');
  const dupe = S.data.exercises.find((e) => e.name.toLowerCase() === name.toLowerCase() && e.id !== st.exId);
  if (dupe) return toast('An exercise with that name already exists.');
  let catId = $('#ee-cat').value;
  if (catId === '__new') {
    const n = await promptBox('New category name');
    if (!n?.trim()) return;
    catId = (await ensureCategory(n)).id;
  }
  const inc = parseFloat($('#ee-inc').value);
  const rest = parseInt($('#ee-rest').value, 10);
  const base = st.exId ? ex(st.exId) : { id: S.uid() };
  const obj = { ...base, name, categoryId: catId, type: $('#ee-type').value, increment: inc > 0 ? C.fromUnit(inc, unit()) : 0, rest: rest > 0 ? rest : 0, notes: $('#ee-notes').value.trim(), fav: $('#ee-fav').checked };
  await S.put('exercises', obj);
  ui.stack.pop();
  if (!st.exId && st.returnTo) {
    const picker = top();
    if (picker?.type === 'picker') A.pick({ id: obj.id });
    else renderLayer();
  } else render();
};
A.delex = async (d) => {
  const st = top();
  const n = Number(d.count);
  const ok = await confirmBox(n ? `Delete this exercise and its ${n} logged sets? This can't be undone.` : 'Delete this exercise?', 'Delete', true);
  if (!ok) return;
  await S.delMany('sets', setsFor(st.exId).map((s) => s.id));
  for (const p of S.data.programs) if (p.days.some((d) => d.items.some((it) => it.exerciseId === st.exId))) await S.put('programs', { ...p, days: p.days.map((d) => ({ ...d, items: d.items.filter((it) => it.exerciseId !== st.exId) })) });
  await S.del('exercises', st.exId);
  ui.stack = ui.stack.filter((x) => x.exId !== st.exId);
  render();
};
A.newcat = async () => { const n = await promptBox('New category name'); if (n?.trim()) { await ensureCategory(n); renderLayer(); } };
A.editcat = async (d) => {
  const c = S.get('categories', d.id);
  const n = await promptBox('Rename category (clear the name to delete it)', c.name);
  if (n === null) return;
  if (!n.trim()) {
    if (S.data.exercises.some((e) => e.categoryId === c.id)) return toast('Move or delete its exercises first.');
    await S.del('categories', c.id);
  } else await S.put('categories', { ...c, name: n.trim() });
  renderLayer();
};

// programs
A.newprog = () => push({ type: 'progedit', draft: P.newProgram(), di: 0 });
A.openprog = (d) => push({ type: 'program', id: d.id });
A.progtab = (d) => { top().tab = d.t; renderLayer(); };
A.editprog = (d) => push({ type: 'progedit', id: d.id, draft: structuredClone(S.get('programs', d.id)), di: 0 });
A.pgday = (d) => { top().di = Number(d.i); top().open = null; renderLayer(); };
A.pgaddday = () => { const st = top(); st.draft.days.push({ id: S.uid(), name: `Day ${st.draft.days.length + 1}`, notes: '', items: [] }); st.di = st.draft.days.length - 1; renderLayer(); };
A.pgdelday = async () => {
  const st = top();
  if (st.draft.days[st.di].items.length && !(await confirmBox('Remove this day and its exercises from the program?', 'Remove', true))) return;
  st.draft.days.splice(st.di, 1);
  st.di = 0;
  renderLayer();
};
A.pgaddex = () => push({ type: 'picker', purpose: 'program' });
A.pgopen = (d) => { const st = top(); st.open = st.open === d.id ? null : d.id; renderLayer(); };
A.pgmove = (d) => {
  const st = top();
  const items = st.draft.days[st.di].items;
  const i = Number(d.ii), j = i + Number(d.d);
  if (j < 0 || j >= items.length) return;
  [items[i], items[j]] = [items[j], items[i]];
  renderLayer();
};
A.pgdelitem = (d) => { const st = top(); st.draft.days[st.di].items.splice(Number(d.ii), 1); renderLayer(); };
A.saveprog = async () => {
  const st = top();
  const d = st.draft;
  if (!d.name.trim()) return toast('Name the program.');
  if (!d.days.some((x) => x.items.length)) return toast('Add at least one exercise.');
  d.days = d.days.filter((x) => x.items.length || d.days.length === 1);
  await S.put('programs', { ...d, name: d.name.trim() });
  ui.stack.pop();
  if (!st.id) push({ type: 'program', id: d.id });
  else render();
};
A.delprog = async (d) => {
  if (!(await confirmBox('Delete this program? Workouts you logged with it stay in your log.', 'Delete', true))) return;
  await S.del('programs', d.id);
  pop();
};
A.dupprog = async (d) => {
  const p = structuredClone(S.get('programs', d.id));
  p.id = S.uid();
  p.name += ' (copy)';
  p.run = null;
  p.history = [];
  for (const day of p.days) { day.id = S.uid(); for (const it of day.items) it.id = S.uid(); }
  await S.put('programs', p);
  ui.stack.pop();
  push({ type: 'program', id: p.id });
};
A.startprog = async (d) => {
  const p = S.get('programs', d.id);
  const other = P.active();
  if (other && other.id !== p.id) {
    if (!(await confirmBox(`Starting this ends ${esc(other.name)}. Its workouts stay in its history.`, 'Start', false))) return;
    await P.endRun(other, today());
  }
  await P.startRun(p, ui.date);
  toast(`${p.name} started`);
  renderLayer();
};
A.endprog = async (d) => {
  const p = S.get('programs', d.id);
  const st = P.status(p);
  if (!st.finished && !(await confirmBox('End this program now? Your logged workouts stay, and you can run it again later.', 'End program', true))) return;
  // drop planned sets that were never logged
  await S.delMany('sets', P.runSets(p).filter((s) => !C.isDone(s)).map((s) => s.id));
  await P.endRun(S.get('programs', d.id), today());
  toast('Program finished');
  render();
};
A.startday = async (d) => {
  const p = S.get('programs', d.id);
  const st = P.status(p);
  if (!st.next) return;
  if (st.next.pending) {
    ui.date = st.next.pending.date;
  } else {
    await P.startSession(p, st.next.wk, st.next.dy, ui.date);
  }
  ui.tab = 'log';
  ui.stack = [];
  const day = p.days[st.next.dy];
  toast(`${day.name} loaded. Tap a set when it's done.`);
  render();
};
A.skipday = async (d) => {
  const p = S.get('programs', d.id);
  const st = P.status(p);
  if (!st.next) return;
  if (!(await confirmBox(`Skip ${esc(p.days[st.next.dy].name)} (week ${st.next.wk})? Progression won't move for it.`, 'Skip'))) return;
  if (st.next.pending) await S.delMany('sets', st.next.pending.sets.filter((s) => !C.isDone(s)).map((s) => s.id));
  await P.skip(S.get('programs', d.id), st.next.wk, st.next.dy);
  render();
};

// body
A.bodym = (d) => { top().mid = d.id; renderLayer(); };
A.savebody = async () => {
  const st = top();
  const m = S.get('measures', st.mid);
  const v = parseFloat($('#b-val').value);
  const date = $('#b-date').value || today();
  if (!(v > 0)) return toast('Enter a value.');
  const value = m.unit === 'weight' ? C.fromUnit(v, unit()) : v;
  const existing = S.data.records.find((r) => r.measureId === m.id && r.date === date);
  await S.put('records', { id: existing?.id || S.uid(), measureId: m.id, date, value, note: '' });
  toast('Saved');
  renderLayer();
};
A.delrec = async (d) => { await S.del('records', d.id); renderLayer(); };
A.addmeasure = async () => {
  const name = await promptBox('Measurement name (e.g. Waist)');
  if (!name?.trim()) return;
  const u = await promptBox('Unit (e.g. cm, in)', 'cm');
  if (u === null) return;
  const m = { id: S.uid(), name: name.trim(), unit: u.trim(), order: S.data.measures.length };
  await S.put('measures', m);
  top().mid = m.id;
  renderLayer();
};
A.delmeasure = async () => {
  const st = top();
  if (!(await confirmBox('Delete this measurement and all its entries?', 'Delete', true))) return;
  await S.delMany('records', S.data.records.filter((r) => r.measureId === st.mid).map((r) => r.id));
  await S.del('measures', st.mid);
  st.mid = null;
  renderLayer();
};

// export
A.expcsv = async () => {
  const head = ['Date', 'Exercise', 'Category', `Weight (${unit()})`, 'Reps', 'Distance', 'Distance Unit', 'Time', 'RPE', 'Note'];
  const lines = [head.join(',')];
  for (const s of [...S.data.sets].filter(C.isDone).sort(C.setOrder)) {
    const e = ex(s.exerciseId);
    lines.push([s.date, e?.name, cat(e).name, s.kg ? W(s.kg) : '', s.reps || '', s.dist ? C.num(C.fromMetres(s.dist, dUnit()), 3) : '', s.dist ? dUnit() : '', s.secs ? C.fmtDuration(s.secs) : '', s.rpe || '', s.note].map(C.csvCell).join(','));
  }
  try { await shareFile(`afs-lift-workouts-${today()}.csv`, lines.join('\n'), 'text/csv'); } catch (e) { toast('Export cancelled'); }
};
A.expjson = async () => {
  try { await shareFile(`afs-lift-backup-${today()}.json`, JSON.stringify(S.snapshot()), 'application/json'); } catch { toast('Backup cancelled'); }
};
A.checkupdate = async () => {
  const out = $('#ab-upd');
  out.innerHTML = '<p class="muted">Checking…</p>';
  try {
    const r = await checkForUpdate();
    out.innerHTML = r.available ? `<p>Build ${r.latest} is out (you have ${r.current}).</p><button class="primary wide" data-act="install" data-url="${esc(r.url)}">Download update</button>` : `<p class="muted">${r.reason ? esc(r.reason) : "You're on the latest build."}</p>`;
  } catch {
    out.innerHTML = '<p class="muted">Couldn\'t reach GitHub.</p>';
  }
};
A.install = (d) => installUpdate(d.url);

// ---------------------------------------------------------------- events
document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  const fn = A[el.dataset.act];
  if (fn) { ev.preventDefault(); ev.stopPropagation(); fn(el.dataset, el); }
});

document.addEventListener('input', (ev) => {
  const el = ev.target;
  const st = top();
  if (el.id === 'pick-q' && st?.type === 'picker') {
    st.q = el.value;
    $('#pick-list').innerHTML = pickerList(st);
    return;
  }
  if (el.dataset.bind && st) {
    const b = el.dataset.bind;
    if (b === 'name' || b === 'notes') st.draft[b] = el.value;
    else if (b === 'set') {
      const s = st.draft.items[el.dataset.ri].sets[el.dataset.si];
      const v = el.value;
      if (el.dataset.f === 'kg') s.kg = C.fromUnit(parseFloat(v) || 0, unit());
      if (el.dataset.f === 'reps') s.reps = parseInt(v, 10) || 0;
      if (el.dataset.f === 'dist') s.dist = C.toMetres(parseFloat(v) || 0, dUnit());
      if (el.dataset.f === 'secs') s.secs = C.parseDuration(v);
    } else if (b === 'pg') {
      const f = el.dataset.f;
      if (f === 'name' || f === 'notes') st.draft[f] = el.value;
      if (f === 'weeks') st.draft.weeks = Math.max(0, parseInt(el.value, 10) || 0);
      if (f === 'deloadWeeks') st.draft.deloadWeeks = el.value.split(/[,\s]+/).map(Number).filter((n) => n > 0);
      if (f === 'deloadPct') st.draft.deloadPct = Math.min(90, Math.max(0, parseFloat(el.value) || 0)) / 100;
    } else if (b === 'pday') {
      st.draft.days[st.di][el.dataset.f] = el.value;
    } else if (b === 'pitem') {
      const it = st.draft.days[st.di].items[el.dataset.ii];
      const f = el.dataset.f;
      const v = el.value;
      if (f === 'sets') it.sets = Math.max(1, parseInt(v, 10) || 1);
      if (f === 'reps') it.reps = parseInt(v, 10) || 0;
      if (f === 'repMax') it.repMax = parseInt(v, 10) || 0;
      if (f === 'inc') it.inc = parseFloat(v) > 0 ? C.fromUnit(parseFloat(v), unit()) : 0;
      if (f === 'failLimit') it.failLimit = parseInt(v, 10) || 0;
      if (f === 'deloadPct') it.deloadPct = (parseFloat(v) || 10) / 100;
      if (f === 'startKg') it.startKg = parseFloat(v) > 0 ? C.fromUnit(parseFloat(v), unit()) : 0;
      if (f === 'note') it.note = v;
      if (f === 'rule') { it.rule = v; if (v === 'double' && !(it.repMax > it.reps)) { it.reps = it.reps || 8; it.repMax = Math.max(it.reps + 4, 12); } renderLayer(); }
    } else if (b === 'pl') {
      st[el.dataset.f] = el.value;
      const tmp = document.createElement('div');
      tmp.innerHTML = sheetPlates(st);
      $('#pl-out').innerHTML = $('#pl-out', tmp).innerHTML;
    } else if (b === 'rm') {
      st[el.dataset.f] = el.value;
      const tmp = document.createElement('div');
      tmp.innerHTML = sheet1RM(st);
      $('#rm-out').innerHTML = $('#rm-out', tmp).innerHTML;
    }
  }
});

document.addEventListener('change', async (ev) => {
  const el = ev.target;
  if (el.name === 'imode') top().mode = el.value;
  if (el.id === 'ex-note') {
    const st = top();
    const id = `${st.date}|${st.exId}`;
    const text = el.value.trim();
    if (text) await S.put('notes', { id, text }); else if (S.get('notes', id)) await S.del('notes', id);
    toast('Note saved');
  }
  if (el.id === 'imp-file' && el.files[0]) {
    const st = top();
    const file = el.files[0];
    el.value = '';
    if (st.mode === 'replace' && !(await confirmBox('Replace your logged workouts with this file?', 'Replace', true))) return;
    $('#imp-out').innerHTML = '<p class="muted">Importing…</p>';
    try {
      const r = await importFile(file, st.mode || 'merge');
      st.result = `<div class="card ok"><b>Imported from ${esc(r.kind)}</b><p>${r.sets} sets${r.exercises ? `, ${r.exercises} new exercises` : ''}${r.routines ? `, ${r.routines} routines (now programs)` : ''}${r.body ? `, ${r.body} body entries` : ''}${r.notes ? `, ${r.notes} workout notes` : ''}.${r.skipped ? ` Skipped ${r.skipped} unreadable rows.` : ''}</p>
        ${r.cardio ? '<p class="muted small">Check one cardio entry: if distances look 1000× off, tell Claude and the importer gets adjusted.</p>' : ''}</div>`;
    } catch (e) {
      st.result = `<div class="card bad"><b>Import failed</b><p>${esc(e.message || e)}</p></div>`;
    }
    renderLayer();
  }
  if (el.id === 'restore-file' && el.files[0]) {
    const file = el.files[0];
    el.value = '';
    if (!(await confirmBox('Replace everything on this phone with this backup?', 'Restore', true))) return;
    try {
      await S.restore(JSON.parse(await file.text()));
      toast('Backup restored');
      ui.stack = [];
      render();
    } catch (e) {
      toast(e.message || 'That file could not be read.');
    }
  }
  if (el.dataset.setting !== undefined) {
    const s = S.settings;
    const oldUnit = s.unit;
    const patch = {};
    if (el.id === 'st-unit') patch.unit = el.value;
    if (el.id === 'st-dunit') patch.distUnit = el.value;
    if (el.id === 'st-rest') patch.rest = Math.max(5, parseInt(el.value, 10) || 90);
    if (el.id === 'st-auto') patch.autoTimer = el.checked;
    if (el.id === 'st-bar') patch.bar = C.fromUnit(parseFloat(el.value) || 0, oldUnit);
    if (el.id === 'st-week') patch.weekStart = Number(el.value);
    if (el.id === 'st-effort') patch.effort = el.value;
    if (el.id === 'st-plates') {
      const list = el.value.split(/[,\s]+/).map(Number).filter((n) => n > 0);
      patch.plates = { ...s.plates, [oldUnit]: list };
    }
    await S.saveSettings(patch);
    if (patch.unit) {
      // keep the bar sensible when switching units
      if (patch.unit === 'lb' && Math.abs(s.bar - 20) < 0.01) await S.saveSettings({ bar: 45 * C.KG_PER_LB });
      if (patch.unit === 'kg' && Math.abs(s.bar - 45 * C.KG_PER_LB) < 0.01) await S.saveSettings({ bar: 20 });
      renderLayer();
    }
  }
});

// ---------------------------------------------------------------- timer bar
function renderTimer(st) {
  const bar = $('#timerbar');
  if (st.finished) {
    bar.hidden = false;
    bar.className = 'done';
    bar.innerHTML = `<span>Rest over. Go.</span><button class="icon sm" data-act="timerclose">${icon('x')}</button>`;
    setTimeout(() => { if (!Timer.state().running) bar.hidden = true; }, 4000);
    return;
  }
  if (!st.running) { bar.hidden = true; return; }
  bar.hidden = false;
  bar.className = '';
  const pct = st.total ? (st.left / st.total) * 100 : 0;
  bar.innerHTML = `<i style="width:${pct}%"></i><span>Rest <b>${C.fmtDuration(st.left)}</b></span>
    <button data-act="timeradj" data-d="-15">−15</button><button data-act="timeradj" data-d="15">+15</button><button data-act="timerstop">Stop</button>`;
}
A.timeradj = (d) => Timer.adjust(Number(d.d));
A.timerstop = () => Timer.stop();
A.timerclose = () => ($('#timerbar').hidden = true);

// ---------------------------------------------------------------- back button
App.addListener('backButton', () => {
  if (document.querySelector('.modal')) return modal.close?.();
  if (ui.stack.length) return pop();
  if (ui.tab !== 'log') return A.tab({ tab: 'log' });
  App.minimizeApp();
}).catch(() => {});

App.addListener('appStateChange', ({ isActive }) => {
  if (isActive && ui.date !== today() && !ui.stack.length && ui.tab === 'log' && sessionStorage.getItem('lastToday') !== today()) {
    ui.date = today();
    render();
  }
  sessionStorage.setItem('lastToday', today());
}).catch(() => {});

// ---------------------------------------------------------------- boot
(async function boot() {
  try {
    await S.openStore();
    await seedIfEmpty();
  } catch (e) {
    document.body.innerHTML = `<p style="padding:24px;color:#fff">Storage failed to open: ${esc(e.message)}</p>`;
    return;
  }
  render();
  Timer.onTimer(renderTimer);
  if (isNative) document.body.classList.add('native');
})();

import './style.css';
import { App } from '@capacitor/app';
import * as S from './store.js';
import * as C from './calc.js';
import { lineChart } from './chart.js';
import * as Timer from './timer.js';
import { shareFile, tap, isNative, hcAvailable, hcConnect, hcSaveWeight, hcReadWeights, hcSaveWorkout } from './native.js';
import { importFile } from './importers.js';
import * as P from './programs.js';
import * as X from './exlib.js';
import { validate as validateProgram, importProgram } from './programImport.js';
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
  const tgt = !eff && s.rpeTarget && !C.isDone(s) ? C.effortLabel(s.rpeTarget, S.settings.effort === 'off' ? 'rpe' : S.settings.effort) : '';
  const kind = s.kind === 'warm' ? '<span class="kind warm">warm-up</span>' : s.kind === 'drop' ? '<span class="kind drop">drop</span>' : '';
  const blk = blockOf(s);
  const tail = (eff ? ` <span class="rpe">${eff}</span>` : tgt ? ` <span class="rpe tgt">target ${tgt}</span>` : '') + kind + (blk ? ` <span class="blk">${esc(blk.name)}</span>` : '');
  if (e?.type === 'reps') return (s.kg > 0 ? `${W(s.kg)} ${unit()} × ` : '') + `${s.reps} reps${tail}`;
  if (!C.isDone(s) && !(s.kg > 0)) return `<b>?</b> ${unit()} × <b>${s.amrap ? 'AMRAP' : s.reps || '?'}</b>${tail}`;
  if (!C.isDone(s) && s.amrap) return `<b>${W(s.kg)}</b> ${unit()} × <b>AMRAP</b>${tail}`;
  return `<b>${W(s.kg)}</b> ${unit()} × <b>${s.reps}</b>${tail}`;
}

function blockOf(s) {
  if (!s.prog || !s.block) return null;
  const p = S.get('programs', s.prog);
  const item = p && P.findItem(p, s.item);
  return item?.blocks?.length > 1 ? item.blocks.find((b) => b.id === s.block) || null : null;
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
      else if (b) { const v = b.dataset.m; const inp = $('input,select', m); m.remove(); resolve(v === 'ok' ? (inp ? inp.value : true) : v === 'no' ? null : v); }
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
  plates: '<rect x="3" y="9" width="3" height="6" rx="1" fill="currentColor"/><rect x="18" y="9" width="3" height="6" rx="1" fill="currentColor"/><rect x="7" y="5" width="3" height="14" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><rect x="14" y="5" width="3" height="14" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 12h4" stroke="currentColor" stroke-width="2"/>',
  muscle: '<path d="M4 15c2-1 3-4 4-7 1-2 3-3 5-2l-1 3 3 1c3 1 5 3 5 6-3 2-10 2-16-1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  more: '<circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/>',
  swap: '<path d="M7 4v13M7 17l-3-3M7 17l3-3M17 20V7M17 7l-3 3M17 7l3 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  info: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 11v6M12 7.5v.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  plus: '<path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  updown: '<path d="M8 20V5M8 5L4 9M8 5l4 4M16 4v15M16 19l-4-4M16 19l4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  link: '<path d="M10 14a4 4 0 005.6 0l3-3a4 4 0 00-5.6-5.6l-1 1M14 10a4 4 0 00-5.6 0l-3 3a4 4 0 005.6 5.6l1-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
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
  const keep = $('#main .scroll')?.scrollTop || 0;
  const sameView = render.last === ui.tab + ui.date;
  $('#main').innerHTML = views[ui.tab]();
  if (sameView) { const sc = $('#main .scroll'); if (sc) sc.scrollTop = keep; }
  render.last = ui.tab + ui.date;
  renderLayer();
}

// ---------------------------------------------------------------- Log / workout
// A day with sets is a workout: one section per exercise with a set table you log into directly.
function dayOrder(date, groups) {
  const ord = S.get('notes', 'ord|' + date)?.order || [];
  const ids = [...groups.keys()];
  return ids.sort((a, b) => {
    const ia = ord.indexOf(a), ib = ord.indexOf(b);
    if (ia >= 0 || ib >= 0) return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
    return Math.min(...groups.get(a).map((s) => s.t || 0)) - Math.min(...groups.get(b).map((s) => s.t || 0));
  });
}
function dayGroups(date) {
  const groups = new Map();
  for (const s of setsOn(date)) {
    if (!groups.has(s.exerciseId)) groups.set(s.exerciseId, []);
    groups.get(s.exerciseId).push(s);
  }
  return groups;
}

// What each set is compared against: same slot + block + position last time (programs), else the exercise's last session.
function previousFor(list, e, date) {
  const tagged = list.find((s) => s.prog && s.item);
  let prev = [];
  let bySlot = false;
  if (tagged) {
    const ls = P.lastSlotSession(tagged.prog, tagged.item, date);
    if (ls) { prev = ls.sets.filter((x) => !C.isImported(x)); bySlot = prev.length > 0; }
  }
  // Only sets logged in AFS Lift: imported history can't tell warm-ups from working sets.
  if (!prev.length) {
    let d = null;
    for (const s of setsFor(e.id)) if (s.date < date && C.isDone(s) && !C.isImported(s) && (!d || s.date > d)) d = s.date;
    if (d) prev = setsOn(d, e.id).filter((x) => C.isDone(x) && !C.isImported(x));
  }
  const key = (s) => `${s.kind === 'warm' ? 'w' : 'k'}|${s.block || s.item || ''}`;
  const buckets = new Map();
  for (const s of prev.filter((x) => !x.extra && x.kind !== 'warm')) {
    const k = bySlot ? key(s) : 'k|';
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(s);
  }
  const seen = new Map();
  return (s) => {
    if (s.kind === 'warm') return null; // warm-ups never show a previous set
    const k = bySlot ? key(s) : 'k|';
    const i = seen.get(k) || 0;
    seen.set(k, i + 1);
    return (buckets.get(k) || [])[i] || null;
  };
}

const short = (s, e) => {
  if (!s) return '';
  if (e?.type === 'distance_time' || e?.type === 'time') return [s.dist > 0 ? `${C.num(C.fromMetres(s.dist, dUnit()), 2)}${dUnit()}` : '', s.secs > 0 ? C.fmtDuration(s.secs) : ''].filter(Boolean).join(' ');
  if (e?.type === 'reps') return s.kg > 0 ? `+${W(s.kg)}×${s.reps}` : `BW×${s.reps}`;
  return `${W(s.kg)}×${s.reps}`;
};

function viewLog() {
  const groups = dayGroups(ui.date);
  const note = S.get('notes', ui.date);
  const dateBar = `<header class="top daybar">
      <button class="icon" data-act="day" data-d="-1" aria-label="Previous day">${icon('back')}</button>
      <button class="title" data-act="pickdate"><span>${dateLabel(ui.date, true)}</span>${ui.date !== today() ? `<small>${shortDate(ui.date)}</small>` : ''}</button>
      <button class="icon flip" data-act="day" data-d="1" aria-label="Next day">${icon('back')}</button>
    </header>`;
  if (!groups.size) {
    const last = lastWorkoutBefore(ui.date);
    return `${dateBar}<div class="scroll">
      ${ui.date !== today() ? `<button class="textbtn" data-act="today">Back to today</button>` : ''}
      ${upNextCard()}
      <div class="empty"><p class="big">${ui.date === today() ? 'No workout yet today' : 'Nothing logged this day'}</p>
        <button class="primary wide" data-act="add">Start an empty workout</button>
        ${S.data.programs.length && !P.active() ? `<button class="wide" data-act="tab" data-tab="programs">Start a program</button>` : ''}
        ${last ? `<button class="wide" data-act="repeat">Repeat ${shortDate(last)}'s workout</button>` : ''}</div>
    </div>`;
  }
  const order = dayOrder(ui.date, groups);
  const all = setsOn(ui.date);
  retargetEmpty(all);
  const tagged = all.find((s) => s.prog);
  const prog = tagged && S.get('programs', tagged.prog);
  const fin = S.get('notes', 'w|' + ui.date);
  const title = prog ? esc(prog.name) : 'Workout';
  const sub = prog ? `Week ${tagged.wk} · ${esc(prog.days[tagged.dy]?.name || `Day ${tagged.dy + 1}`)}` : dateLabel(ui.date, true);
  const ss = P.supersets(ui.date);
  const seen = new Set();
  const blocks = [];
  let n = 0;
  for (const id of order) {
    if (seen.has(id)) continue;
    const g = ss.find((x) => x.includes(id));
    const members = g ? order.filter((x) => g.includes(x)) : [id];
    members.forEach((x) => seen.add(x));
    const html = members.map((x) => exerciseSection(x, groups.get(x), ++n)).join('');
    blocks.push(members.length > 1 ? `<div class="wss"><div class="wsslabel">Superset · alternate sets</div>${html}</div>` : html);
  }
  const elapsed = workoutElapsed(ui.date);
  return `${dateBar}
    <div class="wbar">
      <div class="wtitle"><b>${title}</b><span>${sub}</span></div>
      ${fin?.end ? `<span class="wdone">Done · ${Math.max(1, Math.round((fin.end - fin.start) / 60000))} min</span>` : `<span class="welapsed" id="welapsed">${elapsed}</span><button class="wfinish" data-act="finish">Finish</button>`}
    </div>
    <div class="wtools">
      <button data-act="wtimer">${icon('timer')}<span>Rest</span></button>
      <button data-act="wplates">${icon('plates')}<span>Plates</span></button>
      <button data-act="wmuscles">${icon('muscle')}<span>Muscles</span></button>
      <button data-act="note">${icon('note')}<span>Note</span></button>
      <button data-act="wdaymenu" aria-label="Workout options">${icon('more')}</button>
    </div>
    <div class="scroll wscroll">
      ${note ? `<p class="wnote" data-act="note">${esc(note.text)}</p>` : ''}
      ${blocks.join('')}
      <button class="waddex" data-act="add">+ Add exercise</button>
    </div>`;
}

// Planned program sets still without a load (made before history existed): aim them now.
const retargeted = new Set();
function retargetEmpty(all) {
  const t = all.find((s) => s.prog && s.run && s.kind !== 'warm' && !C.isDone(s) && !s.edited && !(s.tkg > 0) && !(s.kg > 0));
  if (!t) return;
  const key = t.date + t.run + t.wk + t.dy;
  if (retargeted.has(key)) return;
  retargeted.add(key);
  const p = S.get('programs', t.prog);
  if (p?.run?.id === t.run) P.refreshSession(p, t.wk, t.dy, t.date).then((n) => { if (n) render(); });
}

function workoutElapsed(date) {
  const fin = S.get('notes', 'w|' + date);
  const ats = setsOn(date).map((s) => s.at).filter((t) => t > 1e12);
  const start = fin?.start || (ats.length ? Math.min(...ats) - 120000 : 0);
  if (!start || date !== today()) return '—';
  const sec = Math.max(0, Math.round((Date.now() - start) / 1000));
  return C.fmtDuration(sec);
}
setInterval(() => {
  const el = document.getElementById('welapsed');
  if (el && ui.tab === 'log') el.textContent = workoutElapsed(ui.date);
}, 1000);

function exerciseSection(exId, list, n) {
  const e = ex(exId);
  const tagged = list.find((s) => s.prog && s.item);
  const p = tagged && S.get('programs', tagged.prog);
  const item0 = p && P.findItem(p, tagged.item);
  const item = item0 && P.itemAt(item0, tagged.wk);
  const prs = prsFor(exId);
  const prevOf = previousFor(list, e, ui.date);
  const exNote = S.get('notes', `${ui.date}|${exId}`);
  const collapsed = (ui.collapsed || {})[ui.date + exId];
  const weighted = e?.type === 'weight_reps' || e?.type === 'reps';
  const cardio = e?.type === 'distance_time' || e?.type === 'time';
  // the plan line: what to do, intentionally placed; the how-to cue sits on its own below
  const plan = [];
  if (item?.rest || e?.rest) plan.push(['Rest', C.fmtDuration(item?.rest || e.rest).replace(/^0:/, '') + (item?.rest ? '' : '')]);
  if (item?.warmupSets) { const pc = programWarmupCount(list); plan.push(['Warm-up', `${pc?.label || item.warmupSets} set${item.warmupSets === 1 ? '' : 's'}`]); }
  if (item?.technique && !/^(-|n\/a)$/i.test(item.technique)) plan.push(['Last set', item.technique]);
  const blocks = item0 ? P.blocksOf(item0).filter((b) => P.activeIn(b, tagged.wk)).map((b) => P.blockAt(b, tagged.wk)) : [];
  if (blocks.length === 1 && blocks[0].rule === 'double' && blocks[0].repMax > blocks[0].reps) plan.push(['Reps', `${blocks[0].reps}–${blocks[0].repMax}, then add weight`]);
  const cue = item?.note || '';
  let free = null;
  if (!tagged && e?.type === 'weight_reps') {
    const prevDay = (() => { let d = null; for (const s of setsFor(e.id)) if (s.date < ui.date && C.isDone(s) && (!d || s.date > d)) d = s.date; return d; })();
    if (prevDay) free = C.suggestFree(setsOn(prevDay, e.id), e.increment > 0 ? e.increment : C.defaultStepKg(unit()));
  }
  let wn = 0;
  let lastBlock = null;
  const rows = list.map((s) => {
    const bk = blockOf(s);
    const head = bk && bk.id !== lastBlock ? `<div class="wblock">${esc(bk.name)}</div>` : '';
    if (bk) lastBlock = bk.id;
    const done = C.isDone(s);
    const label = s.kind === 'warm' ? 'W' : s.kind === 'drop' ? 'D' : String(++wn);
    const prev = prevOf(s);
    const tk = s.tkg ?? (done ? 0 : s.kg), tr = s.treps ?? (done ? 0 : s.reps);
    let target = '';
    if (s.kind === 'warm' && tk) target = `${W(tk)}×${tr}`;
    else if (s.kind !== 'warm' || tk) {
      if (tagged && (tk || tr)) target = e?.type === 'reps' ? `${tk > 0 ? '+' + W(tk) : 'BW'}×${s.amrap ? 'AMRAP' : tr || '?'}` : `${tk > 0 ? W(tk) : '?'}×${s.amrap ? 'AMRAP' : tr || '?'}`;
      else if (!tagged && free && s.kind !== 'warm' && !done) target = `${W(free.kg)}×${free.reps}`;
    }
    const up = prev && tk > (prev.kg || 0) + 1e-6;
    const tgtRpe = s.rpeTarget ? C.effortLabel(s.rpeTarget, S.settings.effort === 'off' ? 'rpe' : S.settings.effort) : '';
    const valKg = s.kg > 0 ? W(s.kg) : tk > 0 ? W(tk) : '';
    const valReps = s.reps > 0 ? s.reps : tr > 0 ? tr : '';
    const fresh = !done && !s.edited;
    const inputs = cardio
      ? `<input class="win" data-wf="dist" data-id="${s.id}" inputmode="decimal" value="${s.dist > 0 ? C.num(C.fromMetres(s.dist, dUnit()), 2) : ''}" placeholder="${dUnit()}">
         <input class="win" data-wf="time" data-id="${s.id}" inputmode="text" value="${s.secs > 0 ? C.fmtDuration(s.secs) : ''}" placeholder="m:ss">`
      : `<input class="win ${fresh && valKg ? 'pre' : ''}" data-wf="kg" data-id="${s.id}" inputmode="decimal" value="${valKg}" placeholder="${e?.type === 'reps' ? '+' + unit() : unit()}">
         <input class="win ${fresh && valReps ? 'pre' : ''}" data-wf="reps" data-id="${s.id}" inputmode="numeric" value="${valReps}" placeholder="${s.amrap ? 'max' : 'reps'}">`;
    return `${head}<div class="wrow ${s.kind === 'warm' ? 'warm' : ''} ${done ? 'done' : ''} ${s.skipped && !done ? 'skipped' : ''}">
      <button class="wset ${s.kind || ''}" data-act="wsetmenu" data-id="${s.id}">${label}${prs.has(s.id) ? '<i class="wpr"></i>' : ''}</button>
      <span class="wprev">${prev ? short(prev, e) : '—'}</span>
      <span class="wtgt" ${!done && tagged && !(tk > 0) && e?.type === 'weight_reps' ? `data-act="setmax" data-id="${exId}"` : ''}>${target ? `<b class="${up ? 'up' : ''} ${!(tk > 0) && e?.type === 'weight_reps' ? 'askmax' : ''}">${target}</b>` : '<b class="muted">—</b>'}${tgtRpe ? `<small>${tgtRpe}</small>` : s.rpe && done ? `<small>${C.effortLabel(s.rpe, S.settings.effort)}</small>` : ''}</span>
      ${inputs}
      <button class="wcheck ${done ? 'on' : ''}" data-act="wcheck" data-id="${s.id}" aria-label="${done ? 'Undo set' : 'Log set'}">${icon('check')}</button>
    </div>`;
  }).join('');
  const cols = cardio ? `<span>${dUnit()}</span><span>Time</span>` : `<span>${e?.type === 'reps' ? '+' + unit() : unit()}</span><span>Reps</span>`;
  return `<section class="wex" id="wx-${exId}" style="--cat:${cat(e).color}">
    <header class="wexh">
      <span class="wnum">${n}</span>
      <button class="wname" data-act="exinfo" data-id="${exId}">${esc(e?.name || 'Deleted exercise')}</button>
      ${e?.type === 'weight_reps' ? (() => { const m = P.maxFor(exId); return `<button class="maxtag ${m ? '' : 'none'}" data-act="setmax" data-id="${exId}" aria-label="One-rep max">1RM <b>${m ? W(m) : 'set'}</b></button>`; })() : ''}
      <button class="icon" data-act="wcollapse" data-id="${exId}" aria-label="${collapsed ? 'Expand' : 'Collapse'}">${icon(collapsed ? 'down' : 'up')}</button>
    </header>
    ${collapsed ? `<p class="wsum">${list.filter(C.isDone).length}/${list.length} sets done</p>` : `
    ${plan.length ? `<p class="wplan">${plan.map(([k, v]) => `<span><em>${k}</em> ${esc(v)}</span>`).join('')}</p>` : ''}
    ${cue ? `<p class="wcue">${esc(cue)}</p>` : ''}
    ${exNote ? `<p class="wtoday" data-act="wexnote" data-id="${exId}"><em>Today</em> ${esc(exNote.text)}</p>` : ''}
    <div class="wtable">
      <div class="wrow whead"><span>Set</span><span>Previous</span><span>Target</span>${cols}<span></span></div>
      ${rows}
    </div>
    <footer class="wfoot">
      <button data-act="waddset" data-id="${exId}">+ Add set</button>
      ${e?.type === 'weight_reps' ? (() => { const pc = programWarmupCount(list); return `<button data-act="waddwarm" data-id="${exId}">+ Warm-up${pc && pc.n ? ` (${pc.n})` : ''}</button>`; })() : ''}
      <button data-act="wswap" data-id="${exId}">Swap</button>
      <button class="icon" data-act="wmenu" data-id="${exId}" aria-label="Exercise options">${icon('more')}</button>
    </footer>`}
  </section>`;
}

// Bottom action sheet. items: [{k, label, value?, icon?}]. Resolves with the chosen key.
function actionSheet(title, items) {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'asheet';
    m.innerHTML = `<div class="asbox"><header><b>${esc(title)}</b><button class="icon" data-k="" aria-label="Close">${icon('x')}</button></header>
      ${items.map((it) => (it.html ? it.html : `<button class="asrow ${it.danger ? 'danger' : ''}" data-k="${it.k}">${it.icon ? icon(it.icon) : '<span class="ic"></span>'}<span>${esc(it.label)}</span>${it.value ? `<em>${esc(it.value)}</em>` : ''}</button>`)).join('')}</div>`;
    m.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-k]');
      if (ev.target === m || b) { m.remove(); resolve(b ? b.dataset.k || null : null); }
    });
    document.body.append(m);
    actionSheet.close = () => { m.remove(); resolve(null); };
  });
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
  const dayItems = P.itemsFor(p, n.dy, n.wk);
  const items = dayItems.slice(0, 6).map((it) => {
    const e = ex(P.itemAt(it, n.wk).exerciseId);
    return `<li><span>${esc(e?.name || '?')}</span><span class="muted">${itemTargetLine(p, it, n.wk)}</span></li>`;
  }).join('');
  return `<section class="card upnext">
    <div class="unhead" data-act="openprog" data-id="${p.id}"><span class="muted small">UP NEXT · ${esc(p.name).toUpperCase()}</span>
      <h3>${esc(day.name)}</h3><span class="muted small">Week ${n.wk}${p.weeks ? ` of ${p.weeks}` : ''}${p.weekLabels?.[n.wk] ? ` · ${esc(p.weekLabels[n.wk])}` : ''}${deload ? ' · deload week' : ''}${n.pending ? ` · started ${shortDate(n.pending.date)}` : ''}</span></div>
    <ul class="unlist">${items}${dayItems.length > 6 ? `<li class="muted">+${dayItems.length - 6} more</li>` : ''}</ul>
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
      ${(() => { const w = weekSummary(C.addDays(weekStart, -7)); return w.dates.length ? `<button class="card listbtn reportcard" data-act="open" data-sheet="report"><span class="muted small">LAST WEEK</span><b>${w.dates.length} workouts · ${C.num(C.toUnit(w.vol, unit()) / 1000, 1)}k ${unit()} · ${w.prs.length} PR${w.prs.length === 1 ? '' : 's'}</b><span class="muted small">See the weekly report</span></button>` : ''; })()}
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
    ['report', 'Weekly report', 'Workouts, time, volume, PRs and muscles for any week'],
    ['maxes', 'My maxes', 'The 1RMs your programs plan from, updated as you log'],
    ['club', 'Lifting clubs', '1000 / 1250 / 1500 lb: your squat + bench + deadlift total, when you\'ll get there, what\'s holding it back'],
    ['strength', 'Strength score', 'Your main lifts against your body weight: level, maxes, balance'],
    ['body', 'Body tracker', 'Body weight, measurements and progress photos'],
    ['plates', 'Plate calculator', 'What to load on each side of the bar'],
    ['onerm', '1RM calculator', 'Estimated max and a percentage table'],
    ['library', 'Exercises', 'Edit, add or remove exercises and categories'],
    ['progimport', 'Import a program', 'An AFS Lift program file (.json), e.g. converted from a PDF'],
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
  progimport: sheetProgImport,
  maxes: sheetMaxes,
  adjust: sheetAdjust,
  report: sheetReport,
  photocmp: sheetPhotoCompare,
  strength: sheetStrength,
  club: sheetClub,
  generate: sheetGenerate,
};

// ---- exercise picker
function pickerList(st) {
  const q = (st.q || '').trim().toLowerCase();
  const row = (e) => `<button class="pickrow" data-act="pick" data-id="${e.id}" style="--cat:${cat(e).color}"><span>${esc(e.name)}</span>${e.fav ? `<span class="fav">${icon('star')}</span>` : ''}</button>`;
  let subsHtml = '';
  if (st.purpose === 'swap' && !q) {
    const xs = ui.stack[ui.stack.length - 2];
    const tagged = xs && setsOn(xs.date, xs.exId).find((s) => s.prog && s.item);
    const p = tagged && S.get('programs', tagged.prog);
    const item = p && P.findItem(p, tagged.item);
    if (item?.subs?.length) subsHtml = `<h2>Program's suggested swaps</h2>${item.subs.map((n) => { const e = S.data.exercises.find((x) => x.name.toLowerCase() === n.toLowerCase()); return e ? row(e) : `<button class="pickrow" data-act="picknew" data-name="${esc(n)}"><span>${esc(n)}</span><span class="muted small">new</span></button>`; }).join('')}`;
  }
  if (q) {
    const hits = S.data.exercises.filter((e) => e.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
    return (hits.map(row).join('') || `<p class="muted">No match.</p>`) + `<button class="wide" data-act="newex" data-name="${esc(st.q)}">+ New exercise “${esc(st.q)}”</button>`;
  }
  if (st.cat) {
    const list = S.data.exercises.filter((e) => e.categoryId === st.cat).sort((a, b) => a.name.localeCompare(b.name));
    return list.map(row).join('') + `<button class="wide" data-act="newex">+ New exercise</button>`;
  }
  const favs = S.data.exercises.filter((e) => e.fav).sort((a, b) => a.name.localeCompare(b.name));
  if (subsHtml) return subsHtml + `<h2>Or anything else</h2>` + pickerRest(st, row, favs);
  return pickerRest(st, row, favs);
}
function pickerRest(st, row, favs) {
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
  if (st.kind === undefined) st.kind = sel?.kind || '';
  if (e.type === 'weight_reps' || e.type === 'reps') {
    fields = `<div class="kinds">${[['', 'Working'], ['warm', 'Warm-up'], ['drop', 'Drop set']].map(([v, l]) => `<button class="${st.kind === v ? 'on' : ''}" data-act="kind" data-v="${v}">${l}</button>`).join('')}</div>` + fields;
  }
  return `<div class="entry">${fields}
    <input id="in-note" class="notein" placeholder="Note (optional)" value="${esc(sel?.note || '')}">
    <div class="btns">${sel
      ? sel.skipped && !C.isDone(sel) ? `<button class="primary" data-act="unskip">Un-skip</button><button data-act="unsel">Cancel</button>`
        : `<button class="primary" data-act="saveset">${isPlanned ? 'Log it' : 'Update'}</button>${isPlanned && sel.prog ? '<button data-act="skipset">Skip</button>' : ''}<button data-act="delset" class="danger">Delete</button><button data-act="unsel">Cancel</button>`
      : `<button class="primary" data-act="saveset">Save set</button><button data-act="clearset">Clear</button>`}</div></div>`;
}

function trackTab(st, e) {
  const list = setsOn(st.date, e.id);
  const prs = prsFor(e.id);
  const tagged0 = list.find((s) => s.prog && s.item);
  const slot = tagged0 ? P.lastSlotSession(tagged0.prog, tagged0.item, st.date) : null;
  const prevDate = slot ? slot.date : (() => { let d = null; for (const s of setsFor(e.id)) if (s.date < st.date && C.isDone(s) && (!d || s.date > d)) d = s.date; return d; })();
  const prev = slot ? slot.sets.filter((s) => s.exerciseId === e.id || true) : prevDate ? setsOn(prevDate, e.id).filter(C.isDone) : [];
  const prevLabel = slot ? `Last time in this slot · ${shortDate(slot.date)}${slot.wk ? ` (W${slot.wk})` : ''}` : tagged0 ? `First time in this slot · last done any day: ${prevDate ? shortDate(prevDate) : '—'}` : `Last time · ${prevDate ? shortDate(prevDate) : ''}`;
  const exNote = S.get('notes', `${st.date}|${e.id}`);
  const grp = P.supersetOf(st.date, e.id);
  const ssBanner = grp ? `<div class="ssbanner"><span>Superset: ${grp.map((id) => (id === e.id ? `<b>${esc(ex(id)?.name)}</b>` : esc(ex(id)?.name))).join(' → ')}</span>
    <button class="chip sm" data-act="ssnext">Next ${icon('back', 'flip')}</button></div>` : '';
  let wn = 0;
  const label = (s) => (s.kind === 'warm' ? 'W' : s.kind === 'drop' ? 'D' : String(++wn));
  return `${programBanner(st, e, list)}${ssBanner}${suggestionChip(st, e, list, prev)}${entryForm(st, e)}
    <div class="toolrow">${e.type === 'weight_reps' ? `<button class="chip ghost sm" data-act="addwarm">+ Warm-ups</button>` : ''}
      <button class="chip ghost sm" data-act="sslink">${grp ? 'Edit superset' : 'Superset with…'}</button>
      <button class="chip ghost sm" data-act="swap">Swap exercise</button>
      ${tagged0 ? `<button class="chip ghost sm" data-act="adjust">Adjust plan…</button>` : ''}</div>
    ${e.notes ? `<p class="exnotes">${esc(e.notes)}</p>` : ''}
    <label class="lab">Note for this exercise today</label>
    <textarea id="ex-note" rows="2" placeholder="How it felt, form cues, what to change next time">${esc(exNote?.text || '')}</textarea>
    <ol class="sets">${list.map((s, i) => { const bk = blockOf(s); const prevBk = i ? blockOf(list[i - 1]) : null; return (bk && bk.id !== prevBk?.id ? `<li class="setsub">${esc(bk.name)}</li>` : '') + `<li class="${st.sel === s.id ? 'sel' : ''} ${C.isDone(s) ? '' : s.skipped ? 'skipped' : 'planned'}" data-act="selset" data-id="${s.id}">
      <span class="n ${s.kind || ''}">${label(s)}</span><span class="v">${fmtSet(s, e)}</span>
      ${prs.has(s.id) ? `<span class="pr">${icon('trophy')}PR</span>` : ''}${s.skipped && !C.isDone(s) ? '<span class="muted small">skipped</span>' : !C.isDone(s) ? '<span class="muted small">planned</span>' : ''}${s.extra ? '<span class="muted small">extra</span>' : ''}${s.adjusted ? '<span class="muted small">today only</span>' : ''}
      ${s.note ? `<span class="snote">${esc(s.note)}</span>` : ''}</li>`; }).join('')}</ol>
    ${prev.length ? `<div class="lasttime"><span class="muted small">${prevLabel}</span><p>${prev.map((s) => fmtSet(s, e)).join('<i>,</i> ')}</p></div>` : ''}
    ${formBlock(e)}`;
}

// How to: your own general notes for the exercise, its demo link, library photos and steps.
function howToTab(e) {
  const L = X.libEntry(e.fedb);
  if (e.fedb && !L) X.loadLib().then(() => { if (top()?.exId === e.id) renderLayer(); });
  return `<div class="howto">
    <label class="lab">Your notes on doing this exercise</label>
    <textarea id="ex-howto" rows="3" placeholder="Setup, cues, machine settings — shown here, not in every workout">${esc(e.notes || '')}</textarea>
    ${e.formUrl ? `<button class="wide" data-act="openurl" data-url="${esc(e.formUrl)}">${icon('link')} ${/youtu/.test(e.formUrl) ? 'Watch the demo' : 'Open demo link'}</button>` : `<button class="wide ghostbtn" data-act="editex">Add a demo link or photos</button>`}
    ${L?.images?.length ? `<div class="flip">${L.images.map((im) => `<img src="${X.FEDB_IMG}${esc(im)}" alt="" loading="lazy" onerror="this.parentElement.classList.add('noimg')">`).join('')}<span class="noimgmsg muted small">Photos load when you're online.</span></div>` : ''}
    ${L?.steps?.length ? `<ol class="steps small">${L.steps.map((t) => `<li>${esc(t)}</li>`).join('')}</ol><p class="muted small">Photos and steps: free-exercise-db (public domain).</p>` : ''}
  </div>`;
}

// Form: a link (video) of your own and photos/steps from the public-domain exercise library.
function formBlock(e) {
  const L = X.libEntry(e.fedb);
  if (e.fedb && !L) X.loadLib().then(() => { if (top()?.exId === e.id) renderLayer(); });
  if (!e.formUrl && !L) return `<details class="form-card"><summary>Form</summary><p class="muted small">No form link or photos yet.</p><button class="chip ghost sm" data-act="editex">Add a link or find photos</button></details>`;
  return `<details class="form-card" ${S.settings.formOpen ? 'open' : ''}><summary>Form${L ? ` · <span class="muted small">${esc(L.name)}</span>` : ''}</summary>
    ${e.formUrl ? `<button class="wide" data-act="openurl" data-url="${esc(e.formUrl)}">${/youtu/.test(e.formUrl) ? 'Watch the demo video' : 'Open form link'}</button>` : ''}
    ${L?.images?.length ? `<div class="flip">${L.images.map((im) => `<img src="${X.FEDB_IMG}${esc(im)}" alt="" loading="lazy" onerror="this.parentElement.classList.add('noimg')">`).join('')}<span class="noimgmsg muted small">Photos load when you're online.</span></div>` : ''}
    ${L?.steps?.length ? `<ol class="steps small">${L.steps.map((t) => `<li>${esc(t)}</li>`).join('')}</ol><p class="muted small">Photos and steps: free-exercise-db (public domain).</p>` : ''}
  </details>`;
}

// Program context shown above the entry form when today's sets came from a program.
function programBanner(st, e, list) {
  const tagged = list.find((s) => s.prog && s.run);
  if (!tagged) return '';
  const p = S.get('programs', tagged.prog);
  const item = p && P.findItem(p, tagged.item);
  if (!p || !item) return '';
  if (item.blocks?.length) {
    const sel = st.sel && S.get('sets', st.sel);
    const cur = sel?.block || list.find((s) => !C.isDone(s) && s.block)?.block;
    const why = (pl) => {
      if (pl.source === 'today') return `${pl.block.relPct}% of today's ${esc(pl.ref.name.toLowerCase())} (${W(pl.base)} ${unit()})`;
      if (pl.source === 'projected') return `${pl.block.relPct}% of the ${esc(pl.ref.name.toLowerCase())}; updates when you log it`;
      if (pl.source === 'e1rm') return `From your max (e1RM ${C.num(C.toUnit(pl.e1, unit()), 0)}) for ${pl.reps} reps at RPE ${pl.block.rpe || 8}`;
      if (pl.source === 'tm') return `${pl.block.pct}% of training max ${W(pl.tm)}`;
      if (pl.source === 'pct1rm') return `${C.num(pl.block.pct, 1)}% of your e1RM (${C.num(C.toUnit(pl.e1, unit()), 0)})`;
      if (pl.source === 'history') return pl.last === 'hit' ? `Hit it last time: +${W(P.stepKg(item))}` : pl.last === 'deload' ? 'Missed too often: reset lighter' : pl.last === 'reps' ? 'Rep range: add a rep' : pl.last === 'miss' ? 'Missed last time: same weight' : 'Same as last time';
      if (pl.source === 'start' || pl.source === 'last') return 'Starting weight';
      return 'No history yet: pick a weight';
    };
    const plans = P.plannedBlocks(p, item, tagged.wk, st.date);
    const iw = P.itemAt(item, tagged.wk);
    const perSet = (b) => (b.rpeBySet?.some((x) => x) ? ` · RPE by set ${b.rpeBySet.map((x) => x || '–').join(' / ')}` : b.lastRpe && b.lastRpe !== b.rpe ? ` · last set RPE ${b.lastRpe}` : '');
    return `<div class="progbanner"><div class="pbtop"><span>${esc(p.name)} · ${esc(p.days[tagged.dy]?.name || '')} · W${tagged.wk}${P.phaseFor(p, tagged.wk) ? ` · ${esc(P.phaseFor(p, tagged.wk).name)}` : ''}</span></div>
      ${plans.map((pl) => `<div class="bline ${pl.block.id === cur ? 'on' : ''}"><span class="bname">${esc(pl.block.name)}</span><b>${pl.block.sets}×${pl.block.amrap ? 'AMRAP' : pl.block.rule === 'double' && pl.block.repMax > pl.block.reps ? `${pl.block.reps}–${pl.block.repMax}` : pl.reps}${pl.block.rpe ? ` @ RPE ${pl.block.rpe}` : ''}${e.type === 'weight_reps' && pl.kg > 0 ? ` · ${W(pl.kg)} ${unit()}` : ''}</b><span class="muted small">${why(pl)}${perSet(pl.block)}</span></div>`).join('')}
      ${iw.technique && iw.technique !== '-' && iw.technique !== 'N/A' ? `<p class="tech">Last set: <b>${esc(iw.technique)}</b></p>` : ''}
      ${iw.rest ? `<p class="muted small">Rest ${C.fmtDuration(iw.rest)}${iw.warmupSets ? ` · ${iw.warmupSets} warm-up set${iw.warmupSets === 1 ? '' : 's'}` : ''}</p>` : ''}
      ${iw.note ? `<p class="coach">${esc(iw.note)}</p>` : ''}</div>`;
  }
  const t = P.planned(p, item, tagged.wk);
  if (item.mode === 'rpe' || item.mode === 'pct') {
    const line = item.mode === 'rpe'
      ? `${item.sets}×${t.reps} @ RPE ${item.rpe || 8}${t.kg ? ` · about ${W(t.kg)} ${unit()}` : ''}`
      : `${item.sets}×${t.reps} @ ${item.pct || 75}%${t.kg ? ` = ${W(t.kg)} ${unit()}` : ''}`;
    const sub = item.mode === 'rpe'
      ? (t.start ? `Estimated from your recent best (e1RM ${W(t.start)}). Adjust the weight until it feels like RPE ${item.rpe || 8}.` : 'No recent history: pick a weight that feels like the target RPE.')
      : (t.tm ? `Training max ${W(t.tm)} ${unit()}${t.last === 'hit' ? `: went up after you hit every rep` : ''}` : 'Set a training max for this lift in the program editor.');
    return `<div class="progbanner"><div class="pbtop"><span>${esc(p.name)} · ${esc(p.days[tagged.dy]?.name || '')} · W${tagged.wk}${t.phase ? ` · ${esc(t.phase.name)}` : ''}</span>${t.deload ? '<span class="progtag">deload</span>' : ''}</div>
      <b>${line}</b><span class="muted small">${sub}</span>${item.note ? `<p class="coach">${esc(item.note)}</p>` : ''}</div>`;
  }
  const why = {
    start: t.start ? 'Starting weight' : 'Pick a starting weight; it carries forward from here',
    hit: `You hit every rep last time: +${W(P.stepKg(item))} ${unit()}`,
    miss: `Missed reps last time: same weight${item.failLimit ? ` (${t.fails} of ${item.failLimit} misses before a reset)` : ''}`,
    reps: `Rep range: beat ${t.reps - 1} reps, then the weight goes up`,
    deload: `Missed ${item.failLimit}× in a row: reset ${Math.round((item.deloadPct ?? 0.1) * 100)}% lighter`,
    same: 'Fixed weight',
  }[t.last];
  const target = `${item.sets}×${item.rule === 'double' ? `${t.reps} (range ${item.reps}–${item.repMax})` : t.reps}${e.type === 'weight_reps' && t.kg > 0 ? ` @ ${W(t.kg)} ${unit()}` : ''}`;
  return `<div class="progbanner"><div class="pbtop"><span>${esc(p.name)} · ${esc(p.days[tagged.dy]?.name || '')} · W${tagged.wk}${t.phase ? ` · ${esc(t.phase.name)}` : ''}</span>${t.deload ? '<span class="progtag">deload</span>' : ''}</div>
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
  st.tab ||= 'form';
  st.graph ||= { metric: null, range: '6m' };
  const tabs = [['form', 'How to'], ['history', 'History'], ['graph', 'Graph'], ['records', 'Records']];
  const body = st.tab === 'track' ? trackTab(st, e) : st.tab === 'history' ? historyTab(st, e) : st.tab === 'graph' ? graphBlock(e, st.graph) : st.tab === 'form' ? howToTab(e) : recordsTab(e);
  return `${sheetHead(`<span class="dot" style="background:${cat(e).color}"></span><span class="ell">${esc(e.name)}</span>`,
      `<button class="icon" data-act="editex" aria-label="Edit exercise">${icon('edit')}</button>`)}
    ${st.date !== today() && st.tab === 'track' ? `<div class="subhead">Logging for ${dateLabel(st.date, true)}${dateLabel(st.date).includes(',') ? '' : `, ${shortDate(st.date)}`}</div>` : ''}
    <div class="tabs">${tabs.map(([k, l]) => `<button class="${st.tab === k ? 'on' : ''}" data-act="extab" data-t="${k}">${l}</button>`).join('')}</div>
    <div class="scroll">${body}</div>`;
}

// ---- exercise editor
async function fillLibPicker(st) {
  const box = $('#ee-lib');
  if (!box) return;
  const name = $('#ee-name')?.value || st.name || '';
  const cur = st.fedb !== undefined ? st.fedb : box.dataset.cur;
  const hits = name.trim() ? await X.matchName(name, 4) : [];
  await X.loadLib();
  const curE = X.libEntry(cur);
  const opts = [...(curE ? [{ x: curE }] : []), ...hits.filter((h) => h.x.id !== cur)].slice(0, 5);
  box.innerHTML = opts.length
    ? opts.map(({ x }) => `<button class="libopt ${x.id === cur ? 'on' : ''}" data-act="libpick" data-id="${esc(x.id)}"><img src="${X.FEDB_IMG}${esc(x.images?.[0] || '')}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><span>${esc(x.name)}</span></button>`).join('') + (cur ? `<button class="chip ghost sm" data-act="libpick" data-id="">No photos</button>` : '')
    : '<p class="muted small">No library match for this name.</p>';
}
function sheetExEdit(st) {
  st.after = () => fillLibPicker(st);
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
      <label class="lab">Form link <span class="muted small">YouTube or any page</span></label><input id="ee-form" inputmode="url" value="${esc(e.formUrl || '')}" placeholder="https://…">
      <label class="lab">Form photos</label>
      <div id="ee-lib" class="libpick" data-cur="${esc(e.fedb || '')}"><p class="muted small">Looking for matches…</p></div>
      <label class="lab">Notes</label><textarea id="ee-notes" rows="3" placeholder="Setup cues, seat height…">${esc(e.notes)}</textarea>
      <label class="check"><input type="checkbox" id="ee-fav" ${e.fav ? 'checked' : ''}> Favourite</label>
      <div class="btns"><button class="primary" data-act="saveex">Save</button>${st.exId ? `<button class="danger" data-act="delex" data-count="${count}">Delete</button>` : ''}</div>
      ${st.exId ? `<button class="wide ghostbtn" data-act="mergeex">Merge with another exercise…</button><p class="muted small">Same lift under two names (e.g. from FitNotes and a program)? Merging moves this one's history, PRs and program spots into the other, and keeps this name as an alias.</p>` : ''}
    </div>`;
}

// ---- program: its own space (overview / schedule / history / stats)
const RULE_LABEL = { linear: 'Add weight when all reps are hit', double: 'Rep range, then add weight', none: 'Fixed (no auto progression)' };
const blockShort = (b) => (b.mode === 'relative' ? `${b.relPct || 100}% of ${b.ref ? 'an earlier block' : 'the first block'}${b.relKg ? ` ${b.relKg > 0 ? '+' : '−'}${W(Math.abs(b.relKg))}` : ''}` : b.mode === 'rpe' ? `RPE ${b.rpe || 8} from your max` : b.mode === 'pct' ? `${b.pct || 75}% TM` : b.rule === 'double' ? `reps ${b.reps}–${b.repMax}` : b.rule === 'linear' ? 'linear' : 'fixed');
const ruleShort = (it) => it.blocks?.length ? it.blocks.map((b) => `${esc(b.name)}: ${blockShort(b)}`).join(' · ') + (it.group ? ` · superset ${it.group}` : '') + (it.warmup ? ' · warm-ups' : '') : (it.mode === 'pct' ? `${it.pct || 75}% of training max${it.rule !== 'none' ? ' · TM +' : ''}` : it.mode === 'rpe' ? `RPE ${it.rpe || 8} target` : it.rule === 'linear' ? 'Linear' : it.rule === 'double' ? `Reps ${it.reps}–${it.repMax || it.reps}` : 'Fixed') + (it.group ? ` · superset ${it.group}` : '') + (it.warmup ? ' · warm-ups' : '');

function itemTargetLine(p, it, wk) {
  const e = ex(it.exerciseId);
  if (it.blocks?.length) {
    return P.plannedBlocks(p, it, wk).map((pl) => `${pl.block.sets}×${pl.block.amrap ? 'AMRAP' : pl.block.rule === 'double' && pl.block.repMax > pl.block.reps ? `${pl.block.reps}–${pl.block.repMax}` : pl.reps || '—'}${pl.block.mode === 'pct' && pl.block.pctOf === '1rm' ? ` @${C.num(pl.block.pct, 1)}%` : pl.block.rpe ? ` @${pl.block.rpe}` : ''}${e?.type === 'weight_reps' && pl.kg > 0 ? ` ${W(pl.kg)}` : ''}`).join(' + ') + (e?.type === 'weight_reps' ? ` ${unit()}` : '');
  }
  const t = P.planned(p, it, wk);
  const reps = it.rule === 'double' && it.repMax > it.reps ? `${t.reps} (${it.reps}–${it.repMax})` : t.reps || it.reps;
  let line = `${it.sets}×${reps || '—'}`;
  if (it.mode === 'rpe') line += ` @ RPE ${it.rpe || 8}`;
  if (e?.type === 'weight_reps') {
    if (t.kg > 0) line += ` ${it.mode === 'rpe' ? '≈' : '@'} ${W(t.kg)} ${unit()}`;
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
  const meta = `${p.weeks ? `${p.weeks} weeks` : 'Repeats until you end it'} · ${p.days.length} day${p.days.length === 1 ? '' : 's'} per week${(p.deloadWeeks || []).length ? ` · deload week${p.deloadWeeks.length > 1 ? 's' : ''} ${p.deloadWeeks.join(', ')}${p.deloadPct ? ` at −${Math.round(p.deloadPct * 100)}%` : ''}` : ''}`;
  const days = p.days.map((d, di) => `<section class="card pday">
      <h3>${esc(d.name)}${running && st.next && st.next.dy === di ? ' <span class="progtag">next</span>' : ''}</h3>
      ${d.notes ? `<p class="exnotes">${esc(d.notes)}</p>` : ''}
      ${P.itemsFor(p, di, running ? nextWk : 1).map((it0) => {
        const it = P.itemAt(it0, running ? nextWk : 1);
        const e = ex(it.exerciseId);
        return `<div class="pitem" style="--cat:${cat(e).color}"><div><b>${esc(e?.name || 'Deleted exercise')}</b><span class="muted small">${ruleShort(it)}${it.rule !== 'none' && it.mode !== 'rpe' && e?.type === 'weight_reps' ? ` +${W(P.stepKg(it))} ${unit()}` : ''}</span>${it.note ? `<span class="coach">${esc(it.note)}</span>` : ''}</div><span class="tgt">${itemTargetLine(p, it0, running ? nextWk : 1)}</span></div>`;
      }).join('') || '<p class="muted small">No exercises yet.</p>'}
    </section>`).join('');
  const runs = (p.history || []).slice().reverse().map((h) => `<div class="card brow"><span>${shortDate(h.start)} → ${shortDate(h.ended)}</span><b>${h.done} workouts</b></div>`).join('');
  return `${head}
    ${p.notes ? `<p class="prognotes">${esc(p.notes)}</p>` : ''}
    <p class="muted small">${meta}${p.source ? ` · ${esc(p.source)}` : ''}</p>
    <button class="wide ghostbtn" data-act="open" data-sheet="maxes">My maxes: check or enter your 1RMs</button>
    ${p.weekLabels && Object.keys(p.weekLabels).length ? `<p class="muted small">Showing week ${running ? nextWk : 1}${p.weekLabels[running ? nextWk : 1] ? ` (${esc(p.weekLabels[running ? nextWk : 1])})` : ''}. Sets, reps and targets change week to week.</p>` : ''}
    ${(p.phases || []).length ? `<div class="phases">${p.phases.map((ph) => `<div class="phase ${running && st.next && st.next.wk >= ph.from && st.next.wk <= (ph.to || ph.from) ? 'on' : ''}"><b>${esc(ph.name || 'Phase')}</b><span>W${ph.from}${ph.to && ph.to !== ph.from ? `–${ph.to}` : ''}${ph.intensity && ph.intensity !== 1 ? ` · ${Math.round(ph.intensity * 100)}%` : ''}${ph.reps ? ` · ${ph.reps} reps` : ''}</span></div>`).join('')}</div>` : ''}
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
    const ph = P.phaseFor(p, w);
    rows += `<div class="srow"><div class="swk">W${w}${deload.has(w) ? '<i>deload</i>' : ph ? `<i>${esc(ph.name)}</i>` : ''}</div><div class="scells" style="grid-template-columns:repeat(${p.days.length},1fr)">${cells}</div></div>`;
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

// ---- set blocks editor (inside a program item)
const BLOCK_MODES = [['progress', 'Last time, then progression'], ['rpe', 'RPE target, from your max'], ['pct', '% of training max'], ['relative', '% of another block today']];
function blockEditor(it, ii) {
  const u = unit();
  const ew = top()?.ew || 0;
  const blocks = P.blocksOf(it).map((b) => P.blockAt(b, ew));
  return `<div class="blocks">${blocks.map((b, bi) => {
    const f = (k, v, mode = 'numeric', ph = '') => `<input data-bind="pblock" data-ii="${ii}" data-bi="${bi}" data-f="${k}" inputmode="${mode}" value="${v}" placeholder="${ph}">`;
    const others = blocks.filter((x) => x.id !== b.id);
    const modes = BLOCK_MODES.filter(([k]) => k !== 'relative' || others.length);
    return `<div class="blockedit">
      <div class="bhead">${f('name', esc(b.name || ''), 'text', 'Block name')}${blocks.length > 1 ? `<button class="icon sm" data-act="pgdelblock" data-ii="${ii}" data-bi="${bi}" aria-label="Remove block">${icon('x')}</button>` : ''}</div>
      <div class="row4"><div><label class="lab">Sets</label>${f('sets', b.sets || 1)}</div>
        <div><label class="lab">${b.rule === 'double' && b.mode === 'progress' ? 'Reps from' : 'Reps'}</label>${f('reps', b.reps || '')}</div>
        <div><label class="lab">${b.rule === 'double' && b.mode === 'progress' ? 'to' : 'RPE'}</label>${b.rule === 'double' && b.mode === 'progress' ? f('repMax', b.repMax || '') : f('rpe', b.rpe || '', 'decimal', '—')}</div>
        <div><label class="lab">Type</label><select data-bind="pblock" data-ii="${ii}" data-bi="${bi}" data-f="kind"><option value="" ${!b.kind ? 'selected' : ''}>Work</option><option value="drop" ${b.kind === 'drop' ? 'selected' : ''}>Drop</option></select></div></div>
      <label class="lab">Weight comes from</label>
      <select data-bind="pblock" data-ii="${ii}" data-bi="${bi}" data-f="mode">${modes.map(([k, l]) => `<option value="${k}" ${b.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${b.mode === 'relative' ? `<div class="row3"><div><label class="lab">% of</label>${f('relPct', b.relPct || 80)}</div>
          <div><label class="lab">± ${u}</label>${f('relKg', b.relKg ? C.num(C.toUnit(b.relKg, u), 2) : '', 'decimal', '0')}</div>
          <div><label class="lab">Block</label><select data-bind="pblock" data-ii="${ii}" data-bi="${bi}" data-f="ref">${others.map((o) => `<option value="${o.id}" ${(b.ref || others[0].id) === o.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></div></div>
        <p class="muted small">Uses the heaviest set you actually logged in that block today, so a big top set pulls this block up with it.</p>` : ''}
      ${b.mode === 'pct' ? `<div class="row3"><div><label class="lab">% of TM</label>${f('pct', b.pct || 75)}</div><div><label class="lab">TM (${u})</label>${f('tmKg', b.tmKg ? W(b.tmKg) : '', 'decimal', 'auto')}</div><div></div></div>` : ''}
      ${b.mode === 'rpe' ? `<p class="muted small">Weight for ${b.reps || '?'} reps at RPE ${b.rpe || 8}, worked out from your best recent sets (logged RPE counts). Rises as you get stronger.</p>` : ''}
      ${b.mode === 'progress' || b.mode === 'pct' ? `<label class="lab">Progression</label><select data-bind="pblock" data-ii="${ii}" data-bi="${bi}" data-f="rule">${Object.entries(RULE_LABEL).map(([k, l]) => `<option value="${k}" ${b.rule === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        ${b.rule !== 'none' ? `<div class="row3"><div><label class="lab">Add (${u})</label>${f('inc', b.inc ? W(b.inc) : '', 'decimal', W(P.stepKg({ ...it, inc: 0 })))}</div>
          <div><label class="lab">Misses → reset</label>${f('failLimit', b.failLimit || '', 'numeric', 'never')}</div>
          <div><label class="lab">Reset %</label>${f('deloadPct', b.failLimit ? Math.round((b.deloadPct ?? 0.1) * 100) : '', 'numeric', '10')}</div></div>` : ''}
        ${b.mode === 'progress' ? `<label class="lab">Starting weight (${u}) <span class="muted small">blank = from your max${b.rpe ? ` at RPE ${b.rpe}` : ' at RPE 8'}</span></label>${f('startKg', b.startKg ? W(b.startKg) : '', 'decimal')}` : ''}` : ''}
    </div>`;
  }).join('')}
  <div class="chips"><button class="chip ghost sm" data-act="pgaddblock" data-ii="${ii}" data-kind="backoff">+ Back-off block</button><button class="chip ghost sm" data-act="pgaddblock" data-ii="${ii}">+ Block</button></div></div>`;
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
      <div class="rihead" data-act="pgopen" data-id="${it.id}"><div class="grow col"><b>${esc(e?.name || 'Deleted exercise')}</b><span class="muted small">${it.blocks?.length ? it.blocks.map((b) => `${b.sets}×${b.rule === 'double' && b.repMax > b.reps ? `${b.reps}–${b.repMax}` : b.reps || '—'}`).join(' + ') : `${it.sets}×${it.rule === 'double' ? `${it.reps}–${it.repMax || it.reps}` : it.reps || '—'}`} · ${ruleShort(it)}</span></div>${icon(open ? 'up' : 'down')}</div>
      ${open ? `<div class="iedit">
        ${weighted ? blockEditor(it, ii) : `<div class="row3"><div><label class="lab">Sets</label>${f('sets', it.sets)}</div>
          <div><label class="lab">Reps</label>${f('reps', it.reps || '')}</div><div></div></div>`}
        ${weighted ? `<label class="check"><input type="checkbox" data-bind="pitem" data-ii="${ii}" data-f="warmup" ${it.warmup ? 'checked' : ''}> Add warm-up sets automatically</label>` : ''}
        <div class="row3"><div><label class="lab">Superset</label><input data-bind="pitem" data-ii="${ii}" data-f="group" value="${esc(it.group || '')}" placeholder="—" maxlength="2"></div><div class="span2 muted small sshelp">Give exercises the same letter (A, B…) to do them back to back.</div></div>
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
      <h2>Phases <span class="muted small">optional</span></h2>
      ${(d.phases || []).map((ph, pi) => `<div class="card phedit">
        <div class="row2"><input data-bind="phase" data-pi="${pi}" data-f="name" value="${esc(ph.name || '')}" placeholder="e.g. Volume"><button class="chip ghost sm" data-act="pgdelphase" data-pi="${pi}">Remove</button></div>
        <div class="row4"><div><label class="lab">From wk</label><input data-bind="phase" data-pi="${pi}" data-f="from" inputmode="numeric" value="${ph.from || ''}"></div>
          <div><label class="lab">To wk</label><input data-bind="phase" data-pi="${pi}" data-f="to" inputmode="numeric" value="${ph.to || ''}"></div>
          <div><label class="lab">Weight %</label><input data-bind="phase" data-pi="${pi}" data-f="intensity" inputmode="numeric" value="${Math.round((ph.intensity || 1) * 100)}"></div>
          <div><label class="lab">Reps</label><input data-bind="phase" data-pi="${pi}" data-f="reps" inputmode="numeric" value="${ph.reps || ''}" placeholder="—"></div></div>
      </div>`).join('')}
      <button class="chip ghost" data-act="pgaddphase">+ Phase</button>
      <p class="muted small">A phase scales the planned weights (e.g. 90% in a volume block) and can set the reps for its weeks.</p>
      ${(() => {
        const nW = d.weeks > 0 ? d.weeks : 0;
        const varied = d.days.some((x) => x.items.some((it) => it.byWeek && Object.keys(it.byWeek).length || (it.blocks || []).some((b) => b.byWeek && Object.keys(b.byWeek).length) || it.weeks));
        if (!nW || (!varied && !st.ew)) return nW ? `<p class="muted small">Every week uses the same plan. <button class="chip ghost sm" data-act="pgweek" data-w="1">Edit week by week</button></p>` : '';
        return `<h2>Editing</h2><div class="chips weekchips"><button class="chip sm ${!st.ew ? 'on' : ''}" data-act="pgweek" data-w="0">All weeks</button>${Array.from({ length: nW }, (_, i) => `<button class="chip sm ${st.ew === i + 1 ? 'on' : ''}" data-act="pgweek" data-w="${i + 1}">W${i + 1}${d.weekLabels?.[i + 1] ? '·' : ''}</button>`).join('')}</div>
          ${st.ew ? `<div class="chips"><span class="muted small">Changes apply to</span><button class="chip sm ${st.escope === 'week' ? 'on' : ''}" data-act="pgscope" data-v="week">Week ${st.ew} only</button><button class="chip sm ${(st.escope || 'rest') === 'rest' ? 'on' : ''}" data-act="pgscope" data-v="rest">Week ${st.ew} and later</button></div>` : '<p class="muted small">Edits here change every week (and clear week-specific values for that field).</p>'}`;
      })()}
      <h2>Training days</h2>
      <div class="chips">${d.days.map((x, i) => `<button class="chip ${i === st.di ? 'on' : ''}" data-act="pgday" data-i="${i}">${esc(x.name || `Day ${i + 1}`)}</button>`).join('')}<button class="chip ghost" data-act="pgaddday">+ Day</button></div>
      <div class="card dayedit">
        <label class="lab">Day name</label><input data-bind="pday" data-f="name" value="${esc(day.name)}">
        <label class="lab">Day notes</label><input data-bind="pday" data-f="notes" value="${esc(day.notes || '')}" placeholder="Optional">
        ${d.days.length > 1 ? `<button class="chip ghost" data-act="pgdelday">Remove this day</button>` : ''}
      </div>
      ${day.items.map((it, ii) => (st.ew && !P.activeIn(it, st.ew) ? `<p class="muted small">${esc(ex(it.exerciseId)?.name || '')} · not in week ${st.ew}</p>` : itemRow(it, ii))).join('')}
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
  st.view ||= 'measure';
  if (st.view === 'photos') return `${sheetHead('Body tracker')}
    <div class="tabs"><button data-act="bodyview" data-v="measure">Measurements</button><button class="on">Photos</button></div>
    <div class="scroll">${photoGrid(st)}</div>`;
  const avg = pts.length >= 4 ? C.movingAverage(pts, 7) : [];
  return `${sheetHead('Body tracker')}
    <div class="tabs"><button class="on">Measurements</button><button data-act="bodyview" data-v="photos">Photos</button></div>
    <div class="chips pad">${measures.map((x) => `<button class="chip ${x.id === st.mid ? 'on' : ''}" data-act="bodym" data-id="${x.id}">${esc(x.name)}</button>`).join('')}<button class="chip ghost" data-act="addmeasure">+ Measure</button></div>
    <div class="scroll">
      ${m ? `<div class="card entry">
        <label class="lab">${esc(m.name)}${u ? ` (${esc(u)})` : ''}</label>
        <div class="row2"><input id="b-val" inputmode="decimal" placeholder="${recs[0] ? show(recs[0].value) : ''}"><input id="b-date" type="date" value="${ui.date}"></div>
        <div class="btns"><button class="primary" data-act="savebody">Save</button>${!['bodyweight', 'bodyfat'].includes(m.id) ? '<button class="danger" data-act="delmeasure">Delete measure</button>' : ''}</div></div>
        <div class="card chartcard">${lineChart(pts, { fmt: (v) => C.num(v, 1), extra: avg.length ? [{ points: avg, color: '#f1f2f4', dash: true }] : [] })}<div class="readout" id="readout">${avg.length ? `Dashed line: 7-entry average · now ${C.num(avg[avg.length - 1].y, 1)} ${esc(u)}` : 'Tap a point for its value'}</div></div>
        ${m.id === 'bodyweight' && S.settings.hcWeight ? `<button class="chip ghost" data-act="hcpull">Pull weights from Health Connect</button>` : ''}
        ${recs.map((r) => `<div class="card brow"><span>${shortDate(r.date)}</span><b>${show(r.value)} ${esc(u)}</b><button class="icon sm" data-act="delrec" data-id="${r.id}" aria-label="Delete">${icon('x')}</button></div>`).join('')}` : ''}
    </div>`;
}

// ---- plate calculator
// Each exercise keeps its own loading: base weight, one or both sides, 2:1 pulley, and plate limits.
function defaultLoading(e) {
  const n = e?.name || '';
  const oneSide = /landmine|t-?bar|meadows/i.test(n);
  const machine = /machine|hack|leg press|sled|smith|lever|plate.?loaded|pendulum|belt squat|cable|pulley/i.test(n);
  return { base: oneSide || machine ? 0 : S.settings.bar || 20, sides: oneSide ? 1 : 2, ratio: 1, limits: {} };
}
function loadingFor(exId) {
  const e = exId && ex(exId);
  const saved = e ? e.loading : S.settings.loading;
  return { ...defaultLoading(e), ...(saved || {}), limits: { ...((saved || {}).limits || {}) } };
}
async function saveLoading(exId, lo) {
  if (exId && ex(exId)) await S.put('exercises', { ...ex(exId), loading: lo });
  else await S.saveSettings({ loading: lo });
}
function plateViz(side, plates, sides) {
  const max = Math.max(...plates, 1);
  const bar = `<div class="sleeve"></div>`;
  const pl = side.map((p) => `<div class="plate" style="height:${34 + (p / max) * 86}px;background:${PALETTE[plates.indexOf(p) % PALETTE.length]}">${C.num(p, 2)}</div>`).join('');
  return `<div class="barviz">${bar}${pl || '<span class="muted small">empty</span>'}</div>`;
}
function sheetPlates(st) {
  const u = unit();
  const plates = S.settings.plates[u] || [];
  const e = st.exId && ex(st.exId);
  st.lo ||= loadingFor(st.exId);
  const lo = st.lo;
  const lim = lo.limits[u] || {};
  st.target ??= '';
  const t = parseFloat(st.target);
  const base = C.toUnit(lo.base || 0, u);
  const r = t > 0 ? C.loadPlan(t, { base, sides: lo.sides, ratio: lo.ratio, plates, limits: lim }) : null;
  const where = lo.sides === 1 ? 'on the loaded side' : 'each side';
  const line = (o) => `${C.num(base, 2)} base + ${C.num(o.sum, 2)} ${where}${lo.ratio === 2 ? ' (÷2)' : ''}: ${o.side.length ? o.side.map((p) => C.num(p, 2)).join(', ') : 'no plates'}`;
  let out = '';
  if (r?.light) out = `<p class="center warn">That's lighter than the empty ${e ? 'machine' : 'bar'} (${C.num(base, 2)} ${u}).</p>`;
  else if (r) {
    out = `${plateViz(r.side, plates, lo.sides)}
      <p class="center plline">${line(r)}</p>
      ${r.ok ? '' : `<div class="plalt">
        <p class="center warn">Can't make exactly ${C.num(t, 2)} ${u} with ${Object.keys(lim).length ? 'these limits' : 'these plates'}.</p>
        ${[['under', r.under], ['over', r.over]].filter(([, o]) => o).map(([k, o]) => `<button class="chip" data-act="pluse" data-v="${o.logged}"><b>${C.num(o.logged, 2)}</b> ${u}<span class="muted small"> · ${o.side.map((p) => C.num(p, 2)).join(', ') || 'no plates'}</span></button>`).join('')}
      </div>`}`;
  }
  const seg = (f, opts) => `<div class="plseg">${opts.map(([v, l]) => `<button class="${lo[f] === v ? 'on' : ''}" data-act="plset" data-f="${f}" data-v="${v}">${l}</button>`).join('')}</div>`;
  const limLabel = (p) => { const L = lim[p]; return L == null ? '∞' : `×${L}`; };
  return `${sheetHead(e ? 'Plates' : 'Plate calculator')}
    <div class="scroll form plsheet">
      ${e ? `<p class="muted small plfor">Saved for <b>${esc(e.name)}</b></p>` : `<p class="muted small plfor">Default for exercises without their own setup</p>`}
      <div class="pltarget"><button class="icon" data-act="plstep" data-v="-1">−</button><input id="pl-t" data-bind="pl" data-f="target" inputmode="decimal" value="${esc(st.target)}" placeholder="Weight (${u})"><button class="icon" data-act="plstep" data-v="1">+</button></div>
      <div id="pl-out">${out}</div>
      <div class="card plsetup">
        <div class="plrow"><span>Empty weight</span><input id="pl-b" data-bind="pl" data-f="base" inputmode="decimal" value="${C.num(base, 2)}"><em>${u}</em></div>
        <div class="plrow"><span>Loaded</span>${seg('sides', [[2, 'Both sides'], [1, 'One side']])}</div>
        <div class="plrow"><span>Pulley</span>${seg('ratio', [[1, '1:1'], [2, '2:1, log half']])}</div>
        <div class="plrow col"><span>Most of each plate ${lo.sides === 1 ? 'on the loaded side' : 'per side'} <em class="muted">(tap to change)</em></span>
          <div class="pllimits">${plates.map((p) => `<button class="${lim[p] === 0 ? 'off' : lim[p] != null ? 'set' : ''}" data-act="pllimit" data-v="${p}"><b>${C.num(p, 2)}</b><span>${limLabel(p)}</span></button>`).join('')}</div>
          ${Object.keys(lim).length ? `<button class="linkbtn" data-act="plreset">Clear limits</button>` : ''}
        </div>
      </div>
      <p class="muted small">Empty weight is what you'd log with nothing loaded (bar, sled or handle). One side: landmines, T-bars, single-arm levers. 2:1 pulley: you log half of what's loaded. Plate sizes you own are in Settings; limits here are for this exercise only.</p>
    </div>`;
}
function openPlates(exId, kg, setId) {
  push({ type: 'plates', exId, setId, target: kg > 0 ? String(C.num(C.toUnit(kg, unit()), 2)) : '' });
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

// ---- adjust the plan from inside a workout: today only, or written back into the program
function sheetAdjust(st) {
  const p = S.get('programs', st.prog);
  const item = p && P.findItem(p, st.item);
  if (!item) return sheetHead('Adjust plan') + '<p class="pad">This program item no longer exists.</p>';
  const plans = P.plannedBlocks(p, item, st.wk, st.date);
  st.vals ||= Object.fromEntries(plans.map((pl) => [pl.block.id, { sets: pl.block.sets, reps: pl.block.reps, repMax: pl.block.repMax || 0, rpe: pl.block.rpe || 0, pct: pl.block.pct || 0, mode: pl.block.mode }]));
  const scopes = [['today', 'Today only', "This workout. Progression treats it as a one-off: no step up or down."],
    ['week', `Week ${st.wk} only`, 'Every session of this slot in this week of the program.'],
    ['rest', 'From now on', `Week ${st.wk} and every later week, and today's remaining sets.`],
    ['all', 'All weeks', 'The whole program, including past weeks for future runs.']];
  const f = (bid, k, v, mode = 'numeric', ph = '') => `<input data-bind="adj" data-b="${bid}" data-f="${k}" inputmode="${mode}" value="${v || ''}" placeholder="${ph}">`;
  return `${sheetHead(`Adjust · ${esc(ex(st.exId)?.name || '')}`)}
    <div class="scroll form">
      ${plans.map((pl) => { const v = st.vals[pl.block.id]; return `<div class="blockedit"><b>${esc(pl.block.name)}</b>
        <div class="row4"><div><label class="lab">Sets</label>${f(pl.block.id, 'sets', v.sets)}</div>
          <div><label class="lab">Reps</label>${f(pl.block.id, 'reps', v.reps)}</div>
          <div><label class="lab">to</label>${f(pl.block.id, 'repMax', v.repMax, 'numeric', '—')}</div>
          <div><label class="lab">${v.mode === 'pct' ? '% 1RM' : 'RPE'}</label>${v.mode === 'pct' ? f(pl.block.id, 'pct', v.pct, 'decimal') : f(pl.block.id, 'rpe', v.rpe, 'decimal', '—')}</div></div></div>`; }).join('')}
      <label class="lab">Apply to</label>
      <div class="scopes">${scopes.map(([k, l, d]) => `<button class="scope ${st.scope === k ? 'on' : ''}" data-act="adjscope" data-v="${k}"><b>${l}</b><span class="muted small">${d}</span></button>`).join('')}</div>
      <button class="primary wide" data-act="adjapply">Apply</button>
    </div>`;
}

// ---- maxes: the 1RM per lift that programs plan from
function sheetMaxes(st) {
  const act = P.active();
  const progIds = new Set(act ? act.days.flatMap((d) => d.items.flatMap((it) => [it.exerciseId, ...Object.values(it.byWeek || {}).map((w) => w.exerciseId).filter(Boolean)])) : []);
  const weighted = S.data.exercises.filter((e) => e.type === 'weight_reps');
  const withData = weighted.filter((e) => progIds.has(e.id) || e.max1rm || S.data.sets.some((s) => s.exerciseId === e.id && C.isWork(s) && s.kg > 0));
  const q = (st.q || '').toLowerCase();
  const row = (e) => {
    const m = P.maxInfo(e.id);
    const src = !m.value ? 'Not set — tap to add' : m.manual >= m.logged ? `You set it${m.manualDate ? ` · ${shortDate(m.manualDate)}` : ''}` : `From ${W(m.set.kg)}×${m.set.reps}${m.set.rpe ? ` @${m.set.rpe}` : ''} · ${shortDate(m.set.date)}`;
    return `<button class="maxrow" data-act="setmax" data-id="${e.id}"><span><b>${esc(e.name)}</b><small>${src}</small></span><em class="${m.value ? '' : 'muted'}">${m.value ? `${W(m.value)} ${unit()}` : '—'}</em></button>`;
  };
  const inProg = withData.filter((e) => progIds.has(e.id) && e.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  const others = withData.filter((e) => !progIds.has(e.id) && e.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  return `${sheetHead('My maxes')}
    <div class="searchwrap"><input id="max-q" type="search" placeholder="Find a lift" value="${esc(st.q || '')}"></div>
    <div class="scroll">
      <p class="muted small">Programs plan every %-of-max, RPE and first-time weight from these. Each one is the higher of what you enter and what your logged sets show, so a strong set raises it automatically. Enter a 1RM or any recent set like <b>185x8</b>.</p>
      ${inProg.length ? `<h2>In ${esc(act.name)}</h2>${inProg.map(row).join('')}` : ''}
      ${others.length ? `<h2>${inProg.length ? 'Other lifts' : 'Your lifts'}</h2>${others.map(row).join('')}` : ''}
    </div>`;
}

// ---- program file import
function sheetProgImport(st) {
  let preview = '';
  if (st.doc) {
    const v = validateProgram(st.doc);
    const names = new Set();
    for (const w of st.doc.weeks || []) for (const d of w.days || []) for (const it of d.items || []) names.add(String(it.exercise || ''));
    const newNames = [...names].filter((n) => n && !S.data.exercises.some((e) => e.name.toLowerCase() === n.toLowerCase()));
    preview = `<div class="card ${v.errors.length ? 'bad' : 'ok'}"><b>${esc(st.doc.program?.name || 'Program')}</b>
      <p>${v.stats.weeks} weeks · ${v.stats.days} training days · ${v.stats.slots} exercise slots · ${names.size} exercises (${newNames.length} new)</p>
      ${v.errors.length ? `<p><b>Can't import:</b></p><ul>${v.errors.slice(0, 8).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${v.warnings.length ? `<details><summary>${v.warnings.length} warning${v.warnings.length === 1 ? '' : 's'}</summary><ul>${v.warnings.slice(0, 20).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
      ${newNames.length ? `<details><summary>New exercises</summary><p class="small">${newNames.map(esc).join(', ')}</p><p class="muted small">They're created with category, type and form photos matched from the exercise library, and video links from the file.</p></details>` : ''}
      ${!v.errors.length ? `<button class="primary wide" data-act="doprogimport">Import program</button>` : ''}</div>`;
  }
  return `${sheetHead('Import a program')}
    <div class="scroll form">
      <p>Pick an <b>AFS Lift program file</b> (.json). Make one from a program PDF with the <i>afs-lift-program-json</i> skill in Claude; later, the app will do this itself with your Claude key.</p>
      <label class="filebtn primary">Choose file<input type="file" id="pi-file" accept=".json,application/json" hidden></label>
      <details><summary>Or paste the JSON</summary><textarea id="pi-text" rows="6" placeholder='{"format":"afs-lift-program", …}'>${esc(st.text || '')}</textarea><button class="wide" data-act="pireadtext">Check it</button></details>
      ${st.err ? `<div class="card bad"><p>${esc(st.err)}</p></div>` : ''}
      ${preview}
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
function sheetSettings(st) {
  const s = S.settings;
  st.after = async (layer) => {
    if (st.focus === 'warmups') { $('#warmups', layer)?.scrollIntoView(); st.focus = null; }
    const el = $('#hc-status', layer);
    if (!el) return;
    const a = await hcAvailable();
    el.textContent = a.available ? 'Health Connect is available. Connect once, then pick what to sync.' : `Not available: ${a.reason || 'install Health Connect from the Play Store'}`;
  };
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
      <h2 id="warmups">Warm-ups</h2>
      <p class="muted small">Each line is one warm-up scheme, as % of your heaviest working set for that exercise today, rounded to your plates. Use <b>bar</b> for the empty bar. A program's warm-up count picks the line (a "2–3" uses the ${s.warmupRange === 'low' ? 'low' : 'high'} end); with no count, you choose when you tap + Warm-up.</p>
      ${[1, 2, 3, 4].map((c) => `<label class="lab">${c} set${c === 1 ? '' : 's'}</label><input id="st-wu${c}" data-setting value="${esc(C.formatWarmupTemplate(P.warmupTemplate(c)))}" placeholder="e.g. 50% x5, 75% x3">`).join('')}
      <label class="lab">For a range like "2–3"</label>${sel('st-wurange', [['high', 'Use the high end'], ['low', 'Use the low end']], s.warmupRange || 'high')}
      <h2>Health Connect</h2>
      <div id="hc-status" class="muted small">Checking…</div>
      <button class="wide" data-act="hcconnect">Connect to Health Connect</button>
      <label class="check"><input type="checkbox" id="st-hcw" data-setting ${s.hcWeight ? 'checked' : ''}> Sync body weight both ways</label>
      <label class="check"><input type="checkbox" id="st-hcx" data-setting ${s.hcWorkouts ? 'checked' : ''}> Save workouts when I tap Finish workout</label>
      <h2>Claude</h2>
      <label class="lab">API key <span class="muted small">for generating programs; stays on this phone</span></label><input id="st-key" data-setting type="password" autocomplete="off" value="${esc(s.apiKey || '')}" placeholder="sk-ant-…">
      <label class="lab">Model</label><input id="st-model" data-setting value="${esc(s.model || 'claude-sonnet-5-5')}">
      <h2>Data</h2>
      <button class="wide danger" data-act="eraseall">Erase all data on this device</button>
      <p class="muted small">Removes every workout, exercise, program, body entry, photo and setting. Export a backup first if you might want it back.</p>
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

// ---- weekly report
function weekSummary(ws) {
  const we = C.addDays(ws, 7);
  const sets = S.data.sets.filter((s) => s.date >= ws && s.date < we);
  const work = sets.filter(C.isWork);
  const dates = [...new Set(work.map((s) => s.date))].sort();
  let mins = 0;
  for (const d of dates) {
    const w = S.get('notes', 'w|' + d);
    if (w?.start && w?.end) { mins += (w.end - w.start) / 60000; continue; }
    const ats = sets.filter((s) => s.date === d && s.at > 1e12).map((s) => s.at);
    if (ats.length > 1) mins += (Math.max(...ats) - Math.min(...ats)) / 60000 + 3;
  }
  const prs = [];
  for (const exId of new Set(work.map((s) => s.exerciseId))) {
    const p = prsFor(exId);
    for (const s of work) if (s.exerciseId === exId && p.has(s.id)) prs.push(s);
  }
  const vol = work.reduce((a, s) => a + (s.kg || 0) * (s.reps || 0), 0);
  const muscles = C.setsByCategory(S.data.sets, ex, ws, we);
  const doneDates = [...new Set(S.data.sets.filter(C.isDone).filter((s) => s.date < we).map((s) => s.date))];
  return { ws, we, dates, sets: work.length, mins: Math.round(mins), vol, prs, muscles, streak: C.weekStreak(doneDates, C.addDays(we, -1), S.settings.weekStart) };
}
function deltaTag(a, b, fmt = (x) => x) {
  const d = a - b;
  if (!b && !a) return '';
  if (Math.abs(d) < 1e-9) return '<span class="muted small">same as the week before</span>';
  return `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${fmt(Math.abs(d))} vs the week before</span>`;
}
function sheetReport(st) {
  const cur = C.weekStartOf(today(), S.settings.weekStart);
  st.ws ||= C.addDays(cur, -7);
  const w = weekSummary(st.ws);
  const prev = weekSummary(C.addDays(st.ws, -7));
  const label = `${shortDate(w.ws)} – ${shortDate(C.addDays(w.we, -1))}`;
  const muscles = [...w.muscles].map(([cid, n]) => [S.get('categories', cid), n]).filter(([c]) => c).sort((a, b) => b[1] - a[1]);
  const byEx = new Map();
  for (const s of S.data.sets) if (s.date >= w.ws && s.date < w.we && C.isWork(s)) byEx.set(s.exerciseId, (byEx.get(s.exerciseId) || 0) + (s.kg || 0) * (s.reps || 0));
  const topLifts = [...byEx].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const kU = (v) => `${C.num(C.toUnit(v, unit()) / 1000, 1)}k ${unit()}`;
  return `${sheetHead('Weekly report')}
    <div class="weeknav"><button class="icon" data-act="repweek" data-d="-7">${icon('back')}</button><b>${st.ws === cur ? 'This week' : st.ws === C.addDays(cur, -7) ? 'Last week' : label}</b><button class="icon flip" data-act="repweek" data-d="7" ${st.ws >= cur ? 'disabled' : ''}>${icon('back')}</button></div>
    <div class="scroll">
      <p class="muted small center">${label}</p>
      ${w.dates.length ? `
      <div class="report">
        <div class="rbig"><b>${w.dates.length}</b><span>workout${w.dates.length === 1 ? '' : 's'}</span>${deltaTag(w.dates.length, prev.dates.length)}</div>
        <div class="rgrid">
          <div><b>${w.mins ? `${Math.floor(w.mins / 60) ? Math.floor(w.mins / 60) + 'h ' : ''}${w.mins % 60}m` : '—'}</b><span>training time</span></div>
          <div><b>${kU(w.vol)}</b><span>lifted</span>${deltaTag(w.vol, prev.vol, kU)}</div>
          <div><b>${w.sets}</b><span>working sets</span></div>
          <div><b>${w.streak}</b><span>week streak</span></div>
        </div>
      </div>
      <h2>New PRs (${w.prs.length})</h2>
      ${w.prs.length ? w.prs.slice(0, 12).map((s) => `<div class="card prrow" data-act="openex" data-id="${s.exerciseId}" data-date="${s.date}" style="--cat:${cat(ex(s.exerciseId)).color}"><span class="pr">${icon('trophy')}</span><div><b>${esc(ex(s.exerciseId)?.name)}</b><span class="muted small">${shortDate(s.date)}</span></div><span>${fmtSet(s, ex(s.exerciseId))}</span></div>`).join('') : '<p class="muted">No new PRs this week.</p>'}
      <h2>Muscles trained</h2>
      <div class="card mcard">${muscles.map(([c, n]) => `<div class="mrow"><span class="mname">${esc(c.name)}</span><div class="mbar"><i style="width:${(n / Math.max(...muscles.map((m) => m[1]))) * 100}%;background:${c.color}"></i></div><b>${n}</b><span class="mdiff muted">sets</span></div>`).join('') || '<p class="muted small">—</p>'}</div>
      <h2>Most volume</h2>
      ${topLifts.map(([id, v]) => `<div class="card brow" data-act="openex" data-id="${id}"><span>${esc(ex(id)?.name)}</span><b>${kU(v)}</b></div>`).join('')}
      <h2>Workouts</h2>
      ${w.dates.map((d) => { const n = S.get('notes', d); return `<div class="card brow" data-act="gotodate" data-date="${d}"><span>${dateLabel(d)}${dateLabel(d).includes(',') ? '' : ` · ${shortDate(d)}`}</span><b>${S.data.sets.filter((s) => s.date === d && C.isWork(s)).length} sets</b>${n ? `<span class="snote">${esc(n.text)}</span>` : ''}</div>`; }).join('')}
      ` : `<div class="empty"><p class="muted">No workouts logged this week.</p></div>`}
    </div>`;
}

// ---- progress photos
function photoGrid(st) {
  const photos = [...S.data.photos].sort((a, b) => (a.date < b.date ? 1 : -1));
  st.pick ||= [];
  return `<div class="photobar"><label class="filebtn primary sm">+ Add photo<input type="file" id="photo-file" accept="image/*" hidden></label>
      <button class="chip" data-act="photocmp" ${st.pick.length < 2 ? 'disabled' : ''}>Compare ${st.pick.length ? `(${st.pick.length})` : ''}</button></div>
    <p class="muted small">Tap up to 4 photos to compare them side by side. Photos stay on this phone (and in full backups).</p>
    <div class="photogrid">${photos.map((p) => `<button class="ph ${st.pick.includes(p.id) ? 'on' : ''}" data-act="photopick" data-id="${p.id}"><img src="${p.data}" alt=""><span>${shortDate(p.date)}</span>${st.pick.includes(p.id) ? `<i>${st.pick.indexOf(p.id) + 1}</i>` : ''}</button>`).join('') || '<p class="muted">No photos yet.</p>'}</div>`;
}
function sheetPhotoCompare(st) {
  const list = st.ids.map((id) => S.get('photos', id)).filter(Boolean).sort((a, b) => (a.date < b.date ? -1 : 1));
  return `${sheetHead('Compare')}
    <div class="scroll"><div class="cmpgrid n${list.length}">${list.map((p) => `<figure><img src="${p.data}" alt=""><figcaption>${shortDate(p.date)}<button class="icon sm" data-act="delphoto" data-id="${p.id}" aria-label="Delete photo">${icon('x')}</button></figcaption></figure>`).join('')}</div>
    ${list.length > 1 ? `<p class="muted small center">${Math.round((C.parseIso(list[list.length - 1].date) - C.parseIso(list[0].date)) / 864e5)} days apart</p>` : ''}</div>`;
}
async function compressImage(file, max = 1280) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const cv = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---- strength score
function bodyweightKg() {
  const r = S.data.records.filter((x) => x.measureId === 'bodyweight').sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  return r?.value || 0;
}
function scoreExercise(key) {
  const mapped = S.settings.scoreMap?.[key];
  if (mapped && ex(mapped)) return ex(mapped);
  const L = C.SCORE_LIFTS[key];
  const cands = S.data.exercises.filter((e) => L.match.test(e.name) && !L.avoid.test(e.name));
  const count = (e) => S.data.sets.filter((s) => s.exerciseId === e.id && C.isWork(s)).length;
  return cands.sort((a, b) => count(b) - count(a))[0] || null;
}
function liftBest(key, bw) {
  const e = scoreExercise(key);
  if (!e) return null;
  const since = C.addDays(today(), -180);
  let best = null;
  for (const s of S.data.sets) {
    if (s.exerciseId !== e.id || !C.isWork(s) || s.date < since || !(s.reps > 0)) continue;
    // bodyweight pulls count your bodyweight plus anything added
    const load = e.type === 'reps' ? bw + (s.kg || 0) : s.kg || 0;
    const v = C.e1rm(load, s.reps);
    if (!best || v > best.e1) best = { e1: v, set: s };
  }
  if (!best) return { e, e1: 0 };
  const rowAdj = key === 'pull' && /row/i.test(e.name) ? 0.75 : 1;
  return { e, e1: best.e1, set: best.set, score: C.liftScore(best.e1 / rowAdj, bw, key, S.settings.sex, S.settings.age), ratio: best.e1 / bw };
}
function sheetStrength(st) {
  st.view ||= 'level';
  const bw = bodyweightKg();
  const keys = Object.keys(C.SCORE_LIFTS);
  const res = Object.fromEntries(keys.map((k) => [k, bw ? liftBest(k, bw) : null]));
  const scored = keys.filter((k) => res[k]?.score > 0);
  const overall = scored.length ? Math.round(scored.reduce((a, k) => a + res[k].score, 0) / scored.length) : 0;
  const profile = `<div class="card form profile">
      <div class="row3"><div><label class="lab">Sex</label><select data-score="sex"><option value="m" ${S.settings.sex !== 'f' ? 'selected' : ''}>Male</option><option value="f" ${S.settings.sex === 'f' ? 'selected' : ''}>Female</option></select></div>
      <div><label class="lab">Age</label><input data-score="age" inputmode="numeric" value="${S.settings.age || ''}" placeholder="—"></div>
      <div><label class="lab">Body weight</label><button class="chip ghost bwbtn" data-act="open" data-sheet="body">${bw ? `${W(bw)} ${unit()}` : 'Add'}</button></div></div></div>`;
  if (!bw) return `${sheetHead('Strength score')}<div class="scroll">${profile}<div class="empty"><p class="muted">Log your body weight in the Body tracker first; the score is relative to it.</p></div></div>`;
  let body = '';
  if (st.view === 'level') {
    body = `<div class="scorebig"><b>${overall || '—'}</b><span>${overall ? C.scoreLevel(overall) : 'Log the main lifts to get a score'}</span><div class="scorebar"><i style="width:${overall}%"></i>${[30, 50, 70, 85].map((t) => `<em style="left:${t}%"></em>`).join('')}</div>
      <div class="scorelabels"><span>Beginner</span><span>Novice</span><span>Intermediate</span><span>Advanced</span><span>Elite</span></div></div>
      ${keys.map((k) => { const r = res[k]; return `<div class="card liftrow" ${r?.e ? `data-act="openex" data-id="${r.e.id}"` : ''}><div><b>${C.SCORE_LIFTS[k].label}</b><span class="muted small">${r?.e ? esc(r.e.name) : 'no matching exercise'}</span></div>
        <div class="lscore"><b>${r?.score || '—'}</b><span class="muted small">${r?.score ? C.scoreLevel(r.score) : r?.e ? 'no sets in 6 months' : ''}</span></div></div>`; }).join('')}`;
  } else if (st.view === 'max') {
    body = `<table class="rmtable"><thead><tr><th>Lift</th><th>Best e1RM</th><th>× body weight</th></tr></thead><tbody>
      ${keys.map((k) => { const r = res[k]; return `<tr ${r?.set ? `data-act="gotodate" data-date="${r.set.date}"` : ''}><td><b>${C.SCORE_LIFTS[k].label}</b><span class="muted small block">${r?.e ? esc(r.e.name) : '—'}</span></td><td>${r?.e1 ? `${C.num(C.toUnit(r.e1, unit()), 1)} ${unit()}` : '—'}${r?.set ? `<span class="muted small block">${shortDate(r.set.date)}</span>` : ''}</td><td><b>${r?.ratio ? C.num(r.ratio, 2) + '×' : '—'}</b></td></tr>`; }).join('')}
      </tbody></table><p class="muted small">Best estimated one-rep max from the last 6 months. Bodyweight pulls include your body weight.</p>`;
  } else {
    const weakest = scored.length > 1 ? scored.reduce((a, k) => (res[k].score < res[a].score ? k : a)) : null;
    body = `<div class="card mcard">${keys.map((k) => { const sc = res[k]?.score || 0; const d = sc - overall; if (!sc) return `<div class="mrow bal"><span class="mname">${C.SCORE_LIFTS[k].label}</span><span class="muted small">not logged</span><b>—</b><span></span></div>`; return `<div class="mrow bal"><span class="mname">${C.SCORE_LIFTS[k].label}</span><div class="mbar center0"><i style="left:${d < 0 ? 50 + d / 2 : 50}%;width:${Math.abs(d) / 2}%;background:${d < 0 ? 'var(--bad)' : 'var(--ok)'}"></i><em style="left:50%"></em></div><b>${sc || '—'}</b><span class="mdiff ${d > 0 ? 'up' : d < 0 ? 'down' : 'muted'}">${sc ? (d > 0 ? '+' : '') + d : ''}</span></div>`; }).join('')}
      <p class="muted small">Each lift against your overall score (${overall}). Bars to the left are lagging.</p></div>
      ${weakest ? `<div class="card upnext"><span class="muted small">WEAK LINK</span><h3>${C.SCORE_LIFTS[weakest].label}</h3><p class="muted">Bringing it up to your average would lift your overall score the most.</p></div>` : ''}`;
  }
  return `${sheetHead('Strength score')}
    <div class="tabs">${[['level', 'Level'], ['max', 'Max'], ['balance', 'Balance']].map(([k, l]) => `<button class="${st.view === k ? 'on' : ''}" data-act="scoreview" data-v="${k}">${l}</button>`).join('')}</div>
    <div class="scroll">${profile}${body}
      <h2>Which exercise counts</h2>
      ${keys.map((k) => `<div class="maprow"><span>${C.SCORE_LIFTS[k].label}</span><select data-scoremap="${k}"><option value="">Auto${res[k]?.e && !S.settings.scoreMap?.[k] ? ` (${esc(res[k].e.name)})` : ''}</option>${S.data.exercises.filter((e) => e.type === 'weight_reps' || e.type === 'reps').sort((a, b) => a.name.localeCompare(b.name)).map((e) => `<option value="${e.id}" ${S.settings.scoreMap?.[k] === e.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></div>`).join('')}
      <p class="muted small">AFS Lift's own rough guide: each lift is scored against a bodyweight multiple a well-trained lifter of your sex and age would hit (that scores 75). It's for tracking yourself over time, not a ranking.</p>
    </div>`;
}

// ---- 1000 lb club
function clubData() {
  const now = today();
  const out = {};
  for (const k of C.CLUB_LIFTS) {
    const e = scoreExercise(k);
    if (!e || e.type !== 'weight_reps') { out[k] = { e: null, cur: 0 }; continue; }
    const sets = S.data.sets.filter((s) => s.exerciseId === e.id && C.isWork(s) && s.kg > 0 && s.reps > 0);
    const weekly = C.weeklyBestE1rm(sets);
    const info = P.maxInfo(e.id);
    const lastDate = sets.reduce((a, s) => (s.date > a ? s.date : a), '');
    const firstDate = sets.reduce((a, s) => (!a || s.date < a ? s.date : a), '');
    const singles = sets.filter((s) => s.reps === 1 && s.date >= C.addDays(now, -365));
    const tested = singles.reduce((a, s) => Math.max(a, s.kg), 0);
    out[k] = {
      e, weekly, lastDate, tested,
      ageWeeks: firstDate ? (C.parseIso(now) - C.parseIso(firstDate)) / (7 * 864e5) : 0,
      // Club max: best estimate from a 1–10 rep set in the last 12 months (or all time if none), or your entered max if higher.
      cur: Math.max(info.manual || 0, (C.trailingBest(weekly, 365).filter((p) => p.date >= C.addDays(now, -365)).pop()?.y) || weekly.reduce((a, p) => Math.max(a, p.y), 0)),
      manualOnly: !info.logged && info.manual > 0,
      curve: C.progressCurve(weekly),
      sinceBest: (() => { const lb = C.progressCurve(weekly).lastBestDate; return lb ? (C.parseIso(now) - C.parseIso(lb)) / (7 * 864e5) : null; })(),
    };
  }
  return out;
}
const Wr = (kg) => C.num(C.toUnit(kg, unit()), unit() === 'lb' ? 0 : 1);
const lbOrKg = (kg) => `${Wr(kg)} ${unit()}`;
const perWk = (kg) => { const v = C.toUnit(kg, unit()); return v < 0.05 ? 'flat' : `+${C.num(v, v < 1 ? 2 : 1)} ${unit()}/wk`; };
const pctWk = (p) => (p > 0 ? `+${C.num(p * 100, p < 0.001 ? 2 : 1)}%/wk` : 'flat');
const fmtWeeks = (w) => (w == null ? null : w === Infinity || w > 520 ? '10+ years' : w < 1 ? '<1 week' : `${Math.ceil(w)} wk`);
const perMonth = (kgPerWeek) => { const m = C.toUnit(Math.abs(kgPerWeek) * 4.345, unit()); return m < 0.5 ? 'flat' : `${kgPerWeek >= 0 ? '+' : '−'}${C.num(m, unit() === 'lb' ? 0 : 1)} ${unit()}/mo`; };
const fmtWhen = (weeks) => {
  if (weeks == null) return null;
  if (weeks <= 0) return 'now';
  if (weeks > 156) return 'more than 3 years out';
  const d = C.parseIso(C.addDays(today(), Math.round(weeks * 7)));
  return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
};
function sheetClub(st) {
  const d = clubData();
  const L = C.CLUB_LIFTS;
  const lab = (k) => (k === 'hpress' ? 'Bench' : C.SCORE_LIFTS[k].label);
  const cur = Object.fromEntries(L.map((k) => [k, d[k].cur]));
  const curve = Object.fromEntries(L.map((k) => [k, d[k].curve || {}]));
  const total = L.reduce((a, k) => a + cur[k], 0);
  const have = L.filter((k) => d[k].cur > 0);
  const clubKg = (lb) => lb * C.KG_PER_LB;
  st.club ||= C.CLUBS_LB.find((lb) => total < clubKg(lb)) || C.CLUBS_LB[C.CLUBS_LB.length - 1];
  const goal = clubKg(st.club);
  const togo = Math.max(0, goal - total);
  const tg = C.clubTargets(cur, goal);
  const wk = C.weeksToClubCurve(cur, curve, goal);
  const rateNow = L.reduce((a, k) => a + C.rateAt(curve[k].b, curve[k].tNow), 0);
  const rateYear = L.reduce((a, k) => a + C.rateAt(curve[k].b, curve[k].tNow, 52), 0);
  const bw = bodyweightKg();

  if (st.edit) {
    return `${sheetHead('Club lifts', `<button class="chip" data-act="clubedit">Done</button>`)}
      <div class="scroll">
        <h2>Which exercise counts</h2>
        ${L.map((k) => `<div class="maprow"><span>${lab(k)}</span><select data-scoremap="${k}"><option value="">Auto${d[k].e && !S.settings.scoreMap?.[k] ? ` (${esc(d[k].e.name)})` : ''}</option>${S.data.exercises.filter((e) => e.type === 'weight_reps').sort((a, b) => a.name.localeCompare(b.name)).map((e) => `<option value="${e.id}" ${S.settings.scoreMap?.[k] === e.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></div>`).join('')}
        <p class="muted small">Shared with the Strength score.</p>
        <h2>How it's worked out</h2>
        <p class="muted small">Maxes are the ones your programs plan from (My maxes): the higher of a max you entered and the best estimate from your logged sets. Each lift's share of a club splits it about 35 / 25 / 40 (squat / bench / deadlift), a common shape for a raw total; a lift already past its share keeps it and the rest is split between the other two. Your club max for each lift is your best estimated 1RM from a set of 1–10 reps in the last 12 months, or a max you entered if that's higher; the chart uses the same rule week by week. The projection fits a curve to your own new bests on each lift. Time on that curve only counts weeks you actually trained the lift, and a plateau only counts its first 3 weeks, so breaks and long stalls aren't held against you. The curve is logarithmic, the usual shape of long-term strength gains: your gain per week is roughly your curve's size divided by how many progressing weeks you've put in, so it keeps shrinking. It's fitted to your new bests from your last 52 training weeks on the lift (all of them if there are fewer than 3). "More of progressing training" is how many more such weeks each lift needs; the date assumes they start now and run back to back.</p>
      </div>`;
  }

  // ladder: 0 → 1500 with a tick for each club
  const top = Math.max(clubKg(1500), total);
  const ladder = `<div class="ladder"><i style="width:${(total / top) * 100}%"></i>${C.CLUBS_LB.map((lb) => `<em class="${total >= clubKg(lb) ? 'hit' : ''} ${lb === st.club ? 'sel' : ''}" style="left:${(clubKg(lb) / top) * 100}%"><span>${lb}</span></em>`).join('')}</div>`;

  let when;
  if (have.length < 3) when = 'Log all three lifts or set their maxes to get a date.';
  else if (total >= goal) when = `You're in on estimated maxes.`;
  else if (wk == null) when = 'Not enough new bests yet to draw your progress curve.';
  else when = `<b>${fmtWeeks(wk)}</b> more of progressing training gets you there${wk === Infinity ? '' : ` (${fmtWhen(wk)} if it starts now)`}<span class="block small">Total gaining ${perWk(rateNow)} now, slowing to ${perWk(rateYear)} after another year of progress</span>`;

  // what's holding it back (most important first, at most three)
  const notes = [];
  for (const k of L) {
    const r = d[k];
    if (!r.e) notes.push(`<b>${lab(k)}</b>: no matching exercise. Tap Lifts to pick one.`);
    else if (!r.cur) notes.push(`<b>${lab(k)}</b>: nothing logged. Tap its 1RM to set one.`);
    else if (r.manualOnly) notes.push(`<b>${lab(k)}</b> is a max you entered, with no logged sets to trend.`);
    else if (r.lastDate && r.lastDate < C.addDays(today(), -56)) notes.push(`<b>${lab(k)}</b> not trained since ${shortDate(r.lastDate)}; the max may be stale.`);
  }
  if (have.length === 3 && total < goal) {
    for (const k of L) { const r = d[k]; if (r.curve && r.curve.b === 0) notes.push(`<b>${lab(k)}</b>'s new bests aren't climbing, so it adds nothing to the projection.`); }
    const lag = L.map((k) => [k, total * C.CLUB_SPLIT[k] - cur[k]]).sort((a, b) => b[1] - a[1])[0];
    if (lag[1] > total * 0.03) notes.push(`<b>${lab(lag[0])}</b> is light for your other two: about ${lbOrKg(total * C.CLUB_SPLIT[lag[0]])} would match them.`);
    const big = L.map((k) => [k, Math.max(0, tg[k] - cur[k])]).sort((a, b) => b[1] - a[1])[0];
    if (big[1] > 0) notes.push(`<b>${lab(big[0])}</b> carries the most of the ${lbOrKg(togo)} left (+${lbOrKg(big[1])}).`);
    for (const k of L) { const r = d[k]; if (r.curve?.b > 0 && r.sinceBest >= 6 && !(r.lastDate && r.lastDate < C.addDays(today(), -56))) notes.push(`<b>${lab(k)}</b>: no new best in ${Math.round(r.sinceBest)} weeks. The plateau is left out, so its weeks count from when it moves again.`); }
  }
  const tested = L.reduce((a, k) => a + (d[k].tested || 0), 0);
  if (total >= goal && tested < goal) notes.push(`<b>On paper only</b>: your heaviest singles this year total ${tested ? lbOrKg(tested) : 'nothing yet'}. Test them to make it official.`);

  // chart: total over time + pace + the club line
  const tb = Object.fromEntries(L.map((k) => [k, C.trailingBest(d[k].weekly || [], 365)]));
  const weeks = [...new Set(L.flatMap((k) => tb[k].map((p) => p.date)))].sort();
  const at = (k, date) => { let y = 0; for (const p of tb[k]) { if (p.date > date) break; y = p.date >= C.addDays(date, -365) ? p.y : 0; } return y; };
  const pts = weeks.filter((date) => L.every((k) => at(k, date) > 0)).map((date) => ({ date, y: C.toUnit(L.reduce((a, k) => a + at(k, date), 0), unit()) }));
  if (pts.length && total > 0) pts.push({ date: today(), y: C.toUnit(total, unit()) }); // today = the header total (includes entered maxes)
  const extra = [];
  if (pts.length > 1) {
    let end = today();
    if (wk != null && wk > 0) {
      const w = Math.min(Math.max(wk, 26), 104);
      end = C.addDays(today(), Math.round(w * 7));
      const n = 16;
      extra.push({ points: Array.from({ length: n + 1 }, (_, i) => { const t = (w * i) / n; return { date: C.addDays(today(), Math.round(t * 7)), y: C.toUnit(C.projectTotal(cur, curve, t), unit()) }; }), color: 'var(--accent)', dash: true });
    }
    extra.push({ points: [{ date: pts[0].date, y: C.toUnit(goal, unit()) }, { date: end, y: C.toUnit(goal, unit()) }], color: '#8a8f98', dash: true });
  }

  const cols = L.map((k) => {
    const r = d[k];
    const gap = Math.max(0, tg[k] - cur[k]);
    const eta = !r.cur ? '—' : gap <= 0 ? 'There' : r.curve?.b > 0 ? `${fmtWeeks(C.weeksAt(cur[k], tg[k], r.curve.b, r.curve.tNow))} more` : r.curve?.b === 0 ? 'Stalled' : 'Need more data';
    return `<div class="clcol">
      <span class="muted small">${lab(k)}</span>
      ${r.e ? `<button class="clmax ${r.cur ? '' : 'none'}" data-act="setmax" data-id="${r.e.id}">${r.cur ? Wr(r.cur) : 'Set'}</button>` : '<b class="clmax none">—</b>'}
      <div class="clbar"><i style="width:${tg[k] > 0 ? Math.min(100, (cur[k] / tg[k]) * 100) : 0}%"></i></div>
      <span>${r.cur ? (gap > 0 ? `+${Wr(gap)} to ${Wr(tg[k])}` : `Past ${Wr(goal * C.CLUB_SPLIT[k])}`) : '—'}</span>
      <span class="muted">${r.curve?.b != null ? perWk(C.rateAt(r.curve.b, r.curve.tNow)) : 'No trend yet'}</span>
      <span class="cleta">${eta}</span>
    </div>`;
  }).join('');

  return `${sheetHead('Lifting clubs', `<button class="chip ghost" data-act="clubedit">Lifts</button>`)}
    <div class="tabs">${C.CLUBS_LB.map((lb) => `<button class="${st.club === lb ? 'on' : ''}" data-act="clubpick" data-v="${lb}">${lb}${total >= clubKg(lb) ? ' ✓' : ''}</button>`).join('')}</div>
    <div class="clubfit">
      <div class="clubhead">
        <div><b>${total ? Wr(total) : '—'}</b><span class="muted"> / ${st.club} lb${unit() === 'kg' ? ` (${C.num(C.toUnit(goal, 'kg'), 1)} kg)` : ''}</span></div>
        <span class="muted small">${total >= goal ? 'Reached' : total ? `${lbOrKg(togo)} to go` : ''}${bw && total ? ` · ${C.num(total / bw, 2)}× BW` : ''}</span>
      </div>
      ${ladder}
      <p class="clwhen">${when}</p>
      ${pts.length > 1 ? `<div class="clchart">${lineChart(pts, { fmt: (v) => C.num(v, 0), extra, h: 120, dots: false })}</div>` : ''}
      <div class="clcols">${cols}</div>
      ${notes.length ? `<div class="clnotes">${notes.slice(0, 3).map((n) => `<p>${n}</p>`).join('')}</div>` : ''}
    </div>`;
}

// ---- program generator (Claude)
const GEN_TOOL = {
  name: 'create_program',
  description: 'Return the complete training program.',
  input_schema: {
    type: 'object',
    required: ['name', 'notes', 'weeks', 'days'],
    properties: {
      name: { type: 'string' },
      notes: { type: 'string', description: 'Short overview: goal, how progression works, warm-up and what to do after a missed session.' },
      weeks: { type: 'integer' },
      deload_weeks: { type: 'array', items: { type: 'integer' } },
      phases: { type: 'array', items: { type: 'object', required: ['name', 'from', 'to'], properties: { name: { type: 'string' }, from: { type: 'integer' }, to: { type: 'integer' }, intensity_pct: { type: 'number' }, reps: { type: 'integer' } } } },
      days: {
        type: 'array',
        items: {
          type: 'object',
          required: ['name', 'items'],
          properties: {
            name: { type: 'string' },
            notes: { type: 'string' },
            items: {
              type: 'array',
              items: {
                type: 'object',
                required: ['exercise', 'category', 'type', 'sets', 'reps', 'prescription', 'progression'],
                properties: {
                  exercise: { type: 'string', description: 'Use the exact name from the library list when one fits.' },
                  category: { type: 'string', description: 'Muscle group, e.g. Chest, Back, Legs, Shoulders, Biceps, Triceps, Core, Cardio' },
                  type: { type: 'string', enum: ['weight_reps', 'reps', 'distance_time', 'time'] },
                  sets: { type: 'integer' },
                  reps: { type: 'integer', description: 'Reps per set (bottom of the range for rep-range progression).' },
                  rep_max: { type: 'integer', description: 'Top of the range, only for rep-range progression.' },
                  prescription: { type: 'string', enum: ['weight', 'pct', 'rpe'] },
                  pct: { type: 'number', description: '% of training max when prescription is pct' },
                  rpe: { type: 'number', description: 'Target RPE when prescription is rpe' },
                  progression: { type: 'string', enum: ['linear', 'double', 'none'] },
                  increment_kg: { type: 'number' },
                  superset: { type: 'string', description: 'Same letter for exercises done back to back, else empty' },
                  warmup: { type: 'boolean' },
                  note: { type: 'string', description: 'One short coaching cue' },
                  blocks: {
                    type: 'array',
                    description: 'Optional. Use when one exercise has differently progressed groups of sets, e.g. a heavy top set then back-off sets. When present it replaces sets/reps/prescription for this exercise.',
                    items: { type: 'object', required: ['name', 'sets', 'reps', 'source'], properties: {
                      name: { type: 'string' }, sets: { type: 'integer' }, reps: { type: 'integer' }, rep_max: { type: 'integer' },
                      rpe: { type: 'number' },
                      source: { type: 'string', enum: ['progress', 'rpe', 'pct', 'relative'], description: 'progress = last time then progression; rpe = from estimated max at that RPE; pct = % of training max; relative = % of the first block as lifted today' },
                      progression: { type: 'string', enum: ['linear', 'double', 'none'] }, pct: { type: 'number' }, relative_pct: { type: 'number' },
                    } },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};
function sheetGenerate(st) {
  st.f ||= { goal: 'Strength', level: 'Intermediate', days: 4, minutes: 60, weeks: 8, equipment: ['Barbell', 'Dumbbells', 'Cable machine', 'Pull-up bar', 'Bench'], limits: '', extra: '' };
  const f = st.f;
  const eq = ['Barbell', 'Dumbbells', 'Kettlebells', 'Cable machine', 'Machines', 'Pull-up bar', 'Bench', 'Squat rack', 'Bands', 'Cardio machines'];
  if (st.result) {
    const r = st.result;
    return `${sheetHead('Generated program')}
      <div class="scroll"><h2>${esc(r.name)}</h2><p class="prognotes">${esc(r.notes || '')}</p>
      <p class="muted small">${r.weeks} weeks · ${r.days.length} days a week${(r.deload_weeks || []).length ? ` · deload week ${r.deload_weeks.join(', ')}` : ''}${(r.phases || []).length ? ` · ${r.phases.map((p) => esc(p.name)).join(' → ')}` : ''}</p>
      ${r.days.map((d) => `<section class="card pday"><h3>${esc(d.name)}</h3>${d.notes ? `<p class="exnotes">${esc(d.notes)}</p>` : ''}
        ${d.items.map((it) => `<div class="pitem"><div><b>${esc(it.exercise)}</b><span class="muted small">${it.prescription === 'pct' ? `${it.pct}% TM` : it.prescription === 'rpe' ? `RPE ${it.rpe}` : it.progression}${it.superset ? ` · superset ${esc(it.superset)}` : ''}${S.data.exercises.some((e) => e.name.toLowerCase() === it.exercise.toLowerCase()) ? '' : ' · new exercise'}</span>${it.note ? `<span class="coach">${esc(it.note)}</span>` : ''}</div><span class="tgt">${it.sets}×${it.rep_max ? `${it.reps}–${it.rep_max}` : it.reps}</span></div>`).join('')}</section>`).join('')}
      <div class="btns"><button class="primary" data-act="gensave">Save and edit</button><button data-act="genagain">Start over</button></div></div>`;
  }
  const sel = (k, opts) => `<select data-gen="${k}">${opts.map((o) => `<option ${f[k] === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
  return `${sheetHead('Generate a program')}
    <div class="scroll form">
      ${S.settings.apiKey ? '' : `<div class="card bad"><b>Needs your Claude API key</b><p>Add it in More → Settings. It stays on this phone and is only used when you tap Generate.</p></div>`}
      <div class="row2"><div><label class="lab">Goal</label>${sel('goal', ['Strength', 'Muscle size', 'Strength and size', 'Powerlifting meet prep', 'General fitness', 'Athletic performance'])}</div>
        <div><label class="lab">Experience</label>${sel('level', ['Beginner', 'Intermediate', 'Advanced'])}</div></div>
      <div class="row3"><div><label class="lab">Days / week</label><input data-gen="days" inputmode="numeric" value="${f.days}"></div>
        <div><label class="lab">Minutes</label><input data-gen="minutes" inputmode="numeric" value="${f.minutes}"></div>
        <div><label class="lab">Weeks</label><input data-gen="weeks" inputmode="numeric" value="${f.weeks}"></div></div>
      <label class="lab">Equipment</label>
      <div class="chips">${eq.map((x) => `<button class="chip sm ${f.equipment.includes(x) ? 'on' : ''}" data-act="geneq" data-v="${x}">${x}</button>`).join('')}</div>
      <label class="lab">Injuries or limits</label><textarea data-gen="limits" rows="2" placeholder="e.g. cranky left shoulder, no overhead pressing">${esc(f.limits)}</textarea>
      <label class="lab">Anything else</label><textarea data-gen="extra" rows="2" placeholder="e.g. bring up my bench, keep deadlifts once a week">${esc(f.extra)}</textarea>
      <button class="primary wide" data-act="generate" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Claude is writing your program…' : 'Generate with Claude'}</button>
      ${st.error ? `<div class="card bad"><b>Couldn't generate</b><p>${esc(st.error)}</p></div>` : ''}
      <p class="muted small">Sends these answers, your exercise list and your recent best lifts to Claude. You review the result before anything is saved.</p>
    </div>`;
}
async function generateProgram(f) {
  const best = [];
  for (const e of S.data.exercises) {
    const e1 = P.recentE1rm(e.id);
    if (e1) best.push(`${e.name}: e1RM ${C.num(e1, 1)} kg`);
  }
  const prompt = `Design a training program for me in AFS Lift, my workout log app.

Goal: ${f.goal}
Experience: ${f.level}
Days per week: ${f.days}
Session length: about ${f.minutes} minutes
Length: ${f.weeks} weeks
Equipment: ${f.equipment.join(', ') || 'bodyweight only'}
Injuries or limits: ${f.limits || 'none'}
Other wishes: ${f.extra || 'none'}
Body weight: ${bodyweightKg() ? C.num(bodyweightKg(), 1) + ' kg' : 'unknown'}

Recent best lifts (estimated 1RM):
${best.slice(0, 40).join('\n') || 'no history yet'}

Exercises already in my library (reuse these names exactly when they fit):
${S.data.exercises.map((e) => e.name).join(', ')}

How the app works, so use its features properly:
- prescription "weight" + progression "linear": add weight when all sets hit the reps; "double": rep range (reps..rep_max), add weight at the top of the range.
- prescription "pct": % of a training max (90% of e1RM by default); with progression the training max rises after a fully completed session.
- prescription "rpe": the app suggests a weight from the lifter's recent e1RM for that RPE.
- Phases scale planned weights (intensity_pct, 100 = no change) and can set reps for their weeks. Deload weeks drop weights automatically.
- Supersets: give exercises in the same day the same letter.
Keep each session realistic for the time given. Call create_program with the full program.`;
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': S.settings.apiKey.trim(), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model: S.settings.model || 'claude-sonnet-5-5', max_tokens: 12000, tools: [GEN_TOOL], tool_choice: { type: 'tool', name: 'create_program' }, messages: [{ role: 'user', content: prompt }] }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error?.message || `Claude API returned ${res.status}`);
  const tool = (j.content || []).find((c) => c.type === 'tool_use');
  if (!tool?.input?.days?.length) throw new Error('Claude did not return a program. Try again.');
  return tool.input;
}
async function saveGenerated(r) {
  const days = [];
  for (const d of r.days) {
    const items = [];
    for (const it of d.items) {
      const { ex: e } = await X.findOrCreate(String(it.exercise), { category: it.category, type: it.type });
      const item = P.newItem(e.id);
      Object.assign(item, {
        sets: Math.max(1, it.sets || 3), reps: it.reps || 0, repMax: it.rep_max || 0,
        mode: e.type === 'weight_reps' ? it.prescription || 'weight' : 'weight', pct: it.pct || 75, rpe: it.rpe || 8,
        rule: e.type === 'weight_reps' ? (it.progression === 'double' && !(it.rep_max > it.reps) ? 'linear' : it.progression || 'linear') : 'none',
        inc: it.increment_kg > 0 ? it.increment_kg : 0, group: (it.superset || '').toUpperCase(), warmup: !!it.warmup, note: it.note || '',
      });
      if (e.type === 'weight_reps' && it.blocks?.length) {
        const ids = it.blocks.map(() => S.uid());
        item.blocks = it.blocks.map((b, bi) => ({ ...P.newBlock(b.name), id: ids[bi], sets: b.sets || 1, reps: b.reps || 0, repMax: b.rep_max || 0, rpe: b.rpe || 0,
          mode: b.source === 'relative' && bi > 0 ? 'relative' : b.source === 'relative' ? 'progress' : b.source || 'progress',
          rule: b.progression === 'double' && !(b.rep_max > b.reps) ? 'linear' : b.progression || 'linear', pct: b.pct || 75, relPct: b.relative_pct || 80, ref: bi > 0 ? ids[0] : '' }));
        Object.assign(item, { sets: item.blocks[0].sets, reps: item.blocks[0].reps });
      }
      items.push(item);
    }
    days.push({ id: S.uid(), name: d.name, notes: d.notes || '', items });
  }
  const p = { ...P.newProgram(), name: r.name, notes: r.notes || '', weeks: r.weeks || 0, deloadWeeks: r.deload_weeks || [], days,
    phases: (r.phases || []).map((ph) => ({ name: ph.name, from: ph.from, to: ph.to, intensity: (ph.intensity_pct || 100) / 100, reps: ph.reps || 0 })) };
  await S.put('programs', p);
  return p;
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
// Adds an exercise to the day's workout with planned sets, aimed from its last session.
async function addToWorkout(exId) {
  const e = ex(exId);
  const date = ui.date;
  if (setsOn(date, exId).length) { render(); document.getElementById('wx-' + exId)?.scrollIntoView({ block: 'center' }); return; }
  let prevDay = null;
  for (const s of setsFor(exId)) if (s.date < date && C.isDone(s) && (!prevDay || s.date > prevDay)) prevDay = s.date;
  const prev = prevDay ? setsOn(prevDay, exId).filter((s) => C.isWork(s)) : [];
  const sg = e.type === 'weight_reps' && prev.length ? C.suggestFree(prev, e.increment > 0 ? e.increment : C.defaultStepKg(unit())) : null;
  const n = Math.max(1, Math.min(prev.length || 3, 6));
  const t0 = Date.now();
  const sets = Array.from({ length: n }, (_, i) => {
    const pv = prev[i] || prev[prev.length - 1] || {};
    const kg = sg ? sg.kg : pv.kg || 0, reps = sg ? sg.reps : pv.reps || 0;
    return { id: S.uid() + i, date, exerciseId: exId, kg, reps, dist: pv.dist || 0, secs: pv.secs || 0, note: '', t: t0 + i, done: false, tkg: kg, treps: reps };
  });
  await S.putMany('sets', sets);
  render();
  setTimeout(() => document.getElementById('wx-' + exId)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
}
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
  } else if (st.purpose === 'superset') {
    ui.stack.pop();
    const xs = st.ssFor || st.swapFor ? { date: st.date, exId: st.ssFor || st.swapFor, pseudo: true } : top();
    if (d.id === xs.exId) return (xs.pseudo ? render() : renderLayer());
    const cur = P.supersets(xs.date);
    const mine = cur.find((g) => g.includes(xs.exId));
    const other = cur.find((g) => g.includes(d.id));
    let groups = cur.filter((g) => g !== mine && g !== other);
    groups.push([...new Set([...(mine || [xs.exId]), ...(other || [d.id])])]);
    P.setSupersets(xs.date, groups).then(() => { toast(`Superset with ${ex(d.id)?.name}`); (xs.pseudo ? render() : renderLayer()); });
    return;
  } else if (st.purpose === 'swap') {
    ui.stack.pop();
    const xs = st.ssFor || st.swapFor ? { date: st.date, exId: st.ssFor || st.swapFor, pseudo: true } : top();
    const tagged = setsOn(xs.date, xs.exId).find((s) => s.prog && s.run && !C.isDone(s));
    const go = async (scope) => {
      const n = await P.swapExercise(xs.date, xs.exId, d.id, scope);
      xs.exId = d.id; xs.sel = null;
      toast(n ? `Swapped ${n} planned set${n === 1 ? '' : 's'}${scope === 'rest' ? ' (and the rest of this program run)' : ''}` : 'Swapped');
      (xs.pseudo ? render() : renderLayer());
    };
    if (!setsOn(xs.date, xs.exId).some((s) => !C.isDone(s))) { if (xs.pseudo) return addToWorkout(d.id); xs.exId = d.id; return renderLayer(); }
    if (!tagged) return go('once');
    const from = ex(xs.exId), to = ex(d.id);
    const close = from && to && (from.categoryId === to.categoryId) && (X.norm(from.name).split(' ').filter((w) => X.norm(to.name).split(' ').includes(w)).length >= 1);
    modal(`<p>Swap to <b>${esc(to?.name)}</b> for…</p><div class="btns col2">
      <button data-m="once">Just this workout</button><button data-m="rest">The rest of this run</button>
      <button class="${close ? 'primary' : ''}" data-m="keep">Replace in program · keep progression<span class="muted small block">${close ? 'Close variant: your weights carry over' : 'Weights carry over from ' + esc(from?.name || '')}</span></button>
      <button class="${close ? '' : 'primary'}" data-m="fresh">Replace in program · start fresh<span class="muted small block">Weights from your max on ${esc(to?.name || '')}</span></button></div>`)
      .then(async (c) => {
        if (!c) return;
        if (c === 'once' || c === 'rest') return go(c);
        const p = structuredClone(S.get('programs', tagged.prog));
        P.replaceInProgram(p, tagged.item, d.id, tagged.wk, c === 'keep');
        await S.put('programs', p);
        await P.refreshSession(S.get('programs', p.id), tagged.wk, tagged.dy, xs.date);
        xs.exId = d.id; xs.sel = null;
        toast(`Replaced in the program${c === 'keep' ? ', progression kept' : ''}`);
        (xs.pseudo ? render() : renderLayer());
      });
    return;
  } else if (st.purpose === 'merge') {
    ui.stack.pop();
    const from = ex(st.mergeFrom), into = ex(d.id);
    if (!from || !into || from.id === into.id) return renderLayer();
    confirmBox(`Merge <b>${esc(from.name)}</b> into <b>${esc(into.name)}</b>? Its ${setsFor(from.id).length} logged sets move over and it's removed.`, 'Merge', true).then(async (ok) => {
      if (!ok) return;
      await S.putMany('sets', setsFor(from.id).map((x) => ({ ...x, exerciseId: into.id })));
      for (const p of S.data.programs) {
        const json = JSON.stringify(p);
        if (json.includes(from.id)) await S.put('programs', JSON.parse(json.split(`"${from.id}"`).join(`"${into.id}"`)));
      }
      await S.put('exercises', { ...into, aliases: [...new Set([...(into.aliases || []), from.name, ...(from.aliases || [])])], formUrl: into.formUrl || from.formUrl || '', fedb: into.fedb || from.fedb || '', notes: [into.notes, from.notes].filter(Boolean).join('\n') });
      await S.del('exercises', from.id);
      ui.stack = ui.stack.filter((x) => x.exId !== from.id);
      toast(`Merged into ${into.name}`);
      render();
    });
    return;
  } else if (st.purpose === 'progress') {
    ui.prog.exId = d.id; ui.prog.metric = null; pop();
  } else {
    ui.stack.pop();
    addToWorkout(d.id);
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
  const vals = { kg: 0, reps: 0, dist: 0, secs: 0, note: ($('#in-note')?.value || '').trim(), rpe: top().effort || 0, kind: top().kind || undefined };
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
    const todays = setsOn(st.date, e.id);
    const planned = todays.find((s) => !C.isDone(s) && !s.skipped && (s.kind === 'warm') === (vals.kind === 'warm'));
    const tag = [...todays].reverse().find((s) => s.prog && s.item);
    set = planned ? { ...planned, ...vals, done: true }
      : { id: S.uid(), date: st.date, exerciseId: e.id, ...vals, t: Date.now(), done: true,
          ...(tag ? { prog: tag.prog, run: tag.run, wk: tag.wk, dy: tag.dy, item: tag.item, block: tag.block, extra: true } : {}) };
  }
  const wasEdit = sel && C.isDone(sel);
  if (!wasEdit) set.at = Date.now();
  await S.put('sets', set);
  st.sel = null;
  st.effort = undefined;
  st.kind = undefined;
  toast(prsFor(e.id).has(set.id) ? 'New PR! Saved.' : wasEdit ? 'Updated' : 'Saved');
  await P.refreshRelative(set);
  if (!wasEdit) afterSet(st, e, set);
  renderLayer();
};
A.skipset = async () => {
  const st = top();
  const s = S.get('sets', st.sel);
  await S.put('sets', { ...s, skipped: true });
  st.sel = null;
  toast("Skipped. It won't count as a miss.");
  renderLayer();
};
A.unskip = async () => {
  const st = top();
  const s = S.get('sets', st.sel);
  const { skipped, ...rest } = s;
  void skipped;
  await S.put('sets', rest);
  st.sel = null;
  renderLayer();
};
A.adjust = () => {
  const st = top();
  const tagged = setsOn(st.date, st.exId).find((s) => s.prog && s.item);
  push({ type: 'adjust', date: st.date, exId: st.exId, prog: tagged.prog, item: tagged.item, wk: tagged.wk, dy: tagged.dy, scope: 'today', vals: null });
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
  if (((e.type === 'weight_reps' || e.type === 'reps') && !(s.reps > 0)) || (e.type === 'weight_reps' && !(s.kg > 0))) return push({ type: 'exercise', exId: s.exerciseId, date: s.date, sel: s.id });
  await S.put('sets', { ...s, done: true, at: Date.now() });
  await P.refreshRelative(s);
  if (s.kind !== 'warm' && S.settings.autoTimer && !P.supersetOf(s.date, s.exerciseId)) Timer.start(restFor(e, s));
  else if (P.supersetOf(s.date, s.exerciseId)) { const g = P.supersetOf(s.date, s.exerciseId); if (g[g.length - 1] === s.exerciseId && S.settings.autoTimer) Timer.start(restFor(e, s)); }
  render();
};

// After a set: rest timer, or move to the next exercise in a superset (rest after the last one).
// Rest: the program item's rest if this set came from a program, else the exercise's, else the default.
function restFor(e, set) {
  if (set?.prog && set.item) {
    const p = S.get('programs', set.prog);
    const it = p && P.findItem(p, set.item);
    const r = it && P.itemAt(it, set.wk).rest;
    if (r > 0) return r;
  }
  return e.rest || S.settings.rest;
}
function afterSet(st, e, set) {
  const grp = P.supersetOf(st.date, e.id);
  if (!grp) {
    if (set.kind !== 'warm' && S.settings.autoTimer) Timer.start(restFor(e, set));
    return;
  }
  const i = grp.indexOf(e.id);
  if (i < grp.length - 1) {
    st.exId = grp[i + 1];
    toast(`Superset → ${ex(grp[i + 1])?.name}`);
  } else {
    if (S.settings.autoTimer) Timer.start(restFor(e, set));
    const firstLeft = setsOn(st.date, grp[0]).some((s) => !C.isDone(s));
    if (firstLeft) st.exId = grp[0];
  }
  st.tab = 'track';
}
A.kind = (d, el) => {
  top().kind = d.v;
  el.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === d.v));
};
A.ssnext = () => {
  const st = top();
  const g = P.supersetOf(st.date, st.exId);
  if (!g) return;
  st.exId = g[(g.indexOf(st.exId) + 1) % g.length];
  st.sel = null; st.effort = undefined; st.kind = undefined;
  renderLayer();
};
A.addwarm = async () => {
  const st = top();
  const e = ex(st.exId);
  const work = parseFloat($('#in-w')?.value) || 0;
  const workKg = work ? C.fromUnit(work, unit()) : Math.max(0, ...setsOn(st.date, e.id).filter((s) => s.kind !== 'warm').map((s) => s.kg || 0));
  const step = e.increment > 0 ? e.increment : C.defaultStepKg(unit());
  const ramp = C.warmupFromTemplate(workKg, P.warmupTemplate(3), S.settings.bar || 20, step);
  if (!ramp.length) return toast('Enter a working weight well above the bar first.');
  const existing = setsOn(st.date, e.id);
  const t0 = (existing.length ? Math.min(...existing.map((s) => s.t || 0)) : Date.now()) - 1000;
  const tagged = existing.find((s) => s.prog);
  const tag = tagged ? { prog: tagged.prog, run: tagged.run, wk: tagged.wk, dy: tagged.dy, item: tagged.item } : {};
  await S.putMany('sets', ramp.map((w, i) => ({ id: S.uid() + 'w' + i, date: st.date, exerciseId: e.id, kg: w.kg, reps: w.reps, dist: 0, secs: 0, note: '', t: t0 + i, done: false, kind: 'warm', ...tag })));
  toast(`${ramp.length} warm-up sets added`);
  renderLayer();
};
A.sslink = () => push({ type: 'picker', purpose: 'superset' });
A.swap = () => push({ type: 'picker', purpose: 'swap' });
A.finish = async () => {
  const date = ui.date;
  const done = setsOn(date).filter(C.isDone);
  const ats = done.map((s) => s.at).filter((t) => t > 1e12);
  const end = date === today() ? Date.now() : (ats.length ? Math.max(...ats) + 120000 : 0);
  const start = ats.length ? Math.min(...ats) - 120000 : 0;
  const rec = { id: 'w|' + date, start, end, hc: false };
  if (S.settings.hcWorkouts && start && end > start) {
    const exNames = [...new Set(done.map((s) => ex(s.exerciseId)?.name).filter(Boolean))];
    const prog = done.find((s) => s.prog) && S.get('programs', done.find((s) => s.prog).prog);
    try {
      await hcSaveWorkout({ start, end, title: prog ? `${prog.name}: ${prog.days[done.find((s) => s.prog).dy]?.name || 'Workout'}` : 'Strength training', notes: `${exNames.join(', ')} · ${done.length} sets` });
      rec.hc = true;
    } catch (e) { toast(`Health Connect: ${e.message || e}`); }
  }
  await S.put('notes', rec);
  toast('Workout finished');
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
  const obj = { ...base, name, categoryId: catId, type: $('#ee-type').value, increment: inc > 0 ? C.fromUnit(inc, unit()) : 0, rest: rest > 0 ? rest : 0, notes: $('#ee-notes').value.trim(), fav: $('#ee-fav').checked,
    formUrl: $('#ee-form').value.trim(), fedb: st.fedb !== undefined ? st.fedb : base.fedb || '' };
  if (!st.exId && st.fedb === undefined) await X.autofill(obj);
  await S.put('exercises', obj);
  ui.stack.pop();
  if (!st.exId && st.returnTo) {
    const picker = top();
    if (picker?.type === 'picker') A.pick({ id: obj.id });
    else renderLayer();
  } else render();
};
A.pireadtext = () => { const st = top(); try { st.doc = JSON.parse(st.text || ''); st.err = ''; } catch (e) { st.doc = null; st.err = `Not valid JSON: ${e.message}`; } renderLayer(); };
A.doprogimport = async () => {
  const st = top();
  try {
    const { program, createdExercises } = await importProgram(st.doc);
    ui.stack.pop();
    push({ type: 'program', id: program.id });
    toast(`Imported ${program.name}${createdExercises.length ? ` · ${createdExercises.length} new exercises` : ''}`);
  } catch (e) { st.err = e.message || String(e); renderLayer(); }
};
A.adjscope = (d) => { top().scope = d.v; renderLayer(); };
A.adjapply = async () => {
  const st = top();
  const p = structuredClone(S.get('programs', st.prog));
  const item = P.findItem(p, st.item);
  const plans = P.plannedBlocks(p, item, st.wk, st.date);
  if (st.scope === 'today') {
    // rewrite today's unlogged sets for this item; mark the session as adjusted (neutral for progression)
    const todays = S.data.sets.filter((s) => s.date === st.date && s.item === st.item && s.run === p.run?.id && s.kind !== 'warm');
    const del = [], put = [];
    for (const pl of plans) {
      const v = st.vals[pl.block.id];
      const mine = todays.filter((s) => (s.block || s.item) === pl.block.id && !s.extra);
      const done = mine.filter((s) => C.isDone(s));
      const open = mine.filter((s) => !C.isDone(s)).sort(C.setOrder);
      const reps = v.reps || pl.reps;
      for (const s of done) put.push({ ...s, adjusted: true });
      const wantOpen = Math.max(0, (v.sets || 1) - done.length);
      open.slice(wantOpen).forEach((s) => del.push(s.id));
      open.slice(0, wantOpen).forEach((s) => put.push({ ...s, reps, treps: reps, rpeTarget: v.rpe || s.rpeTarget, adjusted: true }));
      const proto = open[0] || mine[0];
      for (let i = open.length; i < wantOpen; i++) put.push({ ...proto, id: S.uid() + 'a' + i, reps, done: false, skipped: undefined, at: undefined, t: (proto?.t || Date.now()) + 50 + i, rpeTarget: v.rpe || proto?.rpeTarget || 0, adjusted: true });
    }
    await S.delMany('sets', del);
    await S.putMany('sets', put);
    toast('Changed for today only');
  } else {
    for (const pl of plans) {
      const v = st.vals[pl.block.id];
      const patch = { sets: v.sets, reps: v.reps, repMax: v.repMax > v.reps ? v.repMax : 0 };
      if (v.mode === 'pct') patch.pct = v.pct; else patch.rpe = v.rpe;
      if (patch.repMax) patch.rule = 'double';
      P.patchBlock(p, st.item, pl.baseBlock.id, patch, st.wk, st.scope);
    }
    await S.put('programs', p);
    const n = await P.refreshSession(S.get('programs', p.id), st.wk, st.dy, st.date);
    toast(st.scope === 'week' ? `Week ${st.wk} updated` : st.scope === 'rest' ? 'Program updated from now on' : 'Program updated for all weeks');
    void n;
  }
  pop();
};
A.mergeex = () => push({ type: 'picker', purpose: 'merge', mergeFrom: top().exId });
// Set a max: a 1RM, or a set like "185x8" / "185 x 8 @ 9" that the app converts.
A.setmax = async (d) => {
  const e = ex(d.id);
  const m = P.maxInfo(d.id);
  const v = await promptBox(`${esc(e.name)}: your 1RM in ${unit()}, or a recent set like 185x8 (add @9 for RPE)`, m.manual ? W(m.manual) : '');
  if (v === null) return;
  const t = v.trim().toLowerCase();
  let kg = 0;
  const mm = t.match(/^([\d.]+)\s*[x×*]\s*(\d+)(?:\s*@\s*([\d.]+))?/);
  if (mm) kg = C.e1rmAt(C.fromUnit(parseFloat(mm[1]), unit()), parseInt(mm[2], 10), mm[3] ? parseFloat(mm[3]) : 10);
  else if (parseFloat(t) > 0) kg = C.fromUnit(parseFloat(t), unit());
  await S.put('exercises', { ...e, max1rm: kg > 0 ? kg : 0, maxDate: kg > 0 ? today() : '' });
  // re-aim any unfinished program workout that uses this lift
  const act = P.active();
  if (act) { const nx = P.status(act).next; if (nx?.pending) await P.refreshSession(act, nx.wk, nx.dy, nx.pending.date); }
  toast(kg > 0 ? `${e.name}: 1RM ${W(kg)} ${unit()}` : 'Cleared');
  if (top()?.type === 'maxes') renderLayer(); else render();
};
A.eraseall = async () => {
  if (!(await confirmBox('Erase <b>all</b> data on this device? Workouts, exercises, programs, body data, photos and settings. This can\'t be undone.', 'Erase everything', true))) return;
  await S.eraseAll();
  await seedIfEmpty();
  ui.stack = []; ui.tab = 'log'; ui.date = today();
  render();
  toast('All data erased');
};
A.libpick = (d) => { top().fedb = d.id; fillLibPicker(top()); };
A.openurl = (d) => installUpdate(d.url);
A.picknew = async (d) => {
  const { ex: e } = await X.findOrCreate(d.name);
  A.pick({ id: e.id });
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
A.pgaddblock = (d) => {
  const it = top().draft.days[top().di].items[Number(d.ii)];
  if (!it.blocks?.length) it.blocks = P.blocksOf(it).map((x) => ({ ...x }));
  if (it.blocks.length === 1 && it.blocks[0].name === 'Working sets') it.blocks[0].name = 'Top set';
  const blk = d.kind === 'backoff' ? P.newBlock('Back-off', it.blocks[0].id) : { ...P.newBlock('Block'), mode: 'progress' };
  it.blocks.push(blk);
  renderLayer();
};
A.pgdelblock = (d) => {
  const it = top().draft.days[top().di].items[Number(d.ii)];
  const gone = it.blocks.splice(Number(d.bi), 1)[0];
  for (const b of it.blocks) if (b.ref === gone.id) b.ref = it.blocks.find((x) => x !== b)?.id || '';
  if (it.blocks.length === 1 && it.blocks[0].mode === 'relative') it.blocks[0].mode = 'progress';
  renderLayer();
};
A.pgweek = (d) => { const st = top(); st.ew = Number(d.w) || 0; st.escope ||= 'rest'; renderLayer(); };
A.pgscope = (d) => { top().escope = d.v; renderLayer(); };
A.pgaddphase = () => {
  const d = top().draft;
  d.phases ||= [];
  const last = d.phases[d.phases.length - 1];
  const from = last ? (last.to || last.from) + 1 : 1;
  d.phases.push({ name: `Phase ${d.phases.length + 1}`, from, to: from + 3, intensity: 1, reps: 0 });
  renderLayer();
};
A.pgdelphase = (d) => { top().draft.phases.splice(Number(d.pi), 1); renderLayer(); };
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
  // re-plan an in-progress workout of this program so it reflects the edit
  const saved = S.get('programs', d.id);
  let refreshed = 0;
  if (saved.run && !saved.run.ended) {
    const nx = P.status(saved).next;
    if (nx?.pending) refreshed = await P.refreshSession(saved, nx.wk, nx.dy, nx.pending.date);
  }
  ui.stack.pop();
  if (!st.id) push({ type: 'program', id: d.id });
  else render();
  if (refreshed) toast("Today's remaining sets updated");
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
  if (m.id === 'bodyweight' && S.settings.hcWeight) hcSaveWeight(value, date).catch((e) => toast(`Health Connect: ${e.message || e}`));
  toast('Saved');
  renderLayer();
};
A.bodyview = (d) => { top().view = d.v; renderLayer(); };
A.photopick = (d) => {
  const st = top();
  const i = st.pick.indexOf(d.id);
  if (i >= 0) st.pick.splice(i, 1);
  else if (st.pick.length < 4) st.pick.push(d.id);
  else return toast('Compare up to 4 at a time.');
  renderLayer();
};
A.photocmp = () => push({ type: 'photocmp', ids: [...top().pick] });
A.delphoto = async (d) => {
  if (!(await confirmBox('Delete this photo?', 'Delete', true))) return;
  await S.del('photos', d.id);
  const st = top();
  st.ids = st.ids.filter((x) => x !== d.id);
  const body = ui.stack.find((x) => x.type === 'body');
  if (body?.pick) body.pick = body.pick.filter((x) => x !== d.id);
  if (!st.ids.length) pop(); else renderLayer();
};
A.hcpull = async () => {
  try {
    const list = await hcReadWeights(365);
    const byDate = new Map();
    for (const w of list) byDate.set(C.isoDate(w.at), w.kg); // last reading of the day wins
    const add = [...byDate].filter(([date]) => !S.data.records.some((r) => r.measureId === 'bodyweight' && r.date === date)).map(([date, kg]) => ({ id: 'hc' + date, measureId: 'bodyweight', date, value: kg, note: 'Health Connect' }));
    await S.putMany('records', add);
    toast(add.length ? `Added ${add.length} weigh-ins from Health Connect` : 'Nothing new in Health Connect');
    renderLayer();
  } catch (e) { toast(`Health Connect: ${e.message || e}`); }
};
A.hcconnect = async () => {
  const a = await hcAvailable();
  if (!a.available) return toast(a.reason || 'Health Connect is not available');
  try {
    const r = await hcConnect();
    await S.saveSettings({ hcWeight: r.weightRead || r.weightWrite, hcWorkouts: r.workouts });
    toast(`Connected · weight ${r.weightWrite ? 'on' : 'off'} · workouts ${r.workouts ? 'on' : 'off'}`);
    renderLayer();
  } catch (e) { toast(`Health Connect: ${e.message || e}`); }
};
A.repweek = (d) => { const st = top(); const cur = C.weekStartOf(today(), S.settings.weekStart); const n = C.addDays(st.ws, Number(d.d)); if (n <= cur) { st.ws = n; renderLayer(); } };
A.scoreview = (d) => { top().view = d.v; renderLayer(); };
A.wplates = () => {
  const order = dayOrder(ui.date, dayGroups(ui.date));
  const sets = order.flatMap((id) => setsOn(ui.date, id).filter((x) => x.kind !== 'warm'));
  const next = sets.find((x) => !C.isDone(x)) || sets[sets.length - 1];
  const e = next && ex(next.exerciseId);
  if (!e || e.type !== 'weight_reps') return push({ type: 'plates' });
  openPlates(e.id, next.kg || next.tkg, next.id);
};
A.plset = async (d) => { const st = top(); st.lo[d.f] = Number(d.v); await saveLoading(st.exId, st.lo); renderLayer(); };
A.pllimit = async (d) => {
  const st = top(); const u = unit(); const p = Number(d.v);
  const lim = (st.lo.limits[u] ||= {});
  const cycle = [undefined, 0, 1, 2, 3, 4, 5, 6];
  const i = cycle.indexOf(lim[p]);
  const nx = cycle[(i + 1) % cycle.length];
  if (nx === undefined) delete lim[p]; else lim[p] = nx;
  await saveLoading(st.exId, st.lo); renderLayer();
};
A.plreset = async () => { const st = top(); st.lo.limits[unit()] = {}; await saveLoading(st.exId, st.lo); renderLayer(); };
A.plstep = (d) => {
  const st = top(); const u = unit();
  const smallest = Math.min(...(S.settings.plates[u] || [2.5]));
  const step = (smallest * st.lo.sides) / st.lo.ratio;
  const cur = parseFloat(st.target) || 0;
  st.target = String(C.num(Math.max(0, Math.round(cur / step) * step + Number(d.v) * step), 2));
  renderLayer();
};
A.pluse = async (d) => {
  const st = top(); st.target = String(C.num(Number(d.v), 2));
  if (st.setId && S.get('sets', st.setId)) { const s = S.get('sets', st.setId); await S.put('sets', { ...s, kg: C.fromUnit(Number(d.v), unit()) }); toast('Set weight updated'); }
  renderLayer();
};
A.clubpick = (d) => { top().club = Number(d.v); renderLayer(); };
A.clubedit = () => { const st = top(); st.edit = !st.edit; renderLayer(); };
A.geneq = (d, el) => { const f = top().f; const i = f.equipment.indexOf(d.v); if (i >= 0) f.equipment.splice(i, 1); else f.equipment.push(d.v); el.classList.toggle('on'); };
A.generate = async () => {
  const st = top();
  if (!S.settings.apiKey) return toast('Add your Claude API key in Settings first.');
  st.busy = true; st.error = '';
  renderLayer();
  try { st.result = await generateProgram(st.f); } catch (e) { st.error = e.message || String(e); }
  st.busy = false;
  if (top() === st) renderLayer();
};
A.genagain = () => { const st = top(); st.result = null; renderLayer(); };
A.gensave = async () => {
  const p = await saveGenerated(top().result);
  ui.stack.pop();
  push({ type: 'program', id: p.id });
  toast('Saved. Check it over, then Start program.');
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


// ---------------------------------------------------------------- workout actions
function rowValues(id) {
  const get = (f) => document.querySelector(`.win[data-wf="${f}"][data-id="${id}"]`)?.value ?? '';
  return { kg: get('kg'), reps: get('reps'), dist: get('dist'), time: get('time') };
}
function applyValues(s, v, e) {
  const o = { ...s };
  if (e?.type === 'distance_time' || e?.type === 'time') {
    if (v.dist !== '') o.dist = C.toMetres(parseFloat(v.dist) || 0, dUnit());
    if (v.time !== '') o.secs = C.parseDuration(v.time);
  } else {
    if (v.kg !== '') o.kg = C.fromUnit(parseFloat(v.kg) || 0, unit());
    if (v.reps !== '') o.reps = parseInt(v.reps, 10) || 0;
  }
  return o;
}
// When a load goes in for a set with no target, the remaining empty sets of the same block take it too.
async function fillEmpty(set) {
  if (!(set.kg > 0)) return 0;
  const same = (x) => x.exerciseId === set.exerciseId && x.date === set.date && (x.block || x.item || '') === (set.block || set.item || '') && (x.kind || '') === (set.kind || '');
  const fill = S.data.sets.filter((x) => x.id !== set.id && same(x) && !C.isDone(x) && !x.edited && !(x.kg > 0) && !(x.tkg > 0) && (x.t || 0) > (set.t || 0));
  if (fill.length) await S.putMany('sets', fill.map((x) => ({ ...x, kg: set.kg })));
  return fill.length;
}
A.wcheck = async (d) => {
  const s = S.get('sets', d.id);
  const e = ex(s.exerciseId);
  if (C.isDone(s)) { await S.put('sets', { ...s, done: false }); render(); return; }
  const o = applyValues(s, rowValues(d.id), e);
  if ((e.type === 'weight_reps' || e.type === 'reps') && !(o.reps > 0)) return toast('Enter the reps first.');
  if (e.type === 'weight_reps' && !(o.kg > 0)) return toast('Enter the weight first.');
  const saved = { ...o, done: true, skipped: undefined, at: Date.now() };
  await S.put('sets', saved);
  await fillEmpty(saved);
  await P.refreshRelative(saved);
  if (!S.get('notes', 'w|' + s.date)?.start) await S.put('notes', { ...(S.get('notes', 'w|' + s.date) || {}), id: 'w|' + s.date, start: Date.now() - 60000 });
  tap();
  if (prsFor(e.id).has(saved.id)) toast(`New PR · ${short(saved, e)}`);
  // rest, or the next exercise of a superset
  const grp = P.supersetOf(s.date, s.exerciseId);
  if (saved.kind !== 'warm' && S.settings.autoTimer && (!grp || grp[grp.length - 1] === s.exerciseId)) Timer.start(restFor(e, saved));
  render();
  if (grp && grp[grp.length - 1] !== s.exerciseId) {
    const next = grp[grp.indexOf(s.exerciseId) + 1];
    document.getElementById('wx-' + next)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
};
// Warm-ups: your template for 1–4 sets (Settings → Warm-ups), built from the heaviest working target.
// The program's warm-up count picks the template; with no count (or 0), you choose.
function programWarmupCount(list) {
  const tagged = list.find((s) => s.prog && s.item);
  const p = tagged && S.get('programs', tagged.prog);
  const item = p && P.findItem(p, tagged.item);
  if (!item) return null;
  const it = P.itemAt(item, tagged.wk);
  const r = it.warmupRange || (it.warmupSets ? [it.warmupSets] : []);
  if (!r.length) return null;
  const n = S.settings.warmupRange === 'low' ? Math.min(...r) : Math.max(...r);
  return { n, label: r.length > 1 ? `${Math.min(...r)}–${Math.max(...r)}` : String(r[0]) };
}
A.waddwarm = async (d, el, forceAsk) => {
  const e = ex(d.id);
  const list = setsOn(ui.date, d.id);
  const work = list.filter((s) => s.kind !== 'warm');
  const wkKg = Math.max(0, ...work.map((s) => s.tkg || s.kg || 0));
  if (!(wkKg > 0)) return toast('Enter a working weight first, then add warm-ups.');
  const bar = S.settings.bar || 20;
  const step = e.increment > 0 ? e.increment : C.defaultStepKg(unit());
  const pc = programWarmupCount(list);
  let n = pc && pc.n > 0 && !forceAsk ? pc.n : 0;
  if (!n) {
    const k = await actionSheet(`Warm-ups to ${W(wkKg)} ${unit()}`, [1, 2, 3, 4].map((c) => ({
      k: String(c), icon: pc && pc.n === c ? 'check' : null,
      label: `${c} set${c === 1 ? '' : 's'}: ${C.warmupFromTemplate(wkKg, P.warmupTemplate(c), bar, step).map((w) => `${W(w.kg)}×${w.reps}`).join(', ')}`,
    })).concat([{ k: 'settings', label: 'Edit warm-up templates', icon: 'edit' }]));
    if (k === 'settings') return push({ type: 'settings', focus: 'warmups' });
    n = Number(k) || 0;
    if (!n) return;
  }
  const ramp = C.warmupFromTemplate(wkKg, P.warmupTemplate(n), bar, step);
  await S.delMany('sets', list.filter((s) => s.kind === 'warm' && !C.isDone(s)).map((s) => s.id));
  const t0 = Math.min(...list.map((s) => s.t || Date.now())) - ramp.length - 1;
  const tagged = list.find((s) => s.prog && s.item);
  const tag = tagged ? { prog: tagged.prog, run: tagged.run, wk: tagged.wk, dy: tagged.dy, item: tagged.item } : {};
  await S.putMany('sets', ramp.map((w, i) => ({ id: S.uid() + 'w' + i, date: ui.date, exerciseId: d.id, kg: w.kg, reps: w.reps, tkg: w.kg, treps: w.reps, dist: 0, secs: 0, note: '', t: t0 + i, done: false, kind: 'warm', ...tag })));
  render();
};
A.waddset = async (d) => {
  const list = setsOn(ui.date, d.id);
  const last = [...list].reverse().find((s) => s.kind !== 'warm') || list[list.length - 1];
  const base = { id: S.uid(), date: ui.date, exerciseId: d.id, kg: last?.kg || 0, reps: last?.reps || 0, dist: last?.dist || 0, secs: last?.secs || 0, note: '', t: (last?.t || Date.now()) + 1, done: false };
  if (last?.prog) Object.assign(base, { prog: last.prog, run: last.run, wk: last.wk, dy: last.dy, item: last.item, block: last.block, extra: true, tkg: last.tkg, treps: last.treps });
  await S.put('sets', base);
  render();
};
A.wcollapse = (d) => { ui.collapsed ||= {}; const k = ui.date + d.id; ui.collapsed[k] = !ui.collapsed[k]; render(); };
A.exinfo = (d) => push({ type: 'exercise', exId: d.id, date: ui.date, tab: 'form' });
A.wswap = (d) => push({ type: 'picker', purpose: 'swap', swapFor: d.id, date: ui.date });
A.wsetmenu = async (d) => {
  const s = S.get('sets', d.id);
  const e = ex(s.exerciseId);
  const mode = S.settings.effort === 'off' ? 'rpe' : S.settings.effort;
  const choices = mode === 'rir' ? C.RIR_CHOICES.map((r) => [10 - r, r >= 5 ? '5+' : String(r)]) : C.RPE_CHOICES.map((r) => [r, String(r)]);
  const effortRow = (e.type === 'weight_reps' || e.type === 'reps') ? { html: `<div class="asrow col"><span>${mode === 'rir' ? 'Reps in reserve' : 'RPE'}</span><div class="effort">${choices.map(([v, l]) => `<button class="${s.rpe === v ? 'on' : ''}" data-k="rpe:${v}">${l}</button>`).join('')}</div></div>` } : null;
  const items = [
    { k: 'kind:', label: 'Working set', icon: s.kind ? null : 'check' },
    { k: 'kind:warm', label: 'Warm-up set', icon: s.kind === 'warm' ? 'check' : null },
    { k: 'kind:drop', label: 'Drop set', icon: s.kind === 'drop' ? 'check' : null },
    effortRow,
    ...(e.type === 'weight_reps' ? [{ k: 'plates', label: `Plates for ${W(s.kg || s.tkg || 0)} ${unit()}`, icon: 'plates' }] : []),
    { k: 'note', label: s.note ? `Note: ${s.note}` : 'Add a note to this set', icon: 'note' },
    ...(s.prog && !C.isDone(s) ? [{ k: s.skipped ? 'unskip' : 'skip', label: s.skipped ? 'Un-skip' : "Skip this set (won't count as a miss)", icon: 'x' }] : []),
    { k: 'delete', label: 'Delete set', icon: 'trash', danger: true },
  ].filter(Boolean);
  const k = await actionSheet(`Set ${s.kind === 'warm' ? '(warm-up)' : ''}`, items);
  if (!k) return;
  const cur = S.get('sets', d.id);
  if (k.startsWith('kind:')) await S.put('sets', { ...cur, kind: k.slice(5) || undefined });
  else if (k.startsWith('rpe:')) { const v = Number(k.slice(4)); await S.put('sets', { ...cur, rpe: cur.rpe === v ? 0 : v }); }
  else if (k === 'note') { const t = await promptBox('Note for this set', cur.note || ''); if (t !== null) await S.put('sets', { ...cur, note: t.trim() }); }
  else if (k === 'plates') return openPlates(cur.exerciseId, cur.kg || cur.tkg, cur.id);
  else if (k === 'skip') await S.put('sets', { ...cur, skipped: true });
  else if (k === 'unskip') { const { skipped, ...rest } = cur; void skipped; await S.put('sets', rest); }
  else if (k === 'delete') await S.del('sets', d.id);
  render();
};
A.wmenu = async (d) => {
  const e = ex(d.id);
  const list = setsOn(ui.date, d.id);
  const tagged = list.find((s) => s.prog && s.item);
  const p = tagged && S.get('programs', tagged.prog);
  const item = p && P.itemAt(P.findItem(p, tagged.item) || {}, tagged.wk);
  const rest = restFor(e, tagged);
  const step = tagged && item?.id ? P.stepKg(P.findItem(p, tagged.item)) : e.increment > 0 ? e.increment : C.defaultStepKg(unit());
  const order = dayOrder(ui.date, dayGroups(ui.date));
  const i = order.indexOf(d.id);
  const k = await actionSheet(e.name, [
    { k: 'warm', label: 'Warm-up sets… (choose how many)', icon: 'plus' },
    { k: 'note', label: S.get('notes', `${ui.date}|${d.id}`) ? 'Edit today’s note' : 'Add a note for today', icon: 'note' },
    ...(e.type === 'weight_reps' ? [{ k: 'plates', label: 'Plate calculator', icon: 'plates' }] : []),
    { k: 'rest', label: 'Rest timer', value: C.fmtDuration(rest) + (tagged && item?.rest ? ' (program)' : e.rest ? '' : ' (default)'), icon: 'timer' },
    { k: 'step', label: 'Weight step', value: `${W(step)} ${unit()}`, icon: 'up' },
    ...(tagged ? [{ k: 'adjust', label: 'Adjust plan (today or from now on)', icon: 'edit' }] : []),
    { k: 'ss', label: P.supersetOf(ui.date, d.id) ? 'Change superset' : 'Superset with…', icon: 'swap' },
    ...(i > 0 ? [{ k: 'up', label: 'Move up', icon: 'up' }] : []),
    ...(i < order.length - 1 ? [{ k: 'down', label: 'Move down', icon: 'down' }] : []),
    { k: 'info', label: 'How to, history and graphs', icon: 'info' },
    { k: 'remove', label: 'Remove from this workout', icon: 'trash', danger: true },
  ]);
  if (!k) return;
  if (k === 'plates') { const work = list.filter((x) => x.kind !== 'warm'); return openPlates(d.id, Math.max(0, ...work.map((x) => x.kg || x.tkg || 0))); }
  if (k === 'warm') await A.waddwarm({ id: d.id }, null, true);
  if (k === 'note') A.wexnote({ id: d.id });
  if (k === 'rest') {
    const v = await promptBox(`Rest for ${e.name} (seconds or m:ss)${tagged && item?.rest ? ' — sets the exercise default; the program’s rest still applies in this program' : ''}`, C.fmtDuration(rest));
    if (v !== null && C.parseDuration(v) > 0) { await S.put('exercises', { ...e, rest: C.parseDuration(v) }); toast('Rest saved for this exercise'); }
  }
  if (k === 'step') {
    const v = await promptBox(`Weight step for ${e.name} (${unit()})`, W(step), 'text');
    if (v !== null && parseFloat(v) > 0) {
      const kg = C.fromUnit(parseFloat(v), unit());
      if (tagged && item?.id) { const pp = structuredClone(p); P.findItem(pp, tagged.item).inc = kg; await S.put('programs', pp); }
      else await S.put('exercises', { ...e, increment: kg });
      toast('Saved');
    }
  }
  if (k === 'adjust') { ui.stack.push({ type: 'exercise', exId: d.id, date: ui.date, hidden: true }); A.adjust(); ui.stack.splice(ui.stack.length - 2, 1); renderLayer(); }
  if (k === 'ss') push({ type: 'picker', purpose: 'superset', ssFor: d.id, date: ui.date });
  if (k === 'up' || k === 'down') {
    const j = k === 'up' ? i - 1 : i + 1;
    [order[i], order[j]] = [order[j], order[i]];
    await S.put('notes', { id: 'ord|' + ui.date, order });
  }
  if (k === 'info') A.exinfo({ id: d.id });
  if (k === 'remove') {
    if (list.some(C.isDone) && !(await confirmBox(`Remove ${esc(e.name)} and its logged sets from this workout?`, 'Remove', true))) return;
    await S.delMany('sets', list.map((s) => s.id));
  }
  render();
};
A.wexnote = async (d) => {
  const id = `${ui.date}|${d.id}`;
  const t = await promptBox(`Note for ${esc(ex(d.id)?.name)} today`, S.get('notes', id)?.text || '');
  if (t === null) return;
  if (t.trim()) await S.put('notes', { id, text: t.trim() }); else if (S.get('notes', id)) await S.del('notes', id);
  render();
};
A.wtimer = async () => {
  const st = Timer.state();
  const k = await actionSheet('Rest timer', [
    ...(st.running ? [{ k: 'stop', label: 'Stop the timer', icon: 'x' }] : []),
    ...[60, 90, 120, 180, 240].map((v) => ({ k: 'start:' + v, label: `Start ${C.fmtDuration(v)}`, icon: 'timer' })),
    { k: 'auto', label: S.settings.autoTimer ? 'Auto-start after each set: on' : 'Auto-start after each set: off', icon: 'check' },
  ]);
  if (!k) return;
  if (k === 'stop') Timer.stop();
  if (k.startsWith('start:')) Timer.start(Number(k.slice(6)));
  if (k === 'auto') await S.saveSettings({ autoTimer: !S.settings.autoTimer });
};
A.wmuscles = () => {
  const m = C.setsByCategory(S.data.sets, ex, ui.date, C.addDays(ui.date, 1));
  const rows = [...m].map(([cid, n]) => [S.get('categories', cid), n]).filter(([c]) => c).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...rows.map((r) => r[1]));
  actionSheet('Working sets by muscle today', [{ html: `<div class="asrow col">${rows.map(([c, n]) => `<div class="mrow"><span class="mname">${esc(c.name)}</span><div class="mbar"><i style="width:${(n / max) * 100}%;background:${c.color}"></i></div><b>${n}</b><span></span></div>`).join('') || '<p class="muted">Log a set to see this.</p>'}</div>` }]);
};
A.wdaymenu = async () => {
  const groups = dayGroups(ui.date);
  const k = await actionSheet('Workout', [
    { k: 'add', label: 'Add exercise', icon: 'plus' },
    { k: 'note', label: S.get('notes', ui.date) ? 'Edit workout note' : 'Add a workout note', icon: 'note' },
    { k: 'report', label: 'Weekly report', icon: 'prog' },
    { k: 'discard', label: groups.size ? 'Clear unlogged sets' : 'Nothing to clear', icon: 'trash', danger: true },
  ]);
  if (k === 'add') A.add();
  if (k === 'note') A.note();
  if (k === 'report') push({ type: 'report' });
  if (k === 'discard') {
    const open = setsOn(ui.date).filter((s) => !C.isDone(s));
    if (open.length && (await confirmBox(`Remove ${open.length} unlogged set${open.length === 1 ? '' : 's'}?`, 'Remove', true))) { await S.delMany('sets', open.map((s) => s.id)); render(); }
  }
};

// ---------------------------------------------------------------- events
document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  const fn = A[el.dataset.act];
  if (fn) { ev.preventDefault(); ev.stopPropagation(); fn(el.dataset, el); }
});

document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el.classList.contains('win')) { el.classList.remove('pre'); return; }
  const st = top();
  if (el.id === 'pick-q' && st?.type === 'picker') {
    st.q = el.value;
    $('#pick-list').innerHTML = pickerList(st);
    return;
  }
  if (el.id === 'ee-name' && st?.type === 'exedit') {
    clearTimeout(st.nameT);
    st.nameT = setTimeout(() => fillLibPicker(st), 250);
    return;
  }
  if (el.id === 'pi-text' && st?.type === 'progimport') { st.text = el.value; return; }
  if (el.id === 'max-q' && st?.type === 'maxes') { st.q = el.value; clearTimeout(st.qt); st.qt = setTimeout(() => { renderLayer(); const i = $('#max-q'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 300); return; }
  if (el.dataset.bind === 'adj' && st?.vals) { st.vals[el.dataset.b][el.dataset.f] = parseFloat(el.value) || 0; return; }
  if (el.dataset.gen && st?.f) {
    const k = el.dataset.gen;
    st.f[k] = ['days', 'minutes', 'weeks'].includes(k) ? parseInt(el.value, 10) || 0 : el.value;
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
    } else if (b === 'pblock') {
      const it = st.draft.days[st.di].items[el.dataset.ii];
      if (!it.blocks?.length) it.blocks = P.blocksOf(it).map((x) => ({ ...x }));
      const blk0 = it.blocks[el.dataset.bi];
      const blk = P.blockAt(blk0, st.ew || 0);
      const f = el.dataset.f, v = el.value;
      const numf = parseFloat(v);
      const patch = {};
      if (f === 'name') patch.name = v;
      if (f === 'sets') patch.sets = Math.max(1, parseInt(v, 10) || 1);
      if (f === 'reps') patch.reps = parseInt(v, 10) || 0;
      if (f === 'repMax') patch.repMax = parseInt(v, 10) || 0;
      if (f === 'rpe') patch.rpe = numf > 0 ? Math.min(10, Math.max(5, numf)) : 0;
      if (f === 'kind') patch.kind = v;
      if (f === 'relPct') patch.relPct = numf > 0 ? numf : 80;
      if (f === 'relKg') patch.relKg = Number.isFinite(numf) ? C.fromUnit(numf, unit()) : 0;
      if (f === 'ref') patch.ref = v;
      if (f === 'pct') patch.pct = Math.min(110, Math.max(30, numf || 75));
      if (f === 'tmKg') patch.tmKg = numf > 0 ? C.fromUnit(numf, unit()) : 0;
      if (f === 'inc') patch.inc = numf > 0 ? C.fromUnit(numf, unit()) : 0;
      if (f === 'failLimit') patch.failLimit = parseInt(v, 10) || 0;
      if (f === 'deloadPct') patch.deloadPct = (numf || 10) / 100;
      if (f === 'startKg') patch.startKg = numf > 0 ? C.fromUnit(numf, unit()) : 0;
      if (f === 'mode' || f === 'rule') {
        patch[f] = v;
        if (f === 'rule' && v === 'double' && !(blk.repMax > blk.reps)) { patch.reps = blk.reps || 8; patch.repMax = Math.max((blk.reps || 8) + 4, 12); }
        if (f === 'mode' && v === 'relative' && !blk.ref) patch.ref = it.blocks.find((x) => x !== blk0)?.id || '';
      }
      // name, identity and links are program-wide; numbers follow the editor's week + scope
      const structural = ['name', 'ref', 'kind'].includes(f);
      P.patchBlock(st.draft, it.id, blk0.id, patch, structural ? 0 : st.ew || 0, structural || !st.ew ? 'all' : st.escope || 'rest');
      st.dirtyWeeks = true;
      if (f === 'mode' || f === 'rule') renderLayer();
    } else if (b === 'phase') {
      const ph = st.draft.phases[el.dataset.pi];
      const f = el.dataset.f, v = el.value;
      if (f === 'name') ph.name = v;
      if (f === 'from') ph.from = Math.max(1, parseInt(v, 10) || 1);
      if (f === 'to') ph.to = parseInt(v, 10) || 0;
      if (f === 'intensity') ph.intensity = (parseFloat(v) || 100) / 100;
      if (f === 'reps') ph.reps = parseInt(v, 10) || 0;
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
      if (f === 'pct') it.pct = Math.min(110, Math.max(30, parseFloat(v) || 75));
      if (f === 'rpe') it.rpe = Math.min(10, Math.max(5, parseFloat(v) || 8));
      if (f === 'tmKg') it.tmKg = parseFloat(v) > 0 ? C.fromUnit(parseFloat(v), unit()) : 0;
      if (f === 'group') it.group = v.trim().toUpperCase();
      if (f === 'warmup') it.warmup = el.checked;
      if (f === 'mode') { it.mode = v; renderLayer(); }
      if (f === 'rule') { it.rule = v; if (v === 'double' && !(it.repMax > it.reps)) { it.reps = it.reps || 8; it.repMax = Math.max(it.reps + 4, 12); } renderLayer(); }
    } else if (b === 'pl') {
      if (el.dataset.f === 'base') {
        const v = parseFloat(el.value);
        if (v >= 0) { st.lo.base = C.fromUnit(v, unit()); saveLoading(st.exId, st.lo); }
      } else st[el.dataset.f] = el.value;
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
  if (el.classList.contains('win')) {
    const s = S.get('sets', el.dataset.id);
    if (s) {
      const upd = { ...applyValues(s, rowValues(s.id), ex(s.exerciseId)), edited: true };
      await S.put('sets', upd);
      if (el.dataset.wf === 'kg' && (await fillEmpty(upd))) render();
    }
    return;
  }
  if (el.id === 'ex-howto') { const st = top(); const e = ex(st.exId); await S.put('exercises', { ...e, notes: el.value.trim() }); toast('Saved'); return; }
  if (el.name === 'imode') top().mode = el.value;
  if (el.id === 'pi-file' && el.files[0]) {
    const st = top();
    const f = el.files[0];
    el.value = '';
    try { st.doc = JSON.parse(await f.text()); st.err = ''; } catch (e) { st.doc = null; st.err = `That file isn't valid JSON: ${e.message}`; }
    renderLayer();
  }
  if (el.id === 'photo-file' && el.files[0]) {
    const file = el.files[0];
    el.value = '';
    try {
      const data = await compressImage(file);
      await S.put('photos', { id: S.uid(), date: ui.date, data });
      toast('Photo saved');
      renderLayer();
    } catch { toast("Couldn't read that image."); }
  }
  if (el.dataset.score) {
    if (el.dataset.score === 'sex') await S.saveSettings({ sex: el.value });
    if (el.dataset.score === 'age') await S.saveSettings({ age: parseInt(el.value, 10) || 0 });
    renderLayer();
  }
  if (el.dataset.scoremap) {
    await S.saveSettings({ scoreMap: { ...(S.settings.scoreMap || {}), [el.dataset.scoremap]: el.value } });
    renderLayer();
  }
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
    if (/^st-wu\d$/.test(el.id)) {
      const c = Number(el.id.slice(5));
      const tpl = C.parseWarmupTemplate(el.value);
      if (!tpl.length && el.value.trim()) { toast('Write it like: bar x10, 50% x5, 75% x3'); return; }
      patch.warmups = { ...(s.warmups || {}), [c]: tpl.length ? tpl : C.DEFAULT_WARMUPS[c] };
      el.value = C.formatWarmupTemplate(patch.warmups[c]);
      toast(`${c}-set warm-up saved`);
    }
    if (el.id === 'st-wurange') patch.warmupRange = el.value;
    if (el.id === 'st-hcw') patch.hcWeight = el.checked;
    if (el.id === 'st-hcx') patch.hcWorkouts = el.checked;
    if (el.id === 'st-key') patch.apiKey = el.value.trim();
    if (el.id === 'st-model') patch.model = el.value.trim() || 'claude-sonnet-5-5';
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
    if (await S.resetIfAsked(import.meta.env.VITE_RESET_EPOCH)) setTimeout(() => toast('Fresh start: all data cleared'), 600);
    await seedIfEmpty();
  } catch (e) {
    document.body.innerHTML = `<p style="padding:24px;color:#fff">Storage failed to open: ${esc(e.message)}</p>`;
    return;
  }
  render();
  Timer.onTimer(renderTimer);
  if (isNative) document.body.classList.add('native');
})();

// AFS Lift UI: core. Split from main.js; see src/main.js for boot.
import * as C from '../calc.js';
import { loadingFor } from '../loading.js';
import * as S from '../store.js';
import * as P from '../programs.js';
import { SHEETS, top, ui } from './state.js';
import { viewHome } from './home.js';
import { scheduleWidgetUpdate } from './widget.js';
import { viewLog } from './log.js';
import { viewFood } from './food.js';
import { viewCalendar, viewMore, viewPrograms } from './views.js';

// ---------------------------------------------------------------- helpers
export const $ = (s, r = document) => r.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const today = () => C.isoDate(new Date());
export const unit = () => S.settings.unit;
export const dUnit = () => S.settings.distUnit;
export const W = (kg) => C.fmtW(kg, unit());
// An exercise's own weight unit: the one set on it, kg for kettlebells (sold in kg), else your default.
export const uOf = (e) => (e?.unit === 'kg' || e?.unit === 'lb' ? e.unit : e && /kettle ?bell|\bkb\b/i.test(e.name || '') ? 'kg' : unit());
export const We = (kg, e) => C.fmtW(kg, uOf(e));
// Bodyweight + weight: the logged weight is what you add (+), or the assistance you get (−); 0 is just you.
export const isBwPlus = (e) => !!e && loadingFor(e.id).kind === 'bwplus';
export const needsKg = (e) => e?.type === 'weight_reps' && !isBwPlus(e);
export const setKg = (s) => (s.kg > 0 || s.kg < 0 ? s.kg : s.tkg > 0 || s.tkg < 0 ? s.tkg : 0);
export function bwLoad(kg, e) {
  if (kg > 0) return `+${We(kg, e)} ${uOf(e)}`;
  if (kg < 0) return `−${We(-kg, e)} ${uOf(e)} assist`;
  return 'bodyweight';
}
export const ex = (id) => S.get('exercises', id);
export const cat = (e) => (e && S.get('categories', e.categoryId)) || { name: 'Uncategorised', color: '#777' };
export const isWeighted = (e) => e?.type === 'weight_reps';

export function dateLabel(iso, long = false) {
  const t = today();
  if (iso === t) return 'Today';
  if (iso === C.addDays(t, -1)) return 'Yesterday';
  if (iso === C.addDays(t, 1)) return 'Tomorrow';
  const d = C.parseIso(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { weekday: long ? 'long' : 'short', month: 'short', day: 'numeric', year: sameYear ? undefined : 'numeric' });
}
export function shortDate(iso) {
  const d = C.parseIso(iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

export function fmtSet(s, e) {
  const W = (kg) => We(kg, e), unit = () => uOf(e);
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
  if (isBwPlus(e)) return `<b>${bwLoad(setKg(s), e)}</b> × <b>${s.amrap && !C.isDone(s) ? 'AMRAP' : s.reps || '?'}</b>${tail}`;
  if (!C.isDone(s) && !(s.kg > 0)) return `<b>?</b> ${unit()} × <b>${s.amrap ? 'AMRAP' : s.reps || '?'}</b>${tail}`;
  if (!C.isDone(s) && s.amrap) return `<b>${W(s.kg)}</b> ${unit()} × <b>AMRAP</b>${tail}`;
  return `<b>${W(s.kg)}</b> ${unit()} × <b>${s.reps}</b>${tail}`;
}

export function blockOf(s) {
  if (!s.prog || !s.block) return null;
  const p = S.get('programs', s.prog);
  const item = p && P.findItem(p, s.item);
  return item?.blocks?.length > 1 ? item.blocks.find((b) => b.id === s.block) || null : null;
}

export let prCache = { v: -1, map: new Map() };
export function prsFor(exId) {
  if (prCache.v !== S.changed()) prCache = { v: S.changed(), map: new Map() };
  if (!prCache.map.has(exId)) prCache.map.set(exId, C.markPRs(setsFor(exId), S.get('exercises', exId)?.logSince));
  return prCache.map.get(exId);
}
export const setsFor = (exId) => S.data.sets.filter((s) => s.exerciseId === exId);
export const setsOn = (date, exId) => S.data.sets.filter((s) => s.date === date && (!exId || s.exerciseId === exId)).sort(C.setOrder);

// A toast with one action button (e.g. Undo), shown a little longer.
export function toastAction(msg, label, fn, ms = 5000) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span><button class="tact">${esc(label)}</button>`;
  t.hidden = false;
  t.querySelector('.tact').onclick = (ev) => { ev.stopPropagation(); t.hidden = true; clearTimeout(toast.h); fn(); };
  clearTimeout(toast.h);
  toast.h = setTimeout(() => (t.hidden = true), ms);
}
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.h);
  toast.h = setTimeout(() => (t.hidden = true), 2200);
}

export function modal(html) {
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
export const confirmBox = (msg, ok = 'OK', danger = false) =>
  modal(`<p>${msg}</p><div class="btns"><button data-m="no">Cancel</button><button class="${danger ? 'danger' : 'primary'}" data-m="ok">${ok}</button></div>`);
export const promptBox = (msg, value = '', type = 'text') =>
  modal(`<p>${msg}</p><input type="${type}" value="${esc(value)}"><div class="btns"><button data-m="no">Cancel</button><button class="primary" data-m="ok">OK</button></div>`);

// ---------------------------------------------------------------- icons (drawn for this app)
export const I = {
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  play: '<path d="M7 4.5v15l13-7.5z" fill="currentColor"/>',
  pause: '<path d="M7 4h3.5v16H7zM13.5 4H17v16h-3.5z" fill="currentColor"/>',
  stepb: '<path d="M6 5v14M19 5l-10 7 10 7z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  stepf: '<path d="M18 5v14M5 5l10 7-10 7z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  log: '<path d="M5 4h14v16H5z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 9h8M8 13h8M8 17h5" stroke="currentColor" stroke-width="2"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 10h16M9 3v4M15 3v4" stroke="currentColor" stroke-width="2"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" stroke-width="2"/>',
  programs: '<path d="M5 6h3M5 12h3M5 18h3M11 6h8M11 12h8M11 18h8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  food: '<path d="M12 2.8c.4 3.6 5.9 5.9 5.9 11.4a5.9 5.9 0 0 1-11.8 0c0-2 .9-3.5 2.1-4.7.2 1.5.9 2.4 1.8 2.8-.5-3.6.3-7 2-9.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 20.1c-1.5 0-2.5-1.1-2.5-2.5 0-1.5 1.3-2.2 2.5-3.8 1.2 1.6 2.5 2.3 2.5 3.8 0 1.4-1 2.5-2.5 2.5z" fill="currentColor"/>',
  ask: '<path d="M5.5 4.5h13A1.5 1.5 0 0 1 20 6v9a1.5 1.5 0 0 1-1.5 1.5H12L7.5 20v-3.5h-2A1.5 1.5 0 0 1 4 15V6a1.5 1.5 0 0 1 1.5-1.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8 9h8M8 12.3h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  camera: '<path d="M4.5 8h3l1.8-2.5h5.4L16.5 8h3A1.5 1.5 0 0 1 21 9.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18V9.5A1.5 1.5 0 0 1 4.5 8z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13.4" r="3.4" fill="none" stroke="currentColor" stroke-width="2"/>',
  label: '<path d="M6 3.5h12a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1zM8.5 8h7M8.5 12h7M8.5 16h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 8.5v7M12 8.5v7M16 8.5v7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  prog: '<path d="M4 19h16" stroke="currentColor" stroke-width="2"/><path d="M5 15l4-5 4 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>',
  more: '<circle cx="6" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="18" cy="12" r="2" fill="currentColor"/>',
  fwd: '<path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="4" cy="6" r="1.3" fill="currentColor"/><circle cx="4" cy="12" r="1.3" fill="currentColor"/><circle cx="4" cy="18" r="1.3" fill="currentColor"/>',
  focus: '<rect x="4" y="6" width="16" height="12" rx="3" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M4 3h4M16 3h4M4 21h4M16 21h4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  back: '<path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  timer: '<circle cx="12" cy="13" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 13V9M10 3h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" fill="currentColor"/>',
  trophy: '<path d="M7 4h10v4a5 5 0 01-10 0zM12 13v4M8 20h8M7 6H4a3 3 0 003 4M17 6h3a3 3 0 01-3 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  x: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  undo: '<path d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  check2: '<path d="M2 12.5l4.5 4.5L16.5 7M11.5 16l1 1L22.5 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  up: '<path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  down: '<path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  plates: '<rect x="3" y="9" width="3" height="6" rx="1" fill="currentColor"/><rect x="18" y="9" width="3" height="6" rx="1" fill="currentColor"/><rect x="7" y="5" width="3" height="14" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><rect x="14" y="5" width="3" height="14" rx="1" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 12h4" stroke="currentColor" stroke-width="2"/>',
  muscle: '<path d="M4 15c2-1 3-4 4-7 1-2 3-3 5-2l-1 3 3 1c3 1 5 3 5 6-3 2-10 2-16-1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  more: '<circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/>',
  swap: '<path d="M7 4v13M7 17l-3-3M7 17l3-3M17 20V7M17 7l-3 3M17 7l3 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  info: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 11v6M12 7.5v.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  pill: '<path d="M10.2 19.6a4 4 0 0 1-5.8-5.8l9.4-9.4a4 4 0 0 1 5.8 5.8zM9 9.1l5.8 5.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  plus: '<path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  updown: '<path d="M8 20V5M8 5L4 9M8 5l4 4M16 4v15M16 19l-4-4M16 19l4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  link: '<path d="M10 14a4 4 0 005.6 0l3-3a4 4 0 00-5.6-5.6l-1 1M14 10a4 4 0 00-5.6 0l-3 3a4 4 0 005.6 5.6l1-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  note: '<path d="M5 4h10l4 4v12H5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8 12h8M8 16h6" stroke="currentColor" stroke-width="2"/>',
};
export const icon = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;

// ---------------------------------------------------------------- nav + tabs
export const TABS = [['home', 'Home'], ['log', 'Workout'], ['cal', 'Calendar'], ['programs', 'Programs'], ['food', 'Macros'], ['more', 'More']];

export function renderNav() {
  $('#nav').innerHTML = TABS.map(([k, label]) => `<button class="${ui.tab === k ? 'on' : ''}" data-act="tab" data-tab="${k}">${icon(k)}<span>${label}</span></button>`).join('');
}

// Call before a render that changes an exercise's height, to keep it where it is on screen.
// edge 'bottom' (rolling up): what's below doesn't move. 'top' (opening): the exercise's header stays put.
export function anchorEx(exId, edge = 'bottom') {
  const el = document.getElementById('wx-' + exId);
  ui.anchor = el ? { id: exId, edge, y: el.getBoundingClientRect()[edge] } : null;
}
// The same for a set you check or undo: the middle of its circle stays under your finger, so the row shrinks and grows
// evenly around it. (Falls back to the exercise when that folds away.)
const circle = (id) => { const r = document.querySelector(`#main .wscroll .wcheck[data-id="${id}"]`)?.getBoundingClientRect(); return r && r.top + r.height / 2; };
export function anchorSet(set) {
  anchorEx(set.exerciseId);
  const y = circle(set.id);
  if (ui.anchor && y != null) Object.assign(ui.anchor, { set: set.id, mid: y });
}
// At the very top or end of the page there's nothing to scroll by, so a sliver of space makes up for it, until you
// scroll away from it. At most half a row per tap: an exercise folding above can't leave a big gap.
let slack = { top: 0, end: 0 };
function setSlack(sc, top, end) {
  slack = { top, end };
  sc.style.paddingTop = top ? `${top}px` : '';
  sc.style.paddingBottom = end ? `${140 + end}px` : ''; // 140: .wscroll's own
}
function holdCircle(sc, by) {
  const room = (was, need) => Math.max(0, Math.min(need, was + 24, 120));
  const want = sc.scrollTop - slack.top + by, was = slack;
  setSlack(sc, 0, 0);
  const max = sc.scrollHeight - sc.clientHeight;
  setSlack(sc, room(was.top, -want), room(was.end, want - Math.max(0, max)));
  sc.scrollTop = want + slack.top;
}
document.addEventListener('scroll', (e) => {
  const sc = e.target;
  if (!(slack.top || slack.end) || !sc.classList?.contains('wscroll')) return;
  const { top, end } = slack, y = sc.scrollTop;
  if (top && y >= top) { setSlack(sc, 0, end); sc.scrollTop = y - top; }
  else if (end && y <= sc.scrollHeight - sc.clientHeight - end) setSlack(sc, top, 0);
}, { capture: true, passive: true });
export function render() {
  renderNav();
  const views = { home: viewHome, log: viewLog, cal: viewCalendar, programs: viewPrograms, food: viewFood, more: viewMore };
  const keep = $('#main .scroll')?.scrollTop || 0;
  const sameView = render.last === ui.tab + ui.date;
  $('#main').innerHTML = views[ui.tab]();
  if (!sameView) slack = { top: 0, end: 0 };
  if (sameView) { const sc = $('#main .scroll'); if (sc) { if (slack.top || slack.end) setSlack(sc, slack.top, slack.end); sc.scrollTop = keep; } }
  // keep an exercise where it was on screen when it changes size (e.g. rolls up after its last set)
  if (sameView && ui.anchor) {
    const sc = $('#main .scroll'), el = document.getElementById('wx-' + ui.anchor.id);
    const y = ui.anchor.set && circle(ui.anchor.set);
    if (sc && ui.anchor.set && y != null) holdCircle(sc, y - ui.anchor.mid);
    else if (sc && el) {
      sc.scrollTop += el.getBoundingClientRect()[ui.anchor.edge] - ui.anchor.y;
    }
  }
  ui.anchor = null;
  render.last = ui.tab + ui.date;
  renderLayer();
}

// ---------------------------------------------------------------- hubs: related pages as tabs of one page
// A hub page is the stack entry of whichever tab is showing ({ type: 'maxes', hub: 'strength' }), so each
// tab keeps its own state and actions. Switching tabs swaps the entry and remembers the one you left.
export const HUBS = {
  strength: { title: 'Strength', tabs: [['maxes', 'Maxes'], ['club', 'Clubs'], ['strength', 'Score'], ['allex', 'All']] },
  muscles: { title: 'Muscles', tabs: [['weekly', 'This week'], ['bodymap', 'Body map']] },
  calc: { title: 'Calculators', tabs: [['plates', 'Plates'], ['onerm', '1RM']] },
  exercises: { title: 'Exercises', tabs: [['library', 'Library'], ['exnames', 'Names']] },
};
const hubKept = {};
function hubWrap(st, fn) {
  const h = HUBS[st.hub];
  ui.embed = true;
  let body;
  try { body = fn(st); } finally { ui.embed = false; }
  return `${sheetHead(h.title)}<nav class="hubtabs" role="tablist">${h.tabs.map(([t, l]) => `<button role="tab" aria-selected="${st.type === t}" class="${st.type === t ? 'on' : ''}" data-act="hubtab" data-t="${t}">${l}</button>`).join('')}</nav>${body}`;
}
export function openHub(hub, tab) {
  const h = HUBS[hub];
  const t = tab || h.tabs[0][0];
  push((hubKept[hub] || {})[t] || { type: t, hub });
}
export function hubTab(t) {
  const st = top();
  if (!st?.hub || st.type === t) return;
  (hubKept[st.hub] ||= {})[st.type] = st;
  ui.stack[ui.stack.length - 1] = hubKept[st.hub][t] || { type: t, hub: st.hub };
  renderLayer();
}

// ---------------------------------------------------------------- sheets (overlay stack)
export function push(sheet) { ui.stack.push(sheet); renderLayer(); }
export function pop() { ui.stack.pop(); render(); }

export function sheetHead(title, extra = '') {
  // inside a hub the hub draws the header; a page's own header buttons move to a small toolbar
  if (ui.embed) return extra ? `<div class="hubbar">${extra}</div>` : '';
  return `<header class="top"><button class="icon" data-act="back" aria-label="Back">${icon('back')}</button><h1 class="grow">${title}</h1>${extra}</header>`;
}

// Hide rows (data-name) that don't contain every word typed in a [data-filter] search box.
export function applyFilter(inp) {
  const words = inp.value.toLowerCase().split(/\s+/).filter(Boolean);
  const box = inp.closest('.scroll, .sheet');
  box?.querySelectorAll(inp.dataset.filter).forEach((r) => { r.hidden = !words.every((w) => r.dataset.name.includes(w)); });
  // a group whose name matched shows all its rows
  box?.querySelectorAll('section[data-name]:not([hidden])').forEach((g) => {
    if (words.length && words.every((w) => (g.querySelector('h2')?.textContent || '').toLowerCase().includes(w))) g.querySelectorAll('[data-name]').forEach((r) => { r.hidden = false; });
  });
}
// Replacing the sheet blurs a focused field, which can fire its change handler, which redraws again in the
// middle of this redraw; that nested redraw waits for this one to finish instead.
let layerBusy = false, layerAgain = false;
export function renderLayer() {
  if (layerBusy) { layerAgain = true; return; }
  layerBusy = true;
  try { renderLayerNow(); } finally { layerBusy = false; }
  if (layerAgain) { layerAgain = false; queueMicrotask(renderLayer); }
  scheduleWidgetUpdate(); // ticks, weigh-ins and settings change on pages too
}
function renderLayerNow() {
  const layer = $('#layer');
  const st = top();
  if (!st) { layer.innerHTML = ''; layer.className = ''; layer._n = 0; layer._st = null; return; }
  const fn = SHEETS[st.type];
  // redrawing the same sheet keeps its scroll position, open sections and search text
  const same = layer._st === st;
  const keep = same ? {
    scroll: [...layer.querySelectorAll('.scroll')].map((e) => e.scrollTop),
    open: [...layer.querySelectorAll('details')].map((d) => d.open),
    filter: [...layer.querySelectorAll('[data-filter]')].map((e) => e.value),
  } : null;
  layer.className = 'open';
  // the slide-in plays only when a page opens on top; redraws, tab switches and going back don't replay it
  // (replaying it faded the page in again each time, flashing what's underneath)
  const opened = !same && ui.stack.length > (layer._n || 0);
  layer._n = ui.stack.length;
  layer.innerHTML = `<div class="sheet${opened ? ' enter' : ''}">${st.hub ? hubWrap(st, fn) : fn(st)}</div>`;
  layer._st = st;
  if (keep) {
    const dets = layer.querySelectorAll('details');
    if (dets.length === keep.open.length) dets.forEach((d, i) => { d.open = keep.open[i]; });
    layer.querySelectorAll('[data-filter]').forEach((e, i) => { if (keep.filter[i] != null) { e.value = keep.filter[i]; applyFilter(e); } });
    layer.querySelectorAll('.scroll').forEach((e, i) => { if (keep.scroll[i] != null) e.scrollTop = keep.scroll[i]; });
  }
  st.after?.(layer);
}

// AFS Lift UI: fasting. The strip on the Macros tab with its Close the day button, its page (on or off, timer, days
// ahead, past fasts, set-up), the question before logging food in a fast, and the reminders. The rules are in src/fasting.js.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as F from '../food.js';
import * as T from '../fasting.js';
import { askNotifications, scheduleFast } from '../native.js';
import { A, ui } from './state.js';
import { $, dateLabel, modal, push, render, renderLayer, sheetHead, toast, toastAction, today } from './core.js';

const clock = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
// a time, with its day when that isn't today
const when = (t) => { const d = T.dateOf(t); return d === today() ? clock(t) : `${dateLabel(d).replace(/^(Tomorrow|Yesterday)$/, (x) => x.toLowerCase())} ${clock(t)}`; };
export const fastSpan = (h) => span(h);
const span = (h) => { const m = Math.max(0, Math.floor(h * 60 + 1e-6)); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`; };
const wday = (d) => (d === today() ? 'Today' : C.parseIso(d).toLocaleDateString(undefined, { weekday: 'short' }));
const chips = (k, list, on) => `<div class="chips">${list.map(([v, l]) => `<button class="chip ${v === on ? 'on' : ''}" data-act="fastset" data-k="${k}" data-v="${v}" aria-pressed="${v === on}">${l}</button>`).join('')}</div>`;
const pct = (v) => `${Math.max(0, Math.min(100, v * 100))}%`;

// ---------------------------------------------------------------- on the Macros tab
// what the clock says, by the way you like to see it: time gone or time left (a fast that's long enough only counts up)
function count(s, now = Date.now()) {
  const c = T.cfg(), eating = s.state === 'open', from = eating ? s.open : s.start, to = eating ? s.start : s.goal, left = c.down && now < to;
  return { h: Math.max(0, left ? to - now : now - from) / T.HOUR, left, p: (now - from) / (to - from), to };
}
const none = (s) => s.state === 'none' || s.state === 'stale';
function stripNow() {
  const s = T.status();
  if (none(s)) return '<b>Fasting</b><span>starts after you eat and close the day</span>';
  const n = count(s), word = n.left ? ' left' : '';
  return `<b>${s.state === 'open' ? 'Eating' : 'Fasting'}</b><div class="fbar"><i style="width:${pct(n.p)}"></i></div><span>${s.state === 'ready' ? `${span(n.h)}, goal met` : `${span(n.h)}${word}, to ${clock(n.to)}`}</span>`;
}
const closeBtn = (s, cls) => `<button class="${cls}" data-act="npday" data-date="${s.day}" data-v="full">Close the day</button>`;
export function fastStrip(date) {
  if (!T.cfg().on) return '';
  let inner = '', end = '';
  if (date === today()) { inner = stripNow(); const s = T.status(); if (s.state === 'open') end = closeBtn(s, 'go'); }
  else if (date > today()) {
    const w = T.ahead(8).find((x) => T.dayOf(x.open) === date);
    if (w) inner = `<b>Eating</b><span>${clock(w.open)} to ${clock(w.close)}</span>`;
  } else {
    const w = T.windows(C.addDays(date, -3)).find((x) => x.day === date);
    if (w && w.start <= Date.now()) inner = `<b>Ate ${clock(w.open)} to ${clock(w.start)}</b>${w.fast ? `<span>after ${span(w.fast)} fasted</span>` : ''}`;
  }
  return inner ? `<div class="npstrip slim faststrip"><button data-act="fasting" ${date === today() ? `id="faststrip" data-state="${T.status().state}"` : ''}>${inner}</button>${end}</div>` : '';
}
// planned foods outside their window: Map(id → 'before' | 'after')
export function outside() {
  if (!T.cfg().on) return new Map();
  return new Map(T.ahead(8).flatMap((w) => w.out.flatMap((o) => o.ids.map((id) => [id, o.to > o.t ? 'before' : 'after']))));
}
// where a day's first plan goes: when its window opens
export const openMin = (date) => { const w = T.cfg().on && T.ahead(8).find((x) => T.dayOf(x.open) === date); return w ? Math.ceil(T.minOf(w.open) / 15) * 15 : null; };

// ---------------------------------------------------------------- the page
const HOW = 'Your first food of the day opens the eating window. The fast starts when you close the day, or when the window runs out.';
function live() {
  const s = T.status();
  if (none(s)) return `<span class="flab">Not counting</span><b>–</b><p class="muted small">${s.day ? `Nothing logged since ${when(s.last ?? s.open)}. ` : ''}Your next food opens the eating window.</p>`;
  const n = count(s), secs = Math.floor(n.h * 3600 + 1e-6), hm = `${Math.floor(secs / 3600)}:${String(Math.floor(secs / 60) % 60).padStart(2, '0')}<small>${String(secs % 60).padStart(2, '0')}</small>`, h = T.cfg().hours;
  const say = s.state === 'open' ? `Your fast starts at ${when(n.to)}, or when you close the day.`
    : s.state === 'fast' ? `${h} hours is up ${when(n.to)}.` : `You've done your ${h} hours. Your next food opens the window.`;
  return `<span class="flab"><strong>${s.state === 'open' ? 'Eating' : 'Fasting'}</strong>, ${n.left ? 'time left' : 'time so far'}</span><b>${hm}</b><div class="fbar"><i style="width:${pct(n.p)}"></i></div><p class="fsay">${say}</p>`;
}
function now() {
  const s = T.status(), time = (id, l, t) => `<div class="fedit"><label for="${id}">${l}</label><input id="${id}" type="time" data-chg="fasttime" data-k="${id}" value="${hhmm(T.minOf(t))}"></div>`;
  const today4 = T.dayOf(Date.now()), btn = s.state === 'open' ? closeBtn(s, 'primary') : s.day === today4 && s.state !== 'none' ? (s.closed && !s.late && Date.now() < s.runs ? `<button data-act="npday" data-date="${s.day}" data-v="">Open the day again</button>` : '') : '<button data-act="fasteat">Start eating now</button>';
  return `<div class="card"><div class="fbig" id="fastlive" data-state="${s.state}">${live()}</div>
    ${none(s) ? '' : s.state === 'open' ? time('fopen', 'Window opened', s.open) : time('fstart', `Fast started${T.dateOf(s.start) === today() ? '' : ` ${dateLabel(T.dateOf(s.start)).toLowerCase()}`}`, s.start)}
    ${btn ? `<div class="btns">${btn}</div>` : ''}</div>`;
}
// a day as a strip from midnight to midnight, with the part of each window that falls in it
function track(date, spans, dots = []) {
  const a = T.stamp(date, 0), len = T.stamp(C.addDays(date, 1), 0) - a, x = (t) => (t - a) / len;
  return `<i class="ftrack">${spans.filter((s) => s.to >= a && s.from < a + len).map((s) => `<b class="${s.cls || ''}" style="left:${pct(x(s.from))};right:${pct(1 - x(s.to))}"></b>`).join('')}${dots.filter((d) => d.t >= a && d.t < a + len).map((d) => `<em class="${d.out ? 'out' : ''}" style="left:${pct(x(d.t))}"></em>`).join('')}</i>`;
}
const axis = `<div class="fday axis"><span></span><i>${[6, 12, 18].map((h) => `<em style="left:${(h / 24) * 100}%">${new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' })}</em>`).join('')}</i><small></small></div>`;
const hint = (l, t) => `<h2>${l}</h2>${t ? `<p class="muted small">${t}</p>` : ''}`;
function planner() {
  const l = T.ahead(8);
  if (l.length < 2) return '';
  const outs = l.flatMap((w) => w.out), bad = new Set(outs.map((o) => o.t)), t0 = Date.now(), n = outs.reduce((a, o) => a + o.ids.length, 0);
  const days = Array.from({ length: 7 }, (_, i) => C.addDays(today(), i)), eats = days.flatMap((d) => F.planOn(d).map((e) => ({ t: T.stamp(e.date, e.min) }))).filter((e) => e.t > t0).map((e) => ({ ...e, out: bad.has(e.t) }));
  const spans = l.map((w) => ({ from: w.open, to: w.close, cls: 'plan' }));
  return `${hint('Next seven days', eats.length ? 'Each day opens with its first planned food, or as soon as the fast is done. Dots are foods you\'ve planned.' : 'If you eat as soon as each fast is done.')}
    <div class="card">${days.map((d) => { const w = l.find((x) => T.dayOf(x.open) === d); return `<div class="fday"><span>${wday(d)}</span>${track(d, spans, eats)}<small>${w ? `${clock(w.open)} to ${clock(w.close)}` : ''}</small></div>`; }).join('')}${axis}</div>
    ${n ? `<div class="npday ask"><span>${n} planned food${n === 1 ? ' falls' : 's fall'} in a fast.</span><button data-act="fastfit">Move ${n === 1 ? 'it' : 'them'} into the window</button></div>` : ''}`;
}
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function past() {
  const l = T.history(7), known = l.filter((w) => w.fast), t0 = Date.now();
  if (!known.length) return '';
  const days = Array.from({ length: 7 }, (_, i) => C.addDays(today(), i - 6)), spans = l.map((w) => ({ from: w.open, to: Math.max(Math.min(w.start, t0), w.open + T.HOUR / 4) }));
  return `${hint('Last seven days', `Fasts averaged ${span(known.reduce((a, w) => a + w.fast, 0) / known.length)}. The bars are your eating windows.`)}
    <div class="card">${days.map((d) => { const w = l.find((x) => x.day === d); return `<div class="fday"><span>${wday(d)}</span>${track(d, spans)}<small>${w?.fast ? `${span(w.fast)} fast` : F.logged(d) || d === today() ? '' : 'Not logged'}</small></div>`; }).join('')}${axis}</div>`;
}
const check = (k, on, l) => `<label class="check"><input type="checkbox" data-chg="fastopt" data-k="${k}" ${on ? 'checked' : ''}> ${l}</label>`;
export const fastSwitch = () => check('on', T.cfg().on, 'Fasting');
export function sheetFasting() {
  const c = T.cfg(), hours = `<label class="lab">Hours fasting, then eating</label>${chips('hours', T.LENGTHS.map((h) => [h, `${h}:${24 - h}`]), c.hours)}`;
  if (!c.on) return `${sheetHead('Fasting')}<div class="scroll form"><div class="card fswitch">${fastSwitch()}</div><p class="muted">${HOW}</p>${hours}</div>`;
  for (let i = 0; i < 8; i++) F.ensurePlan(C.addDays(today(), i));
  return `${sheetHead('Fasting')}<div class="scroll form"><div class="card fswitch">${fastSwitch()}</div>${now()}
    ${hours}<p class="muted small">${HOW}</p>
    ${planner()}${past()}
    <h2>Set-up</h2><label class="lab">Timer shows</label>${chips('down', [[1, 'Time left'], [0, 'Time so far']], c.down ? 1 : 0)}
    <label class="lab">Doesn't count as eating</label>${chips('min', [[10, 'Under 10 kcal'], [25, 'Under 25 kcal'], [50, 'Under 50 kcal']], c.min)}<p class="muted small">So black coffee and most supplements don't open the window.</p>
    ${check('ask', c.ask, 'Ask before I log food during a fast')}${check('notifyOpen', c.notifyOpen, 'Tell me when my fast is done')}${check('notifyClose', c.notifyClose, 'Tell me 30 minutes before my window runs out')}</div>`;
}
const redraw = () => { if (ui.stack.length) renderLayer(); else render(); syncFastAlerts(); };
A.fasting = () => push({ type: 'fasting' });
A.fastset = async (d) => { await T.save({ [d.k]: d.k === 'down' ? d.v === '1' : Number(d.v) }); redraw(); };
A.fastopt = async (d) => {
  if (d.checked && /^notify/.test(d.k) && !(await askNotifications())) { redraw(); return toast('Notifications work in the phone app, once allowed'); }
  await T.save({ [d.k]: d.checked }); redraw();
};
A.fasteat = async () => { const t = Date.now(), day = T.dayOf(t); await T.setOpen(day, t); redraw(); toastAction('Eating window open', 'Undo', async () => { await T.setOpen(day, null); redraw(); }); };
// a time put right by hand: it's on the window's own day, or in the small hours after it
A.fasttime = async (d) => {
  const m = /^(\d+):(\d+)/.exec(d.value || ''), s = T.status();
  if (!m || !s.day) return;
  const min = Number(m[1]) * 60 + Number(m[2]), t = T.stamp(T.dayOf(T.stamp(s.day, min)) < s.day ? C.addDays(s.day, 1) : s.day, min);
  if (t > Date.now()) toast('That\'s still to come');
  else if (d.k === 'fstart' && t < s.open) toast(`Your window opened at ${clock(s.open)}`);
  else if (d.k === 'fstart' && s.last >= t + 6e4) toast(`You logged food at ${clock(s.last)}`);
  else await (d.k === 'fopen' ? T.setOpen : T.setStart)(s.day, t);
  redraw();
};
// Before logging food in a fast that isn't done: true to go on
export const mayLog = () => { const c = T.cfg(); return !(c.on && c.ask && T.status().state === 'fast'); };
export async function askFast(yes = 'Log food', what = 'Food you have now') {
  const s = T.status(), same = s.day === T.dayOf(Date.now());
  return !!(await modal(`<p><b>You're ${span(s.since)} into your fast.</b> ${span((s.goal - Date.now()) / T.HOUR)} to go.</p><p class="muted small">${what} ${same ? 'starts the fast over.' : 'ends the fast and opens today\'s window.'}</p><div class="btns"><button data-m="ok">${yes}</button><button class="primary" data-m="no">Keep fasting</button></div>`));
}
A.fastfit = async () => { const undo = await T.fit(T.ahead(8).flatMap((w) => w.out)); redraw(); toastAction('Moved into the window', 'Undo', async () => { await undo(); redraw(); }); };
// ---- reminders: worked out again whenever the log or the set-up may have changed
let sent = null;
export function syncFastAlerts() {
  const l = T.reminders().map((r) => (r.key === 'open' ? { ...r, title: `${r.hours} hours done`, body: 'Your next food opens the eating window.' } : { ...r, title: `Your fast starts at ${clock(r.closes)}`, body: 'Half an hour left to eat.' }));
  const key = JSON.stringify(l);
  if (key === sent) return;
  sent = key;
  scheduleFast(l);
}

// ---- keeping the time on screen: every second on the page, once a minute on the strip
setInterval(() => {
  if (document.hidden) return;
  const big = $('#fastlive');
  if (big) {
    if (big.dataset.state !== T.status().state && !document.querySelector('.modal') && document.activeElement?.tagName !== 'INPUT') return renderLayer();
    big.innerHTML = live();
  }
  const strip = $('#faststrip');
  if (strip && !big && strip.dataset.state !== T.status().state && !ui.stack.length && !document.querySelector('.modal')) return render();
  if (strip && !big) { const h = stripNow(); if (h !== strip.dataset.h) { strip.innerHTML = h; strip.dataset.h = h; } }
}, 1000);

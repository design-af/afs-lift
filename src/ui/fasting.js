// AFS Lift UI: the rolling fast. The strip on the Macros tab, its page (timer, windows ahead, past fasts, set-up)
// and the reminders. The rules are in src/fasting.js.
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
const span = (h) => { const m = Math.max(0, Math.floor(h * 60 + 1e-6)); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`; };
const wday = (d) => (d === today() ? 'Today' : C.parseIso(d).toLocaleDateString(undefined, { weekday: 'short' }));
const chips = (k, list, on) => `<div class="chips">${list.map(([v, l]) => `<button class="chip ${v === on ? 'on' : ''}" data-act="fastset" data-k="${k}" data-v="${v}" aria-pressed="${v === on}">${l}</button>`).join('')}</div>`;
const pct = (v) => `${Math.max(0, Math.min(100, v * 100))}%`;

// ---------------------------------------------------------------- on the Macros tab
function stripNow() {
  const s = T.status(), now = Date.now(), h = T.cfg().hours;
  const [l, r, p] = s.state === 'open' ? ['Eating window', `closes ${when(s.closes)}`, (now - s.first) / (s.closes - s.first)]
    : s.state === 'fast' ? [`${span(s.since)} fasted`, `opens ${when(s.opens)}`, s.since / h]
      : s.state === 'ready' ? [`${span(s.since)} fasted`, 'window open', 1]
        : ['Fasting', 'counts from your next food', null];
  return `<b>${l}</b>${p == null ? '' : `<div class="fbar"><i style="width:${pct(p)}"></i></div>`}<span>${r}</span>`;
}
export function fastStrip(date) {
  if (!T.cfg().on) return '';
  let inner = '';
  if (date === today()) inner = stripNow();
  else if (date > today()) {
    const w = T.ahead(8).find((x) => T.dateOf(x.open) === date);
    if (w) inner = `<b>Eating window</b><span>${clock(w.open)} to ${clock(w.close)}</span>`;
  } else {
    const w = T.history(1, T.stamp(date, 1439)).at(-1);
    if (w) inner = `<b>Ate ${w.last > w.first ? `${clock(w.first)} to ${clock(w.last)}` : `at ${clock(w.first)}`}</b>${w.fast ? `<span>after ${span(w.fast)} fasted</span>` : ''}`;
  }
  return inner ? `<div class="npstrip slim faststrip"><button data-act="fasting" ${date === today() ? 'id="faststrip"' : ''}>${inner}</button></div>` : '';
}
// planned foods outside their window: Map(id → 'before' | 'after')
export function outside() {
  if (!T.cfg().on) return new Map();
  return new Map(T.ahead(8).flatMap((w) => w.out.flatMap((o) => o.ids.map((id) => [id, o.to > o.t ? 'before' : 'after']))));
}
// where a day's first plan goes: when its window opens
export const openMin = (date) => { const w = T.cfg().on && T.ahead(8).find((x) => T.dateOf(x.open) === date); return w ? Math.ceil(T.minOf(w.open) / 15) * 15 : null; };

// ---------------------------------------------------------------- the page
const START = 'A fast counts from the last food you log, so there\'s no set clock time to keep. Eat later and the next window opens later.';
function live() {
  const s = T.status(), now = Date.now(), h = T.cfg().hours;
  if (s.state === 'none' || s.state === 'stale') return `<span class="flab">Not counting</span><b>–</b><p class="muted small">${s.last ? `Nothing logged since ${when(s.last)}, so there's no telling how long it's been.` : 'It starts with the next food you log.'}</p>`;
  const secs = Math.floor((now - s.last) / 1000), hm = `${Math.floor(secs / 3600)}:${String(Math.floor(secs / 60) % 60).padStart(2, '0')}<small>${String(secs % 60).padStart(2, '0')}</small>`;
  const say = s.state === 'open' ? `Eating window closes ${when(s.closes)}, in ${span((s.closes - now) / T.HOUR)}`
    : s.state === 'fast' ? `Eating window opens ${when(s.opens)}, in ${span((s.opens - now) / T.HOUR)}`
      : 'Your eating window is open. It starts running with your first bite.';
  return `<span class="flab">${s.state === 'open' ? 'Since you last ate' : `Fasted, of ${h} hours`}</span><b>${hm}</b><div class="fbar"><i style="width:${pct(s.since / h)}"></i></div>
    <p class="fsay">${say}</p>${s.state === 'open' ? `<p class="muted small">Stop now and the next one opens ${when(s.opens)}.</p>` : ''}`;
}
// a day as a strip from midnight to midnight, with the part of each window that falls in it
function track(date, spans, dots = []) {
  const a = T.stamp(date, 0), len = T.stamp(C.addDays(date, 1), 0) - a, x = (t) => (t - a) / len;
  return `<i class="ftrack">${spans.filter((s) => s.to >= a && s.from < a + len).map((s) => `<b class="${s.cls || ''}" style="left:${pct(x(s.from))};right:${pct(1 - x(s.to))}"></b>`).join('')}${dots.filter((d) => d.t >= a && d.t < a + len).map((d) => `<em class="${d.out ? 'out' : ''}" style="left:${pct(x(d.t))}"></em>`).join('')}</i>`;
}
const axis = `<div class="fday axis"><span></span><i>${[6, 12, 18].map((h) => `<em style="left:${(h / 24) * 100}%">${new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' })}</em>`).join('')}</i><small></small></div>`;
const hint = (l, t) => `<h2>${l}</h2>${t ? `<p class="muted small">${t}</p>` : ''}`;
function planner() {
  const c = T.cfg(), l = T.ahead(8);
  if (l.length < 2) return '';
  const outs = l.flatMap((w) => w.out), bad = new Set(outs.map((o) => o.t)), now = Date.now(), n = outs.reduce((a, o) => a + o.ids.length, 0);
  const days = Array.from({ length: 7 }, (_, i) => C.addDays(today(), i)), eats = days.flatMap((d) => F.planOn(d).map((e) => ({ t: T.stamp(e.date, e.min) }))).filter((e) => e.t > now).map((e) => ({ ...e, out: bad.has(e.t) }));
  const spans = l.map((w) => ({ from: w.open, to: w.close, cls: 'plan' }));
  const [cur, next] = l, set = c.aim && next.open === c.aim;
  return `<h2>Plan</h2>
    <div class="card faim"><label for="fast-aim">Start eating ${dateLabel(T.dateOf(next.open)).replace('Tomorrow', 'tomorrow')} at</label><input id="fast-aim" type="time" data-chg="fastaim" data-date="${T.dateOf(next.open)}" value="${hhmm(T.minOf(next.open))}">
      <p>Stop eating by <b>${when(cur.close)}</b></p>${set ? '<button data-act="fastaimoff">Back to rolling</button>' : ''}</div>
    ${hint('Next seven days', `If you eat until each window closes.${eats.length ? ' Dots are foods you\'ve planned.' : ''}`)}
    <div class="card">${days.map((d) => { const w = l.find((x) => T.dateOf(x.open) === d); return `<div class="fday"><span>${wday(d)}</span>${track(d, spans, eats)}<small>${w ? `${clock(w.open)} to ${clock(w.close)}` : ''}</small></div>`; }).join('')}${axis}</div>
    ${n ? `<div class="npday ask"><span>${n} planned food${n === 1 ? ' falls' : 's fall'} in a fast.</span><button data-act="fastfit">Move ${n === 1 ? 'it' : 'them'} into the window</button></div>` : ''}`;
}
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function past() {
  const l = T.history(7), known = l.filter((w) => w.fast);
  if (!known.length) return '';
  const days = Array.from({ length: 7 }, (_, i) => C.addDays(today(), i - 6)), spans = l.map((w) => ({ from: w.first, to: Math.max(w.last, w.first + T.HOUR / 2) }));
  return `${hint('Last seven days', `Fasts averaged ${span(known.reduce((a, w) => a + w.fast, 0) / known.length)}. The bars are when you ate.`)}
    <div class="card">${days.map((d) => { const w = l.find((x) => x.date === d); return `<div class="fday"><span>${wday(d)}</span>${track(d, spans)}<small>${w?.fast ? `${span(w.fast)} fast` : F.logged(d) || d === today() ? '' : 'Not logged'}</small></div>`; }).join('')}${axis}</div>`;
}
export function sheetFasting() {
  const c = T.cfg(), lengths = T.LENGTHS.map((h) => [h, `${h}:${24 - h}`]);
  if (!c.on) return `${sheetHead('Fasting')}<div class="scroll form"><p>${START}</p>
    <label class="lab">Hours fasting, then eating</label>${chips('hours', lengths, c.hours)}<p class="muted small">You can change it any time.</p></div>
    <div class="ffoot"><button class="primary" data-act="faststart">Start</button></div>`;
  for (let i = 0; i < 8; i++) F.ensurePlan(C.addDays(today(), i));
  const s = T.status(), marked = (S.settings.fastMarks || []).includes(s.last);
  return `${sheetHead('Fasting')}<div class="scroll form">
    <div class="card"><div class="fbig" id="fastlive" data-state="${s.state}">${live()}</div>
      ${s.last ? `<p class="muted small">Last ate ${when(s.last)}${marked ? ', not logged' : ''}.</p>` : ''}
      <div class="btns">${marked ? '<button data-act="fastunmark">Take that back</button>' : ''}<button data-act="fastmark">I ate something I didn't log</button></div></div>
    ${planner()}${past()}
    <h2>Set-up</h2><label class="lab">Hours fasting, then eating</label>${chips('hours', lengths, c.hours)}
    <label class="lab">Doesn't end a fast</label>${chips('min', [[10, 'Under 10 kcal'], [25, 'Under 25 kcal'], [50, 'Under 50 kcal']], c.min)}<p class="muted small">So black coffee and most supplements don't reset the timer.</p>
    <label class="check"><input type="checkbox" data-chg="fastnotify" data-k="notifyOpen" ${c.notifyOpen ? 'checked' : ''}> Tell me when my window opens</label>
    <label class="check"><input type="checkbox" data-chg="fastnotify" data-k="notifyClose" ${c.notifyClose ? 'checked' : ''}> Tell me 30 minutes before it closes</label>
    <button class="danger wide" data-act="fastoff">Turn off fasting</button></div>`;
}
const redraw = () => { if (ui.stack.length) renderLayer(); else render(); syncFastAlerts(); };
A.fasting = () => push({ type: 'fasting' });
A.fastset = async (d) => { await T.save({ [d.k]: Number(d.v), ...(d.k === 'hours' ? { aim: 0 } : {}) }); redraw(); };
A.faststart = async () => { await T.save({ on: true }); redraw(); };
A.fastoff = async () => { await T.save({ on: false, aim: 0 }); redraw(); toastAction('Fasting is off', 'Undo', async () => { await T.save({ on: true }); redraw(); }); };
A.fastmark = async () => {
  const v = await modal(`<label class="lab" for="fmk">When did you eat?</label><input type="time" id="fmk" value="${hhmm(F.nowMin())}"><div class="btns"><button data-m="no">Cancel</button><button class="primary" data-m="ok">Restart the fast</button></div>`);
  const m = /^(\d+):(\d+)/.exec(v || '');
  if (!m) return;
  // a time still to come today was yesterday
  let t = T.stamp(today(), Number(m[1]) * 60 + Number(m[2]));
  if (t > Date.now()) t = T.stamp(C.addDays(today(), -1), Number(m[1]) * 60 + Number(m[2]));
  const undo = await T.mark(t); redraw();
  toastAction(t < T.status().last ? 'Saved, but you logged food after that' : `Counting from ${when(t)}`, 'Undo', async () => { await undo(); redraw(); });
};
A.fastunmark = async () => { await T.unmark(T.status().last); redraw(); };
A.fastaim = async (d) => {
  const m = /^(\d+):(\d+)/.exec(d.value || '');
  if (!m) return;
  const c = T.cfg(), cur = T.ahead(1)[0], aim = T.stamp(d.date, Number(m[1]) * 60 + Number(m[2])), need = cur.open + (c.hours + 1) * T.HOUR;
  if (aim < need) toast(`With a ${c.hours}-hour fast, ${when(need)} is the earliest`); else await T.save({ aim });
  redraw();
};
A.fastaimoff = async () => { await T.save({ aim: 0 }); redraw(); };
A.fastfit = async () => { const undo = await T.fit(T.ahead(8).flatMap((w) => w.out)); redraw(); toastAction('Moved into the window', 'Undo', async () => { await undo(); redraw(); }); };
A.fastnotify = async (d) => {
  if (d.checked && !(await askNotifications())) { redraw(); return toast('Notifications work in the phone app, once allowed'); }
  await T.save({ [d.k]: d.checked }); redraw();
};

// ---- reminders: worked out again whenever the log or the set-up may have changed
let sent = null;
export function syncFastAlerts() {
  const l = T.reminders().map((r) => (r.key === 'open' ? { ...r, title: 'Your eating window is open', body: `It's been ${r.hours} hours since you last ate.` } : { ...r, title: `Eating window closes at ${clock(r.closes)}`, body: 'Half an hour left.' }));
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
  if (strip && !big) { const h = stripNow(); if (h !== strip.dataset.h) { strip.innerHTML = h; strip.dataset.h = h; } }
}, 1000);

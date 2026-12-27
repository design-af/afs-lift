// AFS Lift UI: the calendar's plan bar. Build the coming weeks out, push the plan back, pull it in.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as P from '../programs.js';
import { A, ui } from './state.js';
import { esc, modal, render, shortDate, toast, toastAction, today } from './core.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const MAX_WEEKS = 52, MAX_DAYS = 60;

// Where a push starts: the selected day, else today (or tomorrow once today has logged sets).
function pushFrom(sel) {
  if (sel && sel >= today()) return sel;
  return S.data.sets.some((s) => s.date === today() && C.isDone(s)) ? C.addDays(today(), 1) : today();
}
function pushWhy(from) {
  const planned = S.data.sets.some((s) => s.date >= from && !C.isDone(s)) || [...P.forecast(C.addDays(from, 60)).keys()].some((d) => d >= from);
  return P.shiftCheck(from, 1) || (planned ? '' : 'Nothing is planned from here on. Build out some weeks first.');
}
const pullWhy = (sel) => (!sel || !P.restRun(sel) ? 'Tap a coming rest day first, then pull the plan in to fill it.' : P.shiftCheck(sel, -1));

export function planBar(sel) {
  if (ui.month < today().slice(0, 7)) return '';
  const btn = (act, label, why) => `<button data-act="${act}" ${why ? 'aria-disabled="true"' : ''}>${label}</button>`;
  return `<div class="planbar">${btn('calbuild', 'Build out', P.active() ? '' : 'x')}${btn('calpush', 'Push back', pushWhy(pushFrom(sel)))}${btn('calpull', 'Pull in', pullWhy(sel))}</div>`;
}

// A box with a − n + stepper whose text follows what you pick. say(n) returns the preview; done gets n.
function stepBox({ title, label, n, max, extra = '', say, ok, wire }) {
  const done = modal(`<div class="planbox"><h3>${title}</h3><label class="lab" for="pb-n">${label}</label>
    <div class="stepper"><button data-pb="-1" aria-label="Less">−</button><input id="pb-n" type="text" inputmode="numeric" value="${n}"><button data-pb="1" aria-label="More">+</button></div>
    ${extra}<div class="pbsay"></div><div class="btns"><button data-m="no">Cancel</button><button class="primary" data-m="ok">${ok}</button></div></div>`);
  const box = [...document.querySelectorAll('.planbox')].pop();
  const inp = box.querySelector('#pb-n');
  inp.blur(); // the buttons are enough for most; don't open the keyboard over the preview
  const clamp = (v) => Math.max(1, Math.min(max, parseInt(v, 10) || 1));
  const update = () => {
    const html = say(clamp(inp.value));
    box.querySelector('.pbsay').innerHTML = html || '';
    box.querySelector('[data-m=ok]').disabled = !html;
  };
  box.querySelectorAll('[data-pb]').forEach((b) => b.addEventListener('click', () => { inp.value = clamp(clamp(inp.value) + Number(b.dataset.pb)); update(); }));
  inp.addEventListener('input', update);
  inp.addEventListener('change', () => { inp.value = clamp(inp.value); });
  wire?.(box, update);
  update();
  return done.then((v) => (v === null || v === 'clear' ? v : clamp(v)));
}
const undoable = (msg, undo) => { render(); toastAction(msg, 'Undo', async () => { await undo(); render(); toast('Back as it was'); }, 8000); };

A.calbuild = async () => {
  const p = P.active();
  if (!p) return toast('Start a program first, then build it out here.');
  const st = P.status(p);
  if (!st.next) return toast('This program is complete.');
  // rest days: what you chose last time, else the weekday of your next marked rest day, else none
  const next = Object.keys(S.settings.restDays || {}).filter((d) => d > today() && S.settings.restDays[d] === 1).sort()[0];
  const rest = new Set(S.settings.planRest || (next ? [C.parseIso(next).getDay()] : []));
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const order = Array.from({ length: 7 }, (_, i) => (i + S.settings.weekStart) % 7);
  const n = await stepBox({
    title: 'Build out the plan', label: 'Weeks', n: S.settings.planWeeks || 4, max: MAX_WEEKS, ok: 'Build out',
    extra: `<label class="lab">Rest every</label><div class="dowpick">${order.map((d) => `<button data-dow="${d}" aria-label="${names[d]}" aria-pressed="${rest.has(d)}">${names[d][0]}</button>`).join('')}</div>`,
    say: (w) => {
      const o = P.planOut(w, [...rest]);
      if (!o.days.size) return '';
      const where = o.ends ? `${esc(p.name)} finishes ${esc(shortDate(o.last))}.` : `${esc(shortDate(o.from))} to ${esc(shortDate(o.until))}.`;
      return `<b>${plural(o.days.size, 'workout')}, ${o.nRest ? plural(o.nRest, 'rest day') : 'no rest days'}</b><br><span class="muted small">${where} Replaces rest days already marked in these weeks.</span>`;
    },
    wire: (box, update) => {
      box.querySelectorAll('[data-dow]').forEach((b) => b.addEventListener('click', () => {
        const d = Number(b.dataset.dow);
        if (!rest.delete(d)) rest.add(d);
        b.setAttribute('aria-pressed', rest.has(d));
        update();
      }));
      if (P.builtUntil() >= today()) box.insertAdjacentHTML('beforeend', '<button class="pbclear" data-m="clear">Clear the planned days</button>');
    },
  });
  if (n === null) return;
  if (n === 'clear') return undoable('Planned days cleared', await P.clearPlan());
  const undo = await P.buildPlan(n, [...rest]);
  await S.saveSettings({ planWeeks: n, planRest: [...rest] });
  undoable(`${plural(n, 'week')} built out`, undo);
};

async function shift(from, dir, max) {
  const p = P.active();
  const fc = [...P.forecast(C.addDays(from, 120))];
  const n = await stepBox({
    title: dir > 0 ? 'Push back' : 'Pull in', label: 'Days', n: 1, max, ok: dir > 0 ? 'Push back' : 'Pull in',
    say: (k) => {
      const lines = fc.filter(([d]) => d >= (dir > 0 ? from : C.addDays(from, k))).slice(0, 3)
        .map(([d, f]) => `<li><b>${esc(p.days[f.dy].name)}</b> · ${esc(shortDate(d))} → ${esc(shortDate(C.addDays(d, dir * k)))}</li>`).join('');
      const span = `${esc(shortDate(from))}${k > 1 ? ` to ${esc(shortDate(C.addDays(from, k - 1)))}` : ''}`;
      return `<b>${span}</b> ${dir > 0 ? `become${k > 1 ? '' : 's'} rest` : `${k > 1 ? 'are' : 'is'} filled`}, and everything after moves ${plural(k, 'day')} ${dir > 0 ? 'later' : 'earlier'}, rest days included.${lines ? `<ul class="shiftlist">${lines}</ul>` : ''}`;
    },
  });
  if (n === null) return;
  let undo;
  try { undo = await P.shiftPlan(from, dir * n); } catch (err) { return toast(err.message); }
  undoable(`Plan ${dir > 0 ? 'pushed back' : 'pulled in'} ${plural(n, 'day')}`, undo);
}
A.calpush = () => {
  const from = pushFrom(ui.calSel);
  const why = pushWhy(from);
  return why ? toast(why) : shift(from, 1, MAX_DAYS);
};
A.calpull = () => {
  const why = pullWhy(ui.calSel);
  return why ? toast(why) : shift(ui.calSel, -1, P.restRun(ui.calSel));
};

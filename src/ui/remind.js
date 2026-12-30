// AFS Lift UI: weighing in from anywhere, and the weekly reminders. The rules are in src/remind.js.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as N from '../foodprog.js';
import * as R from '../remind.js';
import { askNotifications, hcSaveWeight, onRemindTap, scheduleReminders } from '../native.js';
import { A, ui } from './state.js';
import { modal, render, renderLayer, toast, today, unit } from './core.js';

const dueNow = () => { const p = N.active(); return p ? N.status(p).due : 0; };
const redraw = () => { render(); syncReminders(); };

// one number a day for each measure: a second one replaces the first
export async function saveRecord(m, value, date) {
  const old = S.data.records.find((r) => r.measureId === m.id && r.date === date);
  await S.put('records', { id: old?.id || S.uid(), measureId: m.id, date, value, note: '' });
  if (m.id === 'bodyweight' && S.settings.hcWeight) hcSaveWeight(value, date).catch((e) => toast(`Health Connect: ${e.message || e}`));
}
A.weighin = async () => {
  const date = today(), last = R.lastWeigh(date), rec = S.data.records.find((r) => r.measureId === 'bodyweight' && r.date === last);
  const shown = rec ? C.num(C.toUnit(rec.value, unit()), 1) : '';
  const v = await modal(`<label class="lab" for="wi-v">Body weight today (${unit()})</label><input id="wi-v" inputmode="decimal" autocomplete="off" value="${last === date ? shown : ''}" placeholder="${shown}"><div class="btns"><button data-m="no">Cancel</button><button class="primary" data-m="ok">Save</button></div>`);
  if (v == null) return;
  const n = parseFloat(String(v).replace(',', '.'));
  if (!(n > 0)) return toast('Enter a weight');
  await saveRecord({ id: 'bodyweight' }, C.fromUnit(n, unit()), date);
  redraw(); toast('Weigh-in saved');
};

// ---- settings
const check = (k, on, l) => `<label class="check"><input type="checkbox" data-chg="remindopt" data-k="${k}" ${on ? 'checked' : ''}> ${l}</label>`;
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export function remindSettings() {
  const c = R.cfg();
  return `${check('weigh', c.weigh, 'Ask for a weigh-in after a week without one')}
    ${check('check', c.check, 'Tell me when a nutrition check-in is ready')}
    ${c.weigh || c.check ? `<label class="lab" for="rm-at">Time</label><input id="rm-at" type="time" data-chg="remindat" value="${hhmm(c.at)}">` : ''}`;
}
A.remindopt = async (d) => {
  await R.save({ [d.k]: d.checked }); renderLayer(); syncReminders();
  if (d.checked && !(await askNotifications())) toast('Notifications work in the phone app, once allowed');
};
A.remindat = async (d) => { const m = /^(\d+):(\d+)/.exec(d.value || ''); if (m) { await R.save({ at: Number(m[1]) * 60 + Number(m[2]) }); syncReminders(); } };

// ---- the phone's reminders: worked out again whenever something they depend on may have changed
let sent = null;
export function syncReminders() {
  const l = R.reminders().map((r) => ({ ...r, ...(r.week ? { title: `Week ${r.week} check-in is ready`, body: r.weigh ? 'Weigh in first, then see what next week\'s targets should be.' : 'See how the week went and what next week\'s targets should be.' } : { title: 'Time for a weigh-in', body: 'It\'s been a week or more since your last one.' }) }));
  const key = JSON.stringify(l);
  if (key === sent) return;
  sent = key; scheduleReminders(l);
}
// Android can repeat an old tap when it restarts the app, so a tap only opens what is still waiting
export function listenToReminders() {
  onRemindTap((kind) => {
    const weigh = R.cfg().weigh && R.weighDue(today()), wk = dueNow();
    if (!weigh && !(kind === 'check' && wk)) return;
    if (document.querySelector('.modal')) modal.close?.();
    ui.stack = []; ui.tab = 'home'; render();
    if (weigh) A.weighin(); else A.npcheck();
  });
}

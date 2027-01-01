// AFS Lift UI: lifts whose sets no longer match their 1RM: a row on Home, the Anomalies page, and the question on
// the exercise itself. What counts as one is in src/anomalies.js.
import * as C from '../calc.js';
import { answerDrop, dropFor, drops } from '../anomalies.js';
import { A, top } from './state.js';
import { cat, esc, ex, icon, pop, push, render, renderLayer, sheetHead, shortDate, toast, toastAction, today, uOf } from './core.js';

const r0 = (kg, e) => C.num(C.toUnit(kg, uOf(e)), uOf(e) === 'lb' ? 0 : 1);
const WHY = [
  ['log', 'I log it differently now', 'New 1RM from that day. Older sets leave your PRs too.'],
  ['less', 'I lowered the weight', 'New 1RM from that day. Your old PRs stay.'],
  ['off', 'Just off days', 'Nothing changes. Asks again only if it keeps going.'],
];
export function anomalyRow() {
  const n = drops().length;
  return n ? `<button class="anrow" data-act="open" data-sheet="anomalies"><span class="muted small">Anomalies</span><b>${n === 1 ? '1 lift is' : `${n} lifts are`} under ${n === 1 ? 'its' : 'their'} 1RM</b>${icon('fwd')}</button>` : '';
}
// one line on the exercise while you train
export function dropLine(exId, date) {
  const d = date >= today() && dropFor(exId), e = d && ex(exId);
  return d ? `<button class="anline" data-act="androp" data-id="${exId}"><span>Your sets point to a 1RM of <b>${r0(d.to, e)}</b>, not ${r0(d.from, e)}</span><em>What changed?</em></button>` : '';
}
export function dropCard(exId, named = false) {
  const d = dropFor(exId);
  if (!d) return '';
  const e = ex(exId), u = uOf(e);
  const head = named ? `<button class="anhead" data-act="maxchart" data-id="${exId}"><b>${esc(e.name)}</b>${icon('fwd')}</button>` : '';
  return `<section class="card ancard" style="--cat:${cat(e).color}">${head}
    <div class="annum"><s>${r0(d.from, e)}</s> <b>${r0(d.to, e)}</b> ${u}<span class="muted small">${d.n} workouts since ${esc(shortDate(d.date))}</span></div>
    ${named ? '' : '<p class="anq">What changed?</p>'}
    <div class="anopts ${named ? '' : 'long'}">${WHY.map(([k, l, sub]) => `<button data-act="ananswer" data-id="${exId}" data-how="${k}">${named ? { log: 'Log it differently', less: 'Lowered it', off: 'Off days' }[k] : `${l}<small>${sub}</small>`}</button>`).join('')}</div>
  </section>`;
}
export function sheetAnomalies(st) {
  if (st.id) return `${sheetHead(esc(ex(st.id)?.name || 'Exercise'))}<div class="scroll form">${dropCard(st.id) || '<p class="muted pad">Nothing to ask about this one.</p>'}</div>`;
  const list = drops();
  return `${sheetHead('Anomalies')}<div class="scroll">${list.length ? `
    <p class="muted small">Your recent workouts on these come in well under the 1RM the app uses. What changed?</p>
    <ul class="anwhy muted small"><li><b>Log it differently:</b> new 1RM, and older sets leave your PRs</li><li><b>Lowered it:</b> new 1RM, your old PRs stay</li><li><b>Off days:</b> nothing changes</li></ul>
    ${list.map((d) => dropCard(d.id, true)).join('')}` : '<div class="empty"><p class="muted">Nothing looks off. A lift shows up here when your sets stay well under its 1RM.</p></div>'}</div>`;
}
A.androp = (d) => push({ type: 'anomalies', id: d.id });
A.ananswer = async (d) => {
  const x = dropFor(d.id), e = ex(d.id);
  if (!x) return;
  const { n, undo } = await answerDrop(x, d.how), t = top();
  if (t?.type === 'anomalies' && (t.id || !drops().length)) pop();
  render(); renderLayer();
  toastAction(d.how === 'off' ? `${e.name}: kept at ${r0(x.from, e)} ${uOf(e)}` : `${e.name}: 1RM ${r0(x.to, e)} ${uOf(e)}${n ? ` · ${n} set${n === 1 ? '' : 's'} recalculated` : ''}`, 'Undo', async () => { await undo(); render(); renderLayer(); toast('Back as it was'); }, 8000);
};

// AFS Lift UI: lifts whose sets no longer match their 1RM, and lifts far off your usual strength level: a row on
// Home, the Anomalies page, and the question on the exercise itself. What counts is in src/anomalies.js and src/levels.js.
import * as C from '../calc.js';
import * as P from '../programs.js';
import * as S from '../store.js';
import { answerDrop, dropFor, drops, sessions } from '../anomalies.js';
import { outliers } from '../levels.js';
import { loadingFor } from '../loading.js';
import { LOG_AS, allScores, bodyweightKg } from './sheets-insights.js';
import { A, top } from './state.js';
import { cat, esc, ex, icon, pop, push, render, renderLayer, sheetHead, shortDate, toast, toastAction, today, uOf } from './core.js';

const r0 = (kg, e) => C.num(C.toUnit(kg, uOf(e)), uOf(e) === 'lb' ? 0 : 1);
const WHY = [
  ['log', 'I log it differently now', 'New 1RM from that day. Older sets leave your PRs too.'],
  ['less', 'I lowered the weight', 'New 1RM from that day. Your old PRs stay.'],
  ['off', 'Just off days', 'Nothing changes. Asks again only if it keeps going.'],
];
export function anomalyRow() {
  const n = drops().length, k = levels().length, t = n + k, lifts = t === 1 ? '1 lift' : `${t} lifts`;
  const what = n && k ? `${lifts} to check` : n ? `${lifts} ${n === 1 ? 'is under its' : 'are under their'} 1RM` : `${lifts} may be logged wrong`;
  return t ? `<button class="anrow" data-act="open" data-sheet="anomalies"><span class="muted small">Anomalies</span><b>${what}</b>${icon('fwd')}</button>` : '';
}

// ---- far off your usual level
let lv = {};
// A lift with a dropped 1RM waits for that answer first: its level goes by the 1RM in use.
function levels() {
  if (lv.v === S.changed() && lv.day === today()) return lv.list;
  const bw = bodyweightKg(), { sex, age } = S.settings;
  const rows = !bw ? [] : allScores(bw).filter((r) => r.lift && r.score && r.e.type === 'weight_reps' && r.std?.how !== 'bw').map((r) => {
    const e = r.e, db = r.std?.how === 'db', lo = loadingFor(e.id), ratio = (per, off = 0) => C.liftRatio((r.e1 + off) / per, bw, r.lift, sex, age);
    // dumbbells past any one-dumbbell standard already score as both together: ask, so the weights to pick up are right too
    const per = db ? (e.loading?.log === 'total' ? 2 : 1) : r.per, m = P.maxOf(e.id);
    const best = sessions(P.setsOfEx(e.id).filter((s) => s.date >= (e.maxSince || '') && s.date >= C.addDays(today(), -365))).map((d) => d.use).sort((a, b) => b - a);
    return { id: e.id, e1: r.e1, per, off: r.off || 0, ratio: ratio(r.per, r.off), asked: ratio(per, r.off), days: r.n, last: r.last, ok: e.levelOk, how: db ? 'db' : '', kind: lo.kind, log: lo.log, bar: lo.base || 0, one: /\b(single|one|1)[ -]?(arm|leg)\b|unilateral/i.test(e.name), second: best[1], typed: m.source === 'entered', as: r.std?.label || C.SCORE_LIFTS[r.lift].label, set: m.set };
  });
  lv = { v: S.changed(), day: today(), list: outliers(rows, today()).filter((r) => !dropFor(r.id)) };
  return lv.list;
}
// The likely slip, said plainly, and the button that settles it.
const SLIP = {
  both: ['You may be logging both dumbbells together. The standard is for one.', 'Yes, both together'],
  one: ['You may be logging one dumbbell now. This lift is set to both together.', 'Yes, just one'],
  stacks: ['You may be logging both stacks added up, not one.', 'Yes, both added up'],
  stack: ['You may be logging one stack, not both added up.', 'Yes, one stack'],
  pin: ['You may be logging the pin. This lift is set to log your arm, which is half of it.', 'Yes, the pin'],
  arm: ['You may be logging your arm, half of the pin. This lift is set to log the pin.', 'Yes, my arm'],
  sides: ['You may be adding both sides together.', 'Yes, both sides'],
  plates: ['You may be logging one side\'s plates, not both.', 'Yes, one side'],
  side: ['You may be logging one side\'s plates, without the bar.', 'Yes, one side'],
  bar: ['You may be leaving out the bar.', 'Yes, no bar'],
  set: ['One day is far above every other. It may be a typing slip.', 'Show that day'],
  typed: ['This goes by a 1RM you typed in, not your sets.', 'Check the 1RM'],
};
function levelCard(r, named) {
  const e = ex(r.id), u = uOf(e), [say, yes] = SLIP[r.how?.key] || ['No logging slip explains this one. Machines differ between gyms, or it may just be you.', ''];
  const k = C.num(r.f > 1 ? r.f : 1 / r.f, 1), s = r.how?.key === 'set' && r.set;
  return `<section class="card ancard" style="--cat:${cat(e).color}">${named ? `<button class="anhead" data-act="maxchart" data-id="${r.id}"><b>${esc(e.name)}</b>${icon('fwd')}</button>` : ''}
    <div class="annum"><b>${r0(r.e1, e)}</b> ${u}<span class="muted small">${r.f > 1 ? `${k}× your usual level` : `${k}× under your usual level`}</span></div>
    <p class="anslip">${say}${s ? ` ${r0(s.kg, e)}×${s.reps} on ${esc(shortDate(s.date))}.` : ''}</p>
    <p class="muted small">Your other lifts point to about ${r0(r.want, e)} ${u}, next to the ${esc(r.as.toLowerCase())} standard.</p>
    <div class="anopts">${yes ? `<button class="primary" data-act="anslip" data-id="${r.id}">${yes}</button>` : ''}<button data-act="anlevelok" data-id="${r.id}">${yes ? 'No, it\'s right' : 'It\'s right'}</button></div>
  </section>`;
}
// on the 1RM tab: the question, or how you said it's logged
export function levelNote(exId) {
  const r = levels().find((x) => x.id === exId), key = ex(exId)?.logAs?.key;
  return r ? levelCard(r) : key ? `<p class="muted small">Compared with the standard as: ${LOG_AS[key].toLowerCase()}. <button class="linkbtn" data-act="anslipoff" data-id="${exId}">Not anymore</button></p>` : '';
}
// Answers never touch a logged set or the 1RM: only how the lift is read against its standard.
async function settle(id, patch, msg) {
  const e = ex(id), was = Object.fromEntries(Object.keys(patch).map((k) => [k, e[k]]));
  const put = async (x) => { await S.put('exercises', { ...ex(id), ...x }); render(); renderLayer(); };
  const t = top();
  await put(patch);
  if (t?.type === 'anomalies' && top() === t && !drops().length && !levels().length) pop();
  toastAction(`${e.name}: ${msg}`, 'Undo', async () => { await put(was); toast('Back as it was'); }, 8000);
}
A.anslip = (d) => {
  const r = levels().find((x) => x.id === d.id), h = r?.how;
  if (!h) return;
  if (h.key === 'set') return A.gotodate({ date: r.set.date });
  if (h.key === 'typed') return A.setmax({ id: d.id });
  const log = { both: 'total', stacks: 'total', one: 'each', stack: 'each', pin: 'total', arm: 'each' }[h.key];
  return settle(d.id, log ? { loading: { ...loadingFor(d.id), log } } : { logAs: { key: h.key, per: h.per, off: h.off } }, 'compared the way you log it');
};
A.anlevelok = (d) => { const r = levels().find((x) => x.id === d.id); return r && settle(d.id, { levelOk: r.f }, 'left as it is'); };
A.anslipoff = (d) => settle(d.id, { logAs: undefined }, 'compared as the standard counts it');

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
  const list = drops(), far = levels();
  return `${sheetHead('Anomalies')}<div class="scroll">${list.length ? `<h2>Under their 1RM</h2>
    <p class="muted small">Your recent workouts on these come in well under the 1RM the app uses. What changed?</p>
    <ul class="anwhy muted small"><li><b>Log it differently:</b> new 1RM, and older sets leave your PRs</li><li><b>Lowered it:</b> new 1RM, your old PRs stay</li><li><b>Off days:</b> nothing changes</li></ul>
    ${list.map((d) => dropCard(d.id, true)).join('')}` : ''}${far.length ? `<h2>Far off your strength level</h2>
    <p class="muted small">Often it's how the weight is logged. A yes only changes how the lift is compared; your sets and 1RM stay.</p>
    ${far.map((r) => levelCard(r, true)).join('')}` : ''}${list.length || far.length ? '' : '<div class="empty"><p class="muted">Nothing looks off. A lift shows up here when your sets stay well under its 1RM, or it sits far from your usual strength level.</p></div>'}</div>`;
}
A.androp = (d) => push({ type: 'anomalies', id: d.id });
A.ananswer = async (d) => {
  const x = dropFor(d.id), e = ex(d.id);
  if (!x) return;
  const { n, undo } = await answerDrop(x, d.how), t = top();
  if (t?.type === 'anomalies' && (t.id || (!drops().length && !levels().length))) pop();
  render(); renderLayer();
  toastAction(d.how === 'off' ? `${e.name}: kept at ${r0(x.from, e)} ${uOf(e)}` : `${e.name}: 1RM ${r0(x.to, e)} ${uOf(e)}${n ? ` · ${n} set${n === 1 ? '' : 's'} recalculated` : ''}`, 'Undo', async () => { await undo(); render(); renderLayer(); toast('Back as it was'); }, 8000);
};

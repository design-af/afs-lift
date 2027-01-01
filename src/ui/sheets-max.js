// AFS Lift UI: an exercise's estimated 1RM over time (best set per day), opened from its 1RM tag.
// Tap a day, then "Count 1RM from this day" to ignore everything logged before it (e.g. a lift you used
// to log wrong). Afterwards, offers to re-plan today's unlogged sets of that exercise from the new 1RM.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as P from '../programs.js';
import { A, top, ui } from './state.js';
import { W, We, uOf, confirmBox, esc, ex, push, render, renderLayer, setsFor, sheetHead, shortDate, toast, today, unit } from './core.js';
import { maxSource } from './sheets-program.js';
import { dropCard, levelNote } from './anomalies.js';

// The workout day with this exercise's unlogged program sets: the one open, else today.
const pendingDate = (exId) => [ui.date, today()].find((dt) => S.data.sets.some((s) => s.date === dt && s.exerciseId === exId && s.prog && s.run && s.item && !C.isDone(s))) || '';
const RANGES = [['1m', 30], ['3m', 91], ['6m', 182], ['1y', 365], ['all', 0]];

// Estimated 1RM per day from its top working set: [{ date, y (kg), set }], oldest first.
function dailyBest(exId) {
  const by = new Map();
  for (const s of setsFor(exId)) {
    if (!C.isWork(s) || !(s.kg > 0) || !(s.reps > 0)) continue;
    if (!by.has(s.date)) by.set(s.date, []);
    by.get(s.date).push(s);
  }
  const out = [];
  for (const [date, list] of by) { const s = C.dayTop(list); if (s) out.push({ date, y: C.e1rmAt(s.kg, s.reps, s.rpe), set: s }); }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}
const fmtDay = (d) => C.parseIso(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function chart(pts, sel, from, unit) {
  const Wd = 340, H = 220, PL = 40, PR = 14, PT = 12, PB = 26;
  if (!pts.length) return '<div class="chart-empty">Nothing logged in this range.</div>';
  const xs = pts.map((p) => C.parseIso(p.date).getTime());
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (x0 === x1) { x0 -= 864e5 * 3; x1 += 864e5 * 3; }
  const ys = pts.map((p) => C.toUnit(p.y, unit()));
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  const pad = (y1 - y0) * 0.15 || y1 * 0.1 || 1;
  y0 = Math.max(0, y0 - pad); y1 += pad;
  const X = (t) => PL + ((t - x0) / (x1 - x0)) * (Wd - PL - PR);
  const Y = (v) => PT + (1 - (v - y0) / (y1 - y0)) * (H - PT - PB);
  const grid = [0, 0.5, 1].map((f) => { const v = y0 + (y1 - y0) * f; return `<line x1="${PL}" x2="${Wd - PR}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${PL - 6}" y="${Y(v) + 4}" class="ylab">${C.num(v, 0)}</text>`; }).join('');
  const lab = (t, anchor, x) => `<text x="${x}" y="${H - 6}" class="xlab" text-anchor="${anchor}">${new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: x1 - x0 > 2e10 ? '2-digit' : undefined })}</text>`;
  const fx = from ? C.parseIso(from).getTime() : null;
  const isOut = (p) => from && p.date < from;
  const seg = (list) => list.map((p, i) => `${i ? 'L' : 'M'}${X(C.parseIso(p.date).getTime()).toFixed(1)},${Y(C.toUnit(p.y, unit())).toFixed(1)}`).join('');
  const inPts = pts.filter((p) => !isOut(p)), outPts = pts.filter(isOut);
  // join the greyed part to the counted part so the line stays continuous
  const outLine = outPts.length ? seg(inPts.length ? [...outPts, inPts[0]] : outPts) : '';
  const inLine = seg(inPts);
  const area = inPts.length > 1 ? `${inLine}L${X(C.parseIso(inPts[inPts.length - 1].date).getTime()).toFixed(1)},${H - PB}L${X(C.parseIso(inPts[0].date).getTime()).toFixed(1)},${H - PB}Z` : '';
  // least-squares trend over the counted days
  let trend = '';
  if (inPts.length >= 3) {
    const tx = inPts.map((p) => C.parseIso(p.date).getTime()), ty = inPts.map((p) => C.toUnit(p.y, unit()));
    const mx = tx.reduce((a, b) => a + b) / tx.length, my = ty.reduce((a, b) => a + b) / ty.length;
    const b = tx.reduce((a, t, i) => a + (t - mx) * (ty[i] - my), 0) / (tx.reduce((a, t) => a + (t - mx) ** 2, 0) || 1);
    const t0 = tx[0], t1 = tx[tx.length - 1];
    trend = `<line x1="${X(t0)}" y1="${Y(my + b * (t0 - mx))}" x2="${X(t1)}" y2="${Y(my + b * (t1 - mx))}" class="mxtrend"/>`;
  }
  const shade = fx && fx > x0 ? `<rect x="${PL}" y="${PT}" width="${Math.max(0, Math.min(X(fx), Wd - PR) - PL)}" height="${H - PT - PB}" class="mxout"/><line x1="${X(fx)}" x2="${X(fx)}" y1="${PT}" y2="${H - PB}" class="mxcut"/>` : '';
  const sp = pts.find((p) => p.date === sel);
  const marker = sp ? `<line x1="${X(C.parseIso(sp.date).getTime())}" x2="${X(C.parseIso(sp.date).getTime())}" y1="${PT}" y2="${H - PB}" class="mxcross"/><circle cx="${X(C.parseIso(sp.date).getTime())}" cy="${Y(C.toUnit(sp.y, unit()))}" r="6" class="mxsel ${isOut(sp) ? 'out' : ''}"/>` : '';
  const hits = pts.map((p) => `<circle cx="${X(C.parseIso(p.date).getTime()).toFixed(1)}" cy="${Y(C.toUnit(p.y, unit())).toFixed(1)}" r="${pts.length > 60 ? 7 : 13}" class="mxhit" data-act="mxpt" data-date="${p.date}"/>`).join('');
  const dots = pts.length <= 60 ? pts.map((p) => `<circle cx="${X(C.parseIso(p.date).getTime()).toFixed(1)}" cy="${Y(C.toUnit(p.y, unit())).toFixed(1)}" r="3" class="mxdot ${isOut(p) ? 'out' : ''}"/>`).join('') : '';
  return `<svg class="chart mxchart" viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Estimated 1RM by day">
    ${shade}${grid}${lab(x0, 'start', PL)}${lab(x1, 'end', Wd - PR)}
    ${area ? `<path d="${area}" class="mxarea"/>` : ''}
    ${outLine ? `<path d="${outLine}" class="mxline out"/>` : ''}<path d="${inLine}" class="mxline"/>${trend}${dots}${marker}${hits}
  </svg>`;
}

export function sheetMaxChart(st) {
  const e = ex(st.id);
  return `${sheetHead(esc(e.name))}<div class="scroll form">${maxBody(st)}</div>`;
}
// The 1RM view: also the 1RM tab of the exercise page.
export function maxBody(st) {
  const e = ex(st.id);
  const W = (kg) => We(kg, e), unit = () => uOf(e);
  st.range ||= 'all';
  const all = dailyBest(e.id);
  const days = RANGES.find((r) => r[0] === st.range)[1];
  const pts = days ? all.filter((p) => p.date >= C.addDays(today(), -days)) : all;
  if (!st.sel || !all.some((p) => p.date === st.sel)) st.sel = all.length ? all[all.length - 1].date : '';
  const from = e.maxSince || '';
  const m = P.maxOf(e.id);
  const sp = all.find((p) => p.date === st.sel);
  const i = all.indexOf(sp);
  const u = unit();
  const preview = sp && sp.date !== from ? P.maxOf(e.id, null, { from: sp.date }) : null;
  const ranges = `<div class="segs wide">${RANGES.map(([k]) => `<button class="${st.range === k ? 'on' : ''}" data-act="mxrange" data-v="${k}">${k === 'all' ? 'All' : k}</button>`).join('')}</div>`;
  const readout = sp ? `<div class="mxread">
      <button class="icon" data-act="mxstep" data-d="-1" ${i <= 0 ? 'disabled' : ''} aria-label="Previous day">‹</button>
      <div><b>${W(sp.y)} ${u}</b> <span class="muted">(${W(sp.set.kg)} ${u} × ${sp.set.reps}${sp.set.rpe ? ` @${sp.set.rpe}` : ''})</span><br><span class="muted small">${esc(fmtDay(sp.date))}${from && sp.date < from ? ' · not counted' : ''}</span></div>
      <button class="icon" data-act="mxstep" data-d="1" ${i >= all.length - 1 ? 'disabled' : ''} aria-label="Next day">›</button></div>` : '';
  const manualWins = preview && m.manual && m.manual >= preview.logged;
  return `${dropCard(e.id)}${levelNote(e.id)}
      <div class="mxnow"><span class="muted small">1RM used for weights</span><b>${m.value ? `${W(m.value)} ${u}` : '—'}</b><span class="muted small">${esc(maxSource(m))}${from ? ` · counting from ${esc(shortDate(from))}` : ''}</span></div>
      ${ranges}
      <div class="card chartcard">${chart(pts, st.sel, from, unit)}${readout}</div>
      <p class="muted small">Estimated 1RM from your best set each day. Dashed: trend of the days that count.${from ? ' Grey: before the day you count from.' : ''}</p>
      ${preview ? `<button class="wide primary" data-act="mxfrom" data-date="${sp.date}">Count 1RM from ${esc(shortDate(sp.date))}<span class="small block">1RM would be ${W(preview.value)} ${u}${preview.set && preview.source !== 'entered' ? ` (${W(preview.set.kg)}×${preview.set.reps}, ${esc(shortDate(preview.set.date))})` : ''}</span></button>` : ''}
      ${manualWins ? `<p class="small warnline">Your entered 1RM (${W(m.manual)} ${u}) is higher, so it would still be used. Clear it below to go by your sets.</p>` : ''}
      ${from ? `<button class="wide" data-act="mxfrom" data-date="">Count all history again</button>` : ''}
      ${pendingDate(e.id) && m.value ? `<button class="wide" data-act="mxreplan">Recalculate ${pendingDate(e.id) === today() ? "today's" : esc(shortDate(pendingDate(e.id))) + "'s"} sets from ${W(m.value)} ${u}<span class="small block">Sets you haven't logged yet; reps and RPE targets stay as programmed</span></button>` : ''}
      <button class="wide ghost" data-act="setmax" data-id="${e.id}">${m.manual ? `Change or clear the 1RM you entered (${W(m.manual)} ${u})` : 'Enter a 1RM instead'}</button>`;
}

// one exercise page everywhere: the 1RM tag and the Maxes list open its 1RM tab
A.maxchart = (d) => push({ type: 'exercise', exId: d.id, id: d.id, date: ui.date, tab: '1rm' });
A.mxrange = (d) => { top().range = d.v; renderLayer(); };
A.mxpt = (d) => { top().sel = d.date; renderLayer(); };
A.mxstep = (d) => {
  const st = top();
  const all = dailyBest(st.id);
  const i = all.findIndex((p) => p.date === st.sel) + Number(d.d);
  if (all[i]) st.sel = all[i].date;
  renderLayer();
};
// Set (or clear) the day the 1RM counts from, then offer to re-plan today's sets of this exercise.
A.mxfrom = async (d) => {
  const st = top();
  const e = ex(st.id);
  const before = P.maxOf(e.id).value;
  await S.put('exercises', { ...e, maxSince: d.date || '', ...(d.date ? {} : { logSince: '' }) });
  const after = P.maxOf(e.id).value;
  toast(d.date ? `${e.name}: counting from ${shortDate(d.date)} · 1RM ${W(after)} ${unit()}` : `${e.name}: counting all history · 1RM ${W(after)} ${unit()}`);
  renderLayer();
  // unlogged program sets of this exercise on the workout day open (or today)
  const date = [ui.date, today()].find((dt) => S.data.sets.some((s) => s.date === dt && s.exerciseId === e.id && s.prog && s.run && !C.isDone(s)));
  if (!date || Math.round(after) === Math.round(before)) return;
  if (!(await confirmBox(`Recalculate ${date === today() ? "today's" : esc(shortDate(date)) + "'s"} <b>${esc(e.name)}</b> weights from the new 1RM (${W(after)} ${unit()})? Sets you've already logged stay as they are.`, 'Recalculate', false))) return;
  const n = await P.replanExercise(date, e.id);
  toast(n ? `${e.name}: ${n} set${n === 1 ? '' : 's'} recalculated` : 'Nothing to recalculate');
  render();
  renderLayer();
};
A.mxreplan = async () => {
  const e = ex(top().id);
  const n = await P.replanExercise(pendingDate(e.id), e.id);
  toast(n ? `${e.name}: ${n} set${n === 1 ? '' : 's'} recalculated` : 'Nothing to recalculate');
  render();
  renderLayer();
};

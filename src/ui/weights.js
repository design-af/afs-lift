// AFS Lift UI: the body weight page in the body tracker, and bringing weigh-ins in from Cronometer.
// The rules are in src/weights.js.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as H from '../weights.js';
import { lineChart } from '../chart.js';
import { A, top, ui } from './state.js';
import { esc, icon, pop, push, render, renderLayer, sheetHead, shortDate, toastAction, today, unit } from './core.js';

const val = (kg) => C.num(C.toUnit(kg, unit()), 1);
const wt = (kg) => `${val(kg)} ${unit()}`;
const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function weightView(st, recs) {
  const all = [...new Map([...recs].reverse().map((r) => [r.date, { date: r.date, y: C.toUnit(r.value, unit()) }])).values()];
  if (!all.length) return '<p class="muted">Save a weigh-in above, or bring in your history.</p>';
  st.range ??= all.length > 1 && C.addDays(today(), -90) <= all.at(-2).date ? '90' : '0';
  const from = Number(st.range) ? C.addDays(today(), -Number(st.range)) : '';
  const tr = H.trend(all), pts = all.filter((p) => p.date >= from), line = tr.filter((p) => p.date >= from);
  const last = all.at(-1), high = all.reduce((a, p) => (p.y > a.y ? p : a)), days = Math.round((C.parseIso(today()) - C.parseIso(last.date)) / 864e5);
  const diff = (d) => (Math.abs(d) < 0.05 ? '0' : `${d > 0 ? '+' : '−'}${C.num(Math.abs(d), 1)}`);
  return `<div class="npstats"><div><span>Latest</span><b>${C.num(last.y, 1)}</b><small>${days > 0 ? shortDate(last.date) : 'today'}</small></div>
      <div><span>${st.range === '0' ? 'Since the start' : 'In this range'}</span><b>${line.length > 1 ? diff(line.at(-1).y - line[0].y) : '–'}</b><small>${line.length > 1 ? `from ${C.num(line[0].y, 1)}` : 'needs two weigh-ins'}</small></div>
      <div><span>From highest</span><b>${diff(last.y - high.y)}</b><small>${C.num(high.y, 1)}, ${shortDate(high.date)}</small></div></div>
    <div class="chips wrange">${H.RANGES.map(([v, l]) => `<button class="chip ${v === st.range ? 'on' : ''}" data-act="wrange" data-v="${v}">${l}</button>`).join('')}</div>
    <div class="card chartcard">${pts.length ? lineChart(line, { fmt: (v) => C.num(v, 1), dots: false, marks: pts, gap: H.GAP }) : '<div class="chart-empty">No weigh-ins in this range.</div>'}<div class="readout" id="readout">${pts.length ? `Line: smoothed trend, now ${C.num(tr.at(-1).y, 1)} ${unit()}. Dots: weigh-ins.` : ''}</div></div>
    ${days > 14 ? `<p class="small fwarn">Your last weigh-in was ${count(days, 'day')} ago. Your food plan goes by it, so add a new one.</p>` : ''}`;
}
export const weightImportBtn = () => '<button class="wide" data-act="wimport">Import from Cronometer</button>';
A.wrange = (d) => { top().range = d.v; renderLayer(); };
A.recsall = () => { top().allRecs = true; renderLayer(); };
A.wimport = () => push({ type: 'weightimport', skip: new Set(), fat: true });

export function sheetWeightImport(st) {
  const pick = (first) => `<label class="filebtn ${first ? 'primary' : ''}">${first ? 'Choose the file' : 'Choose a different file'}<input type="file" id="cm-file" accept=".csv,text/csv,text/comma-separated-values,text/plain" hidden></label>`;
  if (!st.data) return `${sheetHead('From Cronometer')}<div class="scroll form"><p>Pick the <b>biometrics</b> file from Cronometer's data export. Weigh-ins keep their original dates, and you see what's in it before anything is saved.</p>
    ${st.err ? `<p class="small fwarn">${esc(st.err)}</p>` : ''}${pick(true)}</div>`;
  const p = H.plan(st.data, st.skip), w = st.data.weights, odd = w.filter((x) => x.odd), also = w.filter((x) => x.also.length), n = p.weights.length + (st.fat ? p.fat.length : 0);
  return `${sheetHead('From Cronometer')}<div class="scroll form">
    ${w.length ? `<p class="flead">${count(p.weights.length, 'new weigh-in')}</p><p class="muted small">${shortDate(w[0].date)} to ${shortDate(w.at(-1).date)}, one a day.${p.kept ? ` ${count(p.kept, 'day')} already in the app stay${p.kept === 1 ? 's' : ''} as ${p.kept === 1 ? 'it is' : 'they are'}.` : ''}</p>
    <div class="card chartcard">${lineChart(H.trend(w.filter((x) => !st.skip.has(x.date)).map((x) => ({ date: x.date, y: C.toUnit(x.value, unit()) }))), { fmt: (v) => C.num(v, 0), dots: false, gap: H.GAP, marks: w.filter((x) => !st.skip.has(x.date)).map((x) => ({ date: x.date, y: C.toUnit(x.value, unit()) })) })}</div>` : '<p>No weigh-ins in this file.</p>'}
    ${odd.length ? `<h2>Check ${odd.length === 1 ? 'this one' : 'these'}</h2>${odd.map((x) => `<label class="check wodd"><input type="checkbox" data-chg="wodd" data-d="${x.date}" ${st.skip.has(x.date) ? '' : 'checked'}><span><b>${wt(x.value)} on ${shortDate(x.date)}</b><small>${val(x.prev.value)} before it (${shortDate(x.prev.date)}) and ${val(x.next.value)} after (${shortDate(x.next.date)}). Tick to bring it in.</small></span></label>`).join('')}` : ''}
    ${also.length ? `<p class="muted small">Two different readings on ${also.map((x) => `${shortDate(x.date)} (using ${val(x.value)}, not ${x.also.map(val).join(' or ')})`).join(', ')}.</p>` : ''}
    ${p.fat.length ? `<h2>Body fat</h2><label class="check wodd"><input type="checkbox" data-chg="wfat" ${st.fat ? 'checked' : ''}><span><b>${count(p.fat.length, 'reading')}</b><small>Kept as its own measure. Your scans and food plan don't use it.</small></span></label>` : ''}
    ${pick(false)}</div>
    <div class="ffoot"><button class="primary" data-act="wbring" ${n ? '' : 'disabled'}>${n ? `Import ${count(n, 'entry').replace('entrys', 'entries')}` : 'Nothing new to import'}</button></div>`;
}
A.wodd = (d, el) => { const s = top().skip; if (el.checked) s.delete(d.d); else s.add(d.d); renderLayer(); };
A.wfat = (d, el) => { top().fat = el.checked; renderLayer(); };
A.wbring = async () => {
  const st = top(), p = H.plan(st.data, st.skip), undo = await H.bringIn(p, st.fat);
  pop();
  if (top()?.type === 'body') { Object.assign(top(), { view: 'measure', mid: 'bodyweight', range: '0' }); renderLayer(); }
  toastAction(`${count(p.weights.length, 'weigh-in')} added`, 'Undo', async () => { await undo(); if (ui.stack.length) renderLayer(); else render(); }, 8000);
};
document.addEventListener('change', async (ev) => {
  const el = ev.target;
  if (el.id !== 'cm-file' || !el.files?.[0]) return;
  const st = top(), file = el.files[0];
  try {
    st.data = H.readCronometer(await file.text()); st.err = '';
    st.skip = new Set(st.data.weights.filter((x) => x.odd).map((x) => x.date)); // left out until you say it's right
  } catch (e) { st.data = null; st.err = e.message || String(e); }
  if (ui.stack.includes(st)) renderLayer();
});
export const recRows = (st, recs, show, u) => `${recs.slice(0, st.allRecs ? undefined : 12).map((r) => `<div class="card brow"><span>${shortDate(r.date)}</span><b>${show(r.value)} ${esc(u)}</b><button class="icon sm" data-act="delrec" data-id="${r.id}" aria-label="Delete">${icon('x')}</button></div>`).join('')}${recs.length > 12 && !st.allRecs ? `<button class="wide" data-act="recsall">Show all ${recs.length}</button>` : ''}`;

// AFS Lift UI: body scans. The Scans tab in the body tracker, adding one (typed, read from the report, or pasted
// from Claude), and starting a nutrition program from it. The rules are in src/scans.js.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as B from '../scans.js';
import * as L from '../foodplan.js';
import { A, top, ui } from './state.js';
import { $, confirmBox, dateLabel, esc, icon, pop, push, renderLayer, sheetHead, toast, today } from './core.js';
import { planFromScan } from './food-prog.js';

const U = () => S.settings.unit;
const wt = (kg, d = 1) => `${C.num(C.toUnit(kg, U()), d)} ${U()}`;
const FIELDS = [['weight', 'Total weight', 1], ['pct', 'Body fat', 0], ['fat', 'Fat', 1], ['lean', 'Lean', 1], ['bone', 'Bone', 1], ['visceral', 'Visceral fat', 1]];
const moved = (d, unit, good) => (Math.abs(d) < 0.05 ? 'same' : `<em class="${Math.sign(d) === good ? 'good' : ''}">${d > 0 ? '+' : '−'}${C.num(Math.abs(d), 1)}${unit}</em>`);

export function scanTab() {
  const all = B.list(), me = B.at(L.weightNow()?.kg);
  return `<div class="scroll">
    ${me && all.length ? `<div class="card"><div class="npstats scannow"><div><span>Lean now</span><b>${wt(me.lean)}</b><small>bone included</small></div><div><span>Body fat now</span><b>${C.num(me.pct, 1)}%</b><small>${wt(me.fat)}</small></div></div><p class="muted small">${me.base.from === 'scan' && Math.abs(me.kg - me.base.kg) > 0.2 ? `Estimated: you're ${wt(Math.abs(me.kg - me.base.kg))} ${me.kg < me.base.kg ? 'lighter' : 'heavier'} than on scan day, and a quarter of that is counted as lean.` : 'Straight from your last scan.'}${me.days > 120 ? ' That scan is getting old, so a new one would help.' : ''}</p></div>
      <button class="primary wide" data-act="scanplan">Build a plan from this</button>` : ''}
    ${all.length ? '' : '<p class="muted">Add a DEXA or other body scan, and your nutrition program works from your lean mass: resting calories, protein and how big a deficit suits you.</p>'}
    <button class="${all.length ? '' : 'primary '}wide" data-act="scannew">Add a scan</button>
    ${all.map((s, i) => { const o = all[i + 1], k = (x) => C.toUnit(x, U()); return `<button class="card scancard" data-act="scanopen" data-id="${s.id}"><span class="muted small">${dateLabel(s.date)}${s.src ? ` · ${esc(s.src)}` : ''}</span>
      <span class="scanrow"><span><b>${C.num(k(s.kg), 1)}</b><small>${U()} total</small>${o ? moved(k(s.kg) - k(o.kg), '', 0) : ''}</span><span><b>${C.num(k(s.kg - s.fat), 1)}</b><small>${U()} lean</small>${o ? moved(k(s.kg - s.fat) - k(o.kg - o.fat), '', 1) : ''}</span><span><b>${C.num(s.pct, 1)}%</b><small>body fat</small>${o ? moved(s.pct - o.pct, '', -1) : ''}</span></span></button>`; }).join('')}
  </div>`;
}
export function sheetScan(st) {
  const f = st.f, key = !!S.settings.apiKey;
  return `${sheetHead(st.id ? 'Edit scan' : 'Add a scan')}<div class="scroll form">
    ${st.id ? '' : `${key ? `<label class="filebtn">${st.busy ? 'Reading the report…' : 'Read it from the report'}<input type="file" id="scan-file" accept="application/pdf,image/*" hidden ${st.busy ? 'disabled' : ''}></label><p class="muted small">Takes a PDF or a photo. It goes from this phone to Anthropic with your API key, name and all. You check the numbers before anything is saved.</p>` : ''}
    <button class="wide" data-act="scanpaste">Paste from Claude</button>`}
    ${st.err ? `<p class="small fwarn">${esc(st.err)}</p>` : ''}
    <div class="row2"><div><label class="lab" for="sc-date">Scan date</label><input id="sc-date" type="date" data-fin="scan" data-f="date" value="${esc(f.date)}" max="${today()}"></div><div><label class="lab">Weights in</label><div class="chips"><button class="chip ${f.unit !== 'kg' ? 'on' : ''}" data-act="scanunit" data-v="lb">lb</button><button class="chip ${f.unit === 'kg' ? 'on' : ''}" data-act="scanunit" data-v="kg">kg</button></div></div></div>
    <div class="scanin">${FIELDS.map(([k, l, w]) => `<div><label class="lab" for="sc-${k}">${l} (${w ? f.unit : '%'})</label><input id="sc-${k}" data-fin="scan" data-f="${k}" inputmode="decimal" value="${esc(f[k] ?? '')}"></div>`).join('')}</div>
    <p class="muted small">Total weight and body fat are enough. The rest is used to catch typos.</p>
    ${st.id ? '<button class="danger wide" data-act="scandel">Delete scan</button>' : ''}</div>
    <div class="ffoot"><button class="primary" data-act="scansave">Save scan</button></div>`;
}
export const sheetScanPaste = (st) => `${sheetHead('Paste from Claude')}<div class="scroll form"><p class="muted small">Send Claude your scan report and ask for a plan. Copy the block it gives you and paste it here.</p>
  <textarea id="sc-text" rows="9" aria-label="Scan block">${esc(st.text || '')}</textarea>${st.err ? `<p class="small fwarn">${esc(st.err)}</p>` : ''}</div><div class="ffoot"><button class="primary" data-act="scanpasted">Read it</button></div>`;

A.scannew = () => push({ type: 'scan', f: { unit: U(), date: '' } });
A.scanopen = (d) => { const s = S.get('scans', d.id), k = (x) => (x ? String(C.num(C.toUnit(x, U()), 2)).replace(/,/g, '') : ''); push({ type: 'scan', id: s.id, f: { unit: U(), date: s.date, weight: k(s.kg), pct: C.num(s.pct, 1), fat: k(s.fat), bone: k(s.bone), visceral: k(s.visc), source: s.src } }); };
A.scanunit = (d) => { top().f.unit = d.v; renderLayer(); };
A.scanpaste = () => push({ type: 'scanpaste' });
A.scanpasted = () => {
  const st = top(), r = B.parseScan((st.text = $('#sc-text').value));
  if (r.err) { st.err = r.err; return renderLayer(); }
  pop(); Object.assign(top(), { f: r.fields, plan: r.plan, err: '' }); renderLayer(); toast('Check the numbers, then save');
};
A.scansave = async () => {
  const st = top(), r = B.clean(st.f);
  if (r.err) { st.err = r.err; renderLayer(); $('#layer .fwarn')?.scrollIntoView({ block: 'center' }); return; }
  await B.save(r.scan, st.id); pop();
  if (st.plan) planFromScan(st.plan); else toast('Scan saved');
};
A.scandel = async () => { if (await confirmBox('Delete this scan? The weigh-in and body fat it added go too.', 'Delete', true)) { await B.remove(top().id); pop(); } };
A.scanplan = () => planFromScan();
A.openscans = () => push({ type: 'body', view: 'scans' });

const b64 = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
export async function readScan(st, file) {
  st.err = ''; st.busy = true; renderLayer();
  try {
    if (file.size > 20 * 1048576) throw new Error('That file is over 20 MB. Try a photo of the summary page.');
    st.f = await B.readReport(await b64(file), file.type || 'application/pdf');
    toast('Check the numbers, then save');
  } catch (e) { st.err = e.message || String(e); }
  st.busy = false;
  if (ui.stack.includes(st)) renderLayer();
}
document.addEventListener('change', (ev) => { if (ev.target.id === 'scan-file' && ev.target.files?.[0]) readScan(top(), ev.target.files[0]); });
document.addEventListener('input', (ev) => { const el = ev.target; if (el.dataset?.fin !== 'scan' || !top()?.f) return; top().f[el.dataset.f] = el.value; if (top().err) { top().err = ''; $('#layer .fwarn')?.remove(); } });

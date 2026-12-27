// AFS Lift UI: More → Import and export. One file holds the whole app. Import takes any file and works out what it is
// (src/sources.js), then opens the page that shows what's in it; nothing is saved from here.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as B from '../backup.js';
import { identify } from '../sources.js';
import { previewFile } from '../importers.js';
import { expandCompact } from '../programImport.js';
import { parseScan } from '../scans.js';
import { isNative, shareFile } from '../native.js';
import { mfState, mfRead } from './macrofactor.js';
import { weightState } from './weights.js';
import { readScan } from './scans.js';
import { pickPdf } from './sheets-pdf.js';
import { A, top, ui } from './state.js';
import { $, esc, modal, push, renderLayer, sheetHead, toast, today } from './core.js';
import { restored } from './actions.js';

const when = (d) => d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });

A.bkall = () => { top().allBk = true; renderLayer(); };
export function sheetTransfer(st) {
  const s = S.settings, last = s.lastBackup ? new Date(s.lastBackup) : null, keys = s.apiKey || s.usdaKey;
  st.after = async (layer) => {
    const list = await B.listBackups(), el = $('#bk-list', layer);
    if (!el) return;
    const shown = st.allBk ? list : list.slice(0, 2); // newest two; the rest on request
    el.innerHTML = (list.length ? shown.map((b) => `<button class="maxrow" data-act="bkrestore" data-name="${esc(b.name)}"><span><b>${b.date ? when(b.date) : esc(b.name)}</b><small>${C.num(b.size / 1024, 0)} KB</small></span></button>`).join('') : '<p class="muted small">No backups yet.</p>') + (list.length > 2 && !st.allBk ? `<button class="textbtn sm" data-act="bkall">Show all ${list.length}</button>` : '');
  };
  const sel = (id, opts, val) => `<select id="${id}" data-setting>${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  return `${sheetHead('Import and export')}
    <div class="scroll form">
      <h2>Export</h2>
      <p class="small">One file with the whole app: workouts, programs, food, supplements, body, photos and settings.${keys ? ' Your API keys are in it too, so keep it private.' : ''}</p>
      <button class="wide primary" data-act="expjson">Export everything</button>
      <button class="textbtn sm" data-act="expcsv">Only workouts, as a spreadsheet</button>
      <h2>Import</h2>
      <p class="small">Pick an AFS Lift export to bring the whole app back, or a file from somewhere else to add what's in it. You see what it holds before anything changes.</p>
      <label class="filebtn wide ${st.busy ? 'disabled' : ''}">${st.busy ? 'Reading…' : 'Choose a file'}<input type="file" id="any-file" multiple hidden ${st.busy ? 'disabled' : ''}></label>
      ${(st.err || []).map((e) => `<p class="small fwarn">${esc(e)}</p>`).join('')}
      <details class="acc"><summary><b>Automatic backups</b><span class="muted small">${s.lastBackupError ? `<span class="warn">Last try failed: ${esc(s.lastBackupError)}</span>` : last ? `Last one ${when(last)}` : 'None yet'}</span></summary><div class="accbody">
        ${isNative ? `<p class="small">Kept in <b>Documents/${B.FOLDER}</b>, even if the app is uninstalled.</p>` : ''}
        <div class="row2"><div><label class="lab">Back up</label>${sel('st-bkevery', [['daily', 'Every day'], ['weekly', 'Every week'], ['off', 'Off']], s.backupEvery)}</div><div><label class="lab">Keep the newest</label>${sel('st-bkkeep', [[7, '7'], [14, '14'], [30, '30'], [60, '60']], s.backupKeep)}</div></div>
        <button class="wide" data-act="bknow">Back up now</button>
        <span class="lab">Go back to one</span>
        <div id="bk-list"><p class="muted small">Looking for backups…</p></div></div></details>
    </div>`;
}

// ---- what to do with each kind of file: → the page to open, and what to run once it's open
const OPEN = {
  app: (f) => ({ sheet: restoreSheet(f.json) }),
  program: (f) => ({ sheet: { type: 'progimport', doc: expandCompact(f.json), err: '' } }),
  scan: (f) => { const r = parseScan(f.text); if (r.err) throw new Error(r.err); return { sheet: { type: 'scan', f: r.fields, plan: r.plan } }; },
  workouts: async (f) => ({ sheet: { type: 'import', file: f.file, preview: await previewFile(f.file) } }),
  weights: (f) => ({ sheet: weightState(f.text) }),
  pdf: async (f) => {
    const v = await modal(`<p>What is <b>${esc(f.file.name)}</b>?</p><div class="btns col2"><button data-m="program">A training program</button><button data-m="scan">A body scan</button></div>`);
    if (v === 'program') { const sheet = { type: 'pdfimport' }; return { sheet, run: () => pickPdf(f.file, sheet) }; }
    if (v !== 'scan') return null;
    const sheet = { type: 'scan', f: { unit: S.settings.unit, date: '' } };
    if (!S.settings.apiKey) sheet.err = 'Reading a report needs your Claude API key, in Settings. You can type the numbers in instead.';
    return { sheet, run: () => S.settings.apiKey && readScan(sheet, f.file) };
  },
};
export async function openFiles(files) {
  const st = top(), pages = [];
  let food = null;
  st.err = []; st.busy = true; renderLayer();
  for (const file of files) {
    try {
      const f = await identify(file);
      if (f.id === 'app' && files.length > 1) throw new Error('This one replaces the whole app, so pick it by itself.');
      // a food log and the custom foods that go with it are looked at together
      if (f.id === 'foodlog' || f.id === 'foods') { if (!food) pages.push({ sheet: (food = mfState()) }); await mfRead(food, f.buf); } else { const p = await OPEN[f.id](f); if (p) pages.push(p); }
    } catch (e) { st.err.push(files.length > 1 ? `${file.name}: ${e.message || e}` : e.message || String(e)); }
  }
  st.busy = false;
  if (top() !== st) return; // left while it was reading
  // the first file is on top; closing its page shows the next
  const ready = pages.filter((p) => p.sheet.type !== 'mfimport' || p.sheet.log || p.sheet.custom);
  for (const p of ready.reverse()) ui.stack.push(p.sheet);
  renderLayer();
  for (const p of ready) p.run?.();
}
document.addEventListener('change', (ev) => {
  if (ev.target.id !== 'any-file' || !ev.target.files?.length) return;
  const files = [...ev.target.files];
  ev.target.value = '';
  openFiles(files);
});

// ---- putting a whole-app file in place of what's here
function restoreSheet(snap) { B.checkSnapshot(snap); return { type: 'restore', snap }; }
const days = (l) => new Set(l.map((x) => x.date)).size;
const ROWS = [
  ['Workouts', (d) => days((d.sets || []).filter(C.isDone))], ['Exercises', (d) => (d.exercises || []).length], ['Programs', (d) => (d.programs || []).length + (d.foodprogs || []).length],
  ['Days of food', (d) => days((d.foodlog || []).filter((e) => !e.plan))], ['Your foods and recipes', (d) => (d.foods || []).length], ['Supplements', (d) => (d.supps || []).length],
  ['Weigh-ins and measurements', (d) => (d.records || []).length], ['Body scans', (d) => (d.scans || []).length], ['Photos', (d) => (d.photos || []).length],
];
export function sheetRestore(st) {
  const rows = ROWS.map(([l, n]) => [l, n(st.snap), n(S.data)]).filter(([, a, b]) => a || b), less = rows.filter(([, a, b]) => a < b).length, at = Date.parse(st.snap.exported);
  return `${sheetHead('Replace everything')}<div class="scroll form">
    <p class="flead">${at ? `Saved ${when(new Date(at))}` : 'AFS Lift export'}</p>
    <div class="card rst"><span></span><span>In the file</span><span>Here now</span>${rows.map(([l, a, b]) => `<b>${l}</b><b class="${a < b ? 'less' : ''}">${C.num(a, 0)}</b><span>${C.num(b, 0)}</span>`).join('')}</div>
    ${less ? '<p class="small fwarn">The file has less than what\'s here in the lines marked. What it doesn\'t have will be gone from the app.</p>' : ''}
    <p class="muted small">Settings come from the file too. What's here now is backed up first, so you can go back to it from Automatic backups.</p></div>
    <div class="ffoot"><button class="${less ? 'danger' : 'primary'}" data-act="dorestore" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Replacing…' : 'Replace everything with this'}</button></div>`;
}
A.dorestore = async () => {
  const st = top();
  if (st.busy) return;
  st.busy = true; renderLayer();
  try { await B.restoreFrom(st.snap); restored(); } catch (e) { st.busy = false; renderLayer(); toast(e.message || 'That file could not be read.'); }
};
A.bkrestore = async (d) => {
  try { push(restoreSheet(JSON.parse(await B.readBackup(d.name)))); } catch (e) { toast(e.message || 'That backup could not be read.'); }
};
A.bknow = async () => {
  try { await B.backupNow('manual'); toast('Backed up'); } catch (e) { toast(`Backup failed: ${e.message || e}`); }
  renderLayer();
};
A.expjson = async () => {
  try { await shareFile(`afs-lift-backup-${today()}.json`, JSON.stringify(S.snapshot()), 'application/json'); } catch (e) { toast(isNative ? 'Export cancelled' : e.message); }
};

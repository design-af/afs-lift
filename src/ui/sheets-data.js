// AFS Lift UI: sheets-data. Split from main.js; see src/main.js for boot.
import * as S from '../store.js';
import * as B from '../backup.js';
import * as W_ from './widget.js';
import { widgetPreview } from './widget-preview.js';
import * as T_ from './theme.js';
import { hcAvailable, hcPerms, isNative } from '../native.js';
import * as C from '../calc.js';
import * as P from '../programs.js';
import { currentBuild } from '../updater.js';
import { A, top, ui } from './state.js';
import { $, confirmBox, dateLabel, esc, render, renderLayer, sheetHead, shortDate, toast, today } from './core.js';
import { importFile } from '../importers.js';
import { assignMuscles } from '../muscles.js';
import * as T3 from '../ttf3d.js';
import * as U from '../usda.js';

// ---- import / export
// Step 1: pick a file. Step 2: review what's in it by category and exercise, choose, then import.
const lc = (n) => String(n).toLowerCase();
export const impSets = (e, st) => e.days.reduce((a, [d, n]) => a + ((!st.from || d >= st.from) && (!st.to || d <= st.to) ? n : 0), 0);
export function impGroups(st) {
  const g = new Map();
  for (const e of st.preview.exercises) {
    const k = e.sets ? e.category : 'Never logged in FitNotes';
    if (!g.has(k)) g.set(k, { name: k, color: e.sets ? e.color : '', list: [], never: !e.sets });
    g.get(k).list.push(e);
  }
  const out = [...g.values()];
  for (const x of out) x.list.sort((a, b) => b.sets - a.sets || a.name.localeCompare(b.name));
  return out.sort((a, b) => a.never - b.never || b.list.reduce((t, e) => t + e.sets, 0) - a.list.reduce((t, e) => t + e.sets, 0));
}
export function sheetImport(st) {
  if (!st.preview) {
    return `${sheetHead('Import from FitNotes')}
    <div class="scroll form">
      <p>Bring your FitNotes history into AFS Lift. Either file works:</p>
      <ol class="steps">
        <li><b>Backup file (best)</b>: in FitNotes go to <i>Settings → Backup → Back up now</i> (or share the backup to your phone), then pick that file here. Brings workouts, routines, body weight, measurements and workout notes.</li>
        <li><b>CSV export</b>: in FitNotes go to <i>Settings → Spreadsheet export</i> and export workouts. Brings workouts only.</li>
      </ol>
      <p class="muted small">After you pick a file you choose what to bring in, by category or exercise. Nothing is imported until you confirm.</p>
      <label class="filebtn primary">Choose file<input type="file" id="imp-file" hidden></label>
      <div id="imp-out">${st.result || ''}</div>
    </div>`;
  }
  const pv = st.preview;
  st.sel ||= new Set(pv.exercises.filter((e) => e.sets).map((e) => lc(e.name)));
  st.open ||= new Set();
  const groups = impGroups(st);
  const chosen = pv.exercises.filter((e) => st.sel.has(lc(e.name)));
  const nSets = chosen.reduce((a, e) => a + impSets(e, st), 0);
  const nNew = chosen.filter((e) => !e.match).length;
  const all = pv.exercises.filter((e) => e.sets);
  const firstAll = all.reduce((a, e) => (!a || (e.first && e.first < a) ? e.first : a), '');
  const lastAll = all.reduce((a, e) => (e.last > a ? e.last : a), '');
  st.after = (layer) => layer.querySelectorAll('[data-ind]').forEach((el) => { el.indeterminate = true; });
  const cats = groups.map((g, gi) => {
    const on = g.list.filter((e) => st.sel.has(lc(e.name))).length;
    const sets = g.list.reduce((a, e) => a + (st.sel.has(lc(e.name)) ? impSets(e, st) : 0), 0);
    const rows = g.list.map((e) => `<label class="improw"><input type="checkbox" data-chg="impex" data-n="${esc(lc(e.name))}" ${st.sel.has(lc(e.name)) ? 'checked' : ''}>
        <span class="mname"><b>${esc(e.name)}</b><span class="muted small">${e.sets ? `${impSets(e, st)} set${impSets(e, st) === 1 ? '' : 's'} · ${esc(shortDate(e.first))} – ${esc(shortDate(e.last))}` : 'no sets'}${e.match ? ` · <span class="impmatch">adds to your ${esc(e.match)}</span>` : ' · new exercise'}</span></span></label>`).join('');
    return `<div class="impcat card">
      <div class="imphead"><input type="checkbox" aria-label="All of ${esc(g.name)}" data-chg="impcat" data-g="${gi}" ${on === g.list.length ? 'checked' : ''} ${on && on < g.list.length ? 'data-ind="1"' : ''}>
        <button class="impopen" data-act="imptoggle" data-g="${esc(g.name)}"><span class="dot" style="background:${g.color || 'var(--mute)'}"></span><b>${esc(g.name)}</b>
        <span class="muted small">${on} of ${g.list.length}${g.never ? '' : ` · ${sets} sets`}</span><span class="chev">${st.open.has(g.name) ? '▴' : '▾'}</span></button></div>
      ${st.open.has(g.name) ? `<div class="implist">${rows}</div>` : ''}
    </div>`;
  }).join('');
  const backup = pv.kind === 'FitNotes backup';
  const other = backup ? `<span class="lab">Also bring in</span>
      <label class="check"><input type="checkbox" data-chg="impopt" data-k="notes" ${st.notes !== false ? 'checked' : ''}> Workout notes <span class="muted small">&nbsp;${pv.notes}</span></label>
      <label class="check"><input type="checkbox" data-chg="impopt" data-k="routines" ${st.routines !== false ? 'checked' : ''}> Routines, as programs <span class="muted small">&nbsp;${pv.routines.length}${pv.routines.length ? ` · ${esc(pv.routines.slice(0, 3).join(', '))}${pv.routines.length > 3 ? '…' : ''}` : ''}</span></label>
      <label class="check"><input type="checkbox" data-chg="impopt" data-k="body" ${st.body !== false ? 'checked' : ''}> Body weight &amp; measurements <span class="muted small">&nbsp;${pv.body}</span></label>
      ${pv.times ? `<label class="check"><input type="checkbox" data-chg="impopt" data-k="times" ${st.times !== false ? 'checked' : ''}> Workout start and end times <span class="muted small">&nbsp;${pv.times}</span></label>` : ''}
      ${st.routines !== false && pv.routines.length ? '<p class="muted small">Routine exercises you leave out are left out of those programs too.</p>' : ''}` : '';
  return `${sheetHead('Choose what to import')}
    <div class="scroll form">
      <p class="muted small">${esc(pv.kind)} · ${all.length} logged exercises · ${esc(shortDate(firstAll))} – ${esc(shortDate(lastAll))}</p>
      <div class="imptools"><button class="chip" data-act="impall" data-v="1">Select all</button><button class="chip" data-act="impall" data-v="0">Select none</button><button class="chip ghost" data-act="impreset">Choose a different file</button></div>
      <div class="imprange"><label class="lab" for="imp-from">Sets from</label><input id="imp-from" type="date" value="${esc(st.from || '')}" data-chg="impdate" data-k="from">
        <label class="lab" for="imp-to">to</label><input id="imp-to" type="date" value="${esc(st.to || '')}" data-chg="impdate" data-k="to"></div>
      ${cats}
      ${other}
      <span class="lab">If you already have data here</span>
      <label class="check"><input type="radio" name="imode" value="merge" ${st.mode !== 'replace' ? 'checked' : ''}> Merge (skips anything already imported)</label>
      <label class="check"><input type="radio" name="imode" value="replace" ${st.mode === 'replace' ? 'checked' : ''}> Replace my logged workouts first</label>
      <button class="wide primary" data-act="impgo" ${nSets || (backup && (st.notes !== false || st.routines !== false || st.body !== false)) ? '' : 'disabled'}>Import ${nSets} set${nSets === 1 ? '' : 's'} from ${chosen.length} exercise${chosen.length === 1 ? '' : 's'}</button>
      <p class="muted small">${nNew ? `${nNew} new exercise${nNew === 1 ? '' : 's'} will be added; the rest go onto exercises you already have.` : 'Everything goes onto exercises you already have.'}</p>
      <div id="imp-out">${st.result || ''}</div>
    </div>`;
}
A.bkall = () => { top().allBk = true; renderLayer(); };
export function sheetExport(st) {
  const s = S.settings;
  st.after = async (layer) => {
    const list = await B.listBackups();
    const el = $('#bk-list', layer);
    if (!el) return;
    const shown = st.allBk ? list : list.slice(0, 2); // newest two; the rest on request
    el.innerHTML = (list.length ? shown.map((b) => `<button class="maxrow" data-act="bkrestore" data-name="${esc(b.name)}"><span><b>${b.date ? b.date.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : esc(b.name)}</b><small>${C.num(b.size / 1024, 0)} KB · tap to restore</small></span></button>`).join('') : '<p class="muted small">No backups yet.</p>') + (list.length > 2 && !st.allBk ? `<button class="textbtn sm" data-act="bkall">Show all ${list.length}</button>` : '');
  };
  const last = s.lastBackup ? new Date(s.lastBackup) : null;
  const sel = (id, opts, val) => `<select id="${id}" data-setting>${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  return `${sheetHead('Backup and export')}
    <div class="scroll form">
      <h2>Automatic backups</h2>
      <p class="small">${isNative ? `In <b>Documents/${B.FOLDER}</b> (kept if the app is uninstalled). ` : ''}${last ? `Last backup ${last.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : 'No backup yet'}${s.lastBackupError ? ` · <span class="warn">last try failed: ${esc(s.lastBackupError)}</span>` : ''}</p>
      <div class="row2"><div><label class="lab">Back up</label>${sel('st-bkevery', [['daily', 'Every day'], ['weekly', 'Every week'], ['off', 'Off']], s.backupEvery)}</div><div><label class="lab">Keep the newest</label>${sel('st-bkkeep', [[7, '7'], [14, '14'], [30, '30'], [60, '60']], s.backupKeep)}</div></div>
      <button class="wide" data-act="bknow">Back up now</button>
      <h2>Restore</h2>
      <div id="bk-list"><p class="muted small">Looking for backups…</p></div>
      <label class="card listbtn filebtn"><b>Restore from a file</b><span class="muted small">Replaces everything on this phone</span><input type="file" id="restore-file" accept=".json,application/json" hidden></label>
      <h2>Export</h2>
      <div class="row2 expbtns"><button class="card listbtn" data-act="expjson"><b>Full backup</b><span class="muted small">Share one file with everything</span></button><button class="card listbtn" data-act="expcsv"><b>Workouts CSV</b><span class="muted small">For Excel or Sheets</span></button></div>
      <p class="muted small">${S.data.sets.length} sets · ${S.data.exercises.length} exercises · ${S.data.programs.length} programs stored on this phone.</p>
    </div>`;
}

// ---- settings
// where the USDA's downloaded foods stand
function usdaLine() {
  const i = U.info(), when = i && new Date(i.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  if (U.state.busy) return `Downloading… ${C.num(U.state.done, 0)} foods so far`;
  if (U.state.err) return `<span class="fwarn">${esc(U.state.err)}</span>${i ? ` The ${when} download is still here.` : ''}`;
  return i ? `${C.num(i.count, 0)} USDA foods on this phone, updated ${when}.` : 'Using the foods that came with the app.';
}
const usdaTick = () => { const el = $('#usda-state'); if (el) el.innerHTML = usdaLine(); };
A.usdaget = async () => { try { const r = await U.refresh(usdaTick); if (r) toast(`${C.num(r.foods.length, 0)} USDA foods saved`); } catch { /* the line says why */ } usdaTick(); };
export function sheetSettings(st) {
  const s = S.settings;
  st.after = async (layer) => {
    if (st.focus === 'warmups') { const d = $('#warmups', layer); if (d) { d.open = true; d.scrollIntoView(); } st.focus = null; }
    aboutAfter(st, layer);
    U.load().then(usdaTick);
    const el = $('#hc-status', layer);
    if (!el) return;
    const a = await Promise.race([hcAvailable(), new Promise((r) => setTimeout(() => r({ available: false, reason: 'Health Connect didn\'t answer. Is it installed and up to date?' }), 6000))]);
    if (!a.available) { el.textContent = `Not available: ${a.reason || 'install Health Connect from the Play Store'}`; return; }
    const pm = await hcPerms();
    const on = pm ? [pm.workouts && 'saving workouts', pm.calories && 'reading calories', pm.heart && 'reading heart rate'].filter(Boolean) : [];
    el.textContent = on.length ? `Connected: ${on.join(', ')}.` : 'Health Connect is available. Tap Connect, allow what you want, then pick what to sync.';
  };
  const sel = (id, opts, val) => `<select id="${id}" data-setting>${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  // collapsible sections, so the page fits on one screen when they're closed
  const sec = (id, title, sub, body) => `<details class="acc"${id ? ` id="${id}"` : ''}><summary><b>${title}</b><span class="muted small">${sub}</span></summary><div class="accbody">${body}</div></details>`;
  return `${sheetHead('Settings')}
    <div class="scroll form">
      ${sec('', 'Appearance', 'Accent colour, start page', `
      <div class="accents" role="radiogroup" aria-label="Accent colour">${T_.ACCENTS.map(([k, l, hex]) => `<button role="radio" aria-checked="${(s.accent || 'blue') === k}" class="${(s.accent || 'blue') === k ? 'on' : ''}" data-act="setaccent" data-v="${k}" style="--sw:${hex}"><i></i><span>${l}</span></button>`).join('')}
        <label class="${/^#/.test(s.accent || '') ? 'on' : ''}" style="--sw:${T_.accentHex()}"><input type="color" id="st-accent" value="${T_.accentHex()}" aria-label="Custom accent colour"><i></i><span>Custom</span></label></div>
      <label class="lab">Open the app to</label>${sel('st-start', W_.START_PAGES, s.startPage || 'log')}`)}
      ${sec('', 'Units & equipment', `${s.unit}, ${s.distUnit}, bar and plates`, `
      <label class="lab">Weight unit</label>${sel('st-unit', [['kg', 'Kilograms (kg)'], ['lb', 'Pounds (lb)']], s.unit)}
      <label class="lab">Distance unit</label>${sel('st-dunit', [['km', 'Kilometres'], ['mi', 'Miles'], ['m', 'Metres']], s.distUnit)}
      <label class="lab">Bar weight (${s.unit})</label><input id="st-bar" data-setting inputmode="decimal" value="${C.num(C.toUnit(s.bar, s.unit), 2)}">
      <label class="lab">Plates I have (${s.unit}, comma separated)</label><input id="st-plates" data-setting value="${(s.plates[s.unit] || []).join(', ')}">
      <label class="lab">Week starts on</label>${sel('st-week', [[0, 'Sunday'], [1, 'Monday']], s.weekStart)}
      <p class="muted small">Weights are stored in kilograms, so switching units never loses precision.</p>`)}
      ${sec('', 'Workout', 'Rest timer, notifications, feedback, effort', `
      <label class="lab">Default rest (seconds)</label><input id="st-rest" data-setting inputmode="numeric" value="${s.rest}">
      <label class="check"><input type="checkbox" id="st-auto" data-setting ${s.autoTimer ? 'checked' : ''}> Start the rest timer when I save a set</label>
      <label class="check"><input type="checkbox" id="st-live" data-setting ${s.liveTimers !== false ? 'checked' : ''}> Show workout time and rest timer in the notification bar</label>
      <label class="check"><input type="checkbox" id="st-awake" data-setting ${s.keepAwake !== false ? 'checked' : ''}> Keep the screen on during a workout <span class="muted small">&nbsp;while the workout clock runs and the app is open</span></label>
      <label class="check"><input type="checkbox" id="st-fb" data-setting ${s.fbSurvey !== false ? 'checked' : ''}> Ask how it went when a workout is done <span class="muted small">&nbsp;recovery, pump, workload, joints</span></label>
      <label class="check"><input type="checkbox" id="st-t3" data-setting ${s.t3Animations !== false ? 'checked' : ''}> Show 3D exercise animations <span class="muted small">&nbsp;downloaded once per exercise and kept on your phone</span></label>
      ${T3.native ? `<p class="muted small t3store" id="t3-kept">3D kept on this phone: …</p>
      <div class="btns"><button class="ghost" data-act="t3all">Download all (${T3.t3Sex()} body)</button><button class="ghost" data-act="t3del">Delete downloaded 3D</button></div>` : ''}
      <label class="check"><input type="checkbox" id="st-gv" data-setting ${s.gvAnimations !== false ? 'checked' : ''}> Show GIF animations where there's no 3D <span class="muted small">&nbsp;© Gym visual, load when online</span></label>
      <label class="lab">Effort per set</label>${sel('st-effort', [['rpe', 'RPE (6–10)'], ['rir', 'Reps in reserve'], ['off', 'Off']], s.effort)}`)}
      ${sec('', 'Home Screen widgets', 'Today\'s workout, calories and macros', `
      ${widgetPreview()}
      <p class="muted small">Long-press your Home Screen, choose Widgets, then AFS Lift. The buttons above work the same way here.</p>
      <label class="lab">App icon on the</label>${sel('st-wicon', [['left', 'Left'], ['right', 'Right']], s.widgetIcon || 'left')}
      <label class="lab">Under today's workout, up to two</label>
      ${(() => { const on = W_.widgetPick(); return W_.INSIGHTS.map(([k, l]) => `<label class="check"><input type="checkbox" data-widget="${k}" ${on.includes(k) ? 'checked' : ''}> ${l}${on.includes(k) ? ` <span class="muted small">#${on.indexOf(k) + 1}</span>` : ''}</label>`).join(''); })()}`)}
      ${sec('warmups', 'Warm-ups', 'Schemes by number of warm-up sets', `
      <p class="muted small">Each line is one warm-up scheme, as % of your heaviest working set for that exercise today, rounded to your plates. Use <b>bar</b> for the empty bar. A program's warm-up count picks the line (a "2–3" uses the ${s.warmupRange === 'low' ? 'low' : 'high'} end); with no count, you choose when you tap + Warm-up.</p>
      ${[1, 2, 3, 4].map((c) => `<label class="lab">${c} set${c === 1 ? '' : 's'}</label><input id="st-wu${c}" data-setting value="${esc(C.formatWarmupTemplate(P.warmupTemplate(c)))}" placeholder="e.g. 50% x5, 75% x3">`).join('')}
      <label class="lab">For a range like "2–3"</label>${sel('st-wurange', [['high', 'Use the high end'], ['low', 'Use the low end']], s.warmupRange || 'high')}`)}
      ${sec('', 'Health Connect', 'Body weight, workouts, watch calories', `
      <div id="hc-status" class="muted small">Checking…</div>
      <button class="wide" data-act="hcconnect">Connect to Health Connect</button>
      <label class="check"><input type="checkbox" id="st-hcw" data-setting ${s.hcWeight ? 'checked' : ''}> Sync body weight both ways</label>
      <label class="check"><input type="checkbox" id="st-hcx" data-setting ${s.hcWorkouts ? 'checked' : ''}> Save workouts when I tap Finish workout</label>
      <label class="check"><input type="checkbox" id="st-hcc" data-setting ${s.hcCalories ? 'checked' : ''}> Show my watch's calories and heart rate for each workout</label>`)}
      ${sec('', 'Macros', 'Fasting, food search', `
      <button class="wide" data-act="fasting">Fasting timer and eating window</button>
      <label class="lab">USDA key <span class="muted small">stays on this phone</span></label><input id="st-usda" data-setting autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(s.usdaKey || '')}" placeholder="Shared key">
      <p class="small" id="usda-state">${usdaLine()}</p><button class="wide" data-act="usdaget" ${s.usdaKey ? '' : 'disabled'}>Download USDA foods now</button>
      <p class="muted small">With a free key from <button class="link" data-act="openurl" data-url="https://fdc.nal.usda.gov/api-key-signup">USDA FoodData Central</button>, brands come up as you type, and the USDA's current basic foods and dishes are kept on this phone and checked for updates every month.</p>`)}
      ${sec('', 'Claude', 'API key for programs and described meals', `
      <label class="lab">API key <span class="muted small">for generating programs and describing meals; stays on this phone</span></label><input id="st-key" data-setting type="password" autocomplete="off" value="${esc(s.apiKey || '')}" placeholder="sk-ant-…">
      <label class="lab">Model</label><input id="st-model" data-setting value="${esc(s.model || 'claude-sonnet-5-5')}">`)}
      ${sec('', 'About & updates', 'Version, updates, credits', aboutBody(st))}
      ${sec('', 'Erase data', 'Remove everything on this device', `
      <button class="wide danger" data-act="eraseall">Erase all data on this device</button>
      <p class="muted small">Removes every workout, exercise, program, body entry, photo and setting. Export a backup first if you might want it back.</p>`)}
    </div>`;
}
async function aboutAfter(st, layer) {
  if (!st.build) st.build = await currentBuild();
  const el = $('#ab-ver', layer);
  if (el) el.textContent = st.build.build ? `Version ${st.build.version} (build ${st.build.build})` : 'Running in a browser';
}
function aboutBody(st) {
  return `<div class="center">
      <div class="logo">${appGlyph()}</div>
      <h2>AFS Lift</h2>
      <p class="muted" id="ab-ver">${st.build ? `Version ${st.build.version} (build ${st.build.build})` : '…'}</p>
      <p>A personal workout log. Your data stays on this phone unless you export it.</p>
      <button class="wide" data-act="checkupdate">Check for updates</button>
      <div id="ab-upd"></div>
      <p class="muted small">Updates also arrive through Obtainium. An independent app, not affiliated with FitNotes.</p>
      <h3 class="lab">Credits</h3>
      <p class="muted small credits">Food data: <button class="link" data-act="openurl" data-url="https://fdc.nal.usda.gov">USDA FoodData Central</button> (public domain), and <button class="link" data-act="openurl" data-url="https://world.openfoodfacts.org">Open Food Facts</button> for barcodes, under the Open Database License. Supplement labels: <button class="link" data-act="openurl" data-url="https://dsld.od.nih.gov">NIH Dietary Supplement Label Database</button> (public domain).</p>
      <p class="muted small credits">3D exercise animations: <button class="link" data-act="openurl" data-url="https://github.com/cihataykas/talktofit-3d-exercises">TalktoFit 3D Exercises</button> © 2026 Mustafa Cihat Aykaş, MIT License. Gym machines from <button class="link" data-act="openurl" data-url="https://github.com/devteamdrew/gym3d">gym3d</button> © 2026 devteamdrew, MIT License.<br>Exercise animations © Gym visual — <button class="link" data-act="openurl" data-url="https://gymvisual.com/">gymvisual.com</button>, used at 180×180 and loaded online, never stored in the app.<br>
        Exercise photos and steps: free-exercise-db (public domain).<br>
        Body figure: react-native-body-highlighter (MIT).</p>
    </div>`;
}
export function sheetAbout(st) {
  st.after = (layer) => aboutAfter(st, layer);
  return `${sheetHead('About')}<div class="scroll form">${aboutBody(st)}</div>`;
}
export function appGlyph() {
  return `<svg viewBox="0 0 72 72" width="72" height="72" aria-hidden="true"><rect width="72" height="72" rx="16" fill="#12141a"/><g transform="translate(-18 -18)"><rect x="24" y="51" width="60" height="6" rx="1.5" fill="#f4f5f7"/><rect x="31" y="31" width="8" height="46" rx="2.5" fill="var(--accent)"/><rect x="69" y="31" width="8" height="46" rx="2.5" fill="var(--accent)"/><rect x="40.5" y="39" width="5" height="30" rx="2" fill="var(--accent)" opacity=".6"/><rect x="62.5" y="39" width="5" height="30" rx="2" fill="var(--accent)" opacity=".6"/></g></svg>`;
}

// ---- workout note / date jump
export function sheetNote(st) {
  const n = S.get('notes', st.date);
  return `${sheetHead('Workout note')}
    <div class="scroll form"><p class="muted">${dateLabel(st.date, true)}${dateLabel(st.date).includes(',') ? '' : `, ${shortDate(st.date)}`}</p>
      <textarea id="note-text" rows="8" placeholder="How did it feel? Sleep, energy, anything worth remembering.">${esc(n?.text || '')}</textarea>
      <div class="btns"><button class="primary" data-act="savenote">Save</button>${n ? '<button class="danger" data-act="delnote">Delete</button>' : ''}</div></div>`;
}
export function sheetDatePick() {
  return `${sheetHead('Go to date')}
    <div class="scroll form"><input id="dp" type="date" value="${ui.date}"><div class="btns"><button class="primary" data-act="godate">Go</button><button data-act="today">Today</button><button data-act="tomorrow">Tomorrow</button></div></div>`;
}

A.impex = (d) => { const st = top(); d.checked ? st.sel.add(d.n) : st.sel.delete(d.n); renderLayer(); };
A.impcat = (d) => { const st = top(); const g = impGroups(st)[Number(d.g)]; for (const e of g.list) d.checked ? st.sel.add(lc(e.name)) : st.sel.delete(lc(e.name)); renderLayer(); };
A.imptoggle = (d) => { const st = top(); st.open.has(d.g) ? st.open.delete(d.g) : st.open.add(d.g); renderLayer(); };
A.impall = (d) => { const st = top(); st.sel = new Set(d.v === '1' ? st.preview.exercises.filter((e) => e.sets).map((e) => lc(e.name)) : []); renderLayer(); };
A.impreset = () => { const st = top(); Object.assign(st, { preview: null, file: null, sel: null, open: null, from: '', to: '', result: '' }); renderLayer(); };
A.impdate = (d) => { top()[d.k] = d.value; renderLayer(); };
A.impopt = (d) => { top()[d.k] = d.checked; renderLayer(); };
A.impgo = async () => {
  const st = top();
  if (st.mode === 'replace' && !(await confirmBox('Replace your logged workouts with what you chose from this file?', 'Replace', true))) return;
  $('#imp-out').innerHTML = '<p class="muted">Importing…</p>';
  try {
    const r = await importFile(st.file, st.mode || 'merge', { only: st.sel, from: st.from || '', to: st.to || '', notes: st.notes !== false, routines: st.routines !== false, body: st.body !== false, times: st.times !== false });
    await assignMuscles(); // FitNotes categories → muscle groups
    st.preview = null; st.file = null; st.sel = null; st.open = null;
    st.result = `<div class="card ok"><b>Imported from ${esc(r.kind)}</b><p>${r.sets} sets${r.exercises ? `, ${r.exercises} new exercises` : ''}${r.routines ? `, ${r.routines} routines (now programs)` : ''}${r.body ? `, ${r.body} body entries` : ''}${r.notes ? `, ${r.notes} workout notes` : ''}${r.times ? `, ${r.times} workout times` : ''}${r.supersets ? `, supersets on ${r.supersets} days` : ''}${r.setNotes ? `, ${r.setNotes} set comments` : ''}${r.steps ? `, ${r.steps} weight steps` : ''}${r.bars ? `, ${r.bars} bar weights` : ''}.${r.unticked ? ` ${r.unticked} sets you never ticked off came in as skipped, so they don't count toward history, PRs or maxes.` : ''}${r.fixed ? ` Updated ${r.fixed} sets from an earlier import.` : ''}${r.skipped ? ` Skipped ${r.skipped} unreadable rows.` : ''}</p>
      <p class="muted small">Import again from the same file any time to add what you left out; anything already imported is skipped.</p>
      ${r.cardio ? '<p class="muted small">Check one cardio entry: if distances look 1000× off, tell Claude and the importer gets adjusted.</p>' : ''}</div>`;
  } catch (e) {
    st.result = `<div class="card bad"><b>Import failed</b><p>${esc(e.message || e)}</p></div>`;
  }
  renderLayer();
  render();
};

// ---- 3D animations kept on the phone
const mb = (n) => `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;
export function t3KeptFill() {
  const el = document.getElementById('t3-kept');
  if (el) T3.t3Stats().then(({ files, bytes }) => { el.textContent = files ? `3D kept on this phone: ${mb(bytes)} (${files} files)` : '3D kept on this phone: nothing yet — each exercise downloads the first time you open it.'; });
}
new MutationObserver(() => { if (document.getElementById('t3-kept')?.textContent.endsWith('…')) t3KeptFill(); }).observe(document.documentElement, { childList: true, subtree: true });
A.t3all = async () => {
  const el = document.getElementById('t3-kept');
  if (el) el.textContent = 'Checking what\'s needed…';
  const need = await T3.t3AllSize();
  if (!need) { if (el) el.textContent = 'Couldn\'t reach the 3D files. Try again when you\'re online.'; return; }
  if (!need.files) { t3KeptFill(); return; }
  if (!(await confirmBox(`Download ${mb(need.bytes)} of 3D animations for the ${T3.t3Sex()} body? Best on wifi. Exercises you've already opened aren't downloaded again.`, 'Download'))) { t3KeptFill(); return; }
  try {
    await T3.t3DownloadAll((d, n) => { const e = document.getElementById('t3-kept'); if (e) e.textContent = `Downloading 3D… ${d} of ${n}`; });
  } catch { const e = document.getElementById('t3-kept'); if (e) e.textContent = 'Download stopped. Try again when you\'re online.'; return; }
  t3KeptFill();
};
A.t3del = async () => {
  if (!(await confirmBox('Delete the 3D animations kept on this phone? They download again when you open an exercise.', 'Delete'))) return;
  await T3.t3DeleteAll();
  t3KeptFill();
};

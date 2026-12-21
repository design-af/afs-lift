// AFS Lift UI: sheets-data. Split from main.js; see src/main.js for boot.
import * as S from '../store.js';
import * as B from '../backup.js';
import * as W_ from './widget.js';
import * as T_ from './theme.js';
import { hcAvailable, isNative } from '../native.js';
import * as C from '../calc.js';
import * as P from '../programs.js';
import { currentBuild } from '../updater.js';
import { ui } from './state.js';
import { $, dateLabel, esc, sheetHead, shortDate } from './core.js';

// ---- import / export
export function sheetImport(st) {
  return `${sheetHead('Import from FitNotes')}
    <div class="scroll form">
      <p>Bring your FitNotes history into AFS Lift. Either file works:</p>
      <ol class="steps">
        <li><b>Backup file (best)</b>: in FitNotes go to <i>Settings → Backup → Back up now</i> (or share the backup to your phone), then pick that file here. Brings workouts, routines, body weight, measurements and workout notes.</li>
        <li><b>CSV export</b>: in FitNotes go to <i>Settings → Spreadsheet export</i> and export workouts. Brings workouts only.</li>
      </ol>
      <label class="lab">If you already have data here</label>
      <label class="check"><input type="radio" name="imode" value="merge" ${st.mode !== 'replace' ? 'checked' : ''}> Merge (skips anything already imported)</label>
      <label class="check"><input type="radio" name="imode" value="replace" ${st.mode === 'replace' ? 'checked' : ''}> Replace my logged workouts</label>
      <label class="filebtn primary">Choose file<input type="file" id="imp-file" hidden></label>
      <div id="imp-out">${st.result || ''}</div>
    </div>`;
}
export function sheetExport(st) {
  const s = S.settings;
  st.after = async (layer) => {
    const list = await B.listBackups();
    const el = $('#bk-list', layer);
    if (!el) return;
    el.innerHTML = list.length ? list.map((b) => `<button class="maxrow" data-act="bkrestore" data-name="${esc(b.name)}"><span><b>${b.date ? b.date.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : esc(b.name)}</b><small>${C.num(b.size / 1024, 0)} KB · tap to restore</small></span></button>`).join('') : '<p class="muted small">No backups yet.</p>';
  };
  const last = s.lastBackup ? new Date(s.lastBackup) : null;
  const sel = (id, opts, val) => `<select id="${id}" data-setting>${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  return `${sheetHead('Export & backup')}
    <div class="scroll form">
      <h2>Automatic backups</h2>
      <p class="muted small">${isNative ? `Saved as files in <b>Documents/${B.FOLDER}</b> on this phone, where they stay even if the app is uninstalled. Copy that folder to Google Drive or a computer now and then for a second copy.` : 'In this browser test space, backups are kept in the browser.'}</p>
      <p class="small">${last ? `Last backup ${last.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : 'No backup yet'}${s.lastBackupError ? ` · <span class="warn">last try failed: ${esc(s.lastBackupError)}</span>` : ''}</p>
      <div class="row2"><div><label class="lab">Back up</label>${sel('st-bkevery', [['daily', 'Every day'], ['weekly', 'Every week'], ['off', 'Off']], s.backupEvery)}</div><div><label class="lab">Keep the newest</label>${sel('st-bkkeep', [[7, '7'], [14, '14'], [30, '30'], [60, '60']], s.backupKeep)}</div></div>
      <button class="wide" data-act="bknow">Back up now</button>
      <h2>Restore</h2>
      <div id="bk-list"><p class="muted small">Looking for backups…</p></div>
      <button class="card listbtn" data-act="expcsv"><b>Export workouts as CSV</b><span class="muted small">Open in Excel or Google Sheets</span></button>
      <label class="card listbtn filebtn"><b>Restore from a file</b><span class="muted small">Pick a backup from anywhere, e.g. Drive or Downloads. Replaces everything on this phone.</span><input type="file" id="restore-file" accept=".json,application/json" hidden></label>
      <h2>Export</h2>
      <button class="card listbtn" data-act="expjson"><b>Share a full backup</b><span class="muted small">Everything in one file: workouts, exercises, programs, body data, settings.</span></button>
      <p class="muted small">${S.data.sets.length} sets · ${S.data.exercises.length} exercises · ${S.data.programs.length} programs stored on this phone.</p>
    </div>`;
}

// ---- settings
export function sheetSettings(st) {
  const s = S.settings;
  st.after = async (layer) => {
    if (st.focus === 'warmups') { $('#warmups', layer)?.scrollIntoView(); st.focus = null; }
    const el = $('#hc-status', layer);
    if (!el) return;
    const a = await hcAvailable();
    el.textContent = a.available ? 'Health Connect is available. Connect once, then pick what to sync.' : `Not available: ${a.reason || 'install Health Connect from the Play Store'}`;
  };
  const sel = (id, opts, val) => `<select id="${id}" data-setting>${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  return `${sheetHead('Settings')}
    <div class="scroll form">
      <h2>Appearance</h2>
      <div class="accents" role="radiogroup" aria-label="Accent colour">${T_.ACCENTS.map(([k, l, hex]) => `<button role="radio" aria-checked="${(s.accent || 'blue') === k}" class="${(s.accent || 'blue') === k ? 'on' : ''}" data-act="setaccent" data-v="${k}" style="--sw:${hex}"><i></i><span>${l}</span></button>`).join('')}
        <label class="${/^#/.test(s.accent || '') ? 'on' : ''}" style="--sw:${T_.accentHex()}"><input type="color" id="st-accent" value="${T_.accentHex()}" aria-label="Custom accent colour"><i></i><span>Custom</span></label></div>
      <label class="lab">Open the app to</label>${sel('st-start', W_.START_PAGES, s.startPage || 'log')}
      <label class="lab">Weight unit</label>${sel('st-unit', [['kg', 'Kilograms (kg)'], ['lb', 'Pounds (lb)']], s.unit)}
      <label class="lab">Distance unit</label>${sel('st-dunit', [['km', 'Kilometres'], ['mi', 'Miles'], ['m', 'Metres']], s.distUnit)}
      <label class="lab">Default rest (seconds)</label><input id="st-rest" data-setting inputmode="numeric" value="${s.rest}">
      <label class="check"><input type="checkbox" id="st-auto" data-setting ${s.autoTimer ? 'checked' : ''}> Start the rest timer when I save a set</label>
      <label class="check"><input type="checkbox" id="st-live" data-setting ${s.liveTimers !== false ? 'checked' : ''}> Show workout time and rest timer in the notification bar</label>
      <label class="lab">Bar weight (${s.unit})</label><input id="st-bar" data-setting inputmode="decimal" value="${C.num(C.toUnit(s.bar, s.unit), 2)}">
      <label class="lab">Plates I have (${s.unit}, comma separated)</label><input id="st-plates" data-setting value="${(s.plates[s.unit] || []).join(', ')}">
      <label class="lab">Effort per set</label>${sel('st-effort', [['rpe', 'RPE (6–10)'], ['rir', 'Reps in reserve'], ['off', 'Off']], s.effort)}
      <label class="lab">Week starts on</label>${sel('st-week', [[0, 'Sunday'], [1, 'Monday']], s.weekStart)}
      <p class="muted small">Weights are stored in kilograms, so switching units never loses precision.</p>
      <h2>Home Screen widget</h2>
      <p class="muted small">Long-press your Home Screen, choose Widgets, and add AFS Lift. It shows up to four of these, in this order, and opens the app to the page above.</p>
      ${(() => { const on = s.widgetItems?.length ? s.widgetItems : W_.DEFAULT_WIDGET; return W_.INSIGHTS.map(([k, l]) => `<label class="check"><input type="checkbox" data-widget="${k}" ${on.includes(k) ? 'checked' : ''}> ${l}${on.includes(k) ? ` <span class="muted small">#${on.indexOf(k) + 1}</span>` : ''}</label>`).join(''); })()}
      <div class="widgetprev" aria-label="Widget preview"><span>AFS Lift</span>${W_.widgetRows().map((r) => `<div><em>${esc(r.label)}</em><b>${esc(r.value)}</b></div>`).join('') || '<p class="muted small">Nothing to show yet</p>'}</div>
      <h2 id="warmups">Warm-ups</h2>
      <p class="muted small">Each line is one warm-up scheme, as % of your heaviest working set for that exercise today, rounded to your plates. Use <b>bar</b> for the empty bar. A program's warm-up count picks the line (a "2–3" uses the ${s.warmupRange === 'low' ? 'low' : 'high'} end); with no count, you choose when you tap + Warm-up.</p>
      ${[1, 2, 3, 4].map((c) => `<label class="lab">${c} set${c === 1 ? '' : 's'}</label><input id="st-wu${c}" data-setting value="${esc(C.formatWarmupTemplate(P.warmupTemplate(c)))}" placeholder="e.g. 50% x5, 75% x3">`).join('')}
      <label class="lab">For a range like "2–3"</label>${sel('st-wurange', [['high', 'Use the high end'], ['low', 'Use the low end']], s.warmupRange || 'high')}
      <h2>Health Connect</h2>
      <div id="hc-status" class="muted small">Checking…</div>
      <button class="wide" data-act="hcconnect">Connect to Health Connect</button>
      <label class="check"><input type="checkbox" id="st-hcw" data-setting ${s.hcWeight ? 'checked' : ''}> Sync body weight both ways</label>
      <label class="check"><input type="checkbox" id="st-hcx" data-setting ${s.hcWorkouts ? 'checked' : ''}> Save workouts when I tap Finish workout</label>
      <h2>Claude</h2>
      <label class="lab">API key <span class="muted small">for generating programs; stays on this phone</span></label><input id="st-key" data-setting type="password" autocomplete="off" value="${esc(s.apiKey || '')}" placeholder="sk-ant-…">
      <label class="lab">Model</label><input id="st-model" data-setting value="${esc(s.model || 'claude-sonnet-5-5')}">
      <h2>Data</h2>
      <button class="wide danger" data-act="eraseall">Erase all data on this device</button>
      <p class="muted small">Removes every workout, exercise, program, body entry, photo and setting. Export a backup first if you might want it back.</p>
    </div>`;
}
export function sheetAbout(st) {
  st.after = async (layer) => {
    if (st.build) return;
    st.build = await currentBuild();
    const el = $('#ab-ver', layer);
    if (el) el.textContent = st.build.build ? `Version ${st.build.version} (build ${st.build.build})` : 'Running in a browser';
  };
  return `${sheetHead('About')}
    <div class="scroll form center">
      <div class="logo">${appGlyph()}</div>
      <h2>AFS Lift</h2>
      <p class="muted" id="ab-ver">${st.build ? `Version ${st.build.version} (build ${st.build.build})` : '…'}</p>
      <p>A personal workout log. Your data stays on this phone unless you export it.</p>
      <button class="wide" data-act="checkupdate">Check for updates</button>
      <div id="ab-upd"></div>
      <p class="muted small">Updates also arrive through Obtainium. An independent app, not affiliated with FitNotes.</p>
    </div>`;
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
    <div class="scroll form"><input id="dp" type="date" value="${ui.date}"><div class="btns"><button class="primary" data-act="godate">Go</button><button data-act="today">Today</button></div></div>`;
}

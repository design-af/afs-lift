// AFS Lift UI: events. Split from main.js; see src/main.js for boot.
import * as C from '../calc.js';
import { keepAwake } from '../native.js';
import * as P from '../programs.js';
import * as S from '../store.js';
import { importFile, previewFile } from '../importers.js';
import { gvResults } from './gv-ui.js';
import { A, top, ui } from './state.js';
import { $, confirmBox, dUnit, esc, ex, render, renderLayer, toast, unit, uOf, applyFilter } from './core.js';
import { fillLibPicker, pickerList } from './sheets-exercise.js';
import { setEditorLive } from './sheets-tools.js';
import { compressImage } from './sheets-insights.js';
import { applyValues, fillEmpty, refreshNext, rowValues } from './actions-workout.js';
import { resyncLive, refreshPlates } from './log.js';
import { widgetPick } from './widget.js';
import { applyAccent } from './theme.js';
import { pickPdf } from './sheets-pdf.js';
import { assignMuscles } from '../muscles.js';
import { expandCompact } from '../programImport.js';

// ---------------------------------------------------------------- events
// Tapping a number field selects its value, so typing replaces it (tap "7", type "10").
document.addEventListener('focusin', (ev) => {
  const el = ev.target;
  if (!(el instanceof HTMLInputElement) || el.readOnly) return;
  const numeric = el.classList.contains('win') || el.type === 'number' || /^(decimal|numeric)$/.test(el.inputMode);
  if (!numeric || !el.value) return;
  // after the browser places the caret from the tap
  setTimeout(() => { if (document.activeElement === el) { try { el.select(); } catch {} } }, 0);
});
document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  const fn = A[el.dataset.act];
  if (fn) { ev.preventDefault(); ev.stopPropagation(); fn(el.dataset, el); }
});

document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el.dataset.filter) { applyFilter(el); if (top()) top().q = el.value; return; }
  if (el.id === 'gv-q') { const st = top(); st.q = el.value; const l = document.getElementById('gv-list'); if (l) l.innerHTML = gvResults(el.value, null, null, st.kind); return; }
  if (el.classList.contains('win')) {
    el.classList.remove('pre');
    // plate lines follow the weight as you type it
    if (el.dataset.wf === 'kg') { const s = S.get('sets', el.dataset.id); if (s) refreshPlates(s.exerciseId, s.date, { id: s.id, kg: C.fromUnit(parseFloat(el.value) || 0, uOf(ex(s.exerciseId))) }); }
    return;
  }
  const st = top();
  if (el.id === 'pick-q' && st?.type === 'picker') {
    st.q = el.value;
    $('#pick-list').innerHTML = pickerList(st);
    return;
  }
  if (el.id === 'ee-name' && st?.type === 'exedit') {
    clearTimeout(st.nameT);
    st.nameT = setTimeout(() => fillLibPicker(st), 250);
    return;
  }
  if (el.id === 'pi-text' && st?.type === 'progimport') { st.text = el.value; return; }
  if (el.id === 'max-q' && st?.type === 'maxes') { st.q = el.value; clearTimeout(st.qt); st.qt = setTimeout(() => { renderLayer(); const i = $('#max-q'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 300); return; }
  if (el.dataset.bind === 'adj' && st?.vals) { st.vals[el.dataset.b][el.dataset.f] = parseFloat(el.value) || 0; return; }
  if (el.dataset.gen && st?.f) {
    const k = el.dataset.gen;
    st.f[k] = ['days', 'minutes', 'weeks'].includes(k) ? parseInt(el.value, 10) || 0 : el.value;
    return;
  }
  if (el.dataset.bind && st) {
    const b = el.dataset.bind;
    if (b === 'name' || b === 'notes') st.draft[b] = el.value;
    else if (b === 'set') {
      const s = st.draft.items[el.dataset.ri].sets[el.dataset.si];
      const v = el.value;
      if (el.dataset.f === 'kg') s.kg = C.fromUnit(parseFloat(v) || 0, unit());
      if (el.dataset.f === 'reps') s.reps = parseInt(v, 10) || 0;
      if (el.dataset.f === 'dist') s.dist = C.toMetres(parseFloat(v) || 0, dUnit());
      if (el.dataset.f === 'secs') s.secs = C.parseDuration(v);
    } else if (b === 'pg') {
      const f = el.dataset.f;
      if (f === 'name' || f === 'notes') st.draft[f] = el.value;
      if (f === 'weeks') st.draft.weeks = Math.max(0, parseInt(el.value, 10) || 0);
      if (f === 'deloadWeeks') st.draft.deloadWeeks = el.value.split(/[,\s]+/).map(Number).filter((n) => n > 0);
      if (f === 'deloadPct') st.draft.deloadPct = Math.min(90, Math.max(0, parseFloat(el.value) || 0)) / 100;
    } else if (b === 'pblock') {
      const it = st.draft.days[st.di].items[el.dataset.ii];
      if (!it.blocks?.length) it.blocks = P.blocksOf(it).map((x) => ({ ...x }));
      const blk0 = it.blocks[el.dataset.bi];
      const blk = P.blockAt(blk0, st.ew || 0);
      const f = el.dataset.f, v = el.value;
      const numf = parseFloat(v);
      const patch = {};
      if (f === 'name') patch.name = v;
      if (f === 'sets') patch.sets = Math.max(1, parseInt(v, 10) || 1);
      if (f === 'reps') patch.reps = parseInt(v, 10) || 0;
      if (f === 'repMax') patch.repMax = parseInt(v, 10) || 0;
      if (f === 'rpe') patch.rpe = numf > 0 ? Math.min(10, Math.max(5, numf)) : 0;
      if (f === 'kind') patch.kind = v;
      if (f === 'relPct') patch.relPct = numf > 0 ? numf : 80;
      if (f === 'relKg') patch.relKg = Number.isFinite(numf) ? C.fromUnit(numf, unit()) : 0;
      if (f === 'ref') patch.ref = v;
      if (f === 'pct') patch.pct = Math.min(110, Math.max(30, numf || 75));
      if (f === 'tmKg') patch.tmKg = numf > 0 ? C.fromUnit(numf, unit()) : 0;
      if (f === 'inc') patch.inc = numf > 0 ? C.fromUnit(numf, unit()) : 0;
      if (f === 'failLimit') patch.failLimit = parseInt(v, 10) || 0;
      if (f === 'deloadPct') patch.deloadPct = (numf || 10) / 100;
      if (f === 'startKg') patch.startKg = numf > 0 ? C.fromUnit(numf, unit()) : 0;
      if (f === 'mode' || f === 'rule') {
        patch[f] = v;
        if (f === 'rule' && v === 'double' && !(blk.repMax > blk.reps)) { patch.reps = blk.reps || 8; patch.repMax = Math.max((blk.reps || 8) + 4, 12); }
        if (f === 'mode' && v === 'relative' && !blk.ref) patch.ref = it.blocks.find((x) => x !== blk0)?.id || '';
      }
      // name, identity and links are program-wide; numbers follow the editor's week + scope
      const structural = ['name', 'ref', 'kind'].includes(f);
      P.patchBlock(st.draft, it.id, blk0.id, patch, structural ? 0 : st.ew || 0, structural || !st.ew ? 'all' : st.escope || 'rest');
      st.dirtyWeeks = true;
      if (f === 'mode' || f === 'rule') renderLayer();
    } else if (b === 'phase') {
      const ph = st.draft.phases[el.dataset.pi];
      const f = el.dataset.f, v = el.value;
      if (f === 'name') ph.name = v;
      if (f === 'from') ph.from = Math.max(1, parseInt(v, 10) || 1);
      if (f === 'to') ph.to = parseInt(v, 10) || 0;
      if (f === 'intensity') ph.intensity = (parseFloat(v) || 100) / 100;
      if (f === 'reps') ph.reps = parseInt(v, 10) || 0;
    } else if (b === 'pday') {
      st.draft.days[st.di][el.dataset.f] = el.value;
    } else if (b === 'pitem') {
      const it = st.draft.days[st.di].items[el.dataset.ii];
      const f = el.dataset.f;
      const v = el.value;
      if (f === 'sets') it.sets = Math.max(1, parseInt(v, 10) || 1);
      if (f === 'reps') it.reps = parseInt(v, 10) || 0;
      if (f === 'repMax') it.repMax = parseInt(v, 10) || 0;
      if (f === 'inc') it.inc = parseFloat(v) > 0 ? C.fromUnit(parseFloat(v), unit()) : 0;
      if (f === 'failLimit') it.failLimit = parseInt(v, 10) || 0;
      if (f === 'deloadPct') it.deloadPct = (parseFloat(v) || 10) / 100;
      if (f === 'startKg') it.startKg = parseFloat(v) > 0 ? C.fromUnit(parseFloat(v), unit()) : 0;
      if (f === 'note') it.note = v;
      if (f === 'pct') it.pct = Math.min(110, Math.max(30, parseFloat(v) || 75));
      if (f === 'rpe') it.rpe = Math.min(10, Math.max(5, parseFloat(v) || 8));
      if (f === 'tmKg') it.tmKg = parseFloat(v) > 0 ? C.fromUnit(parseFloat(v), unit()) : 0;
      if (f === 'group') it.group = v.trim().toUpperCase();
      if (f === 'warmup') it.warmup = el.checked;
      if (f === 'mode') { it.mode = v; renderLayer(); }
      if (f === 'rule') { it.rule = v; if (v === 'double' && !(it.repMax > it.reps)) { it.reps = it.reps || 8; it.repMax = Math.max(it.reps + 4, 12); } renderLayer(); }
    } else if (b === 'pl' || b === 'rc') {
      st[el.dataset.f] = el.value;
      const live = setEditorLive(st);
      if (live.out != null && $('#pl-out')) $('#pl-out').innerHTML = live.out;
      if (live.rc != null && $('#rc-out')) $('#rc-out').innerHTML = live.rc;
    }
  }
});

document.addEventListener('change', async (ev) => {
  const el = ev.target;
  if (el.dataset.chg && A[el.dataset.chg]) return A[el.dataset.chg]({ ...el.dataset, value: el.value, checked: el.checked });
  if (el.classList.contains('win')) {
    const s = S.get('sets', el.dataset.id);
    if (s) {
      const upd = { ...applyValues(s, rowValues(s.id), ex(s.exerciseId)), edited: true };
      await S.put('sets', upd);
      if (el.dataset.wf === 'kg' && (await fillEmpty(upd))) render();
      else if (el.dataset.wf === 'kg') refreshPlates(s.exerciseId, s.date);
      refreshNext(s.date); resyncLive(s.date); // notifications show what you typed
    }
    return;
  }
  if (el.id === 'ex-howto') { const st = top(); const e = ex(st.exId); await S.put('exercises', { ...e, notes: el.value.trim() }); toast('Saved'); return; }
  if (el.name === 'imode') top().mode = el.value;
  if (el.dataset.match !== undefined) {
    const st = top(); st.map[el.dataset.match] = el.value;
    const same = el.value !== 'new' && S.get('exercises', el.value)?.name.toLowerCase() === el.dataset.match;
    el.closest('.matchrow').className = `matchrow ${el.value === 'new' ? 'isnew' : same ? 'same' : 'mapped'}`;
    return;
  }
  if (el.id === 'pdf-file' && el.files[0]) {
    const f = el.files[0];
    el.value = '';
    await pickPdf(f);
    return;
  }
  if (el.id === 'pi-file' && el.files[0]) {
    const st = top();
    const f = el.files[0];
    el.value = '';
    try { st.doc = expandCompact(JSON.parse(await f.text())); st.err = ''; } catch (e) { st.doc = null; st.err = `That file isn't valid JSON: ${e.message}`; }
    renderLayer();
  }
  if (el.id === 'photo-file' && el.files[0]) {
    const file = el.files[0];
    el.value = '';
    try {
      const data = await compressImage(file);
      await S.put('photos', { id: S.uid(), date: ui.date, data });
      toast('Photo saved');
      renderLayer();
    } catch { toast("Couldn't read that image."); }
  }
  if (el.dataset.score) {
    if (el.dataset.score === 'sex') await S.saveSettings({ sex: el.value });
    if (el.dataset.score === 'age') await S.saveSettings({ age: parseInt(el.value, 10) || 0 });
    renderLayer();
  }
  if (el.dataset.scoremap) {
    await S.saveSettings({ scoreMap: { ...(S.settings.scoreMap || {}), [el.dataset.scoremap]: el.value } });
    renderLayer();
  }
  if (el.id === 'ex-note') {
    const st = top();
    const id = `${st.date}|${st.exId}`;
    const text = el.value.trim();
    if (text) await S.put('notes', { id, text }); else if (S.get('notes', id)) await S.del('notes', id);
    toast('Note saved');
  }
  if (el.id === 'imp-file' && el.files[0]) {
    const st = top();
    const file = el.files[0];
    el.value = '';
    $('#imp-out').innerHTML = '<p class="muted">Reading the file…</p>';
    try {
      const pv = await previewFile(file);
      if (pv.whole) {
        // an AFS Lift backup restores everything
        if (!(await confirmBox('This is an AFS Lift backup. Replace everything here with it?', 'Replace', true))) { $('#imp-out').innerHTML = ''; return; }
        const r = await importFile(file, 'replace');
        await assignMuscles();
        st.result = `<div class="card ok"><b>Restored</b><p>${r.sets} sets, ${r.exercises} exercises.</p></div>`;
      } else { st.file = file; st.preview = pv; st.result = ''; }
    } catch (e) {
      st.result = `<div class="card bad"><b>Couldn't read that file</b><p>${esc(e.message || e)}</p></div>`;
    }
    renderLayer();
  }
  if (el.id === 'restore-file' && el.files[0]) {
    const file = el.files[0];
    el.value = '';
    if (!(await confirmBox('Replace everything on this phone with this backup?', 'Restore', true))) return;
    try {
      await S.restore(JSON.parse(await file.text()));
      await assignMuscles();
      toast('Backup restored');
      ui.stack = [];
      render();
    } catch (e) {
      toast(e.message || 'That file could not be read.');
    }
  }
  if (el.id === 'st-accent') { await S.saveSettings({ accent: el.value }); applyAccent(); render(); return; }
  if (el.dataset.widget !== undefined) {
    const cur = widgetPick().filter((k) => k !== el.dataset.widget);
    const next = el.checked ? [...cur, el.dataset.widget] : cur;
    if (next.length > 2) { el.checked = false; toast('There\'s room for two. Untick one first.'); return; }
    await S.saveSettings({ widgetItems: next });
    renderLayer();
    return;
  }
  if (el.dataset.setting !== undefined) {
    const s = S.settings;
    const oldUnit = s.unit;
    const patch = {};
    if (el.id === 'st-unit') patch.unit = el.value;
    if (el.id === 'st-dunit') patch.distUnit = el.value;
    if (el.id === 'st-rest') patch.rest = Math.max(5, parseInt(el.value, 10) || 90);
    if (el.id === 'st-auto') patch.autoTimer = el.checked;
    if (el.id === 'st-live') patch.liveTimers = el.checked;
    if (el.id === 'st-awake') { patch.keepAwake = el.checked; if (!el.checked) keepAwake(false); }
    if (el.id === 'st-gv') patch.gvAnimations = el.checked;
    if (el.id === 'st-t3') patch.t3Animations = el.checked;
    if (el.id === 'st-fb') patch.fbSurvey = el.checked;
    if (el.id === 'st-start') patch.startPage = el.value;
    if (el.id === 'st-wicon') patch.widgetIcon = el.value;
    if (el.id === 'st-bar') patch.bar = C.fromUnit(parseFloat(el.value) || 0, oldUnit);
    if (el.id === 'st-week') patch.weekStart = Number(el.value);
    if (el.id === 'st-effort') patch.effort = el.value;
    if (el.id === 'st-bkevery') patch.backupEvery = el.value;
    if (el.id === 'st-bkkeep') patch.backupKeep = Number(el.value);
    if (/^st-wu\d$/.test(el.id)) {
      const c = Number(el.id.slice(5));
      const tpl = C.parseWarmupTemplate(el.value);
      if (!tpl.length && el.value.trim()) { toast('Write it like: bar x10, 50% x5, 75% x3'); return; }
      patch.warmups = { ...(s.warmups || {}), [c]: tpl.length ? tpl : C.DEFAULT_WARMUPS[c] };
      el.value = C.formatWarmupTemplate(patch.warmups[c]);
      toast(`${c}-set warm-up saved`);
    }
    if (el.id === 'st-wurange') patch.warmupRange = el.value;
    if (el.id === 'st-hcw') patch.hcWeight = el.checked;
    if (el.id === 'st-hcx') patch.hcWorkouts = el.checked;
    if (el.id === 'st-hcc') patch.hcCalories = el.checked;
    if (el.id === 'st-usda') patch.usdaKey = el.value.trim();
    if (el.id === 'st-key') patch.apiKey = el.value.trim();
    if (el.id === 'st-model') patch.model = el.value.trim() || 'claude-sonnet-5-5';
    if (el.id === 'st-plates') {
      const list = el.value.split(/[,\s]+/).map(Number).filter((n) => n > 0);
      patch.plates = { ...s.plates, [oldUnit]: list };
    }
    await S.saveSettings(patch);
    if (el.id === 'st-usda') { const b = document.querySelector('[data-act=usdaget]'); if (b) b.disabled = !patch.usdaKey; if (patch.usdaKey) A.usdaget(); }
    if (patch.widgetIcon) renderLayer();
    if (patch.unit) {
      // keep the bar sensible when switching units
      if (patch.unit === 'lb' && Math.abs(s.bar - 20) < 0.01) await S.saveSettings({ bar: 45 * C.KG_PER_LB });
      if (patch.unit === 'kg' && Math.abs(s.bar - 45 * C.KG_PER_LB) < 0.01) await S.saveSettings({ bar: 20 });
      renderLayer();
    }
  }
});

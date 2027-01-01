// AFS Lift UI: actions. Split from main.js; see src/main.js for boot.
import * as C from '../calc.js';
import * as S from '../store.js';
import * as P from '../programs.js';
import * as X from '../exlib.js';
import { maybeSurvey } from './sheets-feedback.js';
import { openHub, hubTab, needsKg, setKg } from './core.js';
import { ensureStarted } from './sheets-workout.js';
import { clockOf, ticks } from '../clock.js';
import { refreshNext, restsAfter } from './actions-workout.js';
import * as F from '../feedback.js';
import { askAgain } from '../calories.js';
import { keepAwake, liveWorkoutClear, tap, hcSaveWorkout, hcReadWeights, hcAvailable, hcConnect, isNative, shareFile } from '../native.js';
import * as Timer from '../timer.js';
import { ensureCategory, seedIfEmpty } from '../seed.js';
import { importProgram, expandCompact } from '../programImport.js';
import { installUpdate, checkForUpdate } from '../updater.js';
import { A, top, ui } from './state.js';
import { $, W, cat, confirmBox, dUnit, dateLabel, esc, ex, modal, toastAction, pop, promptBox, prsFor, push, render, renderLayer, setsFor, setsOn, shortDate, toast, today, unit, We, uOf } from './core.js';
import { actionSheet, dayGroups, dayOrder, lastFreeDay, lastWorkoutBefore, resyncLive, setFold } from './log.js';
import { fillLibPicker, pickerList } from './sheets-exercise.js';
import { RARE, openPlates, plateInv, rackSpec, saveLoading, seU, stepWeight } from './sheets-tools.js';
import { generateProgram, saveGenerated } from './sheets-generate.js';
import { missingMaxes, maxSource } from './sheets-program.js';
import { saveRecord } from './remind.js';
import { applyAccent } from './theme.js';
import { assignMuscles, categoryFor } from '../muscles.js';

A.tab = (d) => { ui.tab = d.tab; ui.stack = []; render(); $('#main .scroll')?.scrollTo(0, 0); };
// the day arrows step over rest days, but always stop at today and tomorrow
A.day = (d) => { ui.date = P.stepDay(ui.date, Number(d.d), today()); render(); };
A.tomorrow = () => { ui.date = C.addDays(today(), 1); ui.stack = []; ui.tab = 'log'; render(); };
A.restday = async (d) => {
  const on = !!d.on;
  const open = setsOn(ui.date).filter((s) => !C.isDone(s));
  if (on && setsOn(ui.date).some(C.isDone)) return toast('This day has logged sets');
  if (on && open.length && !(await confirmBox(`Clear the ${open.length} planned set${open.length === 1 ? '' : 's'} and make this a rest day?`, 'Rest day'))) return;
  if (on && open.length) await S.delMany('sets', open.map((s) => s.id));
  await P.setRestDay(ui.date, on);
  ui.stack = []; render();
  toast(on ? 'Rest day · the day arrows step over it' : 'Not a rest day');
};
A.today = () => { ui.date = today(); ui.stack = []; ui.tab = 'log'; render(); };
A.pickdate = () => push({ type: 'datepick' });
A.godate = () => { const v = $('#dp').value; if (v) { ui.date = v; ui.stack = []; ui.tab = 'log'; render(); } };
A.month = (d) => { const [y, m] = ui.month.split('-').map(Number); const dt = new Date(y, m - 1 + Number(d.d), 1); ui.month = C.isoDate(dt).slice(0, 7); render(); };
// Calendar (its plan bar is in cal-plan.js): the first tap shows that day under the month; tapping it again (or Open) goes to it.
A.calday = (d) => { if (ui.calSel === d.date) { ui.date = d.date; ui.tab = 'log'; } else ui.calSel = d.date; render(); };
A.back = async () => {
  const st = top();
  // workout time: leaving the page keeps what you typed (same as Done)
  if (st?.type === 'wtime') return A.wtsave({ leave: true });
  // plate calculator opened from a set: if you changed the weight, offer to put it on the set
  if (st?.type === 'plates' && st.setId && S.get('sets', st.setId)) {
    const t = parseFloat(st.target), t0 = parseFloat(st.start);
    const r = parseInt(st.reps, 10), r0 = parseInt(st.startReps, 10);
    const bwp = st.lo?.kind === 'bwplus';
    const wCh = (t > 0 || (bwp && Number.isFinite(t))) && Math.abs(t - (t0 || 0)) > 1e-6, rCh = r > 0 && r !== (r0 || 0);
    if (wCh || rCh) {
      const s = S.get('sets', st.setId);
      const what = `${wCh ? `<b>${C.num(t, 2)} ${seU(st)}</b>` : `${C.num(t0 || 0, 2)} ${seU(st)}`} × ${rCh ? `<b>${r}</b>` : r0 || '—'}`;
      const ok = await confirmBox(`Change this set to ${what}?`, 'Change set');
      if (ok) {
        const kg = C.fromUnit(t, seU(st));
        const upd = { ...s };
        if (wCh) { upd.kg = kg; if (!C.isDone(s)) { upd.typed = kg; if (s.tkg) upd.tkg = kg; } }
        if (rCh) { upd.reps = r; if (!C.isDone(s) && s.treps) upd.treps = r; }
        await S.put('sets', upd);
        refreshNext(s.date); resyncLive(s.date);
        toast('Set updated');
      }
    }
  }
  pop();
};
A.open = (d) => (d.sheet.startsWith('hub:') ? openHub(...d.sheet.slice(4).split(':')) : push({ type: d.sheet, ...(d.focus ? { focus: d.focus } : {}) }));
A.hubtab = (d) => hubTab(d.t);
A.note = () => push({ type: 'note', date: ui.date });
A.savenote = async () => {
  const st = top();
  const text = $('#note-text').value.trim();
  if (text) await S.put('notes', { id: st.date, text }); else await S.del('notes', st.date);
  pop();
};
A.delnote = async () => { await S.del('notes', top().date); pop(); };

A.add = () => push({ type: 'picker', purpose: 'log' });
A.pickcat = (d) => { top().cat = d.id; top().q = ''; renderLayer(); };
// Adds an exercise to the day's workout with planned sets, aimed from its last session.
export async function addToWorkout(exId) {
  const e = ex(exId);
  const date = ui.date;
  if (setsOn(date, exId).length) { render(); document.getElementById('wx-' + exId)?.scrollIntoView({ block: 'center' }); return; }
  const prevDay = lastFreeDay(exId, date);
  const prev = prevDay ? setsOn(prevDay, exId).filter((s) => C.isWork(s)) : [];
  const sg = e.type === 'weight_reps' && prev.length ? F.adjustFree(C.suggestFree(prev, e.increment > 0 ? e.increment : C.defaultStepKg(uOf(e))), e.id, date) : null;
  const n = Math.max(1, Math.min(prev.length || 3, 6));
  const t0 = Date.now();
  const sets = Array.from({ length: n }, (_, i) => {
    const pv = prev[i] || prev[prev.length - 1] || {};
    const kg = sg ? sg.kg : pv.kg || 0, reps = sg ? sg.reps : pv.reps || 0;
    return { id: S.uid() + i, date, exerciseId: exId, kg, reps, dist: pv.dist || 0, secs: pv.secs || 0, note: '', t: t0 + i, done: false, tkg: kg, treps: reps };
  });
  await S.putMany('sets', sets);
  render();
  setTimeout(() => document.getElementById('wx-' + exId)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
}
// Swap the exercise xs.exId on a day for another: say what stays, what moves and at which weights, ask whether
// the program changes too, then land on the new exercise, with undo.
async function swapTo(xs, toId) {
  const redraw = () => (xs.pseudo ? render() : renderLayer());
  const fromId = xs.exId, from = ex(fromId), to = ex(toId);
  if (!to || fromId === toId) return redraw();
  const day = setsOn(xs.date, fromId);
  if (!day.length) { xs.exId = toId; return redraw(); }
  const sets = (n) => `${n} set${n === 1 ? '' : 's'}`;
  const t = P.slotOn(xs.date, fromId);
  const prog = t && S.get('programs', t.prog);
  const once = t && P.swapPreview(xs.date, fromId, toId, 'once');
  let scope = 'once', logged = 'stay';
  const work = day.filter((s) => s.kind !== 'warm');
  const did = work.filter(C.isDone).length, left = work.filter((s) => !C.isDone(s) && !s.skipped).length || work.length - did;
  const back = once && P.itemAt(P.findItem(prog, t.item), t.wk).exerciseId === toId && !prog.run.swaps?.[t.item];
  // nothing to ask when the program already has this exercise here (swapping back)
  if (back) scope = 'program';
  if (did || (once && !back)) {
    const a = `<b>${esc(from?.name || 'Deleted exercise')}</b>`, b = `<b>${esc(to.name)}</b>`;
    const n = `${did} logged set${did === 1 ? '' : 's'}`;
    const what = () => (!did ? `${b} takes its place, with ${left === 1 ? 'its 1 set' : `all ${sets(left)}`}.` : logged === 'move' ? `${b} replaces ${a}. Your ${n} move${did === 1 ? 's' : ''} over as you logged ${did === 1 ? 'it' : 'them'}${left ? `, with ${left} left to do` : ''}.` : left ? `Your ${n} stay${did === 1 ? 's' : ''} as ${a}. The ${left} left become${left === 1 ? 's' : ''} ${b}, right after it.` : `Your ${n} stay${did === 1 ? 's' : ''} as ${a}. ${b} comes right after it, with all its sets to do.`);
    const aim = (pv) => { const pl = pv?.plans.find((x) => x.kg > 0); return to.type !== 'weight_reps' ? '' : pl ? `${We(pl.kg, to)} ${uOf(to)} × ${pl.reps}` : ''; };
    const own = once && P.swapPreview(xs.date, fromId, toId, 'program'), keep = once && P.swapPreview(xs.date, fromId, toId, 'keep');
    const src = own?.guess ? `estimated from your ${esc(ex(own.guess.from)?.name || '')}` : `from your own ${esc(to.name)} numbers`;
    const line = () => (!once || (logged === 'move' && !left) ? '' : aim(own) ? `Starts at <b>${aim(own)}</b>, ${src}.` : to.type === 'weight_reps' ? 'No max for it yet, so you fill in the first weight.' : '');
    const say = () => `${what()}${line() ? ` ${line()}` : ''}`;
    const ask = modal(`<h3>Swap to ${esc(to.name)}</h3>${did ? `<label class="lab">Keep the ${n} as</label><div class="swaplog"><button class="on" data-lg="stay">${esc(from?.name || 'The old one')}</button><button data-lg="move">${esc(to.name)}</button></div>` : ''}<p class="swapsay">${say()}</p><div class="btns swapq">${!once || back ? '<button class="primary" data-m="once">Swap</button>' : `
      <button class="primary" data-m="once">Just today<span class="small block">${esc(prog.name)} keeps ${esc(ex(P.itemAt(P.findItem(prog, t.item), t.wk).exerciseId)?.name || '')}</span></button>
      <button class="primary" data-m="program">Today and in the program<span class="small block">${esc(to.name)} from now on</span></button>
      ${aim(keep) && aim(keep) !== aim(own) ? `<button data-m="keep">In the program, same weights<span class="muted small block">Carries on from ${esc(from?.name || '')}: ${aim(keep)}</span></button>` : ''}`}
      <button class="textbtn" data-m="no">Cancel</button></div>`);
    const box = document.querySelector('.modal .swaplog');
    if (box) box.onclick = (ev) => {
      const b = ev.target.closest('[data-lg]');
      if (!b) return;
      logged = b.dataset.lg;
      box.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      box.parentElement.querySelector('.swapsay').innerHTML = say();
    };
    const c = await ask;
    if (!c) return redraw();
    if (!back) scope = c;
  }
  const r = await P.swapExercise(xs.date, fromId, toId, scope, logged);
  xs.exId = toId; xs.sel = null;
  if (xs.date === ui.date) {
    const g = P.supersetOf(xs.date, toId);
    ui.focus = { unit: g ? dayOrder(xs.date, dayGroups(xs.date)).find((x) => g.includes(x)) : toId, sel: setsOn(xs.date, toId).find((s) => !C.isDone(s) && !s.skipped)?.id };
    setFold(xs.date, toId, false);
    if (setsOn(xs.date, fromId).length) setFold(xs.date, fromId, true);
  }
  if (!xs.pseudo) render();
  redraw();
  if (xs.pseudo) document.getElementById('wx-' + toId)?.scrollIntoView({ block: 'nearest' });
  toastAction(`${r.added ? `${to.name} added: ${sets(r.added)}` : `Swapped to ${to.name}: ${sets(r.moved)}`}${scope === 'once' || !once || back ? '' : ' · program changed'}`, 'Undo', async () => { await r.undo(); ui.focus = {}; xs.exId = fromId; setFold(xs.date, fromId, false); redraw(); }, 7000);
}
A.pick = (d) => {
  const st = top();
  if (st.purpose === 'pgaddsub') {
    ui.stack.pop();
    const ed = top();
    const it = ed.draft.days[ed.di].items[st.ii];
    if (d.id !== it.exerciseId) it.mySubs = [...new Set([...(it.mySubs || []), d.id])];
    renderLayer();
    return;
  }
  if (st.purpose === 'pgchange') {
    ui.stack.pop();
    const ed = top();
    const item = ed.draft.days[ed.di].items[st.ii];
    const old = item.exerciseId;
    item.exerciseId = d.id;
    for (const w of Object.values(item.byWeek || {})) if (w.exerciseId === old) delete w.exerciseId;
    if (ed.draft.run?.swaps?.[item.id]) delete ed.draft.run.swaps[item.id];
    toast(`Changed to ${ex(d.id)?.name}. Save the program to keep it.`);
    renderLayer();
    return;
  }
  if (st.purpose === 'program') {
    ui.stack.pop();
    const ed = top();
    const item = P.newItem(d.id);
    const e = ex(d.id);
    if (e?.type !== 'weight_reps') { item.rule = 'none'; item.reps = e?.type === 'reps' ? 10 : 0; }
    ed.draft.days[ed.di].items.push(item);
    ed.open = item.id;
    renderLayer();
  } else if (st.purpose === 'superset') {
    ui.stack.pop();
    const xs = st.ssFor ? { date: st.date, exId: st.ssFor, pseudo: true } : top();
    if (d.id === xs.exId) return (xs.pseudo ? render() : renderLayer());
    const cur = P.supersets(xs.date);
    const mine = cur.find((g) => g.includes(xs.exId));
    const other = cur.find((g) => g.includes(d.id));
    let groups = cur.filter((g) => g !== mine && g !== other);
    groups.push([...new Set([...(mine || [xs.exId]), ...(other || [d.id])])]);
    P.setSupersets(xs.date, groups).then(() => { toast(`Superset with ${ex(d.id)?.name}`); (xs.pseudo ? render() : renderLayer()); });
    return;
  } else if (st.purpose === 'swap') {
    ui.stack.pop();
    const xs = st.swapFor ? { date: st.date, exId: st.swapFor, pseudo: true } : top();
    return swapTo(xs, d.id);
  } else if (st.purpose === 'merge') {
    ui.stack.pop();
    const from = ex(st.mergeFrom), into = ex(d.id);
    if (!from || !into || from.id === into.id) return renderLayer();
    mergeExercises(from, into);
    return;
  } else if (st.purpose === 'progress') {
    ui.prog.exId = d.id; ui.prog.metric = null; pop();
  } else {
    ui.stack.pop();
    addToWorkout(d.id);
  }
};
A.newex = (d) => {
  const st = top();
  push({ type: 'exedit', name: d.name || '', catId: st?.cat, returnTo: st?.type === 'picker' ? st.purpose : null });
};
A.openex = (d) => push({ type: 'exercise', exId: d.id, date: d.date || ui.date });
A.gotodate = (d) => { ui.date = d.date; ui.stack = []; ui.tab = 'log'; render(); };
A.extab = (d) => { top().tab = d.t; top().sel = null; renderLayer(); };
A.morehist = () => { top().histLimit = (top().histLimit || 30) + 30; renderLayer(); };
A.metric = (d) => { const st = top()?.type === 'exercise' ? top().graph : ui.prog; st.metric = d.m; top()?.type === 'exercise' ? renderLayer() : render(); };
A.range = (d) => { const st = top()?.type === 'exercise' ? top().graph : ui.prog; st.range = d.r; top()?.type === 'exercise' ? renderLayer() : render(); };
A.chartpt = (d) => { const [date, v] = d.tip.split('|'); const r = $(top() ? '#layer #readout' : '#main #readout'); if (r) r.textContent = `${shortDate(date)}: ${v}`; };
A.progpick = () => push({ type: 'picker', purpose: 'progress' });

A.step = (d) => {
  const inp = $('#' + d.f);
  const e = ex(top().exId);
  let step = 1;
  if (d.f === 'in-w') step = e.increment ? C.toUnit(e.increment, unit()) : unit() === 'lb' ? 5 : 2.5;
  if (d.f === 'in-d') step = dUnit() === 'm' ? 100 : 0.1;
  const v = Math.max(0, (parseFloat(inp.value) || 0) + step * Number(d.d));
  inp.value = C.num(v, 2);
  tap();
};
A.clearset = () => { top().effort = 0; document.querySelectorAll('.effort button').forEach((b) => b.classList.remove('on')); for (const id of ['in-w', 'in-r', 'in-d', 'in-h', 'in-m', 'in-s', 'in-note']) { const el = $('#' + id); if (el) el.value = ''; } };
A.selset = (d) => { const st = top(); st.sel = st.sel === d.id ? null : d.id; st.effort = undefined; renderLayer(); };
A.unsel = () => { top().sel = null; top().effort = undefined; renderLayer(); };
A.effort = (d, el) => {
  const st = top();
  const v = Number(d.v);
  st.effort = st.effort === v ? 0 : v;
  el.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) === st.effort));
  tap();
};

export function readEntry(e) {
  const v = (id) => parseFloat($('#' + id)?.value) || 0;
  const vals = { kg: 0, reps: 0, dist: 0, secs: 0, note: ($('#in-note')?.value || '').trim(), rpe: top().effort || 0, kind: top().kind || undefined };
  if ($('#in-w')) vals.kg = C.fromUnit(v('in-w'), uOf(e));
  if ($('#in-r')) vals.reps = Math.round(v('in-r'));
  if ($('#in-d')) vals.dist = C.toMetres(v('in-d'), dUnit());
  if ($('#in-m')) vals.secs = Math.round(v('in-h') * 3600 + v('in-m') * 60 + v('in-s'));
  if (e.type === 'weight_reps' && !(vals.reps > 0)) return [null, 'Enter the reps.'];
  if (e.type === 'reps' && !(vals.reps > 0)) return [null, 'Enter the reps.'];
  if (e.type === 'distance_time' && !(vals.dist > 0) && !(vals.secs > 0)) return [null, 'Enter a distance or time.'];
  if (e.type === 'time' && !(vals.secs > 0)) return [null, 'Enter a time.'];
  return [vals, null];
}

A.saveset = async () => {
  const st = top();
  const e = ex(st.exId);
  const [vals, err] = readEntry(e);
  if (err) return toast(err);
  let set;
  const sel = st.sel && S.get('sets', st.sel);
  if (sel) set = { ...sel, ...vals, done: true };
  else {
    const todays = setsOn(st.date, e.id);
    const planned = todays.find((s) => !C.isDone(s) && !s.skipped && (s.kind === 'warm') === (vals.kind === 'warm'));
    const tag = [...todays].reverse().find((s) => s.prog && s.item);
    set = planned ? { ...planned, ...vals, done: true }
      : { id: S.uid(), date: st.date, exerciseId: e.id, ...vals, t: Date.now(), done: true,
          ...(tag ? { prog: tag.prog, run: tag.run, wk: tag.wk, dy: tag.dy, item: tag.item, block: tag.block, extra: true } : {}) };
  }
  const wasEdit = sel && C.isDone(sel);
  if (!wasEdit) set.at = Date.now();
  await S.put('sets', set);
  if (!wasEdit) await ensureStarted(set.date);
  st.sel = null;
  st.effort = undefined;
  st.kind = undefined;
  toast(prsFor(e.id).has(set.id) ? 'New PR! Saved.' : wasEdit ? 'Updated' : 'Saved');
  await P.refreshRelative(set);
  if (!wasEdit) afterSet(st, e, set);
  renderLayer();
  if (!wasEdit) checkWorkoutDone(set.date);
};
A.skipset = async () => {
  const st = top();
  const s = S.get('sets', st.sel);
  await S.put('sets', { ...s, skipped: true });
  st.sel = null;
  toast("Skipped. It won't count as a miss.");
  renderLayer();
};
A.unskip = async () => {
  const st = top();
  const s = S.get('sets', st.sel);
  const { skipped, ...rest } = s;
  void skipped;
  await S.put('sets', rest);
  st.sel = null;
  renderLayer();
};
A.adjust = () => {
  const st = top();
  const tagged = setsOn(st.date, st.exId).find((s) => s.prog && s.item);
  push({ type: 'adjust', date: st.date, exId: st.exId, prog: tagged.prog, item: tagged.item, wk: tagged.wk, dy: tagged.dy, scope: 'today', vals: null });
};
A.delset = async () => {
  const st = top();
  await S.del('sets', st.sel);
  st.sel = null;
  renderLayer();
};
A.checkset = async (d) => {
  const s = S.get('sets', d.id);
  const e = ex(s.exerciseId);
  if (((e.type === 'weight_reps' || e.type === 'reps') && !(s.reps > 0)) || (needsKg(e) && !(s.kg > 0))) return push({ type: 'exercise', exId: s.exerciseId, date: s.date, sel: s.id });
  await S.put('sets', { ...s, done: true, at: Date.now() });
  await P.refreshRelative(s);
  if (restsAfter({ ...s, done: true })) Timer.start(restFor(e, s));
  render();
};

// After a set: rest timer, or move to the next exercise in a superset (rest after the last one).
// Rest: the program item's rest if this set came from a program, else the exercise's, else the default.
export function restFor(e, set) {
  if (set?.prog && set.item) {
    const p = S.get('programs', set.prog);
    const it = p && P.findItem(p, set.item);
    const r = it && P.itemAt(it, set.wk).rest;
    if (r > 0) return r;
  }
  return e.rest || S.settings.rest;
}
export function afterSet(st, e, set) {
  const grp = P.supersetOf(st.date, e.id);
  if (restsAfter(set)) Timer.start(restFor(e, set));
  if (!grp) return;
  const i = grp.indexOf(e.id);
  if (i < grp.length - 1) {
    st.exId = grp[i + 1];
    toast(`Superset → ${ex(grp[i + 1])?.name}`);
  } else {
    const firstLeft = setsOn(st.date, grp[0]).some((s) => !C.isDone(s));
    if (firstLeft) st.exId = grp[0];
  }
  st.tab = 'track';
}
A.kind = (d, el) => {
  top().kind = d.v;
  el.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === d.v));
};
A.ssnext = () => {
  const st = top();
  const g = P.supersetOf(st.date, st.exId);
  if (!g) return;
  st.exId = g[(g.indexOf(st.exId) + 1) % g.length];
  st.sel = null; st.effort = undefined; st.kind = undefined;
  renderLayer();
};
A.addwarm = async () => {
  const st = top();
  const e = ex(st.exId);
  const work = parseFloat($('#in-w')?.value) || 0;
  const workKg = work ? C.fromUnit(work, uOf(e)) : P.warmBase(setsOn(st.date, e.id));
  const step = e.increment > 0 ? e.increment : C.defaultStepKg(unit());
  const ramp = P.warmRamp(e.id, workKg, P.warmupTemplate(3), step);
  if (!ramp.length) return toast('Enter a working weight well above the bar first.');
  const existing = setsOn(st.date, e.id);
  const t0 = (existing.length ? Math.min(...existing.map((s) => s.t || 0)) : Date.now()) - 1000;
  const tagged = P.dayTag(existing);
  const tag = tagged ? { prog: tagged.prog, run: tagged.run, wk: tagged.wk, dy: tagged.dy, item: tagged.item } : {};
  await S.putMany('sets', ramp.map((w, i) => ({ id: S.uid() + 'w' + i, date: st.date, exerciseId: e.id, kg: w.kg, reps: w.reps, dist: 0, secs: 0, note: '', t: t0 + i, done: false, kind: 'warm', ...tag })));
  toast(`${ramp.length} warm-up sets added`);
  renderLayer();
};
A.sslink = () => push({ type: 'picker', purpose: 'superset' });
A.swap = () => push({ type: 'picker', purpose: 'swap' });
A.finish = async () => {
  const date = ui.date;
  const open = setsOn(date).filter((s) => !C.isDone(s) && !s.skipped);
  const byEx = [];
  for (const id of dayOrder(date, dayGroups(date))) {
    const mine = open.filter((s) => s.exerciseId === id);
    if (mine.length) byEx.push(`<li><b>${esc(ex(id)?.name || 'Deleted exercise')}</b> · ${mine.length} set${mine.length === 1 ? '' : 's'}${mine.some((s) => s.kind === 'warm') ? (mine.every((s) => s.kind === 'warm') ? ' (warm-up)' : ' (incl. warm-up)') : ''}</li>`);
  }
  const ok = await modal(open.length
    ? `<p><b>${open.length} set${open.length === 1 ? ' isn\'t' : 's aren\'t'} logged yet:</b></p><ul class="finlist">${byEx.join('')}</ul><p class="muted small">Finish anyway? ${date === today() && setsOn(date).some(C.isDone) ? 'They stay here, unlogged, and your next workout day offers to bring them over.' : 'They stay in the day, unlogged.'}</p><div class="btns"><button data-m="no">Keep going</button><button class="primary" data-m="ok">Finish anyway</button></div>`
    : `<p>Finish this workout?</p><div class="btns"><button data-m="no">Not yet</button><button class="primary" data-m="ok">Finish</button></div>`);
  if (!ok) return;
  await endWorkout(date);
  maybeSurvey(date, true);
};
// Stops the workout: clock, rest timer and their notifications; saves the time (and to Health Connect).
export async function endWorkout(date, msg = 'Workout finished') {
  const done = setsOn(date).filter(C.isDone);
  const ats = ticks(date);
  const end = date === today() ? Date.now() : (ats.length ? Math.max(...ats) + 120000 : 0);
  const prev = clockOf(date) || {};
  const start = prev.start || (ats.length ? Math.min(...ats) - 120000 : 0);
  const pausedMs = (prev.pausedMs || 0) + (prev.pausedAt ? end - prev.pausedAt : 0);
  const rec = { id: 'w|' + date, start, end, pausedMs, hc: false };
  if (S.settings.hcWorkouts && start && end > start) {
    const exNames = [...new Set(done.map((s) => ex(s.exerciseId)?.name).filter(Boolean))];
    const dt = P.dayTag(done);
    const prog = dt && S.get('programs', dt.prog);
    try {
      await hcSaveWorkout({ start, end, title: prog ? `${prog.name}: ${prog.days[dt.dy]?.name || 'Workout'}` : 'Strength training', notes: `${exNames.join(', ')} · ${done.length} sets` });
      rec.hc = true;
    } catch (e) { toast(`Health Connect: ${e.message || e}`); }
  }
  await S.put('notes', rec);
  liveWorkoutClear(); keepAwake(false); Timer.stop();
  toast(msg);
  render();
}
// After a set is logged: once every set of today's workout is done, the clock and rest timer stop before the survey.
export async function checkWorkoutDone(date) {
  if (date === today() && F.dayComplete(date) && !clockOf(date)?.end) await endWorkout(date, 'All sets done · workout finished');
  maybeSurvey(date);
}
A.usesuggest = (d) => {
  const w = $('#in-w'), r = $('#in-r');
  if (w) w.value = C.fmtW(Number(d.kg), unit());
  if (r) r.value = d.reps;
  tap();
};
A.manualtimer = () => { const e = ex(top().exId); Timer.start(e.rest || S.settings.rest); };
A.repeat = async () => {
  const from = lastWorkoutBefore(ui.date);
  const src = setsOn(from).filter(C.isDone);
  const base = Date.now();
  await S.putMany('sets', src.map((s, i) => ({ ...s, id: S.uid() + i, date: ui.date, done: false, note: '', t: base + i })));
  toast(`Copied ${src.length} sets as planned. Tap each to log it.`);
  render();
};

// exercise edit
A.editex = () => push({ type: 'exedit', exId: top().exId });
A.editexid = (d) => push({ type: 'exedit', exId: d.id });
A.saveex = async () => {
  const st = top();
  const name = $('#ee-name').value.trim();
  if (!name) return toast('Give it a name.');
  const dupe = S.data.exercises.find((e) => e.name.toLowerCase() === name.toLowerCase() && e.id !== st.exId);
  if (dupe) return toast('An exercise with that name already exists.');
  if (!st.mus?.primary?.length) return toast('Pick its main muscle.');
  const catId = (await categoryFor(st.mus.primary[0])).id;
  const inc = parseFloat($('#ee-inc').value);
  const rest = parseInt($('#ee-rest').value, 10);
  const base = st.exId ? ex(st.exId) : { id: S.uid() };
  const exUnit = $('#ee-unit')?.value || '';
  const stepU = uOf({ ...base, name, unit: exUnit });
  const obj = { ...base, name, unit: exUnit, categoryId: catId, type: $('#ee-type').value, increment: inc > 0 ? C.fromUnit(inc, stepU) : 0, rest: rest > 0 ? rest : 0, notes: $('#ee-notes').value.trim(), setup: ($('#ee-setup')?.value || '').trim() || undefined, fav: $('#ee-fav').checked,
    formUrl: $('#ee-form').value.trim(), fedb: st.fedb !== undefined ? st.fedb : base.fedb || '',
    muscles: { primary: [...st.mus.primary], secondary: [...st.mus.secondary] }, muscleSource: 'you',
    aliases: [...new Set(($('#ee-aka')?.value || '').split(',').map((a) => a.trim()).filter((a) => a && a.toLowerCase() !== name.toLowerCase()))] };
  const clash = obj.aliases.find((a) => S.data.exercises.some((e) => e.id !== obj.id && e.name.toLowerCase() === a.toLowerCase()));
  if (clash) return toast(`“${clash}” is already its own exercise. Merge them instead (button below).`);
  if (!st.exId && st.fedb === undefined) await X.autofill(obj);
  await S.put('exercises', obj);
  ui.stack.pop();
  if (!st.exId && st.returnTo) {
    const picker = top();
    if (picker?.type === 'picker') A.pick({ id: obj.id });
    else renderLayer();
  } else render();
};
A.pireadtext = () => { const st = top(); try { st.doc = expandCompact(JSON.parse(st.text || '')); st.err = ''; } catch (e) { st.doc = null; st.err = `Not valid JSON: ${e.message}`; } renderLayer(); };
A.doprogimport = async () => {
  const st = top();
  try {
    const { program, createdExercises } = await importProgram(st.doc, { map: st.map });
    await assignMuscles();
    ui.stack.pop();
    push({ type: 'program', id: program.id });
    toast(`Imported ${program.name}${createdExercises.length ? ` · ${createdExercises.length} new exercises` : ''}`);
  } catch (e) { st.err = e.message || String(e); renderLayer(); }
};
A.adjscope = (d) => { top().scope = d.v; renderLayer(); };
A.adjapply = async () => {
  const st = top();
  const p = structuredClone(S.get('programs', st.prog));
  const item = P.findItem(p, st.item);
  const plans = P.plannedBlocks(p, item, st.wk, st.date);
  if (st.scope === 'today') {
    // rewrite today's unlogged sets for this item; mark the session as adjusted (neutral for progression)
    const todays = S.data.sets.filter((s) => s.date === st.date && s.item === st.item && s.run === p.run?.id && s.kind !== 'warm');
    const del = [], put = [];
    for (const pl of plans) {
      const v = st.vals[pl.block.id];
      const mine = todays.filter((s) => (s.block || s.item) === pl.block.id && !s.extra);
      const done = mine.filter((s) => C.isDone(s));
      const open = mine.filter((s) => !C.isDone(s)).sort(C.setOrder);
      const reps = v.reps || pl.reps;
      for (const s of done) put.push({ ...s, adjusted: true });
      const wantOpen = Math.max(0, (v.sets || 1) - done.length);
      open.slice(wantOpen).forEach((s) => del.push(s.id));
      open.slice(0, wantOpen).forEach((s) => put.push({ ...s, reps, treps: reps, rpeTarget: v.rpe || s.rpeTarget, adjusted: true }));
      const proto = open[0] || mine[0];
      for (let i = open.length; i < wantOpen; i++) put.push({ ...proto, id: S.uid() + 'a' + i, reps, done: false, skipped: undefined, at: undefined, t: (proto?.t || Date.now()) + 50 + i, rpeTarget: v.rpe || proto?.rpeTarget || 0, adjusted: true });
    }
    await S.delMany('sets', del);
    await S.putMany('sets', put);
    toast('Changed for today only');
  } else {
    for (const pl of plans) {
      const v = st.vals[pl.block.id];
      const patch = { sets: v.sets, reps: v.reps, repMax: v.repMax > v.reps ? v.repMax : 0 };
      if (v.mode === 'pct') patch.pct = v.pct; else patch.rpe = v.rpe;
      if (patch.repMax) patch.rule = 'double';
      P.patchBlock(p, st.item, pl.baseBlock.id, patch, st.wk, st.scope);
    }
    await S.put('programs', p);
    const n = await P.refreshSession(S.get('programs', p.id), st.wk, st.dy, st.date);
    toast(st.scope === 'week' ? `Week ${st.wk} updated` : st.scope === 'rest' ? 'Program updated from now on' : 'Program updated for all weeks');
    void n;
  }
  pop();
};
// Merge one exercise into another: history, programs and names move over; the old name becomes an AKA.
// The merge is recorded on the kept exercise so it can be undone later (exercise names page → Pairings).
// Every place in a value where `val` appears: [[key, key…], …].
function pathsOf(o, val, path = [], out = []) {
  if (o === val) out.push(path);
  else if (o && typeof o === 'object') for (const k of Object.keys(o)) pathsOf(o[k], val, [...path, k], out);
  return out;
}
const setAt = (o, path, v) => { const last = path[path.length - 1]; let x = o; for (const k of path.slice(0, -1)) { x = x?.[k]; if (!x) return false; } if (!x || !(last in x)) return false; x[last] = v; return true; };
const getAt = (o, path) => path.reduce((x, k) => x?.[k], o);
// Program days where both exercises are separate slots: ["Program · Day", …]
export function sharedSlots(aId, bId) {
  const out = [];
  for (const p of S.data.programs) for (const d of p.days || []) {
    const ids = d.items.map((it) => [it.exerciseId, (p.run?.swaps || {})[it.id]]).flat();
    if (ids.includes(aId) && ids.includes(bId)) out.push(`${p.name} · ${d.name || 'a day'}`);
  }
  return out;
}
// what you wrote about an exercise on a day, and the joint pain you gave it, go where its sets go. Days where both
// were done keep theirs apart when undoing, since there's no telling them apart any more.
async function moveNotes(fromId, toId, dates) {
  for (const date of new Set(dates)) {
    if (setsOn(date, fromId).length) continue;
    const n = S.get('notes', `${date}|${fromId}`), to = S.get('notes', `${date}|${toId}`);
    if (n) { await S.put('notes', { ...n, id: `${date}|${toId}`, text: [to?.text, n.text].filter(Boolean).join('\n') }); await S.del('notes', n.id); }
    const fb = F.fbOf(date);
    if (fb?.joints?.[fromId] != null) { const { [fromId]: v, ...joints } = fb.joints; await S.put('notes', { ...fb, joints: { ...joints, [toId]: Math.max(v, joints[toId] ?? 0) } }); }
  }
}
export async function mergeExercises(from, into, { ask = true, quiet = false } = {}) {
  const shared = sharedSlots(from.id, into.id);
  const warn = shared.length ? `<br><br><b class="warnline">They're separate exercises in ${esc(shared.join(', '))}.</b> Merging puts both slots on ${esc(into.name)}.` : '';
  if (ask && !(await confirmBox(`Merge <b>${esc(from.name)}</b> into <b>${esc(into.name)}</b>? Its ${setsFor(from.id).length} logged sets move over and “${esc(from.name)}” becomes another name for it. You can undo this later under Exercise names → Pairings.${warn}`, 'Merge', true))) return false;
  const moved = setsFor(from.id);
  await S.putMany('sets', moved.map((x) => ({ ...x, exerciseId: into.id })));
  await P.renameInDays(from.id, into.id, moved.map((x) => x.date)); // same place in each day's order and supersets
  await moveNotes(from.id, into.id, moved.map((x) => x.date));
  const scored = Object.keys(S.settings.scoreMap || {}).filter((k) => S.settings.scoreMap[k] === from.id); // picked by hand for the strength score and clubs
  if (scored.length) await S.saveSettings({ scoreMap: { ...S.settings.scoreMap, ...Object.fromEntries(scored.map((k) => [k, into.id])) } });
  const progPaths = [];
  for (const p of S.data.programs) {
    const paths = pathsOf(p, from.id);
    if (!paths.length) continue;
    const q = structuredClone(p);
    for (const path of paths) setAt(q, path, into.id);
    await S.put('programs', q);
    progPaths.push({ prog: p.id, paths });
  }
  const cur = S.get('exercises', into.id) || into;
  const had = new Set((cur.aliases || []).map((a) => a.toLowerCase()));
  const added = [from.name, ...(from.aliases || [])].filter((a) => a.toLowerCase() !== cur.name.toLowerCase() && !had.has(a.toLowerCase()));
  const { merged: fromMerged = [], ...fromRec } = from;
  await S.put('exercises', {
    ...cur, max1rm: Math.max(cur.max1rm || 0, from.max1rm || 0), aliases: [...(cur.aliases || []), ...added],
    formUrl: cur.formUrl || from.formUrl || '', fedb: cur.fedb || from.fedb || '', notes: [cur.notes, from.notes].filter(Boolean).join('\n'),
    merged: [...(cur.merged || []), ...fromMerged, { ex: fromRec, sets: moved.map((x) => x.id), aliases: added, maxBefore: cur.max1rm || 0, programs: progPaths, ...(scored.length ? { scored } : {}), at: Date.now() }],
  });
  await S.del('exercises', from.id);
  // today's planned sets now have the merged history to go on
  await P.replanPending(into.id);
  ui.stack = ui.stack.filter((x) => x.exId !== from.id);
  if (!quiet) { toast(`Merged into ${into.name}`); render(); }
  return true;
}
// Undo a merge: the old exercise comes back with the sets that came from it, the program slots it was in
// point back to it, and sets logged since for those slots go back to it. Other sets logged since stay.
export async function unmergeExercise(intoId, at) {
  const into = S.get('exercises', intoId);
  const rec = (into?.merged || []).find((m) => m.at === at);
  if (!rec) return false;
  const back = new Set(rec.sets);
  const ex0 = S.get('exercises', rec.ex.id) ? { ...rec.ex, id: S.uid() } : rec.ex;
  await S.put('exercises', ex0);
  // program slots back to the old exercise (only where they still point at the kept one)
  const items = new Set();
  for (const { prog, paths } of rec.programs || []) {
    const p = S.get('programs', prog);
    if (!p) continue;
    const q = structuredClone(p);
    let n = 0;
    for (const path of paths) {
      if (getAt(q, path) !== intoId) continue;
      if (setAt(q, path, ex0.id)) n++;
      // the slot this path belongs to: an item (…items.N.exerciseId / byWeek) or a swap (run.swaps.<itemId>)
      if (path[0] === 'run' && path[1] === 'swaps') items.add(path[2]);
      const ii = path.indexOf('items');
      if (ii >= 0) { const it = getAt(q, path.slice(0, ii + 2)); if (it?.id) items.add(it.id); }
    }
    if (n) await S.put('programs', q);
  }
  const goBack = S.data.sets.filter((x) => x.exerciseId === intoId && (back.has(x.id) || (x.item && items.has(x.item))));
  await S.putMany('sets', goBack.map((x) => ({ ...x, exerciseId: ex0.id })));
  await P.renameInDays(intoId, ex0.id, goBack.map((x) => x.date));
  await moveNotes(intoId, ex0.id, goBack.map((x) => x.date));
  const scored = (rec.scored || []).filter((k) => S.settings.scoreMap?.[k] === intoId);
  if (scored.length) await S.saveSettings({ scoreMap: { ...S.settings.scoreMap, ...Object.fromEntries(scored.map((k) => [k, ex0.id])) } });
  const drop = new Set(rec.aliases.map((a) => a.toLowerCase()));
  const notSame = [...new Set([...(into.notSame || []), ex0.id])];
  await S.put('exercises', { ...into, aliases: (into.aliases || []).filter((a) => !drop.has(a.toLowerCase())), merged: into.merged.filter((m) => m !== rec), max1rm: rec.maxBefore ?? into.max1rm, notSame });
  await P.replanPending(intoId);
  await P.replanPending(ex0.id);
  return ex0;
}
A.dupmerge = async (d) => { const into = ex(d.into), from = ex(d.from); if (into && from) await mergeExercises(from, into); };
A.dupnot = async (d) => { const a = ex(d.a), b = ex(d.b); if (!a || !b) return; await S.put('exercises', { ...a, notSame: [...new Set([...(a.notSame || []), b.id])] }); renderLayer(); };
A.mergeex = () => push({ type: 'picker', purpose: 'merge', mergeFrom: top().exId });
// A max typed as a 1RM, or a set like "185x8" / "185 x 8 @ 9" that the app converts. Returns kg (0 = none).
export function parseMaxInput(v, u = unit()) {
  const t = String(v || '').trim().toLowerCase();
  const mm = t.match(/^([\d.]+)\s*[x×*]\s*(\d+)(?:\s*@\s*([\d.]+))?/);
  if (mm) return C.e1rmAt(C.fromUnit(parseFloat(mm[1]), u), parseInt(mm[2], 10), mm[3] ? parseFloat(mm[3]) : 10);
  return parseFloat(t) > 0 ? C.fromUnit(parseFloat(t), u) : 0;
}
// Set a max: a 1RM, or a set like "185x8" / "185 x 8 @ 9" that the app converts.
A.setmax = async (d) => {
  const e = ex(d.id);
  const m = P.maxInfo(d.id);
  const u = uOf(e);
  const v = await promptBox(`${esc(e.name)}: ${m.value ? `now ${We(m.value, e)} ${u} (${esc(maxSource(m))}). ` : ''}Enter your 1RM in ${u}, or a recent set like ${u === 'kg' ? '24x10' : '185x8'} (add @9 for RPE)`, m.manual ? We(m.manual, e) : '');
  if (v === null) return;
  const kg = parseMaxInput(v, u);
  await S.put('exercises', { ...e, max1rm: kg > 0 ? kg : 0, maxDate: kg > 0 ? today() : '' });
  // re-aim any unfinished program workout that uses this lift
  const act = P.active();
  if (act) { const nx = P.status(act).next; if (nx?.pending) await P.refreshSession(act, nx.wk, nx.dy, nx.pending.date); }
  await P.replanPending(e.id);
  toast(kg > 0 ? `${e.name}: 1RM ${We(kg, e)} ${u}` : 'Cleared');
  if (top()?.type === 'maxes') renderLayer(); else render();
};
A.eraseall = async () => {
  if (!(await confirmBox('Erase <b>all</b> data on this device? Workouts, exercises, programs, body data, photos and settings. This can\'t be undone.', 'Erase everything', true))) return;
  await S.eraseAll();
  await seedIfEmpty();
  ui.stack = []; ui.tab = 'log'; ui.date = today();
  render();
  toast('All data erased');
};
A.libpick = (d) => { top().fedb = d.id; fillLibPicker(top()); };
A.openurl = (d) => installUpdate(d.url);
A.forgetsub = async (d) => {
  const p = structuredClone(S.get('programs', d.prog));
  const item = p && P.findItem(p, d.item);
  if (!item) return;
  item.mySubs = (item.mySubs || []).filter((id) => id !== d.id);
  await S.put('programs', p);
  toast(`Forgot ${ex(d.id)?.name} as a swap`);
  const el = document.getElementById('pick-list'); if (el) el.innerHTML = pickerList(top());
};
A.picknew = async (d) => {
  const { ex: e } = await X.findOrCreate(d.name);
  A.pick({ id: e.id });
};
A.delex = async (d) => {
  const st = top();
  const n = Number(d.count);
  const ok = await confirmBox(n ? `Delete this exercise and its ${n} logged sets? This can't be undone.` : 'Delete this exercise?', 'Delete', true);
  if (!ok) return;
  await S.delMany('sets', setsFor(st.exId).map((s) => s.id));
  for (const p of S.data.programs) if (p.days.some((d) => d.items.some((it) => it.exerciseId === st.exId))) await S.put('programs', { ...p, days: p.days.map((d) => ({ ...d, items: d.items.filter((it) => it.exerciseId !== st.exId) })) });
  await S.del('exercises', st.exId);
  ui.stack = ui.stack.filter((x) => x.exId !== st.exId);
  render();
};
A.newcat = async () => { const n = await promptBox('New category name'); if (n?.trim()) { await ensureCategory(n); renderLayer(); } };
A.editcat = async (d) => {
  const c = S.get('categories', d.id);
  const n = await promptBox('Rename category (clear the name to delete it)', c.name);
  if (n === null) return;
  if (!n.trim()) {
    if (S.data.exercises.some((e) => e.categoryId === c.id)) return toast('Move or delete its exercises first.');
    await S.del('categories', c.id);
  } else await S.put('categories', { ...c, name: n.trim() });
  renderLayer();
};

// programs
A.newprog = () => push({ type: 'progedit', draft: P.newProgram(), di: 0 });
A.openprog = (d) => push({ type: 'program', id: d.id });
A.progtab = (d) => { top().tab = d.t; renderLayer(); };
A.editprog = (d) => push({ type: 'progedit', id: d.id, draft: structuredClone(S.get('programs', d.id)), di: 0 });
A.pgday = (d) => { top().di = Number(d.i); top().open = null; renderLayer(); };
A.pgaddday = () => { const st = top(); st.draft.days.push({ id: S.uid(), name: `Day ${st.draft.days.length + 1}`, notes: '', items: [] }); st.di = st.draft.days.length - 1; renderLayer(); };
A.pgdelday = async () => {
  const st = top();
  if (st.draft.days[st.di].items.length && !(await confirmBox('Remove this day and its exercises from the program?', 'Remove', true))) return;
  st.draft.days.splice(st.di, 1);
  st.di = 0;
  renderLayer();
};
A.pgaddex = () => push({ type: 'picker', purpose: 'program' });
A.pgchangeex = (d) => push({ type: 'picker', purpose: 'pgchange', ii: Number(d.ii) });
A.pgaddsub = (d) => push({ type: 'picker', purpose: 'pgaddsub', ii: Number(d.ii) });
A.pgdelsub = (d) => { const st = top(); const it = st.draft.days[st.di].items[Number(d.ii)]; it[d.k] = (it[d.k] || []).filter((_, i) => i !== Number(d.si)); renderLayer(); };
A.pgaddblock = (d) => {
  const it = top().draft.days[top().di].items[Number(d.ii)];
  if (!it.blocks?.length) it.blocks = P.blocksOf(it).map((x) => ({ ...x }));
  if (it.blocks.length === 1 && it.blocks[0].name === 'Working sets') it.blocks[0].name = 'Top set';
  const blk = d.kind === 'backoff' ? P.newBlock('Back-off', it.blocks[0].id) : { ...P.newBlock('Block'), mode: 'progress' };
  it.blocks.push(blk);
  renderLayer();
};
A.pgdelblock = (d) => {
  const it = top().draft.days[top().di].items[Number(d.ii)];
  const gone = it.blocks.splice(Number(d.bi), 1)[0];
  for (const b of it.blocks) if (b.ref === gone.id) b.ref = it.blocks.find((x) => x !== b)?.id || '';
  if (it.blocks.length === 1 && it.blocks[0].mode === 'relative') it.blocks[0].mode = 'progress';
  renderLayer();
};
A.pgweek = (d) => { const st = top(); st.ew = Number(d.w) || 0; st.escope ||= 'rest'; renderLayer(); };
A.pgscope = (d) => { top().escope = d.v; renderLayer(); };
A.pgaddphase = () => {
  const d = top().draft;
  d.phases ||= [];
  const last = d.phases[d.phases.length - 1];
  const from = last ? (last.to || last.from) + 1 : 1;
  d.phases.push({ name: `Phase ${d.phases.length + 1}`, from, to: from + 3, intensity: 1, reps: 0 });
  renderLayer();
};
A.pgdelphase = (d) => { top().draft.phases.splice(Number(d.pi), 1); renderLayer(); };
A.pgopen = (d) => { const st = top(); st.open = st.open === d.id ? null : d.id; renderLayer(); };
A.pgmove = (d) => {
  const st = top();
  const items = st.draft.days[st.di].items;
  const i = Number(d.ii), j = i + Number(d.d);
  if (j < 0 || j >= items.length) return;
  [items[i], items[j]] = [items[j], items[i]];
  renderLayer();
};
A.pgdelitem = (d) => { const st = top(); st.draft.days[st.di].items.splice(Number(d.ii), 1); renderLayer(); };
A.saveprog = async () => {
  const st = top();
  const d = st.draft;
  if (!d.name.trim()) return toast('Name the program.');
  if (!d.days.some((x) => x.items.length)) return toast('Add at least one exercise.');
  d.days = d.days.filter((x) => x.items.length || d.days.length === 1);
  await S.put('programs', { ...d, name: d.name.trim() });
  // re-plan an in-progress workout of this program so it reflects the edit
  const saved = S.get('programs', d.id);
  let refreshed = 0;
  if (saved.run && !saved.run.ended) {
    const nx = P.status(saved).next;
    if (nx?.pending) refreshed = await P.refreshSession(saved, nx.wk, nx.dy, nx.pending.date);
  }
  ui.stack.pop();
  if (!st.id) push({ type: 'program', id: d.id });
  else render();
  if (refreshed) toast("Today's remaining sets updated");
};
A.delprog = async (d) => {
  if (!(await confirmBox('Delete this program? Workouts you logged with it stay in your log.', 'Delete', true))) return;
  await S.del('programs', d.id);
  pop();
};
A.dupprog = async (d) => {
  const p = structuredClone(S.get('programs', d.id));
  p.id = S.uid();
  p.name += ' (copy)';
  p.run = null;
  p.history = [];
  for (const day of p.days) { day.id = S.uid(); for (const it of day.items) it.id = S.uid(); }
  await S.put('programs', p);
  ui.stack.pop();
  push({ type: 'program', id: p.id });
};
A.startprog = async (d) => {
  const p = S.get('programs', d.id);
  const other = P.active();
  if (other && other.id !== p.id) {
    if (!(await confirmBox(`Starting this ends ${esc(other.name)}. Its workouts stay in its history.`, 'Start', false))) return;
    await P.endRun(other, today());
  }
  await P.startRun(p, ui.date);
  toast(`${p.name} started`);
  const miss = missingMaxes(p);
  if (miss.length) return push({ type: 'needmax', ids: miss, progId: p.id });
  renderLayer();
};
A.needmaxsave = async () => {
  const st = top();
  for (const el of document.querySelectorAll('#layer [data-nm]')) {
    const e = ex(el.dataset.nm);
    const kg = parseMaxInput(el.value, uOf(e));
    if (kg > 0) { await S.put('exercises', { ...e, max1rm: kg, maxDate: today() }); }
  }
  await finishNeedMax(st);
};
A.needmaxskip = async () => { const st = top(); try { sessionStorage.setItem(`needmax|${st.progId}|${today()}`, '1'); } catch {} await finishNeedMax(st); };
async function finishNeedMax(st) {
  pop();
  if (st.then === 'day') return A.startday({ id: st.progId, asked: true });
  renderLayer();
}
A.endprog = async (d) => {
  const p = S.get('programs', d.id);
  const st = P.status(p);
  if (!st.finished && !(await confirmBox('End this program now? Your logged workouts stay, and you can run it again later.', 'End program', true))) return;
  const runId = p.run.id;
  const logged = P.runSets(p).some(C.isDone);
  // drop planned sets that were never logged
  await S.delMany('sets', P.runSets(p).filter((s) => !C.isDone(s)).map((s) => s.id));
  await P.endRun(S.get('programs', d.id), today());
  toast('Program finished');
  render();
  if (logged) push({ type: 'runreport', prog: p.id, run: runId }); // the block report, straight away
};
A.startday = async (d) => {
  const p = S.get('programs', d.id);
  const st = P.status(p);
  if (!st.next) return;
  // the workout page starts it on the day it shows; from anywhere else it's for today, not the day last looked at
  if (ui.tab !== 'log') {
    ui.date = today();
    // set up on an earlier day and never begun: it comes along
    if (st.next.pending && st.next.pending.date < today()) return A.pendhere(d);
  }
  // ask once a day for maxes this day's lifts still lack (skipped → not asked again today)
  let asked = d.asked; try { asked ||= sessionStorage.getItem(`needmax|${p.id}|${today()}`) === '1'; } catch {}
  if (!asked) {
    const miss = missingMaxes(p, st.next.dy);
    if (miss.length) return push({ type: 'needmax', ids: miss, progId: p.id, then: 'day', dayName: p.days[st.next.dy].name });
  }
  if (st.next.pending) {
    ui.date = st.next.pending.date;
  } else {
    await P.startSession(p, st.next.wk, st.next.dy, ui.date);
  }
  ui.tab = 'log';
  ui.stack = [];
  // remember the day's exercise order now, so later edits (re-planning, new 1RM, swaps) can't reshuffle it
  if (!S.get('notes', 'ord|' + ui.date)) { const order = dayOrder(ui.date, dayGroups(ui.date)); if (order.length) await S.put('notes', { id: 'ord|' + ui.date, order }); }
  const day = p.days[st.next.dy];
  toast(`${day.name} loaded. Tap a set when it's done.`);
  render();
};
A.opencal = () => { ui.tab = 'cal'; ui.month = ui.date.slice(0, 7); ui.calSel = ui.date; ui.stack = []; render(); };
// Log any program day, not just the next one: pick which date it goes on.
A.startslot = async (d) => {
  const p = S.get('programs', d.id);
  const wk = Number(d.wk), dy = Number(d.dy);
  const name = `${p.days[dy].name} · week ${wk}`;
  const opts = [...new Set([today(), ui.date, C.addDays(today(), 1)])].map((dt) => ({ k: dt, label: `Log it ${dt === today() ? 'today' : dt === C.addDays(today(), 1) ? 'tomorrow' : 'on ' + shortDate(dt)}`, value: setsOn(dt).length ? `${setsOn(dt).length} sets there already` : '', icon: 'cal' }));
  const k = await actionSheet(name, [...opts, { k: 'pick', label: 'Another day…', icon: 'cal' }]);
  if (!k) return;
  let date = k;
  if (k === 'pick') {
    date = await promptBox(`Log ${esc(name)} on (YYYY-MM-DD)`, ui.date, 'date');
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
  }
  const skipped = (p.run.skipped || []).filter((x) => x !== P.key(wk, dy));
  if (skipped.length !== (p.run.skipped || []).length) await S.put('programs', { ...p, run: { ...p.run, skipped } });
  await P.startSession(S.get('programs', p.id), wk, dy, date);
  if (!S.get('notes', 'ord|' + date)) await S.put('notes', { id: 'ord|' + date, order: dayOrder(date, dayGroups(date)) });
  ui.stack = []; ui.tab = 'log'; ui.date = date;
  render();
  toast(`${p.days[dy].name} (week ${wk}) on ${shortDate(date)} · tap a set when it's done`);
};
// A program day set up on another day with nothing logged: bring it here and start it.
// set up the program day the calendar has on this (coming) day
A.startat = async (d) => {
  const p = S.get('programs', d.id);
  await P.startSession(p, Number(d.wk), Number(d.dy), ui.date);
  ui.stack = []; render();
};
A.pendhere = async (d) => {
  const p = S.get('programs', d.id);
  const n = P.status(p)?.next;
  if (!n?.pending) return A.startday(d);
  const from = n.pending.date;
  const sets = n.pending.sets.filter((s) => s.date === from && !C.isDone(s));
  await S.putMany('sets', sets.map((s) => ({ ...s, date: ui.date })));
  if (!setsOn(from).length) {
    for (const k of ['ord|', 'ss|']) { const old = S.get('notes', k + from); if (old && !S.get('notes', k + ui.date)) { await S.put('notes', { ...old, id: k + ui.date }); await S.del('notes', k + from); } }
  }
  return A.startday(d);
};
A.skipday = async (d) => {
  const p = S.get('programs', d.id);
  const st = P.status(p);
  if (!st.next) return;
  if (!(await confirmBox(`Skip ${esc(p.days[st.next.dy].name)} (week ${st.next.wk})? Progression won't move for it.`, 'Skip'))) return;
  if (st.next.pending) await S.delMany('sets', st.next.pending.sets.filter((s) => !C.isDone(s)).map((s) => s.id));
  await P.skip(S.get('programs', d.id), st.next.wk, st.next.dy);
  render();
};

// body
A.bodym = (d) => { top().mid = d.id; renderLayer(); };
A.savebody = async () => {
  const st = top();
  const m = S.get('measures', st.mid);
  const v = parseFloat($('#b-val').value);
  const date = $('#b-date').value || today();
  if (!(v > 0)) return toast('Enter a value.');
  const value = m.unit === 'weight' ? C.fromUnit(v, unit()) : v;
  await saveRecord(m, value, date);
  toast('Saved');
  renderLayer();
};
A.bodyview = (d) => { top().view = d.v; renderLayer(); };
A.photopick = (d) => {
  const st = top();
  const i = st.pick.indexOf(d.id);
  if (i >= 0) st.pick.splice(i, 1);
  else if (st.pick.length < 4) st.pick.push(d.id);
  else return toast('Compare up to 4 at a time.');
  renderLayer();
};
A.photocmp = () => push({ type: 'photocmp', ids: [...top().pick] });
A.delphoto = async (d) => {
  if (!(await confirmBox('Delete this photo?', 'Delete', true))) return;
  await S.del('photos', d.id);
  const st = top();
  st.ids = st.ids.filter((x) => x !== d.id);
  const body = ui.stack.find((x) => x.type === 'body');
  if (body?.pick) body.pick = body.pick.filter((x) => x !== d.id);
  if (!st.ids.length) pop(); else renderLayer();
};
A.hcpull = async () => {
  try {
    const list = await hcReadWeights(365);
    const byDate = new Map();
    for (const w of list) byDate.set(C.isoDate(w.at), w.kg); // last reading of the day wins
    const add = [...byDate].filter(([date]) => !S.data.records.some((r) => r.measureId === 'bodyweight' && r.date === date)).map(([date, kg]) => ({ id: 'hc' + date, measureId: 'bodyweight', date, value: kg, note: 'Health Connect' }));
    await S.putMany('records', add);
    toast(add.length ? `Added ${add.length} weigh-ins from Health Connect` : 'Nothing new in Health Connect');
    renderLayer();
  } catch (e) { toast(`Health Connect: ${e.message || e}`); }
};
A.hcconnect = async () => {
  const a = await Promise.race([hcAvailable(), new Promise((r) => setTimeout(() => r({ available: false, reason: 'Health Connect didn\'t answer' }), 6000))]);
  if (!a.available) return toast(a.reason || 'Health Connect is not available');
  try {
    const r = await hcConnect(); askAgain();
    await S.saveSettings({ hcWeight: r.weightRead || r.weightWrite, hcWorkouts: r.workouts, hcCalories: r.calories || r.heart });
    toast(`Connected · weight ${r.weightWrite ? 'on' : 'off'} · workouts ${r.workouts ? 'on' : 'off'} · watch calories ${r.calories ? 'on' : 'off'}`);
    renderLayer();
  } catch (e) { toast(`Health Connect: ${e.message || e}`); }
};
A.repweek = (d) => { const st = top(); const cur = C.weekStartOf(today(), S.settings.weekStart); const n = C.addDays(st.ws, Number(d.d)); if (n <= cur) { st.ws = n; renderLayer(); } };
A.allsort = (d) => { top().sort = d.v; renderLayer(); };
A.scoreview = (d) => { top().view = d.v; renderLayer(); };
A.wplates = () => {
  const order = dayOrder(ui.date, dayGroups(ui.date));
  const sets = order.flatMap((id) => setsOn(ui.date, id).filter((x) => x.kind !== 'warm'));
  const next = sets.find((x) => !C.isDone(x)) || sets[sets.length - 1];
  const e = next && ex(next.exerciseId);
  if (!e || e.type !== 'weight_reps') return push({ type: 'plates' });
  openPlates(e.id, next.kg || next.tkg, next.id);
};
// What you can load changed: save it, and the sets not logged yet follow, with the one you opened this from.
const saveFit = async (st) => {
  const from = ui.date < today() ? ui.date : today(), plan = st.exId ? P.planAims(st.exId, from) : null;
  await saveLoading(st.exId, st.lo);
  if (!st.exId || !(await P.refitSets(st.exId, from, plan))) return;
  const s = st.setId && S.get('sets', st.setId);
  if (s && !C.isDone(s) && st.target === st.start) st.target = st.start = String(C.num(C.toUnit(s.kg, seU(st)), 2));
  resyncLive(today());
};
A.plset = async (d) => { const st = top(); st.lo = { ...st.lo, [d.f]: d.f === 'log' || d.f === 'rack' ? d.v : Number(d.v) }; await (d.f === 'log' ? saveLoading(st.exId, st.lo) : saveFit(st)); renderLayer(); };
A.setab = (d) => { const st = top(); st.tab = d.t; if (d.t === 'reps') { st.cw = st.target; st.cr = st.reps; } renderLayer(); };
// an add-on weight on a pin stack, on or off for this exercise
A.stadd = async (d) => {
  const st = top(), u = seU(st), v = Number(d.v), cur = (st.lo.adds || {})[u] || [];
  st.lo = { ...st.lo, adds: { ...(st.lo.adds || {}), [u]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] } };
  await saveFit(st);
  renderLayer();
};
A.lokinds = () => { top().kinds = true; renderLayer(); };
A.lokind = async (d) => {
  const st = top();
  const was = st.lo.kind;
  st.lo = { ...st.lo, kind: d.v };
  if (was !== d.v && (was === 'stack1' || d.v === 'stack1')) st.lo.log = 'each'; // arm or pin means nothing to the others
  if (d.v === 'barbell' && was !== 'barbell' && !(st.lo.base > 0)) st.lo.base = S.settings.bar || 20;
  if (d.v !== 'barbell' && was === 'barbell') st.lo.base = 0;
  if (d.v === 'onesided') st.lo.sides = 1; else if (was === 'onesided') st.lo.sides = 2;
  if (d.v.startsWith('stack')) { const k = (st.lo.stack || {})[seU(st)]; st.lo.base = C.fromUnit(k?.min ?? (seU(st) === 'kg' ? 5 : 10), seU(st)); }
  if (d.v.startsWith('db') || d.v === 'none' || d.v === 'bwplus') st.lo.base = 0;
  st.kinds = false;
  await saveFit(st);
  renderLayer();
};
// number fields of the loading setup: base, stack.min/step/max (this exercise), dbs.min/step/max (the gym)
A.loset = async (d) => {
  const st = top(); const u = seU(st);
  const v = parseFloat(d.value);
  if (!(v >= 0)) return renderLayer();
  const [grp, f] = d.f.split('.');
  if (grp === 'base') st.lo = { ...st.lo, base: C.fromUnit(v, u) };
  else if (grp === 'stack') {
    const k = { ...((st.lo.stack || {})[u] || {}), [f]: v };
    st.lo = { ...st.lo, stack: { ...(st.lo.stack || {}), [u]: k } };
    if (f === 'min') st.lo.base = C.fromUnit(v, u); // the lightest you can log, for warm-ups
  } else if (grp === 'dbs') {
    const k = { ...((S.settings.dbs || {})[u] || {}), [f]: v };
    await S.saveSettings({ dbs: { ...(S.settings.dbs || {}), [u]: k } });
  }
  await saveFit(st);
  renderLayer();
};
// a rack's lightest weight and ranges (dumbbells per unit, kettlebells in kg)
const rackSave = async (rack, fn) => {
  const st = top();
  const sp = rackSpec(rack, seU(st));
  fn(sp);
  sp.tiers = sp.tiers.filter((t) => t.step > 0).sort((a, b) => a.to - b.to);
  const val = { min: sp.min, tiers: sp.tiers };
  if (rack === 'kb') await S.saveSettings({ kbs: val });
  else await S.saveSettings({ dbs: { ...(S.settings.dbs || {}), [sp.ru]: val } });
  renderLayer();
};
A.rackset = (d) => rackSave(d.rack, (sp) => {
  const v = parseFloat(d.value);
  if (!(v > 0)) return;
  const [f, i] = d.f.split('.');
  if (f === 'min') sp.min = v; else sp.tiers[Number(i)][f] = v;
});
A.rackadd = (d) => rackSave(d.rack, (sp) => { const last = sp.tiers[sp.tiers.length - 1]; sp.tiers.push({ step: last.step * 2, to: last.to * 2 }); });
A.rackdel = (d) => rackSave(d.rack, (sp) => { if (sp.tiers.length > 1) sp.tiers.splice(Number(d.i), 1); });
A.rcstep = (d) => {
  const st = top();
  if (d.f === 'cr') st.cr = String(Math.max(1, Math.min(30, (parseInt(st.cr, 10) || 0) + Number(d.v))));
  else st.cw = String(C.num(stepWeight(st, parseFloat(st.cw) || 0, Number(d.v)), 2));
  renderLayer();
};
// plates you have for this exercise: tap a size to turn it off/on, −/+ by 2 (one a side), or type the count
const invSave = async (st, p, fn) => {
  const u = seU(st);
  const cur = plateInv(st.lo, u).find((x) => x.p === p);
  if (!cur) return;
  const counts = { ...(st.lo.counts || {}) }, offs = { ...(st.lo.off || {}) };
  const c = { ...(counts[u] || {}) };
  for (const x of plateInv(st.lo, u)) c[x.p] ??= x.count; // keep what older saves meant
  let off = new Set(plateInv(st.lo, u).filter((x) => x.off).map((x) => x.p));
  fn(c, off);
  counts[u] = c; offs[u] = [...off];
  const on = { ...(st.lo.on || {}), [u]: (RARE[u] || []).filter((x) => !off.has(x)) };
  const limits = { ...(st.lo.limits || {}) }; delete limits[u];
  st.lo = { ...st.lo, counts, off: offs, on, limits };
  await saveFit(st);
  renderLayer();
};
A.pltoggle = (d) => invSave(top(), Number(d.v), (c, off) => { const p = Number(d.v); if (off.has(p)) off.delete(p); else off.add(p); });
A.plcount = (d) => invSave(top(), Number(d.v), (c) => { const p = Number(d.v); c[p] = Math.max(0, (c[p] || 0) + 2 * Number(d.d)); });
A.plcountset = (d) => invSave(top(), Number(d.v), (c) => { const n = parseInt(d.value, 10); c[Number(d.v)] = n >= 0 ? Math.min(n, 99) : 0; });
A.plstep = (d) => {
  const st = top();
  st.target = String(C.num(stepWeight(st, parseFloat(st.target) || 0, Number(d.v)), 2));
  renderLayer();
};
A.bwsign = (d) => { const st = top(); const v = Math.abs(parseFloat(st.target) || 0); st.target = String(C.num(Number(d.v) < 0 ? -v : v, 2)); renderLayer(); };
A.serep = (d) => { const st = top(); st.reps = String(Math.max(0, (parseInt(st.reps, 10) || 0) + Number(d.v))); renderLayer(); };
A.rmmode = (d) => { top().rm = d.v; renderLayer(); };
// a row of the rep calculator goes onto the set (rounded to what you can load), back on the Plates tab
A.rmuse = (d) => {
  const st = top();
  st.target = String(C.num(stepWeight(st, Number(d.v), 0), 2));
  st.reps = d.r;
  st.tab = 'plates';
  renderLayer();
  toast(`${st.target} ${seU(st)} × ${st.reps} on the set`);
};
A.pluse = (d) => { top().target = String(C.num(Number(d.v), 2)); renderLayer(); };
A.clubpick = (d) => { top().club = Number(d.v); renderLayer(); };
A.clubedit = () => { const st = top(); st.edit = !st.edit; renderLayer(); };
A.geneq = (d, el) => { const f = top().f; const i = f.equipment.indexOf(d.v); if (i >= 0) f.equipment.splice(i, 1); else f.equipment.push(d.v); el.classList.toggle('on'); };
A.generate = async () => {
  const st = top();
  if (!S.settings.apiKey) return toast('Add your Claude API key in Settings first.');
  st.busy = true; st.error = '';
  renderLayer();
  try { st.result = await generateProgram(st.f); } catch (e) { st.error = e.message || String(e); }
  st.busy = false;
  if (top() === st) renderLayer();
};
A.genagain = () => { const st = top(); st.result = null; renderLayer(); };
A.gensave = async () => {
  const p = await saveGenerated(top().result);
  ui.stack.pop();
  push({ type: 'program', id: p.id });
  toast('Saved. Check it over, then Start program.');
};
A.delrec = async (d) => { await S.del('records', d.id); renderLayer(); };
A.addmeasure = async () => {
  const name = await promptBox('Measurement name (e.g. Waist)');
  if (!name?.trim()) return;
  const u = await promptBox('Unit (e.g. in, cm)', 'in');
  if (u === null) return;
  const m = { id: S.uid(), name: name.trim(), unit: u.trim(), order: S.data.measures.length };
  await S.put('measures', m);
  top().mid = m.id;
  renderLayer();
};
A.delmeasure = async () => {
  const st = top();
  if (!(await confirmBox('Delete this measurement and all its entries?', 'Delete', true))) return;
  await S.delMany('records', S.data.records.filter((r) => r.measureId === st.mid).map((r) => r.id));
  await S.del('measures', st.mid);
  st.mid = null;
  renderLayer();
};

// export
A.expcsv = async () => {
  const head = ['Date', 'Exercise', 'Category', `Weight (${unit()})`, 'Reps', 'Distance', 'Distance Unit', 'Time', 'RPE', 'Note'];
  const lines = [head.join(',')];
  for (const s of [...S.data.sets].filter(C.isDone).sort(C.setOrder)) {
    const e = ex(s.exerciseId);
    lines.push([s.date, e?.name, cat(e).name, s.kg ? W(s.kg) : '', s.reps || '', s.dist ? C.num(C.fromMetres(s.dist, dUnit()), 3) : '', s.dist ? dUnit() : '', s.secs ? C.fmtDuration(s.secs) : '', s.rpe || '', s.note].map(C.csvCell).join(','));
  }
  try { await shareFile(`afs-lift-workouts-${today()}.csv`, lines.join('\n'), 'text/csv'); } catch (e) { toast(isNative ? 'Export cancelled' : e.message); }
};
A.setaccent = async (d) => { await S.saveSettings({ accent: d.v }); applyAccent(); render(); };
// muscle chips in the exercise editor: off → main → also works → off
A.eemuscle = (d) => {
  const st = top(); const k = d.k; const m = st.mus;
  if (m.primary.includes(k)) { m.primary = m.primary.filter((x) => x !== k); m.secondary.push(k); }
  else if (m.secondary.includes(k)) m.secondary = m.secondary.filter((x) => x !== k);
  else m.primary.push(k);
  // keep whatever was typed in the form (name, notes, step…) across the redraw
  const keep = [...document.querySelectorAll('#layer [id^="ee-"]')].filter((el) => 'value' in el).map((el) => [el.id, el.value]);
  const y = $('#layer .scroll')?.scrollTop; renderLayer();
  for (const [id, v] of keep) { const el = document.getElementById(id); if (el && 'value' in el) el.value = v; }
  const sc = $('#layer .scroll'); if (sc && y != null) sc.scrollTop = y;
};
// a restored backup brings its own colours, and nothing open belongs to it
export function restored() { applyAccent(); ui.stack = []; ui.food.sel.clear(); render(); toast('Everything is back'); }
A.checkupdate = async () => {
  const out = $('#ab-upd');
  out.innerHTML = '<p class="muted">Checking…</p>';
  try {
    const r = await checkForUpdate();
    out.innerHTML = r.available ? `<p>Build ${r.latest} is out (you have ${r.current}).</p><button class="primary wide" data-act="install" data-url="${esc(r.url)}">Download update</button>` : `<p class="muted">${r.reason ? esc(r.reason) : "You're on the latest build."}</p>`;
  } catch {
    out.innerHTML = '<p class="muted">Couldn\'t reach GitHub.</p>';
  }
};
A.install = (d) => installUpdate(d.url);

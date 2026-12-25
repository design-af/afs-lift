// AFS Lift UI: actions-workout. Split from main.js; see src/main.js for boot.
import * as C from '../calc.js';
import { clearDay } from './sheets-workout.js';
import * as S from '../store.js';
import * as P from '../programs.js';
import { tap } from '../native.js';
import * as Timer from '../timer.js';
import { A, ui } from './state.js';
import { W, anchorEx, confirmBox, dUnit, esc, ex, promptBox, prsFor, push, render, renderLayer, setsOn, toast, unit, We, uOf } from './core.js';
import { actionSheet, dayGroups, dayOrder, short } from './log.js';
import { openPlates } from './sheets-tools.js';
import { checkWorkoutDone, restFor } from './actions.js';
import { ensureStarted } from './sheets-workout.js';

// ---------------------------------------------------------------- workout actions
export function rowValues(id) {
  const get = (f) => document.querySelector(`.win[data-wf="${f}"][data-id="${id}"]`)?.value ?? '';
  return { kg: get('kg'), reps: get('reps'), dist: get('dist'), time: get('time') };
}
export function applyValues(s, v, e) {
  const o = { ...s };
  if (e?.type === 'distance_time' || e?.type === 'time') {
    if (v.dist !== '') o.dist = C.toMetres(parseFloat(v.dist) || 0, dUnit());
    if (v.time !== '') o.secs = C.parseDuration(v.time);
  } else {
    if (v.kg !== '') o.kg = C.fromUnit(parseFloat(v.kg) || 0, uOf(e));
    if (v.reps !== '') o.reps = parseInt(v.reps, 10) || 0;
  }
  return o;
}
// When a load goes in for a set with no target, the remaining empty sets of the same block take it too.
export async function fillEmpty(set) {
  if (!(set.kg > 0)) return 0;
  const same = (x) => x.exerciseId === set.exerciseId && x.date === set.date && (x.block || x.item || '') === (set.block || set.item || '') && (x.kind || '') === (set.kind || '');
  const fill = S.data.sets.filter((x) => x.id !== set.id && same(x) && !C.isDone(x) && !x.edited && !(x.kg > 0) && !(x.tkg > 0) && (x.t || 0) > (set.t || 0));
  if (fill.length) await S.putMany('sets', fill.map((x) => ({ ...x, kg: set.kg })));
  return fill.length;
}
A.wcheck = async (d) => {
  const s = S.get('sets', d.id);
  const e = ex(s.exerciseId);
  if (C.isDone(s)) { await S.put('sets', { ...s, done: false }); render(); return; }
  const o = applyValues(s, rowValues(d.id), e);
  if ((e.type === 'weight_reps' || e.type === 'reps') && !(o.reps > 0)) return toast('Enter the reps first.');
  if (e.type === 'weight_reps' && !(o.kg > 0)) return toast('Enter the weight first.');
  const saved = { ...o, done: true, skipped: undefined, at: Date.now() };
  await S.put('sets', saved);
  await fillEmpty(saved);
  await P.refreshRelative(saved);
  await ensureStarted(s.date);
  tap();
  if (prsFor(e.id).has(saved.id)) toast(`New PR · ${short(saved, e)}`);
  // rest, or the next exercise of a superset
  const grp = P.supersetOf(s.date, s.exerciseId);
  labelRest(s.date, s.exerciseId);
  if (saved.kind !== 'warm' && S.settings.autoTimer && (!grp || grp[grp.length - 1] === s.exerciseId)) Timer.start(restFor(e, saved));
  anchorEx(s.exerciseId); // no jumping: the exercise stays put even when it rolls up
  render();
  await checkWorkoutDone(s.date);
};

// Machine settings: one line per exercise (seat 4, pad 2, wide grip…), shown on its set card.
A.wsetup = async (d) => {
  const e = ex(d.id);
  if (!e) return;
  const v = await promptBox(`Machine settings for ${esc(e.name)} (seat, pins, handles…)`, e.setup || '', 'text');
  if (v === null) return;
  const setup = v.trim();
  await S.put('exercises', { ...e, setup: setup || undefined });
  toast(setup ? 'Machine settings saved' : 'Machine settings cleared');
  render();
};

// ---------------------------------------------------------------- logging from the notification
// The next set to do: carry on with the exercise you're on, else the first open set of the day.
// The day's sets in the order you do them, as the workout screen shows them: exercises in the day's order,
// a superset as one unit whose sets alternate (A warm-up, B warm-up, A1, B1, A2, B2…).
function doOrder(date) {
  const groups = dayGroups(date);
  for (const l of groups.values()) l.sort(C.setOrder);
  const order = dayOrder(date, groups);
  const ss = P.supersets(date);
  const seen = new Set();
  const units = [];
  for (const id of order) {
    if (seen.has(id)) continue;
    const g = ss.find((x) => x.includes(id));
    const members = g ? order.filter((x) => g.includes(x)) : [id];
    members.forEach((x) => seen.add(x));
    const lists = members.map((m) => groups.get(m) || []);
    const sets = [];
    for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) if (l[i]) sets.push(l[i]);
    units.push({ members, sets });
  }
  return units;
}
// The set after one of afterEx's: the next one in the same exercise or superset, else the next exercise
// with sets left (wrapping round to any skipped earlier). Without afterEx: after the last set logged.
export function nextSet(date, afterEx = null) {
  const units = doOrder(date);
  const open = (x) => !C.isDone(x) && !x.skipped;
  if (!afterEx) {
    const last = setsOn(date).filter(C.isDone).sort((a, b) => (b.at || 0) - (a.at || 0))[0];
    afterEx = last?.exerciseId;
  }
  const i0 = units.findIndex((u) => u.members.includes(afterEx));
  for (let k = 0; k < units.length; k++) {
    const u = units[(Math.max(0, i0) + k) % units.length];
    const n = u.sets.find(open);
    if (n) return n;
  }
  return null;
}
// What it would log: the typed values, else the plan. null when something's missing (e.g. a "?" target).
function planned(s, e) {
  const kg = s.kg > 0 ? s.kg : s.tkg > 0 ? s.tkg : 0;
  const reps = s.reps > 0 ? s.reps : s.treps > 0 ? s.treps : 0;
  if ((e?.type === 'weight_reps' || e?.type === 'reps') && !(reps > 0)) return null;
  if (e?.type === 'weight_reps' && !(kg > 0)) return null;
  if (e && !['weight_reps', 'reps'].includes(e.type) && !(s.secs > 0 || s.km > 0 || s.tsecs > 0)) return null;
  return { kg, reps };
}
// The "Log …" button for a notification: { id, label } for the next set, or null.
export function quickAction(date, afterEx = null) {
  const n = nextSet(date, afterEx);
  const e = n && ex(n.exerciseId);
  const v = n && planned(n, e);
  if (!v) return null;
  return { id: n.id, label: e.type === 'weight_reps' ? `Log ${We(v.kg, e)}×${v.reps}` : e.type === 'reps' ? `Log ×${v.reps}` : 'Log set' };
}
// A set in a few words for notifications: "Pullover 115 lb × 9 · RPE 10": what's in the set's boxes
// (typed or prefilled), the RPE you entered or else its target; a warm-up says so.
export function setBrief(s) {
  const e = s && ex(s.exerciseId);
  if (!e) return '';
  const v = planned(s, e) || { kg: s.kg || s.tkg || 0, reps: s.reps || s.treps || 0 };
  const kg = v.kg || 0, reps = v.reps || 0;
  const r = reps ? String(reps) : s.amrap ? 'AMRAP' : '';
  const load = e.type === 'reps' ? (kg > 0 ? `+${We(kg, e)} ${uOf(e)}` : '') : kg > 0 ? `${We(kg, e)} ${uOf(e)}` : '';
  const what = [load, r].filter(Boolean).join(' × ');
  const rpe = s.rpe > 0 ? s.rpe : s.rpeTarget;
  const eff = rpe ? C.effortLabel(rpe, S.settings.effort === 'off' ? 'rpe' : S.settings.effort) : '';
  return [`${e.name}${s.kind === 'warm' ? ' (warm-up)' : ''}`, what, eff].filter(Boolean).join(' · ').replace(/ · (\d)/, ' $1');
}
let lastRest = null;
export function labelRest(date, exId) {
  lastRest = { date, exId };
  const next = nextSet(date, exId);
  Timer.setLabel(next ? `Next: ${setBrief(next)}` : 'Last set done', quickAction(date, exId));
}
// After you type into a set: the rest notification (and its Log button) show the new numbers.
export function refreshNext(date) {
  if (!lastRest || lastRest.date !== date || !Timer.state().running) return;
  const next = nextSet(date, lastRest.exId);
  Timer.relabel(next ? `Next: ${setBrief(next)}` : 'Last set done', quickAction(date, lastRest.exId));
}
// Log a set as planned (the notification button). Same as tapping its check: fills, re-aims back-offs,
// starts the rest, re-labels the notifications.
export async function quickLog(id) {
  const s = S.get('sets', id);
  if (!s || C.isDone(s)) return;
  const e = ex(s.exerciseId);
  const v = planned(s, e);
  if (!v) return;
  const saved = { ...s, kg: v.kg, reps: v.reps, done: true, skipped: undefined, at: Date.now() };
  await S.put('sets', saved);
  await fillEmpty(saved);
  await P.refreshRelative(saved);
  await ensureStarted(s.date);
  labelRest(s.date, s.exerciseId);
  const grp = P.supersetOf(s.date, s.exerciseId);
  if (saved.kind !== 'warm' && S.settings.autoTimer && (!grp || grp[grp.length - 1] === s.exerciseId)) Timer.start(restFor(e, saved));
  render();
  await checkWorkoutDone(s.date);
}
// Warm-ups: your template for 1–4 sets (Settings → Warm-ups), built from the heaviest working target.
// The program's warm-up count picks the template; with no count (or 0), you choose.
export function programWarmupCount(list) {
  const tagged = list.find((s) => s.prog && s.item);
  const p = tagged && S.get('programs', tagged.prog);
  const item = p && P.findItem(p, tagged.item);
  if (!item) return null;
  const it = P.itemAt(item, tagged.wk);
  const r = it.warmupRange || (it.warmupSets ? [it.warmupSets] : []);
  if (!r.length) return null;
  const n = S.settings.warmupRange === 'low' ? Math.min(...r) : Math.max(...r);
  return { n, label: r.length > 1 ? `${Math.min(...r)}–${Math.max(...r)}` : String(r[0]) };
}
A.waddwarm = async (d, el, forceAsk) => {
  const e = ex(d.id);
  const list = setsOn(ui.date, d.id);
  const wkKg = P.warmBase(list);
  if (!(wkKg > 0)) return toast('Enter a working weight first, then add warm-ups.');
  const bar = P.warmFloor(e);
  const step = e.increment > 0 ? e.increment : C.defaultStepKg(unit());
  const pc = programWarmupCount(list);
  let n = pc && pc.n > 0 && !forceAsk ? pc.n : 0;
  if (!n) {
    const k = await actionSheet(`Warm-ups to ${W(wkKg)} ${unit()}`, [1, 2, 3, 4].map((c) => ({
      k: String(c), icon: pc && pc.n === c ? 'check' : null,
      label: `${c} set${c === 1 ? '' : 's'}: ${C.warmupFromTemplate(wkKg, P.warmupTemplate(c), bar, step).map((w) => `${W(w.kg)}×${w.reps}`).join(', ')}`,
    })).concat([{ k: 'settings', label: 'Edit warm-up templates', icon: 'edit' }]));
    if (k === 'settings') return push({ type: 'settings', focus: 'warmups' });
    n = Number(k) || 0;
    if (!n) return;
  }
  const ramp = C.warmupFromTemplate(wkKg, P.warmupTemplate(n), bar, step);
  await S.delMany('sets', list.filter((s) => s.kind === 'warm' && !C.isDone(s)).map((s) => s.id));
  const t0 = Math.min(...list.map((s) => s.t || Date.now())) - ramp.length - 1;
  const tagged = list.find((s) => s.prog && s.item);
  const tag = tagged ? { prog: tagged.prog, run: tagged.run, wk: tagged.wk, dy: tagged.dy, item: tagged.item } : {};
  await S.putMany('sets', ramp.map((w, i) => ({ id: S.uid() + 'w' + i, date: ui.date, exerciseId: d.id, kg: w.kg, reps: w.reps, tkg: w.kg, treps: w.reps, dist: 0, secs: 0, note: '', t: t0 + i, done: false, kind: 'warm', ...tag })));
  render();
};
A.waddset = async (d) => {
  const list = setsOn(ui.date, d.id);
  const last = [...list].reverse().find((s) => s.kind !== 'warm') || list[list.length - 1];
  const base = { id: S.uid(), date: ui.date, exerciseId: d.id, kg: last?.kg || 0, reps: last?.reps || 0, dist: last?.dist || 0, secs: last?.secs || 0, note: '', t: (last?.t || Date.now()) + 1, done: false };
  if (last?.prog) Object.assign(base, { prog: last.prog, run: last.run, wk: last.wk, dy: last.dy, item: last.item, block: last.block, extra: true, tkg: last.tkg, treps: last.treps });
  await S.put('sets', base);
  render();
};
A.wcollapse = (d) => { ui.collapsed ||= {}; const k = ui.date + d.id; ui.collapsed[k] = !(ui.collapsed[k] ?? !!d.f); anchorEx(d.id, ui.collapsed[k] ? 'bottom' : 'top'); render(); };
// Complete all: log every remaining set of an exercise as planned, in order (so back-offs follow the top
// set). When they're all done the button undoes them instead.
A.wall = async (d) => {
  const e = ex(d.id);
  const list = () => setsOn(ui.date).filter((s) => s.exerciseId === d.id).sort(C.setOrder);
  const open = list().filter((s) => !C.isDone(s) && !s.skipped);
  if (!open.length) {
    const done = list().filter(C.isDone);
    if (!done.length || !(await confirmBox(`Undo all ${done.length} logged set${done.length === 1 ? '' : 's'} of ${esc(e?.name || 'this exercise')}?`, 'Undo all'))) return;
    await S.putMany('sets', done.map((s) => ({ ...s, done: false })));
    ui.collapsed && delete ui.collapsed[ui.date + d.id];
    anchorEx(d.id, 'top');
    return render();
  }
  let n = 0, missing = 0;
  const t0 = Date.now();
  for (const o of open) {
    const s = S.get('sets', o.id); // re-read: logging the top set can re-aim the back-offs
    if (!s || C.isDone(s)) continue;
    const kg = s.kg > 0 ? s.kg : s.tkg > 0 ? s.tkg : 0;
    const reps = s.reps > 0 ? s.reps : s.treps > 0 ? s.treps : 0;
    const needW = e?.type === 'weight_reps', needR = needW || e?.type === 'reps';
    if ((needR && !(reps > 0)) || (needW && !(kg > 0))) { missing++; continue; }
    const saved = { ...s, kg, reps, done: true, skipped: undefined, at: t0 + n * 1000 };
    await S.put('sets', saved);
    await fillEmpty(saved);
    await P.refreshRelative(saved);
    n++;
  }
  if (n) await ensureStarted(ui.date);
  tap();
  toast(missing ? `Logged ${n}; ${missing} set${missing === 1 ? ' needs' : 's need'} a weight or reps first` : `Logged ${n} set${n === 1 ? '' : 's'}`);
  if (S.settings.wview === 'focus') (ui.focus ||= {}).advance = true;
  anchorEx(d.id);
  render();
  await checkWorkoutDone(ui.date);
};
A.exinfo = (d) => push({ type: 'exercise', exId: d.id, date: ui.date, tab: 'form' });
A.wswap = (d) => push({ type: 'picker', purpose: 'swap', swapFor: d.id, date: ui.date });
A.wsetmenu = async (d) => {
  const s = S.get('sets', d.id);
  const e = ex(s.exerciseId);
  const mode = S.settings.effort === 'off' ? 'rpe' : S.settings.effort;
  const choices = mode === 'rir' ? C.RIR_CHOICES.map((r) => [10 - r, r >= 5 ? '5+' : String(r)]) : C.RPE_CHOICES.map((r) => [r, String(r)]);
  const effortRow = (e.type === 'weight_reps' || e.type === 'reps') ? { html: `<div class="asrow col"><span>${mode === 'rir' ? 'Reps in reserve' : 'RPE'}</span><div class="effort">${choices.map(([v, l]) => `<button class="${s.rpe === v ? 'on' : ''}" data-k="rpe:${v}">${l}</button>`).join('')}</div></div>` } : null;
  const items = [
    { k: 'kind:', label: 'Working set', icon: s.kind ? null : 'check' },
    { k: 'kind:warm', label: 'Warm-up set', icon: s.kind === 'warm' ? 'check' : null },
    { k: 'kind:drop', label: 'Drop set', icon: s.kind === 'drop' ? 'check' : null },
    effortRow,
    ...(e.type === 'weight_reps' ? [{ k: 'plates', label: `Plates for ${W(s.kg || s.tkg || 0)} ${unit()}`, icon: 'plates' }] : []),
    { k: 'note', label: s.note ? `Note: ${s.note}` : 'Add a note to this set', icon: 'note' },
    ...(s.prog && !C.isDone(s) ? [{ k: s.skipped ? 'unskip' : 'skip', label: s.skipped ? 'Un-skip' : "Skip this set (won't count as a miss)", icon: 'x' }] : []),
    { k: 'delete', label: 'Delete set', icon: 'trash', danger: true },
  ].filter(Boolean);
  const k = await actionSheet(`Set ${s.kind === 'warm' ? '(warm-up)' : ''}`, items);
  if (!k) return;
  const cur = S.get('sets', d.id);
  if (k.startsWith('kind:')) await S.put('sets', { ...cur, kind: k.slice(5) || undefined });
  else if (k.startsWith('rpe:')) { const v = Number(k.slice(4)); await S.put('sets', { ...cur, rpe: cur.rpe === v ? 0 : v }); }
  else if (k === 'note') { const t = await promptBox('Note for this set', cur.note || ''); if (t !== null) await S.put('sets', { ...cur, note: t.trim() }); }
  else if (k === 'plates') return openPlates(cur.exerciseId, cur.kg || cur.tkg, cur.id);
  else if (k === 'skip') await S.put('sets', { ...cur, skipped: true });
  else if (k === 'unskip') { const { skipped, ...rest } = cur; void skipped; await S.put('sets', rest); }
  else if (k === 'delete') await S.del('sets', d.id);
  render();
};
A.wmenu = async (d) => {
  const e = ex(d.id);
  const list = setsOn(ui.date, d.id);
  const tagged = list.find((s) => s.prog && s.item);
  const p = tagged && S.get('programs', tagged.prog);
  const item = p && P.itemAt(P.findItem(p, tagged.item) || {}, tagged.wk);
  const rest = restFor(e, tagged);
  const step = tagged && item?.id ? P.stepKg(P.findItem(p, tagged.item)) : e.increment > 0 ? e.increment : C.defaultStepKg(unit());
  const order = dayOrder(ui.date, dayGroups(ui.date));
  const i = order.indexOf(d.id);
  const k = await actionSheet(e.name, [
    { k: 'warm', label: 'Warm-up sets… (choose how many)', icon: 'plus' },
    { k: 'note', label: S.get('notes', `${ui.date}|${d.id}`) ? 'Edit today’s note' : 'Add a note for today', icon: 'note' },
    ...(e.type === 'weight_reps' ? [{ k: 'plates', label: 'Plate calculator', icon: 'plates' }] : []),
    { k: 'rest', label: 'Rest timer', value: C.fmtDuration(rest) + (tagged && item?.rest ? ' (program)' : e.rest ? '' : ' (default)'), icon: 'timer' },
    { k: 'step', label: 'Weight step', value: `${W(step)} ${unit()}`, icon: 'up' },
    { k: 'setup', label: 'Machine settings', value: e.setup || 'seat, pins, handles…', icon: 'edit' },
    ...(tagged ? [{ k: 'adjust', label: 'Adjust plan (today or from now on)', icon: 'edit' }] : []),
    { k: 'ss', label: P.supersetOf(ui.date, d.id) ? 'Change superset' : 'Superset with…', icon: 'swap' },
    ...(order.length > 1 ? [{ k: 'reorder', label: 'Reorder exercises', value: 'and link supersets', icon: 'updown' }] : []),
    ...(list.some((x) => x.prog && !C.isDone(x) && !x.skipped) ? [{ k: 'skipex', label: list.some(C.isDone) ? 'Skip the sets left' : 'Skip this exercise today', value: list.some(C.isDone) ? '' : 'make it up next workout', icon: 'x' }] : []),
    ...(list.some((x) => x.skipped && !C.isDone(x)) && !list.some((x) => !C.isDone(x) && !x.skipped) ? [{ k: 'unskipex', label: 'Un-skip this exercise', icon: 'undo' }] : []),
    { k: 'info', label: 'How to, history and graphs', icon: 'info' },
    { k: 'remove', label: 'Remove from this workout', icon: 'trash', danger: true },
  ]);
  if (!k) return;
  if (k === 'plates') { const work = list.filter((x) => x.kind !== 'warm'); return openPlates(d.id, Math.max(0, ...work.map((x) => x.kg || x.tkg || 0))); }
  if (k === 'warm') await A.waddwarm({ id: d.id }, null, true);
  if (k === 'note') A.wexnote({ id: d.id });
  if (k === 'rest') {
    const v = await promptBox(`Rest for ${e.name} (seconds or m:ss)${tagged && item?.rest ? ' — sets the exercise default; the program’s rest still applies in this program' : ''}`, C.fmtDuration(rest));
    if (v !== null && C.parseDuration(v) > 0) { await S.put('exercises', { ...e, rest: C.parseDuration(v) }); toast('Rest saved for this exercise'); }
  }
  if (k === 'setup') return A.wsetup({ id: d.id });
  if (k === 'step') {
    const v = await promptBox(`Weight step for ${e.name} (${uOf(e)})`, We(step, e), 'text');
    if (v !== null && parseFloat(v) > 0) {
      const kg = C.fromUnit(parseFloat(v), uOf(e));
      if (tagged && item?.id) { const pp = structuredClone(p); P.findItem(pp, tagged.item).inc = kg; await S.put('programs', pp); }
      else await S.put('exercises', { ...e, increment: kg });
      toast('Saved');
    }
  }
  if (k === 'adjust') { ui.stack.push({ type: 'exercise', exId: d.id, date: ui.date, hidden: true }); A.adjust(); ui.stack.splice(ui.stack.length - 2, 1); renderLayer(); }
  if (k === 'ss') push({ type: 'picker', purpose: 'superset', ssFor: d.id, date: ui.date });
  if (k === 'reorder') return A.wreorder();
  if (k === 'info') A.exinfo({ id: d.id });
  if (k === 'skipex') return A.wskipex({ id: d.id });
  if (k === 'unskipex') return A.wunskipex({ id: d.id });
  if (k === 'remove') {
    if (list.some(C.isDone) && !(await confirmBox(`Remove ${esc(e.name)} and its logged sets from this workout?`, 'Remove', true))) return;
    await S.delMany('sets', list.map((s) => s.id));
  }
  render();
};
// Skip a whole program exercise today: it's offered at your next workout (first or last) so its progression goes on.
A.wskipex = async (d) => {
  const r = await P.skipExercise(ui.date, d.id);
  if (!r) return;
  if (ui.focus?.unit === d.id) ui.focus.sel = null;
  await checkWorkoutDone(ui.date);
  refreshNext(ui.date);
  render();
  toast(r === 'carry' ? `${ex(d.id)?.name || 'Exercise'} skipped · your next workout offers to fit it in` : 'Sets skipped');
};
A.wunskipex = async (d) => { await P.unskipExercise(ui.date, d.id); refreshNext(ui.date); render(); };
// From the "Skipped last time" card: bring it into this workout, first or last, or let it go.
A.carryin = async (d) => {
  const n = await P.bringBack(d.from, d.id, ui.date, d.w);
  if (!n) return;
  if (S.settings.wview === 'focus' && d.w === 'start') ui.focus = {};
  refreshNext(ui.date);
  render();
  toast(`${ex(d.id)?.name || 'Exercise'} added ${d.w === 'start' ? 'first' : 'last'}`);
};
A.carrydrop = async (d) => { await P.dropCarry(d.from, d.id); render(); toast('Left as skipped'); };
A.wexnote = async (d) => {
  const id = `${ui.date}|${d.id}`;
  const t = await promptBox(`Note for ${esc(ex(d.id)?.name)} today`, S.get('notes', id)?.text || '');
  if (t === null) return;
  if (t.trim()) await S.put('notes', { id, text: t.trim() }); else if (S.get('notes', id)) await S.del('notes', id);
  render();
};
A.wtimer = async () => {
  const st = Timer.state();
  const k = await actionSheet('Rest timer', [
    ...(st.running ? [{ k: 'stop', label: 'Stop the timer', icon: 'x' }] : []),
    ...[60, 90, 120, 180, 240].map((v) => ({ k: 'start:' + v, label: `Start ${C.fmtDuration(v)}`, icon: 'timer' })),
    { k: 'auto', label: S.settings.autoTimer ? 'Auto-start after each set: on' : 'Auto-start after each set: off', icon: 'check' },
  ]);
  if (!k) return;
  if (k === 'stop') Timer.stop();
  if (k.startsWith('start:')) Timer.start(Number(k.slice(6)));
  if (k === 'auto') await S.saveSettings({ autoTimer: !S.settings.autoTimer });
};
// The workout's Muscles button: this week's sets per muscle against your ranges, today's share marked.
A.wmuscles = () => push({ type: 'weekly', date: ui.date });
A.wdaymenu = async () => {
  const groups = dayGroups(ui.date);
  const k = await actionSheet('Workout', [
    { k: 'add', label: 'Add exercise', icon: 'plus' },
    ...(groups.size > 1 ? [{ k: 'reorder', label: 'Reorder exercises', value: 'and link supersets', icon: 'updown' }] : []),
    { k: 'note', label: S.get('notes', ui.date) ? 'Edit workout note' : 'Add a workout note', icon: 'note' },
    { k: 'fb', label: (S.get('notes', 'fb|' + ui.date) ? 'Edit' : 'Give') + ' workout feedback', icon: 'muscle' },
    { k: 'report', label: 'Weekly report', icon: 'prog' },
    { k: 'time', label: 'Workout time, pause, date', icon: 'timer' },
    { k: 'copy', label: 'Copy this workout to another day', icon: 'copy' },
    { k: 'move', label: 'Move this workout to another day', icon: 'cal' },
    { k: 'copyfrom', label: 'Copy a previous workout here', icon: 'copy' },
    { k: 'progtag', label: setsOn(ui.date).some((s) => s.prog) ? 'Change program day' : 'Tag as a program day', icon: 'programs' },
    { k: 'progday', label: 'Add a program day', icon: 'programs' },
    ...(!setsOn(ui.date).some(C.isDone) ? [{ k: 'rest', label: 'Make this a rest day', icon: 'moon' }] : []),
    { k: 'discard', label: groups.size ? 'Clear unlogged sets' : 'Nothing to clear', icon: 'trash', danger: true },
    { k: 'clearday', label: 'Clear this whole day', icon: 'trash', danger: true },
  ]);
  if (k === 'time') return A.wtime();
  if (k === 'rest') return A.restday({ on: '1' });
  if (k === 'progday') return A.progday();
  if (k === 'reorder') return A.wreorder();
  if (k === 'clearday') return clearDay(ui.date);
  if (k === 'copy' || k === 'move') return A.copyout({ m: k });
  if (k === 'copyfrom') return A.copyfrom();
  if (k === 'progtag') return A.progtag();
  if (k === 'add') A.add();
  if (k === 'note') A.note();
  if (k === 'report') push({ type: 'report' });
  if (k === 'fb') push({ type: 'fbsurvey', date: ui.date });
  if (k === 'discard') {
    const open = setsOn(ui.date).filter((s) => !C.isDone(s));
    if (open.length && (await confirmBox(`Remove ${open.length} unlogged set${open.length === 1 ? '' : 's'}?`, 'Remove', true))) { await S.delMany('sets', open.map((s) => s.id)); render(); }
  }
};

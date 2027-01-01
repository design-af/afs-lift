// AFS Lift UI: log. Split from main.js; see src/main.js for boot.
import * as S from '../store.js';
import * as P from '../programs.js';
import * as C from '../calc.js';
import * as F from '../feedback.js';
import { quickAction } from './actions-workout.js';
import * as X from '../exlib.js';
import { gvFigure } from './gv-ui.js';
import { bodyFigure } from './body.js';
import { MUSCLE, MUSCLES, musclesOf } from '../muscles.js';
import { hoursLeft, markSore, recoveryData, soreTag } from './sore.js';
import { workoutRec, elapsedMs, isRunning } from './sheets-workout.js';
import { clockOf, ticks } from '../clock.js';
import { usualTime } from '../usual.js';
import * as T from '../programTag.js';
import { keepAwake, liveWorkout, liveWorkoutAgain, liveWorkoutClear } from '../native.js';
import { A, top, ui } from './state.js';
import { W, We, uOf, blockOf, cat, dUnit, dateLabel, esc, ex, icon, prsFor, render, renderLayer, setsFor, setsOn, shortDate, today, unit, isBwPlus, modal } from './core.js';
import { itemTargetLine } from './sheets-program.js';
import { calDayCard } from './views.js';
import { PLATE_KINDS, loPlates, loadingFor, addsOf, onList, onStack, STACK_KINDS, plateLoads, rackList, rackOf, stackMul, unitOf } from '../loading.js';
import { dropLine } from './anomalies.js';
import { programWarmupCount, refreshNext, setBrief } from './actions-workout.js';

// ---------------------------------------------------------------- Log / workout
// A day with sets is a workout: one section per exercise with a set table you log into directly.
// The day's exercise order: planned order (by set time), with any you reordered put where you moved them.
// An exercise the saved order doesn't know (swapped or merged in, added later) keeps its own place instead
// of dropping to the end.
export function dayOrder(date, groups) {
  const ord = S.get('notes', 'ord|' + date)?.order || [];
  const minT = (id) => Math.min(...groups.get(id).map((s) => s.t || 0));
  const base = [...groups.keys()].sort((a, b) => minT(a) - minT(b));
  if (!ord.length) return base;
  const known = base.filter((id) => ord.includes(id)).sort((a, b) => ord.indexOf(a) - ord.indexOf(b));
  let k = 0;
  return base.map((id) => (ord.includes(id) ? known[k++] : id));
}
export function dayGroups(date) {
  const groups = new Map();
  for (const s of setsOn(date)) {
    if (!groups.has(s.exerciseId)) groups.set(s.exerciseId, []);
    groups.get(s.exerciseId).push(s);
  }
  return groups;
}

// What each set is compared against: same slot + block + position last time (programs), else the exercise's last session.
export const lastFreeDay = (exId, date) => P.lastFreeDay(exId, date);
export function previousFor(list, e, date) {
  const tagged = list.find((s) => s.prog && s.item);
  let prev = [];
  let bySlot = false;
  if (tagged) {
    const ls = P.lastSlotSession(tagged.prog, tagged.item, date);
    if (ls) { prev = ls.sets.filter((x) => !C.isImported(x)); bySlot = prev.length > 0; }
  }
  // Only sets logged in AFS Lift: imported history can't tell warm-ups from working sets.
  if (!prev.length) {
    let d = null;
    if (!tagged) { d = lastFreeDay(e.id, date); if (d && setsOn(d, e.id).every((x) => C.isImported(x))) d = null; }
    if (!d) for (const s of setsFor(e.id)) if (s.date < date && C.isDone(s) && !C.isImported(s) && (!d || s.date > d)) d = s.date;
    if (d) prev = setsOn(d, e.id).filter((x) => C.isDone(x) && !C.isImported(x));
  }
  const key = (s) => `${s.kind === 'warm' ? 'w' : 'k'}|${s.block || s.item || ''}`;
  const buckets = new Map();
  for (const s of prev.filter((x) => !x.extra && x.kind !== 'warm')) {
    const k = bySlot ? key(s) : 'k|';
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(s);
  }
  const seen = new Map();
  return (s) => {
    if (s.kind === 'warm') return null; // warm-ups never show a previous set
    const k = bySlot ? key(s) : 'k|';
    const i = seen.get(k) || 0;
    seen.set(k, i + 1);
    return (buckets.get(k) || [])[i] || null;
  };
}

export const short = (s, e) => {
  if (!s) return '';
  const W = (kg) => We(kg, e);
  if (e?.type === 'distance_time' || e?.type === 'time') return [s.dist > 0 ? `${C.num(C.fromMetres(s.dist, dUnit()), 2)}${dUnit()}` : '', s.secs > 0 ? C.fmtDuration(s.secs) : ''].filter(Boolean).join(' ');
  if (e?.type === 'reps') return s.kg > 0 ? `+${W(s.kg)}×${s.reps}` : `BW×${s.reps}`;
  if (isBwPlus(e)) return `${bwS(s.kg, W)}×${s.reps}`;
  return `${W(s.kg)}×${s.reps}`;
};
// bodyweight + weight, short: +25 added, −20 assisted, BW for just you
const bwS = (kg, W) => (kg > 0 ? '+' + W(kg) : kg < 0 ? '−' + W(-kg) : 'BW');

export function viewLog() {
  const groups = dayGroups(ui.date);
  const note = S.get('notes', ui.date);
  if (!groups.size) return newDayView();
  const order = dayOrder(ui.date, groups);
  const all = setsOn(ui.date);
  retargetEmpty(all);
  const tagged = P.dayTag(all);
  const prog = tagged && S.get('programs', tagged.prog);
  const fin = clockOf(ui.date);
  const title = prog ? esc(prog.name) : 'Workout';
  const ss = P.supersets(ui.date);
  const seen = new Set();
  const blocks = [];
  const units = [];
  let n = 0;
  for (const id of order) {
    if (seen.has(id)) continue;
    const g = ss.find((x) => x.includes(id));
    const members = g ? order.filter((x) => g.includes(x)) : [id];
    members.forEach((x) => seen.add(x));
    units.push({ members, n0: n + 1 });
    const html = members.map((x) => exerciseSection(x, groups.get(x), ++n)).join('');
    blocks.push(members.length > 1 ? `<div class="wss"><div class="wsslabel">Superset · alternate sets</div>${html}</div>` : html);
  }
  const focusView = S.settings.wview === 'focus' && units.length;
  const carry = leftCard() + carryCard();
  const moved = P.movedOut(ui.date);
  const movedLine = moved.length ? `<p class="movedout muted small">${moved.map((m) => `${esc(ex(m.exId)?.name || 'Exercise')} → ${m.done ? 'done' : 'moved to'} ${m.to === ui.date ? 'here' : `<button class="linkbtn" data-act="gotodate" data-date="${m.to}">${esc(shortDate(m.to))}</button>`}`).join(' · ')}</p>` : '';
  const elapsed = workoutElapsed(ui.date);
  syncLiveWorkout(ui.date, fin);
  const what = prog ? `${title} · Wk ${tagged.wk} · ${esc(prog.days[tagged.dy]?.name || `Day ${tagged.dy + 1}`)}` : 'Workout';
  return `<header class="top daybar wbar">
      <button class="icon wday" data-act="day" data-d="-1" aria-label="Previous day">${icon('back')}</button>
      <button class="wtitle" data-act="pickdate" aria-label="Pick a date"><b>${dateLabel(ui.date)}</b><span>${what}</span></button>
      <button class="icon wday flip" data-act="day" data-d="1" aria-label="Next day">${icon('back')}</button>
      ${fin?.end ? `<button class="wdone" data-act="wtime">Done · ${Math.max(1, Math.round(elapsedMs(workoutRec(ui.date)) / 60000))} min</button>` : `<button class="welapsed" id="welapsed" data-act="wtime" aria-label="Workout time">${elapsed}</button><button class="wfinish" data-act="finish">Finish</button>`}
    </header>
    <div class="wtools compact">
      <button class="wviewbtn" data-act="wview" aria-label="${focusView ? 'Show all exercises' : 'Focus on one set'}" title="${focusView ? 'List view' : 'Focus view'}">${icon(focusView ? 'list' : 'focus')}</button>
      <button data-act="wtimer" aria-label="Rest timer">${icon('timer')}<span>Rest</span></button>
      <button data-act="wplates" aria-label="Plates">${icon('plates')}<span>Plates</span></button>
      <button data-act="wmuscles" aria-label="Muscles">${icon('muscle')}<span>Muscles</span></button>
      <button data-act="note" class="${note?.text ? 'hasdot' : ''}" aria-label="${note?.text ? 'Day note (has a note)' : 'Day note'}">${icon('note')}<span>Note</span></button>
      <button data-act="wdaymenu" aria-label="Workout options">${icon('more')}</button>
    </div>
    ${focusView ? carry + focusBody(units, groups) : `<div class="scroll wscroll">
      ${carry}
      ${note?.text ? `<div class="wnote ${ui.wnoteOpen ? 'open' : ''}"><button class="wnotehead" data-act="wnotetoggle" aria-expanded="${ui.wnoteOpen ? 'true' : 'false'}"><em>Note</em><span>${esc(note.text.split('\n')[0])}</span>${icon('down')}</button>${ui.wnoteOpen ? `<p data-act="note">${esc(note.text)}</p>` : ''}</div>` : ''}
      ${blocks.join('')}
      <button class="waddex" data-act="add">+ Add exercise</button>
      ${movedLine}
    </div>`}`;
}

// ---------- focus view: one exercise (or superset) and one set at a time ----------
let libAsked = false;
// Sets of a unit in the order you do them: a superset alternates A1, B1, A2, B2…
function unitOrder(unit, groups) {
  const lists = unit.members.map((id) => groups.get(id) || []);
  const out = [];
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) if (l[i]) out.push(l[i]);
  return out;
}
const pendingIn = (unit, groups) => unitOrder(unit, groups).find((s) => !C.isDone(s) && !s.skipped);
function focusBody(units, groups) {
  const f = (ui.focus ||= {});
  const keyOf = (u) => u.members[0];
  let ui0 = units.findIndex((u) => keyOf(u) === f.unit);
  const firstPending = () => { const i = units.findIndex((u) => pendingIn(u, groups)); return i >= 0 ? i : units.length - 1; };
  if (ui0 < 0) ui0 = firstPending();
  if (f.move) { ui0 = Math.max(0, Math.min(units.length - 1, ui0 + f.move)); f.move = 0; f.sel = null; }
  let unit = units[ui0];
  let sel = f.sel && unitOrder(unit, groups).find((s) => s.id === f.sel);
  // just logged: move to the next set, or the next exercise once this one is done
  if (f.advance) {
    f.advance = false;
    const nx = pendingIn(unit, groups);
    if (nx) sel = nx;
    else {
      const j = units.findIndex((u, k) => k > ui0 && pendingIn(u, groups));
      if (j >= 0) { ui0 = j; unit = units[j]; }
      sel = pendingIn(unit, groups) || null;
    }
  }
  if (!sel) sel = pendingIn(unit, groups) || unitOrder(unit, groups).slice(-1)[0];
  f.unit = keyOf(unit); f.sel = sel?.id;
  const nextU = units[ui0 + 1];
  const nextName = nextU ? nextU.members.map((id) => esc(ex(id)?.name || '')).join(' + ') : '';
  const allDone = units.every((u) => !pendingIn(u, groups));
  return `<div class="wfocus">
      <div class="fbody ${unit.members.length > 1 ? 'ss' : ''}">${unit.members.map((id, i) => exerciseSection(id, groups.get(id), unit.n0 + i, { sel: sel?.exerciseId === id ? sel.id : null, active: sel?.exerciseId === id, nav: i === 0 ? { i: ui0, n: units.length, ss: unit.members.length > 1 } : null })).join('')}</div>
      <p class="fup">${allDone ? 'Every set is logged. Tap Finish when you\'re done.' : nextName ? `Up next: <b>${nextName}</b>` : '<button class="linkbtn" data-act="add">+ Add exercise</button>'}</p>
    </div>`;
}
A.wnotetoggle = () => { ui.wnoteOpen = !ui.wnoteOpen; render(); };
A.wview = async () => { const toFocus = S.settings.wview !== 'focus'; if (toFocus) ui.focus = {}; await S.saveSettings({ wview: toFocus ? 'focus' : 'list' }); render(); };
A.funit = (d) => { (ui.focus ||= {}).move = Number(d.d); render(); };
A.fpick = (d) => { const s = S.get('sets', d.id); const f = (ui.focus ||= {}); f.sel = d.id; if (s) f.unitOf = s.exerciseId; render(); };
A.flog = async (d) => { const s = S.get('sets', d.id); if (s && !C.isDone(s)) (ui.focus ||= {}).advance = true; await A.wcheck(d); };
A.fcue = () => { document.querySelector('.fcue')?.classList.toggle('open'); };
A.fstep = (d) => {
  const inp = document.querySelector(`.fcard [data-wf="${d.f}"][data-id="${d.id}"]`);
  if (!inp) return;
  const s = S.get('sets', d.id);
  const e = s && ex(s.exerciseId);
  const cur = parseFloat(inp.value || inp.placeholder) || 0;
  const stepKg = e?.increment > 0 ? e.increment : C.defaultStepKg(uOf(e));
  const st = d.f === 'kg' ? C.toUnit(stepKg, uOf(e)) : 1;
  const v = Math.max(0, Math.round((cur + Number(d.d) * st) * 100) / 100);
  inp.value = d.f === 'kg' ? C.num(v, v % 1 ? 2 : 0) : String(Math.round(v));
  inp.dispatchEvent(new Event('change', { bubbles: true }));
};

// Planned program sets still without a load (made before history existed): aim them now.
export const retargeted = new Set();
export function retargetEmpty(all) {
  const t = all.find((s) => s.prog && s.run && s.kind !== 'warm' && !C.isDone(s) && !s.edited && !(s.tkg > 0) && !(s.kg > 0));
  if (!t) return;
  const key = t.date + t.run + t.wk + t.dy;
  if (retargeted.has(key)) return;
  retargeted.add(key);
  const p = S.get('programs', t.prog);
  if (p?.run?.id === t.run) P.refreshSession(p, t.wk, t.dy, t.date).then((n) => { if (n) render(); });
}

// Workout time in the notification bar: shown once today's first set is logged, gone when you tap Finish.
// the workout notification again with fresh numbers (after you type into a set)
export function resyncLive(date) { if (setsOn(date).length) syncLiveWorkout(date, clockOf(date)); }
// On opening the app mid-workout: the notification is back if you swiped it away (Android doesn't say so).
export function restoreLive() {
  if (![today(), C.addDays(today(), -1)].some((d) => isRunning(workoutRec(d)))) return;
  resyncLive(today());
  liveWorkoutAgain(); // also a workout still going from before midnight
}
export function syncLiveWorkout(date, fin) {
  if (date !== today()) return;
  refreshNext(date); // the rest notification follows any change to the day (a warm-up added, a set moved)
  const all = setsOn(date);
  const tag = P.dayTag(all);
  const title = (tag && S.get('programs', tag.prog)?.name) || 'Workout';
  const ats = ticks(date, all);
  const r = workoutRec(date);
  keepAwake(S.settings.keepAwake !== false && !fin?.end && !r.pausedAt && (isRunning(r) || ats.length > 0));
  if (fin?.end || S.settings.liveTimers === false) return liveWorkoutClear();
  // shown once the clock is running (from the start of the day), or once a set is logged
  if (r.pausedAt || !(isRunning(r) || ats.length)) return liveWorkoutClear();
  const start = (r.start || Math.min(...ats) - 120000) + (r.pausedMs || 0);
  const work = all.filter((s) => s.kind !== 'warm');
  const qa = quickAction(date);
  const nx = qa && S.get('sets', qa.id);
  liveWorkout(start, title, `${work.filter(C.isDone).length} of ${work.length} sets${nx ? ` · Next: ${setBrief(nx)}` : ''}`, qa);
}
export function workoutElapsed(date) {
  const r = workoutRec(date);
  // counts for today's workout, or one still running from another date (carried-over day, past midnight)
  if (!r.start || (date !== today() && !isRunning(r))) return '—';
  return `${r.pausedAt ? '⏸ ' : ''}${C.fmtDuration(Math.round(elapsedMs(r) / 1000))}`;
}
setInterval(() => {
  const el = document.getElementById('welapsed');
  if (el && ui.tab === 'log') el.textContent = workoutElapsed(ui.date);
}, 1000);

// focus: { sel: set id, active: bool } draws the focused-set card instead of the full table.
// The rolled-up line: what you did (heaviest first, repeats grouped), or how far along you are.
function rollup(list, e, finished, prs, allBtn = '') {
  const done = list.filter((s) => C.isDone(s) && s.kind !== 'warm');
  if (!finished) return `<p class="wsum">${list.filter(C.isDone).length}/${list.length} sets done</p>`;
  const parts = [];
  for (const s of done) {
    const t = short(s, e);
    const last = parts[parts.length - 1];
    if (last && last.t === t) last.n++; else parts.push({ t, n: 1, pr: prs.has(s.id) });
  }
  const skipped = list.filter((s) => s.skipped && !C.isDone(s)).length;
  // the summary, with the filled double check at the end of the line, under the chevron
  return `<div class="wrollrow"><button class="wsum wroll" data-act="wcollapse" data-id="${list[0]?.exerciseId}">${icon('check')}<span>${parts.map((p) => `${esc(p.t)}${p.n > 1 ? ` <small>×${p.n}</small>` : ''}${p.pr ? '<i class="wpr"></i>' : ''}`).join(' · ')}${skipped ? ` <small class="muted">· ${skipped} skipped</small>` : ''}</span></button>${allBtn}</div>`;
}

// Folding in the list view. 'open' and 'left' (sets still to do; 'left' once you've finished the workout),
// 'last' (complete, and nothing has been logged since on another exercise), 'done', 'skip' and 'over' (complete, as is
// the whole workout). The last logged set is by the time it was logged, not by the order on the page.
const complete = (list) => list.every((s) => C.isDone(s) || s.skipped);
export function foldState(date, exId) {
  const all = setsOn(date), list = all.filter((s) => s.exerciseId === exId), end = clockOf(date)?.end;
  // (sets added after you finished are still to do)
  if (!complete(list)) return end && !list.some((s) => !C.isDone(s) && !s.skipped && s.t > end) ? 'left' : 'open';
  if (end || complete(all)) return 'over';
  if (!list.some(C.isDone)) return 'skip';
  const at = (mine) => Math.max(0, ...all.filter((s) => C.isDone(s) && (s.exerciseId === exId) === mine).map((s) => s.at || 0));
  return at(false) > at(true) ? 'done' : 'last';
}
// What you folded or opened yourself holds until the exercise moves on to another state. One opened after the
// workout is over stays open while you change it.
export function isFolded(date, exId) {
  const st = foldState(date, exId), by = ui.collapsed?.[date + exId];
  if (by && (by.st === st || (by.st === 'over' && st === 'left' && !by.v))) return by.v;
  return st !== 'open' && st !== 'last';
}
export const setFold = (date, exId, v) => { (ui.collapsed ||= {})[date + exId] = { st: foldState(date, exId), v }; };

export function exerciseSection(exId, list, n, focus = null) {
  const e = ex(exId);
  const W = (kg) => We(kg, e), unit = () => uOf(e); // this exercise's unit (kettlebells in kg)
  const tagged = list.find((s) => s.prog && s.item);
  const p = tagged && S.get('programs', tagged.prog);
  const item0 = p && P.findItem(p, tagged.item);
  const item = item0 && P.itemAt(item0, tagged.wk);
  const prs = prsFor(exId);
  const prevOf = previousFor(list, e, ui.date);
  const exNote = S.get('notes', `${ui.date}|${exId}`);
  const open = list.filter((s) => !C.isDone(s) && !s.skipped);
  const finished = list.length > 0 && !open.length && list.some(C.isDone);
  const allSkipped = list.length > 0 && !open.length && !list.some(C.isDone);
  const collapsed = isFolded(ui.date, exId);
  const weighted = e?.type === 'weight_reps' || e?.type === 'reps';
  const cardio = e?.type === 'distance_time' || e?.type === 'time';
  // the plan line: what to do, intentionally placed; the how-to cue sits on its own below
  const plan = [];
  if (item?.rest || e?.rest) plan.push(['Rest', C.fmtDuration(item?.rest || e.rest).replace(/^0:/, '') + (item?.rest ? '' : '')]);
  if (item?.warmupSets) { const pc = programWarmupCount(list); plan.push(['Warm-up', `${pc?.label || item.warmupSets} set${item.warmupSets === 1 ? '' : 's'}`]); }
  if (item?.technique && !/^(-|n\/a)$/i.test(item.technique)) plan.push(['Last set', item.technique]);
  const blocks = item0 ? P.blocksOf(item0).filter((b) => P.activeIn(b, tagged.wk)).map((b) => P.blockAt(b, tagged.wk)) : [];
  // the programmed sets: every group with its sets and rep range (e.g. Working 2×4–6 · Back-off 1×20)
  const reps = (b) => (b.amrap ? 'AMRAP' : b.repMax > b.reps ? `${b.reps}–${b.repMax}` : b.reps ? String(b.reps) : '');
  const groupsTxt = blocks.filter((b) => b.kind !== 'warm' && (b.sets || reps(b))).map((b, i) => `${blocks.length > 1 ? `${b.name || (i ? `Group ${i + 1}` : 'Working')} ` : ''}${b.sets || 1}×${reps(b) || '?'}`);
  if (groupsTxt.length) plan.push([blocks.length > 1 ? 'Sets' : 'Working', groupsTxt.join(' · ') + (blocks.length === 1 && blocks[0].rule === 'double' && blocks[0].repMax > blocks[0].reps ? ', then add weight' : '')]);
  // one exercise can fill two program slots; show each slot's note
  // (a slot's cue is about the program's exercise, so one swapped in doesn't show it)
  const cue = [...new Set(list.filter((s) => s.prog && s.item).map((s) => { const it0 = P.findItem(S.get('programs', s.prog) || { days: [] }, s.item), it = it0 && P.itemAt(it0, s.wk); return it && it.exerciseId === exId && !it.cueNot?.includes(exId) ? it.note || '' : ''; }).filter(Boolean))].join('\n');
  const swapSet = list.find((s) => s.swappedFrom && s.swappedFrom !== exId);
  const swapLine = swapSet ? `<p class="wswapped">${icon('swap')}<span>Instead of ${esc(ex(swapSet.swappedFrom)?.name || 'another exercise')}${tagged ? (swapSet.swapOnce ? ' · just today' : ' · changed in the program') : ''}</span></p>` : '';
  const guess = !list.some(C.isDone) && swapSet ? P.guessFor(exId, [swapSet.swappedFrom, item?.exerciseId, ...(item?.mySubs || [])].filter(Boolean)) : null;
  let free = null;
  if (!tagged && e?.type === 'weight_reps') {
    const prevDay = lastFreeDay(e.id, ui.date);
    if (prevDay) free = F.adjustFree(C.suggestFree(setsOn(prevDay, e.id), e.increment > 0 ? e.increment : C.defaultStepKg(unit())), e.id, ui.date);
  }
  if (guess) plan.push(['Weights', `Estimated from your ${ex(guess.from)?.name}`]);
  // what last time's feedback did to today's plan
  const fbv = !finished && (tagged || free) ? F.verdict(exId, F.lastDayOf(exId, ui.date)) : null;
  if (fbv) plan.push(['Feedback', fbv.act === 'hold' ? `Weight held: ${fbv.why}` : `${fbv.why[0].toUpperCase()}${fbv.why.slice(1)}. Room for an extra set or a bigger jump if today feels good`]);
  let wn = 0;
  let lastBlock = null;
  const model = [];
  const bwp = isBwPlus(e);
  const rows = list.map((s) => {
    const bk = blockOf(s);
    const head = bk && bk.id !== lastBlock ? `<div class="wblock">${esc(bk.name)}</div>` : '';
    if (bk) lastBlock = bk.id;
    const done = C.isDone(s);
    const label = s.kind === 'warm' ? 'W' : s.kind === 'drop' ? 'D' : String(++wn);
    const prev = prevOf(s);
    const tk = s.tkg ?? (done ? 0 : s.kg), tr = s.treps ?? (done ? 0 : s.reps);
    // the program's rep range for this set's group (e.g. 4–6), shown in the target
    const rb = s.prog && s.item && s.kind !== 'warm' ? (bk ? P.blockAt(bk, s.wk) : blocks.length === 1 ? blocks[0] : null) : null;
    const range = rb && rb.repMax > rb.reps ? `${rb.reps}–${rb.repMax}` : '';
    let target = '';
    if (s.kind === 'warm' && tk) target = `${W(tk)}×${tr}`;
    else if (s.kind !== 'warm' || tk) {
      if (tagged && (tk || tr) && bwp) target = `${bwS(tk, W)}×${s.amrap ? 'AMRAP' : range || tr || '?'}`;
      else if (tagged && (tk || tr)) target = e?.type === 'reps' ? `${tk > 0 ? '+' + W(tk) : 'BW'}×${s.amrap ? 'AMRAP' : range || tr || '?'}` : `${tk > 0 ? W(tk) : '?'}×${s.amrap ? 'AMRAP' : range || tr || '?'}`;
      else if (!tagged && free && s.kind !== 'warm' && !done) target = `${W(free.kg)}×${free.reps}`;
    }
    const up = prev && tk > (prev.kg || 0) + 1e-6;
    const tgtRpe = s.rpeTarget ? C.effortLabel(s.rpeTarget, S.settings.effort === 'off' ? 'rpe' : S.settings.effort) : '';
    const valKg = bwp ? (s.kg > 0 || s.kg < 0 ? W(s.kg) : tk > 0 || tk < 0 ? W(tk) : '') : s.kg > 0 ? W(s.kg) : tk > 0 ? W(tk) : '';
    const valReps = s.reps > 0 ? s.reps : tr > 0 ? tr : '';
    const fresh = !done && !s.edited;
    const inputs = cardio
      ? `<input class="win" data-wf="dist" data-id="${s.id}" inputmode="decimal" value="${s.dist > 0 ? C.num(C.fromMetres(s.dist, dUnit()), 2) : ''}" placeholder="${dUnit()}">
         <input class="win" data-wf="time" data-id="${s.id}" inputmode="text" value="${s.secs > 0 ? C.fmtDuration(s.secs) : ''}" placeholder="m:ss">`
      : `<input class="win ${fresh && valKg ? 'pre' : ''}" data-wf="kg" data-id="${s.id}" inputmode="decimal" value="${valKg}" placeholder="${bwp ? '±' + unit() : e?.type === 'reps' ? '+' + unit() : unit()}">
         <input class="win ${fresh && valReps ? 'pre' : ''}" data-wf="reps" data-id="${s.id}" inputmode="numeric" value="${valReps}" placeholder="${s.amrap ? 'max' : 'reps'}">`;
    model.push({ s, bk, label, prev: prev ? short(prev, e) : '', target, tgtRpe, up, inputs, done, pr: prs.has(s.id) });
    return `${head}<div class="wrow ${s.kind === 'warm' ? 'warm' : ''} ${done ? 'done' : ''} ${s.skipped && !done ? 'skipped' : ''}">
      <button class="wset ${s.kind || ''}" data-act="wsetmenu" data-id="${s.id}">${label}${prs.has(s.id) ? '<i class="wpr"></i>' : ''}</button>
      <span class="wprev">${prev ? short(prev, e) : '—'}</span>
      <span class="wtgt" ${!done && tagged && !(tk > 0) && e?.type === 'weight_reps' ? `data-act="setmax" data-id="${exId}"` : ''}>${target ? `<b class="${up ? 'up' : ''} ${!(tk > 0) && e?.type === 'weight_reps' ? 'askmax' : ''}">${target}</b>` : '<b class="muted">—</b>'}${tgtRpe ? `<small>${tgtRpe}</small>` : s.rpe && done ? `<small>${C.effortLabel(s.rpe, S.settings.effort)}</small>` : ''}</span>
      ${inputs}
      <button class="wcheck ${done ? 'on' : ''}" data-act="wcheck" data-id="${s.id}" aria-label="${done ? 'Undo set' : 'Log set'}">${icon('check')}</button>
    </div>`;
  }).join('');
  const cols = cardio ? `<span>${dUnit()}</span><span>Time</span>` : `<span>${e?.type === 'reps' ? '+' + unit() : unit()}</span><span>Reps</span>`;
  // machine settings (seat, pins, handles…): tap to change
  const setupLine = e?.setup ? `<button class="wsetup" data-act="wsetup" data-id="${exId}"><em>Setup</em> ${esc(e.setup)}</button>` : '';
  // complete all: log every remaining set as planned (filled when they're all done; tap again to undo)
  // (list view: in the table header above the set checks; focus view: with the tools under the sets)
  const allBtn = list.some((s) => !s.skipped) ? `<button class="wall ${finished ? 'on' : ''}" data-act="wall" data-id="${exId}" aria-label="${finished ? 'Undo all sets' : 'Complete all sets'}" title="${finished ? 'Undo all' : 'Complete all'}">${icon('check2')}</button>` : '';
  const maxTag = e?.type === 'weight_reps' ? (() => { const m = P.maxFor(exId); return `<button class="maxtag ${m ? '' : 'none'}" data-act="${m ? 'maxchart' : 'setmax'}" data-id="${exId}" aria-label="One-rep max">1RM <b>${m ? W(m) : 'set'}</b></button>`; })() : '';
  if (focus) {
    const nav = focus.nav;
    const cur = model.find((m) => m.s.id === focus.sel);
    const what = (m) => (m.bk ? esc(m.bk.name) : m.s.kind === 'warm' ? 'Warm-up' : m.s.kind === 'drop' ? 'Drop set' : 'Working set');
    const step = (f, inner) => (cardio ? inner : `<div class="fstep"><button data-act="fstep" data-id="${cur.s.id}" data-f="${f}" data-d="-1" aria-label="Less">−</button>${inner}<button data-act="fstep" data-id="${cur.s.id}" data-f="${f}" data-d="1" aria-label="More">+</button></div>`);
    const result = (m) => (m.done ? (cardio ? short(m.s, e) : `${isBwPlus(e) ? bwS(m.s.kg, W) : m.s.kg > 0 ? W(m.s.kg) : e?.type === 'reps' ? 'BW' : '—'}×${m.s.reps || 0}`) : m.s.skipped ? 'skipped' : '');
    let lastB = null;
    const rowsF = model.map((m) => {
      const groupHead = m.bk && m.bk.id !== lastB ? `<div class="fgroup">${esc(m.bk.name)}</div>` : '';
      if (m.bk) lastB = m.bk.id;
      const isCur = focus.active && cur && m.s.id === cur.s.id;
      const row = `<button class="frow ${m.done ? 'done' : ''} ${m.s.skipped && !m.done ? 'skip' : ''} ${m.s.kind === 'warm' ? 'warm' : ''} ${isCur ? 'on' : ''}" data-act="fpick" data-id="${m.s.id}">
          <span class="fl">${m.label}${m.pr ? '<i class="wpr"></i>' : ''}</span><span class="ft">${m.target || '—'}${m.tgtRpe ? ` <small>${m.tgtRpe}</small>` : ''}</span><span class="fr">${result(m)}</span><span class="fc">${m.done ? icon('check') : ''}</span></button>`;
      if (!isCur) return groupHead + row;
      const [inKg, inReps] = m.inputs.split(/\n\s*/);
      const pstep = !m.done ? plateSteps(e, list)?.get(m.s.id) : null;
      return `${groupHead}<div class="fcard ${m.done ? 'done' : ''}">
          <div class="ftgt"><span class="fl">${m.label}</span><b class="${m.up ? 'up' : ''}">${m.target || '—'}</b><span class="fsub">${m.tgtRpe ? `${m.tgtRpe} · ` : ''}Last <b>${m.prev || '—'}</b></span><button class="icon fmenu" data-act="wsetmenu" data-id="${m.s.id}" aria-label="Set options">${icon('more')}</button></div>
          <div class="plwrap" data-plset="${m.s.id}">${pstep ? fPlatesHtml(pstep) : ''}</div>
          <div class="fins"><label><small>${cardio ? dUnit() : e?.type === 'reps' ? '+' + unit() : unit()}</small>${step('kg', inKg)}</label><label><small>${cardio ? 'Time' : 'Reps'}</small>${step('reps', inReps || '')}</label><button class="flog ${m.done ? 'on' : 'primary'}" data-act="flog" data-id="${m.s.id}" aria-label="${m.done ? 'Undo set' : 'Log set'}" title="${m.done ? 'Undo set' : 'Log set'}">${icon(m.done ? 'undo' : 'check')}</button></div>
        </div>`;
    }).join('');
    // how it's done: the library's start/end photos alternate as a small animation, beside the cue
    const L = e?.fedb ? X.libEntry(e.fedb) : null;
    if (e?.fedb && !L && !libAsked) { libAsked = true; X.loadLib().then(() => render()); }
    const anim = focus.active ? gvFigure(e, { cls: 'fmedia' }) : '';
    const media = anim || (focus.active && L?.images?.length ? `<button class="fmedia flip" data-act="exinfo" data-id="${exId}" aria-label="How to do it">${L.images.map((im) => `<img src="${X.FEDB_IMG}${esc(im)}" alt="" loading="lazy" onerror="this.parentElement.classList.add('noimg')">`).join('')}<span class="noimgmsg">${icon('link')}</span></button>` : '');
    const planLine = swapLine + (plan.length || maxTag ? `<p class="wplan fplan">${plan.map(([k, v]) => `<span><em>${k}</em> ${esc(v)}</span>`).join('')}${maxTag}</p>` : '') + setupLine + dropLine(exId, ui.date);
    const info = focus.active && (media || cue || planLine || exNote) ? `<div class="finfo ${media ? 'hasmedia' : ''}">${media}<div class="ftext">${planLine}${cue ? `<p class="wcue fcue" data-act="fcue"><span>${esc(cue)}</span><b class="fmore">More</b></p>` : ''}${exNote ? `<p class="wtoday" data-act="wexnote" data-id="${exId}"><em>Today</em> ${esc(exNote.text)}</p>` : ''}</div></div>` : '';
    const tools = focus.active ? `<div class="ftools"><button data-act="waddset" data-id="${exId}">+ Set</button>${e?.type === 'weight_reps' ? `<button data-act="waddwarm" data-id="${exId}">+ Warm-up</button>` : ''}<button data-act="wswap" data-id="${exId}">Swap</button>${allBtn.replace('class="wall', 'class="wall ftool')}<button class="icon" data-act="wmenu" data-id="${exId}" aria-label="Exercise options">${icon('more')}</button></div>` : '';
    return `<section class="fex ${focus.active ? 'active' : ''}" style="--cat:${cat(e).color}">
      <header class="wexh"><span class="wnum">${String(n).padStart(2, '0')}</span>
        <div class="wnamebox"><span class="wcat">${esc(cat(e).name)}${nav ? `<em class="fpos"> · ${nav.i + 1} of ${nav.n}${nav.ss ? ' · superset' : ''}</em>` : ''}${soreTag(e, ui.date, true)}</span><button class="wname" data-act="exinfo" data-id="${exId}">${esc(e?.name || 'Deleted exercise')}</button></div>${nav ? `<span class="fnav"><button class="icon" data-act="funit" data-d="-1" ${nav.i <= 0 ? 'disabled' : ''} aria-label="Previous exercise">${icon('back')}</button><button class="icon" data-act="funit" data-d="1" ${nav.i >= nav.n - 1 ? 'disabled' : ''} aria-label="Next exercise">${icon('fwd')}</button></span>` : ''}</header>
      ${info}
      <div class="frows">${rowsF}</div>
      ${tools}
    </section>`;
  }
  return `<section class="wex" id="wx-${exId}" style="--cat:${cat(e).color}">
    <header class="wexh">
      <span class="wnum" aria-label="Exercise ${n}">${String(n).padStart(2, '0')}</span>
      <div class="wnamebox"><span class="wcat">${esc(cat(e).name)}${soreTag(e, ui.date, true)}</span><button class="wname" data-act="exinfo" data-id="${exId}">${esc(e?.name || 'Deleted exercise')}</button></div>
      ${maxTag}
      <button class="icon" data-act="wcollapse" data-id="${exId}" aria-label="${collapsed ? 'Expand' : 'Collapse'}">${icon(collapsed ? 'down' : 'up')}</button>
    </header>
    ${collapsed && allSkipped ? `<div class="wrollrow"><button class="wsum wroll wskipped" data-act="wcollapse" data-id="${exId}">${icon('x')}<span>Skipped${list.some((s) => s.carry) ? ' · your next workout offers to fit it in' : ''}</span></button><button class="chip" data-act="wunskipex" data-id="${exId}">Un-skip</button></div>` : collapsed ? rollup(list, e, finished, prs, allBtn) : `
    ${swapLine}
    ${plan.length ? `<p class="wplan">${plan.map(([k, v]) => `<span><em>${k}</em> ${esc(v)}</span>`).join('')}</p>` : ''}
    ${setupLine}${dropLine(exId, ui.date)}
    <div class="plwrap" data-plex="${exId}">${open.length ? plStepsHtml(e, list) : ''}</div>
    ${cue ? `<p class="wcue">${esc(cue)}</p>` : ''}
    ${exNote ? `<p class="wtoday" data-act="wexnote" data-id="${exId}"><em>Today</em> ${esc(exNote.text)}</p>` : ''}
    <div class="wtable">
      <div class="wrow whead"><span>Set</span><span>Previous</span><span>Target</span>${cols}<span class="wallcell">${allBtn}</span></div>
      ${rows}
    </div>
    <footer class="wfoot">
      <button data-act="waddset" data-id="${exId}">+ Add set</button>
      ${e?.type === 'weight_reps' ? (() => { const pc = programWarmupCount(list); return `<button data-act="waddwarm" data-id="${exId}">+ Warm-up${pc && pc.n ? ` (${pc.n})` : ''}</button>`; })() : ''}
      <button data-act="wswap" data-id="${exId}">Swap</button>
      <button class="icon" data-act="wmenu" data-id="${exId}" aria-label="Exercise options">${icon('more')}</button>
    </footer>`}
  </section>`;
}

// Bottom action sheet. items: [{k, label, value?, icon?}]. Resolves with the chosen key.
export function actionSheet(title, items) {
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'asheet';
    m.innerHTML = `<div class="asbox"><header><b>${esc(title)}</b><button class="icon" data-k="" aria-label="Close">${icon('x')}</button></header>
      ${items.map((it) => (it.html ? it.html : `<button class="asrow ${it.danger ? 'danger' : ''}" data-k="${it.k}">${it.icon ? icon(it.icon) : '<span class="ic"></span>'}<span>${esc(it.label)}</span>${it.value ? `<em>${esc(it.value)}</em>` : ''}</button>`)).join('')}</div>`;
    m.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-k]');
      if (ev.target === m || b) { m.remove(); resolve(b ? b.dataset.k || null : null); }
    });
    document.body.append(m);
    actionSheet.close = () => { m.remove(); resolve(null); };
  });
}

export { recoveryData };
// Recovery colours: warming from red to amber while recovering, then accent once rested.
export function recoveryFill(r) {
  if (!r || r.hours >= C.NOT_TRAINED_H) return null;
  if (r.state === 'well') return 'var(--accent)';
  if (r.state === 'rested') return 'color-mix(in srgb, var(--accent) 50%, var(--bg3))';
  const f = Math.max(0, Math.min(1, r.effHours / (r.restedH || C.RESTED_H)));
  return `color-mix(in srgb, var(--warn) ${Math.round(f * 100)}%, var(--bad))`;
}
A.soremenu = async (d) => {
  const r = recoveryData().find((x) => x.c.key === d.k);
  if (!r) return;
  const items = [{ k: 'add', icon: 'plus', label: r.sore ? 'Still sore · add another 24 h' : 'Still sore · add 24 h' }];
  if (r.sore) items.push({ k: 'clear', icon: 'check', label: `Not sore anymore · remove ${r.sore} h` });
  const k = await actionSheet(`${r.c.name} · ${r.state === 'recovering' ? `${hoursLeft(r)} h left` : 'ready'}`, items);
  if (k === 'add') await markSore(d.k, 24);
  else if (k === 'clear') await markSore(d.k, -r.sore);
  else return;
  render();
  if (top()) renderLayer(); // opened from a flag on a page (the exercise list)
};
A.staleall = () => { ui.staleAll = !ui.staleAll; render(); };
A.recinfo = () => modal(`<h3>Muscle recovery</h3>${RKEY}<p class="muted small">Grey: not trained in 4 weeks. Tap the title for the body map.</p><p class="muted small">${RINFO}</p><div class="btns"><button class="primary" data-m="ok">Close</button></div>`);
const RKEY = `<div class="rkey"><span><i style="background:var(--bad)"></i>Just worked</span><span><i style="background:var(--warn)"></i>Almost</span><span><i style="background:color-mix(in srgb, var(--accent) 50%, var(--bg3))"></i>Rested</span><span><i style="background:var(--accent)"></i>Well rested</span></div>`;
const RINFO = "Still sore when it says ready? Tap the muscle to add 24 h. A workout counts once it's finished, each muscle from its own last set. Ready after 36 h for arms, side and rear delts, calves and core; 48 h for chest, front delts and back; 72 h for quads, hamstrings, glutes and lower back (fully rested a day later). Muscles an exercise only helps with (a deadlift's lower back, marked ·) count as a lighter hit and recover a day sooner. Muscles not worked in 4 weeks are listed separately.";
export function recoveryCard(opt = {}) {
  if (opt.compact) return recoveryAll();
  const all = recoveryData();
  const rows = all.filter((r) => r.hours < C.NOT_TRAINED_H);
  const stale = all.filter((r) => r.hours >= C.NOT_TRAINED_H);
  const ago = (h) => { const d = h / 24; return d < 60 ? `${Math.round(d / 7)} wk` : d < 365 ? `${Math.round(d / 30.4)} mo` : `${C.num(d / 365, 1)} yr`; };
  // the most recently trained few; the rest behind "+N more"
  const staleSorted = stale.sort((a, b) => a.hours - b.hours);
  const staleItem = (r) => `<span style="color:${r.c.color}">${esc(r.c.name)}</span> <span class="muted">${ago(r.hours)}</span>`;
  const staleLine = stale.length ? `<p class="small rstale"><span class="muted">Not trained lately:</span> ${staleSorted.slice(0, ui.staleAll ? 99 : 4).map(staleItem).join(' · ')}${stale.length > 4 ? ` <button class="textbtn sm" data-act="staleall">${ui.staleAll ? 'less' : `+${stale.length - 4} more`}</button>` : ''}</p>` : '';
  if (!rows.length) return stale.length ? `<section class="card recovery"><div class="rhead"><span class="muted small">MUSCLE RECOVERY</span></div><p class="muted small">Nothing trained in the last 4 weeks.</p>${staleLine}</section>` : '';
  const byKey = new Map(rows.map((r) => [r.c.key, r]));
  const fill = (k) => recoveryFill(byKey.get(k));
  const rank = { recovering: 0, rested: 1, well: 2 };
  const leftOf = (r) => r.restedH - r.effHours;
  const list = [...rows].sort((a, b) => rank[a.state] - rank[b.state] || leftOf(b) - leftOf(a)).map((r) => {
    // time until recovered; once it's there, just "ready"
    const right = r.state === 'recovering' ? `<b>${hoursLeft(r)} h</b><em>left</em>` : `<b class="rready">Ready</b><em></em>`;
    return `<li class="${r.state}"><button class="rbtn" data-act="soremenu" data-k="${r.c.key}" aria-label="${esc(r.c.name)}: ${r.state === 'recovering' ? 'recovering' : 'rested'}${r.sore ? ', marked still sore' : ''}. Tap to mark still sore"><i style="background:${recoveryFill(r)}"></i><span title="${r.light ? 'Light hit' : ''}">${esc(r.c.name)}${r.light && r.state !== 'well' ? '<sup>·</sup>' : ''}${r.sore ? `<sup class="soremark">sore</sup>` : ''}</span>${right}</button></li>`;
  }).join('');
  const ready = rows.filter((r) => r.state !== 'recovering').length;
  return `<section class="card recovery"><div class="rhead"><span class="muted small">MUSCLE RECOVERY</span><span class="small">${ready} of ${rows.length} ready</span></div>
    <div class="rbody">
      <div class="rfigs">${bodyFigure('front', fill, { label: 'Recovery, front' })}${bodyFigure('back', fill, { label: 'Recovery, back' })}</div>
      <ul class="rlist">${list}</ul>
    </div>
    ${RKEY}
    ${staleLine}
    <p class="muted small">${RINFO}</p></section>`;
}
// Home: the body map (neck down) beside every muscle group. Recovering first (most time left), then
// ready, then ones not trained in 4 weeks (greyed), then never trained. Tap a recent one to mark it still sore.
function recoveryAll() {
  const by = new Map(recoveryData().map((r) => [r.c.key, r]));
  const recent = (r) => r && r.hours < C.NOT_TRAINED_H;
  const keys = MUSCLES.map(([k]) => k).filter((k) => k !== 'cardio');
  const rec = keys.map((k) => by.get(k)).filter(recent);
  const ready = rec.filter((r) => r.state !== 'recovering').length;
  const ago = (h) => { const d = h / 24; return d < 60 ? `${Math.round(d / 7)} wk` : d < 365 ? `${Math.round(d / 30.4)} mo` : `${C.num(d / 365, 1)} yr`; };
  const rank = { recovering: 0, rested: 1, well: 2 };
  const leftOf = (r) => r.restedH - r.effHours;
  const order = (k) => { const r = by.get(k); return recent(r) ? [0, rank[r.state], -leftOf(r)] : r ? [1, 0, r.hours] : [2, 0, MUSCLE[k].order]; };
  const sorted = [...keys].sort((a, b) => { const x = order(a), y = order(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
  const list = sorted.map((k) => {
    const r = by.get(k), name = esc(MUSCLE[k].label);
    if (!recent(r)) return `<li class="stale"><button class="rrow" data-act="open" data-sheet="hub:muscles:bodymap" aria-label="${name}: ${r ? `last trained ${ago(r.hours)} ago` : 'never trained'}"><i></i><span>${name}</span><em>${r ? ago(r.hours) : '—'}</em></button></li>`;
    const right = r.state === 'recovering' ? `<b>${hoursLeft(r)}h</b>` : `<b class="rok" aria-hidden="true">${icon('check')}</b>`;
    return `<li class="${r.state}"><button class="rbtn" data-act="soremenu" data-k="${k}" aria-label="${name}: ${r.state === 'recovering' ? 'recovering' : 'rested'}${r.sore ? ', marked still sore' : ''}. Tap to mark still sore"><i style="background:${recoveryFill(r)}"></i><span>${name}${r.light && r.state !== 'well' ? '<sup>·</sup>' : ''}${r.sore ? '<sup class="soremark">sore</sup>' : ''}</span>${right}</button></li>`;
  }).join('');
  const fill = (k) => recoveryFill(by.get(k));
  return `<section class="card recovery rall"><div class="rhead"><button class="rtitle" data-act="open" data-sheet="hub:muscles:bodymap"><span class="muted small">MUSCLE RECOVERY</span></button><span class="small">${rec.length ? `${ready} of ${rec.length} ready` : 'none in 4 weeks'}</span><button class="icon rinfo" data-act="recinfo" aria-label="How recovery works">${icon('info')}</button></div>
    <div class="rbody">
      <div class="rfigs">${bodyFigure('front', fill, { label: 'Recovery, front', crop: true })}${bodyFigure('back', fill, { label: 'Recovery, back', crop: true })}</div>
      <ul class="rlist" style="--rows:${Math.ceil(sorted.length / 2)}">${list}</ul>
    </div></section>`;
}
// the plate line under an exercise's set-up: what's on each side for each set, and what changes
function plStepsHtml(e, list, keep = true) {
  const ps = plateSteps(e, list, keep);
  if (!ps?.size) return '';
  const steps = [...ps.values()].filter((x, i) => i === 0 || x.diff !== 'no change');
  if (ps.split) return `<p class="plsteps"><em>${ps.split}</em>${steps.map((x) => `<span><b>${esc(x.short)}</b>${x.off ? `<small>${esc(x.off)}</small>` : ''}</span>`).join('<i>→</i>')}</p>`;
  if (steps.length < 2) return '';
  const lo = loadingFor(e.id);
  return `<p class="plsteps"><em>${lo.kind === 'bwplus' ? 'Belt' : loPlates(lo).sides === 1 ? 'Loaded side' : 'Each side'}</em>${steps.map((x, i) => `<span><b>${esc(x.short)}</b>${i ? `<small>${esc(x.diff)}</small>` : ''}</span>`).join('<i>→</i>')}</p>`;
}
const fPlatesHtml = (p) => `<p class="fplates">Load <b>${esc(p.text)}</b>${p.diff ? ` · ${esc(p.diff)}` : ''}</p>`;
// Redraw the plate lines for one exercise while you type a weight (typed is { id, kg } for the set being
// edited, kg in storage units), without redrawing the page, so the keyboard and focus stay where they are.
export function refreshPlates(exId, date, typed = null) {
  const e = ex(exId);
  if (!e) return;
  const list = setsOn(date, exId).map((s) => (typed && s.id === typed.id ? { ...s, kg: typed.kg } : s));
  const open = list.filter((s) => !C.isDone(s));
  document.querySelectorAll(`.plwrap[data-plex="${exId}"]`).forEach((el) => { el.innerHTML = open.length ? plStepsHtml(e, list, !typed) : ''; });
  const ps = plateSteps(e, list, !typed);
  for (const s of list) document.querySelectorAll(`.plwrap[data-plset="${s.id}"]`).forEach((el) => { const p = !C.isDone(s) ? ps?.get(s.id) : null; el.innerHTML = p ? fPlatesHtml(p) : ''; });
}
// ---------- plates to load for each set, and what changes from the set before ----------
// For plate-loaded exercises: per side (or on the belt), with what to add or strip, planned
// over all the sets so the exercise takes as few plate changes as it can (plateLoads). Map of set id → { side, text, diff }.
function plateSteps(e, list, keep = true) {
  const lo = e && loadingFor(e.id);
  if (lo && (lo.kind === 'stack1' ? lo.log !== 'total' : lo.log === 'total' && (lo.kind === 'stack2' || lo.kind === 'db2'))) return splitSteps(e, lo, list);
  if (lo && STACK_KINDS.has(lo.kind) && addsOf(lo, unitOf(e)).length) { // the pin and what's added, when a set needs adding
    const out = splitSteps(e, lo, list);
    return [...out.values()].some((x) => x.add) ? out : null;
  }
  if (!lo || !(PLATE_KINDS.has(lo.kind) || lo.kind === 'bwplus')) return null;
  const u = unitOf(e), L = loPlates(lo);
  const where = lo.kind === 'bwplus' ? 'on the belt' : L.sides === 1 ? 'on the loaded side' : 'each side';
  const fmt = (side) => (side.length ? side.map((p) => C.num(p, 2)).join(', ') : lo.kind === 'bwplus' ? 'nothing' : 'no plates');
  const out = new Map();
  let prev = null;
  for (const [id, side] of plateLoads(lo, u, [...list].sort(C.setOrder), { keep })) {
    let diff = '';
    if (prev) {
      const { off, on } = C.plateChange(prev, side);
      diff = [off.length ? `strip ${fmt(off)}` : '', on.length ? `add ${fmt(on)}` : ''].filter(Boolean).join(', ') || 'no change';
    }
    out.set(id, { side, text: `${fmt(side)} ${where}`, short: side.length ? side.map((p) => C.num(p, 2)).join('·') : lo.kind === 'bwplus' ? '—' : 'bar', diff });
    prev = side;
  }
  return out;
}
// Two stacks or two dumbbells logged as one total: what goes on each, so you never halve it yourself. And the
// other way for one arm on a shared stack: you log the arm, and this says the pin.
// split is the label for the line; off names the nearest weights when half falls between two.
function splitSteps(e, lo, list) {
  const u = unitOf(e), stacks = STACK_KINDS.has(lo.kind), two = lo.kind === 'stack2';
  const out = new Map();
  out.split = two ? 'Each stack' : stacks ? 'Pin' : 'Each hand';
  let prev = null;
  for (const s of [...list].sort(C.setOrder)) {
    const kg = s.kg || s.tkg;
    if (!(kg > 0)) continue;
    const per = C.num(C.toUnit(kg, u) / (stacks ? stackMul(lo) : 2), 2);
    const r = stacks ? onStack(Number(per), lo, u) : onList(Number(per), rackList(rackOf(lo), u));
    const off = r.ok ? '' : r.lo === r.hi || Number(per) < Number(r.lo) || Number(per) > Number(r.hi) ? `nearest ${r.v}` : `${r.lo} or ${r.hi}`;
    const add = r.ok && r.add?.length ? r.add.map((a) => ` + ${C.num(a, 2)}`).join('') : '';
    const short = add ? C.num(r.pin, 2) + add : per;
    out.set(s.id, { text: `${short} ${u} ${two ? 'on each stack' : stacks ? 'on the pin' : 'in each hand'}`, short, off, add, diff: short === prev ? 'no change' : off });
    prev = short;
  }
  return out;
}
// ---------- a day with nothing on it yet: the plan, other ways to train, and the last workout ----------
// One screen, no scrolling: the plan's exercises in two columns, a row of other ways to train, the last workout.
function dayHead(sub) {
  const tm = C.addDays(today(), 1);
  const chip = (act, label, on, extra = '') => `<button class="jchip ${on ? 'on' : ''}" data-act="${act}" ${extra} ${on ? 'aria-current="date"' : ''}>${label}</button>`;
  return `<header class="top daybar wbar">
      <button class="icon wday" data-act="day" data-d="-1" aria-label="Previous day">${icon('back')}</button>
      <button class="wtitle" data-act="pickdate" aria-label="Pick a date"><b>${dateLabel(ui.date)}</b><span>${sub}</span></button>
      <button class="icon wday flip" data-act="day" data-d="1" aria-label="Next day">${icon('back')}</button>
      <button class="icon ${S.get('notes', ui.date)?.text ? 'hasdot' : ''}" data-act="note" aria-label="Day note">${icon('note')}</button>
    </header>
    <nav class="jchips" aria-label="Jump to">${chip('today', 'Today', ui.date === today())}${chip('tomorrow', 'Tomorrow', ui.date === tm)}${chip('opencal', `${icon('cal')}<span>Calendar</span>`, false)}</nav>`;
}
function newDayView() {
  const note = S.get('notes', ui.date);
  const noteHtml = note?.text ? `<button class="nnote" data-act="note"><em>Note</em><span>${esc(note.text.split('\n')[0])}</span></button>` : '';
  if (P.isRestDay(ui.date)) {
    return `${dayHead('Rest day')}<div class="scroll newday fit">
      <section class="card restcard"><div class="restmoon">${icon('moon')}</div><h3>Rest day</h3>
        <p class="muted">${P.autoRest(ui.date) ? 'Nothing was logged this day, so it counts as a rest day. ' : ''}The day arrows step over rest days, except today and tomorrow.</p>
        <div class="btns"><button class="primary" data-act="add">Log a workout</button><button data-act="restday" data-on="">Not a rest day</button></div></section>
      ${leftCard()}
      ${noteHtml}
    </div>`;
  }
  const p = P.active();
  const st = p && P.status(p);
  const plan = planCard(p, st);
  const left = leftCard();
  const last = lastWorkoutBefore(ui.date);
  const sub = plan && st?.next ? `Up next · ${esc(p.days[st.next.dy].name)}` : st?.finished ? 'Program complete' : ui.date < today() ? 'Nothing logged' : 'No workout yet';
  const tile = (act, ic, title, extra = '') => `<button class="ntile" data-act="${act}" ${extra}>${icon(ic)}<b>${title}</b></button>`;
  const tiles = [
    tile('add', 'plus', plan ? 'Empty' : 'Empty workout'),
    plan ? tile('moveplan', 'cal', 'Move') : '',
    tile('progday', 'programs', plan ? 'Program day' : 'A program day'),
    tile('copyfrom', 'copy', plan ? 'Copy' : 'Copy a workout'),
    ui.date >= today() ? tile('restday', 'moon', 'Rest day', 'data-on="1"') : '',
    S.data.programs.length && !p ? tile('tab', 'programs', 'Start a program', 'data-tab="programs"') : '',
  ].filter(Boolean);
  return `${dayHead(sub)}<div class="scroll newday fit ${plan ? 'hasplan' : ''}">
      ${left}
      ${plan}
      ${noteHtml}
      <div class="ntiles n${tiles.length}">${tiles.join('')}</div>
      ${last ? lastLine(last) : ''}
    </div>`;
}
// The last workout in one tappable line.
function lastLine(date) {
  const done = S.data.sets.filter((s) => s.date === date && C.isDone(s));
  const t = P.dayTag(done);
  const p = t && S.get('programs', t.prog);
  const name = p ? p.days?.[t.dy]?.name || p.name : 'Workout';
  const nEx = new Set(done.map((s) => s.exerciseId)).size;
  const nSets = done.filter((s) => s.kind !== 'warm').length;
  return `<button class="nlast" data-act="gotodate" data-date="${date}"><span class="muted small">LAST</span><span class="nlastw"><b>${esc(name)}</b><span class="muted small">${esc(dateLabel(date))} · ${nEx} exercise${nEx === 1 ? '' : 's'} · ${nSets} sets</span></span>${icon('fwd')}</button>`;
}
// An exercise's targets in short lines: "2×4–6 @10 · 200 lb", one per group.
export function targetLines(p, it0, wk) {
  const e = ex(P.itemAt(it0, wk).exerciseId);
  if (!it0.blocks?.length) return [itemTargetLine(p, it0, wk)];
  return P.plannedBlocks(p, it0, wk).map((pl) => {
    const b = pl.block;
    const reps = b.amrap ? 'AMRAP' : b.rule === 'double' && b.repMax > b.reps ? `${b.reps}–${b.repMax}` : pl.reps || '—';
    const at = b.mode === 'pct' && b.pctOf === '1rm' ? ` @${C.num(b.pct, 1)}%` : b.rpe ? ` @${b.rpe}` : '';
    return `${b.sets}×${reps}${at}${e?.type === 'weight_reps' && pl.kg > 0 ? ` · ${W(pl.kg)} ${unit()}` : ''}`;
  });
}
// The program day you'd do here: every exercise with its targets, how long it'll take, what it works.
function planCard(p, st) {
  if (!p || !st) return '';
  if (st.finished) return upNextCard();
  // a coming day shows the program day the calendar puts there
  // (past the end of the plan, the first one not on it yet)
  const fc = ui.date > today() && !st.next.pending ? P.forecast(ui.date).get(ui.date) || (ui.date > P.planEnd() ? P.nextUnplanned() : null) : null;
  const ahead = fc && (fc.wk !== st.next.wk || fc.dy !== st.next.dy);
  const n = ahead ? { wk: fc.wk, dy: fc.dy, pending: null } : st.next;
  const day = p.days[n.dy];
  const deload = (p.deloadWeeks || []).includes(n.wk);
  const items = P.itemsFor(p, n.dy, n.wk);
  const pend = n.pending && n.pending.date !== ui.date ? n.pending : null;
  const pendDone = pend && pend.sets.some(C.isDone);
  // already skipped in it, by exercise: those sets come off the time
  const skips = (id) => (pend ? pend.sets.filter((s) => s.item === id && s.skipped && !C.isDone(s) && s.kind !== 'warm').length : 0);
  let nSets = 0, secs = 0, nPlan = 0;
  const cats = new Map();
  const cells = items.map((it0) => {
    const it = P.itemAt(it0, n.wk);
    const exId = (p.run.swaps || {})[it.id] || it.exerciseId;
    const e = ex(exId);
    const plan = P.plannedBlocks(p, it0, n.wk).reduce((a, pl) => a + (pl.block.sets || 1), 0);
    const sets = Math.max(0, plan - skips(it.id)), out = plan > 0 && !sets;
    nPlan += plan;
    const warm = !out && it.warmup ? it.warmupSets || 0 : 0;
    nSets += sets;
    secs += sets * (40 + (it.rest || e?.rest || S.settings.rest || 90)) + warm * 75;
    const c = cat(e);
    cats.set(c.name, c.color);
    return `<button class="pcell" data-act="exinfo" data-id="${exId}" style="--cat:${c.color}"><b>${esc(e?.name || '?')}</b>${out ? '<span>Skipped</span>' : soreTag(e, ui.date) + targetLines(p, it0, n.wk).map((l) => `<span>${esc(l)}</span>`).join('')}</button>`;
  }).join('');
  const mins = Math.max(5, Math.round(secs / 300) * 5);
  // yours: how long this day takes you; the plan's: only its sets and the rest between them
  const took = usualTime(p, n.dy, ui.date);
  const waiting = P.carried(ui.date);
  const startLbl = ui.date === today() ? 'Start workout' : ui.date === C.addDays(today(), 1) ? 'Start tomorrow' : 'Start on this day';
  const btns = pend && !pendDone
    ? `<button class="primary" data-act="pendhere" data-id="${p.id}">${ui.date === today() ? 'Start today' : startLbl}</button>`
    : pend ? `<button class="primary" data-act="startday" data-id="${p.id}">Continue ${esc(shortDate(pend.date))}</button>`
    : ahead ? `<button class="primary" data-act="startat" data-id="${p.id}" data-wk="${n.wk}" data-dy="${n.dy}">${startLbl}</button>`
    : `<button class="primary" data-act="startday" data-id="${p.id}">${startLbl}</button>`;
  return `<section class="card upnext plan">
    <div class="phead">
      <div class="unhead" data-act="openprog" data-id="${p.id}"><span class="muted small pprog"><span>${esc(p.name).toUpperCase()}</span><span>· WK ${n.wk}${p.weeks ? `/${p.weeks}` : ''}${deload ? ' · DELOAD' : ''}</span></span><h3>${esc(day.name)}</h3></div>
    </div>
    <div class="pstats">${took && nSets ? `<span><b>${Math.max(1, Math.round((took.mins * nSets) / nPlan))}</b> min ${nSets < nPlan ? 'at your pace' : took.day ? (took.n > 1 ? 'on average' : 'last time') : 'avg workout'}</span>` : ''}<span><b>~${mins}</b> min sets + rest</span><span><b>${nSets}</b> sets</span></div>
    <div class="pcats">${[...cats].filter(([nm]) => !/^uncategori[sz]ed$/i.test(nm)).map(([nm, c]) => `<span><i style="background:${c}"></i>${esc(nm)}</span>`).join('')}</div>
    ${waiting.length ? `<p class="pcarry small"><em>Also waiting</em> ${waiting.map((c) => esc(ex(c.exId)?.name || 'Exercise')).join(', ')} · first or last once you start</p>` : ''}
    <div class="pgrid">${cells}</div>
    <div class="btns">${btns}${ahead ? '' : `<button data-act="skipday" data-id="${p.id}">Skip day</button>`}</div>
  </section>`;
}
// A workout you didn't finish: on its own day, and on today's page, one tap brings what's left to today.
// Tapping the names opens the full choice (which exercises, which day).
function leftCard() {
  const here = ui.date === today();
  if (ui.date > today()) return '';
  const l = here ? T.leftOver(today()) : setsOn(ui.date).some(C.isDone) && ui.date >= C.addDays(today(), -7) ? { date: ui.date, sets: T.openOn(ui.date) } : null;
  if (!l?.sets.length) return '';
  const names = [...new Set(l.sets.map((s) => s.exerciseId))].map((id) => esc(ex(id)?.name || 'Exercise'));
  const n = l.sets.length;
  return `<section class="card carry left"><div class="carryrow"><button class="carrywhat" data-act="copyout" data-m="move" data-from="${l.date}" data-to="${today()}"><span class="muted small">${here ? esc(dateLabel(l.date)).toUpperCase() : 'NOT FINISHED'} · ${n} SET${n === 1 ? '' : 'S'} LEFT</span><b>${names.join(', ')}</b></button>
    <div class="carrybtns"><button class="chip on" data-act="leftgo" data-from="${l.date}">${here ? 'Bring here' : 'Move to today'}</button>${here ? `<button class="icon" data-act="leftdrop" data-from="${l.date}" aria-label="Leave it there">${icon('x')}</button>` : ''}</div></div></section>`;
}
// Exercises you skipped on an earlier program day: fit them in first or last today, or leave them skipped.
function carryCard() {
  if (ui.date < today()) return '';
  const list = P.carried(ui.date);
  if (!list.length) return '';
  const rows = list.map((c) => {
    const p = S.get('programs', c.prog);
    const work = c.sets.filter((s) => s.kind !== 'warm').length;
    const ds = `data-from="${c.from}" data-id="${c.exId}"`;
    return `<div class="carryrow"><div class="carrywhat"><b>${esc(ex(c.exId)?.name || 'Exercise')}</b><span class="muted small">${esc(p?.days?.[c.dy]?.name || `Day ${c.dy + 1}`)} · Wk ${c.wk} · ${esc(shortDate(c.from))} · ${work} set${work === 1 ? '' : 's'}</span></div>
      <div class="carrybtns"><button class="chip" data-act="carryin" data-w="start" ${ds}>Do first</button><button class="chip" data-act="carryin" data-w="end" ${ds}>Do last</button><button class="icon" data-act="carrydrop" ${ds} aria-label="Leave it skipped">${icon('x')}</button></div></div>`;
  }).join('');
  return `<section class="card carry"><span class="muted small">SKIPPED LAST TIME</span>${rows}</section>`;
}
export function upNextCard(opt = {}) {
  const p = P.active();
  if (!p) return '';
  const st = P.status(p);
  if (st.finished) return `<section class="card upnext"><span class="muted small">PROGRAM COMPLETE</span><h3>${esc(p.name)}</h3><p class="muted">${st.done} workouts done${st.skipped ? `, ${st.skipped} skipped` : ''}. Open it to see your results.</p><button class="wide" data-act="openprog" data-id="${p.id}">See results</button></section>`;
  const n = st.next;
  const day = p.days[n.dy];
  if (n.pending && n.pending.date === ui.date) return '';
  const deload = (p.deloadWeeks || []).includes(n.wk);
  const dayItems = P.itemsFor(p, n.dy, n.wk);
  const forDate = n.pending?.date || (ui.tab === 'home' ? today() : ui.date); // flags for the day it'll be done on
  const cap = opt.max || 6;
  const items = dayItems.slice(0, cap).map((it) => {
    const e = ex(P.itemAt(it, n.wk).exerciseId);
    return `<li><span>${esc(e?.name || '?')}${soreTag(e, forDate)}</span><span class="muted">${itemTargetLine(p, it, n.wk)}</span></li>`;
  }).join('');
  return `<section class="card upnext">
    <div class="unhead" data-act="openprog" data-id="${p.id}"><span class="muted small">UP NEXT · ${esc(p.name).toUpperCase()}</span>
      <h3>${esc(day.name)}</h3><span class="muted small">Week ${n.wk}${p.weeks ? ` of ${p.weeks}` : ''}${p.weekLabels?.[n.wk] ? ` · ${esc(p.weekLabels[n.wk])}` : ''}${deload ? ' · deload week' : ''}${n.pending ? ` · started ${shortDate(n.pending.date)}` : ''}</span></div>
    <ul class="unlist" data-n="${dayItems.length}">${items}<li class="muted unmore" ${dayItems.length > cap ? '' : 'hidden'}>+${dayItems.length - cap} more</li></ul>
    <div class="btns"><button class="primary" data-act="startday" data-id="${p.id}">${n.pending ? 'Continue' : 'Start workout'}</button><button data-act="skipday" data-id="${p.id}">Skip</button></div>
  </section>`;
}

export function lastWorkoutBefore(date) {
  let best = null;
  for (const s of S.data.sets) if (s.date < date && C.isDone(s) && (!best || s.date > best)) best = s.date;
  return best;
}

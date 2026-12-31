// Programs: multi-week plans with days, per-exercise progression rules, deload weeks and runs.
// Progress is never stored separately: it's replayed from the sets logged in the current run,
// so editing or deleting a logged set always keeps the plan consistent.
import * as S from './store.js';
import * as C from './calc.js';
import * as F from './feedback.js';
import * as L from './loading.js';

export const key = (wk, dy) => `${wk}|${dy}`;

export function newItem(exerciseId) {
  return { id: S.uid(), exerciseId, sets: 3, reps: 5, repMax: 0, rule: 'linear', inc: 0, failLimit: 3, deloadPct: 0.1, startKg: 0, note: '', mode: 'weight', pct: 75, rpe: 8, group: '', warmup: false };
}
export function newProgram() {
  return { id: S.uid(), name: '', notes: '', weeks: 0, deloadWeeks: [], deloadPct: 0.2, phases: [], days: [{ id: S.uid(), name: 'Day 1', notes: '', items: [] }], run: null, history: [] };
}

export const active = () => S.data.programs.find((p) => p.run && !p.run.ended) || null;

export function stepKg(item) {
  const e = S.get('exercises', item.exerciseId);
  return item.inc > 0 ? item.inc : e?.increment > 0 ? e.increment : C.defaultStepKg(S.settings.unit);
}

export function runSets(p, runId = p.run?.id) {
  return runId ? S.data.sets.filter((s) => s.run === runId) : [];
}

// Map "wk|dy" → {wk, dy, date, sets}
export function sessions(p, runId) {
  const m = new Map();
  for (const s of runSets(p, runId)) {
    const k = key(s.wk, s.dy);
    if (!m.has(k)) m.set(k, { wk: s.wk, dy: s.dy, date: s.date, sets: [] });
    const g = m.get(k);
    g.sets.push(s);
    if (s.date < g.date) g.date = s.date;
  }
  return m;
}
export const sessionDone = (g) => !!g && g.sets.some(C.isDone);

export function status(p) {
  if (!p.run) return null;
  const m = sessions(p);
  const skipped = new Set(p.run.skipped || []);
  const nd = p.days.length;
  let done = 0, skip = 0, next = null;
  const maxW = p.weeks > 0 ? p.weeks : 5000;
  outer: for (let w = 1; w <= maxW; w++) {
    for (let d = 0; d < nd; d++) {
      const k = key(w, d);
      if (skipped.has(k)) { skip++; continue; }
      if (sessionDone(m.get(k))) { done++; continue; }
      next = { wk: w, dy: d, pending: m.get(k) || null };
      break outer;
    }
  }
  const total = p.weeks > 0 ? p.weeks * nd : 0;
  return { done, skipped: skip, next, total, finished: !next && total > 0, week: next ? next.wk : p.weeks };
}

// Training max for %-based items: set on the item, or 90% of your best recent estimated max.
export function trainingMax(p, item) {
  if (item.tmKg > 0) return item.tmKg;
  const e = recentE1rm(item.exerciseId, p.run?.start);
  return e ? C.roundToStep(e * 0.9, stepKg(item)) : 0;
}

function startKgFor(p, item) {
  if (item.startKg > 0) return item.startKg;
  const before = S.data.sets.filter((s) => s.exerciseId === item.exerciseId && C.isWork(s) && s.kg > 0 && (!p.run || s.date <= p.run.start) && s.run !== p.run?.id);
  if (!before.length) return 0;
  const lastDate = before.reduce((a, s) => (s.date > a ? s.date : a), '');
  return Math.max(...before.filter((s) => s.date === lastDate).map((s) => s.kg));
}

export function phaseFor(p, wk) {
  return wk ? (p.phases || []).find((ph) => wk >= ph.from && wk <= (ph.to || ph.from)) || null : null;
}

// Best estimated 1RM from logged sets up to a date (see maxOf for the rule).
export function recentE1rm(exerciseId, beforeDate) { return maxOf(exerciseId, beforeDate).logged; }

// Next target for a program item (its first block), optionally for a specific week.
// Every item runs through plannedBlock, so the overview, banner and planned sets always agree.
export function planned(p, item, wk, date) {
  const b = blocksOf(item)[0];
  const r = plannedBlock(p, item, b, wk, date);
  const fromHistory = r.source === 'history' || r.source === 'tm';
  return {
    fails: 0, deload: false, phase: phaseFor(p, wk), sessions: 0, tm: 0, ...r,
    step: stepKg(item),
    mode: item.blocks?.length ? 'blocks' : item.mode || 'weight',
    last: fromHistory ? r.last : b.mode === 'rpe' ? 'rpe' : 'start',
    start: b.mode === 'rpe' || b.mode === 'pct' || r.source === 'e1rm' ? r.e1 || 0 : r.kg,
  };
}

export async function startRun(p, date) {
  const run = { id: S.uid(), start: date, skipped: [], ended: null };
  await S.put('programs', { ...p, run });
}

export async function endRun(p, date) {
  const st = status(p);
  const entry = { id: p.run.id, start: p.run.start, ended: date, done: st.done, skipped: st.skipped, total: st.total };
  await S.put('programs', { ...p, run: null, history: [...(p.history || []), entry] });
}

export async function skip(p, wk, dy) {
  // on the calendar, the next workout takes the skipped one's day and the rest close up behind it
  const list = settled(p);
  const i = list.findIndex((e) => e.wk === wk && e.dy === dy);
  if (i >= 0) {
    const by = 1 + list[i].r;
    let joined = true;
    for (let j = i + 1; j < list.length && joined; j++) {
      joined = !!list[j + 1] && list[j + 1].d === C.addDays(list[j].d, 1 + list[j].r);
      if (j === i + 1 && list[j].d !== C.addDays(list[i].d, by)) break;
      list[j].d = C.addDays(list[j].d, -by);
    }
    list.splice(i, 1);
  }
  await S.put('programs', { ...p, run: { ...p.run, ...(p.run.sched ? { sched: list } : {}), skipped: [...(p.run.skipped || []), key(wk, dy)] } });
}

// Warm-ups climb to the working set: the heaviest target of the first group of sets you do (a top set,
// or "Working sets"), never a heavier back-off later on, and never the 1RM.
export function warmBase(list) {
  const work = list.filter((s) => s.kind !== 'warm' && s.kind !== 'drop').sort(C.setOrder);
  if (!work.length) return 0;
  const b = work[0].block;
  const first = b != null ? work.filter((s) => s.block === b) : work;
  return Math.max(0, ...first.map((s) => s.tkg || s.kg || 0));
}
// The lightest warm-up: the empty bar for barbell lifts, else one weight step (dumbbells, cables, machines).
const BARBELL = /barbell|\bbb\b|ez.?bar|trap.?bar|hex.?bar|\b(back|front|box|pause|paused) squat|^squat|bench press|^deadlift|sumo deadlift|romanian deadlift|overhead press|military press|good ?morning|hip thrust/i;
const NOT_BAR = /dumbbell|\bdb\b|kettlebell|\bkb\b|cable|machine|smith|lever|band|pulley|plate.?loaded|hack|leg press|sled|pendulum/i;
export function warmFloor(e) {
  if (e?.loading?.base != null) return e.loading.base;
  const n = e?.name || '';
  return BARBELL.test(n) && !NOT_BAR.test(n) ? S.settings.bar || 20 : 0;
}

// Puts a program day into the log as planned sets. Returns the sets (existing ones if already started).
// opts.copy: put the day's exercises and targets in as plain sets, not counted toward the program
// (for a program that isn't running, or a day of it you've already done).
export async function startSession(p, wk, dy, date, opts = {}) {
  const existing = opts.copy ? [] : runSets(p).filter((s) => s.wk === wk && s.dy === dy);
  if (existing.length) return existing;
  const day = p.days[dy];
  const base = Date.now();
  const out = [];
  const groups = {};
  itemsFor(p, dy, wk).forEach((item0, ii) => {
    const item = itemAt(item0, wk);
    const exId = (p.run?.swaps || {})[item.id] || item.exerciseId;
    const tag = opts.copy ? {} : { prog: p.id, run: p.run.id, wk, dy, item: item.id };
    let k = 0;
    const plans = plannedBlocks(p, item0, wk);
    const working = plans.find((x) => x.kg > 0)?.kg || 0; // the first group (working / top set), not a later back-off
    if (item.warmup && working > 0) {
      const ramp = warmRamp(exId, working, warmupTemplate(item.warmupSets || 3), stepKg(item));
      for (const w of ramp) out.push({ id: S.uid() + ii + 'w' + k, date, exerciseId: exId, kg: w.kg, reps: w.reps, tkg: w.kg, treps: w.reps, dist: 0, secs: 0, note: '', t: base + ii * 100 + k++, done: false, kind: 'warm', ...tag });
    }
    plans.forEach((pl, bi) => {
      for (let i = 0; i < (pl.block.sets || 1); i++) {
        out.push({ id: S.uid() + ii + '_' + bi + '_' + i, date, exerciseId: exId, kg: pl.kg, reps: pl.reps, tkg: pl.kg, treps: pl.reps, dist: 0, secs: 0, note: '', t: base + ii * 100 + k++, done: false, rpeTarget: rpeForSet(pl.block, i), amrap: pl.block.amrap || undefined, kind: pl.block.kind || undefined, block: opts.copy ? undefined : pl.block.id, ...tag });
      }
    });
    const g = (item.group || '').trim().toUpperCase();
    if (g) (groups[g] ||= []).push(exId);
  });
  await S.putMany('sets', out);
  await setSupersets(date, Object.values(groups).filter((g) => g.length > 1), true);
  return out;
}

export function findItem(p, itemId) {
  for (const d of p.days) for (const it of d.items) if (it.id === itemId) return it;
  return null;
}

// Numbers for the program's Stats tab.
export function stats(p) {
  const sets = runSets(p).filter(C.isWork);
  const st = status(p);
  const exIds = [...new Set(p.days.flatMap((d) => d.items.map((i) => i.exerciseId)))];
  const rows = exIds.map((exId) => {
    const item = p.days.flatMap((d) => d.items).find((i) => i.exerciseId === exId);
    const mine = sets.filter((s) => s.exerciseId === exId);
    const before = S.data.sets.filter((s) => s.exerciseId === exId && C.isWork(s) && s.date < p.run.start);
    const best = (list) => list.reduce((a, s) => Math.max(a, C.e1rm(s.kg, s.reps)), 0);
    return { exId, start: startKgFor(p, item), next: planned(p, item).kg, e1Before: best(before), e1Now: best(mine), sets: mine.length, volume: mine.reduce((a, s) => a + Math.max(0, s.kg || 0) * (s.reps || 0), 0) };
  });
  return { st, rows, totalSets: sets.length, volume: sets.reduce((a, s) => a + Math.max(0, s.kg || 0) * (s.reps || 0), 0) };
}

// ---------- supersets ----------
// Stored per day in notes as {id: 'ss|<date>', groups: [[exId, exId], ...]}
export function supersets(date) {
  return S.get('notes', 'ss|' + date)?.groups || [];
}
export function supersetOf(date, exId) {
  return supersets(date).find((g) => g.includes(exId)) || null;
}
export async function setSupersets(date, groups, merge = false) {
  let all = merge ? [...supersets(date), ...groups] : groups;
  all = all.map((g) => [...new Set(g)]).filter((g) => g.length > 1);
  if (all.length) await S.put('notes', { id: 'ss|' + date, groups: all });
  else if (S.get('notes', 'ss|' + date)) await S.del('notes', 'ss|' + date);
}

// When an exercise's sets on a day move to another exercise (a swap, merge or unmerge), the day's saved order
// and supersets follow: the new exercise takes the old one's place, or sits right after it if the old one
// still has sets that day.
export async function renameInDays(fromId, toId, dates) {
  for (const date of new Set(dates)) {
    const stays = S.data.sets.some((s) => s.date === date && s.exerciseId === fromId);
    const swap = (list) => {
      if (!list.includes(fromId)) return list;
      const out = stays ? list.flatMap((x) => (x === fromId ? [x, toId] : [x])) : list.map((x) => (x === fromId ? toId : x));
      return [...new Set(out)];
    };
    const ord = S.get('notes', 'ord|' + date);
    if (ord?.order?.includes(fromId)) await S.put('notes', { ...ord, order: swap(ord.order) });
    const ss = supersets(date);
    if (ss.some((g) => g.includes(fromId))) await setSupersets(date, ss.map(swap));
  }
}

// ---------- swaps ----------
// scope 'once': only this workout's sets. 'rest': also future workouts in this run (program itself unchanged).
export async function swapExercise(date, fromExId, toExId, scope) {
  const all = S.data.sets.filter((s) => s.date === date && s.exerciseId === fromExId);
  const sets = all.filter((s) => !C.isDone(s));
  // the program slot: from the unlogged sets, or (all logged) from the logged ones
  const tagged = sets.find((s) => s.prog && s.run) || all.find((s) => s.prog && s.run && s.item);
  await S.putMany('sets', sets.map((s) => ({ ...s, exerciseId: toExId, swappedFrom: fromExId })));
  if (sets.length) await renameInDays(fromExId, toExId, [date]); // keeps its place in the day and its superset
  if (tagged) {
    const p = structuredClone(S.get('programs', tagged.prog));
    const item = p && findItem(p, tagged.item);
    if (item) {
      const own = itemAt(item, tagged.wk).exerciseId;
      if (scope === 'rest' && p.run?.id === tagged.run) {
        p.run.swaps ||= {};
        if (toExId === own) delete p.run.swaps[tagged.item]; else p.run.swaps[tagged.item] = toExId;
      }
      rememberSwap(item, toExId, own);
      await S.put('programs', p);
      // re-plan the moved sets for the new exercise: same sets, reps and RPE targets, its own weights
      if (sets.length) await replanExercise(date, toExId);
    }
  }
  return sets.length;
}

// Re-plan an exercise's unlogged program sets on a day from its current 1RM and history (after a swap, a
// merge or a 1RM change). Keeps the program's sets, reps and RPE targets, and keeps today's swap: a copy of
// the program carries it without saving. Warm-ups ramp to the new working weight, or clear without one.
export async function replanExercise(date, exId) {
  const pend = S.data.sets.filter((x) => x.date === date && x.exerciseId === exId && x.prog && x.run && x.item && !C.isDone(x));
  const seen = new Set();
  let n = 0;
  for (const t of pend) {
    const k = `${t.prog}|${t.wk}|${t.dy}|${t.item}`;
    if (seen.has(k) || !t.wk || t.dy == null) continue;
    seen.add(k);
    const p = S.get('programs', t.prog);
    const item = p && findItem(p, t.item);
    if (!item || p.run?.id !== t.run) continue;
    const plan = structuredClone(p);
    plan.run.swaps = { ...(plan.run.swaps || {}), [t.item]: exId };
    n += await refreshSession(plan, t.wk, t.dy, date, exId);
    const mine = S.data.sets.filter((x) => x.date === date && x.exerciseId === exId && x.item === t.item);
    const warm = mine.filter((x) => x.kind === 'warm' && !C.isDone(x));
    if (warm.length) {
      const top = Math.max(0, ...mine.filter((x) => x.kind !== 'warm' && !C.isDone(x)).map((x) => x.tkg || x.kg || 0));
      const ramp = top > 0 ? warmRamp(exId, top, warmupTemplate(warm.length), stepKg(itemAt(item, t.wk))) : [];
      await S.putMany('sets', warm.sort(C.setOrder).map((x, i) => (ramp[i] ? { ...x, kg: ramp[i].kg, reps: ramp[i].reps, tkg: ramp[i].kg, treps: ramp[i].reps } : { ...x, kg: 0, tkg: 0 })));
    }
  }
  return n;
}
// Every day with unlogged program sets of this exercise (normally just today), re-planned.
export async function replanPending(exId) {
  const dates = [...new Set(S.data.sets.filter((x) => x.exerciseId === exId && x.prog && x.item && !C.isDone(x)).map((x) => x.date))];
  let n = 0;
  for (const d of dates) n += await replanExercise(d, exId);
  return n;
}

// ---------- week variation (imported programs list every week) ----------
export const activeIn = (x, wk) => !wk || !x.weeks || x.weeks.includes(wk);
export const itemAt = (item, wk) => (wk && item.byWeek?.[wk] ? { ...item, ...item.byWeek[wk] } : item);
export const blockAt = (b, wk) => (wk && b.byWeek?.[wk] ? { ...b, ...b.byWeek[wk] } : b);
export const itemsFor = (p, dy, wk) => (p.days[dy]?.items || []).filter((it) => activeIn(it, wk));

// ---------- set blocks ----------
// An item can hold several blocks of sets for the same exercise (e.g. a top set and back-off sets),
// each with its own target and progression. Items without `blocks` behave as one block whose id is the
// item id, so history logged before blocks existed still lines up.
export function newBlock(name = 'Back-off', ref = '') {
  return { id: S.uid(), name, sets: 2, reps: 8, repMax: 0, mode: ref ? 'relative' : 'progress', rule: 'linear', inc: 0, failLimit: 3, deloadPct: 0.1, pct: 75, rpe: 0, ref, relPct: 80, relKg: 0, startKg: 0, tmKg: 0, kind: '' };
}
export function blocksOf(item) {
  if (item.blocks?.length) return item.blocks;
  return [{
    id: item.id, name: 'Working sets', sets: item.sets, reps: item.reps, repMax: item.repMax,
    mode: item.mode === 'pct' ? 'pct' : item.mode === 'rpe' ? 'rpe' : 'progress', rule: item.rule, inc: item.inc, failLimit: item.failLimit,
    deloadPct: item.deloadPct, pct: item.pct, rpe: item.mode === 'rpe' ? item.rpe : 0, startKg: item.startKg, tmKg: item.tmKg, ref: '', relPct: 80, relKg: 0, kind: '', legacy: true,
  }];
}
const inBlock = (s, b) => (s.block || s.item) === b.id;

// Heaviest set of a block already done on a date (for back-offs relative to it).
export function doneTop(date, exerciseId, blockId) {
  const list = S.data.sets.filter((s) => s.date === date && s.exerciseId === exerciseId && C.isDone(s) && (s.block || s.item) === blockId && s.kg > 0);
  return list.length ? list.reduce((a, s) => (s.kg > a.kg ? s : a)) : null;
}

// Target for one block. Sources, in order:
//  1. relative blocks: a % of an earlier block in today's workout (what you actually lifted, else its plan)
//  2. this block's own last result (its progression rule moves it), across runs of this program
//  3. your estimated max (RPE-aware) for the block's reps and RPE: only until the block has a result of its
//     own (an estimate from a heavy set of 10 is far too heavy for 20 reps, for example)
// Planned weight for a block, rounded to what you can actually load for that exercise (plates you own,
// its pin stack or your dumbbell rack) once you've set its loading up. When rounding would undo a
// progression (back to last time's weight), it goes to the next loadable weight up instead.
// Warm-up ramp to a working weight, each step rounded to what you can load (no two at the same weight).
export function warmRamp(exId, workKg, tpl, step) {
  const seen = new Set();
  return C.warmupFromTemplate(workKg, tpl, warmFloor(S.get('exercises', exId)), step)
    .map((w) => ({ ...w, kg: L.snapLoad(exId, w.kg) }))
    .filter((w) => w.kg < workKg - 1e-6 || w.pct === 0 ? !seen.has(w.kg) && seen.add(w.kg) : false);
}
export function plannedBlock(p, item0, b0, wk, date, depth = 0) {
  const r = plannedBlockRaw(p, item0, b0, wk, date, depth);
  if (!(r.kg > 0)) return r;
  const exId = (p.run?.swaps || {})[itemAt(item0, wk).id] || itemAt(item0, wk).exerciseId;
  let kg = L.snapLoad(exId, r.kg);
  if (r.last === 'hit' && r.prevTop > 0 && r.kg > r.prevTop + 1e-6 && kg <= r.prevTop + 1e-6) kg = L.snapLoad(exId, r.prevTop, 1);
  return Math.abs(kg - r.kg) < 1e-9 ? r : { ...r, kg, rawKg: r.kg };
}
function plannedBlockRaw(p, item0, b0, wk, date, depth = 0) {
  const item = itemAt(item0, wk);
  const b = blockAt(b0, wk);
  const exId = (p.run?.swaps || {})[item.id] || item.exerciseId;
  const step = item.inc > 0 ? item.inc : b.inc > 0 ? b.inc : stepKg(item);
  const blocks = blocksOf(item);
  const reps0 = b.reps || 0;
  const res = (kg, reps, source, extra = {}) => ({ block: b, kg, reps, source, ...extra });
  if (b.mode === 'relative' && depth < 4) {
    const ref = blocks.find((x) => x.id === b.ref && x.id !== b.id) || blocks.find((x) => x.id !== b.id);
    if (!ref) return res(0, reps0, 'none');
    const top = date ? doneTop(date, exId, ref.id) : null;
    const base = top ? top.kg : plannedBlock(p, item0, ref, wk, date, depth + 1).kg;
    const kg = base > 0 ? Math.max(0, C.roundToStep(base * (b.relPct || 100) / 100 + (b.relKg || 0), step)) : 0;
    return res(kg, reps0, top ? 'today' : 'projected', { ref, base });
  }
  const phase = phaseFor(p, wk);
  const deload = new Set(p.deloadWeeks || []);
  const finish = (r) => {
    let kg = r.kg;
    let reps = r.reps;
    if (phase) {
      if (phase.intensity && phase.intensity !== 1) kg = C.roundToStep(kg * phase.intensity, step);
      if (phase.reps > 0 && b.rule !== 'double') reps = phase.reps;
    }
    const isDeload = wk && deload.has(wk);
    if (isDeload) kg = C.roundToStep(kg * (1 - (p.deloadPct ?? 0.2)), step);
    return { ...r, kg, reps, deload: !!isDeload, phase };
  };
  // recent sets first; if there are none (e.g. history imported from another app), any time you've done it
  const e1 = maxFor(exId, b.mode === 'pct' ? 0 : reps0);
  const fromMax = (reps, rpe) => (e1 ? C.roundToStep(e1 * C.pctFor(reps, rpe || 8), step) : 0);

  // this block's history: current run first, then earlier runs of the same program. Only sets logged in the
  // app count: imported days linked to the program (FitNotes has no warm-ups or blocks, so its sets can't be
  // split into this block's sets) feed your max instead, so a slot's first session here starts from the 1RM.
  const allowed = new Set([exId, ...(item.carry || [])]);
  const mine = S.data.sets.filter((s) => s.prog === p.id && allowed.has(s.exerciseId) && inBlock(s, b) && (C.isDone(s) || s.skipped) && !C.isImported(s) && (!item.historyFrom || s.date >= item.historyFrom));
  const groups = new Map();
  for (const s of mine) {
    const k = s.run + '|' + s.wk + '|' + s.dy;
    if (!groups.has(k)) groups.set(k, { date: s.date, wk: s.wk, run: s.run, sets: [] });
    const g = groups.get(k);
    g.sets.push(s);
    if (s.date < g.date) g.date = s.date;
  }
  const hist = [...groups.values()].sort((a, c) => (a.date < c.date ? -1 : a.date > c.date ? 1 : 0)).map((g) => ({ deload: g.run === p.run?.id && deload.has(g.wk), date: g.date, wk: g.run === p.run?.id ? g.wk : 0, sets: g.sets }));
  const blk = { sets: b.sets, reps: b.reps, repMax: b.repMax, rule: b.mode === 'progress' || b.mode === 'pct' ? b.rule : 'none', inc: step, failLimit: b.failLimit, deloadPct: b.deloadPct };
  if (b.mode === 'rpe') {
    const reps = phase?.reps > 0 ? phase.reps : reps0;
    const r = fromLastRpe(p, b, hist.filter((h) => !h.deload && (!date || h.date < date)), reps, step, wk && deload.has(wk));
    if (r) {
      if (r.last === 'hit' && F.verdict(exId, F.lastDayOf(exId, date || C.isoDate(new Date())))?.act === 'hold') Object.assign(r, { kg: r.base, last: 'same', held: true });
      return finish(res(r.kg, reps0, 'history', { ...r, e1, fails: 0 }));
    }
    return finish(res(fromMax(reps0, b.rpe || 8), reps0, e1 ? 'e1rm' : 'none', { e1, last: 'rpe', fails: 0 }));
  }
  if (b.mode === 'pct' && b.pctOf === '1rm') {
    // % of your estimated 1RM (how most published programs write it); the max itself rises as you log
    const kg = e1 ? C.roundToStep(e1 * (b.pct || 75) / 100, step) : 0;
    return finish(res(kg, reps0, e1 ? 'pct1rm' : 'none', { e1, last: 'start', fails: 0 }));
  }
  if (b.mode === 'pct') {
    const tm = b.tmKg > 0 ? b.tmKg : e1 ? C.roundToStep(e1 * 0.9, step) : 0;
    const r = C.progress(blk, hist, tm, step, { follow: false });
    return finish(res(C.roundToStep(r.kg * (b.pct || 75) / 100, step), r.reps, 'tm', { ...r, tm: r.kg, e1 }));
  }
  let start = b.startKg > 0 ? b.startKg : 0;
  let source = start ? 'start' : 'history';
  if (!start && !hist.length) {
    if (b.legacy && blocks.length === 1) start = startKgFor(p, item);
    if (!start) start = fromMax(reps0, b.rpe || 8);
    source = start ? (b.legacy ? 'last' : 'e1rm') : 'none';
  }
  let r = C.progress(blk, hist, start, step);
  // last time's feedback: a rough day (too much, still sore, joint pain) holds the weight instead of adding
  const fbv = hist.length ? F.verdict(exId, F.lastDayOf(exId, date || new Date().toISOString().slice(0, 10))) : null;
  if (fbv?.act === 'hold') {
    const lastSets = hist[hist.length - 1].sets.filter((x) => C.isDone(x) && x.kind !== 'warm');
    const topKg = Math.max(0, ...lastSets.map((x) => x.kg || 0));
    const did = Math.min(...lastSets.filter((x) => (x.kg || 0) >= topKg - 1e-6).map((x) => x.reps || 0));
    if (r.last === 'hit' && topKg > 0 && r.kg > topKg) r = { ...r, kg: topKg, reps: Math.max(b.reps || 0, Math.min(did, b.repMax || did)), held: true };
    else if (r.last === 'reps' && r.reps > (b.reps || 0)) r = { ...r, reps: r.reps - 1, held: true };
  }
  const prevTop = hist.length ? Math.max(0, ...hist[hist.length - 1].sets.filter((x) => C.isDone(x) && x.kind !== 'warm').map((x) => x.kg || 0)) : 0;
  return finish(res(r.kg, r.reps, hist.length ? 'history' : source, { ...r, e1, fb: fbv, prevTop }));
}

// Next weight for a fixed-reps, target-RPE block from its own last session: up a step when every rep was
// there at the target effort, else the same. When this week asks for different reps or RPE than last time, or
// you fell well short, last time's weight is converted to what this week asks for.
function fromLastRpe(p, b, hist, reps, step, isDeload) {
  const avg = (list) => list.reduce((a, x) => a + x, 0) / list.length;
  for (const h of [...hist].reverse()) {
    const work = h.sets.filter((s) => C.isWork(s) && s.reps > 0 && s.kg > 0 && !s.extra);
    if (!work.length) continue;
    const asked = work[0].treps || reps;
    const o = C.sessionOutcome({ sets: blockAt(b, h.wk).sets, reps: asked, rule: 'none' }, h.sets);
    const top = work.filter((s) => s.kg >= o.kg - 1e-6);
    const rpe = avg(top.map((s) => s.rpeTarget || b.rpe || 8));
    const now = C.pctFor(reps, avg(Array.from({ length: Math.max(1, b.sets || 1) }, (_, i) => rpeForSet(b, i) || 8)));
    const lifted = o.kg / (phaseFor(p, h.wk)?.intensity || 1); // finish() applies this week's
    const same = lifted * now / C.pctFor(asked, rpe);
    const did = lifted * now / C.pctFor(o.reps, rpe);
    const at = (kg) => (Math.abs(kg - lifted) < 0.02 * lifted ? lifted : C.roundToStep(kg, step));
    const out = (kg, last) => ({ kg, last, base: at(same), prevTop: o.kg });
    if (did < 0.9 * same) return out(at(did), 'match');
    const kg = at(same);
    if (kg !== lifted) return out(kg, 'match');
    const hard = top.some((s) => s.rpe > 0) && avg(top.map((s) => s.rpe || s.rpeTarget || b.rpe || 8)) > rpe + 0.25;
    if (h.sets.some((s) => s.adjusted) || isDeload) return out(kg, 'same');
    if (!o.hit) return out(kg, 'miss');
    return hard ? out(kg, 'hard') : out(kg + step, 'hit');
  }
  return null;
}

export function plannedBlocks(p, item, wk, date) {
  return blocksOf(item).filter((b) => activeIn(b, wk)).map((b) => {
    const pl = plannedBlock(p, item, b, wk, date);
    return { ...pl, block: blockAt(b, wk), baseBlock: b };
  });
}

// Target RPE for set i of a block (per-set targets, else last-set target on the last set).
export function rpeForSet(b, i) {
  if (b.rpeBySet?.length && b.rpeBySet[i]) return b.rpeBySet[i];
  if (b.lastRpe && i === (b.sets || 1) - 1) return b.lastRpe;
  return b.rpe || 0;
}

// After a set is logged, re-aim back-off blocks that key off the block it belongs to.
export async function refreshRelative(set) {
  if (!set.prog || !(set.block || set.item)) return;
  const p = S.get('programs', set.prog);
  const item = p && findItem(p, set.item);
  if (!item?.blocks?.length) return;
  const changed = [];
  for (const b of item.blocks) {
    if (b.mode !== 'relative') continue;
    const refId = b.ref || item.blocks.find((x) => x.id !== b.id)?.id;
    if (refId !== (set.block || set.item)) continue;
    const pl = plannedBlock(p, item, b, set.wk, set.date);
    for (const s of S.data.sets) if (s.date === set.date && s.item === item.id && s.block === b.id && !C.isDone(s) && Math.abs((s.tkg ?? s.kg ?? 0) - pl.kg) > 1e-6) changed.push({ ...s, kg: s.edited ? s.kg : pl.kg, tkg: pl.kg });
  }
  if (changed.length) await S.putMany('sets', changed);
  return changed.length;
}

// ---------- warm-ups ----------
export function warmupTemplate(count) {
  const n = Math.max(1, Math.min(4, count | 0));
  return (S.settings.warmups && S.settings.warmups[n]?.length ? S.settings.warmups[n] : C.DEFAULT_WARMUPS[n]);
}

// ---------- your maxes ----------
// ONE max per lift, used everywhere: programs, 1RM tags, My maxes, clubs and the strength score.
// It is the higher of (a) a max you entered and (b) the best estimated 1RM from a logged working set of
// 1–10 reps in the last 12 months. With no such set in a year it falls back to your best ever ('old');
// a lift only ever done for more than 10 reps uses those sets. source: entered | logged | old | none.
// Sets before the exercise's "count from" day (maxSince) are left out: use it when old logging was wrong.
export function maxOf(exId, beforeDate, opts = {}) {
  const e = S.get('exercises', exId);
  const until = beforeDate || C.isoDate(new Date());
  const since = C.addDays(until, -365);
  const from = 'from' in opts ? opts.from : e?.maxSince || '';
  let year = null, ever = null, high = null;
  // each day's top working set (not warm-ups, not its first set); estimates from more than 15 reps are
  // only used when there's nothing else
  const days = new Map();
  for (const s of S.data.sets) {
    if (s.exerciseId !== exId || !C.isWork(s) || !(s.kg > 0) || !(s.reps > 0) || s.date > until || (from && s.date < from)) continue;
    if (!days.has(s.date)) days.set(s.date, []);
    days.get(s.date).push(s);
  }
  for (const list of days.values()) {
    const s = C.dayTop(list);
    if (!s) continue;
    const v = C.e1rmAt(s.kg, s.reps, s.rpe);
    if (s.reps > 15) { if (!high || v > high.v) high = { v, s }; continue; }
    if (!ever || v > ever.v) ever = { v, s };
    if (s.date >= since && (!year || v > year.v)) year = { v, s };
  }
  const best = year || ever || high;
  const manual = e?.max1rm || 0;
  const logged = best?.v || 0;
  const source = !manual && !logged ? 'none' : manual >= logged ? 'entered' : year || (!ever && high) ? 'logged' : 'old';
  return { value: Math.max(manual, logged), source, set: best?.s || null, logged, manual, manualDate: e?.maxDate || '', from };
}
export const maxFor = (exId) => maxOf(exId).value;
export const maxInfo = (exId) => maxOf(exId);

// An extra (an exercise not in the program day) aims from its own past: the last time you did it as an
// extra on this same program day; else the last time it wasn't a program slot; else the last time at all.
// So cable crunches added to day 2 don't copy day 4's programmed crunches (or the other way round).
export function lastFreeDay(exId, date) {
  const onDay = (d) => S.data.sets.filter((s) => s.date === d);
  const days = [...new Set(S.data.sets.filter((s) => s.exerciseId === exId && s.date < date && C.isDone(s)).map((s) => s.date))].sort().reverse();
  const slotOn = (d) => onDay(d).some((s) => s.exerciseId === exId && s.prog && s.item);
  const here = onDay(date).find((s) => s.prog && s.item);
  if (here) for (const d of days) {
    if (slotOn(d)) continue;
    const t = onDay(d).find((s) => s.prog && s.item);
    if (t && t.prog === here.prog && t.dy === here.dy) return d;
  }
  return days.find((d) => !slotOn(d)) || days[0] || null;
}

// ---------- the slot's own history ----------
// Last session of this program slot (item, optionally block) before a date, across runs of the program.
export function lastSlotSession(progId, itemId, beforeDate, blockId) {
  const sets = S.data.sets.filter((s) => s.prog === progId && s.item === itemId && C.isDone(s) && s.date < beforeDate && (!blockId || (s.block || s.item) === blockId));
  if (!sets.length) return null;
  const date = sets.reduce((a, s) => (s.date > a ? s.date : a), '');
  return { date, sets: sets.filter((s) => s.date === date).sort(C.setOrder), wk: sets.find((s) => s.date === date).wk };
}

// ---------- changing the plan ----------
// scope: 'week' (this week only), 'rest' (this week and later), 'all' (every week, and the base for new runs)
export function patchBlock(p, itemId, blockId, patch, wk, scope) {
  const item = findItem(p, itemId);
  if (!item) return;
  if (!item.blocks?.length) item.blocks = blocksOf(item).map((x) => ({ ...x }));
  const b = item.blocks.find((x) => x.id === blockId) || item.blocks[0];
  if (scope === 'all' || !wk) {
    Object.assign(b, patch);
    if (b.byWeek) for (const k of Object.keys(b.byWeek)) { for (const f of Object.keys(patch)) delete b.byWeek[k][f]; if (!Object.keys(b.byWeek[k]).length) delete b.byWeek[k]; }
  } else {
    const last = p.weeks > 0 ? p.weeks : wk + 52;
    const weeks = scope === 'week' ? [wk] : Array.from({ length: last - wk + 1 }, (_, i) => wk + i);
    b.byWeek ||= {};
    for (const w of weeks) b.byWeek[w] = { ...(b.byWeek[w] || {}), ...patch };
    if (scope === 'rest' && !(p.weeks > 0)) Object.assign(b, patch); // repeating programs: "from now on" is the base
  }
  Object.assign(item, { sets: item.blocks[0].sets, reps: item.blocks[0].reps, repMax: item.blocks[0].repMax, rule: item.blocks[0].rule });
}

// Replace an item's exercise in the program. carry = keep this slot's progression (close variant).
// A slot's own alternates: the program's (names, from the import) plus ones you've swapped to (ids).
export function rememberSwap(item, exId, own) {
  if (!exId || exId === own) return;
  item.mySubs = [...new Set([...(item.mySubs || []), exId])];
}
export function replaceInProgram(p, itemId, toExId, wk, carry) {
  const item = findItem(p, itemId);
  if (!item) return;
  const from = itemAt(item, wk).exerciseId;
  rememberSwap(item, from, toExId);
  if (item.mySubs) item.mySubs = item.mySubs.filter((id) => id !== toExId);
  item.exerciseId = toExId;
  if (item.byWeek) for (const k of Object.keys(item.byWeek)) if (Number(k) >= (wk || 1)) delete item.byWeek[k].exerciseId;
  if (carry) item.carry = [...new Set([...(item.carry || []), from])];
  else { item.carry = []; item.historyFrom = C.isoDate(new Date()); }
  if (p.run?.swaps?.[itemId]) delete p.run.swaps[itemId];
}

// Re-plan today's unfinished sets of a session after the plan changed; logged sets stay as they are.
// onlyEx: re-plan just that exercise's sets (e.g. after its 1RM changed).
export async function refreshSession(p, wk, dy, date, onlyEx = null) {
  const existing = S.data.sets.filter((s) => s.run === p.run?.id && s.wk === wk && s.dy === dy && s.date === date);
  if (!existing.length) return 0;
  const drop = existing.filter((s) => !C.isDone(s) && !s.skipped && s.kind !== 'warm' && (!onlyEx || s.exerciseId === onlyEx));
  await S.delMany('sets', drop.map((s) => s.id));
  const out = [];
  const base = Date.now();
  // re-planned sets take the places of the ones they replace, so the exercise keeps its spot in the day
  const oldT = new Map();
  for (const s of [...drop].sort(C.setOrder)) {
    const k = s.item + '|' + (s.block || s.item);
    if (!oldT.has(k)) oldT.set(k, []);
    oldT.get(k).push(s.t || 0);
  }
  const itemT = (itemId) => { const ts = existing.filter((s) => s.item === itemId).map((s) => s.t || 0); return ts.length ? Math.max(...ts) : 0; };
  itemsFor(p, dy, wk).forEach((item0, ii) => {
    const item = itemAt(item0, wk);
    const exId = (p.run.swaps || {})[item.id] || item.exerciseId;
    if (onlyEx && exId !== onlyEx) return;
    const tag = { prog: p.id, run: p.run.id, wk, dy, item: item.id };
    plannedBlocks(p, item0, wk, date).forEach((pl, bi) => {
      const have = existing.filter((s) => s.item === item.id && (s.block || s.item) === pl.block.id && (C.isDone(s) || s.skipped) && !s.extra).length;
      const slotT = oldT.get(item.id + '|' + pl.block.id) || [];
      for (let i = have; i < (pl.block.sets || 1); i++) {
        const t = slotT.length ? slotT.shift() : itemT(item.id) ? itemT(item.id) + 1 + bi * 10 + i : base + ii * 100 + bi * 10 + i;
        out.push({ id: S.uid() + ii + '_' + bi + '_' + i, date, exerciseId: exId, kg: pl.kg, reps: pl.reps, tkg: pl.kg, treps: pl.reps, dist: 0, secs: 0, note: '', t, done: false, rpeTarget: rpeForSet(pl.block, i), amrap: pl.block.amrap || undefined, kind: pl.block.kind || undefined, block: pl.block.id, ...tag });
      }
    });
  });
  await S.putMany('sets', out);
  return out.length;
}

// ---------- skipping a whole exercise and making it up later ----------
// The day's tag: the program day this workout is, not a skipped exercise brought in from another day.
export const dayTag = (sets) => sets.find((s) => s.prog && !s.movedFrom) || sets.find((s) => s.prog) || null;

// Skip an exercise for today. With nothing logged yet it's carried: your next workout offers to fit it in,
// first or last, so its progression goes on. Returns 'carry' | 'rest' (only the sets left) | null.
export async function skipExercise(date, exId) {
  const list = S.data.sets.filter((s) => s.date === date && s.exerciseId === exId);
  const open = list.filter((s) => !C.isDone(s));
  if (!open.length) return null;
  const carry = !list.some(C.isDone) && open.some((s) => s.prog && s.run);
  await S.putMany('sets', open.map((s) => ({ ...s, skipped: true, carry: carry || undefined })));
  return carry ? 'carry' : 'rest';
}
export async function unskipExercise(date, exId) {
  const list = S.data.sets.filter((s) => s.date === date && s.exerciseId === exId && s.skipped && !C.isDone(s));
  await S.putMany('sets', list.map((s) => ({ ...s, skipped: undefined, carry: undefined })));
  return list.length;
}
// Exercises skipped on an earlier day of the running program, waiting to be made up: [{from, exId, item, wk, dy, sets}]
export function carried(date) {
  const p = active();
  if (!p?.run) return [];
  const m = new Map();
  for (const s of S.data.sets) {
    if (!s.carry || !s.skipped || C.isDone(s) || s.date >= date || s.run !== p.run.id) continue;
    const k = s.date + '|' + s.exerciseId;
    if (!m.has(k)) m.set(k, { from: s.date, exId: s.exerciseId, item: s.item, wk: s.wk, dy: s.dy, prog: s.prog, sets: [] });
    m.get(k).sets.push(s);
  }
  return [...m.values()].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}
// Move a skipped exercise into another day, first or last. Its sets keep their program day, so the
// make-up counts as that session (progression carries on from it), and its targets are planned again.
export async function bringBack(from, exId, toDate, where) {
  const sets = S.data.sets.filter((s) => s.date === from && s.exerciseId === exId && s.carry && s.skipped && !C.isDone(s)).sort(C.setOrder);
  if (!sets.length) return 0;
  const ts = S.data.sets.filter((s) => s.date === toDate).map((s) => s.t || 0);
  const lo = ts.length ? Math.min(...ts) : Date.now(), hi = ts.length ? Math.max(...ts) : Date.now();
  await S.putMany('sets', sets.map((s, i) => ({ ...s, date: toDate, skipped: undefined, carry: undefined, movedFrom: from, t: where === 'start' ? lo - sets.length + i : hi + 1 + i })));
  const ord = S.get('notes', 'ord|' + toDate)?.order;
  if (ord?.length) {
    const rest = ord.filter((x) => x !== exId);
    await S.put('notes', { id: 'ord|' + toDate, order: where === 'start' ? [exId, ...rest] : [...rest, exId] });
  }
  await replanExercise(toDate, exId);
  // re-planned sets are new records: mark them as brought in from that day too
  const slot = new Set(sets.map((s) => `${s.run}|${s.wk}|${s.dy}|${s.item}`));
  const fresh = S.data.sets.filter((s) => s.date === toDate && !s.movedFrom && slot.has(`${s.run}|${s.wk}|${s.dy}|${s.item}`));
  if (fresh.length) await S.putMany('sets', fresh.map((s) => ({ ...s, movedFrom: from })));
  return sets.length;
}
// Don't make it up after all: the sets stay skipped on their day.
export async function dropCarry(from, exId) {
  const sets = S.data.sets.filter((s) => s.date === from && s.exerciseId === exId && s.carry);
  await S.putMany('sets', sets.map((s) => ({ ...s, carry: undefined })));
}
// Exercises from this day moved to a later day: [{exId, to, done}]
export function movedOut(date) {
  const m = new Map();
  for (const s of S.data.sets) if (s.movedFrom === date) { const g = m.get(s.exerciseId) || { exId: s.exerciseId, to: s.date, done: false }; g.done ||= C.isDone(s); m.set(s.exerciseId, g); }
  return [...m.values()];
}

// ---------- rest days ----------
// A rest day has nothing logged on it and is one you marked, one the plan rests on after a workout, or a past
// day that ended with nothing logged (unless you said it wasn't one). The day arrows step over rest days.
export function isRestDay(date) {
  if (S.data.sets.some((s) => s.date === date && C.isDone(s))) return false;
  const v = S.settings.restDays?.[date];
  if (v === 1) return true;
  if (v === 0) return false;
  if (date >= C.isoDate(new Date())) return planRests().has(date);
  return date > firstLogged(); // not the days before you started logging
}
let firstMemo = { n: -1, d: '' };
function firstLogged() {
  if (firstMemo.n !== S.data.sets.length) {
    let d = '9999';
    for (const s of S.data.sets) if (s.date < d && C.isDone(s)) d = s.date;
    firstMemo = { n: S.data.sets.length, d };
  }
  return firstMemo.d;
}
export const autoRest = (date) => S.settings.restDays?.[date] !== 1 && isRestDay(date);
export async function setRestDay(date, on) {
  const r = { ...(S.settings.restDays || {}) };
  if (on) r[date] = 1;
  else if (date < C.isoDate(new Date()) || planRests().has(date)) r[date] = 0; // keep it from counting as rest again
  else delete r[date];
  await S.saveSettings({ restDays: r });
}
// The next day in a direction, stepping over rest days but never past today or tomorrow.
export function stepDay(from, dir, todayIso) {
  const keep = new Set([todayIso, C.addDays(todayIso, 1)]);
  let d = from;
  for (let i = 0; i < 400; i++) {
    d = C.addDays(d, dir);
    if (keep.has(d) || !isRestDay(d)) return d;
  }
  return C.addDays(from, dir);
}

// ---------- the coming days ----------
// The plan is built out by hand (buildPlan) and kept on the run: sched = [{ wk, dy, d, r }], a program day, the
// date it was given and how many days you rest after it. Rest belongs to the workout, not the weekday: do a
// workout late or early and its rest days and everything joined on behind it move along.
// Works out where each one really lands from today on. A day you've set up keeps its session; days with other
// sets or a rest day you marked are stepped over; days left empty between two builds take up a delay.
function plotted(p, sched = p?.run?.sched || []) {
  if (!sched.length) return [];
  const t = C.isoDate(new Date());
  const m = sessions(p);
  const skipped = new Set(p.run.skipped || []);
  const blocked = new Set(S.data.sets.filter((s) => s.date >= t && (C.isDone(s) || s.run !== p.run.id)).map((s) => s.date));
  for (const [d, v] of Object.entries(S.settings.restDays || {})) if (v === 1) blocked.add(d);
  for (const g of pinnedOf(m, t)) blocked.add(g.date);
  const out = [];
  let prev = null, prevD = '', latest = '';
  for (const e of sched) {
    const k = key(e.wk, e.dy);
    if (skipped.has(k)) continue;
    const g = m.get(k);
    const done = sessionDone(g);
    let d;
    if (done || (g && g.date >= t)) d = g.date;
    else {
      const chain = prev ? C.addDays(prevD, 1 + prev.r) : '';
      const joined = prev && e.d === C.addDays(prev.d, 1 + prev.r);
      d = joined ? chain : e.d > chain ? e.d : chain;
      if (d <= latest) d = C.addDays(latest, 1);
      if (d < t) d = t;
      while (blocked.has(d)) d = C.addDays(d, 1);
      latest = d;
    }
    out.push({ ...e, d, done });
    prev = e; prevD = d;
  }
  return out;
}
const pinnedOf = (m, t) => [...m.values()].filter((g) => !sessionDone(g) && g.date >= t);
const settled = (p) => plotted(p).map(({ wk, dy, d, r }) => ({ wk, dy, d, r }));
const endOf = (list) => list.reduce((a, e) => (C.addDays(e.d, e.r) > a ? C.addDays(e.d, e.r) : a), '');

// The days the plan rests on: after each workout, as many as it was given.
function planRests() {
  const out = new Set();
  const list = plotted(active());
  for (const e of list) for (let i = 1; i <= e.r; i++) out.add(C.addDays(e.d, i));
  for (const e of list) out.delete(e.d);
  return out;
}
// Program days that land on the coming dates, in date order: Map date → { wk, dy, setUp }.
export function forecast(until) {
  const p = active();
  if (!p) return new Map();
  const t = C.isoDate(new Date());
  const m = sessions(p);
  const rows = plotted(p).filter((e) => !e.done && !sessionDone(m.get(key(e.wk, e.dy)))).map((e) => [e.d, { wk: e.wk, dy: e.dy, setUp: false }]);
  for (const g of pinnedOf(m, t)) rows.push([g.date, { wk: g.wk, dy: g.dy, setUp: true }]);
  return new Map(rows.filter(([d]) => d <= until).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
}
// The next n program days that aren't done, skipped, set up or on the plan yet.
function unplanned(p, n) {
  const m = sessions(p);
  const taken = new Set([...(p.run.skipped || []), ...(p.run.sched || []).map((e) => key(e.wk, e.dy))]);
  for (const g of pinnedOf(m, C.isoDate(new Date()))) taken.add(key(g.wk, g.dy));
  const out = [];
  const maxW = p.weeks > 0 ? p.weeks : 5000;
  for (let wk = 1; wk <= maxW && out.length < n; wk++) {
    for (let dy = 0; dy < p.days.length && out.length < n; dy++) {
      const k = key(wk, dy);
      if (!taken.has(k) && !sessionDone(m.get(k))) out.push({ wk, dy });
    }
  }
  return out;
}
export const nextUnplanned = () => { const p = active(); return p ? unplanned(p, 1)[0] || null : null; };
export const planEnd = () => endOf(plotted(active()).filter((e) => !e.done));

// Rest days after each program day: what you set last time, else what you've been doing in this run (the usual
// gap after each day), else rest spread so once through the program takes 7 days.
export function restPattern(p) {
  const nd = p.days.length;
  if (p.restAfter?.length === nd) return [...p.restAfter];
  const done = [...sessions(p).values()].filter(sessionDone).sort((a, b) => (a.date < b.date ? -1 : 1));
  const gaps = p.days.map(() => []);
  done.forEach((g, i) => {
    const n = done[i + 1];
    if (n && gaps[g.dy]) gaps[g.dy].push(Math.max(0, Math.round((C.parseIso(n.date) - C.parseIso(g.date)) / 864e5) - 1));
  });
  if (gaps.every((x) => x.length)) return gaps.map((x) => Math.min(3, x.sort((a, b) => a - b)[(x.length - 1) >> 1]));
  const spare = Math.max(0, 7 - nd);
  return p.days.map((_, i) => Math.floor(((i + 1) * spare) / nd) - Math.floor((i * spare) / nd));
}
// Adds the next workouts to the plan: `weeks` times through the program, each followed by its rest days.
// Starts the day after `after`, or after what's already planned (with its rest days) if that's later. The last
// workout you did, or one you've set up, still gets its rest first. planOut works it out without saving.
export function planOut(weeks, restAfter, after) {
  const p = active();
  const t = C.isoDate(new Date());
  const list = settled(p);
  const have = new Set(list.map((e) => key(e.wk, e.dy)));
  const loose = [...sessions(p).values()].filter((g) => !have.has(key(g.wk, g.dy)) && (sessionDone(g) || g.date >= t)).sort((a, b) => (a.date < b.date ? -1 : 1));
  const lastDone = loose.filter(sessionDone).pop();
  for (const g of loose) if (!sessionDone(g) || (g === lastDone && !list.some((e) => e.d > g.date))) list.push({ wk: g.wk, dy: g.dy, d: g.date, r: restAfter[g.dy] || 0 });
  list.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  const end = endOf(list);
  let d = [t, after ? C.addDays(after, 1) : '', end ? C.addDays(end, 1) : ''].sort().pop();
  const n = weeks * p.days.length;
  const more = unplanned(p, n + 1);
  const added = more.slice(0, n).map((x) => { const e = { ...x, d, r: restAfter[x.dy] || 0 }; d = C.addDays(d, 1 + e.r); return e; });
  const sched = plotted(p, [...list, ...added]).map(({ wk, dy, d: at, r }) => ({ wk, dy, d: at, r }));
  const fresh = added.length ? sched.slice(-added.length) : [];
  return { sched, workouts: fresh.length, from: fresh[0]?.d || '', last: fresh[fresh.length - 1]?.d || '', nRest: fresh.reduce((a, e) => a + e.r, 0), ends: more.length <= n };
}
async function setSched(runId, sched) {
  const p = S.data.programs.find((x) => x.run?.id === runId);
  if (p) await S.put('programs', { ...p, run: { ...p.run, sched } });
}
// Both return an undo function.
export async function buildPlan(weeks, restAfter, after) {
  const p = active();
  const before = p.run.sched || [];
  const { sched } = planOut(weeks, restAfter, after);
  await S.put('programs', { ...p, restAfter, run: { ...p.run, sched } });
  return () => setSched(p.run.id, before);
}
// Empties the coming days again, marked rest days too; workouts already set up stay.
export async function clearPlan() {
  const undo = snapshot();
  const { run } = active();
  const t = C.isoDate(new Date());
  await S.saveSettings({ restDays: Object.fromEntries(Object.entries(S.settings.restDays || {}).filter(([d]) => d < t)) });
  await setSched(run.id, []);
  await settleCuts();
  return undo;
}
// Keeps the run's plan and the rest days as they are now, to put back later.
function snapshot() {
  const rest = { ...(S.settings.restDays || {}) };
  const run = active()?.run;
  return async () => {
    await S.saveSettings({ restDays: rest });
    const p = run && S.data.programs.find((x) => x.run?.id === run.id);
    if (p) await S.put('programs', { ...p, run: { ...p.run, sched: run.sched, skipped: run.skipped, cut: run.cut } });
  };
}
// Workouts deleted from the calendar (run.cut) count as skipped only while a later one is still planned, set up
// or done, so the program goes on past them. With nothing after them they're simply not planned any more.
async function settleCuts() {
  const p = active();
  if (!p?.run.cut?.length) return;
  const nth = (e) => e.wk * 100 + e.dy;
  const off = new Set([...(p.run.skipped || []), ...p.run.cut]);
  const live = [...(p.run.sched || []), ...sessions(p).values()].filter((e) => !off.has(key(e.wk, e.dy)));
  const last = Math.max(0, ...live.map(nth));
  const skips = p.run.cut.filter((k) => { const [wk, dy] = k.split('|').map(Number); return nth({ wk, dy }) < last; });
  const kept = (p.run.skipped || []).filter((k) => !p.run.cut.includes(k));
  await S.put('programs', { ...p, run: { ...p.run, skipped: [...kept, ...skips] } });
}
// Takes whatever is planned on a day off the calendar: its workout with the sets not logged yet, or its rest.
// Nothing else moves. Returns an undo function.
export async function deletePlanned(date) {
  const back = snapshot();
  const p = active();
  const f = p && forecast(date).get(date);
  const sets = S.data.sets.filter((s) => s.date === date && !C.isDone(s));
  const notes = ['ord|', 'ss|'].map((k) => S.get('notes', k + date)).filter((n) => n && sets.length);
  if (isRestDay(date)) await setRestDay(date, false);
  if (sets.length) await S.delMany('sets', sets.map((s) => s.id));
  if (notes.length) await S.delMany('notes', notes.map((n) => n.id));
  if (f) {
    const k = key(f.wk, f.dy);
    await S.put('programs', { ...p, run: { ...p.run, sched: settled(p).filter((e) => key(e.wk, e.dy) !== k), cut: [...new Set([...(p.run.cut || []), k])] } });
    await settleCuts();
  }
  return async () => { await S.putMany('sets', sets); await S.putMany('notes', notes); await back(); };
}
// The Rest button: a coming workout moves a day later to make room, a rest day with workouts after it is filled
// by them, and any other day is just marked or unmarked. Returns an undo function.
export async function toggleRest(date) {
  const coming = date >= C.isoDate(new Date());
  const on = isRestDay(date);
  const fc = forecast(C.addDays(date, 366));
  if (coming && !on && (fc.has(date) || S.data.sets.some((s) => s.date === date))) return shiftPlan(date, 1);
  if (coming && on && [...fc.keys()].some((d) => d > date)) return shiftPlan(date, -1);
  const undo = snapshot();
  await setRestDay(date, !on);
  return undo;
}

// Push the plan back n days from a date (those days become rest days, everything from there moves n days
// later), or pull it in (n = -1, -2…: that many rest days are filled by what came after them).
// Only today and later move; logged sets never move; anything that would make that happen is refused.
// Moves planned sets, rest days and that day's notes together. Returns an undo function.
const dateKeyed = (id) => {
  let m = /^(\d{4}-\d{2}-\d{2})$/.exec(id); if (m) return [m[1], (d) => d];
  m = /^(w|ord|ss|fb)\|(\d{4}-\d{2}-\d{2})$/.exec(id); if (m) return [m[2], (d) => `${m[1]}|${d}`];
  m = /^(\d{4}-\d{2}-\d{2})\|(.+)$/.exec(id); if (m) return [m[1], (d) => `${d}|${m[2]}`];
  return null;
};
// How many rest days in a row start on this date: as far as the plan can be pulled in.
export function restRun(from) {
  let n = 0;
  const plan = planRests();
  const rest = (d) => { const v = S.settings.restDays?.[d]; return v === 1 || (v !== 0 && plan.has(d)); };
  while (n < 60 && rest(C.addDays(from, n)) && !S.data.sets.some((s) => s.date === C.addDays(from, n))) n++;
  return n;
}
export function shiftCheck(from, n) {
  const t = C.isoDate(new Date());
  if (from < t) return 'Only today and later days can move.';
  if (S.data.sets.some((s) => s.date >= from && C.isDone(s))) return S.data.sets.some((s) => s.date === from && C.isDone(s)) ? 'This day has logged sets. Pick the next day instead.' : 'A later day has logged sets, so the plan can\'t move past it.';
  if (n < 0) {
    if (S.data.sets.some((s) => s.date === from)) return 'This day has sets on it. Only a rest day can be filled.';
    if (restRun(from) < -n) return 'Only a rest day can be filled.';
  }
  return '';
}
export async function shiftPlan(from, n) {
  const why = shiftCheck(from, n);
  if (why) throw new Error(why);
  const first = n > 0 ? from : C.addDays(from, -n); // the first day that moves
  const moves = (d) => d >= first;
  const sets = S.data.sets.filter((s) => moves(s.date));
  const notes = S.data.notes.map((x) => [x, dateKeyed(x.id)]).filter(([, k]) => k && moves(k[0]));
  const restBefore = { ...(S.settings.restDays || {}) };
  const p = active();
  const schedBefore = p?.run.sched || [];
  const list = p ? settled(p) : [];
  const rest = {};
  for (const [d, v] of Object.entries(restBefore)) {
    if (!moves(d)) rest[d] = v;
    else if (v === 1) rest[C.addDays(d, n)] = 1;
  }
  // the days in between belong to the workout before them when they follow on from it, else they're marked
  const before = list.filter((e) => e.d < from).pop();
  const lead = before ? C.addDays(before.d, before.r) : '';
  if (n > 0) {
    if (before && from <= C.addDays(lead, 1)) before.r += n;
    else for (let i = 0; i < n; i++) rest[C.addDays(from, i)] = 1;
  } else {
    for (let d = from; d < first; d = C.addDays(d, 1)) { delete rest[d]; if (before && d <= lead) before.r--; }
  }
  for (const e of list) if (moves(e.d)) e.d = C.addDays(e.d, n);
  // notes: delete every old key first, then write the new ones (keys move into each other's places). A note
  // already on a filled rest day is kept with the one that lands on it.
  await S.delMany('notes', notes.map(([x]) => x.id));
  const moved = notes.map(([x, [d, mk]]) => ({ ...x, id: mk(C.addDays(d, n)) }));
  const under = moved.map((x) => S.get('notes', x.id)).filter(Boolean);
  await S.putMany('notes', moved.map((x) => { const u = S.get('notes', x.id); return u?.text && x.text ? { ...x, text: `${u.text}\n${x.text}` } : x; }));
  await S.putMany('sets', sets.map((s) => ({ ...s, date: C.addDays(s.date, n) })));
  await S.saveSettings({ restDays: rest });
  if (list.length) await setSched(p.run.id, list);
  return async () => {
    await S.delMany('notes', moved.map((x) => x.id));
    await S.putMany('notes', [...notes.map(([x]) => x), ...under]);
    const now = new Map(S.data.sets.map((s) => [s.id, s]));
    await S.putMany('sets', sets.filter((s) => now.has(s.id)).map((s) => ({ ...now.get(s.id), date: s.date })));
    await S.saveSettings({ restDays: restBefore });
    if (list.length) await setSched(p.run.id, schedBefore);
  };
}

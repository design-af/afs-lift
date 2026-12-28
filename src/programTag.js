// AFS Lift: copy / move workouts between days, and tag past workouts to program days.
// A set belongs to a program day through its tag: { prog, run, wk, dy, item, block }.
import * as S from './store.js';
import * as C from './calc.js';
import * as P from './programs.js';
import { fit } from './clock.js';

const TAG = ['prog', 'run', 'wk', 'dy', 'item', 'block', 'extra'];
export const untagged = (s) => { const o = { ...s }; for (const k of TAG) delete o[k]; return o; };
const onDate = (date) => S.data.sets.filter((s) => s.date === date).sort(C.setOrder);
const dayNotes = (date) => S.data.notes.filter((n) => n.id === date || n.id.startsWith(date + '|') || n.id.endsWith('|' + date));
const renote = (id, from, to) => (id === from ? to : id.startsWith(from + '|') ? to + id.slice(from.length) : id.slice(0, -from.length) + to);

// ---------- copy / move ----------
// Copy sets from one day to another (only the chosen exercises, all if none given). Copies to today or a
// later day come in as planned sets to tick off; copies to a past day come in as logged. Copies are not
// tied to a program day, so they don't count as doing that day twice.
export async function copyDay(from, to, exIds = null) {
  const src = onDate(from).filter((s) => !exIds || exIds.includes(s.exerciseId));
  const asPlan = to >= C.isoDate(new Date());
  const base = Date.now();
  const out = src.map((s, i) => {
    const o = untagged({ ...s, id: S.uid() + 'c' + i, date: to, t: base + i, note: '' });
    delete o.at; delete o.imported;
    if (asPlan) { o.done = false; o.tkg = s.kg; o.treps = s.reps; } else o.done = C.isDone(s);
    return o;
  });
  await S.putMany('sets', out);
  // keep supersets for the copied exercises
  const ss = P.supersets(from).map((g) => g.filter((id) => !exIds || exIds.includes(id))).filter((g) => g.length > 1);
  if (ss.length) await P.setSupersets(to, ss, true);
  return { sets: out.length, asPlan };
}

// Sets still to do on a day, by exercise (skipped ones aren't: you decided on those).
export const openOn = (date) => onDate(date).filter((s) => !C.isDone(s) && !s.skipped);
// Your last workout when some of it wasn't done: { date, sets }, for up to a week. Left alone once you say so.
export function leftOver(date) {
  let last = '';
  for (const s of S.data.sets) if (s.date < date && s.date > last && C.isDone(s)) last = s.date;
  if (!last || last < C.addDays(date, -7)) return null;
  const sets = openOn(last).filter((s) => !s.left);
  return sets.length ? { date: last, sets } : null;
}
export async function leaveOver(date) { await S.putMany('sets', openOn(date).map((s) => ({ ...s, left: true }))); }

// Move sets to another day. Moving the whole day also moves its notes and workout time, unless that time was
// spent on an earlier day than the one it goes to (see clock.js). Program tags move with the sets, so a program
// day moved to another date is still that program day.
// open: only the sets still to do. What's logged stays on its day, and the rest joins the end of the new one.
// Returns { sets, whole, undo }.
export async function moveDay(from, to, exIds = null, open = false) {
  const all = onDate(from);
  let src = (open ? openOn(from) : all).filter((s) => !exIds || exIds.includes(s.exerciseId));
  const whole = src.length === all.length;
  const ids = new Set(src.map((s) => s.exerciseId));
  const before = { sets: src, notes: [] }, made = [];
  const put = async (n) => { const was = S.get('notes', n.id); if (was) before.notes.push(was); else made.push(n.id); await S.put('notes', n); };
  const take = async (n, id) => {
    before.notes.push(n);
    const keep = n.id === 'w|' + from ? fit({ ...n, id }, to) : { ...n, id };
    if (!S.get('notes', id) && (id !== 'w|' + to || keep.start)) await put(keep);
    await S.del('notes', n.id);
  };
  let moved = src.map((s) => ({ ...s, date: to }));
  if (open) {
    const ord = S.get('notes', 'ord|' + from)?.order || [], place = (s) => { const i = ord.indexOf(s.exerciseId); return i < 0 ? ord.length : i; };
    src = [...src].sort((a, b) => place(a) - place(b) || C.setOrder(a, b));
    const t0 = Math.max(0, ...onDate(to).map((s) => s.t || 0)) || Date.now();
    moved = src.map(({ at, left, ...s }, i) => ({ ...s, date: to, t: t0 + 1 + i, ...(whole ? {} : { movedFrom: s.movedFrom || from }) }));
  }
  const ss = whole ? [] : P.supersets(from).map((g) => g.filter((id) => ids.has(id))).filter((g) => g.length > 1);
  await S.putMany('sets', moved);
  if (whole) for (const n of dayNotes(from)) await take(n, renote(n.id, from, to));
  else {
    // the note on an exercise ("date|exId") goes with it, unless some of its sets stay
    for (const n of dayNotes(from)) {
      const id = n.id.slice(from.length + 1);
      if (n.id === `${from}|${id}` && ids.has(id) && !onDate(from).some((s) => s.exerciseId === id)) await take(n, renote(n.id, from, to));
    }
    if (ss.length) await put({ id: 'ss|' + to, groups: [...P.supersets(to), ...ss] });
  }
  const undo = async () => {
    await S.putMany('sets', before.sets);
    for (const id of made) if (S.get('notes', id)) await S.del('notes', id);
    await S.putMany('notes', before.notes);
  };
  return { sets: src.length, whole, undo };
}

// Past days with logged sets, newest first: [{ date, sets, exIds }].
export function workoutDays(before, limit = 120) {
  const m = new Map();
  for (const s of S.data.sets) {
    if (before && s.date >= before) continue;
    if (!C.isDone(s)) continue;
    if (!m.has(s.date)) m.set(s.date, { date: s.date, sets: 0, exIds: [] });
    const g = m.get(s.date); g.sets++;
    if (!g.exIds.includes(s.exerciseId)) g.exIds.push(s.exerciseId);
  }
  return [...m.values()].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, limit);
}

// ---------- tagging to a program day ----------
const exFor = (p, item) => (p.run?.swaps || {})[item.id] || item.exerciseId;

// How well a day's exercises match each program day: [{ dy, hits, of }], best first.
export function dayMatches(p, date, wk = 1) {
  const ids = new Set(onDate(date).filter(C.isDone).map((s) => s.exerciseId));
  return p.days.map((d, dy) => {
    const items = P.itemsFor(p, dy, wk);
    return { dy, hits: items.filter((it) => ids.has(exFor(p, it))).length, of: items.length };
  }).sort((a, b) => b.hits - a.hits || a.dy - b.dy);
}

// The sets already filling a program day in this run (on any date).
export const slotSets = (p, wk, dy) => P.runSets(p).filter((s) => s.wk === wk && s.dy === dy);

// Tag one day's sets as program day (wk, dy). Starts the program at that date if it isn't running, and
// moves the run's start back if the day is earlier. Another date already filling that program day loses
// the tag (its unlogged planned sets are removed). Exercises not in the program day are tagged as extras
// (no program item), so the day still counts. Returns { linked, extra, run }.
export async function tagDay(p0, date, wk, dy) {
  let p = p0;
  if (!p.run || p.run.ended) {
    const other = P.active();
    if (other && other.id !== p.id) await P.endRun(other, date);
    await P.startRun(p, date);
    p = S.get('programs', p.id);
  } else if (date < p.run.start) {
    await S.put('programs', { ...p, run: { ...p.run, start: date } });
    p = S.get('programs', p.id);
  }
  // free the program day if another date has it
  const prev = slotSets(p, wk, dy).filter((s) => s.date !== date);
  const drop = prev.filter((s) => !C.isDone(s)).map((s) => s.id);
  if (drop.length) await S.delMany('sets', drop);
  const keep = prev.filter(C.isDone).map(untagged);
  if (keep.length) await S.putMany('sets', keep);
  // clear any old tag on this date, then link each exercise to its program item and blocks
  const sets = onDate(date).map(untagged);
  const out = [];
  let linked = 0;
  const used = new Set();
  for (const item0 of P.itemsFor(p, dy, wk)) {
    const item = P.itemAt(item0, wk);
    const exId = exFor(p, item);
    const ramp = C.likelyWarmups(sets.filter((s) => s.exerciseId === exId && !used.has(s.id) && C.isImported(s)));
    const mine = sets.filter((s) => s.exerciseId === exId && !used.has(s.id)).map((s) => (ramp.has(s.id) ? { ...s, kind: 'warm' } : s)).sort(C.setOrder);
    if (!mine.length) continue;
    linked++;
    const blocks = P.blocksOf(item).map((b) => P.blockAt(b, wk));
    let bi = 0, n = 0;
    for (const s of mine) {
      used.add(s.id);
      const tag = { prog: p.id, run: p.run.id, wk, dy, item: item.id };
      if (s.kind !== 'warm' && blocks.length) {
        while (bi < blocks.length - 1 && n >= (blocks[bi].sets || 1)) { bi++; n = 0; }
        tag.block = blocks[bi].id; n++;
      }
      out.push({ ...s, ...tag });
    }
  }
  // exercises that aren't part of the program day still belong to that day's workout, as extras
  const rest = sets.filter((s) => !used.has(s.id));
  const extra = new Set(rest.map((s) => s.exerciseId)).size;
  await S.putMany('sets', [...out, ...rest.map((s) => ({ ...s, prog: p.id, run: p.run.id, wk, dy, extra: true }))]);
  return { linked, extra, run: p.run.id };
}

// Remove the program tag from a day's sets.
export async function untagDay(date) {
  const sets = onDate(date).filter((s) => s.prog);
  await S.putMany('sets', sets.map(untagged));
  return sets.length;
}

// Suggest program days for a run of past workouts, in order: walk the program from week 1 (or the slot
// after the last tagged one) and give each workout the next day whose exercises match; a workout that
// matches nothing is left out. dates: ascending. Returns [{ date, wk, dy, hits, of }] (wk null = no match).
export function suggestSequence(p, dates) {
  const nd = p.days.length;
  const filled = new Set(p.run && !p.run.ended ? P.runSets(p).filter(C.isDone).filter((s) => !dates.includes(s.date)).map((s) => P.key(s.wk, s.dy)) : []);
  let w = 1, d = 0;
  const advance = () => { d++; if (d >= nd) { d = 0; w++; } };
  const out = [];
  for (const date of dates) {
    while (filled.has(P.key(w, d))) advance();
    const m = dayMatches(p, date, w);
    const best = m[0];
    if (!best || best.hits === 0) { out.push({ date, wk: null, dy: null, hits: 0, of: 0 }); continue; }
    // stay in order when the expected day matches about as well as the best; otherwise take the best
    const here = m.find((x) => x.dy === d);
    let pick = here && here.hits > 0 && here.hits * 2 >= best.hits ? here : best;
    let wk = w;
    if (pick.dy < d) wk = w + 1; // jumped back to an earlier day: that's next week's
    while (filled.has(P.key(wk, pick.dy))) wk++;
    if (p.weeks > 0 && wk > p.weeks) { out.push({ date, wk: null, dy: null, hits: 0, of: 0 }); continue; }
    out.push({ date, wk, dy: pick.dy, hits: pick.hits, of: pick.of });
    filled.add(P.key(wk, pick.dy));
    w = wk; d = pick.dy; advance();
  }
  return out;
}

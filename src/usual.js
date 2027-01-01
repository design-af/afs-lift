// AFS Lift: how long a program day takes you, from your own logged workouts.
import * as S from './store.js';
import * as C from './calc.js';
import * as P from './programs.js';
import { workoutWindow } from './calories.js';

const LAST = 10; // the most recent ones: a program changes, and so does your pace
// A workout's minutes, or null when its length isn't known: still going, no clock, or a past day filled in
// later. A clock left running stops counting 30 minutes after the last set.
export function tookMins(date, sets = S.data.sets.filter((s) => s.date === date)) {
  const w = workoutWindow(date);
  if (!w || w.live) return null;
  const ats = sets.filter((s) => C.isDone(s) && s.at >= w.start && s.at <= w.end).map((s) => s.at);
  const mins = ats.length ? Math.min(w.mins, (Math.max(...ats) - w.start) / 60000 + 30) : w.mins;
  return mins >= 10 && mins <= 300 ? mins : null;
}
// The working sets a program day asks for in a week.
export const planSets = (p, dy, wk) => P.itemsFor(p, dy, wk).reduce((a, it) =>
  a + P.blocksOf(P.itemAt(it, wk)).filter((b) => P.activeIn(b, wk)).reduce((n, b) => n + (P.blockAt(b, wk).sets || 1), 0), 0);

// { mins, n, day } for a program day: the average of its last workouts, from any run of the program. `day` is
// false when it has none yet and the average is over your latest workouts of any kind. Null without any.
// A workout you skipped something in counts for the whole day, at the pace you went: 14 of its 16 sets in 70
// minutes is 80. Under half the sets (cut short, or mostly moved to another day) isn't enough to go by.
export function usualTime(p, dy, before) {
  const by = new Map();
  for (const s of S.data.sets) {
    if (!(s.date < before) || !C.isWork(s)) continue;
    const g = by.get(s.date) || { sets: 0, tags: new Map() };
    g.sets++;
    if (s.prog) { const k = `${s.prog}|${s.dy}|${s.wk}`, x = g.tags.get(k) || { prog: s.prog, dy: s.dy, wk: s.wk, n: 0 }; x.n++; g.tags.set(k, x); }
    by.set(s.date, g);
  }
  // the program day it mostly was
  for (const g of by.values()) { const top = [...g.tags.values()].sort((a, b) => b.n - a.n)[0]; g.tag = top?.n > g.sets / 2 ? top : null; }
  const avg = (list, day) => {
    const mid = list.map(([, g]) => g.sets).sort((a, b) => a - b)[list.length >> 1];
    const got = [];
    for (const [date, g] of list.sort((a, b) => (a[0] < b[0] ? 1 : -1))) {
      const prog = g.tag && S.get('programs', g.tag.prog), plan = prog ? planSets(prog, g.tag.dy, g.tag.wk) : 0;
      if (g.sets < (plan || mid) / 2) continue;
      const m = tookMins(date);
      if (m) got.push(m * Math.max(1, plan / g.sets));
      if (got.length === LAST) break;
    }
    return got.length ? { mins: Math.round(got.reduce((a, m) => a + m, 0) / got.length), n: got.length, day } : null;
  };
  const all = [...by];
  return avg(all.filter(([, g]) => g.tag?.prog === p.id && g.tag.dy === dy), true) || avg(all, false);
}

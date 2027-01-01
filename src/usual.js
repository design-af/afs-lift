// AFS Lift: how long a program day takes you, from your own logged workouts.
import * as S from './store.js';
import * as C from './calc.js';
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
// { mins, n, day } for a program day: the average of its last workouts, from any run of the program. `day` is
// false when it has none yet and the average is over your latest workouts of any kind. Null without any.
// Workouts with under half the usual sets (cut short, or mostly moved to another day) don't count.
export function usualTime(p, dy, before) {
  const by = new Map();
  for (const s of S.data.sets) {
    if (!(s.date < before) || !C.isDone(s) || !C.isWork(s)) continue;
    const g = by.get(s.date) || { sets: 0, mine: 0 };
    g.sets++; if (s.prog === p.id && s.dy === dy) g.mine++;
    by.set(s.date, g);
  }
  const avg = (list, day) => {
    const mid = list.map(([, g]) => g.sets).sort((a, b) => a - b)[list.length >> 1];
    const got = [];
    for (const [date, g] of list.sort((a, b) => (a[0] < b[0] ? 1 : -1))) {
      if (g.sets < mid / 2) continue;
      const m = tookMins(date);
      if (m) got.push(m);
      if (got.length === LAST) break;
    }
    return got.length ? { mins: Math.round(got.reduce((a, m) => a + m, 0) / got.length), n: got.length, day } : null;
  };
  const all = [...by];
  return avg(all.filter(([, g]) => g.mine > g.sets / 2), true) || avg(all, false);
}

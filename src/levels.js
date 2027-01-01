// AFS Lift: lifts that sit far above or below your usual strength level, and the logging slip that would explain
// it. A standard counts weight one way (one dumbbell, the bar included), and a log may count it another. No UI here.
//
// A row is one lift against its standard: { id, e1 (the 1RM as you log it, kg), per, off (what it's worth to the
// standard: (e1 + off) / per), ratio (that against the standard, 1 = the standard's advanced mark), days, last }.
import * as C from './calc.js';

export const FAR = 1.5;  // times your usual level, either way. On real training this left out every lift that was simply good or behind.
const CLOSE = 1.35;      // a slip has to bring it at least this near to be suggested
const MIN_DAYS = 3, RECENT = 90, ENOUGH = 8;
const away = (f) => Math.abs(Math.log(f));

// Your usual level: the middle ratio over lifts you really do. 0 when there are too few to say.
export function usual(rows) {
  const l = rows.filter((r) => r.ratio > 0 && r.days >= MIN_DAYS).map((r) => r.ratio).sort((a, b) => a - b), m = l.length >> 1;
  return l.length < ENOUGH ? 0 : l.length % 2 ? l[m] : Math.sqrt(l[m - 1] * l[m]);
}
// The rows to ask about, each with f (times your usual level), want (the 1RM your other lifts point to) and how
// (the likeliest slip, or null), the furthest off first.
export function outliers(rows, today) {
  const mid = usual(rows);
  if (!mid) return [];
  return rows.filter((r) => r.asked > 0 && r.days >= MIN_DAYS && r.last >= C.addDays(today, -RECENT)).map((r) => {
    const f = r.asked / mid;
    return { ...r, f, want: (r.e1 + r.off) / f - r.off };
  }).filter((r) => away(r.f) >= Math.log(FAR) - 1e-9 && !(r.ok > 0 && r.ok > 1 === r.f > 1 && away(r.f) < away(r.ok) + Math.log(1.25)))
    .map((r) => ({ ...r, how: slip(r) })).sort((a, b) => away(b.f) - away(a.f));
}
// What each lift could have wrong, by its equipment: [key, per, off]. Only the one that fits best, when it does.
//   kind and log: how it's loaded and logged (see loading.js); how: 'db' = the standard is for one dumbbell; one: done a side at a time;
//   bar: the empty bar, kg; second: the next best day's 1RM; typed: the 1RM is one you typed in; logged: from your sets
export function slip(r) {
  const as = (per, off = 0) => r.f * ((r.e1 + off) / per) / ((r.e1 + r.off) / r.per), high = r.f > 1;
  if (high && r.typed) return { key: 'typed' };
  if (high && r.second > 0 && r.e1 / r.second >= 1.35 && away((r.f * r.second) / r.e1) < away(r.f)) return { key: 'set' };
  const list = [];
  if (r.how === 'db') list.push(high ? ['both', 2, 0] : ['one', 1, 0]);
  else if (r.kind === 'stack2') list.push(high ? ['stacks', 1, 0] : ['stack', 0.5, 0]);
  else if (r.kind === 'stack1') { if (high !== (r.log === 'total')) list.push(high ? ['pin', r.per * 2, 0] : ['arm', r.per / 2, 0]); }
  else if (high) { if (!r.one && r.kind !== 'barbell') list.push(['sides', 2, 0]); }
  else if (r.kind === 'barbell') list.push(['bar', 1, r.bar], ['side', 0.5, r.bar / 2]);
  else if (r.kind === 'plates') list.push(['plates', 0.5, 0]);
  const best = list.filter(([, per, off]) => per !== r.per || off !== r.off).map(([key, per, off]) => ({ key, per, off, f: as(per, off) })).sort((a, b) => away(a.f) - away(b.f))[0];
  return best && away(best.f) <= Math.log(CLOSE) && away(best.f) < away(r.f) ? best : null;
}

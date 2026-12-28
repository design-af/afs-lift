// AFS Lift: a workout's clock, the "w|date" record: start, end, pausedMs (total), pausedAt (while paused).
// It only counts time from its own day. Sets and records brought over from an earlier day keep the time they
// were made, and that time isn't today's workout.
import * as S from './store.js';
import * as C from './calc.js';

const today = () => C.isoDate(new Date());
export const dayStart = (date) => C.parseIso(date).getTime();

// When a day's logged sets were ticked: on the day itself (to 3 am after it), else later (a past day filled in).
// Never earlier: those were done on the day they were moved from.
export function ticks(date, sets = S.data.sets.filter((s) => s.date === date)) {
  const from = dayStart(date), ats = sets.filter((s) => C.isDone(s) && s.at > 1e12 && s.at >= from).map((s) => s.at);
  const own = ats.filter((t) => t < from + 27 * 3600e3);
  return own.length ? own : ats;
}

// A record as it counts for a date. One that began before the day is another day's clock and is left out, except
// in a past workout whose date was corrected afterwards: all of it lies before, and it's still how long it took.
export function fit(rec, date) {
  const from = dayStart(date);
  if (!rec?.start || rec.start >= from || (date < today() && rec.end && rec.end < from)) return rec;
  const { start, end, pausedMs, pausedAt, watch, ...rest } = rec;
  const own = end >= from ? ticks(date) : [];
  return own.length ? { ...rest, start: Math.min(...own) - 120000, end } : rest;
}
export const clockOf = (date) => { const r = S.get('notes', 'w|' + date); return r && fit(r, date); };

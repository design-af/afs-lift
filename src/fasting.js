// AFS Lift: the rolling fast. There's no fixed clock schedule: a fast counts from the last food you logged, the
// eating window opens once it's as long as you set, and it stays open for the rest of 24 hours from the first bite.
// settings.fast: { on, hours, min (calories under this don't end a fast), aim (ms: when you want the window after
//   this one to open; it decides when to stop eating), notifyOpen, notifyClose }
// settings.fastMarks: [ms], times you ate without logging it.
// All times here are epoch ms, so windows past midnight and clock changes need no special care.
import * as S from './store.js';
import * as C from './calc.js';
import * as F from './food.js';

export const HOUR = 36e5;
export const LENGTHS = [12, 13, 14, 16, 18, 20];
// Longer than this with nothing logged says more about the log than about eating, so it isn't called a fast.
export const UNKNOWN_H = 30;
// Food after the window closed is that window running late while it's still the same waking day; later than this
// after the first bite, and with a real break before it, it's the next day's window opening early.
const DAY_H = 16, BREAK_H = 4;

export const cfg = () => ({ on: false, hours: 16, min: 25, aim: 0, notifyOpen: false, notifyClose: false, ...(S.settings.fast || {}) });
export const save = (patch) => S.saveSettings({ fast: { ...cfg(), ...patch } });
export const stamp = (date, min) => { const d = C.parseIso(date); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, min).getTime(); };
export const dateOf = (t) => C.isoDate(new Date(t));
export const minOf = (t) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };

// what was had together, over the calorie limit: [ms], oldest first. rows: [{ t, kcal }]
const sittings = (rows, min) => {
  const by = new Map();
  for (const r of rows) by.set(r.t, (by.get(r.t) || 0) + r.kcal);
  return [...by].filter(([, k]) => k >= min).map(([t]) => t).sort((a, b) => a - b);
};
// times you ate from a day on: food, supplements with calories, and what you said you had
export function meals(from, now = Date.now()) {
  const c = cfg(), rows = [];
  for (const e of S.data.foodlog) if (!e.plan && e.date >= from) rows.push({ t: stamp(e.date, e.min), kcal: F.nutrition(e).kcal });
  for (const l of S.data.supplog) if (l.date >= from) rows.push({ t: stamp(l.date, l.min), kcal: l.n?.kcal || 0 });
  for (const t of S.settings.fastMarks || []) if (dateOf(t) >= from) rows.push({ t, kcal: Infinity });
  return sittings(rows, c.min).filter((t) => t <= now);
}
// Eating windows: { first, last, fast } with the hours fasted before each (null when that isn't known).
export function group(times, hours) {
  const out = [];
  for (const t of times) {
    const w = out.at(-1), gap = w ? (t - w.last) / HOUR : null;
    if (!w || gap >= hours || (gap >= BREAK_H && t > w.first + Math.max(DAY_H, 24 - hours) * HOUR)) out.push({ first: t, last: t, fast: gap != null && gap <= UNKNOWN_H ? gap : null });
    else w.last = t;
  }
  return out;
}
// When a window that opened at `open` closes: 24 hours less the fast later, or early or late enough for `aim`.
const aimed = (open, c) => c.aim >= open + (c.hours + 1) * HOUR && c.aim <= open + 40 * HOUR;
const closeOf = (open, c) => (aimed(open, c) ? c.aim - c.hours * HOUR : open + (24 - c.hours) * HOUR);

// Now: { state, first, last, since (hours), opens, closes }
//   none   nothing to count from   · stale  nothing logged for too long to say
//   open   in an eating window     · fast   fasting   · ready  fasted long enough, eat when you like
export function status(now = Date.now()) {
  const c = cfg(), w = group(meals(C.addDays(dateOf(now), -4), now), c.hours).at(-1);
  if (!w) return { state: 'none' };
  const since = (now - w.last) / HOUR, opens = w.last + c.hours * HOUR, closes = closeOf(w.first, c);
  // "That's all" on the day the last food was logged ends the window there
  const over = now >= closes || S.settings.foodDays?.[dateOf(w.last)] === 'full';
  return { ...w, since, opens, closes, state: since > UNKNOWN_H ? 'stale' : now >= opens ? 'ready' : over ? 'fast' : 'open' };
}

const planned = (from) => {
  const by = new Map();
  for (const e of S.data.foodlog) if (e.plan && e.date >= dateOf(from)) { const t = stamp(e.date, e.min), x = by.get(t) || { t, kcal: 0, ids: [] }; x.kcal += F.nutrition(e).kcal; x.ids.push(e.id); by.set(t, x); }
  return [...by.values()].filter((x) => x.t > from && x.kcal >= cfg().min).sort((a, b) => a.t - b.t);
};
// The windows ahead, the current one first: { open, close, now, ready, out }. Each one assumes you eat until the one
// before closes, so a real last bite before that brings them forward.
//   out: planned foods that fall in the fast around the window: [{ t, ids, to }], to = the nearest time that fits
export function ahead(n = 7, now = Date.now()) {
  const c = cfg(), st = status(now);
  if (st.state === 'none' || st.state === 'stale') return [];
  const plan = planned(now), out = [];
  let open = st.state === 'open' ? st.first : st.state === 'ready' ? now : st.opens, from = now;
  for (let i = 0; i < n; i++) {
    const close = closeOf(open, c), next = close + c.hours * HOUR;
    // a food in a fast goes with the window on its own side of the night
    const outs = [
      ...plan.filter((p) => p.t > from && p.t < open && !out.some((w) => w.out.some((x) => x.t === p.t))).map((p) => ({ ...p, to: Math.ceil(open / 6e4) * 6e4 })),
      ...plan.filter((p) => p.t > close && p.t < next && p.t - close < next - p.t).map((p) => ({ ...p, to: Math.floor(close / 6e4) * 6e4 })),
    ];
    out.push({ open, close, now: st.state === 'open' && i === 0, ready: st.state === 'ready' && i === 0, out: outs });
    from = close; open = next;
  }
  return out;
}
// Puts planned foods that fall in a fast at the nearest time in the window. Returns an undo.
export async function fit(outs) {
  const before = outs.flatMap((o) => o.ids).map((id) => S.get('foodlog', id)).filter(Boolean);
  await S.putMany('foodlog', outs.flatMap((o) => o.ids.map((id) => ({ ...S.get('foodlog', id), date: dateOf(o.to), min: minOf(o.to) }))));
  return () => S.putMany('foodlog', before);
}
// Past windows by the day they started, today's included: [{ date, first, last, fast }]
export function history(days = 7, now = Date.now()) {
  const c = cfg(), from = C.addDays(dateOf(now), 1 - days);
  return group(meals(C.addDays(from, -3), now), c.hours).map((w) => ({ ...w, date: dateOf(w.first) })).filter((w) => w.date >= from);
}
export async function mark(t) {
  const was = S.settings.fastMarks || [];
  await S.saveSettings({ fastMarks: [...was.filter((x) => x > t - 90 * 24 * HOUR && x !== t), t].sort((a, b) => a - b) });
  return () => S.saveSettings({ fastMarks: was });
}
export const unmark = (t) => S.saveSettings({ fastMarks: (S.settings.fastMarks || []).filter((x) => x !== t) });
// The reminders due from here: [{ key, at }]. The closing one comes half an hour ahead.
export function reminders(now = Date.now()) {
  const c = cfg(), st = status(now), out = [];
  if (!c.on || !st.last) return out;
  if (c.notifyOpen && st.opens > now) out.push({ key: 'open', at: st.opens, hours: c.hours });
  if (c.notifyClose && st.state === 'open' && st.closes - HOUR / 2 > now) out.push({ key: 'close', at: st.closes - HOUR / 2, closes: st.closes });
  return out;
}

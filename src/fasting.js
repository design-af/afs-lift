// AFS Lift: fasting that follows the day. The first food of a day opens the eating window for the hours you picked. The
// fast starts when you close the day, or when the window runs out, whichever comes first, and lasts until the next
// day's first food. Food after that is still that day's, so the fast starts over from it.
// settings.fast: { on, hours (of fasting; the rest of 24 is for eating), min (calories under this don't count),
//   down (show time left, not time gone), ask (before logging food in a fast), notifyOpen, notifyClose }
// settings.fastDays: { date: { open, close, start } } in ms: a window opened by hand or with its time changed, when the
//   day was closed, and a fast's start put right by hand.
// settings.fastGoals: [{ from, hours }], so picking other hours doesn't rewrite the days before
// All times here are epoch ms, so windows past midnight and clock changes need no special care.
import * as S from './store.js';
import * as C from './calc.js';
import * as F from './food.js';

export const HOUR = 36e5;
export const LENGTHS = [12, 13, 14, 16, 18, 20];
// Longer than this with nothing logged says more about the log than about eating, so it isn't called a fast.
export const UNKNOWN_H = 30;
const NIGHT_H = 4; // food before 4 AM belongs to the day before

export const cfg = () => { const { on = false, hours = 16, min = 25, down = true, ask = true, notifyOpen = false, notifyClose = false } = S.settings.fast || {}; return { on, hours, min, down, ask, notifyOpen, notifyClose }; };
export const save = (patch, now = Date.now()) => {
  const was = cfg().hours, day = dayOf(now), old = S.settings.fastGoals?.length ? S.settings.fastGoals : [{ from: '', hours: was }];
  const goals = patch.hours && patch.hours !== was && S.settings.fast ? { fastGoals: [...old.filter((g) => g.from !== day), { from: day, hours: patch.hours }] } : {};
  return S.saveSettings({ fast: { ...cfg(), ...patch }, ...goals });
};
// the hours of fasting picked for a day
export const goalOn = (date) => (S.settings.fastGoals || []).filter((g) => g.from <= date).sort((a, b) => (a.from < b.from ? -1 : 1)).at(-1)?.hours ?? cfg().hours;
export const stamp = (date, min) => { const d = C.parseIso(date); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, min).getTime(); };
export const dateOf = (t) => C.isoDate(new Date(t));
export const dayOf = (t) => dateOf(t - NIGHT_H * HOUR);
export const minOf = (t) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };

// what was had together, over the calorie limit: [ms], oldest first. rows: [{ t, kcal }]
const sittings = (rows, min) => {
  const by = new Map();
  for (const r of rows) by.set(r.t, (by.get(r.t) || 0) + r.kcal);
  return [...by].filter(([, k]) => k >= min).map(([t]) => t).sort((a, b) => a - b);
};
// times you ate from a date on: food, and supplements with calories
export function meals(from, now = Date.now()) {
  const rows = [];
  for (const e of S.data.foodlog) if (!e.plan && e.date >= from) rows.push({ t: stamp(e.date, e.min), kcal: F.nutrition(e).kcal });
  for (const l of S.data.supplog) if (l.date >= from) rows.push({ t: stamp(l.date, l.min), kcal: l.n?.kcal || 0 });
  return sittings(rows, cfg().min).filter((t) => t <= now);
}
// One window per day with food: { day, open, runs (when its hours are up), start (of the fast after it), last (food),
// closed (by you), late (you ate after it ended), fast (hours fasted before it, null when that isn't known) }
export function windows(from, now = Date.now()) {
  const own = S.settings.fastDays || {}, by = new Map(), out = [];
  for (const t of meals(from, now)) { const d = dayOf(t); if (!by.has(d)) by.set(d, []); by.get(d).push(t); }
  for (const d of Object.keys(own)) if (d >= from && own[d].open && !by.has(d)) by.set(d, []);
  for (const day of [...by.keys()].sort()) {
    const ate = by.get(day), o = own[day] || {}, open = o.open ?? ate[0], runs = open + (24 - goalOn(day)) * HOUR;
    if (open > now) continue;
    // a day marked as complete with no time for it (from before this, or an import) ended with its last food
    const closed = o.close ?? (S.settings.foodDays?.[day] === 'full' && ate.length ? ate.at(-1) : null);
    const end = Math.max(open, o.start ?? Math.min(closed ?? Infinity, runs)), late = ate.filter((t) => t > end).at(-1);
    const prev = out.at(-1), gap = prev ? (open - prev.start) / HOUR : null;
    out.push({ day, open, runs, start: late ?? end, last: ate.at(-1) ?? null, closed: closed != null, late: !!late, fast: gap > 0 && gap <= UNKNOWN_H ? gap : null });
  }
  return out;
}

// The fast each day opened with, against its target: Map(date → { fast (hours), goal, met, live }). Left out where it isn't
// known. live: today's, still going; it's met as soon as it's long enough.
export function byDay(from, to, now = Date.now()) {
  const out = new Map(), day = dayOf(now), put = (d, fast, live) => { const goal = goalOn(d); out.set(d, { fast, goal, met: fast >= goal - 1e-6, live }); };
  const l = windows(C.addDays(from, -3), now);
  for (const w of l) if (w.fast && w.day >= from && w.day <= to) put(w.day, w.fast, false);
  if (day >= from && day <= to && !l.some((w) => w.day === day)) { const s = status(now); if (s.state === 'fast' || s.state === 'ready') put(day, s.since, true); }
  return out;
}

// Now: the current window, plus { state, since (hours fasted), goal (when the fast is long enough) }
//   none  nothing to count from     · stale  nothing logged for too long to say
//   open  in the eating window      · fast   fasting    · ready  fasted long enough, and still counting
export function status(now = Date.now()) {
  const c = cfg(), w = windows(C.addDays(dateOf(now), -4), now).at(-1);
  if (!w) return { state: 'none' };
  const since = (now - w.start) / HOUR;
  return { ...w, since, goal: w.start + c.hours * HOUR, state: since < 0 ? 'open' : since > UNKNOWN_H ? 'stale' : since < c.hours ? 'fast' : 'ready' };
}
const setDay = (day, patch) => {
  const all = { ...(S.settings.fastDays || {}) }, d = Object.fromEntries(Object.entries({ ...all[day], ...patch }).filter(([, v]) => v != null));
  if (Object.keys(d).length) all[day] = d; else delete all[day];
  return S.saveSettings({ fastDays: all });
};
// The day is closed (v 'full' or 'part') or opened again (v ''). Its window ends now, unless it already had.
export const closeDay = (day, v, now = Date.now()) => setDay(day, v ? { close: S.settings.fastDays?.[day]?.close ?? now } : { close: null, start: null });
export const setOpen = (day, t) => setDay(day, { open: t });
export const setStart = (day, t) => setDay(day, { start: t });

// For the widgets, which redraw without the app: the stretch you're in and the ones that follow by themselves,
// [{ k: 'open' | 'fast', from, to }] with a fast's `to` its goal. Empty when off or unknown.
export function spans(now = Date.now()) {
  const s = cfg().on ? status(now) : { state: 'none' };
  if (s.state === 'none' || s.state === 'stale') return [];
  return [...(s.state === 'open' ? [{ k: 'open', from: s.open, to: s.start }] : []), { k: 'fast', from: s.start, to: s.goal }];
}
// the day was closed, whether or not fasting is on
export const closed = (date) => !!S.settings.foodDays?.[date];

const planned = (from) => {
  const by = new Map();
  for (const e of S.data.foodlog) if (e.plan && e.date >= dateOf(from)) { const t = stamp(e.date, e.min), x = by.get(t) || { t, kcal: 0, ids: [] }; x.kcal += F.nutrition(e).kcal; x.ids.push(e.id); by.set(t, x); }
  return [...by.values()].filter((x) => x.t > from && x.kcal >= cfg().min).sort((a, b) => a.t - b.t);
};
// The windows ahead, the current one first: { open, close, out }. Each opens with the first food planned once the fast
// before it is long enough, or right then when nothing is planned, and runs its full hours.
//   out: planned foods that fall in the fast around the window: [{ t, ids, to }], to = the nearest time that fits
export function ahead(n = 7, now = Date.now()) {
  const c = cfg(), eat = (24 - c.hours) * HOUR, st = status(now);
  if (st.state === 'none' || st.state === 'stale') return [];
  const plan = planned(now), out = [];
  let free = st.state === 'open' ? null : Math.max(now, st.goal), from = now;
  for (let i = 0; i < n; i++) {
    const open = free == null ? st.open : plan.find((p) => p.t >= free && dayOf(p.t) === dayOf(free))?.t ?? free;
    const close = free == null ? st.start : open + eat, next = close + c.hours * HOUR;
    // a food in a fast goes with the window on its own side of the night
    const outs = [
      ...plan.filter((p) => p.t > from && p.t < open && !out.some((w) => w.out.some((x) => x.t === p.t))).map((p) => ({ ...p, to: Math.ceil(open / 6e4) * 6e4 })),
      ...plan.filter((p) => p.t > close && p.t < next && p.t - close < next - p.t).map((p) => ({ ...p, to: Math.floor(close / 6e4) * 6e4 })),
    ];
    out.push({ open, close, out: outs });
    from = close; free = next;
  }
  return out;
}
// Puts planned foods that fall in a fast at the nearest time in the window. Returns an undo.
export async function fit(outs) {
  const before = outs.flatMap((o) => o.ids).map((id) => S.get('foodlog', id)).filter(Boolean);
  await S.putMany('foodlog', outs.flatMap((o) => o.ids.map((id) => ({ ...S.get('foodlog', id), date: dateOf(o.to), min: minOf(o.to) }))));
  return () => S.putMany('foodlog', before);
}
// Windows of the last days, today's included
export const history = (days = 7, now = Date.now()) => { const from = C.addDays(dateOf(now), 1 - days); return windows(C.addDays(from, -3), now).filter((w) => w.day >= from); };
// The reminders due from here: [{ key, at }]. The closing one comes half an hour ahead.
export function reminders(now = Date.now()) {
  const c = cfg(), st = status(now), out = [];
  if (!c.on || !st.goal) return out;
  if (c.notifyOpen && st.goal > now) out.push({ key: 'open', at: st.goal, hours: c.hours });
  if (c.notifyClose && st.state === 'open' && st.start - HOUR / 2 > now) out.push({ key: 'close', at: st.start - HOUR / 2, closes: st.start });
  return out;
}

// AFS Lift UI: muscle recovery data, "still sore" marks, and the small flag on exercises whose main
// muscle hasn't recovered yet (in the workout and the add-exercise list).
import * as S from '../store.js';
import * as C from '../calc.js';
import { MUSCLE, musclesOf } from '../muscles.js';
import { cat, esc, ex, today } from './core.js';
import { isRunning, workoutRec } from './sheets-workout.js';
import { ticks } from '../clock.js';

// "Still sore" adds hours to one muscle's current recovery; training that muscle again clears it.
// Stored as { [muscle]: { lastMs, extraH } }, where lastMs is the last set it was marked against.
const soreExtra = (key, lastMs) => {
  const m = (S.settings.sore || {})[key];
  return m && m.lastMs === lastMs ? m.extraH || 0 : 0;
};

// A workout still going: its sets don't start anyone's recovery until it's finished. One left open counts as
// over 3 h after its last set, so a forgotten Finish doesn't hold recovery back. Looks at yesterday too, for
// one that runs past midnight.
const STALE_MS = 3 * 3600e3;
function openDays(now = Date.now()) {
  return [today(), C.addDays(today(), -1)].filter((d) => isRunning(workoutRec(d), now) && now - Math.max(0, ...ticks(d)) < STALE_MS);
}

// Each muscle's time since its last working set (optionally counting only sets before a date), leaving out a
// workout still going. Once that's finished, each muscle counts from its own last set, not from the finish.
export function recoveryData(before = null, nowMs = Date.now()) {
  const open = openDays();
  const sets = S.data.sets.filter((s) => (!before || s.date < before) && !open.includes(s.date));
  const r = C.recovery(sets, ex, nowMs, musclesOf, soreExtra);
  return [...r.entries()].filter(([k]) => MUSCLE[k] && k !== 'cardio')
    .map(([k, v]) => ({ c: { name: MUSCLE[k].label, color: MUSCLE[k].color, key: k }, ...v }))
    .sort((a, b) => b.effHours - a.effHours || MUSCLE[a.c.key].order - MUSCLE[b.c.key].order);
}

export async function markSore(key, add = 24) {
  const r = recoveryData().find((x) => x.c.key === key);
  if (!r) return;
  // keep only marks that still apply (the muscle hasn't been trained since)
  const live = Object.fromEntries(recoveryData().filter((x) => x.sore > 0).map((x) => [x.c.key, S.settings.sore[x.c.key]]));
  const cur = live[key]?.lastMs === r.lastMs ? live[key].extraH : 0;
  const extraH = Math.max(0, cur + add);
  if (extraH) live[key] = { lastMs: r.lastMs, extraH }; else delete live[key];
  await S.saveSettings({ sore: live });
}

// Muscles to flag for a workout on this date, each with the same numbers as the Home map: its time left
// from now. The date only decides which are flagged. Today: muscles still recovering from earlier days
// (today's own sets don't raise a flag, or every exercise would have one after its first set). A coming
// day: muscles that won't be recovered by this time on that day. Past days get no flags.
let memo = null; // kept for one redraw only, so a flag can't fall behind the map
export function notReady(date) {
  const t = today();
  if (!date || date < t) return new Map();
  if (!memo) { memo = { home: null, by: new Map() }; queueMicrotask(() => { memo = null; }); }
  if (!memo.by.has(date)) {
    const days = Math.round((Date.parse(date + 'T12:00:00') - Date.parse(t + 'T12:00:00')) / 864e5);
    const recovering = (r) => r.state === 'recovering' && r.hours < C.NOT_TRAINED_H;
    memo.home ??= new Map(recoveryData().filter(recovering).map((r) => [r.c.key, r]));
    const flagged = recoveryData(date, Date.now() + days * 864e5).filter((r) => recovering(r) && memo.home.has(r.c.key));
    memo.by.set(date, new Map(flagged.map((r) => [r.c.key, memo.home.get(r.c.key)])));
  }
  return memo.by.get(date);
}

// Hours until a muscle is recovered, as every place that shows it rounds them.
export const hoursLeft = (r) => Math.max(1, Math.ceil(r.restedH - r.effHours));

// The flags: a dot, the muscle and its hours left ("Chest · 20 h left"), one for each main muscle still
// recovering. Tapping one opens that muscle's recovery, as tapping it on the Home map does.
// inHeader: under the exercise's category label, so a muscle with the same name isn't repeated
export function soreTag(e, date, inHeader = false) {
  const nr = notReady(date);
  if (!e || !nr.size) return '';
  const catName = (cat(e)?.name || '').toLowerCase();
  return musclesOf(e).filter((m) => m.primary && nr.has(m.key)).map((m) => {
    const r = nr.get(m.key), h = `${hoursLeft(r)} h left`;
    const title = `${r.c.name}: ${r.sore > 0 ? 'still sore, ' : 'recovering, '}${h}`;
    const text = inHeader && r.c.name.toLowerCase() === catName ? h : `${r.c.name} · ${h}`;
    return `<em class="soretag" data-act="soremenu" data-k="${esc(m.key)}" title="${esc(title)}" aria-label="${esc(title)}">${esc(text)}</em>`;
  }).join('');
}

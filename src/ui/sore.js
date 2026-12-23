// AFS Lift UI: muscle recovery data, "still sore" marks, and the small flag on exercises whose main
// muscle hasn't recovered yet (in the workout and the add-exercise list).
import * as S from '../store.js';
import * as C from '../calc.js';
import { MUSCLE, musclesOf } from '../muscles.js';
import { cat, esc, ex, today } from './core.js';

// "Still sore" adds hours to one muscle's current recovery; training that muscle again clears it.
// Stored as { [muscle]: { lastMs, extraH } }, where lastMs is the last set it was marked against.
const soreExtra = (key, lastMs) => {
  const m = (S.settings.sore || {})[key];
  return m && m.lastMs === lastMs ? m.extraH || 0 : 0;
};

// Each muscle's time since its last working set (optionally counting only sets before a date).
export function recoveryData(before = null, nowMs = Date.now()) {
  const sets = before ? S.data.sets.filter((s) => s.date < before) : S.data.sets;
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

// Muscles not recovered for a workout on this date: today, as of now, counting only earlier days (today's
// own sets don't count, or every exercise would be flagged after its first set); a coming day, as of the
// same time on that day, counting everything up to it. Past days get no flags.
let memo = { k: '', v: new Map() };
export function notReady(date) {
  const t = today();
  if (!date || date < t) return new Map();
  const days = Math.round((Date.parse(date + 'T12:00:00') - Date.parse(t + 'T12:00:00')) / 864e5);
  const at = Date.now() + days * 864e5;
  const k = `${date}|${t}|${S.data.sets.length}|${JSON.stringify(S.settings.sore || {})}|${Math.floor(Date.now() / 600e3)}`;
  if (memo.k !== k) memo = { k, v: new Map(recoveryData(date, at).filter((r) => r.state === 'recovering' && r.hours < C.NOT_TRAINED_H).map((r) => [r.c.key, r])) };
  return memo.v;
}

// The flag: a dot, the muscles still recovering and the hours left ("Chest · 20 h left").
// inHeader: under the exercise's category label, so a muscle with the same name isn't repeated
export function soreTag(e, date, inHeader = false) {
  const nr = notReady(date);
  if (!e || !nr.size) return '';
  const hit = musclesOf(e).filter((m) => m.primary && nr.has(m.key)).map((m) => nr.get(m.key));
  if (!hit.length) return '';
  const left = (r) => Math.max(1, Math.ceil(r.restedH - r.effHours));
  const sore = hit.some((r) => r.sore > 0);
  const names = hit.map((r) => r.c.name).join(', ');
  const title = hit.map((r) => `${r.c.name}: ${r.sore > 0 ? 'still sore, ' : 'recovering, '}${left(r)} h left`).join('; ');
  // just the time until it's recovered ("27 h left"), with the muscle when it isn't the category's own name
  const h = `${Math.max(...hit.map(left))} h left`;
  const text = inHeader && names.toLowerCase() === (cat(e)?.name || '').toLowerCase() ? h : `${names} · ${h}`;
  return `<em class="soretag" title="${esc(title)}" aria-label="${esc(title)}">${esc(text)}</em>`;
}

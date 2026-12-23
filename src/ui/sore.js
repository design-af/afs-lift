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
export function recoveryData(before = null) {
  const sets = before ? S.data.sets.filter((s) => s.date < before) : S.data.sets;
  const r = C.recovery(sets, ex, Date.now(), musclesOf, soreExtra);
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

// Muscles not recovered as of the start of today's workout (today's own sets don't count, or every
// exercise would be flagged after its first set). Other days get no flags.
let memo = { k: '', v: new Map() };
export function notReady(date) {
  if (date !== today()) return new Map();
  const k = `${date}|${S.data.sets.length}|${JSON.stringify(S.settings.sore || {})}|${Math.floor(Date.now() / 600e3)}`;
  if (memo.k !== k) memo = { k, v: new Map(recoveryData(date).filter((r) => r.state === 'recovering' && r.hours < C.NOT_TRAINED_H).map((r) => [r.c.key, r])) };
  return memo.v;
}

// The flag: a dot and the muscles still recovering, with hours left ("Chest sore · 20 h").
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
  const word = sore ? 'sore' : 'recovering';
  const text = inHeader && names.toLowerCase() === (cat(e)?.name || '').toLowerCase() ? word[0].toUpperCase() + word.slice(1) : `${names} ${word}`;
  return `<em class="soretag" title="${esc(title)}" aria-label="${esc(title)}">${esc(text)} · ${Math.max(...hit.map(left))} h</em>`;
}

// Exercise library: matches exercise names to free-exercise-db (public domain, github.com/yuhonas/free-exercise-db)
// for form photos, instructions and sensible defaults (category, type) when a new exercise is created.
import * as S from './store.js';
import { ensureCategory } from './seed.js';

export const FEDB_IMG = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';

let lib = null; // [{id, name, cat, type, eq, muscles, images, steps, tokens}]
export async function loadLib() {
  if (lib) return lib;
  const { default: rows } = await import('./data/fedb.json');
  lib = rows.map(([id, name, cat, type, eq, muscles, images, steps]) => ({ id, name, cat, type, eq, muscles, images, steps, tokens: tokens(name) }));
  return lib;
}
export const libEntry = (id) => (lib && id ? lib.find((x) => x.id === id) : null);

const ABBR = [
  [/\bdb\b/g, 'dumbbell'], [/\bdbs\b/g, 'dumbbell'], [/\bbb\b/g, 'barbell'], [/\bkb\b/g, 'kettlebell'], [/\bez[- ]?bar\b/g, 'ez bar'],
  [/\bohp\b/g, 'overhead press'], [/\brdl\b/g, 'romanian deadlift'], [/\bsldl\b/g, 'stiff legged deadlift'], [/\bstiff[- ]leg\b/g, 'stiff legged'],
  [/\bpull[- ]?ups?\b/g, 'pullup'], [/\bchin[- ]?ups?\b/g, 'chinup'], [/\bpush[- ]?ups?\b/g, 'pushup'], [/\bsit[- ]?ups?\b/g, 'situp'],
  [/\bskull ?crushers?\b/g, 'skullcrusher'], [/\bflyes?\b|\bflies\b/g, 'fly'], [/\bpull[- ]?downs?\b/g, 'pulldown'], [/\bpush[- ]?downs?\b/g, 'pushdown'],
  [/\bextensions?\b/g, 'extension'], [/\braises?\b/g, 'raise'], [/\bcurls?\b/g, 'curl'], [/\brows?\b/g, 'row'], [/\blunges?\b/g, 'lunge'],
  [/\bshrugs?\b/g, 'shrug'], [/\bdips?\b/g, 'dip'], [/(\d+)\s*°/g, '$1 degree'], [/\btri(cep|ceps)\b/g, 'triceps'], [/\bbi(cep|ceps)\b/g, 'biceps'],
];
// Common gym names that free-exercise-db spells differently.
const ALIAS = {
  'back squat': 'Barbell Full Squat', 'high bar back squat': 'Barbell Full Squat', 'low bar back squat': 'Barbell Squat', squat: 'Barbell Full Squat',
  'barbell bench press': 'Barbell Bench Press - Medium Grip', 'bench press': 'Barbell Bench Press - Medium Grip', 'flat barbell bench press': 'Barbell Bench Press - Medium Grip',
  deadlift: 'Barbell Deadlift', 'conventional deadlift': 'Barbell Deadlift', 'overhead press': 'Standing Military Press', 'military press': 'Standing Military Press',
  pullup: 'Pullups', chinup: 'Chin-Up', 'weighted pullup': 'Weighted Pull Ups', 'front squat': 'Front Barbell Squat', 'barbell row': 'Bent Over Barbell Row',
  'romanian deadlift': 'Romanian Deadlift', 'hip thrust': 'Barbell Hip Thrust', 'lat pulldown': 'Wide-Grip Lat Pulldown', 'leg press': 'Leg Press',
};
const EQUIP = new Set(['machine', 'cable', 'dumbbell', 'barbell', 'smith', 'kettlebell', 'band', 'bands', 'ez']);
const STOP = new Set(['the', 'a', 'with', 'of', 'to', 'and', 'on', 'in', 'for', 'grip', 'medium', 'version']);
export function norm(name) {
  let s = String(name || '').toLowerCase().replace(/[’']/g, '').replace(/\(([^)]*)\)/g, ' $1 ');
  for (const [re, to] of ABBR) s = s.replace(re, to);
  return s.replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function tokens(name) {
  return new Set(norm(name).split(' ').filter((t) => t && !STOP.has(t)));
}

// Best library matches for a name, highest score first. score 1 = same words.
export async function matchName(name, n = 5) {
  const L = await loadLib();
  const key = norm(name);
  const alias = ALIAS[key] && L.find((x) => x.name === ALIAS[key]);
  const T = tokens(name);
  const scored = L.map((x) => {
    let inter = 0;
    for (const t of T) if (x.tokens.has(t)) inter++;
    let sc = T.size + x.tokens.size ? (2 * inter) / (T.size + x.tokens.size) : 0;
    // a different piece of equipment is a different exercise (machine vs cable press)
    for (const q of EQUIP) if (T.has(q) !== x.tokens.has(q) && (T.has(q) || [...EQUIP].some((o) => o !== q && T.has(o)))) { sc *= 0.75; break; }
    if (norm(x.name) === key) sc = 1;
    return { x, sc };
  }).filter((r) => r.sc > 0).sort((a, b) => b.sc - a.sc);
  if (alias) scored.unshift({ x: alias, sc: 0.99 });
  const seen = new Set();
  return scored.filter((r) => !seen.has(r.x.id) && seen.add(r.x.id)).slice(0, n);
}

export const AUTO_MATCH = 0.66;

// Fill in what's missing on an exercise from the library (and the hints given). Never overwrites what's set.
export async function autofill(ex, hints = {}) {
  const [best] = await matchName(ex.name, 1);
  const hit = best && best.sc >= AUTO_MATCH ? best.x : null;
  if (hit && !ex.fedb) ex.fedb = hit.id;
  if (!ex.formUrl && hints.formUrl) ex.formUrl = hints.formUrl;
  if (!ex.type) ex.type = hints.type || hit?.type || 'weight_reps';
  if (!ex.categoryId) ex.categoryId = (await ensureCategory(hints.category || hit?.cat || 'Uncategorised')).id;
  return ex;
}

// Find an exercise by name, or create it with library defaults.
export async function findOrCreate(name, hints = {}) {
  const clean = String(name || '').trim();
  const lower = clean.toLowerCase();
  const nk = norm(clean);
  let ex = S.data.exercises.find((e) => e.name.toLowerCase() === lower || (e.aliases || []).some((a) => a.toLowerCase() === lower))
    || S.data.exercises.find((e) => norm(e.name) === nk);
  if (ex && ex.name.toLowerCase() !== lower && !(ex.aliases || []).some((a) => a.toLowerCase() === lower)) {
    ex = { ...ex, aliases: [...(ex.aliases || []), clean] }; // "DB Bench Press" and "Dumbbell Bench Press" are one exercise
    await S.put('exercises', ex);
  }
  if (ex) {
    if ((!ex.formUrl && hints.formUrl) || !ex.fedb) {
      const upd = await autofill({ ...ex }, hints);
      if (upd.formUrl !== ex.formUrl || upd.fedb !== ex.fedb) { ex = upd; await S.put('exercises', ex); }
    }
    return { ex, created: false };
  }
  ex = await autofill({ id: S.uid(), name: clean, categoryId: '', type: hints.type || '', notes: '', increment: 0, rest: 0, fav: false }, hints);
  await S.put('exercises', ex);
  return { ex, created: true };
}

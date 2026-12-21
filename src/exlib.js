// Exercise library: matches exercise names to free-exercise-db (public domain, github.com/yuhonas/free-exercise-db)
// for form photos, instructions and sensible defaults (category, type) when a new exercise is created.
import * as S from './store.js';
import { ensureCategory } from './seed.js';

export const FEDB_IMG = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';

let lib = null; // [{id, name, cat, type, eq, muscles, images, steps, tokens}]
export async function loadLib() {
  if (lib) return lib;
  const { default: rows } = await import('./data/fedb.json');
  lib = rows.map(([id, name, cat, type, eq, muscles, images, steps, secondary]) => ({ id, name, cat, type, eq, muscles, secondary: secondary || '', images, steps, tokens: tokens(name) }));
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
  if (!ex.muscles?.primary?.length) {
    // the category is the main muscle (muscles.js); fall back to the hinted category's name
    const { guessMuscles, categoryFor } = await import('./muscles.js');
    const old = hints.category ? await ensureCategory(hints.category) : null;
    const m = guessMuscles({ ...ex, categoryId: ex.categoryId || old?.id });
    if (m) { ex.muscles = { primary: m.primary, secondary: m.secondary }; ex.muscleSource = m.source; ex.categoryId = (await categoryFor(m.primary[0])).id; }
  }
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

// Link exercises that have no library match yet (e.g. imported from FitNotes) to the library, once.
export async function backfillLinks() {
  await loadLib();
  for (const e of S.data.exercises) {
    if (e.fedb || e.fedbChecked) continue;
    const [best] = await matchName(e.name, 1);
    await S.put('exercises', { ...e, fedbChecked: true, ...(best && best.sc >= AUTO_MATCH ? { fedb: best.x.id } : {}) });
  }
}

// Swap suggestions for an exercise (e.g. the machine is taken): your own exercises that work the same main
// muscle, preferring other equipment and lifts you've actually logged; then a few from the library you
// haven't added yet. Needs loadLib() first. Falls back to your same-category exercises without a match.
const EQ_LABEL = { 'body only': 'bodyweight', kettlebells: 'kettlebell', 'e-z curl bar': 'EZ bar', other: '' };
export const eqLabel = (eq) => (eq in EQ_LABEL ? EQ_LABEL[eq] : eq || '');
export function swapSuggestions(exId, { mine = 6, more = 4 } = {}) {
  const e = S.get('exercises', exId);
  if (!e) return { mine: [], more: [], muscle: '' };
  const me = libEntry(e.fedb);
  const muscle = me ? String(me.muscles).split(',')[0] : '';
  const used = new Map();
  for (const s of S.data.sets) used.set(s.exerciseId, (used.get(s.exerciseId) || 0) + 1);
  const scored = [];
  for (const x of S.data.exercises) {
    if (x.id === exId || x.type !== e.type) continue;
    const le = libEntry(x.fedb);
    let sc = 0;
    if (me && le && String(le.muscles).split(',')[0] === muscle) sc += 3;
    if (x.categoryId === e.categoryId) sc += 1;
    if (!me && x.categoryId !== e.categoryId) continue;
    if (me && sc < 3) continue;
    if (le && me && le.eq !== me.eq) sc += 0.5; // the usual reason to swap is the equipment
    sc += Math.min(1.5, Math.log10(1 + (used.get(x.id) || 0)));
    scored.push({ e: x, sc, eq: le ? eqLabel(le.eq) : '' });
  }
  scored.sort((a, b) => b.sc - a.sc || a.e.name.localeCompare(b.e.name));
  const have = new Set(S.data.exercises.map((x) => x.fedb).filter(Boolean));
  const gymLift = (l) => l.eq !== 'other' && !/sled|sprint|drag|crawl|stretch|smr|jump|hop|bound|throw|toss|carry|tire|atlas|yoke|log lift|rope climb/i.test(l.name);
  const fresh = me && lib ? lib.filter((l) => l.id !== me.id && !have.has(l.id) && String(l.muscles).split(',')[0] === muscle && l.type === e.type && gymLift(l))
    .sort((a, b) => (a.eq === me.eq) - (b.eq === me.eq) || a.name.localeCompare(b.name)).slice(0, more) : [];
  return { mine: scored.slice(0, mine), more: fresh.map((l) => ({ name: l.name, eq: eqLabel(l.eq), id: l.id })), muscle };
}

// ---- matching: is this name one of your exercises? ----
// Candidates, best first: the same name or one of its "also known as" names; the same words once
// abbreviations are expanded (DB → dumbbell…); the same lift in the exercise library; a similar name.
const simTokens = (n) => new Set(norm(n).split(' ').filter((t) => t && !STOP.has(t)));
function similarity(a, b) {
  const A = simTokens(a), B = simTokens(b);
  let i = 0; for (const t of A) if (B.has(t)) i++;
  return A.size + B.size ? (2 * i) / (A.size + B.size) : 0;
}
export async function matchExisting(name, limit = 5) {
  const lower = String(name || '').trim().toLowerCase();
  const nk = norm(name);
  const out = new Map();
  const add = (ex, how, sc) => { const cur = out.get(ex.id); if (!cur || cur.sc < sc) out.set(ex.id, { ex, how, sc }); };
  for (const e of S.data.exercises) {
    if (e.name.toLowerCase() === lower) add(e, 'same name', 1);
    else if ((e.aliases || []).some((a) => a.toLowerCase() === lower)) add(e, 'also known as', 0.99);
    else if (norm(e.name) === nk || (e.aliases || []).some((a) => norm(a) === nk)) add(e, 'same words', 0.95);
  }
  const [best] = await matchName(name, 1);
  if (best && best.sc >= AUTO_MATCH) for (const e of S.data.exercises) if (e.fedb === best.x.id) add(e, 'same library lift', 0.8);
  for (const e of S.data.exercises) {
    const sc = similarity(name, e.name);
    if (sc >= 0.6) add(e, 'similar name', 0.5 + sc * 0.2);
  }
  return [...out.values()].sort((a, b) => b.sc - a.sc).slice(0, limit);
}
// Words that don't change which lift it is ("Flat Barbell Bench Press" = "Bench Press"). Equipment, angle,
// stance and grip words are NOT here, so Incline / Dumbbell / Romanian / Front… stay separate lifts.
const SOFT = new Set(['barbell', 'flat', 'conventional', 'standard', 'regular', 'traditional', 'back', 'exercise', 'olympic', 'straight', 'bar', 'normal', 'basic']);
const stem = (t) => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t);
export function softKey(name) {
  const t = [...tokens(name)].map(stem).filter((x) => !SOFT.has(x));
  return t.length ? t.sort().join(' ') : [...tokens(name)].map(stem).sort().join(' ');
}
const WHY = { alias: 'one is already called the other', words: 'same name, spelled differently', soft: 'same lift with a filler word', lib: 'same lift in the exercise library' };
// Groups of exercises that look like one lift: [{ members: [ex…], why: [text…] }], biggest history first.
// Pairs you marked as different lifts are never grouped.
export function findGroups() {
  const L = S.data.exercises;
  const parent = new Map(L.map((e) => [e.id, e.id]));
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const reasons = new Map();
  const not = (a, b) => (a.notSame || []).includes(b.id) || (b.notSame || []).includes(a.id);
  const names = new Map(L.map((e) => [e.id, [e.name, ...(e.aliases || [])]]));
  const keys = new Map(L.map((e) => [e.id, { n: names.get(e.id).map(norm), k: names.get(e.id).map(softKey) }]));
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
    const a = L[i], b = L[j];
    if (a.type !== b.type || not(a, b)) continue;
    const A = keys.get(a.id), B = keys.get(b.id);
    let why = '';
    const al = (x, y) => names.get(y.id).some((n) => (x.aliases || []).some((q) => q.toLowerCase() === n.toLowerCase()));
    if (al(a, b) || al(b, a)) why = WHY.alias;
    else if (A.n.some((x) => B.n.includes(x))) why = WHY.words;
    else if (A.k.some((x) => B.k.includes(x))) why = WHY.soft;
    else if (a.fedb && a.fedb === b.fedb) why = WHY.lib;
    if (!why) continue;
    const ra = find(a.id), rb = find(b.id);
    if (ra !== rb) parent.set(ra, rb);
    const r = find(a.id);
    reasons.set(a.id + '|' + b.id, why);
    void r;
  }
  const groups = new Map();
  for (const e of L) { const r = find(e.id); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(e); }
  const out = [];
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const ids = new Set(members.map((e) => e.id));
    const why = [...new Set([...reasons].filter(([k]) => k.split('|').every((x) => ids.has(x))).map(([, v]) => v))];
    out.push({ members, why });
  }
  return out;
}
// Your exercise with this name or "also known as" name (same words count: "DB Bench Press" = "Dumbbell Bench Press").
export function findByName(name) {
  const l = String(name || '').trim().toLowerCase(), n = norm(name);
  const L = S.data.exercises;
  return L.find((e) => e.name.toLowerCase() === l) || L.find((e) => (e.aliases || []).some((a) => a.toLowerCase() === l))
    || L.find((e) => norm(e.name) === n || (e.aliases || []).some((a) => norm(a) === n)) || null;
}
// Exercises that look like the same lift under two names (needs backfillLinks() for library matches).
export function findDuplicates() {
  const L = S.data.exercises, pairs = [];
  const seen = new Set();
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
    const a = L[i], b = L[j];
    if ((a.notSame || []).includes(b.id) || (b.notSame || []).includes(a.id) || a.type !== b.type) continue;
    let why = '';
    const an = [a.name, ...(a.aliases || [])].map(norm), bn = [b.name, ...(b.aliases || [])].map(norm);
    if (an.some((x) => bn.includes(x))) why = 'same name once abbreviations are spelled out';
    else if (a.fedb && a.fedb === b.fedb) why = 'the same lift in the exercise library';
    if (!why) continue;
    const k = [a.id, b.id].sort().join('|');
    if (!seen.has(k)) { seen.add(k); pairs.push({ a, b, why }); }
  }
  return pairs;
}

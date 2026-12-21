// Muscle groups. Categories ARE muscle groups: each exercise's category is its main muscle, and
// e.muscles = { primary: [...], secondary: [...] } (keys from the exercise library) says everything it
// works. Recovery uses both; stats count the main muscle. Library data: free-exercise-db (public domain).
import * as S from './store.js';
import { loadLib, libEntry, matchName, AUTO_MATCH } from './exlib.js';

// [key (library name), label, colour, region]
export const MUSCLES = [
  ['chest', 'Chest', '#ff6b2c', 'Push'],
  ['shoulders', 'Shoulders', '#b18cff', 'Push'],
  ['triceps', 'Triceps', '#ff5c93', 'Arms'],
  ['biceps', 'Biceps', '#f5c211', 'Arms'],
  ['forearms', 'Forearms', '#d9905a', 'Arms'],
  ['lats', 'Lats', '#3fa9f5', 'Pull'],
  ['middle back', 'Mid back', '#6b8cff', 'Pull'],
  ['traps', 'Traps', '#4fd8f0', 'Pull'],
  ['lower back', 'Lower back', '#20c5c5', 'Pull'],
  ['neck', 'Neck', '#a3a3a3', 'Pull'],
  ['abdominals', 'Abs', '#e6e6e6', 'Core'],
  ['quadriceps', 'Quads', '#2ec27e', 'Legs'],
  ['hamstrings', 'Hamstrings', '#8fe06a', 'Legs'],
  ['glutes', 'Glutes', '#16a085', 'Legs'],
  ['adductors', 'Adductors', '#6fd6b0', 'Legs'],
  ['abductors', 'Abductors', '#a5e8c8', 'Legs'],
  ['calves', 'Calves', '#c6e86b', 'Legs'],
  ['cardio', 'Cardio', '#8a8f98', 'Cardio'],
];
export const MUSCLE = Object.fromEntries(MUSCLES.map(([k, label, color, region], i) => [k, { key: k, label, color, region, order: i }]));
export const muscleLabel = (k) => MUSCLE[k]?.label || k;

// Old category names (FitNotes, the first starter library) → a main muscle, for exercises the library can't place.
const OLD = { chest: 'chest', pecs: 'chest', back: 'lats', lats: 'lats', 'upper back': 'middle back', 'lower back': 'lower back', traps: 'traps',
  shoulders: 'shoulders', delts: 'shoulders', legs: 'quadriceps', quads: 'quadriceps', quadriceps: 'quadriceps', hamstrings: 'hamstrings', glutes: 'glutes',
  calves: 'calves', biceps: 'biceps', triceps: 'triceps', arms: 'biceps', forearms: 'forearms', core: 'abdominals', abs: 'abdominals', abdominals: 'abdominals',
  cardio: 'cardio', conditioning: 'cardio', neck: 'neck', adductors: 'adductors', abductors: 'abductors' };

const split = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
// Muscles the library leaves out: [name pattern, muscle to add as "also works"].
// Squats, lunges, split squats and step-ups load the side glutes (abductors) as stabilisers.
const SUPPLEMENT = [[/squat|lunge|step[- ]?up|bulgarian|pistol/i, 'abductors']];
export function supplement(name, m) {
  for (const [re, k] of SUPPLEMENT) if (re.test(name) && !m.primary.includes(k) && !m.secondary.includes(k)) m.secondary = [...m.secondary, k];
  return m;
}
export function libMuscles(entry) {
  if (!entry) return null;
  const primary = split(entry.muscles).filter((k) => MUSCLE[k]);
  const secondary = split(entry.secondary).filter((k) => MUSCLE[k] && !primary.includes(k));
  return primary.length ? supplement(entry.name, { primary, secondary }) : null;
}

// The category for a muscle (made if missing). Reuses an old category with the same name (e.g. "Chest").
export async function categoryFor(key) {
  const m = MUSCLE[key];
  let c = S.data.categories.find((x) => x.muscle === key) || S.data.categories.find((x) => x.name.toLowerCase() === m.label.toLowerCase());
  if (!c) c = { id: S.uid() };
  const upd = { ...c, name: m.label, color: m.color, order: m.order, muscle: key };
  if (JSON.stringify(upd) !== JSON.stringify(c)) await S.put('categories', upd);
  return upd;
}

// Muscles for one exercise: from its library match, else from its old category's name, else its own name.
export function guessMuscles(e) {
  const lm = libMuscles(libEntry(e.fedb));
  if (lm) return { ...lm, source: 'library' };
  if (e.type === 'distance_time') return { primary: ['cardio'], secondary: [], source: 'guess' };
  const old = S.get('categories', e.categoryId);
  const k = old && (old.muscle || OLD[old.name.toLowerCase()]);
  if (k) return supplement(e.name, { primary: [k], secondary: [], source: 'guess' });
  const n = e.name.toLowerCase();
  for (const [word, key] of [['squat', 'quadriceps'], ['leg press', 'quadriceps'], ['lunge', 'quadriceps'], ['curl', 'biceps'], ['bench', 'chest'], ['fly', 'chest'], ['row', 'middle back'], ['pulldown', 'lats'], ['pull', 'lats'], ['press', 'shoulders'], ['raise', 'shoulders'], ['deadlift', 'hamstrings'], ['crunch', 'abdominals'], ['plank', 'abdominals'], ['calf', 'calves'], ['shrug', 'traps'], ['pushdown', 'triceps'], ['extension', 'triceps']]) if (n.includes(word)) return { primary: [key], secondary: [], source: 'guess' };
  return null;
}

export async function setMuscles(e, muscles) {
  const cat = await categoryFor(muscles.primary[0]);
  const upd = { ...e, categoryId: cat.id, muscles: { primary: muscles.primary, secondary: muscles.secondary || [] }, muscleSource: muscles.source || 'you' };
  await S.put('exercises', upd);
  return upd;
}

// Give every exercise without muscles its muscles, then drop old categories nothing uses.
// Runs on start (once per new exercise) and after imports. Idempotent.
export async function assignMuscles() {
  // v3: add the supplements to exercises the app filled in before (not ones you set yourself)
  if (S.settings.muscleModel === 2) {
    for (const e of S.data.exercises) {
      if (!e.muscles?.primary?.length || e.muscleSource === 'you') continue;
      const m = supplement(e.name, { primary: [...e.muscles.primary], secondary: [...(e.muscles.secondary || [])] });
      if (m.secondary.length !== (e.muscles.secondary || []).length) await S.put('exercises', { ...e, muscles: m });
    }
    await S.saveSettings({ muscleModel: 3 });
  }
  const todo = S.data.exercises.filter((e) => !e.muscles?.primary?.length);
  if (!todo.length && S.settings.muscleModel === 3) return 0;
  await loadLib();
  let n = 0;
  for (const e of todo) {
    let cur = e;
    if (!cur.fedb && !cur.fedbChecked) {
      const [best] = await matchName(cur.name, 1);
      cur = { ...cur, fedbChecked: true, ...(best && best.sc >= AUTO_MATCH ? { fedb: best.x.id } : {}) };
    }
    const m = guessMuscles(cur);
    if (m) { await setMuscles(cur, m); n++; } else if (cur !== e) await S.put('exercises', cur);
  }
  // muscle categories in their fixed order; remove old ones left empty
  for (const c of [...S.data.categories]) {
    if (c.muscle) continue;
    if (!S.data.exercises.some((e) => e.categoryId === c.id)) await S.del('categories', c.id);
  }
  if (S.settings.muscleModel !== 3) await S.saveSettings({ muscleModel: 3 });
  return n;
}

// Muscles an exercise works: [{ key, primary: bool }]
export function musclesOf(e) {
  if (!e) return [];
  const m = e.muscles;
  if (m?.primary?.length) return [...m.primary.map((key) => ({ key, primary: true })), ...(m.secondary || []).map((key) => ({ key, primary: false }))];
  const c = S.get('categories', e.categoryId);
  return c?.muscle ? [{ key: c.muscle, primary: true }] : [];
}

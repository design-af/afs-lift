// Muscle groups. Categories ARE muscle groups: each exercise's category is its main muscle, and
// e.muscles = { primary: [...], secondary: [...] } (keys from the exercise library) says everything it
// works. Recovery uses both; stats count the main muscle. Library data: free-exercise-db (public domain).
import * as S from './store.js';
import { loadLib, libEntry, matchName, AUTO_MATCH } from './exlib.js';

// [key, label, colour, region]. One hue family per region: chest orange, delts violet, arms amber,
// back blue, core silver, legs green. Keys match the exercise library where it has the muscle
// ("middle back" is shown as Upper back); delts and obliques are split out by exercise name.
export const MUSCLES = [
  ['chest', 'Chest', '#ff7a33', 'Chest'],
  ['front delts', 'Front delts', '#c3a6ff', 'Shoulders'],
  ['side delts', 'Side delts', '#9d7bff', 'Shoulders'],
  ['rear delts', 'Rear delts', '#7856e6', 'Shoulders'],
  ['triceps', 'Triceps', '#ffcf3d', 'Arms'],
  ['biceps', 'Biceps', '#f2a516', 'Arms'],
  ['forearms', 'Forearms', '#c98a2e', 'Arms'],
  ['lats', 'Lats', '#4aa8ff', 'Back'],
  ['middle back', 'Upper back', '#2f7de0', 'Back'],
  ['traps', 'Traps', '#7cc4ff', 'Back'],
  ['lower back', 'Lower back', '#2a5fb8', 'Back'],
  ['abdominals', 'Abs', '#dde1e8', 'Core'],
  ['obliques', 'Obliques', '#aab1bd', 'Core'],
  ['quadriceps', 'Quads', '#2ecc71', 'Legs'],
  ['hamstrings', 'Hamstrings', '#1fa35a', 'Legs'],
  ['glutes', 'Glutes', '#7ee0a0', 'Legs'],
  ['adductors', 'Adductors', '#4dbf8a', 'Legs'],
  ['abductors', 'Abductors', '#a8ecc4', 'Legs'],
  ['calves', 'Calves', '#b6e35c', 'Legs'],
  ['neck', 'Neck', '#8a8f98', 'Other'],
  ['cardio', 'Cardio', '#6e737c', 'Other'],
];
export const MUSCLE = Object.fromEntries(MUSCLES.map(([k, label, color, region], i) => [k, { key: k, label, color, region, order: i }]));
export const muscleLabel = (k) => MUSCLE[k]?.label || k;

// Old category names (FitNotes, the first starter library) → a main muscle, for exercises the library can't place.
const OLD = { 'front delts': 'shoulders', 'side delts': 'shoulders', 'rear delts': 'rear delts', obliques: 'obliques', chest: 'chest', pecs: 'chest', back: 'lats', lats: 'lats', 'upper back': 'middle back', 'lower back': 'lower back', traps: 'traps',
  shoulders: 'shoulders', delts: 'shoulders', legs: 'quadriceps', quads: 'quadriceps', quadriceps: 'quadriceps', hamstrings: 'hamstrings', glutes: 'glutes',
  calves: 'calves', biceps: 'biceps', triceps: 'triceps', arms: 'biceps', forearms: 'forearms', core: 'abdominals', abs: 'abdominals', abdominals: 'abdominals',
  cardio: 'cardio', conditioning: 'cardio', neck: 'neck', adductors: 'adductors', abductors: 'abductors' };

const split = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
// The library has one "shoulders" muscle; split it into front, side and rear delts by the exercise's name.
function deltFor(name, primary) {
  const n = name.toLowerCase();
  if (/rear|reverse (pec|fly)|face ?pull|pull[- ]?apart|bent[- ]over (lateral|raise)|external rotation/.test(n)) return 'rear delts';
  if (/lateral|side raise|upright row|\by[- ]raise|cable raise|lu raise/.test(n)) return 'side delts';
  if (/row|pull[- ]?up|chin[- ]?up|pulldown|pull[- ]?down|shrug/.test(n)) return 'rear delts';
  return primary ? 'front delts' : 'front delts'; // presses, front raises, bench, dips, push-ups
}
const OBLIQUE = /oblique|side plank|wood ?chop|russian twist|side bend|pallof|windmill|landmine (twist|rotation)|suitcase|cable rotation|twist/i;
export function refine(name, m) {
  const fix = (list, primary) => [...new Set(list.map((k) => (k === 'shoulders' ? deltFor(name, primary) : k === 'abdominals' && OBLIQUE.test(name) ? 'obliques' : k)))];
  const primary = fix(m.primary, true);
  let secondary = fix(m.secondary || [], false).filter((k) => !primary.includes(k));
  // presses also hit the side delts a little; carries and anti-rotation work the obliques
  if (primary.includes('front delts') && /overhead|military|shoulder press|arnold|push press/i.test(name) && !secondary.includes('side delts')) secondary = [...secondary, 'side delts'];
  if (/carry|farmer|suitcase/i.test(name) && !primary.includes('obliques') && !secondary.includes('obliques')) secondary = [...secondary, 'obliques'];
  return { ...m, primary, secondary };
}

// Muscles the library leaves out: [name pattern, muscle to add as "also works"].
// Squats, lunges, split squats and step-ups load the side glutes (abductors) as stabilisers.
const SUPPLEMENT = [[/squat|lunge|step[- ]?up|bulgarian|pistol/i, 'abductors']];
export function supplement(name, m) {
  for (const [re, k] of SUPPLEMENT) if (re.test(name) && !m.primary.includes(k) && !m.secondary.includes(k)) m.secondary = [...m.secondary, k];
  return m;
}
export function libMuscles(entry) {
  if (!entry) return null;
  const ok = (k) => MUSCLE[k] || k === 'shoulders';
  const primary = split(entry.muscles).filter(ok);
  const secondary = split(entry.secondary).filter((k) => ok(k) && !primary.includes(k));
  return primary.length ? refine(entry.name, supplement(entry.name, { primary, secondary })) : null;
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
  if (lm) return { ...refine(e.name, lm), source: 'library' };
  if (e.type === 'distance_time') return { primary: ['cardio'], secondary: [], source: 'guess' };
  const old = S.get('categories', e.categoryId);
  const k = old && (old.muscle || OLD[old.name.toLowerCase()]);
  if (k) return refine(e.name, supplement(e.name, { primary: [k], secondary: [], source: 'guess' }));
  const n = e.name.toLowerCase();
  for (const [word, key] of [['squat', 'quadriceps'], ['leg press', 'quadriceps'], ['lunge', 'quadriceps'], ['curl', 'biceps'], ['bench', 'chest'], ['fly', 'chest'], ['row', 'middle back'], ['pulldown', 'lats'], ['pull', 'lats'], ['lateral', 'side delts'], ['face pull', 'rear delts'], ['press', 'front delts'], ['raise', 'side delts'], ['twist', 'obliques'], ['deadlift', 'hamstrings'], ['crunch', 'abdominals'], ['plank', 'abdominals'], ['calf', 'calves'], ['shrug', 'traps'], ['pushdown', 'triceps'], ['extension', 'triceps']]) if (n.includes(word)) return refine(e.name, { primary: [key], secondary: [], source: 'guess' });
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
  // v4: 20 groups (delts and obliques split out). Re-derive what the app filled in; keep what you set,
  // only turning its "shoulders" into the right delt.
  if (S.settings.muscleModel === 2 || S.settings.muscleModel === 3) {
    await loadLib();
    for (const e of S.data.exercises) {
      if (!e.muscles?.primary?.length) continue;
      let m;
      if (e.muscleSource === 'you') m = refine(e.name, { primary: [...e.muscles.primary], secondary: [...(e.muscles.secondary || [])] });
      else m = guessMuscles(e) || refine(e.name, supplement(e.name, { primary: [...e.muscles.primary], secondary: [...(e.muscles.secondary || [])] }));
      m.primary = m.primary.filter((k) => MUSCLE[k]); m.secondary = (m.secondary || []).filter((k) => MUSCLE[k]);
      if (!m.primary.length) continue;
      await setMuscles(e, { ...m, source: e.muscleSource || m.source });
    }
    await S.saveSettings({ muscleModel: 4 });
  }
  const todo = S.data.exercises.filter((e) => !e.muscles?.primary?.length);
  if (!todo.length && S.settings.muscleModel === 4) { await tidyCategories(); return 0; }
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
  await tidyCategories();
  if (S.settings.muscleModel !== 4) await S.saveSettings({ muscleModel: 4 });
  return n;
}

// Remove categories nothing uses that aren't one of the muscle groups (old ones, and the old "Shoulders");
// keep each muscle category's name and colour current.
async function tidyCategories() {
  for (const c of [...S.data.categories]) {
    const used = S.data.exercises.some((e) => e.categoryId === c.id);
    if (c.muscle && MUSCLE[c.muscle]) { if (used) await categoryFor(c.muscle); continue; }
    if (!used) await S.del('categories', c.id);
  }
}

// Muscles an exercise works: [{ key, primary: bool }]
export function musclesOf(e) {
  if (!e) return [];
  const m = e.muscles;
  if (m?.primary?.length) return [...m.primary.map((key) => ({ key, primary: true })), ...(m.secondary || []).map((key) => ({ key, primary: false }))];
  const c = S.get('categories', e.categoryId);
  return c?.muscle ? [{ key: c.muscle, primary: true }] : [];
}

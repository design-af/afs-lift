// Starter library for a fresh install. Users can edit or delete any of it.
import { put, putMany, data, uid } from './store.js';

export const PALETTE = ['#ff6b2c', '#3fa9f5', '#9b6bff', '#2ec27e', '#f5c211', '#ff4f81', '#20c5c5', '#a3a3a3', '#c86b3c', '#6b8cff'];

const LIBRARY = {
  Chest: ['Barbell Bench Press', 'Incline Barbell Bench Press', 'Dumbbell Bench Press', 'Incline Dumbbell Press', 'Cable Fly', 'Dip|reps', 'Push-Up|reps'],
  Back: ['Deadlift', 'Barbell Row', 'Pull-Up|reps', 'Chin-Up|reps', 'Lat Pulldown', 'Seated Cable Row', 'One-Arm Dumbbell Row'],
  Shoulders: ['Overhead Press', 'Seated Dumbbell Press', 'Lateral Raise', 'Rear Delt Fly', 'Face Pull'],
  Legs: ['Back Squat', 'Front Squat', 'Romanian Deadlift', 'Leg Press', 'Walking Lunge', 'Leg Extension', 'Leg Curl', 'Standing Calf Raise'],
  Biceps: ['Barbell Curl', 'Dumbbell Curl', 'Hammer Curl', 'Cable Curl'],
  Triceps: ['Close-Grip Bench Press', 'Triceps Pushdown', 'Overhead Triceps Extension', 'Skull Crusher'],
  Core: ['Plank|time', 'Hanging Leg Raise|reps', 'Cable Crunch', 'Ab Wheel Rollout|reps'],
  Cardio: ['Run|distance_time', 'Cycle|distance_time', 'Row (Erg)|distance_time', 'Walk|distance_time', 'Jump Rope|time'],
};

export async function seedIfEmpty() {
  if (data.categories.length || data.exercises.length) return false;
  const cats = [];
  const exs = [];
  Object.entries(LIBRARY).forEach(([name, list], i) => {
    const cat = { id: uid(), name, color: PALETTE[i % PALETTE.length], order: i };
    cats.push(cat);
    list.forEach((entry) => {
      const [exName, type] = entry.split('|');
      exs.push({ id: uid(), name: exName, categoryId: cat.id, type: type || 'weight_reps', notes: '', increment: 0, rest: 0, fav: false });
    });
  });
  await putMany('categories', cats);
  await putMany('exercises', exs);
  if (!data.measures.length) {
    await putMany('measures', [
      { id: 'bodyweight', name: 'Body weight', unit: 'weight', order: 0 },
      { id: 'bodyfat', name: 'Body fat', unit: '%', order: 1 },
    ]);
  }
  return true;
}

export async function ensureCategory(name, color) {
  const n = (name || 'Uncategorised').trim() || 'Uncategorised';
  let cat = data.categories.find((c) => c.name.toLowerCase() === n.toLowerCase());
  if (!cat) {
    cat = { id: uid(), name: n, color: color || PALETTE[data.categories.length % PALETTE.length], order: data.categories.length };
    await put('categories', cat);
  }
  return cat;
}

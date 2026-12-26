// AFS Lift: 3D exercise animations from TalktoFit 3D Exercises (MIT, github.com/cihataykas/talktofit-3d-exercises;
// gym machines from gym3d, MIT). The short catalogue ships with the app; the clips, bodies and machines are
// fetched from DATA when shown. The player (three.js) loads only the first time one is shown.
import * as S from './store.js';
import { matchIn, toks } from './gvlib.js';
import cat from './data/ttf3d.json';

export const DATA = './ttf3d';
export const CREDIT = 'TalktoFit 3D (MIT)';
export const CREDIT_URL = 'https://github.com/cihataykas/talktofit-3d-exercises';

const rows = cat.rows.map(([id, name, muscles, mistakes]) => ({
  id, name, eq: '', toks: toks(name),
  muscles: muscles.map(([n, share]) => ({ name: n, share })),
  mistakes: mistakes.map(([mid, region, label]) => ({ id: mid, region, label })),
}));
export const t3On = () => S.settings.t3Animations !== false;
export const t3ById = (id) => rows.find((r) => r.id === id) || null;
export const t3Sex = () => (S.settings.t3Sex === 'female' ? 'female' : 'male');
export const t3Match = (name) => matchIn(rows, name, { eqWild: true });

// The 3D animation for one of your exercises: the one you picked ("-" = none), else a clear match by name.
export function t3For(e) {
  if (!e || !t3On()) return null;
  if (e.t3 === '-') return null;
  if (e.t3) return t3ById(e.t3);
  return t3Match(e.name) || (e.aliases || []).map(t3Match).find(Boolean) || null;
}

let lib = null;
export const loadPlayer = () => (lib ||= import('./vendor/ttf3d/index.ts'));

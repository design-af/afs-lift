// AFS Lift: exercise animations (180×180 GIFs © Gym visual, https://gymvisual.com/), loaded online from the
// exercises-dataset repository's CDN copy. Only the names/paths index (MIT) ships with the app; the GIFs
// themselves are never bundled. Every place that shows one carries the "© Gym visual" credit.
import * as S from './store.js';

let rows = null; // [{ id, name, file, eq, target, toks }]
let base = '';
export const CREDIT = '© Gym visual';
export const CREDIT_URL = 'https://gymvisual.com/';

export async function loadGv() {
  if (rows) return rows;
  const d = (await import('./data/gv.json')).default;
  base = d.base;
  rows = d.rows.map(([id, name, file, eq, target]) => ({ id, name, file, eq, target, toks: toks(name) }));
  return rows;
}
export const gvReady = () => !!rows;
export const gvById = (id) => (rows && id ? rows.find((r) => r.id === id) : null);
export const gvUrl = (r) => (r ? base + r.file : '');
export const gvOn = () => S.settings.gvAnimations !== false;

// Names are normalised the same way on both sides: hyphens, plurals and naming differences ("machine" is
// "lever" in the dataset, "lateral pulldown" is a lat pulldown, a pressdown is a pushdown).
const PHRASES = [
  [/\((?:back |side |front )?pov\)|\((?:fe)?male\)|\bv\. ?\d\b|\bversion \d\b/g, ' '],
  [/-/g, ' '], [/[()°,/]/g, ' '],
  [/\bsmith machine\b/g, 'smith'], [/\bez[ -]?bar(?:bell)?\b/g, 'ez barbell'], [/\b1 arm\b/g, 'one arm'], [/\b1 leg\b/g, 'one leg'], [/\bresistance band\b/g, 'band'], [/\bpec deck\b/g, 'lever seated fly'], [/\brdl\b/g, 'romanian deadlift'], [/\bsldl?\b/g, 'stiff leg deadlift'],
  [/\bpull ?ups?\b/g, 'pullup'], [/\bchin ?ups?\b/g, 'chinup'], [/\bpush ?ups?\b/g, 'pushup'], [/\bpull ?downs?\b/g, 'pulldown'],
  [/\blateral pulldown\b/g, 'lat pulldown'], [/\bpress ?downs?\b/g, 'pushdown'], [/\bskull ?crushers?\b/g, 'skullcrusher'], [/\bcross ?overs?\b/g, 'crossover'],
  [/\bstiff legged\b/g, 'stiff leg'], [/\b45 degrees?\b|\b45\b/g, ' '], [/\bohp\b/g, 'overhead press'], [/\bbss\b/g, 'bulgarian split squat'],
];
const SYN = { db: 'dumbbell', dumbbells: 'dumbbell', bb: 'barbell', machine: 'lever', leverage: 'lever', tricep: 'triceps', bicep: 'biceps', flye: 'fly', flyes: 'fly', flies: 'fly', sz: 'ez', ezbar: 'ez' };
const EQUIP = ['barbell', 'dumbbell', 'cable', 'lever', 'smith', 'band', 'kettlebell', 'ez', 'sled', 'trap', 'landmine'];
const FILLER = new Set(['the', 'a', 'with', 'on', 'of', 'and', 'to', 'exercise', 'standard', 'regular', 'flat', 'conventional', 'variation', 'movement', 'range', 'motion', 'full range']);
// extra words in a dataset name that make it a different variant, and ones that barely matter
const VARIANT = new Set(['bench', 'decline', 'incline', 'close', 'wide', 'narrow', 'reverse', 'one', 'single', 'alternate', 'alternating', 'side', 'twisting', 'twist', 'rotation', 'underhand', 'behind', 'neck', 'sumo', 'deficit', 'jump', 'ball', 'towel', 'assisted', 'weighted', 'drop', 'squeeze', 'spider', 'concentration', 'zottman', 'hammer', 'preacher', 'front', 'overhead', 'leg', 'knees', 'floor', 'stability', 'bosu', 'outside', 'inside', 'rear', 'upright', 'high', 'low', 'iso', 'lateral', 'cross', 'crossover', 'straight', 'blaster', 'knee']);
const MILD = new Set(['seated', 'standing', 'kneeling', 'bent', 'over', 'full', 'arm', 'arms', 'grip', 'attachment', 'rope', 'bar', 'v', 'machine', 'two', 'support', 'chest', 'supported', 'back', 'hip', 'lever']);
const TARGET = new Set(['tricep', 'bicep', 'glute', 'quad', 'hamstring', 'calf', 'pec', 'delt']);
const ODD_EQ = new Set(['band', 'kettlebell', 'trap', 'landmine']);
const stem = (w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
export function toks(name) {
  let n = ' ' + String(name).toLowerCase() + ' ';
  for (const [re, to] of PHRASES) n = n.replace(re, to);
  const out = new Set();
  for (const w0 of n.split(/\s+/).filter(Boolean)) {
    const w = stem(SYN[w0] || w0);
    for (const x of w.split(' ')) if (!FILLER.has(x)) out.add(x);
  }
  return out;
}

// Best animation for an exercise name, or null when nothing is a clear match. The equipment named in your
// exercise has to agree (a dumbbell press never gets the barbell animation), most of your words must be in
// its name, and a name that adds variant words (decline, single arm, close grip…) loses to one that doesn't.
export function gvMatch(name) {
  return rows ? matchIn(rows, name) : null;
}
// Shared with the 3D library (its rows: { toks, eq: '' }). There a name with no equipment word ("Seated Leg
// Curl") is a machine or bodyweight lift and isn't ruled out by the equipment test.
export function matchIn(list, name, { eqWild = false } = {}) {
  const rows = list;
  const want = toks(name);
  if (!want.size) return null;
  const eqWant = EQUIP.filter((q) => want.has(q));
  let best = null, bestScore = 0;
  for (const r of rows) {
    const eqHave = EQUIP.filter((q) => r.toks.has(q) || (q === 'lever' && /lever/.test(r.eq)));
    if (eqWant.length && !eqWant.every((q) => eqHave.includes(q)) && !(eqWild && !eqHave.length)) continue;
    let inter = 0;
    for (const t of want) if (r.toks.has(t)) inter++;
    const cover = inter / want.size;
    if (cover < 0.75) continue;
    let pen = 0;
    for (const t of r.toks) {
      if (want.has(t)) continue;
      pen += ODD_EQ.has(t) ? 0.3 : EQUIP.includes(t) ? 0.04 : VARIANT.has(t) ? 0.3 : TARGET.has(t) ? 0.02 : MILD.has(t) ? 0.05 : t === 'lying' ? 0.1 : 0.12;
    }
    const score = cover - pen;
    if (score > bestScore) { best = r; bestScore = score; }
  }
  return bestScore >= 0.6 ? best : null;
}

// The animation for one of your exercises: the one you picked ("-" = none), else a clear automatic match,
// remembered on the exercise once found.
export function gvFor(e) {
  if (!e || !gvOn() || !rows) return null;
  if (e.gv === '-') return null;
  if (e.gv) return gvById(e.gv);
  if (e.gvAuto !== undefined) return gvById(e.gvAuto);
  const m = gvMatch(e.name) || (e.aliases || []).map(gvMatch).find(Boolean) || null;
  S.put('exercises', { ...e, gvAuto: m?.id || '' });
  return m;
}
// Search for the picker: best name matches first.
export function gvSearch(q, limit = 40) {
  if (!rows) return [];
  const want = toks(q);
  if (!want.size) return rows.slice(0, limit);
  return rows.map((r) => { let n = 0; for (const t of want) if (r.toks.has(t) || [...r.toks].some((x) => x.startsWith(t))) n++; return { r, n }; })
    .filter((x) => x.n).sort((a, b) => b.n - a.n || a.r.toks.size - b.r.toks.size).slice(0, limit).map((x) => x.r);
}

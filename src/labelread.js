// AFS Lift: a nutrition label's numbers from the text on it, with no AI and no connection. The phone finds the text
// (LabelTextPlugin.kt); this puts it back into rows and works out which number belongs to which nutrient.
//
// A line of text: { t, p: [x, y, …] } with its four corners: top left, top right, bottom right, bottom left. The
// corners follow the writing, so a tilted or sideways photo still has them in that order.
import { MICROS, servingName } from './food.js';

// ---- rows: the name is on the left and its numbers further right, often found as separate pieces of text
const dot = (a, b) => a[0] * b[0] + a[1] * b[1], cross = (a, b) => a[0] * b[1] - a[1] * b[0], sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const unit = (v) => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l]; };
export function rowsOf(lines) {
  const ls = lines.filter((l) => l.t?.trim() && l.p?.length === 8).map((l) => {
    const [a, b, c, d] = [0, 2, 4, 6].map((i) => [l.p[i], l.p[i + 1]]), s = [(a[0] + d[0]) / 2, (a[1] + d[1]) / 2], e = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
    return { t: l.t.trim(), s, e, w: Math.hypot(...sub(e, s)), h: (Math.hypot(...sub(d, a)) + Math.hypot(...sub(c, b))) / 2 };
  });
  if (!ls.length) return [];
  const along = unit(ls.reduce((v, l) => [v[0] + l.e[0] - l.s[0], v[1] + l.e[1] - l.s[1]], [0, 0])); // the way most of the writing runs
  // each piece joins the nearest one that points at it from its left
  for (const b of ls) {
    let best = Infinity;
    for (const a of ls) {
      if (a === b) continue;
      const own = unit(sub(a.e, a.s)), dir = a.w > 4 * a.h && dot(own, along) > 0.9 ? unit([own[0] + along[0], own[1] + along[1]]) : along;
      const gap = sub(b.s, a.e), x = dot(gap, dir), y = Math.abs(cross(dir, gap)), h = Math.max(a.h, b.h);
      if (x < -0.6 * h || dot(sub(b.s, a.s), dir) <= 0 || y > 0.55 * h) continue;
      const far = y + 0.04 * Math.max(0, x);
      if (far < best) { best = far; b.left = a; }
    }
  }
  const root = (l) => { const seen = new Set(); while (l.left && !seen.has(l)) { seen.add(l); l = l.left; } return l; }, rows = new Map();
  for (const l of ls) { const r = root(l); if (!rows.has(r)) rows.set(r, []); rows.get(r).push(l); }
  return [...rows].sort(([a], [b]) => cross(along, a.s) - cross(along, b.s)).map(([, l]) => l.sort((a, b) => dot(a.s, along) - dot(b.s, along)).map((x) => x.t).join('  '));
}

// ---- the words and numbers in a row, with the usual misreadings put right
const WORDS = ['calories', 'saturated', 'cholesterol', 'sodium', 'carbohydrate', 'carbohydrates', 'dietary', 'fiber', 'fibre', 'sugars', 'protein', 'vitamin', 'calcium', 'potassium', 'serving', 'includes', 'total', 'polyunsaturated', 'monounsaturated', 'caffeine', 'added', 'energy', 'magnesium'];
function close(a, b, max) { // letters to change, add or drop, up to max
  if (Math.abs(a.length - b.length) > max) return false;
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return row[b.length] <= max;
}
const KNOWN = new Set([...WORDS, 'sugar', 'servings', 'calorie', 'carbs', 'proteins', 'vitamins', 'saturates', 'unsaturated']);
export const tidy = (s) => s.toLowerCase().replace(/µ/g, 'mc').replace(/,(?=\d{3}(?!\d))/g, '').replace(/(\d),(?=\d)/g, '$1.')
  .replace(/[a-z0-9]+/g, (w) => {
    if (!/[a-z]{2}/.test(w) || w.length < 5 || KNOWN.has(w)) return w;
    const x = w.replace(/0/g, 'o').replace(/1/g, 'l');
    return WORDS.find((k) => x[0] === k[0] && close(x, k, k.length > 7 ? 2 : 1)) || w;
  })
  // 0g read as Og, 1g as lg, 10g as 1Og, mg as rng or m9, g as q
  .replace(/(^|[\s(<])([oil|\d]+(?:\.[o\d]+)?) ?(rng|m[g9q]|mcg|g|q)(?=$|[\s).,*|%\d])/g, (_, b, n, u) => `${b}${n.replace(/o/g, '0').replace(/[il|]/g, '1')}${u === 'mcg' ? u : u === 'g' || u === 'q' ? 'g' : 'mg'}`)
  .replace(/(\d) ?ng\b/g, '$1mg').replace(/\b[o0](?:n|m|mo)g\b/g, '0mg')
  .replace(/(\d)o(?=[\d%\s]|$)/g, '$10').replace(/(\d) ?[°º]\/?[o0]/g, '$1%');

const VIT = { b1: 'thiamine?|vitamin b1', b2: 'riboflavin|vitamin b2', b3: 'niacin|vitamin b3', b5: 'pantothenic acid|vitamin b5', b6: 'vitamin b ?6', b7: 'biotin|vitamin b7', b12: 'vitamin b ?12', fo: 'folate|folic acid', va: 'vitamin a', vc: 'vitamin c', vd: 'vitamin d', ve: 'vitamin e', vk: 'vitamin k', k: 'potassium', ca: 'calcium', fe: 'iron', mg: 'magnesium', zn: 'zinc', cu: 'copper', mn: 'manganese', se: 'selenium', iod: 'iodine', cr: 'chromium', caf: 'caffeine' };
const NAMES = [
  ['', 'calories from(?: sat(?:urated)?)?(?: fat)?|calories per gram|fat cal(?:ories|s|\\.)?|trans(?: fat)?|trans-?fat|poly ?unsat(?:urated|\\.)?(?: fat)?|mono ?unsat(?:urated|\\.)?(?: fat)?|cholesterol|cholest\\.?|sugar alcohols?|erythritol|allulose|xylitol|(?:in)?soluble fib(?:er|re)|net carb(?:ohydrate)?s?|other carb(?:ohydrate)?s?|added sugars?|omega[- ]?\\d'],
  ['sf', 'sat(?:urated|\\.)? ?fat|(?:of which )?saturate[sd]|sat\\.'],
  ['f', 'total fat|fat'], ['kcal', 'calories|energy'], ['na', 'sodium'], ['salt', 'salt'],
  ['c', '(?:total )?carb(?:ohydrates?|s|\\.)?|tot\\.? carb'], ['fi', '(?:dietary )?fib(?:er|re)'], ['su', '(?:total )?sugars?'], ['p', 'proteins?'],
  ...Object.entries(VIT).sort((a, b) => b[1].length - a[1].length),
];
const NAME = new RegExp(`(?<![a-z])(?:${NAMES.map(([, re]) => `(${re})`).join('|')})(?![a-z])`, 'g');
const AMOUNT = /(<|less than|under)?\s*(?<![\d.a-z])(\d+(?:\.\d+)?)\s*(kcal|kj|cal|mcg|mg|ug|g|iu|%)?(?![a-z\d])/g;
// what comes after these isn't this food's numbers
const FOOT = /(?:not a sig|ingredients|percent daily|based on a|less than \d{2,}).*?(?= {2,}|$)/g;

// % Daily Values, today's and the ones on labels from before 2020: they tell an 8g from an 89
const DV = { f: [78, 65], sf: [20], na: [2300, 2400], c: [275, 300], fi: [28, 25], ...Object.fromEntries(MICROS.filter((m) => m[3]).map(([k, , , dv]) => [k, [dv]])) };
const fits = (k, v, pc) => DV[k].some((dv) => { const x = (100 * v) / dv; return Math.abs(x - pc) <= Math.max(VIT[k] ? 5 : 1.6, x * (VIT[k] ? 0.15 : 0.04)); });
const unitFor = Object.fromEntries(MICROS.map(([k, , u]) => [k, u]));
const TO_MG = { g: 1000, mg: 1, mcg: 0.001, ug: 0.001 };

function amounts(k, seg) {
  const all = [...seg.matchAll(AMOUNT)].map((m) => ({ less: !!m[1], v: Number(m[2]), raw: m[2], u: m[3] || '' })), pc = all.find((a) => a.u === '%')?.v ?? null;
  if (k === 'kcal') {
    const a = all.find((x) => x.u === 'kcal' || x.u === 'cal') || all.find((x) => !x.u && Number.isInteger(x.v)), j = all.find((x) => x.u === 'kj');
    return a ? { can: [a.v], pc: null } : j ? { can: [Math.round(j.v / 4.184)], pc: null } : null;
  }
  const a = all.find((x) => !/%|cal|kj|iu/.test(x.u) && x.raw.length < 6);
  if (!a) return pc == null ? null : { can: [], pc };
  const want = k === 'na' || k === 'salt' ? 'mg' : unitFor[k] || 'g', put = (v, u) => { const x = (v * (TO_MG[u] || TO_MG[want])) / TO_MG[want]; return Number((k === 'salt' ? x / 2.5 : x).toFixed(3)); };
  if (a.less) return { can: [put(a.v / 2, a.u || want)], pc }; // "less than 1g"
  // no unit usually means the g was read as a last digit: 89, 80 or 88 for 8g
  const can = [put(a.v, a.u || want)];
  if (!a.u && want === 'g' && /\d\d$/.test(a.raw)) can.unshift(put(Number(a.raw.slice(0, -1)), 'g'));
  return { can: k === 'na' ? can.filter((x) => x < 10000) : can, pc, loose: !a.u };
}

const LABELS = { kcal: 'calories', p: 'protein', c: 'carbs', f: 'fat', sf: 'saturated fat', na: 'sodium', fi: 'fiber', su: 'sugar', ...Object.fromEntries(MICROS.map(([k, l]) => [k, l.toLowerCase()])) };
const listed = (l) => l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`;

const WEIGHT = /(\d+(?:\.\d+)?) ?(g|ml|grams?)(?![a-z])/, SIZE = /serv(?:ing|\.)?,? ?size:?|size of serving:?/;
const measure = (t) => { const x = t.replace(/(\d)(?=\p{L})/gu, '$1 ').replace(/^\s*1(?=1\/[234]\b)/, '1 ').replace(/^.*(?:container|package|pack)s?[ ,:]+(?=[\d½¼¾⅓⅔])/, '').replace(/[^\p{L}\p{N}./½¼¾⅓⅔⅛ -]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/ [\d.]+ (?:g|ml|grams?)$|\.$/, ''); return !/^[\d.]+ (?:g|ml|grams?)$|\bmc?g\b/.test(x) && /^(?:about )?[\d½¼¾⅓⅔]/.test(x) && /\p{L}/u.test(x) && x.length <= 28 ? servingName(x.replace(/^about /, '')) : ''; };
function serving(rows) {
  let at = rows.findIndex((r) => SIZE.test(r)), parts;
  if (at >= 0) parts = [rows[at].slice(SIZE.exec(rows[at]).index).replace(SIZE, ''), rows[at + 1] || '', rows[at + 2] || ''];
  else { at = rows.findIndex((r) => /\bper\s+(?!100\b)[\d½¼¾⅓⅔]/.test(r)); if (at < 0) return {}; parts = [rows[at].split(/\bper\s+(?=[\d½¼¾⅓⅔])/)[1]]; }
  // the pieces of those rows that aren't another column's nutrients
  const bits = parts.flatMap((r) => r.split(/ {2,}/)).map((b) => b.split(/amount|calories/)[0].trim()).filter((b) => b && !(b.search(NAME) >= 0 && b.search(NAME) < (b.indexOf('(') + 1 || Infinity)));
  for (const [i, b] of bits.entries()) { // 2 cookies (30g)
    const m = /^(.*?)\((?:about |approx\.? )?(?:[\d.]+ ?oz ?\/ ?)?(\d+(?:\.\d+)?) ?(g|ml|grams?)?(?! ?[a-z\d%.])/.exec(b);
    if (!m) continue;
    m[1] = `${bits.slice(0, i).filter((x) => /^[\d½¼¾⅓⅔\sa-z/.]+$/.test(x)).join(' ')} ${m[1]}`;
    if (m[3]) return { said: measure(m[1]) || bits.map(measure).find(Boolean) || '', weight: m[2], vol: m[3] === 'ml' };
    if (/\d[089]$/.test(m[2])) return { said: measure(m[1]), weight: m[2].slice(0, -1), guess: true }; // (55g) read as (559)
  }
  const said = measure((bits[0] || '').split('(')[0]) || measure(bits[1] || ''), w = bits.slice(0, 2).map((b) => b.search(NAME) < 0 && WEIGHT.exec(b)).find(Boolean);
  return { said, weight: Number(w?.[1]) > 0 ? w[1] : '', vol: w?.[2] === 'ml' };
}

// → { draft, check }: a draft for the food form, and what to look at before saving it. Throws when it's no label.
export function readLabel(lines) {
  const rows = rowsOf(lines).map(tidy).map((r) => r.replace(/incl(?:udes?|\.)?[^a-z]*(?:g|mg)?[^a-z]*(?:of )?added sugars?[^a-z]*(?:%|$)?/g, ' added sugar '));
  const got = {}, kcals = [], seen = new Set(), pend = (r) => { const m = [...r.matchAll(NAME)].at(-1); return m && !/\d/.test(r.slice(m.index + m[0].length)); };
  let old = false;
  rows.forEach((row, i) => {
    if (/calories:?\s*2[.,]?000/.test(row)) old = true; // the table of daily limits under older labels
    if (old) return;
    const r = row.replace(FOOT, ' '), text = r === row && pend(r) && /^\W*\d+(?:\.\d+)? ?(?:m?c?g|%|kcal)/.test(rows[i + 1] || '') ? `${r} ${rows[i + 1]}` : r, hits = [...text.matchAll(NAME)];
    hits.forEach((m, j) => {
      const k = NAMES[m.slice(1).findIndex((x) => x != null)][0], a = k && amounts(k, text.slice(m.index + m[0].length, hits[j + 1]?.index));
      if (/^(?:sat\w*\.? ?fat|dietary fib..|total sugars?|sodium)$/.test(m[0]) && !/^\s?[a-z,.]/.test(text.slice(m.index + m[0].length))) seen.add(k);
      if (!a) return;
      if (k === 'kcal') kcals.push(a.can[0]);
      const sure = (x) => x.pc != null && DV[k] && x.can.some((v) => fits(k, v, x.pc));
      if (!got[k] || (!got[k].can.length && a.can.length) || (!sure(got[k]) && sure(a))) got[k] = a;
    });
  });
  if (got.salt && !got.na) got.na = { ...got.salt, pc: null };
  const main = ['kcal', 'p', 'c', 'f'].filter((k) => got[k]?.can.length);
  if (main.length < 2 || !rows.some((r) => /calories|nutrition|serving|daily|energy|%/.test(r))) throw new Error('No nutrition label could be read in that picture. Fill the frame with the label, hold it flat and avoid glare.');
  const unsure = new Set();
  for (const [k, a] of Object.entries(got)) {
    if (!a.can.length || a.pc == null || !DV[k]) continue;
    const ok = a.can.filter((v) => fits(k, v, a.pc));
    if (ok.length) a.can = ok.slice(0, 1);
    else if (a.loose && !a.can.some((v) => DV[k].some((dv) => 100 * v < 3 * dv * (a.pc + 1) && 300 * v > dv * (a.pc - 1)))) { a.can = []; seen.add(k); } // nowhere near: misread
    else unsure.add(k);
  }
  // what's still open is settled by what the calories say
  const v = (k, i = 0) => got[k]?.can[i] ?? got[k]?.can[0] ?? 0, read = got.kcal?.can[0];
  let best = null;
  for (const p of [0, 1]) for (const c of [0, 1]) for (const f of [0, 1]) { const x = 4 * v('p', p) + 4 * v('c', c) + 9 * v('f', f), off = read == null ? 0 : Math.abs(x - read); if (!best || off < best.off - 0.01) best = { p, c, f, off, x }; }
  const n = {};
  for (const k of Object.keys(got)) if (k !== 'salt' && got[k].can.length) n[k] = v(k, best[k] || 0);
  for (const [part, whole] of [['su', 'c'], ['fi', 'c'], ['sf', 'f']]) if (n[part] > n[whole] + 1) { const other = got[part].can.find((x) => x <= n[whole] + 1); if (other != null) n[part] = other; else { delete n[part]; unsure.delete(part); seen.add(part); } }
  // fiber and sugar alcohols carry fewer calories than other carbs, so a label may come in under the sum
  const low = best.x - 4 * (n.fi || 0), agrees = (x) => x <= best.x + Math.max(15, best.x * 0.15) && x >= low - Math.max(15, low * 0.2), macros = ['p', 'c', 'f'].every((k) => n[k] != null);
  // the calories are often printed large, apart from the word: take the lone number near it that the macros back up
  if (macros && kcals.some(agrees)) n.kcal = kcals.find(agrees);
  else if (macros) {
    const word = (r) => /(?<!\d0 ?)calories(?! from)/.test(r || ''), any = rows.some(word), near = [...rows.keys()].filter((i) => (any ? [-2, -1, 0, 1, 2].some((d) => word(rows[i + d])) : /per serving/.test(rows[i] + (rows[i - 1] || '')) || /^\d+$/.test(rows[i])));
    const nums = near.flatMap((i) => [...rows[i].matchAll(AMOUNT)]).filter((m) => (!m[3] || /cal/.test(m[3])) && !m[1] && Number(m[2]) >= 5 && agrees(Number(m[2]))).map((m) => Number(m[2]));
    if (nums.length) n.kcal = nums.sort((a, b) => Math.abs(a - best.x) - Math.abs(b - best.x))[0];
  }
  const missing = [...new Set(['kcal', 'p', 'c', 'f', ...seen])].filter((k) => n[k] == null), check = [];
  if (missing.length) check.push(`Couldn't read the ${listed(missing.map((k) => LABELS[k]))}.`);
  if (unsure.size) check.push(`Check the ${listed([...unsure].map((k) => LABELS[k]))}: ${unsure.size > 1 ? 'they don\'t' : 'it doesn\'t'} match the rest of the label.`);
  if (macros && n.kcal != null && !agrees(n.kcal)) check.push(`These macros add up to about ${Math.round(best.x)} calories, but it read ${n.kcal}.`);
  const s = serving(rows), all = rows.join('\n'), first = /per 100 ?(g|ml)/.exec(all), hundred = first && !(all.search(/per serving|serving size/) >= 0 && all.search(/per serving|serving size/) < first.index);
  if (!hundred && (s.guess || (!s.weight && !s.said))) check.push(s.guess ? 'Check the serving\'s weight.' : 'Couldn\'t read the serving size.');
  const draft = { name: '', brand: '', serving: hundred ? `100 ${first[1]}` : s.said || '', weight: hundred ? '100' : s.weight || '', vol: hundred ? first[1] === 'ml' : !!s.vol, code: '' };
  for (const [k, x] of Object.entries(n)) draft[k] = String(Number(x.toFixed(2)));
  return { draft, check };
}

// a made-up label, for the test space: rows of [x, text], read as the phone would hand them over
export const laid = (rows, tilt = 0) => {
  const turn = (x, y) => [x * Math.cos(tilt) - y * Math.sin(tilt), x * Math.sin(tilt) + y * Math.cos(tilt)].map(Math.round);
  return rows.flatMap((r, i) => r.map(([x, t]) => { const y = i * 40, w = t.length * 13; return { t, p: [...turn(x, y), ...turn(x + w, y), ...turn(x + w, y + 26), ...turn(x, y + 26)] }; }));
};
export const SAMPLE = laid([[[0, 'Nutrition Facts']], [[0, '8 servings per container']], [[0, 'Serving size'], [380, '1 bar (52g)']], [[0, 'Calories'], [460, '210']], [[380, '% Daily Value*']],
  [[0, 'Total Fat 8g'], [500, '10%']], [[20, 'Saturated Fat 2.5g'], [500, '13%']], [[20, 'Trans Fat 0g']], [[0, 'Cholesterol 5mg'], [500, '2%']], [[0, 'Sodium 160mg'], [500, '7%']], [[0, 'Total Carbohydrate 23g'], [500, '8%']],
  [[20, 'Dietary Fiber 4g'], [500, '14%']], [[20, 'Total Sugars 7g']], [[40, 'Includes 5g Added Sugars'], [500, '10%']], [[0, 'Protein 15g']], [[0, 'Vitamin D 2mcg 10%'], [320, 'Calcium 130mg 10%']], [[0, 'Iron 1.8mg 10%'], [320, 'Potassium 235mg 6%']]]);

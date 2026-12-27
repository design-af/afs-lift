// AFS Lift: food history and custom foods from MacroFactor's two exports. The food log (.csv) has a row for each food
// eaten; the other file (.xlsx) has Recipes and Custom Foods. Everything keeps its own date and time.
import * as S from './store.js';
import * as C from './calc.js';
import * as F from './food.js';

// their column → ours
const COLS = { 'calories (kcal)': 'kcal', 'protein (g)': 'p', 'carbs (g)': 'c', 'fat (g)': 'f', 'fiber (g)': 'fi', 'sugars (g)': 'su', 'saturated fat (g)': 'sf', 'sodium (mg)': 'na', 'alcohol (g)': 'al', 'caffeine (mg)': 'caf', 'potassium (mg)': 'k', 'calcium (mg)': 'ca', 'iron (mg)': 'fe', 'magnesium (mg)': 'mg', 'zinc (mg)': 'zn', 'vitamin a (mcg)': 'va', 'vitamin c (mg)': 'vc', 'vitamin d (mcg)': 'vd', 'vitamin e (mg)': 've', 'vitamin k (mcg)': 'vk', 'b6, pyridoxine (mg)': 'b6', 'folate (mcg)': 'fo', 'b12, cobalamin (mcg)': 'b12', 'copper (mg)': 'cu', 'manganese (mg)': 'mn', 'selenium (mcg)': 'se', 'b1, thiamine (mg)': 'b1', 'b2, riboflavin (mg)': 'b2', 'b3, niacin (mg)': 'b3', 'b5, pantothenic acid (mg)': 'b5' };
const slug = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
const same = (a, b) => slug(a) === slug(b);
const refOf = (name) => `mf:${slug(name)}`;
const num = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const tidy = (v) => Number(v.toPrecision(8));

// ---- the spreadsheet: a zip of XML files, read without a library
async function unzip(buf) {
  const v = new DataView(buf), out = {};
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('That spreadsheet is damaged. Export it from MacroFactor again.');
  for (let i = 0, at = v.getUint32(end + 16, true), n = v.getUint16(end + 10, true); i < n; i++) {
    const how = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), len = v.getUint16(at + 28, true), from = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, at + 46, len));
    const data = new Uint8Array(buf, from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true), size);
    if (/\.(xml|rels)$/.test(name)) out[name] = how === 0 ? new TextDecoder().decode(data) : await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    at += 46 + len + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return out;
}
const plain = (s) => s.replace(/&#x([0-9a-f]+);|&#(\d+);/gi, (_, h, d) => String.fromCodePoint(h ? parseInt(h, 16) : Number(d))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const texts = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => plain(m[1])).join('');
const attr = (tag, k) => new RegExp(`(?:^|\\s)${k}="([^"]*)"`).exec(tag)?.[1];
// → { 'Sheet name': [[cell, …], …] }
export async function readSheets(buf) {
  const z = await unzip(buf), shared = [...(z['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  const files = Object.fromEntries([...(z['xl/_rels/workbook.xml.rels'] || '').matchAll(/<Relationship\s([^>]*)>/g)].map((m) => [attr(m[1], 'Id'), attr(m[1], 'Target')]));
  const out = {};
  for (const [, tag] of (z['xl/workbook.xml'] || '').matchAll(/<sheet\s([^>]*)>/g)) {
    const file = (files[attr(tag, 'r:id')] || '').replace(/^\/?(xl\/)?/, 'xl/');
    out[plain(attr(tag, 'name') || '')] = [...(z[file] || '').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map(([, row]) => {
      const cells = [];
      for (const [, a, body = ''] of row.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const col = [...(/^[A-Z]+/.exec(attr(a, 'r') || '')?.[0] || '')].reduce((x, ch) => x * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] || '', t = attr(a, 't');
        cells[col < 0 ? cells.length : col] = t === 's' ? shared[Number(v)] || '' : t === 'inlineStr' ? texts(body) : plain(v);
      }
      return Array.from(cells, (x) => x ?? '');
    });
  }
  return out;
}

// ---- one row as a food and the amount of it
// Rows of a table as objects by lower-case column name, with the nutrients we keep in `n` (blank: not listed).
function table(rows) {
  const head = (rows[0] || []).map((h) => String(h).trim().toLowerCase());
  return rows.slice(1).map((r) => {
    const o = Object.fromEntries(head.map((h, i) => [h, String(r[i] ?? '').trim()]));
    o.n = {};
    for (const [h, k] of Object.entries(COLS)) if (o[h]) o.n[k] = num(o[h]);
    return o;
  });
}
const STD = { g: 1, gram: 1, grams: 1, oz: 28.3495, lb: 453.592 }, LIQUID = { ml: 1, 'fl oz': 29.5735 };
// Their numbers are for the whole row. They're kept per 100 g when the weight can be trusted, otherwise for one of
// whatever it was counted in: MacroFactor writes 1 or 100 g where it doesn't know a serving's weight, and some
// weights can't hold the food said to be in them.
export function foodFrom(name, unit, qty, weight, n) {
  const full = unit || 'serving', u = full.toLowerCase(), l = full.replace(/\s+-\s.*$|\s*\(.*\)$/g, '').trim() || full;
  const quick = /^quick add$/i.test(name), ref = quick ? '' : refOf(name);
  const per = (base, amount) => Object.fromEntries(Object.entries(n).map(([k, v]) => [k, tidy((v * base) / amount)]));
  if (LIQUID[u]) return { food: { ref, name, brand: '', base: 100, vol: true, n: per(100, qty * LIQUID[u]), sv: [] }, qty, u };
  const g = STD[u] || weight, all = qty * g;
  const believable = STD[u] || (g > 0 && g !== 1 && g !== 100 && (n.kcal || 0) <= all * 9.1 + 5 && (n.p || 0) + (n.c || 0) + (n.f || 0) <= all * 1.05 + 2);
  if (!believable) return { food: { ref, name, brand: '', base: 1, n: per(1, qty), sv: [{ l, g: 1, q: 1 }] }, qty, u: l };
  if (STD[u]) return { food: { ref, name, brand: '', base: 100, n: per(100, all), sv: [] }, qty, u: STD[u] === 1 ? 'g' : u };
  return { food: { ref, name, brand: '', base: 100, n: per(100, all), sv: [{ l, g, q: 1 }] }, qty, u: l };
}
const clock = (s) => { const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?/i.exec(s || ''); return m ? (m[3] ? (Number(m[1]) % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0) : Number(m[1])) * 60 + Number(m[2]) : 720; };

// → entries ready for the log. Ids come from the row itself, so reading the same export again finds them.
export function readLog(text) {
  const rows = table(C.parseCSV(text));
  if (!rows.length || !['date', 'food name', 'serving qty', 'calories (kcal)'].every((k) => k in rows[0])) throw new Error('This isn\'t MacroFactor\'s food log. It needs a row for each food, with its date, name and serving.');
  const seen = new Map(), out = [];
  for (const r of rows) {
    const date = C.normaliseDate(r.date), name = r['food name'], qty = num(r['serving qty']);
    if (!date || !name || !(qty > 0)) continue;
    const min = clock(r.time), key = `mf-${slug([date, min, name, r['serving size'], qty].join(' '))}`, k = seen.get(key) || 0;
    seen.set(key, k + 1);
    out.push({ id: `${key}-${k}`, date, min, i: C.parseIso(date).getTime() + min * 6e4 + (out.length % 6e4), ...foodFrom(name, r['serving size'], qty, num(r['serving weight (g)']), r.n) });
  }
  if (!out.length) throw new Error('No foods in this file.');
  return shareMeasures(out);
}
// A food logged by the cup one day and by the bowl another can be logged either way from now on.
function shareMeasures(entries) {
  const by = new Map();
  for (const { food } of entries) if (food.ref && food.base === 100 && !food.vol) by.set(food.ref, [...(by.get(food.ref) || []), ...food.sv]);
  for (const { food } of entries) {
    const own = new Set(food.sv.map((s) => s.l));
    if (food.ref && food.base === 100 && !food.vol) for (const s of by.get(food.ref)) if (!own.has(s.l)) { own.add(s.l); food.sv.push({ ...s }); }
  }
  return entries;
}
export async function readCustom(buf) {
  const s = await readSheets(buf), get = (n) => table(Object.entries(s).find(([k]) => same(k, n))?.[1] || []);
  if (!Object.keys(s).some((k) => same(k, 'Custom Foods') || same(k, 'Recipes'))) throw new Error('This spreadsheet has no Custom Foods or Recipes sheet from MacroFactor.');
  return {
    recipes: get('Recipes').filter((r) => r['recipe name']).map((r) => ({ name: r['recipe name'], serves: num(r['serving qty']) || 1, weight: num(r['total weight (g)']), text: r.ingredients || '', about: r.description || '', n: r.n })),
    foods: get('Custom Foods').filter((r) => r['food name']).map((r) => ({ name: r['food name'], unit: r['serving size'], qty: num(r['serving qty']) || 1, weight: num(r['serving weight (g)']), n: r.n })),
  };
}

// ---- your foods and recipes
// "Name By Brand | 8 fl oz |" → the food it names and how much
function ingredient(line, look) {
  const [what = '', much = ''] = line.split('|').map((x) => x.trim()), m = /^([\d.,/]+)\s+(.+)$/.exec(much);
  const food = look(what.replace(/\s*\(nested recipe\)$/i, '')) || look(what.replace(/\s+by\s+.*$/i, ''));
  if (!food || !m) return null;
  const u = F.unitsOf(food).find((x) => same(x.u, m[2].replace(/\s+-\s.*$|\s*\(.*\)$/g, '')));
  return u && num(m[1]) > 0 ? { food: F.bare(food), qty: num(m[1]), u: u.u } : null;
}
// The export lists a recipe's ingredients without numbers, and leaves most custom foods blank. Both are filled in
// from the food log. A recipe whose ingredients don't add up to its own total keeps the total instead.
export function build(custom, entries) {
  const last = new Map();
  for (const e of [...S.data.foodlog, ...entries]) if (!e.plan && e.food.ref) { const k = slug(e.food.name), was = last.get(k); if (!was || (e.i || 0) >= (was.i || 0)) last.set(k, e); }
  const made = new Map(), blank = [];
  const look = (name) => made.get(slug(name)) || last.get(slug(name))?.food;
  const add = (r) => { const id = refOf(r.name); made.set(slug(r.name), F.asFood({ ...r, id })); return { ...r, id }; };
  let left = [...custom.recipes];
  const recipes = [];
  // the ones made from other recipes come after those
  for (let turn = 0; left.length && turn < 9; turn++) {
    const names = new Set(left.map((r) => slug(r.name)));
    const ready = left.filter((r) => turn === 8 || !r.text.split('\n').some((l) => /\(nested recipe\)/i.test(l) && names.has(slug(l.split('|')[0].replace(/\s*\(nested recipe\)\s*$/i, '')))));
    for (const r of ready) {
      const lines = r.text.split('\n').filter((l) => l.trim()), items = lines.map((l) => ingredient(l, look)), sum = items.every(Boolean) ? F.sum(items) : null;
      const ok = lines.length && sum && Math.abs(sum.kcal - (r.n.kcal || 0)) <= Math.max(10, (r.n.kcal || 0) * 0.05);
      const whole = { ref: '', name: `${r.name}, all of it`, brand: '', base: 1, n: r.n, sv: [{ l: 'recipe', g: 1, q: 1 }] };
      recipes.push(add({ kind: 'recipe', name: r.name, serves: r.serves, weight: r.weight, items: ok ? items : [{ food: whole, qty: 1, u: 'recipe' }], notes: [r.about, ok ? '' : lines.map((l) => l.replace(/\s*\|\s*$/, '').replace(/\s*\|\s*/g, ', ')).join('\n')].filter(Boolean).join('\n\n') }));
    }
    left = left.filter((r) => !ready.includes(r));
  }
  // a custom food can be logged with its brand in front: the one food whose name ends with this one
  const branded = (name) => { const l = [...last].filter(([k]) => k.endsWith(`-${slug(name)}`)); return l.length === 1 ? l[0][1] : null; };
  const foods = [];
  for (const c of custom.foods) {
    if (made.has(slug(c.name))) continue; // it's one of the recipes
    const listed = ['kcal', 'p', 'c', 'f'].some((k) => k in c.n), exact = last.get(slug(c.name)), near = listed || exact ? null : branded(c.name), from = listed ? foodFrom(c.name, c.unit, c.qty, c.weight, c.n).food : (exact || near)?.food;
    if (!from) { blank.push(c.name); continue; }
    const f = F.bare(from);
    // the measure it was last logged with comes first, and a food counted by weight alone still needs one
    if (!f.sv.length) f.sv = [f.vol ? { l: 'cup', g: 240, q: 1 } : { l: '100 g', g: 100, q: 1 }];
    foods.push(add({ ...f, ref: refOf(c.name), kind: 'custom', name: c.name, filled: !listed, ...(near ? { via: from.name } : {}) }));
  }
  return { recipes, foods, blank };
}

// ---- what bringing it in would do
export const LIGHT = 0.6;
const mid = (l) => { const s = [...l].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
// `also`: days to add to although they have other food here. Days are 'light' when they're well under a usual day:
// under 60% of the middle one, or half the target. Those are left out of TDEE unless you say they're whole.
export function plan(st) {
  const entries = st.log || [], also = st.also || new Set(), byDay = new Map(), busy = new Map();
  for (const e of entries) { if (!byDay.has(e.date)) byDay.set(e.date, []); byDay.get(e.date).push(e); }
  for (const e of S.data.foodlog) if (!e.plan && !e.id.startsWith('mf-') && byDay.has(e.date)) busy.set(e.date, (busy.get(e.date) || 0) + 1);
  const days = [...byDay].map(([date, list]) => {
    const fresh = list.filter((e) => !S.get('foodlog', e.id)), here = busy.get(date) || 0;
    return { date, list: fresh, count: list.length, here, kcal: F.sum(list).kcal, skip: here > 0 && !also.has(date), said: S.settings.foodDays?.[date] };
  }).sort((a, b) => (a.date < b.date ? -1 : 1));
  const usual = mid(days.map((d) => d.kcal).filter((k) => k >= 50));
  for (const d of days) d.light = d.kcal < Math.max(usual * LIGHT, (F.baseTarget(d.date)?.kcal || 0) / 2);
  const own = st.custom ? build(st.custom, entries) : { recipes: [], foods: [], blank: [] }, isNew = (f) => !S.get('foods', f.id);
  return { days, entries: days.filter((d) => !d.skip).flatMap((d) => d.list), clash: days.filter((d) => d.here && d.list.length), recipes: own.recipes.filter(isNew), foods: own.foods.filter(isNew), had: own.recipes.concat(own.foods).filter((f) => !isNew(f)).length, blank: own.blank };
}
export const counted = (d, whole = {}) => whole[d.date] ?? !d.light;
// Saves it. `whole`: date → true/false where you said so. → undo()
export async function bringIn(p, whole = {}) {
  const was = S.settings.foodDays || {}, marks = { ...was };
  for (const d of p.days) {
    if (d.skip || !d.list.length || d.said) continue;
    if (!counted(d, whole)) marks[d.date] = 'part'; else if (d.light) marks[d.date] = 'full';
  }
  const foods = [...p.recipes, ...p.foods.map(({ filled, via, ...f }) => f)];
  const added = Object.keys(marks).filter((k) => !(k in was));
  await S.putMany('foods', foods);
  await S.putMany('foodlog', p.entries.map((e) => ({ ...e, food: F.bare(e.food) })));
  await S.saveSettings({ foodDays: marks });
  return async () => {
    await S.delMany('foodlog', p.entries.map((e) => e.id));
    await S.delMany('foods', foods.map((f) => f.id));
    const now = { ...(S.settings.foodDays || {}) };
    for (const k of added) delete now[k];
    await S.saveSettings({ foodDays: now });
  };
}

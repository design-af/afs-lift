// AFS Lift: where foods come from. Common foods ship with the app (USDA SR28, public domain, works offline);
// src/usda.js adds the USDA's current ones once you have a key.
// Brands and barcodes are looked up online: Open Food Facts (ODbL), USDA FoodData Central (CC0) and, for
// supplements, the NIH Dietary Supplement Label Database.
import { CapacitorHttp } from '@capacitor/core';
import * as S from './store.js';
import { askClaude } from './claude.js';
import { PILL, settle } from './labels.js';
import { isNative } from './native.js';
import { kcalOf, latest, nameOf, normCode, perPill, rank, ranked, respell, searchRow, words, zero } from './food.js';

let rows = null, loading = null;
const PLAIN = /, (raw|fresh|cooked|plain)\b/;
// USDA writes brands in capitals ("KEEBLER, …")
const BRAND = /\b[A-Z][A-Z'&]{3,}\b/;
const tidy = (s) => s.replace(/, (enriched|unenriched|not fortified)\b/g, '').replace(/ \(includes [^)]*\)/g, '').replace('broilers or fryers, ', '');
const MICRO = ['k', 'ca', 'fe', 'mg', 'zn', 'va', 'vc', 'vd', 've', 'vk', 'b6', 'fo', 'b12', 'cu', 'mn', 'se', 'b1', 'b2', 'b3', 'b5'];
export function toRow([id, name, also, kcal, p, c, f, fi, su, sf, na, sv, micro, caf, everyday]) {
  const food = { ref: 'sr:' + id, name: tidy(name), brand: '', base: 100, n: { kcal, p, c, f, fi, su, sf, na, al: 0, caf, ...Object.fromEntries(MICRO.map((k, i) => [k, micro[i] || 0])) }, sv: sv.map(([g, l, q]) => ({ l, g, ...(q ? { q } : {}) })) };
  // how likely it's what you mean: plain foods up; brands, commodity and odd entries down
  const b = everyday ? 12 : (PLAIN.test(name) ? 1.5 : 0) + (sv.length ? 1 : 0) - (BRAND.test(name.replace(/\bUSDA\b/, 'XXXXX')) ? 5 : 0) - (/frozen|canned|dried|dehydrated|imitation|babyfood|restaurant|separable|with salt|sauce|powder/i.test(name) ? 2 : 0);
  return { t: words(name), o: words(also), b, food, brand: !everyday && BRAND.test(name.replace(/\bUSDA\b/, '')) };
}
export function loadCommon() {
  return (loading ||= import('./data/foods.json', { with: { type: 'json' } }).then((m) => { rows = m.default.map(toRow); return rows; }));
}
export const commonReady = () => !!rows;
// the USDA's current foods, downloaded by src/usda.js
let extra = [];
const same = (f) => `${f.name}|${Math.round(f.n.kcal / 8)}`.toLowerCase();
export const baseId = (f) => f.fc || f.ref;
export function setExtra(foods) {
  extra = (foods || []).map((food) => ({ t: words(food.name), o: [], b: (food.fc ? 0 : 1) - (/\bNS as to\b|babyfood|baby food|infant/i.test(food.name) ? 4 : 0) - (/frozen|canned|dried|imitation|with salt|powder/i.test(food.name) ? 2 : 0), food }));
}
// plain words foods are known by, for putting typos right and telling a brand from a food
let vocab = null, vocabOf = null, vocabRows = null;
function plainWords() {
  if (vocab && vocabOf === extra && vocabRows === rows) return vocab;
  vocab = new Map(); vocabOf = extra; vocabRows = rows;
  for (const r of [...(rows || []), ...extra]) if (!r.brand) for (const w of new Set([...r.t, ...r.o])) vocab.set(w, (vocab.get(w) || 0) + 1);
  return vocab;
}
export function respelled(q) {
  if (!rows) return null;
  const v = new Map(plainWords());
  for (const f of [...S.data.foods, ...latest(400)]) for (const w of words(`${f.name} ${nameOf(f)} ${f.brand || ''}`)) v.set(w, (v.get(w) || 0) + 1);
  return respell(q, v);
}
// true when a word you typed is one of these foods' brands and not simply a kind of food
export const typedBrand = (q, foods) => { const v = plainWords(), qs = words(q).filter((w) => w.length > 2 && !v.has(w)); return foods.some((f) => { const b = words(f.brand); return qs.some((w) => b.some((x) => x.startsWith(w))); }); };
export const everyday = () => (rows || []).filter((r) => r.b >= 12).map((r) => r.food);
export const searchCommon = (q, limit) => scoredCommon(q, limit).map((x) => x.food);
export function scoredCommon(q, limit = 30) {
  if (!rows) return [];
  const seen = new Set();
  return ranked(extra.length ? [...rows, ...extra] : rows, q, limit * 2).filter(({ food }) => { const k = same(food); return !seen.has(k) && seen.add(k); }).slice(0, limit);
}

// ---- online
const badKey = () => new Error('The USDA didn\'t accept that key. Check it in Settings, under Macros.');
export async function getJson(url) {
  const usda = url.includes('api.nal.usda.gov');
  if (isNative) {
    // through Android, so sites that don't allow web pages to call them still answer
    const r = await CapacitorHttp.get({ url, headers: { 'User-Agent': 'WorkoutFoodLog/1.0', Accept: 'application/json' }, connectTimeout: 10000, readTimeout: 15000 });
    if (r.status === 404) return null;
    if (r.status === 429) throw new Error('Too many lookups for now. Try again in a while.');
    if (usda && r.status === 403) throw badKey();
    if (r.status >= 400) throw new Error(`The food database answered ${r.status}`);
    return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  }
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (r.status === 404) return null;
  if (r.status === 429) throw new Error('Too many lookups for now. Try again in a while.');
  if (usda && r.status === 403) throw badKey();
  if (!r.ok) throw new Error(`The food database answered ${r.status}`);
  return r.json();
}
const num = (v) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? x : 0; };
const cased = (s) => { const t = String(s || '').trim(); return t && t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s,(-])([a-z])/g, (m, a, b) => a + b.toUpperCase()) : t; };

// Open Food Facts gives everything per 100 g in grams
const OFF = { caf: ['caffeine', 1e3], k: ['potassium', 1e3], ca: ['calcium', 1e3], fe: ['iron', 1e3], mg: ['magnesium', 1e3], zn: ['zinc', 1e3], va: ['vitamin-a', 1e6], vc: ['vitamin-c', 1e3], vd: ['vitamin-d', 1e6], ve: ['vitamin-e', 1e3], vk: ['vitamin-k', 1e6], b6: ['vitamin-b6', 1e3], fo: ['vitamin-b9', 1e6], b12: ['vitamin-b12', 1e6], cu: ['copper', 1e3], mn: ['manganese', 1e3], se: ['selenium', 1e6], iod: ['iodine', 1e6], cr: ['chromium', 1e6], b1: ['vitamin-b1', 1e3], b2: ['vitamin-b2', 1e3], b3: ['vitamin-pp', 1e3], b5: ['pantothenic-acid', 1e3], b7: ['biotin', 1e6], o3: ['omega-3-fat', 1e3], epa: ['eicosapentaenoic-acid', 1e3], dha: ['docosahexaenoic-acid', 1e3] };
export function fromOff(p) {
  const m = p?.nutriments;
  const name = p?.product_name_en || p?.product_name;
  if (!m || !name) return null;
  const kcal = m['energy-kcal_100g'] ?? (m.energy_100g != null ? m.energy_100g / 4.184 : null);
  // (vitamin labels often leave calories out)
  if (kcal == null && m.proteins_100g == null && !Object.values(OFF).some(([x]) => m[x + '_100g'] > 0)) return null;
  const vol = String(p.serving_quantity_unit || '').toLowerCase() === 'ml' || /\bml\b/i.test(p.serving_size || '');
  const g = num(p.serving_quantity);
  return settle({
    ref: 'off:' + p.code, code: String(p.code), name: String(name).trim(), brand: String(Array.isArray(p.brands) ? p.brands[0] || '' : p.brands || '').split(',')[0].trim(), base: 100, ...(vol ? { vol: true } : {}),
    n: { kcal: num(kcal), p: num(m.proteins_100g), c: num(m.carbohydrates_100g), f: num(m.fat_100g), fi: num(m.fiber_100g), su: num(m.sugars_100g), sf: num(m['saturated-fat_100g']), na: num(m.sodium_100g) * 1000, al: 0, ...Object.fromEntries(Object.entries(OFF).map(([k, [x, by]]) => [k, num(m[x + '_100g']) * by])) },
    sv: g > 0 ? [{ l: 'serving', g }] : [],
  }, p.serving_size || '');
}
const FDC = { 1008: 'kcal', 1003: 'p', 1005: 'c', 1004: 'f', 1079: 'fi', 2000: 'su', 1258: 'sf', 1093: 'na', 1018: 'al', 1057: 'caf', 1092: 'k', 1087: 'ca', 1089: 'fe', 1090: 'mg', 1095: 'zn', 1106: 'va', 1162: 'vc', 1114: 'vd', 1109: 've', 1185: 'vk', 1175: 'b6', 1177: 'fo', 1178: 'b12', 1098: 'cu', 1101: 'mn', 1103: 'se', 1100: 'iod', 1096: 'cr', 1165: 'b1', 1166: 'b2', 1167: 'b3', 1170: 'b5', 1176: 'b7', 1278: 'epa', 1272: 'dha' };
const GRAMS = new Set(['epa', 'dha']); // the USDA gives these in g
// Foundation foods often give these under another method's number instead: energy (Atwater, specific then general),
// carbs by summation, fiber (AOAC 2011.25), total sugars
const FDC_ELSE = { kcal: [2048, 2047], c: [1050], fi: [2033], su: [1063] };
// the list of basic foods names nutrients by the older table's numbers
const OLD_NO = { 208: 1008, 958: 2048, 957: 2047, 203: 1003, 205: 1005, '205.2': 1050, 204: 1004, 291: 1079, 293: 2033, 269: 2000, '269.3': 1063, 606: 1258, 307: 1093, 221: 1018, 262: 1057, 306: 1092, 301: 1087, 303: 1089, 304: 1090, 309: 1095, 320: 1106, 401: 1162, 328: 1114, 323: 1109, 430: 1185, 415: 1175, 417: 1177, 418: 1178, 312: 1098, 315: 1101, 317: 1103, 314: 1100, 310: 1096, 404: 1165, 405: 1166, 406: 1167, 410: 1170, 416: 1176, 629: 1278, 621: 1272 };
const plainName = (s) => String(s).replace(/, NFS$/i, '').replace(/, (enriched|unenriched)\b/g, '').trim();
// a basic food from the USDA's list; fc is its survey code, which outlives the id it gets in each release
export function fromAbridged(x) {
  const nut = (x?.foodNutrients || []).map((y) => ({ nutrientId: OLD_NO[y.number ?? y.nutrientNumber], value: y.amount ?? y.value })).filter((y) => y.nutrientId);
  const f = x?.fdcId && fromFdc({ ...x, foodNutrients: nut });
  // some lab entries measure only a few minerals: no use in a food log
  if (!f || !nut.some((y) => [1008, 2047, 2048].includes(y.nutrientId)) && !(f.n.p || f.n.c || f.n.f)) return null;
  if (!f.n.kcal) f.n.kcal = kcalOf(f.n);
  for (const k of Object.keys(f.n)) f.n[k] = Number(f.n[k].toFixed(k === 'kcal' ? 0 : 2));
  return { ref: f.ref, name: plainName(x.description), brand: '', base: 100, n: f.n, sv: [], ...(x.foodCode ? { fc: String(x.foodCode) } : {}) };
}
// household measures: "1 cup, sliced" of 150 g, or 0.5 "cup"
export function measures(list) {
  const out = [];
  for (const p of [...(list || [])].sort((a, b) => (a.sequenceNumber ?? a.rank ?? 99) - (b.sequenceNumber ?? b.rank ?? 99))) {
    const g = num(p.gramWeight), unit = p.measureUnit?.name || p.measureUnitName || '', mod = /^\d+$/.test(p.modifier || '') ? '' : p.modifier || '';
    const text = p.portionDescription || p.disseminationText || [p.amount || 1, unit === 'undetermined' ? '' : unit === 'RACC' ? 'usual serving' : unit, mod].filter(Boolean).join(' ');
    if (!(g > 0) || /quantity not specified/i.test(text)) continue;
    const m = /^([\d.]+)\s+(.+)$/.exec(text.trim()), count = m && Number(m[1]) > 0 ? Number(m[1]) : 1;
    const l = (m ? m[2] : text).replace(/tablespoon/g, 'tbsp').replace(/teaspoon/g, 'tsp').replace(/\s*\([^)]*\)?/g, '').trim().slice(0, 28);
    if (!l || /^[\d.]+$/.test(l) || /^(g|gram|oz|ounce|lb)s?$/i.test(l) || out.some((o) => o.l === l)) continue;
    out.push({ l, g: Number((g / count).toFixed(2)), ...(count > 1 ? { q: count } : {}) });
    if (out.length === 8) break;
  }
  return out;
}
// the list leaves measures out, so they're looked up when you open the food
export async function withMeasures(food) {
  const j = await getJson(`https://api.nal.usda.gov/fdc/v1/food/${encodeURIComponent(food.ref.slice(4))}?api_key=${encodeURIComponent(S.settings.usdaKey || 'DEMO_KEY')}`);
  return { ...food, sv: measures(j?.foodPortions) };
}
export function fromFdc(x) {
  if (!x?.description) return null;
  const n = zero();
  const got = {};
  for (const y of x.foodNutrients || []) { const id = y.nutrientId ?? y.nutrient?.id, v = y.value ?? y.amount; if (id && v != null) got[id] = v; }
  for (const [id, k] of Object.entries(FDC)) if (got[id] != null) n[k] = num(got[id]) * (GRAMS.has(k) ? 1000 : 1);
  for (const [k, ids] of Object.entries(FDC_ELSE)) if (!n[k]) n[k] = num(got[ids.find((i) => got[i] != null)]);
  const unit = String(x.servingSizeUnit || '').toLowerCase();
  const vol = /^ml/.test(unit), mg = /^mg/.test(unit), g = num(x.servingSize) / (mg ? 1000 : 1);
  const pill = PILL.test(`${x.description} ${x.foodCategory || ''} ${x.householdServingFullText || ''}`);
  const label = String(x.householdServingFullText || '').toLowerCase().trim();
  const m = /^([\d.]+)\s+([a-z].*)$/.exec(label);
  const count = m && Number(m[1]) > 0 ? Number(m[1]) : 1;
  const known = g > 0.02 && (vol || mg || /^gr?m?$/.test(unit));
  // a pill whose weight isn't given can't be turned into a dose: its numbers are for 100 g of pills
  if (pill && (!known || (g > 20 && /tablet|soft ?gel|capsule|caplet|fish oil/i.test(`${x.description} ${x.householdServingFullText || ''}`)))) return null;
  if (pill && !vol && perPill(n, g)) {
    return { ref: 'fdc:' + x.fdcId, code: x.gtinUpc || '', name: cased(x.description), brand: cased(x.brandName || x.brandOwner || ''), base: 1, n, sv: [{ l: m && !/^(g|oz|onz|grm|mg|ml)\b/.test(m[2]) && count === 1 ? m[2].slice(0, 28) : 'serving', g: 1 }] };
  }
  const sv = known ? [{ l: 'serving', g }, ...(m && !/^(g|oz|onz|grm|mg|ml|serving)\b/.test(m[2]) ? [{ l: m[2].slice(0, 28), g: g / count, ...(count !== 1 ? { q: count } : {}) }] : [])] : [];
  return settle({ ref: 'fdc:' + x.fdcId, code: x.gtinUpc || '', name: cased(x.description), brand: cased(x.brandName || x.brandOwner || ''), base: 100, ...(vol ? { vol: true } : {}), n, sv }, label);
}
const fdcUrl = (q, size) => `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(S.settings.usdaKey || 'DEMO_KEY')}&query=${encodeURIComponent(q)}&dataType=Branded&pageSize=${size}&requireAllWords=true`;
const OFF_FIELDS = 'code,product_name,product_name_en,brands,nutriments,serving_size,serving_quantity,serving_quantity_unit';

export async function searchBrands(q) {
  const j = await getJson(fdcUrl(q, 40));
  // the same product is often listed again under each package size
  const seen = new Set();
  const list = (j?.foods || []).map(fromFdc).filter((f) => {
    if (!f) return false;
    const k = `${f.name}|${f.brand}|${Math.round(f.n.kcal)}|${Math.round(f.n.p)}`.toLowerCase();
    return seen.has(k) ? false : seen.add(k);
  });
  // closest names first; whatever only matched on its ingredients goes last
  const best = rank(list.map((f) => searchRow(f)), q, 40), top = new Set(best);
  return [...best, ...list.filter((f) => !top.has(f))].slice(0, 25);
}
// → a food, or null when neither database knows it; throws when neither could be reached
// With your own key the USDA's label data, which manufacturers send in, goes first and Open Food Facts fills the gaps.
export async function lookupCode(code) {
  const off = async () => { const j = await getJson(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${OFF_FIELDS}`); return (j?.status === 1 && fromOff(j.product)) || null; };
  const usda = async () => {
    // the USDA lists codes at different lengths, padded with zeros
    const bare = normCode(code), asks = [...new Set([code, bare.padStart(12, '0'), bare.padStart(14, '0')])];
    for (const c of asks) {
      const hit = ((await getJson(fdcUrl(c, 10)))?.foods || []).find((x) => normCode(x.gtinUpc) === bare);
      const food = hit && fromFdc(hit);
      if (hit) return food && { ...food, code }; // a pill with no dose there may have one in the other database
      if (!S.settings.usdaKey) break; // the shared key has few lookups to spend
    }
    return null;
  };
  let failed = null;
  for (const ask of S.settings.usdaKey ? [usda, off] : [off, usda]) {
    try { const f = await ask(); if (f) return f; } catch (e) { failed ||= e; }
  }
  if (failed) throw failed;
  return null;
}

// ---- supplement labels: the NIH's Dietary Supplement Label Database (public domain, no key)
const DSLD = 'https://api.ods.od.nih.gov/dsld/v9';
const DSLD_NAMES = [[/^caffeine\b/, 'caf'], [/^calories$/, 'kcal'], [/^protein\b/, 'p'], [/^total carbohydrates?$/, 'c'], [/^total fat$/, 'f'], [/^(dietary fib(er|re)|fiber)$/, 'fi'], [/^(total )?sugars?$/, 'su'], [/^saturated fat$/, 'sf'], [/^sodium\b/, 'na'], [/^potassium\b/, 'k'], [/^calcium\b/, 'ca'], [/^iron\b/, 'fe'], [/^magnesium\b/, 'mg'], [/^zinc\b/, 'zn'], [/^vitamin a\b/, 'va'], [/^vitamin c\b/, 'vc'], [/^vitamin d/, 'vd'], [/^vitamin e\b/, 've'], [/^vitamin k/, 'vk'], [/^vitamin b-?6\b/, 'b6'], [/^(folate|folic acid)\b/, 'fo'], [/^vitamin b-?12\b/, 'b12'], [/^copper\b/, 'cu'], [/^manganese\b/, 'mn'], [/^selenium\b/, 'se'], [/^iodine\b/, 'iod'], [/^chromium\b/, 'cr'], [/^(thiamine?|vitamin b-?1)\b/, 'b1'], [/^(riboflavin|vitamin b-?2)\b/, 'b2'], [/^(niacin|vitamin b-?3)\b/, 'b3'], [/^(pantothenic acid|vitamin b-?5)\b/, 'b5'], [/^(biotin|vitamin b-?7)\b/, 'b7'], [/^(total )?omega-?3\b/, 'o3'], [/^(epa|eicosapentaenoic acid)\b/, 'epa'], [/^(dha|docosahexaenoic acid)\b/, 'dha']];
const MCG = new Set(['va', 'vd', 'vk', 'fo', 'b12', 'se', 'iod', 'cr', 'b7']), IU = { va: 0.3, vd: 0.025, ve: 0.67 };
export function fromDsld(x) {
  if (!x?.fullName) return null;
  const n = zero(), other = [];
  let unit = 'serving', count = 1;
  const walk = (list) => { for (const r of list || []) {
    const q = r.quantity?.[0], name = String(r.name || '').trim(), v = num(q?.quantity);
    if (q?.servingSizeQuantity > 0 && q.servingSizeUnit) { count = num(q.servingSizeQuantity); unit = q.servingSizeUnit; }
    const k = DSLD_NAMES.find(([re]) => re.test(name.toLowerCase()))?.[1];
    if (k && v && !n[k]) {
      const u = String(q.unit || '').toLowerCase(), mg = /^mcg|^µg|^ug|microgram/.test(u) ? v / 1000 : /^(g|gram)/.test(u) ? v * 1000 : v;
      n[k] = /^iu/.test(u) ? v * (IU[k] || 0) : k === 'kcal' ? v : ['p', 'c', 'f', 'fi', 'su', 'sf'].includes(k) ? mg / (/^(g|gram)/.test(u) || /^mg|^mcg/.test(u) ? 1000 : 1) : MCG.has(k) ? mg * 1000 : mg;
    } else if (!k && v) other.push(`${name} ${v} ${q.unit || ''}`.trim());
    walk(r.nestedRows);
  } };
  walk(x.ingredientRows);
  const l = String(unit).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z ]/g, '').trim() || 'serving';
  // measured per serving; one unit of it is a capsule, scoop…
  const one = count > 0 ? count : 1;
  return { ref: 'dsld:' + x.id, name: cased(x.fullName), brand: cased(x.brandName || ''), base: 1, n: Object.fromEntries(Object.entries(n).map(([k, v]) => [k, v / one])), sv: [{ l, g: 1, ...(one !== 1 ? { q: one } : {}) }], ...(x.upcSku ? { code: String(x.upcSku).replace(/\D/g, '') } : {}), about: other.slice(0, 6).join(', ') };
}
export async function searchSupps(q) {
  const j = await getJson(`${DSLD}/search-filter?q=${encodeURIComponent(q)}&size=12`);
  // the search only gives names, so each label is read for what's in it
  const got = await Promise.allSettled((j?.hits || []).slice(0, 8).map((h) => getJson(`${DSLD}/label/${encodeURIComponent(h._id)}`)));
  return got.map((r) => r.status === 'fulfilled' && fromDsld(r.value)).filter(Boolean);
}

// ---- "two eggs, toast with butter and a flat white": Claude turns it into foods with estimated amounts
const DESCRIBE_TOOL = {
  name: 'log_foods', description: 'The foods in the meal, one entry per food.',
  input_schema: { type: 'object', required: ['foods'], properties: { foods: { type: 'array', items: { type: 'object', required: ['name', 'grams', 'kcal', 'protein', 'carbs', 'fat'], properties: {
    name: { type: 'string', description: 'Short plain name, e.g. "Scrambled eggs".' }, measure: { type: 'string', description: 'How the person counted it, singular, e.g. "egg", "slice", "cup". Leave out for plain weights.' }, count: { type: 'number', description: 'How many of that measure.' },
    grams: { type: 'number', description: 'Total grams eaten of this food.' }, kcal: { type: 'number', description: 'Total kcal for that amount.' }, protein: { type: 'number' }, carbs: { type: 'number' }, fat: { type: 'number' }, fiber: { type: 'number' }, caffeine: { type: 'number', description: 'Total mg of caffeine, if any.' } } } } } },
};
export function fromDescribed(x) {
  const g = num(x.grams);
  if (!x.name || !(g > 0)) return null;
  const k = 100 / g, count = num(x.count);
  const food = { ref: '', est: true, name: String(x.name).slice(0, 80), brand: '', base: 100, n: { kcal: num(x.kcal) * k, p: num(x.protein) * k, c: num(x.carbs) * k, f: num(x.fat) * k, fi: num(x.fiber) * k, su: 0, sf: 0, na: 0, al: 0, caf: num(x.caffeine) * k }, sv: x.measure && count > 0 ? [{ l: String(x.measure).slice(0, 24), g: g / count }] : [] };
  return { food, ...(food.sv.length ? { qty: count, u: food.sv[0].l } : { qty: Math.round(g), u: 'g' }) };
}
export async function describe(text) {
  const r = await askClaude(DESCRIBE_TOOL, `Split this meal into foods and estimate each one's amount and nutrition. Use the amounts given; where there are none, assume an ordinary adult portion. Cooking fat counts only if it's mentioned or the dish always has it.\n\nMeal: ${text}`);
  const list = (r?.foods || []).map(fromDescribed).filter(Boolean);
  if (!list.length) throw new Error('Claude didn\'t find any foods in that. Try adding more detail.');
  return list;
}

// ---- a picture of a meal, a nutrition label or a barcode
const N = { type: 'number' };
const PHOTO_TOOL = {
  name: 'read_food_photo', description: 'What the photo shows and the numbers from it.',
  input_schema: { type: 'object', required: ['kind'], properties: {
    kind: { type: 'string', enum: ['meal', 'label', 'barcode', 'none'], description: 'label: a nutrition facts panel is readable. barcode: the digits under a barcode are readable and there is no readable panel. meal: food or drink to estimate. none: nothing to log.' },
    barcode: { type: 'string', description: 'The digits printed under a barcode, if every one is readable.' },
    label: { type: 'object', description: 'For kind label: what is printed for one serving. Leave out anything not printed; never work a number out.', properties: { name: { type: 'string' }, brand: { type: 'string' }, serving: { type: 'string', description: 'The household measure for one serving, e.g. "bar", "2 cookies", "cup".' }, weight: { ...N, description: 'Weight of one serving in g, or ml for drinks.' }, ml: { type: 'boolean', description: 'true when that weight is in ml.' }, kcal: N, protein: N, carbs: N, fat: N, fiber: N, sugar: N, saturated: N, sodium: { ...N, description: 'mg' }, caffeine: { ...N, description: 'mg' } } },
    foods: { ...DESCRIBE_TOOL.input_schema.properties.foods, description: 'For kind meal: one entry per food.' } } },
};
// → { kind: 'barcode', code } | { kind: 'label', draft } for the food form | { kind: 'meal', items }
export function fromPhoto(r) {
  const code = String(r?.barcode || '').replace(/\D/g, ''), good = code.length >= 8 && code.length <= 14 ? code : '';
  const l = r?.label, s = (v) => (v == null || v === '' || !(Number(v) >= 0) ? '' : String(Number(v)));
  if (r?.kind === 'label' && l && [l.kcal, l.protein, l.carbs, l.fat].some((v) => v != null)) {
    return { kind: 'label', draft: { name: String(l.name || '').slice(0, 80), brand: String(l.brand || '').slice(0, 60), serving: String(l.serving || '').slice(0, 28), weight: s(l.weight), vol: !!l.ml, code: good, kcal: s(l.kcal), p: s(l.protein), c: s(l.carbs), f: s(l.fat), fi: s(l.fiber), su: s(l.sugar), sf: s(l.saturated), na: s(l.sodium), caf: s(l.caffeine) } };
  }
  if (r?.kind === 'barcode' && good) return { kind: 'barcode', code: good };
  const items = (r?.foods || []).map(fromDescribed).filter(Boolean);
  if (items.length) return { kind: 'meal', items };
  throw new Error(r?.kind === 'barcode' ? 'The numbers under the barcode aren\'t clear. Try closer, or type them in.' : 'Claude didn\'t find any food in that picture. Try another angle.');
}
export async function readPhoto(data, type, note = '') {
  return fromPhoto(await askClaude(PHOTO_TOOL, [
    { type: 'image', source: { type: 'base64', media_type: type, data } },
    { type: 'text', text: `This is a photo of something I'm logging in my food diary. For a meal, split it into foods and estimate how much of each is there from the plate, cutlery and packaging, then its nutrition; count cooking fat you can see or that the dish always has. For a nutrition label, copy one serving's numbers exactly.${note.trim() ? `\n\nMy note about it: ${note.trim()}` : ''}` },
  ]));
}

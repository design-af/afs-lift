// AFS Lift: asking Claude what to eat. What goes in the question, and turning the answer into foods for the plate.
// Screens are in src/ui/food-ask.js.
import * as F from './food.js';
import { askClaude, askWeb } from './claude.js';

const N = { type: 'number' };
export const TOOL = {
  name: 'suggest_meals', description: 'What the person could eat: up to three options, best first.',
  input_schema: { type: 'object', required: ['options'], properties: {
    problem: { type: 'string', description: 'Only when you can\'t suggest anything, e.g. the menu can\'t be read or no such restaurant turns up: say why in one plain sentence, and leave options empty.' },
    where: { type: 'string', description: 'The restaurant\'s name, if there is one.' },
    options: { type: 'array', items: { type: 'object', required: ['title', 'foods'], properties: {
      title: { type: 'string', description: 'Short name for the meal or order.' },
      how: { type: 'string', description: 'At most two short sentences. At a restaurant: how to order it, with any change to ask for. At home: how to make it.' },
      foods: { type: 'array', description: 'One entry per food, or per thing ordered. Totals for the whole amount.', items: { type: 'object', required: ['name', 'kcal', 'protein', 'carbs', 'fat', 'basis'], properties: {
        name: { type: 'string', description: 'Short plain name; at a restaurant, the name on the menu.' },
        staple: { type: 'string', description: 'If this is one of the foods the person has in, its name exactly as listed.' },
        measure: { type: 'string', description: 'What it is counted in, singular, e.g. "taco", "cup". Leave out for plain weights.' }, count: { ...N, description: 'How many of that measure.' },
        grams: { ...N, description: 'Total grams. Leave out for something ordered whose weight isn\'t known.' },
        kcal: N, protein: N, carbs: N, fat: N, fiber: N, sodium: { ...N, description: 'mg' }, alcohol: { ...N, description: 'g of pure alcohol, if any' }, caffeine: { ...N, description: 'mg, if any' },
        basis: { type: 'string', enum: ['published', 'menu', 'estimate'], description: 'published: calories and macros all read on a page you found, for this item and size. menu: calories printed on the photographed menu, macros estimated. estimate: anything else, including numbers you remember.' },
        source_url: { type: 'string', description: 'For published: the exact address of that page.' } } } } } } } } },
};

const r = (v) => Math.round(Math.max(0, v || 0));
// what's left of the day and how much of it this meal may use; null without calories in the target
export function budget(left, share = 1) {
  if (!left || left.kcal == null) return null;
  return Object.fromEntries(['kcal', 'p', 'c', 'f'].filter((k) => left[k] != null).map((k) => [k, r(left[k] * share)]));
}
export function question({ kind, text = '', place = '', pics = 0, rules = '', budget: b = null, clock = '', staples = [], before = null, change = '' }) {
  const out = kind === 'out', l = [];
  l.push(out ? 'I\'m eating at a restaurant. Tell me what to order.' : 'Suggest something for me to eat, as foods with amounts I can log.');
  if (out && place) l.push(`Restaurant: ${place}`);
  if (pics) l.push(`The ${pics === 1 ? 'photo shows' : `${pics} photos show`} the menu. Suggest only things you can read on it, by the names it uses.`);
  if (out && place) l.push(`Search the web for this restaurant's own nutrition information first, then for its menu. ${pics ? 'The photographed menu decides what\'s on offer.' : 'Suggest only things it really sells; if you can\'t find its menu, say in "how" that the dish is a guess at what a place like this serves.'}`);
  if (out) l.push('For anything you estimate, count the cooking fat, dressing and sides a restaurant portion normally comes with. Don\'t estimate low.');
  if (text) l.push(`What I'd like: ${text}`);
  if (rules) l.push(`Always keep in mind: ${rules}\nIf that names an allergy, leave out dishes that usually contain it, and say to check with ${out ? 'the staff' : 'the label'}.`);
  if (clock) l.push(`It's for about ${clock}.`);
  if (b) {
    const m = [b.p != null ? `${b.p} g protein` : '', b.c != null ? `${b.c} g carbs` : '', b.f != null ? `${b.f} g fat` : ''].filter(Boolean).join(', ');
    l.push(b.kcal >= 100 ? `Room for this meal: ${b.kcal} kcal${m ? `, about ${m}` : ''}. Stay within the calories, get close to the protein, and let carbs and fat trade against each other. It needn't use all of it. If what I asked for can't fit, give the closest version of it and its real numbers.` : 'I have next to nothing left of my calories today. Give the lightest versions of what I asked for, with their real numbers.');
  }
  if (staples.length) l.push(`Foods I have in. Build the meal mainly from these; oil, salt, spices and the like are fine to add:\n${staples.map((f) => `- ${f.name} (${perText(f)})`).join('\n')}`);
  if (before) l.push(`You already suggested: ${before.join('; ')}.\n${change ? `Change it like this: ${change}` : 'Suggest different ones.'}`);
  l.push('Give up to three options that really differ, unless I asked for one thing. Never present a remembered or worked-out number as published.');
  return l.join('\n\n');
}
const perText = (f) => { const n = f.n, one = f.base === 1; return `${one ? `1 ${F.unitsOf(f)[0].u}` : `100 ${f.vol ? 'ml' : 'g'}`}: ${r(n.kcal)} kcal, ${r(n.p)} P, ${r(n.c)} C, ${r(n.f)} F`; };

const num = (v) => (Number(v) > 0 && Number.isFinite(Number(v)) ? Number(v) : 0);
const page = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? { key: x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, ''), host: x.hostname.replace(/^www\./, ''), url: x.href } : null; } catch { return null; } };
// One suggested food → { food, qty, u, basis, src? }. "Published" only stands when its page is one the search returned.
export function toItem(x, { where = '', urls = [], pics = 0, staples = [] } = {}) {
  if (!x?.name || !['kcal', 'protein', 'carbs', 'fat'].some((k) => num(x[k]))) return null;
  const g = num(x.grams), count = num(x.count), measure = String(x.measure || '').trim().slice(0, 24);
  const own = x.staple && staples.find((f) => f.name === x.staple);
  if (own && own.base !== 1 && g) return { food: own, qty: Math.round(g), u: own.vol ? 'ml' : 'g', basis: 'yours' };
  if (own && own.base === 1 && count) return { food: own, qty: count, u: F.unitsOf(own)[0].u, basis: 'yours' };
  const p = x.basis === 'published' ? page(x.source_url) : null, src = p && urls.some((u) => page(u)?.key === p.key) ? p : null;
  const basis = src ? 'published' : x.basis === 'menu' && pics ? 'menu' : 'estimate';
  const q = count || 1, k = g ? 100 / g : 1 / q;
  const n = { ...F.zero(), kcal: num(x.kcal) * k, p: num(x.protein) * k, c: num(x.carbs) * k, f: num(x.fat) * k, fi: num(x.fiber) * k, na: num(x.sodium) * k, al: num(x.alcohol) * k, caf: num(x.caffeine) * k };
  if (!n.kcal) n.kcal = F.kcalOf(n);
  const sv = measure && count ? [{ l: measure, g: g ? g / count : 1 }] : [];
  const food = { ref: '', name: String(x.name).slice(0, 80), brand: String(where || '').slice(0, 60), base: g ? 100 : 1, n, sv, ...(src ? { web: src.host } : { est: true }) };
  return { food, ...(sv.length ? { qty: count, u: measure } : g ? { qty: Math.round(g), u: 'g' } : { qty: q, u: 'serving' }), basis, ...(src ? { src: { host: src.host, url: src.url } } : {}) };
}
export function readAnswer(input, ctx = {}) {
  const where = ctx.kind === 'out' ? String(input?.where || ctx.place || '').trim() : '';
  const options = (Array.isArray(input?.options) ? input.options : []).slice(0, 3).map((o) => {
    const items = (Array.isArray(o?.foods) ? o.foods : []).map((x) => toItem(x, { ...ctx, where })).filter(Boolean);
    return items.length ? { title: String(o.title || items[0].food.name).slice(0, 80), how: String(o.how || '').slice(0, 300), items, n: F.sum(items) } : null;
  }).filter(Boolean);
  if (!options.length) throw new Error(String(input?.problem || '').slice(0, 300) || 'The AI didn\'t come back with a meal. Try saying a bit more.');
  return { where, options };
}
// q: what question() takes, with pics as base64 JPEGs. → { where, options, note }
// on: { signal, step, heard }, see readStream in src/claude.js
export async function suggest(q, on = null) {
  const parts = (pics) => [...pics.map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })), { type: 'text', text: question({ ...q, pics: pics.length }) }];
  const pics = q.kind === 'out' ? q.pics || [] : [], ctx = { ...q, pics: pics.length };
  if (q.kind !== 'out' || !q.place) return { ...readAnswer(await askClaude(TOOL, parts(pics), undefined, on), ctx), note: '' };
  let got, note = '';
  try { got = await askWeb(TOOL, parts(pics), on); } catch (e) {
    // searching can be switched off for the key; it still knows many menus
    if (!/web.?search/i.test(e.message)) throw e;
    got = { input: await askClaude(TOOL, parts(pics), undefined, on), urls: [] }; note = 'Web search is off for your API key, so nothing was looked up and these are all estimates. You can turn it on where you made the key.';
  }
  return { ...readAnswer(got.input, { ...ctx, urls: got.urls }), note };
}

// For looking around without a key or a phone: a made-up place, answered the way Claude would.
export const sample = (q) => readAnswer({ where: 'Sample Grill', options: q.kind === 'out' ? [
  { title: 'Chicken bowl, half rice', how: 'Ask for half rice and the dressing on the side.', foods: [{ name: 'Grilled chicken bowl', kcal: 520, protein: 46, carbs: 48, fat: 15, fiber: 9, basis: 'published', source_url: 'https://example.com/nutrition' }, { name: 'Dressing on the side', kcal: 90, protein: 0, carbs: 3, fat: 9, basis: 'estimate' }] },
  { title: 'Two fish tacos and beans', how: 'Swap the crema for salsa.', foods: [{ name: 'Fish taco', measure: 'taco', count: 2, kcal: 430, protein: 28, carbs: 40, fat: 17, basis: 'menu' }, { name: 'Black beans', kcal: 160, protein: 9, carbs: 27, fat: 2, fiber: 9, basis: 'estimate' }] },
] : [
  { title: 'Chicken and rice skillet', how: 'Brown the chicken, add cooked rice and spinach, finish with lemon.', foods: [{ name: 'Chicken breast, cooked', grams: 170, kcal: 280, protein: 52, carbs: 0, fat: 6, basis: 'estimate' }, { name: 'White rice, cooked', measure: 'cup', count: 1, grams: 158, kcal: 205, protein: 4, carbs: 45, fat: 0.4, basis: 'estimate' }, { name: 'Olive oil', measure: 'tbsp', count: 1, grams: 14, kcal: 119, protein: 0, carbs: 0, fat: 13.5, basis: 'estimate' }] },
  { title: 'Greek yogurt bowl', how: 'No cooking.', foods: [{ name: 'Greek yogurt, 2%', grams: 300, kcal: 220, protein: 30, carbs: 12, fat: 6, basis: 'estimate' }, { name: 'Berries', measure: 'cup', count: 1, grams: 140, kcal: 80, protein: 1, carbs: 19, fat: 0.5, basis: 'estimate' }] },
] }, { ...q, pics: 1, urls: ['https://example.com/nutrition'] });

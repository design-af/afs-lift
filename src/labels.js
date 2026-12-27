// AFS Lift: supplements that online databases get wrong. Pills are the hard case: a label gives amounts per pill, a
// database wants them per 100 g, and what's sent in mixes the two up. settle() works out what one pill holds.
import * as F from './food.js';

// Products copied from their own label, one pill each. Their online listings can't be trusted: Open Food Facts has the
// multivitamin's tablet as if it were 100 g of tablets, and the fish oil's softgel weighing 100 g.
const LABELS = [
  { slug: 'one-a-day-mens', code: '0016500558415', name: 'Men\'s Complete Multivitamin', brand: 'One A Day', also: '1 bayer mens multi daily vitamin multimineral', l: 'tablet',
    n: { va: 900, vc: 99, vd: 25, ve: 15, b1: 1.32, b2: 1.43, b3: 17.6, b6: 2.17, fo: 400, b12: 6.24, b7: 43, b5: 15.5, ca: 210, iod: 150, mg: 120, zn: 11, se: 55, cu: 0.9, mn: 2.3, cr: 35 } },
  { slug: 'sports-research-omega-3', code: '0023249011835', name: 'Omega-3 Fish Oil, Triple Strength', brand: 'Sports Research', also: 'alaskan omega 3 epa dha', l: 'softgel',
    n: { kcal: 15, f: 1.5, o3: 1040, epa: 690, dha: 260 } },
];
const [MULTI, OIL] = LABELS;
const oneOf = (x) => ({ base: 1, n: { ...F.zero(), ...x.n }, sv: [{ l: x.l, g: 1 }] });
export const labelled = () => LABELS.map((x) => ({ also: x.also, food: { ref: 'lab:' + x.slug, code: x.code, name: x.name, brand: x.brand, ...oneOf(x) } }));

const near = (v, want) => Math.abs((v || 0) - want) <= Math.max(want * 0.03, 0.006);
// which of those products these numbers are, whether they're right, a hundredth of it, or (the oil) for 100 g
export function labelFor({ name = '', brand = '', n = {} }) {
  const keys = ['ca', 'mg', 'zn', 'va', 'vc', 'vd', 've', 'fo'], has = keys.filter((k) => n[k] > 0);
  if (has.length >= 6 && !(n.kcal > 20) && has.every((k) => near(n[k], MULTI.n[k]) || near(n[k], MULTI.n[k] / 100))) return MULTI;
  if (/sports ?research/i.test(`${brand} ${name}`) && /omega|fish oil/i.test(name) && ((near(n.kcal, 833.3) && near(n.f, 83.3)) || (near(n.kcal, 15) && near(n.f, 1.5)))) return OIL;
  return null;
}

export const PILL = /\b(tablets?|soft ?gels?|capsules?|caplets?|gumm(y|ies)|lozenges?|multi-?vitamins?|vitamins?|multi-?minerals?|supplements?|fish oil|krill oil|omega-?3)\b/i;
// things that only come as pills, so 100 g of them is never a serving
const SOLID = /\b(tablets?|soft ?gels?|capsules?|caplets?|fish oil|krill oil)\b/i;
const OIL_PILL = /\b(fish|krill|algae|cod liver|flax(seed)?) oil\b|\bomega\b/i;
const unitIn = (s) => /\b(tablet|soft ?gel|capsule|caplet|gummy|lozenge)s?\b/i.exec(s || '')?.[1].toLowerCase().replace('soft gel', 'softgel');
// `food` as a database listed it, per 100 g; `text` is anything else it said about the serving. Comes back measured by
// the pill where that can be told. Where it can't, `ask` is set and nothing counts until you give a dose (dosed).
export function settle(food, text = '') {
  if (food.base !== 100 || food.vol) return food;
  const said = `${food.name} ${text} ${(food.sv || []).map((s) => s.l).join(' ')}`, own = food.sv?.[0]?.g || 0, g = own > 20 ? 0 : own;
  const product = labelFor(food);
  if (product) return { ...food, ...oneOf(product) };
  if (!PILL.test(said)) return food;
  const count = Number(/([\d.]+)\s*(?:vegg?ie\s+)?(?:tablet|soft ?gel|capsule|caplet|gumm|lozenge)/i.exec(text)?.[1]) || 1, l = (count === 1 && unitIn(text)) || 'serving', sv = [{ l, g: 1 }];
  if (F.perPill(food.n, g || 1)) return { ...food, base: 1, sv };
  if (g || !SOLID.test(said)) return food;
  // oil is about 900 kcal per 100 g, so a handful of calories can only be one pill's
  if (OIL_PILL.test(said) && food.n.kcal > 0 && food.n.kcal <= 60) return { ...food, base: 1, sv };
  return { ...food, base: 1, sv, n: F.zero(), ask: food.n };
}
// the calories in one dose settle how much of the 100 g that is
export function dosed({ ask, ...food }, kcal) {
  const k = kcal / ask.kcal;
  return { ...food, n: Object.fromEntries(F.NUTS.map((x) => [x, (ask[x] || 0) * k])) };
}

// Builds src/data/foods.json, the common foods that ship with the app, from the USDA National Nutrient
// Database for Standard Reference, Release 28 (public domain).
// Usage: node scripts/build-foods.mjs <folder with ABBREV.txt and FOOD_DES.txt>
// Both files are in the npm package fda-nutrient-database, under data/.
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
if (!dir) throw new Error('Give the folder with ABBREV.txt and FOOD_DES.txt');
const table = (f) => fs.readFileSync(path.join(dir, f), 'latin1').split(/\r?\n/).filter(Boolean).map((l) => l.split('^').map((v) => v.replace(/^~|~$/g, '')));
// baby foods are left out
const SKIP = new Set(['0300']);
const des = new Map(table('FOOD_DES.txt').map((r) => [r[0], { group: r[1], name: r[2], also: r[4] }]));
const n = (v, d = 1) => { const x = Number(v); return v === '' || !Number.isFinite(x) ? 0 : Number(x.toFixed(d)); };
// Everyday foods: a plain name, put first in search. Some get the measure people count them in (USDA's
// own weights for a medium fruit), which this table leaves out. The table's name stays searchable.
const EVERYDAY = {
  '01123': 'Egg, whole', '01124': 'Egg white', '01001': 'Butter, salted', '01077': 'Milk, whole', '01079': 'Milk, 2%', '01082': 'Milk, 1%', '01085': 'Milk, skim (fat free)',
  '01256': 'Greek yogurt, plain, nonfat', '01287': 'Greek yogurt, plain, lowfat', '01293': 'Greek yogurt, plain, whole milk', '01009': 'Cheddar cheese', '01271': 'Mozzarella, shredded', '01015': 'Cottage cheese, 2%', '01012': 'Cottage cheese, full fat', '01049': 'Half and half',
  '05062': 'Chicken breast, raw', '05747': 'Chicken breast, grilled', '05064': 'Chicken breast, roasted', '05096': 'Chicken thigh, skinless, raw', '05098': 'Chicken thigh, skinless, roasted', '05665': 'Ground turkey, raw', '05666': 'Ground turkey, cooked',
  '23472': 'Ground beef, 93% lean, raw', '23473': 'Ground beef, 93% lean, cooked', '23562': 'Ground beef, 90% lean, raw', '23567': 'Ground beef, 85% lean, raw', '23572': 'Ground beef, 80% lean, raw', '23573': 'Ground beef, 80% lean, cooked', '10862': 'Bacon, cooked',
  '15236': 'Salmon, farmed, raw', '15237': 'Salmon, farmed, cooked', '15121': 'Tuna, canned in water', '15271': 'Shrimp, cooked', '13932': 'Steak, top sirloin, cooked',
  '20044': 'White rice, dry', '20045': 'White rice, cooked', '20037': 'Brown rice, cooked', '20121': 'Pasta, cooked', '08120': 'Oats, rolled, dry', '08121': 'Oatmeal, cooked with water', '18069': 'White bread', '18075': 'Whole wheat bread', '18001': 'Bagel, plain', '18364': 'Flour tortilla', '18363': 'Corn tortilla',
  '11352': 'Potato, raw', '11674': 'Potato, baked, with skin', '11507': 'Sweet potato, raw', '11508': 'Sweet potato, baked', '11090': 'Broccoli, raw', '11457': 'Spinach, raw',
  '09040': ['Banana', [['medium', 118], ['large', 136]]], '09003': ['Apple, with skin', [['medium', 182], ['large', 223]]], '09038': 'Avocado', '09050': 'Blueberries', '09316': 'Strawberries', '09206': 'Orange juice, fresh',
  '16018': 'Black beans, canned', '16015': 'Black beans, cooked', '16359': 'Chickpeas, canned', '16158': 'Hummus', '16098': 'Peanut butter, smooth', '12061': 'Almonds', '12087': 'Cashews', '12155': 'Walnuts', '16090': 'Peanuts, dry roasted, salted',
  '04053': 'Olive oil', '19296': 'Honey', '19335': 'Sugar', '19353': 'Maple syrup', '11935': 'Ketchup', '14209': 'Coffee, black', '14066': 'Whey protein powder', '14003': 'Beer', '21224': 'Cheese pizza, frozen, cooked',
};
// vitamins and minerals, in the order of MICRO in src/fooddb.js: [column, decimals]
const MICRO = [[14, 0], [10, 0], [11, 1], [12, 0], [16, 1], [33, 0], [20, 1], [41, 1], [40, 1], [43, 1], [25, 2], [29, 0], [31, 2], [17, 2], [18, 2], [19, 1], [21, 2], [22, 2], [23, 1], [24, 2]];
// caffeine isn't in this table: USDA's own numbers (mg per 100 g) for the foods that matter
const CAFFEINE = { 14209: 40, 14210: 212, 14355: 20, 14278: 12, 19904: 80, 19120: 20 };
const rows = [];
const left = new Set(Object.keys(EVERYDAY));
for (const r of table('ABBREV.txt')) {
  const d = des.get(r[0]);
  if (!d || SKIP.has(d.group) || r[3] === '') continue;
  const sv = [];
  // household measures as [grams of one, what it is, how many the table lists]: "2 tbsp" of 32 g is [16, "tbsp", 2]
  for (const [g, l] of [[r[48], r[49]], [r[50], r[51]]]) {
    const m = /^([\d.]+)\s+(.+)$/.exec(l.trim());
    if (!(Number(g) > 0) || !m || !(Number(m[1]) > 0)) continue;
    const label = m[2].replace(/tablespoon/g, 'tbsp').replace(/\(.*?\)?$/, '').replace(/\s+/g, ' ').replace(/[ ,]+$/, '').trim();
    if (!label || /^(oz|lb)\b/.test(label) || sv.some((x) => x[1] === label)) continue; // ounces are always offered
    sv.push([n(Number(g) / Number(m[1]), 2), label, ...(Number(m[1]) >= 1 && m[1] !== '1' ? [n(m[1], 2)] : [])]);
  }
  // id, name, other names, kcal, protein, carbs, fat, fibre, sugar, saturated fat, sodium (mg), measures, vitamins and minerals (trailing zeros dropped), caffeine, everyday
  const e = EVERYDAY[r[0]], [nice, own] = Array.isArray(e) ? e : [e, null];
  left.delete(r[0]);
  if (process.env.SHOW && e) console.log(nice, '=', d.name);
  if (own) sv.unshift(...own.map(([l, g]) => [g, l]));
  const micro = MICRO.map(([i, dp]) => n(r[i], dp));
  while (micro.length && !micro.at(-1)) micro.pop();
  if (process.env.SHOW && CAFFEINE[Number(r[0])]) console.log(d.name, CAFFEINE[Number(r[0])]);
  rows.push([r[0], nice || d.name, nice ? `${d.name} ${d.also}` : d.also, n(r[3], 0), n(r[4]), n(r[7]), n(r[5]), n(r[8]), n(r[9]), n(r[44]), n(r[15], 0), sv, micro, CAFFEINE[Number(r[0])] || 0, ...(nice ? [1] : [])]);
}
if (left.size) throw new Error('Not in the table: ' + [...left].join(', '));
fs.writeFileSync('src/data/foods.json', JSON.stringify(rows));
console.log(`${rows.length} foods, ${(fs.statSync('src/data/foods.json').size / 1e6).toFixed(2)} MB`);

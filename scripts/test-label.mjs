// Checks for reading a nutrition label's text (npm test). Made-up labels, with the misreadings photos really give.
import assert from 'node:assert/strict';
import { laid, readLabel, rowsOf, SAMPLE, tidy } from '../src/labelread.js';
let n = 0;
const t = (name, f) => { try { f(); n++; } catch (e) { console.error('FAIL', name); throw e; } };
const has = (lines, want) => { const r = readLabel(lines); for (const [k, v] of Object.entries(want)) assert.equal(r.draft[k], v, `${k}: ${r.draft[k]}`); return r; };
const row = (...l) => l.map((s) => [[0, s]]);
const whole = { serving: 'bar', weight: '52', kcal: '210', f: '8', sf: '2.5', na: '160', c: '23', fi: '4', su: '7', p: '15', vd: '2', ca: '130', fe: '1.8', k: '235' };

t('a label is read, straight, tilted or sideways', () => {
  assert.deepEqual(has(SAMPLE, whole).check, []);
  const turned = (a) => SAMPLE.map((l) => ({ t: l.t, p: [0, 2, 4, 6].flatMap((i) => [l.p[i] * Math.cos(a) - l.p[i + 1] * Math.sin(a), l.p[i] * Math.sin(a) + l.p[i + 1] * Math.cos(a)]) }));
  for (const a of [0.15, -0.2, Math.PI / 2, Math.PI]) assert.deepEqual(has(turned(a), whole).check, []);
  assert.equal(rowsOf(turned(0.1))[2], 'Serving size  1 bar (52g)');
});
t('a g read as a digit is put right by the daily value, then the calories', () => {
  const r = has(laid(row('Nutrition Facts', 'Serving size 2 cookies (309)', 'Calories 140', 'Total Fat 79 9%', 'Saturated Fat 2.5g 13%', 'Sodium 105rng 5%', 'Total Carbohydrate 199 7%', 'Dietary Fiber 10 4%', 'Total Sugars 99', 'Proteln 19')), { serving: '2 cookies', weight: '30', f: '7', na: '105', c: '19', fi: '1', su: '9', p: '1' });
  assert.deepEqual(r.check, ['Check the serving\'s weight.']);
  has(laid(row('Calories 0', 'Total Fat Og 0%', 'Total Carb. Og 0%', 'Protein Og')), { kcal: '0', f: '0', c: '0', p: '0' });
});
t('one serving is taken where there are two columns', () => {
  has(laid(row('Serving size 1/2 pizza (167g)', 'Calories 420 840', 'Total Fat 18g 23% 36g 46%', 'Total Carb. 45g 16% 90g 33%', 'Protein 19g 38g')), { serving: '1/2 pizza', kcal: '420', f: '18', c: '45', p: '19' });
});
t('side by side and run-on labels are read', () => {
  has(laid([[[0, 'Nutrition'], [200, 'Total Fat 10g 13%'], [500, 'Total Carb. 16g 6%']], [[0, 'Serving size'], [200, 'Sat. Fat 4.5g 23%'], [500, 'Fiber 2g 7%']], [[0, '3 pieces (29g)'], [200, 'Sodium 0mg 0%'], [500, 'Protein 2g']], [[0, 'Calories']], [[0, 'per serving 140']]]), { serving: '3 pieces', weight: '29', kcal: '140', f: '10', c: '16', sf: '4.5', fi: '2', na: '0', p: '2' });
  has(laid(row('Nutrition Facts Serv. size: 1 bar (40g), Amount per serving:', 'Calories 180, Total Fat 6g (8% DV), Sodium 95mg (4% DV), Total Carb.', '24g (9% DV), Total Sugars 9g (Incl. 8g Added Sugars, 16% DV), Protein 9g.', 'Not a significant source of dietary fiber.')), { serving: 'bar', weight: '40', kcal: '180', f: '6', na: '95', c: '24', su: '9', p: '9', fi: undefined });
});
t('labels per 100 g give salt as sodium', () => {
  const r = has(laid(row('Nutrition per 100g', 'Energy 1046kJ / 250kcal', 'Fat 10g', 'of which saturates 2,5g', 'Carbohydrate 30g', 'of which sugars 5g', 'Protein 10g', 'Salt 1.0g')), { serving: '100 g', weight: '100', kcal: '250', sf: '2.5', su: '5', na: '400' });
  assert.deepEqual(r.check, []);
});
t('what it could not read or does not add up is said, not guessed', () => {
  const l = (p, k = '210') => laid(row('Serving size 1 bar (52g)', `Calories ${k}`, 'Total Fat 8g 10%', 'Total Carbohydrate 23g 8%', p));
  let r = readLabel(l('Protein')); assert.equal(r.draft.p, undefined); assert.match(r.check[0], /Couldn't read the protein/);
  assert.match(readLabel(l('Protein 15g', '21')).check[0], /add up to about 224 calories, but it read 21/);
  r = readLabel(laid(row('Serving size 1 bar (52g)', 'Calories 210', 'Total Fat 3g 10%', 'Total Carbohydrate 23g 8%', 'Protein 15g'))); assert.match(r.check[0], /Check the fat: it doesn't match/);
  assert.throws(() => readLabel(laid(row('Best before', 'Keep refrigerated'))), /No nutrition label/); assert.throws(() => readLabel([]), /No nutrition label/);
});
t('the old table of daily limits is left alone', () => {
  has(laid(row('Serving Size 1 cup (228g)', 'Calories 250  Calories from Fat 110', 'Total Fat 12g 18%', 'Total Carbohydrate 31g 10%', 'Protein 5g', 'Calories: 2,000 2,500', 'Total Fat Less than 65g 80g', 'Dietary Fiber 25g 30g')), { kcal: '250', f: '12', p: '5', fi: undefined });
});
t('tidy keeps plain words', () => assert.equal(tidy('Total Fat 1,200mg'), 'total fat 1200mg'));
console.log(`label checks passed (${n})`);

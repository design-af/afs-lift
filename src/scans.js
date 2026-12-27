// AFS Lift: body scans (DEXA and the like), and what they say about you today. Scans feed the nutrition program:
// resting calories and protein both work from lean mass instead of total weight.
// Collection `scans`: { id, date, kg, fat (kg), pct, bone (kg) or null, visc (kg) or null, src }
// "Lean" here is everything that isn't fat, bone included: weight minus fat. DEXA reports print a slightly
// smaller lean mass because they list bone on its own.
import * as S from './store.js';
import * as C from './calc.js';

export const LB = 0.45359237;
const iso = () => C.isoDate(new Date());
const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null; };
export const list = () => [...S.data.scans].sort((a, b) => (a.date < b.date ? 1 : -1));

// what someone typed or Claude read → a scan, or the reason it can't be one. Two of weight, fat and percent are enough.
export function clean(x) {
  const k = x.unit === 'kg' ? 1 : LB, w = num(x.weight), fatIn = num(x.fat), leanIn = num(x.lean), boneIn = num(x.bone), pctIn = num(x.pct), visc = num(x.visceral);
  const fail = (err) => ({ err });
  if (!/^\d{4}-\d\d-\d\d$/.test(x.date || '') || Number.isNaN(+C.parseIso(x.date))) return fail('Add the date of the scan.');
  if (x.date > iso()) return fail('That date hasn\'t happened yet.');
  if (!w) return fail('Add the total weight from the scan.');
  if (w * k < 30 || w * k > 350) return fail('That weight doesn\'t look right. Check the unit.');
  const fat = fatIn ?? (pctIn ? (w * pctIn) / 100 : leanIn ? w - leanIn - (boneIn || 0) : null);
  if (fat == null) return fail('Add body fat, as a percentage or a weight.');
  const pct = (fat / w) * 100;
  if (pct < 3 || pct > 65) return fail('Body fat comes out at an unlikely number. Check the values.');
  // reports round, and some work the percentage out without bone, so allow a little
  if (fatIn && pctIn && Math.abs(pct - pctIn) > 2) return fail(`${C.num(fatIn, 1)} of ${C.num(w, 1)} is ${C.num(pct, 1)}%, not ${C.num(pctIn, 1)}%. One of them is off.`);
  if (leanIn && Math.abs(w - fat - leanIn - (boneIn || 0)) > w * (boneIn ? 0.02 : 0.05)) return fail('Fat, lean and bone don\'t add up to the total. Check the values.');
  return { scan: { date: x.date, kg: w * k, fat: fat * k, pct, bone: boneIn ? boneIn * k : null, visc: visc ? visc * k : null, src: String(x.source || '').slice(0, 60) } };
}
// a scan is also a weigh-in and a body fat entry, unless that day already has one
export async function save(scan, id = S.uid()) {
  await S.put('scans', { ...scan, id });
  const has = (m) => S.data.records.some((r) => r.measureId === m && r.date === scan.date && r.id !== `scan-${m}-${id}`);
  for (const [m, v] of [['bodyweight', scan.kg], ['bodyfat', Number(scan.pct.toFixed(1))]]) {
    if (!has(m)) await S.put('records', { id: `scan-${m}-${id}`, measureId: m, date: scan.date, value: v, note: 'From a scan' });
    else if (S.get('records', `scan-${m}-${id}`)) await S.del('records', `scan-${m}-${id}`);
  }
  return id;
}
export async function remove(id) {
  await S.del('scans', id);
  for (const m of ['bodyweight', 'bodyfat']) if (S.get('records', `scan-${m}-${id}`)) await S.del('records', `scan-${m}-${id}`);
}

// ---- you today
// The last measurement to go by: a scan, or failing that a body fat entry from the last few months with a weigh-in
// within a week of it. Older ones say little about you now.
const FRESH = 120;
export function base(today = iso()) {
  const s = list().find((x) => x.date <= today);
  if (s) return { date: s.date, kg: s.kg, lean: s.kg - s.fat, from: 'scan', id: s.id };
  const f = S.data.records.filter((r) => r.measureId === 'bodyfat' && r.value >= 3 && r.value <= 65 && r.date <= today && r.date >= C.addDays(today, -FRESH)).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (!f) return null;
  const off = (r) => Math.abs(C.parseIso(r.date) - C.parseIso(f.date)) / 864e5;
  const w = S.data.records.filter((r) => r.measureId === 'bodyweight' && r.value > 0 && off(r) <= 7).sort((a, b) => off(a) - off(b))[0];
  return w ? { date: f.date, kg: w.value, lean: w.value * (1 - f.value / 100), from: 'entry' } : null;
}
// Weight gained or lost since then is taken as a quarter lean, three quarters fat: the usual rule of thumb.
// It's an estimate, and the next scan replaces it.
export const LEAN_SHARE = 0.25;
export function at(kg, b = base()) {
  if (!b || !(kg > 0)) return null;
  const lean = Math.min(kg * 0.97, b.lean + LEAN_SHARE * (kg - b.kg));
  return { kg, lean, fat: kg - lean, pct: (1 - lean / kg) * 100, base: b, days: Math.round((C.parseIso(iso()) - C.parseIso(b.date)) / 864e5) };
}

// ---- body recomposition, after Jeff Nippard and Chris Barakat's guide as Nippard sets it out in public:
// protein slides from 1.6 g per lb of lean mass when lean to 1.2 with more to lose; 10 to 20% under maintenance
// to lose fat (more fat, bigger deficit), 5 to 25% over to build; fat at least 20% of calories, up to 35%.
const slide = (x, a, b, from, to) => from + (to - from) * Math.min(1, Math.max(0, (x - a) / (b - a)));
const shiftF = (sex) => (sex === 'f' ? 10 : 0); // their ranges for women sit 10 points higher
export const proteinPerLb = (pct, sex) => Math.round(slide(pct, 8 + shiftF(sex), 20 + shiftF(sex), 1.6, 1.2) * 20) / 20;
export const fatShare = (pct, sex) => Math.round(slide(pct, 12 + shiftF(sex), 30 + shiftF(sex), 0.25, 0.35) * 100) / 100;
// which goal comes first, and how far from maintenance: { goal, cal }
export function recomp(pct, sex) {
  const p = pct - shiftF(sex);
  if (p >= 15) return { goal: 'lose', cal: -Math.round(slide(p, 15, 30, 10, 20) / 5) * 0.05 };
  return p <= 12 ? { goal: 'build', cal: 0.1 } : { goal: 'build', cal: 0.05 };
}
// Resting calories from lean mass (Katch-McArdle). The guide's own video gives no formula for this step.
export const resting = (lean) => 370 + 21.6 * lean;

// ---- reading a report. The same block is what the "dexa-plan" skill hands back to paste in.
export function parseScan(text) {
  const a = String(text).indexOf('{'), b = String(text).lastIndexOf('}');
  let j; try { j = JSON.parse(String(text).slice(a, b + 1)); } catch { return { err: 'That isn\'t a scan from Claude. Copy the whole block, from { to }.' }; }
  if (j.format !== 'afs-lift-scan') return { err: 'That isn\'t a scan from Claude. Copy the whole block, from { to }.' };
  return { fields: { unit: j.unit === 'kg' ? 'kg' : 'lb', ...Object.fromEntries(['date', 'weight', 'pct', 'fat', 'lean', 'bone', 'visceral', 'source'].map((k) => [k, j[k] ?? ''])) }, plan: cleanPlan(j.plan) };
}
function cleanPlan(p) {
  const phases = (Array.isArray(p?.phases) ? p.phases : []).map((x) => ({ cal: Math.max(-0.25, Math.min(0.25, Number(x.cal) || 0)), weeks: Math.min(52, Math.max(1, Math.round(Number(x.weeks)) || 8)) })).slice(0, 12);
  return phases.length ? { phases, ...([1.2, 1.375, 1.55, 1.725].includes(p.act) ? { act: p.act } : {}) } : null;
}
const FIELD = { type: ['number', 'null'] };
const TOOL = { name: 'body_scan', description: 'The numbers printed on a body composition report.', input_schema: { type: 'object', required: ['date', 'unit', 'weight', 'pct', 'fat', 'lean', 'bone', 'visceral', 'source'], properties: {
  date: { type: 'string', description: 'Date the scan was taken, YYYY-MM-DD' }, unit: { type: 'string', enum: ['lb', 'kg'] }, weight: { ...FIELD, description: 'Total mass' }, pct: { ...FIELD, description: 'Total body fat %' },
  fat: { ...FIELD, description: 'Total fat mass; prefer the most precise figure printed' }, lean: { ...FIELD, description: 'Total lean mass as printed' }, bone: { ...FIELD, description: 'Bone mineral content, in the same unit' }, visceral: { ...FIELD, description: 'Visceral fat mass, in the same unit' }, source: { type: 'string', description: 'The scan provider, never a person\'s name' } } } };
export async function readReport(data, type) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': S.settings.apiKey.trim(), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model: S.settings.model || 'claude-sonnet-5-5', max_tokens: 2000, tools: [TOOL], tool_choice: { type: 'tool', name: 'body_scan' }, messages: [{ role: 'user', content: [
      { type: type === 'application/pdf' ? 'document' : 'image', source: { type: 'base64', media_type: type, data } },
      { type: 'text', text: 'Read the newest scan in this report. Copy the whole-body totals exactly as printed, in one unit. Use null for anything not printed; never work a number out. Targets, peer averages and changes are not the measurements.' }] }] }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error?.message || `Claude API returned ${res.status}`);
  const x = (j.content || []).find((c) => c.type === 'tool_use')?.input;
  if (!x) throw new Error('Claude couldn\'t find the scan\'s numbers. Type them in instead.');
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v ?? '']));
}

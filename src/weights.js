// AFS Lift: body weight history. Reading Cronometer's biometrics export, and the smoothed trend.
import * as S from './store.js';
import * as C from './calc.js';

const LB = 0.45359237, DAY = 864e5;
const day = (iso) => C.parseIso(iso) / DAY;
const near = (a, b, r) => Math.abs(a - b) / b <= r;
export const FAT = { id: 'cm-bodyfat', name: 'Body fat (Cronometer)', unit: '%' };

// Cronometer lists the same weigh-in once for each app it came through, sometimes in another unit. One reading a
// day is kept: the one typed into Cronometer if there is one, otherwise the first.
export function readCronometer(text) {
  const rows = C.parseCSV(text), head = (rows[0] || []).map((h) => h.trim().toLowerCase());
  const at = Object.fromEntries(['day', 'metric', 'unit', 'amount'].map((k) => [k, head.indexOf(k)]));
  if (at.day < 0) at.day = head.indexOf('date');
  if (Object.values(at).some((i) => i < 0)) throw new Error('This isn\'t Cronometer\'s biometrics file. In Cronometer\'s export, choose Biometrics.');
  const byDay = { weight: new Map(), fat: new Map() };
  for (const r of rows.slice(1)) {
    const m = /^(weight|body fat)\s*(\(.+\))?$/i.exec(String(r[at.metric] || '').trim()), v = parseFloat(r[at.amount]), date = C.normaliseDate(r[at.day]);
    if (!m || !(v > 0) || !date) continue;
    const w = m[1].toLowerCase() === 'weight', u = String(r[at.unit]).trim().toLowerCase();
    if (w && !/^(kgs?|lbs?)$/.test(u)) continue;
    // Health Connect's body fat comes through as a fraction
    const value = w ? (u.startsWith('kg') ? v : v * LB) : v < 1 ? v * 100 : v;
    if (w ? value < 20 || value > 400 : value < 3 || value > 70) continue;
    const map = byDay[w ? 'weight' : 'fat'], x = { date, value, own: !m[2] };
    if (!map.has(date)) map.set(date, []);
    map.get(date).push(x);
  }
  const pick = (map, tol) => [...map.values()].map((l) => { const x = l.find((y) => y.own) || l[0]; return { date: x.date, value: x.value, also: l.filter((y) => !(tol ? near(y.value, x.value, tol) : Math.abs(y.value - x.value) < 1)).map((y) => y.value) }; }).sort((a, b) => (a.date < b.date ? -1 : 1));
  const weights = pick(byDay.weight, 0.01);
  if (!weights.length && !byDay.fat.size) throw new Error('No weigh-ins in this file. In Cronometer, pick a longer date range and export Biometrics again.');
  return { weights: flag(weights), fat: pick(byDay.fat, 0) };
}
// readings worth a second look: one that sits well above or well below both of its neighbours
export function flag(l) {
  return l.map((x, i) => {
    const a = l[i - 1], b = l[i + 1];
    const odd = a && b && Math.sign(x.value - a.value) === Math.sign(x.value - b.value) && !near(x.value, a.value, 0.04) && !near(x.value, b.value, 0.04);
    return odd ? { ...x, odd: true, prev: a, next: b } : x;
  });
}
const recsOf = (id) => S.data.records.filter((r) => r.measureId === id && r.value > 0);
// what importing would do: days that already have an entry here are left alone
export function plan(file, skip = new Set()) {
  const has = (id) => new Set(recsOf(id).map((r) => r.date)), w = has('bodyweight'), f = has(FAT.id);
  return { weights: file.weights.filter((x) => !w.has(x.date) && !skip.has(x.date)), kept: file.weights.filter((x) => w.has(x.date)).length, fat: file.fat.filter((x) => !f.has(x.date)) };
}
// → undo()
export async function bringIn(p, withFat = true) {
  const recs = p.weights.map((x) => ({ id: `cm-w-${x.date}`, measureId: 'bodyweight', date: x.date, value: x.value, note: 'Cronometer' }));
  let made = false;
  if (withFat && p.fat.length) {
    if (!S.get('measures', FAT.id)) { made = true; await S.put('measures', { ...FAT, order: S.data.measures.length }); }
    recs.push(...p.fat.map((x) => ({ id: `cm-f-${x.date}`, measureId: FAT.id, date: x.date, value: Number(x.value.toFixed(1)), note: 'Cronometer' })));
  }
  await S.putMany('records', recs);
  return async () => { await S.delMany('records', recs.map((r) => r.id)); if (made) await S.del('measures', FAT.id); };
}

// ---- the trend: each weigh-in pulls it part of the way, more after a longer wait, so a salty dinner barely shows.
// After a month without one it starts over instead of drawing a slope nobody measured.
export const GAP = 30;
export function trend(pts) {
  let y = null, last = 0;
  return pts.map((p) => {
    const d = day(p.date), wait = d - last;
    y = y == null || wait > GAP ? p.y : y + (p.y - y) * (1 - Math.exp(-Math.max(wait, 1) / 7));
    last = d;
    return { date: p.date, y };
  });
}
export const RANGES = [['30', '1M'], ['90', '3M'], ['365', '1Y'], ['0', 'All']];

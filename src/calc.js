// Pure helpers: units, dates, 1RM, plates, PRs, CSV. No DOM, no storage — tested by scripts/test-core.mjs.

export const KG_PER_LB = 0.45359237;

// ---------- units ----------
export function toUnit(kg, unit) {
  return unit === 'lb' ? kg / KG_PER_LB : kg;
}
export function fromUnit(v, unit) {
  return unit === 'lb' ? v * KG_PER_LB : v;
}
export function round(n, dp = 2) {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}
export function num(n, dp = 2) {
  if (n == null || Number.isNaN(n)) return '';
  return String(round(n, dp));
}
export function fmtW(kg, unit) {
  return num(toUnit(kg, unit), 2);
}

export const DIST_UNITS = { m: 1, km: 1000, mi: 1609.344, ft: 0.3048, yd: 0.9144 };
export function toMetres(v, u) {
  return v * (DIST_UNITS[String(u || 'm').toLowerCase()] || 1);
}
export function fromMetres(m, u) {
  return m / (DIST_UNITS[u] || 1);
}

// ---------- time ----------
export function parseDuration(s) {
  if (s == null) return 0;
  const str = String(s).trim();
  if (!str) return 0;
  if (/^\d+(\.\d+)?$/.test(str)) return Math.round(Number(str));
  const parts = str.split(':').map(Number);
  if (parts.some((p) => Number.isNaN(p))) return 0;
  return Math.round(parts.reduce((acc, p) => acc * 60 + p, 0));
}
export function fmtDuration(secs) {
  secs = Math.max(0, Math.round(secs || 0));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}

// ---------- dates (local, YYYY-MM-DD) ----------
export function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function parseIso(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(iso, n) {
  const d = parseIso(iso);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}
export function normaliseDate(s) {
  s = String(s || '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // US month/day/year
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : isoDate(d);
}

// ---------- strength ----------
export function e1rm(kg, reps) {
  if (!(kg > 0) || !(reps > 0)) return 0;
  if (reps === 1) return kg;
  return kg * (1 + reps / 30); // Epley
}
export function brzycki(kg, reps) {
  if (!(kg > 0) || !(reps > 0) || reps >= 37) return 0;
  return kg * (36 / (37 - reps));
}
// Reps you could expect at a given fraction of 1RM (inverse Epley).
export function repsAtPercent(pct) {
  if (pct >= 1) return 1;
  return Math.max(1, Math.round(30 * (1 / pct - 1)));
}

// Greedy plate breakdown for one side. All values in the display unit.
export function platesPerSide(target, bar, plates) {
  const sorted = [...plates].filter((p) => p > 0).sort((a, b) => b - a);
  let side = (target - bar) / 2;
  const out = [];
  if (side < 0) return { plates: out, remainder: round(side * 2, 3), ok: false };
  for (const p of sorted) {
    while (side >= p - 1e-9) {
      out.push(p);
      side -= p;
    }
  }
  return { plates: out, remainder: round(side * 2, 3), ok: Math.abs(side) < 1e-6 };
}

// Loading a bar or machine. base = its empty weight as you log it; sides = 2 (both) or 1 (landmine,
// T-bar, one-sided lever); ratio = 2 when you log half of what's loaded (2:1 pulley), else 1.
// limits = most of each plate per loaded side ({45: 1} = one 45). Finds the exact load with the fewest
// plates within the limits; otherwise the closest under and over.
export function loadPlan(target, { base = 0, sides = 2, ratio = 1, plates = [], limits = {} } = {}) {
  if (!(target > 0)) return null;
  const sizes = [...new Set(plates.filter((p) => p > 0))].sort((a, b) => b - a);
  const logged = (sum) => base + (sum * sides) / ratio;
  const need = ((target - base) * ratio) / sides;
  if (need < -1e-6) return { need, side: [], sum: 0, ok: false, light: true, logged: base };
  const g = sizes.reduce((a, p) => gcd(a, Math.round(p * 1000)), 0) || 1000;
  const U = (x) => Math.round(x * 1000) / g;
  const top = Math.floor(U(need) + 1e-6) + (sizes.length ? U(sizes[0]) : 0);
  const us = sizes.map(U);
  const lims = sizes.map((p, i) => { const l = limits[p] ?? limits[String(p)]; return l == null || l < 0 ? Math.floor(top / us[i]) : l; });
  // reach[i][a]: amount a can be made from sizes i.. within their limits
  const reach = Array.from({ length: sizes.length + 1 }, () => new Uint8Array(top + 1));
  reach[sizes.length][0] = 1;
  for (let i = sizes.length - 1; i >= 0; i--) {
    for (let a = 0; a <= top; a++) {
      if (!reach[i + 1][a]) continue;
      for (let k = 0; k <= lims[i] && a + k * us[i] <= top; k++) reach[i][a + k * us[i]] = 1;
    }
  }
  // heaviest plates first: take as many of each size as still leaves the rest makeable
  const build = (a) => {
    const side = [];
    for (let i = 0; i < sizes.length; i++) {
      for (let k = Math.min(lims[i], Math.floor(a / us[i])); k >= 0; k--) {
        if (reach[i + 1][a - k * us[i]]) { for (let j = 0; j < k; j++) side.push(sizes[i]); a -= k * us[i]; break; }
      }
    }
    const sum = side.reduce((x, y) => x + y, 0);
    return { side, sum, logged: logged(sum) };
  };
  const want = U(need);
  const exact = Math.round(want);
  if (Math.abs(want - exact) < 1e-6 && reach[0][exact]) return { need, ok: true, ...build(exact) };
  let lo = null, hi = null;
  for (let a = Math.floor(want + 1e-6); a >= 0; a--) if (reach[0][a]) { lo = build(a); break; }
  for (let a = Math.floor(want + 1e-6) + 1; a <= top; a++) if (reach[0][a]) { hi = build(a); break; }
  return { need, ok: false, side: lo?.side || [], sum: lo?.sum || 0, logged: lo?.logged ?? base, under: lo, over: hi };
}
// The next weight up (dir 1) or down (dir -1) from t that these plates can make, or null past the heaviest.
// Not a fixed step: without 5s, 25s and 10s make weights a pair of 10s would step over.
export function nextLoad(t, opt, dir) {
  const base = opt.base || 0, x = t + dir * 0.004 * ((opt.sides || 2) / (opt.ratio || 1));
  if (x < base) return base;
  const r = loadPlan(Math.max(x, 1e-4), opt), n = dir > 0 ? r.over : r.under;
  return n ? n.logged : null;
}
// The plates on one side for every set of an exercise, picked together so the whole exercise takes the fewest
// plate changes: loading up, every change between sets, and unloading. sums = weight per side for each set, in
// order, each one makeable. Plates go on and come off from the outside, and always step down in size: nothing
// goes on outside a smaller plate, so the small one comes off first. Each answer is listed inside first. start = what's already on. Among equals: fewer plates off between sets, then heavier ones.
export function planLoads(sums, { plates = [], limits = {}, start = [] } = {}) {
  const I = (x) => Math.round(x * 1000);
  const T = sums.map(I).filter((x, i, a) => !i || x !== a[i - 1]); // the same weight twice changes nothing
  const n = T.length;
  if (!n) return [];
  const sizes = [...new Set([...plates, ...start].filter((p) => p > 0))].sort((a, b) => b - a), us = sizes.map(I);
  const most = Math.max(...T, I(start.reduce((a, p) => a + p, 0)));
  const lims = sizes.map((p, i) => { const l = limits[p] ?? limits[String(p)]; return Math.min(plates.includes(p) ? (l == null || l < 0 ? Infinity : l) : 0, Math.floor(most / us[i])); });
  // each set loaded from empty: always possible, so the best plan never needs more plates than this
  const each = T.map((x) => loadPlan(x / 1000, { sides: 1, plates, limits }) || { side: [], ok: x === 0 });
  if (each.some((r) => !r.ok)) return null;
  const cap = start.length + each.reduce((a, r) => a + r.side.length, 0);
  const radix = lims.map((l, i) => Math.max(l, start.filter((p) => p === sizes[i]).length) + 1);
  const cnt = sizes.map(() => 0), memo = new Map(), NONE = { cost: Infinity };
  let work = 0;
  // sets i..j with the plates in cnt (sum, num of them) staying on throughout: the next plate p goes on for sets i..k
  const solve = (i, j, sum, num) => {
    while (i <= j && T[i] === sum) i++;
    if (i > j) return { cost: 0 };
    if (T[i] < sum || num + Math.ceil((T[i] - sum) / us[0]) > cap) return NONE;
    const key = (cnt.reduce((a, c, x) => a * radix[x] + c, 0) * n + i) * n + j;
    if (memo.has(key)) return memo.get(key);
    let best = NONE;
    for (let x = Math.max(0, cnt.findLastIndex((c) => c > 0)); x < sizes.length && work < 400000; x++) {
      if (cnt[x] >= lims[x]) continue;
      let far = i;
      while (far <= j && T[far] >= sum + us[x]) far++;
      for (let k = far - 1; k >= i; k--) {
        work++;
        const rest = solve(k + 1, j, sum, num);
        const own = 1 + (k < n - 1 ? 1e-3 : 0); // comes off again before the last set
        if (own + rest.cost >= best.cost) continue;
        cnt[x]++;
        const inner = solve(i, k, sum + us[x], num + 1);
        cnt[x]--;
        const cost = own + inner.cost + rest.cost;
        if (cost < best.cost - 1e-9) best = { cost, i, x, k, inner, rest };
      }
    }
    memo.set(key, best);
    return best;
  };
  // what's already on comes off from the outside: keep the first `len` plates for sets i..j, then fewer
  const from = (i, len) => {
    if (i >= n) return { cost: 0 };
    const on = start.slice(0, len);
    cnt.fill(0);
    for (const p of on) cnt[sizes.indexOf(p)]++;
    const sum = I(on.reduce((a, p) => a + p, 0));
    if (!len) return { sum, on, to: n, plan: solve(i, n - 1, sum, 0), next: null };
    let best = { cost: Infinity };
    for (let to = n; to >= i; to--) {
      cnt.fill(0);
      for (const p of on) cnt[sizes.indexOf(p)]++;
      const plan = to > i ? solve(i, to - 1, sum, len) : { cost: 0 };
      if (!(plan.cost < best.cost)) continue;
      const next = to < n ? from(to, len - 1) : null;
      const cost = plan.cost + (next ? (next.cost ?? next.plan.cost) + 1e-3 : 0);
      if (cost < best.cost - 1e-9) best = { cost, on, to, plan, next };
    }
    return best;
  };
  const out = [];
  const read = (plan, i, j, on) => {
    const first = plan.x == null ? j + 1 : plan.i;
    for (; i < first; i++) out[i] = on;
    if (plan.x == null) return;
    read(plan.inner, i, plan.k, [...on, sizes[plan.x]]);
    read(plan.rest, plan.k + 1, j, on);
  };
  const top = from(0, start.length);
  if (!((top.cost ?? top.plan?.cost) < Infinity) || work >= 400000) each.forEach((r, i) => { out[i] = r.side; });
  else for (let f = top, i = 0; f && f.on; f = f.next) { read(f.plan, i, f.to - 1, f.on); i = f.to; }
  let at = -1;
  return sums.map((x, i) => out[!i || I(x) !== I(sums[i - 1]) ? ++at : at]);
}
// Going from one load to the next: what comes off (outside first, down to the first plate that differs) and goes on.
export function plateChange(a, b) {
  let k = 0;
  while (k < a.length && k < b.length && a[k] === b[k]) k++;
  return { off: a.slice(k).reverse(), on: b.slice(k) };
}
function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a; }

export function isDone(s) {
  return s.done !== false;
}
export function setOrder(a, b) {
  return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.t || 0) - (b.t || 0);
}

// A weighted set is a PR when no earlier set matched or beat it on both weight and reps.
// Rep-only sets: a PR when reps beat every earlier rep-only set.
// With a `from` day (logged another way since), only sets from then on count, and that day is what the next ones have to beat.
export function markPRs(sets, from = '') {
  const prs = new Set();
  const frontier = []; // [kg, reps] pairs not dominated by any other
  let bestReps = 0;
  const sorted = sets.filter((s) => isWork(s) && s.date >= from).sort(setOrder);
  for (const s of sorted) {
    if (s.kg > 0 && s.reps > 0) {
      const dominated = frontier.some(([k, r]) => k >= s.kg - 1e-6 && r >= s.reps);
      if (!dominated) {
        prs.add(s.id);
        for (let i = frontier.length - 1; i >= 0; i--) {
          const [k, r] = frontier[i];
          if (s.kg >= k - 1e-6 && s.reps >= r) frontier.splice(i, 1);
        }
        frontier.push([s.kg, s.reps]);
      }
    } else if (!(s.kg > 0) && s.reps > 0) {
      if (s.reps > bestReps) {
        prs.add(s.id);
        bestReps = s.reps;
      }
    }
  }
  if (from) for (const s of sorted) if (s.date === from) prs.delete(s.id);
  return prs;
}

// Best weight lifted for at least N reps, for N = 1..maxReps.
export function repMaxes(sets, maxReps = 12) {
  const out = [];
  const done = sets.filter((s) => isWork(s) && s.kg > 0 && s.reps > 0);
  for (let n = 1; n <= maxReps; n++) {
    let best = null;
    for (const s of done) {
      if (s.reps >= n && (!best || s.kg > best.kg || (s.kg === best.kg && s.date < best.date))) best = s;
    }
    out.push({ reps: n, set: best });
  }
  return out;
}

// Per-day metric series for graphs.
export const METRICS = {
  e1rm: { label: 'Est. 1RM', weight: true, day: (ss) => Math.max(...ss.map((s) => e1rm(s.kg, s.reps))) },
  maxw: { label: 'Max weight', weight: true, day: (ss) => Math.max(...ss.map((s) => s.kg || 0)) },
  volume: { label: 'Volume', weight: true, day: (ss) => ss.reduce((a, s) => a + Math.max(0, s.kg || 0) * (s.reps || 0), 0) },
  reps: { label: 'Total reps', day: (ss) => ss.reduce((a, s) => a + (s.reps || 0), 0) },
  maxreps: { label: 'Max reps', day: (ss) => Math.max(...ss.map((s) => s.reps || 0)) },
  dist: { label: 'Distance', dist: true, day: (ss) => ss.reduce((a, s) => a + (s.dist || 0), 0) },
  time: { label: 'Time', time: true, day: (ss) => ss.reduce((a, s) => a + (s.secs || 0), 0) },
  pace: {
    label: 'Pace (min/km)',
    day: (ss) => {
      const d = ss.reduce((a, s) => a + (s.dist || 0), 0);
      const t = ss.reduce((a, s) => a + (s.secs || 0), 0);
      return d > 0 && t > 0 ? t / 60 / (d / 1000) : 0;
    },
  },
};
export const METRICS_BY_TYPE = {
  weight_reps: ['e1rm', 'maxw', 'volume', 'reps'],
  reps: ['maxreps', 'reps'],
  distance_time: ['dist', 'time', 'pace'],
  time: ['time'],
};

export function series(sets, metric, sinceIso) {
  const by = new Map();
  for (const s of sets) {
    if (!isWork(s) || (sinceIso && s.date < sinceIso)) continue;
    if (!by.has(s.date)) by.set(s.date, []);
    by.get(s.date).push(s);
  }
  const fn = METRICS[metric].day;
  return [...by.keys()]
    .sort()
    .map((date) => ({ date, y: fn(by.get(date)) }))
    .filter((p) => p.y > 0 && Number.isFinite(p.y));
}

// Work out an exercise type from its logged sets.
export function inferType(sets) {
  let w = 0, r = 0, d = 0, t = 0;
  for (const s of sets) {
    if (s.kg > 0) w++;
    if (s.reps > 0) r++;
    if (s.dist > 0) d++;
    if (s.secs > 0) t++;
  }
  if (w && r) return 'weight_reps';
  if (d) return 'distance_time';
  if (r) return 'reps';
  if (t) return 'time';
  return 'weight_reps';
}

// ---------- CSV ----------
export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}
export function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// Reads a workout CSV (FitNotes' "Export workouts as CSV" layout, or AFS Lift's own export).
// Columns are found by name so order and extra columns don't matter.
export function readWorkoutCSV(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw new Error('The file has no rows.');
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const find = (pred) => head.findIndex(pred);
  const col = {
    date: find((h) => h === 'date'),
    ex: find((h) => h === 'exercise'),
    cat: find((h) => h === 'category'),
    w: find((h) => h.startsWith('weight')),
    reps: find((h) => h === 'reps'),
    du: find((h) => h === 'distance unit'),
    d: find((h) => h.startsWith('distance') && h !== 'distance unit'),
    t: find((h) => h === 'time' || h.startsWith('time (') || h === 'duration'),
    note: find((h) => h === 'comment' || h === 'note' || h === 'notes'),
    rpe: find((h) => h === 'rpe'),
  };
  if (col.date < 0 || col.ex < 0) throw new Error('This CSV needs Date and Exercise columns.');
  const wUnit = col.w >= 0 && /lb/.test(head[col.w]) ? 'lb' : 'kg';
  const dHead = col.d >= 0 ? head[col.d].match(/\(([a-z]+)\)/) : null;
  const dDefault = dHead ? dHead[1] : 'm';
  const out = [];
  let skipped = 0;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const date = normaliseDate(r[col.date]);
    const name = (r[col.ex] || '').trim();
    if (!date || !name) { skipped++; continue; }
    const wv = col.w >= 0 ? parseFloat(r[col.w]) : 0;
    const dv = col.d >= 0 ? parseFloat(r[col.d]) : 0;
    out.push({
      date,
      exercise: name,
      category: col.cat >= 0 ? (r[col.cat] || '').trim() : '',
      kg: wv > 0 ? fromUnit(wv, wUnit) : 0,
      reps: col.reps >= 0 ? parseInt(r[col.reps], 10) || 0 : 0,
      dist: dv > 0 ? toMetres(dv, (col.du >= 0 && r[col.du]) || dDefault) : 0,
      secs: col.t >= 0 ? parseDuration(r[col.t]) : 0,
      note: col.note >= 0 ? (r[col.note] || '').trim() : '',
      rpe: col.rpe >= 0 ? parseFloat(r[col.rpe]) || 0 : 0,
      row: i,
    });
  }
  return { rows: out, skipped };
}

export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function argbToHex(c) {
  const v = (Number(c) >>> 0) & 0xffffff;
  return '#' + v.toString(16).padStart(6, '0');
}

// ---------- progression ----------
export function roundToStep(kg, stepKg) {
  if (!(stepKg > 0)) return kg;
  return Math.round(kg / stepKg + 1e-9) * stepKg;
}
export function defaultStepKg(unit) {
  return unit === 'lb' ? 5 * KG_PER_LB : 2.5;
}

// How one session of a program exercise went. `item` = {sets, reps, repMax, rule}.
export function sessionOutcome(item, sets) {
  // skipped planned sets lower what's required; extra sets never count for or against
  const skipped = sets.filter((s) => s.skipped && !isDone(s)).length;
  const need = Math.max(1, (item.sets || 1) - skipped);
  const done = sets.filter((s) => isWork(s) && s.reps > 0 && !s.extra);
  if (!done.length) return null;
  const kg = Math.max(...done.map((s) => s.kg || 0));
  const work = done.filter((s) => (s.kg || 0) >= kg - 1e-6);
  const target = item.rule === 'double' && item.repMax > item.reps ? item.repMax : item.reps;
  const minReps = Math.min(...work.map((s) => s.reps));
  const hit = work.length >= need && minReps >= target;
  return { hit, kg, reps: minReps, count: work.length };
}

// Replays a program exercise's sessions (oldest first) to get the next target.
// sessions: [{deload:bool, sets:[...]}]. Returns {kg, reps, fails, last}
// last: 'start' | 'hit' | 'miss' | 'deload' (failure deload) | 'same' (rule none) | 'reps' (double, chasing reps)
export function progress(item, sessions, startKg, stepKg, opts = {}) {
  let kg = startKg || 0;
  let reps = item.reps || 0;
  let fails = 0;
  let last = 'start';
  const inc = item.inc > 0 ? item.inc : stepKg;
  for (const s of sessions) {
    if (s.deload) continue; // deload weeks don't move the working weight
    const o = sessionOutcome(item, s.sets);
    if (!o) continue;
    if (o.kg > 0 && opts.follow !== false) kg = o.kg; // follow what was actually lifted (not for % of training max)
    if (s.neutral || s.sets.some((x) => x.adjusted)) { last = 'adjusted'; continue; } // a one-off change: no step up or down
    if (item.rule === 'none') { reps = item.reps; last = 'same'; continue; }
    if (o.hit) {
      kg += inc;
      reps = item.reps;
      fails = 0;
      last = 'hit';
    } else {
      if (item.rule === 'double' && o.count >= Math.max(1, (item.sets || 1) - s.sets.filter((x) => x.skipped && !isDone(x)).length) && o.reps >= reps) {
        // Below the top of the range but at or above the current rep goal: that's progress, not a miss.
        reps = Math.min(Math.max(o.reps + 1, item.reps), item.repMax || item.reps);
        fails = 0;
        last = 'reps';
        continue;
      }
      fails++;
      last = 'miss';
      if (item.failLimit > 0 && fails >= item.failLimit) {
        kg = roundToStep(kg * (1 - (item.deloadPct ?? 0.1)), inc);
        reps = item.reps;
        fails = 0;
        last = 'deload';
      }
    }
  }
  return { kg, reps, fails, last };
}

// Suggestion when logging outside a program, from the most recent session.
export function suggestFree(lastSets, stepKg) {
  const done = lastSets.filter((s) => isWork(s) && s.kg > 0 && s.reps > 0).sort(setOrder);
  if (!done.length) return null;
  const kg = Math.max(...done.map((s) => s.kg));
  const work = done.filter((s) => s.kg >= kg - 1e-6);
  const firstReps = work[0].reps;
  const held = work.every((s) => s.reps >= firstReps);
  if (held && work.length >= 2) return { kg: kg + stepKg, reps: firstReps, up: true, from: { kg, reps: firstReps, sets: work.length } };
  return { kg, reps: firstReps + (held ? 1 : 0), up: false, from: { kg, reps: Math.min(...work.map((s) => s.reps)), sets: work.length } };
}

// ---------- effort, streaks, volume ----------
export const RPE_CHOICES = [6, 7, 7.5, 8, 8.5, 9, 9.5, 10];
export const RIR_CHOICES = [5, 4, 3, 2, 1, 0]; // stored as RPE = 10 - RIR
export function effortLabel(rpe, mode) {
  if (!(rpe > 0) || mode === 'off') return '';
  if (mode === 'rir') { const r = 10 - rpe; return `${r >= 5 ? '5+' : num(r, 1)} RIR`; }
  return `RPE ${num(rpe, 1)}`;
}

export function weekStartOf(iso, weekStart = 0) {
  const d = parseIso(iso);
  d.setDate(d.getDate() - ((d.getDay() - weekStart + 7) % 7));
  return isoDate(d);
}

// Consecutive weeks with at least one workout. The current week counts if trained; if not, the streak
// is still alive from last week.
export function weekStreak(dates, todayIso, weekStart = 0) {
  const weeks = new Set(dates.map((d) => weekStartOf(d, weekStart)));
  let w = weekStartOf(todayIso, weekStart);
  if (!weeks.has(w)) w = addDays(w, -7);
  let n = 0;
  while (weeks.has(w)) { n++; w = addDays(w, -7); }
  return n;
}

// Working sets per category between two dates (inclusive start, exclusive end).
export function setsByCategory(sets, exById, from, to) {
  const m = new Map();
  for (const s of sets) {
    if (s.date < from || s.date >= to || !isWork(s) || !(s.reps > 0)) continue;
    const e = exById(s.exerciseId);
    if (!e) continue;
    m.set(e.categoryId, (m.get(e.categoryId) || 0) + 1);
  }
  return m;
}

// ---------- muscle recovery ----------
// Hours since each muscle group (category) last did a working set, against that muscle's own window:
// small muscles and single-joint work recover faster than big ones under heavy compound lifts.
//   fast   (arms, side/rear delts, calves, core, neck): ready 36 h, well rested 60 h
//   medium (chest, front delts, lats, upper back, traps, adductors, abductors): 48 h / 72 h
//   slow   (quads, hamstrings, glutes, lower back): 72 h / 96 h
// Anything else (an old category name) is medium. A set's time is when it was ticked off, or 6 pm on its day.
export const RESTED_H = 48, WELL_RESTED_H = 72, NOT_TRAINED_H = 28 * 24; // 4 weeks: not rest, just not trained
export const RECOVERY_TIERS = { fast: [36, 60], medium: [48, 72], slow: [72, 96] };
const TIER_OF = {
  biceps: 'fast', triceps: 'fast', forearms: 'fast', 'side delts': 'fast', 'rear delts': 'fast', calves: 'fast', abdominals: 'fast', obliques: 'fast', neck: 'fast',
  chest: 'medium', 'front delts': 'medium', lats: 'medium', 'middle back': 'medium', traps: 'medium', adductors: 'medium', abductors: 'medium',
  quadriceps: 'slow', hamstrings: 'slow', glutes: 'slow', 'lower back': 'slow',
};
export const recoveryTier = (key) => TIER_OF[key] || 'medium';
export const recoveryWindow = (key) => RECOVERY_TIERS[recoveryTier(key)];
export function setTime(s) {
  const day = parseIso(s.date).getTime();
  // the tick time only counts if it was on the set's own day (sets logged for a past date get 6 pm)
  return s.at > day && s.at < day + 864e5 + 3 * 3600e3 ? s.at : day + 18 * 3600e3;
}
// musclesOf(e) → [{ key, primary }]: a secondary muscle counts as a lighter hit, recovering 24 h sooner.
export const SECONDARY_HEADSTART_H = 24;
export function recovery(sets, exById, nowMs, musclesOf = (e) => (e?.categoryId ? [{ key: e.categoryId, primary: true }] : []), extraH = () => 0) {
  const last = new Map();
  for (const s of sets) {
    if (!isWork(s) || !isDone(s) || !(s.reps > 0 || s.secs > 0 || s.dist > 0)) continue;
    const e = exById(s.exerciseId);
    if (!e) continue;
    const t0 = setTime(s);
    if (t0 > nowMs) continue;
    for (const m of musclesOf(e)) {
      const t = m.primary ? t0 : t0 - SECONDARY_HEADSTART_H * 3600e3;
      const cur = last.get(m.key);
      if (!cur || cur.t < t) last.set(m.key, { t, actual: t0, light: !m.primary });
    }
  }
  const out = new Map();
  for (const [key, { t, actual, light }] of last) {
    const eff = (nowMs - t) / 3600e3; // recovery clock (a light hit starts 24 h ahead)
    const sore = extraH(key, actual) || 0; // "still sore": extra hours on this muscle's current recovery
    const [restedH, wellH] = recoveryWindow(key).map((h) => h + sore);
    out.set(key, { lastMs: actual, hours: (nowMs - actual) / 3600e3, effHours: eff, light, restedH, wellH, sore, tier: recoveryTier(key), state: eff >= wellH ? 'well' : eff >= restedH ? 'rested' : 'recovering' });
  }
  return out;
}

// ---------- set kinds ----------
// kind: undefined/'work' (normal), 'warm' (warm-up), 'drop' (drop set). Warm-ups never count toward stats.
export const isWork = (s) => isDone(s) && s.kind !== 'warm';

// One exercise's sets from one day → its top working set: the heaviest logged working set (most reps on a
// tie), leaving out warm-ups, including the build-up FitNotes never marked (likelyWarmups). This is what a
// day's estimated 1RM comes from, so a 120×10 warm-up never beats the 190×12 top sets after it.
export function dayTop(list) {
  const work = list.filter((s) => isWork(s) && s.kg > 0 && s.reps > 0);
  const ramp = likelyWarmups(work);
  let top = null;
  for (const s of work) {
    if (ramp.has(s.id)) continue;
    if (!top || s.kg > top.kg + 1e-9 || (Math.abs(s.kg - top.kg) < 1e-9 && e1rmAt(s.kg, s.reps, s.rpe) > e1rmAt(top.kg, top.reps, top.rpe))) top = s;
  }
  return top;
}

// Warm-up ramp toward a working weight. Returns [{kg, reps}] (no sets when the work weight is near the bar).
export function warmupSets(workKg, barKg, stepKg) {
  if (!(workKg > barKg * 1.25)) return [];
  const out = [{ kg: barKg, reps: 10 }];
  for (const [pct, reps] of [[0.4, 5], [0.6, 3], [0.8, 2]]) {
    const kg = Math.max(barKg, roundToStep(workKg * pct, stepKg));
    if (kg > out[out.length - 1].kg + 1e-6 && kg < workKg - 1e-6) out.push({ kg, reps });
  }
  return out;
}

// Sets brought in from FitNotes (CSV ids start "csv", backup ids "fn").
export const isImported = (s) => !!s.imported || /^(csv|fn)/.test(s.id || '');

// One exercise's sets from one day, from an app that doesn't mark warm-ups (FitNotes): the ramp before the
// first heaviest set. A set before it counts as a warm-up if it's at most 85% of that weight, or lighter
// with fewer reps (100×8, 140×5, 180×3 → 195×6, 195×6). Later lighter sets (back-offs) never count.
export function likelyWarmups(list) {
  const xs = list.filter((s) => s.kind !== 'warm' && s.kg > 0).sort(setOrder);
  const out = new Set();
  if (xs.length < 2) return out;
  const max = Math.max(...xs.map((s) => s.kg));
  const i0 = xs.findIndex((s) => s.kg >= max - 1e-6);
  const first = xs[i0];
  for (let i = 0; i < i0; i++) {
    const s = xs[i];
    if (s.kg <= 0.85 * max + 1e-6 || ((s.reps || 0) < (first.reps || 0) && s.kg < max)) out.add(s.id);
  }
  return out;
}

// Warm-up template: [[% of the heaviest working set (0 = empty bar), reps], ...]
export const DEFAULT_WARMUPS = {
  1: [[60, 5]],
  2: [[50, 5], [75, 3]],
  3: [[45, 6], [65, 4], [85, 2]],
  4: [[0, 10], [40, 5], [60, 3], [80, 2]],
};
export function warmupFromTemplate(workKg, tpl, barKg, stepKg) {
  if (!(workKg > 0) || !tpl?.length) return [];
  const floor = barKg > 0 ? barKg : stepKg || 0;
  return tpl.filter(([pct]) => pct > 0 || barKg > 0)
    .map(([pct, reps]) => ({ kg: pct > 0 ? Math.min(workKg, Math.max(floor, roundToStep(workKg * pct / 100, stepKg))) : barKg, reps, pct }));
}
export function parseWarmupTemplate(text) {
  return String(text || '').split(/[,;]+/).map((p) => p.trim().toLowerCase()).filter(Boolean).map((p) => {
    const m = p.match(/^(bar|[\d.]+)\s*%?\s*[x×*]\s*(\d+)$/);
    return m ? [m[1] === 'bar' ? 0 : Math.min(100, parseFloat(m[1])), parseInt(m[2], 10)] : null;
  }).filter(Boolean);
}
export const formatWarmupTemplate = (tpl) => (tpl || []).map(([p, r]) => `${p > 0 ? p + '%' : 'bar'} x${r}`).join(', ');

// ---------- prescriptions ----------
// Fraction of 1RM for `reps` at a given RPE (reps in reserve folded in, Epley-based).
export function pctFor(reps, rpe = 10) {
  const total = reps + Math.max(0, 10 - rpe);
  return total <= 1 ? 1 : 1 / (1 + total / 30);
}

// ---------- body ----------
export function movingAverage(points, n = 7) {
  return points.map((p, i) => {
    const win = points.slice(Math.max(0, i - n + 1), i + 1);
    return { date: p.date, y: win.reduce((a, q) => a + q.y, 0) / win.length };
  });
}

// ---------- strength score (AFS Lift's own model; a rough guide, not a standard) ----------
// Reference bodyweight ratios for a solidly trained adult. Hitting the reference scores 75;
// the curve flattens toward 100 so elite lifts don't blow past it.
export const SCORE_LIFTS = {
  squat: { label: 'Squat', ref: { m: 1.75, f: 1.25 }, match: /squat/i, avoid: /split|goblet|jump|sissy/i },
  deadlift: { label: 'Deadlift', ref: { m: 2.0, f: 1.45 }, match: /deadlift/i, avoid: /romanian|rdl|stiff|single/i },
  hpress: { label: 'Bench press', ref: { m: 1.25, f: 0.8 }, match: /bench press/i, avoid: /close|incline|decline|dumbbell/i },
  vpress: { label: 'Overhead press', ref: { m: 0.8, f: 0.5 }, match: /overhead press|military press|shoulder press/i, avoid: /dumbbell|seated|machine/i },
  pull: { label: 'Pull', ref: { m: 1.35, f: 0.95 }, match: /pull-?up|chin-?up|barbell row/i, avoid: /assisted|band/i },
};
// ---------- 1000 lb club: squat + bench + deadlift ----------
export const CLUBS_LB = [1000, 1250, 1500];
export const CLUB_KG = 1000 * KG_PER_LB;
export const CLUB_LIFTS = ['squat', 'hpress', 'deadlift'];
// A common shape for a raw total (e.g. 350 / 250 / 400). Only a guide for spotting a lagging lift.
export const CLUB_SPLIT = { squat: 0.35, hpress: 0.25, deadlift: 0.4 };

// Best estimated max per week, from working sets of 1–10 reps (higher reps make poor 1RM estimates).
export function weeklyBestE1rm(sets) {
  const by = new Map();
  for (const s of sets) {
    if (!isWork(s) || !(s.kg > 0) || !(s.reps > 0) || s.reps > 10) continue;
    const wk = weekStartOf(s.date, 1);
    const v = e1rmAt(s.kg, s.reps, s.rpe);
    if (!(by.get(wk) >= v)) by.set(wk, v);
  }
  return [...by.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, y]) => ({ date, y }));
}
// Least-squares trend in kg per week over the points since sinceIso; null without enough data.
export function trendPerWeek(points, sinceIso, minPts = 4, minDays = 28) {
  const pts = points.filter((p) => p.date >= sinceIso);
  if (pts.length < minPts) return null;
  const xs = pts.map((p) => parseIso(p.date).getTime() / (7 * 864e5));
  if ((xs[xs.length - 1] - xs[0]) * 7 < minDays) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
  let num = 0, den = 0;
  pts.forEach((p, i) => { num += (xs[i] - mx) * (p.y - my); den += (xs[i] - mx) ** 2; });
  return den > 0 ? num / den : null;
}
// Progress curve for one lift, gated to training and with plateaus left out.
// Time runs in "progressing weeks": a week counts only if you trained the lift that week, and within a
// plateau (no new best) only the first `plateauWeeks` training weeks count. Breaks don't count at all.
// Each new best is a point (t, max). Strength gains slow with training time (most early, far less later),
// so the curve fitted to those points is   max = a + b·ln(t)   — the gain per week is b / t and keeps
// shrinking. Fit to the new bests from your last `windowWeeks` training weeks (falls back to all of them).
export function progressCurve(weekly, { plateauWeeks = 3, windowWeeks = 52 } = {}) {
  let best = 0, t = 0, run = 0, lastBestDate = null;
  const bests = [];
  const trained = [];
  for (const p of weekly) {
    trained.push(p.date);
    if (p.y > best * 1.002) { t += 1; run = 0; best = p.y; lastBestDate = p.date; bests.push({ t, y: p.y, date: p.date }); }
    else { run += 1; if (run <= plateauWeeks) t += 1; }
  }
  const tNow = t;
  const since = trained.length > windowWeeks ? trained[trained.length - windowWeeks] : trained[0];
  let pts = bests.filter((p) => p.date >= since);
  let from = 'year';
  if (pts.length < 3) { pts = bests; from = 'all'; }
  const out = { tNow, best, bests: bests.length, lastBestDate, from, b: null };
  if (pts.length < 3 || pts[pts.length - 1].t - pts[0].t < 3) return out;
  const xs = pts.map((p) => Math.log(p.t));
  const mx = xs.reduce((a, x) => a + x, 0) / xs.length;
  const my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
  let num = 0, den = 0;
  pts.forEach((p, i) => { num += (xs[i] - mx) * (p.y - my); den += (xs[i] - mx) ** 2; });
  out.b = den > 0 ? Math.max(0, num / den) : 0;
  return out;
}
// x more progressing weeks from now on that curve, starting from your current max.
export const projectLift = (cur, b, tNow, x) => (cur > 0 && b > 0 && x > 0 ? cur + b * Math.log(1 + x / Math.max(1, tNow)) : cur || 0);
export const rateAt = (b, tNow, x = 0) => (b > 0 ? b / (Math.max(1, tNow) + x) : 0); // kg per progressing week
export function weeksAt(cur, target, b, tNow) {
  if (!(cur > 0)) return null;
  if (cur >= target) return 0;
  if (!(b > 0)) return null;
  const x = Math.max(1, tNow) * (Math.exp((target - cur) / b) - 1);
  return Number.isFinite(x) ? x : Infinity;
}
export function projectTotal(cur, curve, x) {
  return CLUB_LIFTS.reduce((a, k) => a + projectLift(cur[k] || 0, curve[k]?.b, curve[k]?.tNow, x), 0);
}
export function weeksToClubCurve(cur, curve, goalKg = CLUB_KG) {
  if (projectTotal(cur, curve, 0) >= goalKg) return 0;
  if (!CLUB_LIFTS.some((k) => curve[k]?.b > 0)) return null;
  if (projectTotal(cur, curve, 520) < goalKg) return Infinity;
  let lo = 0, hi = 520;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (projectTotal(cur, curve, m) >= goalKg) hi = m; else lo = m; }
  return hi;
}

// Best weekly value within a trailing window, week by week (so a lay-off shows up after `windowDays`).
export function trailingBest(points, windowDays = 182) {
  return points.map((p, i) => {
    const since = addDays(p.date, -windowDays);
    let y = 0;
    for (let j = i; j >= 0 && points[j].date >= since; j--) y = Math.max(y, points[j].y);
    return { date: p.date, y };
  });
}
// How the remaining total would split across the lifts: the guide split of 1000, except a lift that's
// already past its share keeps what it has and the rest is shared among the others.
export function clubTargets(cur, goalKg = CLUB_KG) {
  const fixed = {};
  let free = CLUB_LIFTS.slice();
  for (let guard = 0; guard < 4 && free.length; guard++) {
    const rem = goalKg - Object.values(fixed).reduce((a, b) => a + b, 0);
    const shares = free.reduce((a, k) => a + CLUB_SPLIT[k], 0);
    const over = free.filter((k) => (cur[k] || 0) >= rem * CLUB_SPLIT[k] / shares);
    if (!over.length) return { ...fixed, ...Object.fromEntries(free.map((k) => [k, rem * CLUB_SPLIT[k] / shares])) };
    for (const k of over) fixed[k] = cur[k];
    free = free.filter((k) => !over.includes(k));
  }
  return { ...fixed, ...Object.fromEntries(free.map((k) => [k, 0])) };
}
// Weeks until the total reaches the club at the given weekly rates (kg/week); null if not climbing.
export function weeksToClub(cur, rate, goalKg = CLUB_KG) {
  const total = CLUB_LIFTS.reduce((a, k) => a + (cur[k] || 0), 0);
  if (total >= goalKg) return 0;
  const r = CLUB_LIFTS.reduce((a, k) => a + Math.max(0, rate[k] || 0), 0);
  return r > 0 ? (goalKg - total) / r : null;
}

// an age someone can be, or 0: a slip like 210 for 21 would throw off the levels and resting calories
export const okAge = (v) => { const n = parseInt(v, 10); return n >= 13 && n <= 100 ? n : 0; };
export function ageFactor(age) {
  if (!okAge(age)) return 1;
  if (age < 18) return 0.85;
  if (age <= 40) return 1;
  return Math.max(0.65, 1 - 0.01 * (age - 40));
}
// lift: one of SCORE_LIFTS by key, or anything with its own ref (see standards.js).
const refOf = (lift, sex, age) => (SCORE_LIFTS[lift] || lift).ref[sex === 'f' ? 'f' : 'm'] * ageFactor(age);
// A max against a lift's own reference weight for your size: 1 is the reference.
export const liftRatio = (e1rmKg, bodyKg, lift, sex = 'm', age = 0) => (e1rmKg > 0 && bodyKg > 0 ? e1rmKg / bodyKg / refOf(lift, sex, age) : 0);
export function liftScore(e1rmKg, bodyKg, lift, sex = 'm', age = 0) {
  if (!(e1rmKg > 0) || !(bodyKg > 0)) return 0;
  const ref = refOf(lift, sex, age);
  return Math.round(100 * (1 - Math.exp(-Math.LN2 * 2 * (e1rmKg / bodyKg) / ref)));
}
export const LEVELS = [[0, 'Beginner'], [30, 'Novice'], [50, 'Intermediate'], [70, 'Advanced'], [85, 'Elite']];
export const scoreLevel = (score) => LEVELS.findLast(([from]) => score >= from)?.[1] || LEVELS[0][1];
// The one-rep max (kg) where each level after Beginner starts: liftScore turned around. Scores are
// rounded, so a level starts half a point early.
export function levelMaxes(bodyKg, lift, sex = 'm', age = 0) {
  const ref = refOf(lift, sex, age);
  return LEVELS.slice(1).map(([from, name]) => ({ name, kg: (-Math.log2(1 - (from - 0.5) / 100) / 2) * ref * bodyKg }));
}

// Estimated 1RM that respects a logged RPE (reps left in the tank count as reps you could have done).
export function e1rmAt(kg, reps, rpe) {
  if (!(kg > 0) || !(reps > 0)) return 0;
  return kg / pctFor(reps, rpe > 0 ? rpe : 10);
}

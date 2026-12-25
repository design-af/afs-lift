// AFS Lift UI: sheets-tools. Split from main.js; see src/main.js for boot.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as P from '../programs.js';
import { lineChart } from '../chart.js';
import { PALETTE } from '../seed.js';
import { top, ui } from './state.js';
import * as X from '../exlib.js';
import { W, esc, ex, icon, push, renderLayer, setsFor, sheetHead, shortDate, unit, uOf } from './core.js';
import { photoGrid } from './sheets-insights.js';

// ---- body tracker
export function sheetBody(st) {
  const measures = [...S.data.measures].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  if (!st.mid || !S.get('measures', st.mid)) st.mid = measures[0]?.id;
  const m = S.get('measures', st.mid);
  const isW = m?.unit === 'weight';
  const recs = S.data.records.filter((r) => r.measureId === st.mid).sort((a, b) => (a.date < b.date ? 1 : -1));
  const show = (v) => (isW ? W(v) : C.num(v, 2));
  const u = isW ? unit() : m?.unit || '';
  const pts = [...recs].reverse().map((r) => ({ date: r.date, y: isW ? C.toUnit(r.value, unit()) : r.value }));
  st.view ||= 'measure';
  if (st.view === 'photos') return `${sheetHead('Body tracker')}
    <div class="tabs"><button data-act="bodyview" data-v="measure">Measurements</button><button class="on">Photos</button></div>
    <div class="scroll">${photoGrid(st)}</div>`;
  const avg = pts.length >= 4 ? C.movingAverage(pts, 7) : [];
  return `${sheetHead('Body tracker')}
    <div class="tabs"><button class="on">Measurements</button><button data-act="bodyview" data-v="photos">Photos</button></div>
    <div class="chips pad">${measures.map((x) => `<button class="chip ${x.id === st.mid ? 'on' : ''}" data-act="bodym" data-id="${x.id}">${esc(x.name)}</button>`).join('')}<button class="chip ghost" data-act="addmeasure">+ Measure</button></div>
    <div class="scroll">
      ${m ? `<div class="card entry">
        <label class="lab">${esc(m.name)}${u ? ` (${esc(u)})` : ''}</label>
        <div class="row2"><input id="b-val" inputmode="decimal" placeholder="${recs[0] ? show(recs[0].value) : ''}"><input id="b-date" type="date" value="${ui.date}"></div>
        <div class="btns"><button class="primary" data-act="savebody">Save</button>${!['bodyweight', 'bodyfat'].includes(m.id) ? '<button class="danger" data-act="delmeasure">Delete measure</button>' : ''}</div></div>
        <div class="card chartcard">${lineChart(pts, { fmt: (v) => C.num(v, 1), extra: avg.length ? [{ points: avg, color: '#f1f2f4', dash: true }] : [] })}<div class="readout" id="readout">${avg.length ? `Dashed line: 7-entry average · now ${C.num(avg[avg.length - 1].y, 1)} ${esc(u)}` : 'Tap a point for its value'}</div></div>
        ${m.id === 'bodyweight' && S.settings.hcWeight ? `<button class="chip ghost" data-act="hcpull">Pull weights from Health Connect</button>` : ''}
        ${recs.map((r) => `<div class="card brow"><span>${shortDate(r.date)}</span><b>${show(r.value)} ${esc(u)}</b><button class="icon sm" data-act="delrec" data-id="${r.id}" aria-label="Delete">${icon('x')}</button></div>`).join('')}` : ''}
    </div>`;
}

// ---- how an exercise is loaded, and the set editor (Plates tab + Reps tab)
// Each exercise keeps its own loading: what kind of equipment, its empty weight, and the plates, stack or
// dumbbells it uses. Logged weight is what you write down; the calculator turns it into what to load.
export const KINDS = [
  ['barbell', 'Barbell', 'Bar + plates both sides'],
  ['plates', 'Plate-loaded', 'Machine or sled with plates'],
  ['onesided', 'One side', 'Landmine, T-bar'],
  ['stack', 'Pin stack', 'One stack, one handle'],
  ['stack2p', 'Stack, 2 handles', 'One stack, two pulleys'],
  ['stack2', 'Two stacks', 'A stack and pulley each side'],
  ['db1', 'One weight, one arm', 'Single-arm dumbbell'],
  ['db1two', 'One weight, two hands', 'Goblet, kettlebell'],
  ['db2', 'Two weights', 'A dumbbell in each hand'],
  ['none', 'Bodyweight / other', 'No calculator'],
];
const PLATE_KINDS = new Set(['barbell', 'plates', 'onesided']);
const STACK_KINDS = new Set(['stack', 'stack2p', 'stack2']);
const DB_KINDS = new Set(['db1', 'db1two', 'db2']);
export function kindFor(e) {
  const n = e?.name || '';
  if (/landmine|t-?bar row|meadows/i.test(n)) return 'onesided';
  if (/dumbbell|\bdb\b/i.test(n)) return /single.?arm|one.?arm|concentration|kickback|\bsa\b/i.test(n) ? 'db1' : /goblet|pullover/i.test(n) ? 'db1two' : 'db2';
  if (/kettlebell|\bkb\b/i.test(n)) return /single.?arm|one.?arm/i.test(n) ? 'db1' : 'db1two';
  if (/crossover|cable fly|dual cable/i.test(n)) return 'stack2';
  if (/cable|pulldown|pushdown|face pull|pulley|lat pull|seated row machine/i.test(n)) return 'stack';
  if (/hack|leg press|sled|plate.?loaded|pendulum|belt squat|lever|smith/i.test(n)) return 'plates';
  if (/machine|pec deck|selectori[sz]ed|leg extension|leg curl|abductor|adductor/i.test(n)) return 'stack';
  if (/push.?up|pull.?up|chin.?up|dip|plank|crunch(?!.*cable)|sit.?up|bodyweight/i.test(n)) return 'none';
  return 'barbell';
}
export function defaultLoading(e) {
  const kind = kindFor(e);
  return { kind, base: kind === 'barbell' ? S.settings.bar || 20 : 0, sides: kind === 'onesided' ? 1 : 2, ratio: 1, limits: {}, log: 'each', rack: /kettle ?bell|\bkb\b/i.test(e?.name || '') ? 'kb' : 'db' };
}
export function loadingFor(exId) {
  const e = exId && ex(exId);
  const saved = e ? e.loading : S.settings.loading;
  const lo = { ...defaultLoading(e), ...(saved || {}), limits: { ...((saved || {}).limits || {}) } };
  if (!saved?.kind && saved?.sides === 1 && PLATE_KINDS.has(lo.kind)) lo.kind = 'onesided'; // older saves
  return lo;
}
export async function saveLoading(exId, lo) {
  if (exId && ex(exId)) await S.put('exercises', { ...ex(exId), loading: lo });
  else await S.saveSettings({ loading: lo });
}
export function plateViz(side, plates, sides) {
  const max = Math.max(...plates, 1);
  const pl = side.map((p) => `<div class="plate" style="height:${34 + (p / max) * 86}px;background:${PALETTE[plates.indexOf(p) % PALETTE.length]}">${C.num(p, 2)}</div>`).join('');
  return `<div class="barviz"><div class="sleeve"></div>${pl || '<span class="muted small">empty</span>'}</div>`;
}
// Plates you have for an exercise: a count of each size (default 4, i.e. 2 a side) and sizes turned off.
// Older saves kept a per-side limit instead; those read as count = limit × sides, and 0 = off.
export function plateInv(lo, u) {
  const plates = S.settings.plates[u] || [];
  const cnt = (lo.counts || {})[u] || {}, off = new Set(((lo.off || {})[u] || []).map(Number)), old = (lo.limits || {})[u] || {};
  return plates.map((p) => {
    const L = old[p] ?? old[String(p)];
    const count = cnt[p] ?? cnt[String(p)] ?? (L > 0 ? L * (lo.sides || 2) : 4);
    return { p, count, off: off.has(p) || L === 0 };
  });
}
export function invLimits(lo, u) {
  const out = {};
  for (const x of plateInv(lo, u)) out[x.p] = x.off ? 0 : Math.floor(x.count / (lo.sides || 2));
  return out;
}
// pin stack (per exercise) and dumbbells (the gym's), in the display unit
const stackOf = (lo, u) => { const d = u === 'kg' ? { step: 5, min: 5, max: 140 } : { step: 10, min: 10, max: 300 }; const x = (lo.stack || {})[u] || {}; return { ...d, ...x }; };
// The set editor works in the exercise's own unit (kettlebells are kg even when you lift in lb).
export const seU = (st) => uOf(st?.exId && ex(st.exId));
// Racks of fixed weights, as the lightest plus ranges: "2.5 to 25 by 2.5, then to 150 by 5".
// Dumbbells are kept per unit; kettlebells are always kg. Older saves had a single min/step/max.
const RACKS = {
  db: { lb: { min: 2.5, tiers: [{ step: 2.5, to: 25 }, { step: 5, to: 150 }] }, kg: { min: 1, tiers: [{ step: 1, to: 10 }, { step: 2, to: 60 }] } },
  kb: { kg: { min: 4, tiers: [{ step: 2, to: 28 }, { step: 4, to: 48 }] } },
};
export function rackSpec(rack, u) {
  const ru = rack === 'kb' ? 'kg' : u;
  const saved = rack === 'kb' ? S.settings.kbs : (S.settings.dbs || {})[ru];
  const sp = saved?.tiers ? saved : saved?.step ? { min: saved.min, tiers: [{ step: saved.step, to: saved.max }] } : RACKS[rack][ru] || RACKS.db.lb;
  return { ru, min: sp.min, tiers: sp.tiers.map((t) => ({ ...t })) };
}
// every weight on the rack, in the exercise's unit
export function rackList(rack, u) {
  const sp = rackSpec(rack, u);
  const out = [];
  let last = null;
  for (const t of sp.tiers) {
    if (!(t.step > 0)) continue;
    let w = last == null ? sp.min : last + t.step; // a new range carries on from the last weight by its own step
    for (let i = 0; i < 400 && w <= t.to + 1e-9; i++) { last = Math.round(w * 1000) / 1000; out.push(last); w = last + t.step; }
  }
  return out.map((v) => (sp.ru === u ? v : C.num(C.toUnit(C.fromUnit(v, sp.ru), u), 2)));
}
const rackOf = (lo) => lo.rack || 'db';
function onList(t, list) {
  if (!list.length) return { v: C.num(t, 2), ok: true, lo: t, hi: t };
  let lo = list[0], hi = list[list.length - 1];
  for (const w of list) { if (w <= t + 1e-6) lo = w; if (w >= t - 1e-6) { hi = w; break; } }
  const v = Math.abs(t - lo) <= Math.abs(hi - t) ? lo : hi;
  return { v: C.num(v, 2), ok: Math.abs(v - t) < 1e-6, lo: C.num(lo, 2), hi: C.num(hi, 2) };
}
// the next loadable weight from cur in a direction, or the nearest one (dir 0)
export function stepWeight(st, cur, dir) {
  const lo = st.lo || loadingFor(st.exId);
  if (DB_KINDS.has(lo.kind)) {
    const two = lo.kind === 'db2' && lo.log === 'total' ? 2 : 1;
    const list = rackList(rackOf(lo), seU(st));
    const per = cur / two;
    if (dir === 0) return Number(onList(per, list).v) * two;
    const nx = dir > 0 ? list.find((w) => w > per + 1e-6) : [...list].reverse().find((w) => w < per - 1e-6);
    return (nx ?? (dir > 0 ? list[list.length - 1] : list[0])) * two;
  }
  const step = plateStep(st);
  return Math.max(0, Math.round(cur / step) * step + dir * step);
}
const sideOf = (lo) => (lo.kind === 'onesided' ? 1 : lo.kind === 'barbell' ? 2 : lo.sides || 2);
const loPlates = (lo) => ({ ...lo, sides: sideOf(lo) });
// The step weights move by for this loading (−/+ and rounding the % rows).
export function plateStep(st) {
  const u = seU(st);
  const lo = st.lo || loadingFor(st.exId);
  if (STACK_KINDS.has(lo.kind)) { const k = stackOf(lo, u); return lo.kind === 'stack2' && lo.log === 'total' ? k.step * 2 : k.step; }
  if (DB_KINDS.has(lo.kind)) { const t = rackSpec(rackOf(lo), u).tiers[0]?.step || 5; return lo.kind === 'db2' && lo.log === 'total' ? t * 2 : t; }
  if (lo.kind === 'none') return u === 'kg' ? 1 : 2.5;
  const L = loPlates(lo);
  const on = plateInv(L, u).filter((x) => !x.off && x.count >= L.sides).map((x) => x.p);
  const smallest = Math.min(...(on.length ? on : S.settings.plates[u] || [2.5]));
  return (smallest * L.sides) / (lo.ratio || 1);
}
// nearest weight on a min..max by step rack: { v, ok, lo, hi }
function onRack(t, k) {
  const v = Math.min(k.max, Math.max(k.min, Math.round((t - k.min) / k.step) * k.step + k.min));
  const lo = Math.max(k.min, Math.floor((t - k.min) / k.step + 1e-9) * k.step + k.min), hi = Math.min(k.max, lo + k.step);
  return { v: C.num(v, 2), ok: Math.abs(v - t) < 1e-6, lo: C.num(lo, 2), hi: C.num(hi, 2) };
}
const altBtns = (t, vals, u) => `<div class="plalt"><p class="center warn">Can't make exactly ${C.num(t, 2)} ${u}.</p>${[...new Set(vals)].filter((v) => v !== C.num(t, 2)).map((v) => `<button class="chip" data-act="pluse" data-v="${v}"><b>${v}</b> ${u}</button>`).join('')}</div>`;
function stackViz(pin, k, label, count = 1) {
  const n = Math.min(24, Math.round((k.max - k.min) / k.step) + 1);
  const at = Math.round((pin - k.min) / k.step);
  const rows = Array.from({ length: n }, (_, i) => `<i class="${i === Math.min(at, n - 1) ? 'pin' : i < at ? 'lift' : ''}"></i>`).join('');
  const stk = `<div class="stk">${rows}</div>`;
  // two stacks: one each side of the numbers, like the machine
  return `<div class="stackviz ${count === 2 ? 'two' : ''}" aria-hidden="true">${stk}${label}${count === 2 ? stk : ''}</div>`;
}
const dbViz = (n, w, u) => `<div class="dbviz" aria-hidden="true">${Array.from({ length: n }, () => `<span class="db"><i></i><b>${w}</b><i></i></span>`).join('')}<em>${u}</em></div>`;
function plOut(st, e) {
  const u = seU(st);
  const lo = st.lo;
  const t = parseFloat(st.target);
  if (lo.kind === 'none') return `<p class="muted center small plnone">No calculator for bodyweight or other loading. Pick how it's loaded below.</p>`;
  if (!(t > 0)) return `<p class="muted center small plnone">Enter a weight.</p>`;
  if (STACK_KINDS.has(lo.kind)) {
    const k = stackOf(lo, u);
    const per = lo.kind === 'stack2' && lo.log === 'total' ? t / 2 : t;
    const r = onRack(per, k);
    const f = (v) => C.num(lo.kind === 'stack2' && lo.log === 'total' ? v * 2 : v, 2);
    const msg = lo.kind === 'stack2' ? `Set <b>both pins</b> to ${r.v} ${u}` : lo.kind === 'stack2p' ? `Pin at ${r.v} ${u} · shared by both handles` : `Pin at ${r.v} ${u}`;
    const pos = Math.round((r.v - k.min) / k.step) + 1, of = Math.round((k.max - k.min) / k.step) + 1;
    return `${stackViz(r.v, k, `<div class="stkl"><b>${r.v}</b><span>${u}${lo.kind === 'stack2' ? ' each' : ''} · plate ${pos} of ${of}</span></div>`, lo.kind === 'stack2' ? 2 : 1)}<p class="center plline">${msg}</p>${r.ok ? '' : altBtns(t, [f(r.lo), f(r.hi)], u)}`;
  }
  if (DB_KINDS.has(lo.kind)) {
    const per = lo.kind === 'db2' && lo.log === 'total' ? t / 2 : t;
    const r = onList(per, rackList(rackOf(lo), u));
    const f = (v) => C.num(lo.kind === 'db2' && lo.log === 'total' ? v * 2 : v, 2);
    const thing = rackOf(lo) === 'kb' ? 'kettlebell' : 'dumbbell';
    // kettlebells are marked in kg: name the bell in kg, with what you log in brackets
    const ru = rackSpec(rackOf(lo), u).ru;
    const bell = ru === u ? `${r.v} ${u}` : `${C.num(C.toUnit(C.fromUnit(Number(r.v), u), ru), 1)} ${ru}`;
    const logged = ru === u ? '' : ` (${f(r.v)} ${u}${lo.kind === 'db2' && lo.log === 'total' ? ' total' : ''})`;
    const msg = lo.kind === 'db2' ? `Two ${bell} ${thing}s${logged || (lo.log === 'total' ? ` (${f(r.v)} total)` : '')}` : lo.kind === 'db1two' ? `One ${bell} ${thing}, both hands${logged}` : `One ${bell} ${thing}, one arm${logged}`;
    return `${dbViz(lo.kind === 'db2' ? 2 : 1, ru === u ? r.v : C.num(C.toUnit(C.fromUnit(Number(r.v), u), ru), 1), ru)}<p class="center plline">${msg}</p>${r.ok ? '' : altBtns(t, [f(r.lo), f(r.hi)], u)}`;
  }
  const L = loPlates(lo);
  const plates = S.settings.plates[u] || [];
  const base = C.toUnit(lo.base || 0, u);
  const r = C.loadPlan(t, { base, sides: L.sides, ratio: lo.ratio, plates, limits: invLimits(L, u) });
  const where = L.sides === 1 ? 'on the loaded side' : 'each side';
  if (r?.light) return `<p class="center warn">That's lighter than the empty ${lo.kind === 'barbell' ? 'bar' : 'machine'} (${C.num(base, 2)} ${u}).</p>`;
  return `${plateViz(r.side, plates, L.sides)}
    <p class="center plline">${C.num(base, 2)} ${lo.kind === 'barbell' ? 'bar' : 'empty'} + ${r.side.length ? r.side.map((p) => C.num(p, 2)).join(', ') : 'no plates'} ${where}${lo.ratio === 2 ? ' (÷2)' : ''}</p>
    ${r.ok ? '' : altBtns(t, [r.under, r.over].filter(Boolean).map((o) => C.num(o.logged, 2)), u)}`;
}
// the setup for the kind of loading: plates you have, stack, or dumbbells
function setupFor(st) {
  const u = seU(st);
  const lo = st.lo;
  const num = (f, v, lab, extra = '') => `<div class="plrow"><span>${lab}</span><input data-chg="loset" data-f="${f}" inputmode="decimal" value="${C.num(v, 2)}" ${extra}><em>${u}</em></div>`;
  const seg = (f, opts) => `<div class="plseg">${opts.map(([v, l]) => `<button class="${lo[f] === v ? 'on' : ''}" data-act="plset" data-f="${f}" data-v="${v}">${l}</button>`).join('')}</div>`;
  if (PLATE_KINDS.has(lo.kind)) {
    const L = loPlates(lo);
    const inv = plateInv(L, u).map((x, i) => `<div class="plinv ${x.off ? 'off' : ''}">
      <button class="plchip" data-act="pltoggle" data-v="${x.p}" style="--pc:${PALETTE[i % PALETTE.length]}" aria-pressed="${!x.off}" aria-label="${C.num(x.p, 2)} ${u} plates ${x.off ? 'off' : 'on'}">${C.num(x.p, 2)}</button>
      <button class="icon sm" data-act="plcount" data-v="${x.p}" data-d="-1" aria-label="2 fewer" ${x.off || x.count <= 0 ? 'disabled' : ''}>−</button>
      <input class="plcnt" inputmode="numeric" data-chg="plcountset" data-v="${x.p}" value="${x.count}" aria-label="How many ${C.num(x.p, 2)} ${u} plates" ${x.off ? 'disabled' : ''}>
      <button class="icon sm" data-act="plcount" data-v="${x.p}" data-d="1" aria-label="2 more" ${x.off ? 'disabled' : ''}>+</button>
    </div>`).join('');
    return `<section class="card seplates"><h4>Plates you have <span class="muted small">tap a size to turn it off</span></h4><div class="plinvs">${inv}</div>
      <div class="plsetrows">${num('base', C.toUnit(lo.base || 0, u), lo.kind === 'barbell' ? 'Bar weight' : 'Empty weight')}
      ${lo.kind === 'plates' ? `<div class="plrow"><span>Loaded</span>${seg('sides', [[2, 'Both sides'], [1, 'One side']])}</div>` : ''}
      ${lo.kind !== 'barbell' ? `<div class="plrow"><span>Pulley</span>${seg('ratio', [[1, '1:1'], [2, '2:1, log half']])}</div>` : ''}</div></section>`;
  }
  if (STACK_KINDS.has(lo.kind)) {
    const k = stackOf(lo, u);
    return `<section class="card seplates"><h4>${lo.kind === 'stack2' ? 'Each stack' : 'The stack'} <span class="muted small">for this machine</span></h4>
      <div class="plsetrows">${num('stack.min', k.min, 'Top plate')}${num('stack.step', k.step, 'Each plate')}${num('stack.max', k.max, 'Whole stack')}
      ${lo.kind === 'stack2' ? `<div class="plrow"><span>You log</span>${seg('log', [['each', 'One stack'], ['total', 'Both stacks']])}</div>` : ''}</div></section>`;
  }
  if (DB_KINDS.has(lo.kind)) {
    const rack = rackOf(lo);
    const sp = rackSpec(rack, u);
    const list = rackList(rack, sp.ru);
    const rn = (f, v, extra = '') => `<input data-chg="rackset" data-rack="${rack}" data-f="${f}" inputmode="decimal" value="${C.num(v, 2)}" ${extra}>`;
    const preview = list.length > 12 ? `${list.slice(0, 5).map((w) => C.num(w, 2)).join(', ')} … ${list.slice(-3).map((w) => C.num(w, 2)).join(', ')}` : list.map((w) => C.num(w, 2)).join(', ');
    return `<section class="card seplates"><h4>${rack === 'kb' ? 'Kettlebells' : 'Dumbbells'} <span class="muted small">at your gym, for every exercise · ${sp.ru}</span></h4>
      <div class="plrow"><span>Weights</span><div class="plseg"><button class="${rack === 'db' ? 'on' : ''}" data-act="plset" data-f="rack" data-v="db">Dumbbells</button><button class="${rack === 'kb' ? 'on' : ''}" data-act="plset" data-f="rack" data-v="kb">Kettlebells</button></div></div>
      <div class="rack">
        <div class="rackrow"><span>Lightest</span>${rn('min', sp.min)}<em>${sp.ru}</em></div>
        ${sp.tiers.map((t, i) => `<div class="rackrow"><span>${i ? 'then' : ''} by</span>${rn(`step.${i}`, t.step)}<span>up to</span>${rn(`to.${i}`, t.to)}<button class="icon sm" data-act="rackdel" data-rack="${rack}" data-i="${i}" aria-label="Remove this range" ${sp.tiers.length === 1 ? 'disabled' : ''}>${icon('x')}</button></div>`).join('')}
        <button class="linkbtn" data-act="rackadd" data-rack="${rack}">+ Add a range</button>
        <p class="muted small">${list.length} weights: ${preview} ${sp.ru}</p>
      </div>
      ${lo.kind === 'db2' ? `<div class="plrow"><span>You log</span>${seg('log', [['each', `One ${rack === 'kb' ? 'bell' : 'dumbbell'}`], ['total', 'Both together']])}</div>` : ''}</section>`;
  }
  return '';
}
// Reps tab: a calculator you type into (starts from the set), or the exercise's current 1RM; 1RM to 20RM.
function repsTab(st, e) {
  const u = seU(st);
  const cur = e ? P.maxOf(e.id) : null;
  const curU = cur?.value ? C.toUnit(cur.value, u) : 0;
  if (!curU) st.rm = 'calc';
  st.rm ||= 'calc';
  st.cw ??= st.target; st.cr ??= st.reps || '';
  const w = parseFloat(st.cw), r = parseInt(st.cr, 10);
  const est = st.rm === 'cur' ? curU : w > 0 && r > 0 ? C.e1rmAt(w, r) : 0;
  const seg = curU ? `<div class="plseg rmseg"><button class="${st.rm === 'calc' ? 'on' : ''}" data-act="rmmode" data-v="calc">Calculator</button><button class="${st.rm === 'cur' ? 'on' : ''}" data-act="rmmode" data-v="cur">Current 1RM · ${C.num(curU, 1)}</button></div>` : '';
  const inputs = st.rm === 'calc' ? `<div class="rcin">
      <label class="lab" for="rc-w">Weight (${u})</label><div class="pltarget"><button class="icon" data-act="rcstep" data-f="cw" data-v="-1" aria-label="Lighter">−</button><input id="rc-w" data-bind="rc" data-f="cw" inputmode="decimal" value="${esc(st.cw)}" placeholder="0"><button class="icon" data-act="rcstep" data-f="cw" data-v="1" aria-label="Heavier">+</button></div>
      <label class="lab" for="rc-r">Reps</label><div class="pltarget"><button class="icon" data-act="rcstep" data-f="cr" data-v="-1" aria-label="Fewer reps">−</button><input id="rc-r" data-bind="rc" data-f="cr" inputmode="numeric" value="${esc(st.cr)}" placeholder="0"><button class="icon" data-act="rcstep" data-f="cr" data-v="1" aria-label="More reps">+</button></div>
    </div>` : `<p class="muted small center">${esc(cur.source === 'entered' ? 'The 1RM you entered' : 'From your sets')} · the one programs plan from</p>`;
  return `<div class="scroll form seteditor">${seg}${inputs}<div id="rc-out">${rmList(est, u, w, r)}</div></div>`;
}
function rmList(est, u, w, r) {
  if (!(est > 0)) return `<p class="muted small center">Type a weight and reps.</p>`;
  const rows = Array.from({ length: 20 }, (_, i) => {
    const n = i + 1, pct = C.pctFor(n), v = est * pct;
    const on = st0(w, r, v, n);
    return `<button class="rcrow ${on ? 'on' : ''}" data-act="rmuse" data-v="${C.num(v, 1)}" data-r="${n}"><span>${n}RM</span><b>${C.num(v, 1)} <small>${u}</small></b><em>${C.num(pct * 100, 1)}%</em></button>`;
  }).join('');
  return `<div class="rcbig"><span class="muted small">Estimated 1RM</span><b>${C.num(est, 1)}</b> ${u}</div><div class="rclist">${rows}</div>
    <p class="muted small">Tap a row to put that weight and reps on the set.</p>`;
}
const st0 = (w, r, v, n) => r === n && Math.abs(w - v) < 0.6;
// The set editor: Plates (weight, reps, what to load, how it's loaded) and Reps (the rep calculator).
// Opened by swiping a set right, or Plates in the workout toolbar. On the way out it offers to change the set.
export function sheetPlates(st) {
  const u = seU(st);
  const e = st.exId && ex(st.exId);
  st.lo ||= loadingFor(st.exId);
  st.tab ||= 'plates';
  st.target ??= '';
  st.reps ??= '';
  const s = st.setId && S.get('sets', st.setId);
  const head = `${sheetHead(e ? `<span class="ell">${esc(e.name)}</span>` : 'Set editor')}
    <div class="tabs"><button class="${st.tab === 'plates' ? 'on' : ''}" data-act="setab" data-t="plates">Plates</button><button class="${st.tab === 'reps' ? 'on' : ''}" data-act="setab" data-t="reps">Reps</button></div>`;
  if (st.tab === 'reps') return head + repsTab(st, e);
  const kind = KINDS.find((k) => k[0] === st.lo.kind) || KINDS[0];
  const sub = s ? `${s.kind === 'warm' ? 'Warm-up · ' : ''}${esc(shortDate(s.date))}${C.isDone(s) ? ' · logged' : ''}` : e ? 'No set picked' : '';
  return `${head}
    <div class="scroll form plsheet seteditor">
      ${sub ? `<p class="muted small plfor">${sub}</p>` : ''}
      <div class="sefields">
        <div class="sefield"><label class="lab" for="pl-t">Weight (${u})</label><div class="pltarget"><button class="icon" data-act="plstep" data-v="-1" aria-label="Lighter">−</button><input id="pl-t" data-bind="pl" data-f="target" inputmode="decimal" value="${esc(st.target)}" placeholder="0"><button class="icon" data-act="plstep" data-v="1" aria-label="Heavier">+</button></div></div>
        <div class="sefield reps"><label class="lab" for="pl-r">Reps</label><div class="pltarget"><button class="icon" data-act="serep" data-v="-1" aria-label="Fewer reps">−</button><input id="pl-r" data-bind="pl" data-f="reps" inputmode="numeric" value="${esc(st.reps)}" placeholder="0"><button class="icon" data-act="serep" data-v="1" aria-label="More reps">+</button></div></div>
      </div>
      <div id="pl-out">${plOut(st, e)}</div>
      <section class="card sekind"><h4>How it's loaded <span class="muted small">${e ? 'for this exercise' : 'default'}</span></h4>
        ${st.kinds ? `<div class="kinds">${KINDS.map(([k, l, d]) => `<button class="lkind ${k === st.lo.kind ? 'on' : ''}" data-act="lokind" data-v="${k}"><b>${l}</b><span>${d}</span></button>`).join('')}</div>`
          : `<button class="kindnow" data-act="lokinds"><b>${kind[1]}</b><span class="muted small">${kind[2]}</span><em>Change</em></button>`}
      </section>
      ${setupFor(st)}
    </div>`;
}
// parts of the editor that follow what you type
export function setEditorLive(st) {
  const e = st.exId && ex(st.exId);
  const u = seU(st);
  if (st.tab === 'reps') {
    const cur = e ? P.maxOf(e.id) : null;
    const curU = cur?.value ? C.toUnit(cur.value, u) : 0;
    const w = parseFloat(st.cw), r = parseInt(st.cr, 10);
    return { rc: rmList(st.rm === 'cur' ? curU : w > 0 && r > 0 ? C.e1rmAt(w, r) : 0, u, w, r) };
  }
  return { out: plOut(st, e) };
}
export function openPlates(exId, kg, setId) {
  const s = setId && S.get('sets', setId);
  const target = kg > 0 ? String(C.num(C.toUnit(kg, uOf(ex(exId))), 2)) : '';
  const reps = s ? String(s.reps || s.treps || '') : '';
  push({ type: 'plates', exId, setId, target, start: target, reps, startReps: reps });
}
export const sheet1RM = sheetPlates;

// ---- exercise library
export function sheetLibrary(st) {
  const cats = [...S.data.categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  st.after = st.linked ? null : () => { if (st.linked) return; st.linked = true; X.backfillLinks().then(() => { if (top() === st) renderLayer(); }); };
  const ng = X.findGroups().length;
  const dupHtml = `<button class="card listbtn" data-act="exnames"><b>Exercise names${ng ? ` · ${ng} possible duplicate${ng === 1 ? '' : 's'}` : ''}</b><span class="muted small">Merge the same lift under different names, and see every pairing</span></button>`;
  return `${sheetHead('Exercises', '<button class="chip" data-act="newex">+ New</button>')}
    <div class="scroll"><input class="search" type="search" placeholder="Search exercises or muscles" data-filter=".libcat, .librow" autocomplete="off">${dupHtml}
      ${cats.map((c) => {
        const list = S.data.exercises.filter((e) => e.categoryId === c.id).sort((a, b) => a.name.localeCompare(b.name));
        const key = (e) => esc([e.name, ...(e.aliases || []), c.name].join(' ').toLowerCase());
        return `<section class="libcat" data-name="${esc([c.name, ...list.flatMap((e) => [e.name, ...(e.aliases || [])])].join(' ').toLowerCase())}"><h2 class="cathead"><span class="dot" style="background:${c.color}"></span>${esc(c.name)}
        <button class="icon sm" data-act="editcat" data-id="${c.id}" aria-label="Edit category">${icon('edit')}</button></h2>
        ${list.map((e) => `<button class="pickrow librow" data-name="${key(e)}" data-act="openex" data-id="${e.id}" style="--cat:${c.color}"><span>${esc(e.name)}${(e.aliases || []).length ? ` <span class="muted small">aka ${esc(e.aliases.join(', '))}</span>` : ''}</span><span class="muted small">${setsFor(e.id).length || ''}</span></button>`).join('')}</section>`;
      }).join('')}
      <p class="muted small">Exercises are grouped by their main muscle. Tap one for its how-to, history, graphs, 1RM and records; the pencil edits it.</p>
    </div>`;
}

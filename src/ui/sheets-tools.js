// AFS Lift UI: sheets-tools. Split from main.js; see src/main.js for boot.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as P from '../programs.js';
import { lineChart } from '../chart.js';
import { PALETTE } from '../seed.js';
import { top, ui } from './state.js';
import * as X from '../exlib.js';
import { W, esc, ex, icon, push, renderLayer, setsFor, sheetHead, shortDate, unit } from './core.js';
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

// ---- plate calculator
// Each exercise keeps its own loading: base weight, one or both sides, 2:1 pulley, and plate limits.
export function defaultLoading(e) {
  const n = e?.name || '';
  const oneSide = /landmine|t-?bar|meadows/i.test(n);
  const machine = /machine|hack|leg press|sled|smith|lever|plate.?loaded|pendulum|belt squat|cable|pulley/i.test(n);
  return { base: oneSide || machine ? 0 : S.settings.bar || 20, sides: oneSide ? 1 : 2, ratio: 1, limits: {} };
}
export function loadingFor(exId) {
  const e = exId && ex(exId);
  const saved = e ? e.loading : S.settings.loading;
  return { ...defaultLoading(e), ...(saved || {}), limits: { ...((saved || {}).limits || {}) } };
}
export async function saveLoading(exId, lo) {
  if (exId && ex(exId)) await S.put('exercises', { ...ex(exId), loading: lo });
  else await S.saveSettings({ loading: lo });
}
export function plateViz(side, plates, sides) {
  const max = Math.max(...plates, 1);
  const bar = `<div class="sleeve"></div>`;
  const pl = side.map((p) => `<div class="plate" style="height:${34 + (p / max) * 86}px;background:${PALETTE[plates.indexOf(p) % PALETTE.length]}">${C.num(p, 2)}</div>`).join('');
  return `<div class="barviz">${bar}${pl || '<span class="muted small">empty</span>'}</div>`;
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
const setRpe = (st) => (st.setId && S.get('sets', st.setId)?.rpe) || 0;
// Estimated 1RM, from the weight × reps here or the exercise's current one, with a % table you can load from.
function rmBlock(st, e) {
  const u = unit();
  const w = parseFloat(st.target), r = parseInt(st.reps, 10);
  const cur = e ? P.maxOf(e.id) : null;
  const curU = cur?.value ? C.toUnit(cur.value, u) : 0;
  if (!e || !curU) st.rm = 'set';
  st.rm ||= 'set';
  const fromSet = w > 0 && r > 0 ? C.e1rmAt(w, r, setRpe(st)) : 0;
  const est = st.rm === 'cur' ? curU : fromSet;
  const seg = e && curU ? `<div class="plseg rmseg"><button class="${st.rm === 'set' ? 'on' : ''}" data-act="rmmode" data-v="set">From ${w > 0 && r > 0 ? `${C.num(w, 2)} × ${r}` : 'this set'}</button><button class="${st.rm === 'cur' ? 'on' : ''}" data-act="rmmode" data-v="cur">Current 1RM</button></div>` : '';
  if (!(est > 0)) return `${seg}<p class="muted small center">Enter a weight and reps to estimate a 1RM.</p>`;
  const step = plateStep(st);
  const rows = [100, 95, 90, 85, 80, 75, 70, 65, 60, 55, 50].map((p) => {
    const v = Math.round((est * p) / 100 / step) * step;
    return `<button class="rmrow ${Math.abs(v - w) < 1e-6 ? 'on' : ''}" data-act="rmuse" data-v="${C.num(v, 2)}" data-r="${C.repsAtPercent(p / 100)}"><span>${p}%</span><b>${C.num(v, 2)}</b><em>~${C.repsAtPercent(p / 100)}</em></button>`;
  }).join('');
  return `${seg}<div class="rmbig"><b>${C.num(est, 1)}</b> ${u}<span class="muted small">${st.rm === 'cur' ? `current 1RM · ${esc(cur.source === 'entered' ? 'entered' : 'from your sets')}` : `estimated 1RM${st.rm === 'set' && curU ? ` · current ${C.num(curU, 1)}` : ''}`}</span></div>
    <div class="rmgrid">${rows}</div>
    <p class="muted small">Tap a row to load that weight and its usual reps. Weights are rounded to what your plates can make.</p>`;
}
export function plateStep(st) {
  const u = unit();
  const lo = st.lo || loadingFor(st.exId);
  const on = plateInv(lo, u).filter((x) => !x.off && x.count >= (lo.sides || 2)).map((x) => x.p);
  const smallest = Math.min(...(on.length ? on : S.settings.plates[u] || [2.5]));
  return (smallest * (lo.sides || 2)) / (lo.ratio || 1);
}
function plOut(st, e) {
  const u = unit();
  const lo = st.lo;
  const plates = S.settings.plates[u] || [];
  const t = parseFloat(st.target);
  const base = C.toUnit(lo.base || 0, u);
  const r = t > 0 ? C.loadPlan(t, { base, sides: lo.sides, ratio: lo.ratio, plates, limits: invLimits(lo, u) }) : null;
  const where = lo.sides === 1 ? 'on the loaded side' : 'each side';
  if (r?.light) return `<p class="center warn">That's lighter than the empty ${e ? 'machine' : 'bar'} (${C.num(base, 2)} ${u}).</p>`;
  if (!r) return `<div class="barviz"><div class="sleeve"></div><span class="muted small">enter a weight</span></div>`;
  return `${plateViz(r.side, plates, lo.sides)}
    <p class="center plline">${C.num(base, 2)} base + ${r.side.length ? r.side.map((p) => C.num(p, 2)).join(', ') : 'no plates'} ${where}${lo.ratio === 2 ? ' (÷2)' : ''}</p>
    ${r.ok ? '' : `<div class="plalt"><p class="center warn">Can't make exactly ${C.num(t, 2)} ${u} with these plates.</p>
      ${[r.under, r.over].filter(Boolean).map((o) => `<button class="chip" data-act="pluse" data-v="${o.logged}"><b>${C.num(o.logged, 2)}</b> ${u}<span class="muted small"> · ${o.side.map((p) => C.num(p, 2)).join(', ') || 'no plates'}</span></button>`).join('')}</div>`}`;
}
// The set editor: weight and reps, the plates to load them, the plates you have, and the 1RM math —
// opened by swiping a set right, or Plates in the workout toolbar. On the way out it offers to change the set.
export function sheetPlates(st) {
  const u = unit();
  const e = st.exId && ex(st.exId);
  st.lo ||= loadingFor(st.exId);
  const lo = st.lo;
  st.target ??= '';
  st.reps ??= '';
  const s = st.setId && S.get('sets', st.setId);
  const base = C.toUnit(lo.base || 0, u);
  const seg = (f, opts) => `<div class="plseg">${opts.map(([v, l]) => `<button class="${lo[f] === v ? 'on' : ''}" data-act="plset" data-f="${f}" data-v="${v}">${l}</button>`).join('')}</div>`;
  const inv = plateInv(lo, u).map((x, i) => `<div class="plinv ${x.off ? 'off' : ''}">
      <button class="plchip" data-act="pltoggle" data-v="${x.p}" style="--pc:${PALETTE[i % PALETTE.length]}" aria-pressed="${!x.off}" aria-label="${C.num(x.p, 2)} ${u} plates ${x.off ? 'off' : 'on'}">${C.num(x.p, 2)}</button>
      <button class="icon sm" data-act="plcount" data-v="${x.p}" data-d="-1" aria-label="2 fewer" ${x.off || x.count <= 0 ? 'disabled' : ''}>−</button>
      <input class="plcnt" inputmode="numeric" data-chg="plcountset" data-v="${x.p}" value="${x.count}" aria-label="How many ${C.num(x.p, 2)} ${u} plates" ${x.off ? 'disabled' : ''}>
      <button class="icon sm" data-act="plcount" data-v="${x.p}" data-d="1" aria-label="2 more" ${x.off ? 'disabled' : ''}>+</button>
    </div>`).join('');
  const sub = s ? `${s.kind === 'warm' ? 'Warm-up · ' : ''}${esc(shortDate(s.date))}${C.isDone(s) ? ' · logged' : ''}` : e ? 'No set picked' : 'Any bar';
  return `${sheetHead(e ? `<span class="ell">${esc(e.name)}</span>` : 'Set editor')}
    <div class="scroll form plsheet seteditor">
      <p class="muted small plfor">${sub}</p>
      <div class="sefields">
        <div class="sefield"><label class="lab" for="pl-t">Weight (${u})</label><div class="pltarget"><button class="icon" data-act="plstep" data-v="-1" aria-label="Lighter">−</button><input id="pl-t" data-bind="pl" data-f="target" inputmode="decimal" value="${esc(st.target)}" placeholder="0"><button class="icon" data-act="plstep" data-v="1" aria-label="Heavier">+</button></div></div>
        <div class="sefield reps"><label class="lab" for="pl-r">Reps</label><div class="pltarget"><button class="icon" data-act="serep" data-v="-1" aria-label="Fewer reps">−</button><input id="pl-r" data-bind="pl" data-f="reps" inputmode="numeric" value="${esc(st.reps)}" placeholder="0"><button class="icon" data-act="serep" data-v="1" aria-label="More reps">+</button></div></div>
      </div>
      <div id="pl-out">${plOut(st, e)}</div>
      <section class="card seplates"><h4>Plates you have <span class="muted small">${e ? 'for this exercise' : 'default'} · tap a size to turn it off</span></h4>
        <div class="plinvs">${inv}</div></section>
      <section class="card se1rm" id="se-rm">${rmBlock(st, e)}</section>
      <details class="card plsetup"><summary>Bar and loading <span class="muted small">${C.num(base, 2)} ${u} empty · ${lo.sides === 1 ? 'one side' : 'both sides'}${lo.ratio === 2 ? ' · 2:1' : ''}</span></summary>
        <div class="plrow"><span>Empty weight</span><input id="pl-b" data-bind="pl" data-f="base" inputmode="decimal" value="${C.num(base, 2)}"><em>${u}</em></div>
        <div class="plrow"><span>Loaded</span>${seg('sides', [[2, 'Both sides'], [1, 'One side']])}</div>
        <div class="plrow"><span>Pulley</span>${seg('ratio', [[1, '1:1'], [2, '2:1, log half']])}</div>
        <p class="muted small">Empty weight is what you'd log with nothing loaded (bar, sled or handle). One side: landmines, T-bars, single-arm levers. 2:1 pulley: you log half of what's loaded. Plate sizes are in Settings.</p>
      </details>
    </div>`;
}
// parts of the editor that follow what you type
export function setEditorLive(st) {
  const e = st.exId && ex(st.exId);
  return { out: plOut(st, e), rm: rmBlock(st, e) };
}
export function openPlates(exId, kg, setId) {
  const s = setId && S.get('sets', setId);
  const target = kg > 0 ? String(C.num(C.toUnit(kg, unit()), 2)) : '';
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

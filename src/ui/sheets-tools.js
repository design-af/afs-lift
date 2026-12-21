// AFS Lift UI: sheets-tools. Split from main.js; see src/main.js for boot.
import * as S from '../store.js';
import * as C from '../calc.js';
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
export function sheetPlates(st) {
  const u = unit();
  const plates = S.settings.plates[u] || [];
  const e = st.exId && ex(st.exId);
  st.lo ||= loadingFor(st.exId);
  const lo = st.lo;
  const lim = lo.limits[u] || {};
  st.target ??= '';
  const t = parseFloat(st.target);
  const base = C.toUnit(lo.base || 0, u);
  const r = t > 0 ? C.loadPlan(t, { base, sides: lo.sides, ratio: lo.ratio, plates, limits: lim }) : null;
  const where = lo.sides === 1 ? 'on the loaded side' : 'each side';
  const line = (o) => `${C.num(base, 2)} base + ${C.num(o.sum, 2)} ${where}${lo.ratio === 2 ? ' (÷2)' : ''}: ${o.side.length ? o.side.map((p) => C.num(p, 2)).join(', ') : 'no plates'}`;
  let out = '';
  if (r?.light) out = `<p class="center warn">That's lighter than the empty ${e ? 'machine' : 'bar'} (${C.num(base, 2)} ${u}).</p>`;
  else if (r) {
    out = `${plateViz(r.side, plates, lo.sides)}
      <p class="center plline">${line(r)}</p>
      ${r.ok ? '' : `<div class="plalt">
        <p class="center warn">Can't make exactly ${C.num(t, 2)} ${u} with ${Object.keys(lim).length ? 'these limits' : 'these plates'}.</p>
        ${[['under', r.under], ['over', r.over]].filter(([, o]) => o).map(([k, o]) => `<button class="chip" data-act="pluse" data-v="${o.logged}"><b>${C.num(o.logged, 2)}</b> ${u}<span class="muted small"> · ${o.side.map((p) => C.num(p, 2)).join(', ') || 'no plates'}</span></button>`).join('')}
      </div>`}`;
  }
  const seg = (f, opts) => `<div class="plseg">${opts.map(([v, l]) => `<button class="${lo[f] === v ? 'on' : ''}" data-act="plset" data-f="${f}" data-v="${v}">${l}</button>`).join('')}</div>`;
  const limLabel = (p) => { const L = lim[p]; return L == null ? '∞' : `×${L}`; };
  return `${sheetHead(e ? 'Plates' : 'Plate calculator')}
    <div class="scroll form plsheet">
      ${e ? `<p class="muted small plfor">Saved for <b>${esc(e.name)}</b></p>` : `<p class="muted small plfor">Default for exercises without their own setup</p>`}
      <div class="pltarget"><button class="icon" data-act="plstep" data-v="-1">−</button><input id="pl-t" data-bind="pl" data-f="target" inputmode="decimal" value="${esc(st.target)}" placeholder="Weight (${u})"><button class="icon" data-act="plstep" data-v="1">+</button></div>
      <div id="pl-out">${out}</div>
      <div class="card plsetup">
        <div class="plrow"><span>Empty weight</span><input id="pl-b" data-bind="pl" data-f="base" inputmode="decimal" value="${C.num(base, 2)}"><em>${u}</em></div>
        <div class="plrow"><span>Loaded</span>${seg('sides', [[2, 'Both sides'], [1, 'One side']])}</div>
        <div class="plrow"><span>Pulley</span>${seg('ratio', [[1, '1:1'], [2, '2:1, log half']])}</div>
        <div class="plrow col"><span>Most of each plate ${lo.sides === 1 ? 'on the loaded side' : 'per side'} <em class="muted">(tap to change)</em></span>
          <div class="pllimits">${plates.map((p) => `<button class="${lim[p] === 0 ? 'off' : lim[p] != null ? 'set' : ''}" data-act="pllimit" data-v="${p}"><b>${C.num(p, 2)}</b><span>${limLabel(p)}</span></button>`).join('')}</div>
          ${Object.keys(lim).length ? `<button class="linkbtn" data-act="plreset">Clear limits</button>` : ''}
        </div>
      </div>
      <p class="muted small">Empty weight is what you'd log with nothing loaded (bar, sled or handle). One side: landmines, T-bars, single-arm levers. 2:1 pulley: you log half of what's loaded. Plate sizes you own are in Settings; limits here are for this exercise only.</p>
    </div>`;
}
export function openPlates(exId, kg, setId) {
  push({ type: 'plates', exId, setId, target: kg > 0 ? String(C.num(C.toUnit(kg, unit()), 2)) : '' });
}

// ---- 1RM calculator
export function sheet1RM(st) {
  st.w ??= ''; st.r ??= '';
  const w = parseFloat(st.w), r = parseInt(st.r, 10);
  let out = '';
  if (w > 0 && r > 0) {
    const est = r === 1 ? w : (C.e1rm(w, r) + (C.brzycki(w, r) || C.e1rm(w, r))) / 2;
    const rows = [100, 95, 90, 85, 80, 75, 70, 65, 60, 55, 50].map((p) => `<tr><td>${p}%</td><td><b>${C.num(est * p / 100, 1)}</b></td><td class="muted">~${C.repsAtPercent(p / 100)} reps</td></tr>`).join('');
    out = `<div class="big1rm"><b>${C.num(est, 1)}</b> ${unit()}<span class="muted small">estimated one-rep max</span></div>
      <table class="rmtable"><tbody>${rows}</tbody></table><p class="muted small">Average of the Epley and Brzycki formulas. Estimates get rougher past about 10 reps.</p>`;
  }
  return `${sheetHead('1RM calculator')}
    <div class="scroll form">
      <div class="row2"><div><label class="lab">Weight (${unit()})</label><input data-bind="rm" data-f="w" inputmode="decimal" value="${esc(st.w)}"></div>
      <div><label class="lab">Reps</label><input data-bind="rm" data-f="r" inputmode="numeric" value="${esc(st.r)}"></div></div>
      <div id="rm-out">${out}</div>
    </div>`;
}

// ---- exercise library
export function sheetLibrary(st) {
  const cats = [...S.data.categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  st.after = st.linked ? null : () => { if (st.linked) return; st.linked = true; X.backfillLinks().then(() => { if (top() === st) renderLayer(); }); };
  const dups = X.findDuplicates();
  const n = (e) => `${esc(e.name)} <span class="muted small">${setsFor(e.id).length} sets</span>`;
  const dupHtml = dups.length ? `<details class="card dupbox" ${dups.length <= 6 ? 'open' : ''}><summary><b>${dups.length} possible duplicate${dups.length === 1 ? '' : 's'}</b></summary>
      <p class="muted small">The same lift under two names splits its history and max. Merge keeps the one you tap and saves the other name as "also known as".</p>
      ${dups.map(({ a, b, why }) => `<div class="duprow"><span class="muted small">${why}</span>
        <div class="dupbtns"><button data-act="dupmerge" data-into="${a.id}" data-from="${b.id}">Keep ${n(a)}</button><button data-act="dupmerge" data-into="${b.id}" data-from="${a.id}">Keep ${n(b)}</button><button class="ghost" data-act="dupnot" data-a="${a.id}" data-b="${b.id}">Different lifts</button></div></div>`).join('')}</details>` : '';
  return `${sheetHead('Exercises', '<button class="chip" data-act="newex">+ New</button>')}
    <div class="scroll">${dupHtml}
      ${cats.map((c) => `<h2 class="cathead"><span class="dot" style="background:${c.color}"></span>${esc(c.name)}
        <button class="icon sm" data-act="editcat" data-id="${c.id}" aria-label="Edit category">${icon('edit')}</button></h2>
        ${S.data.exercises.filter((e) => e.categoryId === c.id).sort((a, b) => a.name.localeCompare(b.name)).map((e) => `<button class="pickrow" data-act="editexid" data-id="${e.id}" style="--cat:${c.color}"><span>${esc(e.name)}</span><span class="muted small">${setsFor(e.id).length || ''}</span></button>`).join('')}`).join('')}
      <p class="muted small">Exercises are grouped by their main muscle. Edit an exercise to change its muscles.</p>
    </div>`;
}

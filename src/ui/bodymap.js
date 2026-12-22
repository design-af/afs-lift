// AFS Lift UI: muscle volume body map for the Progress tab. Each muscle on the anatomical figure is
// shaded by working sets in the range (an "also works" muscle counts as half a set). Tap a muscle to
// see which exercises it came from.
import * as S from '../store.js';
import * as C from '../calc.js';
import { MUSCLE, musclesOf } from '../muscles.js';
import { A, ui } from './state.js';
import { esc, ex, today } from './core.js';
import { actionSheet } from './log.js';
import { bodyFigure, accentShade } from './body.js';

export const RANGES = [['7', '7D'], ['30', '30D'], ['90', '90D'], ['365', '1Y'], ['all', 'All']];

// Sets per muscle since a date: primary muscles 1, secondary 0.5.
export function muscleVolume(since, keep = null) {
  const vol = new Map(), byEx = new Map();
  for (const s of S.data.sets) {
    if ((since && s.date < since) || (keep && !keep(s)) || !C.isDone(s) || !C.isWork(s) || !(s.reps > 0 || s.secs > 0)) continue;
    const e = ex(s.exerciseId);
    for (const m of musclesOf(e)) {
      const w = m.primary ? 1 : 0.5;
      vol.set(m.key, (vol.get(m.key) || 0) + w);
      const k = m.key + '|' + s.exerciseId;
      byEx.set(k, (byEx.get(k) || 0) + w);
    }
  }
  return { vol, byEx };
}

function figure(side, vol, max) {
  return `<figure class="bmfig">${bodyFigure(side, (k) => accentShade(vol.get(k) || 0, max), { act: 'bmpick', label: `${side} view, muscles shaded by sets` })}<figcaption>${side === 'front' ? 'Front' : 'Back'}</figcaption></figure>`;
}

export function bodyMapBlock() {
  const r = ui.prog.mrange || '7';
  const since = r === 'all' ? '' : C.addDays(today(), -(Number(r) - 1));
  const { vol } = muscleVolume(since);
  const view = ui.prog.mview || 'body';
  const keys = [...vol.keys()].filter((k) => MUSCLE[k] && k !== 'cardio').sort((a, b) => vol.get(b) - vol.get(a));
  const max = Math.max(1, ...keys.map((k) => vol.get(k)));
  const fmt = (v) => C.num(v, v % 1 ? 1 : 0);
  const chips = (list, cur, act) => list.map(([v, l]) => `<button class="${cur === v ? 'on' : ''}" data-act="${act}" data-v="${v}">${l}</button>`).join('');
  const legend = keys.map((k) => `<button class="bmleg" data-act="bmpick" data-k="${esc(k)}"><i style="background:${accentShade(vol.get(k), max)}"></i>${esc(MUSCLE[k].label)} <b>${fmt(vol.get(k))}</b></button>`).join('');
  const table = `<div class="bmtable">${keys.map((k) => `<button data-act="bmpick" data-k="${esc(k)}"><span style="color:${MUSCLE[k].color}">${esc(MUSCLE[k].label)}</span><i><em style="width:${(vol.get(k) / max) * 100}%"></em></i><b>${fmt(vol.get(k))}</b></button>`).join('')}</div>`;
  return `<section class="card bodymap">
    <div class="bmhead"><h2>Muscles worked</h2><div class="segs">${chips([['body', 'Body'], ['table', 'Table']], view, 'bmview')}</div></div>
    <div class="segs wide">${chips(RANGES, r, 'bmrange')}</div>
    ${!keys.length ? '<p class="muted small">No working sets in this range.</p>' : view === 'table' ? table : `<div class="bmfigs">${figure('front', vol, max)}${figure('back', vol, max)}</div><div class="bmlegend">${legend}</div>`}
    <p class="muted small">Working sets; muscles an exercise only helps with count as half a set. Tap a muscle for its exercises.</p>
  </section>`;
}

A.bmrange = (d) => { ui.prog.mrange = d.v; renderProg(); };
A.bmview = (d) => { ui.prog.mview = d.v; renderProg(); };
A.bmpick = async (d) => {
  const r = ui.prog.mrange || '7';
  const since = r === 'all' ? '' : C.addDays(today(), -(Number(r) - 1));
  const { byEx } = muscleVolume(since);
  const rows = [...byEx.entries()].filter(([k]) => k.startsWith(d.k + '|')).map(([k, v]) => [k.split('|')[1], v]).sort((a, b) => b[1] - a[1]);
  const m = MUSCLE[d.k];
  await actionSheet(`${m?.label || d.k} · ${RANGES.find((x) => x[0] === r)[1]}`, rows.length ? rows.map(([id, v]) => {
    const e = ex(id); const prim = e?.muscles?.primary?.includes(d.k) || !e?.muscles;
    return { k: '', label: `${e?.name || 'Deleted'}${prim ? '' : ' (helps)'}`, value: `${C.num(v, v % 1 ? 1 : 0)} sets` };
  }) : [{ k: '', label: 'Nothing in this range' }]);
};
function renderProg() { import('./core.js').then((c) => c.render()); }

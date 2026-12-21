// AFS Lift UI: muscle volume body map for the Progress tab. An original, simplified figure built from
// rounded shapes; each muscle is shaded by working sets in the range (an "also works" muscle counts
// as half a set). Tap a muscle to see which exercises it came from.
import * as S from '../store.js';
import * as C from '../calc.js';
import { MUSCLE, musclesOf } from '../muscles.js';
import { A, ui } from './state.js';
import { esc, ex, today } from './core.js';
import { actionSheet } from './log.js';

export const RANGES = [['7', '7D'], ['30', '30D'], ['90', '90D'], ['365', '1Y'], ['all', 'All']];

// Sets per muscle since a date: primary muscles 1, secondary 0.5.
export function muscleVolume(since) {
  const vol = new Map(), byEx = new Map();
  for (const s of S.data.sets) {
    if ((since && s.date < since) || !C.isDone(s) || !C.isWork(s) || !(s.reps > 0 || s.secs > 0)) continue;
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

// Shapes: [muscle, svg element]. Left side drawn, right side mirrored at x = 200 - x.
const mirror = (shape) => shape.replace(/(cx|x)="([\d.]+)"/g, (m, a, v) => `${a}="${200 - Number(v) - (a === 'x' ? 0 : 0)}"`);
const P = (d) => `<path d="${d}"/>`;
const E = (cx, cy, rx, ry, rot = 0) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"${rot ? ` transform="rotate(${rot} ${cx} ${cy})"` : ''}/>`;
// mirror a path by flipping x coordinates
const flipPath = (d) => d.replace(/([ML])\s*([\d.]+),([\d.]+)|Q\s*([\d.]+),([\d.]+)\s+([\d.]+),([\d.]+)/g, (m, c, x, y, qx, qy, ex2, ey) => (c ? `${c}${200 - x},${y}` : `Q${200 - qx},${qy} ${200 - ex2},${ey}`));
const pair = (key, shape, kind) => {
  if (kind === 'e') { const [cx, cy, rx, ry, rot] = shape; return [[key, E(cx, cy, rx, ry, rot)], [key, E(200 - cx, cy, rx, ry, -(rot || 0))]]; }
  return [[key, P(shape)], [key, P(flipPath(shape))]];
};
const FRONT = [
  ['neck', '<rect x="93" y="44" width="14" height="12" rx="4"/>'],
  ...pair('traps', 'M93,52 L76,61 L93,59 Z'),
  ...pair('front delts', [72, 69, 9, 11, 0], 'e'),
  ...pair('side delts', [61, 75, 6, 11, 8], 'e'),
  ...pair('chest', 'M98,62 Q82,60 78,72 Q76,88 98,91 Z'),
  ...pair('biceps', [59, 103, 7, 15, 6], 'e'),
  ...pair('forearms', [52, 141, 6, 18, 10], 'e'),
  ['abdominals', '<rect x="89" y="95" width="22" height="58" rx="7"/>'],
  ...pair('obliques', 'M86,97 L78,101 L80,146 L87,153 Z'),
  ...pair('abductors', [76, 166, 6, 12, 0], 'e'),
  ...pair('quadriceps', [87, 203, 12, 32, 4], 'e'),
  ...pair('adductors', 'M98,172 L93,178 L96,216 L99,214 Z'),
  ...pair('calves', [87, 271, 8, 26, 2], 'e'),
];
const BACK = [
  ['neck', '<rect x="93" y="44" width="14" height="12" rx="4"/>'],
  ['traps', '<path d="M100,50 L76,62 L100,100 L124,62 Z"/>'],
  ...pair('rear delts', [72, 70, 9, 11, 0], 'e'),
  ...pair('side delts', [61, 75, 6, 11, 8], 'e'),
  ...pair('middle back', 'M80,70 L96,92 L95,112 L82,108 Z'),
  ...pair('lats', 'M78,96 L93,116 L94,146 L84,140 Q75,120 78,96 Z'),
  ['lower back', '<rect x="91" y="118" width="18" height="38" rx="6"/>'],
  ...pair('triceps', [59, 103, 7, 15, 6], 'e'),
  ...pair('forearms', [52, 141, 6, 18, 10], 'e'),
  ...pair('abductors', [76, 160, 5, 10, 0], 'e'),
  ...pair('glutes', [88, 172, 13, 14, 0], 'e'),
  ...pair('hamstrings', [88, 214, 11, 28, 3], 'e'),
  ...pair('adductors', 'M98,190 L94,194 L96,226 L99,224 Z'),
  ...pair('calves', [88, 270, 9, 24, 2], 'e'),
];
const BASE = `<circle cx="100" cy="28" r="15"/>
  <ellipse cx="47" cy="166" rx="6" ry="7"/><ellipse cx="153" cy="166" rx="6" ry="7"/>
  <ellipse cx="86" cy="303" rx="9" ry="5"/><ellipse cx="114" cy="303" rx="9" ry="5"/>
  <ellipse cx="87" cy="239" rx="7" ry="6"/><ellipse cx="113" cy="239" rx="7" ry="6"/>`;

function figure(shapes, vol, max, label) {
  const shade = (k) => {
    const v = vol.get(k) || 0;
    if (!v) return 'var(--bg3)';
    const pct = Math.round(14 + 86 * Math.min(1, v / max));
    return `color-mix(in srgb, var(--accent) ${pct}%, var(--bg3))`;
  };
  const parts = shapes.map(([k, el]) => el.replace(/^<(\w+)/, `<$1 class="bm" data-act="bmpick" data-k="${esc(k)}" fill="${shade(k)}"`)).join('');
  return `<figure class="bmfig"><svg viewBox="30 8 140 304" role="img" aria-label="${label} view of muscles shaded by sets">
    <g fill="#23262e">${BASE}</g><g stroke="var(--bg)" stroke-width="1.6">${parts}</g></svg><figcaption>${label}</figcaption></figure>`;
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
  const legend = keys.map((k) => `<button class="bmleg" data-act="bmpick" data-k="${esc(k)}"><i style="background:color-mix(in srgb, var(--accent) ${Math.round(14 + 86 * Math.min(1, vol.get(k) / max))}%, var(--bg3))"></i>${esc(MUSCLE[k].label)} <b>${fmt(vol.get(k))}</b></button>`).join('');
  const table = `<div class="bmtable">${keys.map((k) => `<button data-act="bmpick" data-k="${esc(k)}"><span style="color:${MUSCLE[k].color}">${esc(MUSCLE[k].label)}</span><i><em style="width:${(vol.get(k) / max) * 100}%"></em></i><b>${fmt(vol.get(k))}</b></button>`).join('')}</div>`;
  return `<section class="card bodymap">
    <div class="bmhead"><h2>Muscles worked</h2><div class="segs">${chips([['body', 'Body'], ['table', 'Table']], view, 'bmview')}</div></div>
    <div class="segs wide">${chips(RANGES, r, 'bmrange')}</div>
    ${!keys.length ? '<p class="muted small">No working sets in this range.</p>' : view === 'table' ? table : `<div class="bmfigs">${figure(FRONT, vol, max, 'Front')}${figure(BACK, vol, max, 'Back')}</div><div class="bmlegend">${legend}</div>`}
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

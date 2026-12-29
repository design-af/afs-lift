// Small dependency-free SVG line chart. points: [{date:'YYYY-MM-DD', y:number}]
import { parseIso } from './calc.js';

const W = 340, H0 = 190, PL = 40, PR = 12, PT = 14, PB = 26;

export function lineChart(points, { fmt = (v) => String(Math.round(v)), color = 'var(--accent)', extra = [], h = H0, dots: showDots = true, marks = [], gap = 0, span = 0 } = {}) {
  const H = h;
  if (!points.length) return `<div class="chart-empty">Nothing logged in this range yet.</div>`;
  const xs = points.map((p) => parseIso(p.date).getTime());
  const ys = [...points, ...marks, ...extra.flatMap((e) => e.points)].map((p) => p.y);
  const xa = [...xs, ...extra.flatMap((e) => e.points.map((p) => parseIso(p.date).getTime()))];
  let x0 = Math.min(...xa), x1 = Math.max(...xa);
  if (x0 === x1) { x0 -= 864e5 * 3; x1 += 864e5 * 3; }
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  // span: the least the axis covers, so a small wobble doesn't look like a swing
  if (y1 - y0 < span) { const mid = (y0 + y1) / 2; y0 = mid - span / 2; y1 = mid + span / 2; }
  const pad = (y1 - y0) * 0.12 || Math.abs(y1) * 0.1 || 1;
  y0 = Math.max(0, y0 - pad);
  y1 += pad;
  const X = (x) => PL + ((x - x0) / (x1 - x0)) * (W - PL - PR);
  const Y = (y) => PT + (1 - (y - y0) / (y1 - y0)) * (H - PT - PB);

  const grid = [0, 0.5, 1].map((f) => {
    const v = y0 + (y1 - y0) * f;
    const y = Y(v);
    return `<line x1="${PL}" x2="${W - PR}" y1="${y}" y2="${y}" class="grid"/><text x="${PL - 6}" y="${y + 4}" class="ylab">${fmt(v)}</text>`;
  }).join('');
  const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: x1 - x0 > 3e10 ? '2-digit' : undefined });
  const xl = `<text x="${PL}" y="${H - 6}" class="xlab" text-anchor="start">${fmtDate(x0)}</text><text x="${W - PR}" y="${H - 6}" class="xlab" text-anchor="end">${fmtDate(x1)}</text>`;
  // gap: days without a point after which the line stops; a dotted one bridges to where it picks up again
  const runs = [[]];
  points.forEach((p, i) => { if (gap && i && xs[i] - xs[i - 1] > gap * 864e5) runs.push([]); runs.at(-1).push([X(xs[i]).toFixed(1), Y(p.y).toFixed(1)]); });
  const draw = (r) => r.map((q, i) => `${i ? 'L' : 'M'}${q}`).join('');
  const path = runs.map(draw).join(''), bridge = runs.slice(1).map((r, i) => `M${runs[i].at(-1)}L${r[0]}`).join('');
  const area = runs.map((r) => `${draw(r)}L${r.at(-1)[0]},${H - PB}L${r[0][0]},${H - PB}Z`).join('');
  const extras = extra.map((e) => {
    const d = e.points.map((p, i) => `${i ? 'L' : 'M'}${X(parseIso(p.date).getTime()).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
    return `<path d="${d}" fill="none" stroke="${e.color || 'var(--fg)'}" stroke-width="2" ${e.dash ? 'stroke-dasharray="5 4"' : ''} opacity=".9"/>`;
  }).join('');
  const dots = showDots && points.length <= 80
    ? points.map((p, i) => `<circle cx="${X(xs[i]).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="4" class="dot" data-act="chartpt" data-tip="${p.date}|${fmt(p.y)}"/>`).join('')
    : '';
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">
    ${grid}${xl}
    <path d="${area}" fill="${color}" opacity=".12"/>
    <path d="${path}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    ${bridge ? `<path d="${bridge}" fill="none" stroke="var(--mute)" stroke-width="1.5" stroke-dasharray="2 4"/>` : ''}
    ${marks.map((p) => `<circle cx="${X(parseIso(p.date).getTime()).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="${marks.length > 60 ? 1.8 : 2.8}" class="wmark" data-act="chartpt" data-tip="${p.date}|${fmt(p.y)}"/>`).join('')}${extras}${dots}
  </svg>`;
}

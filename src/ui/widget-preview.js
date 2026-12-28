// AFS Lift UI: the two Home Screen widgets drawn in the page, at the size they have on the phone (1 dp = 1 px), for
// Settings. Same layouts as widget_bar.xml and widget_macros.xml. The buttons work here too.
import * as C from '../calc.js';
import { A, ui } from './state.js';
import { esc, renderLayer, today } from './core.js';
import * as X from '../supps.js';
import { closedNow, fastSpans, macroDay, openFromWidget, widgetData } from './widget.js';
import APP_ICON from './app-icon.png';

const n0 = (v) => C.num(v, 0);
const P = {
  plus: 'M12 5v14M5 12h14', check: 'M5 12.5l4.5 4.5L19 7', pill: 'M10.2 19.6a4 4 0 0 1-5.8-5.8l9.4-9.4a4 4 0 0 1 5.8 5.8zM9 9.1l5.8 5.8',
  camera: 'M4.5 8h3l1.8-2.5h5.4L16.5 8h3A1.5 1.5 0 0 1 21 9.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18V9.5A1.5 1.5 0 0 1 4.5 8zM12 10a3.4 3.4 0 1 0 0 6.8a3.4 3.4 0 1 0 0-6.8z',
};
const ic = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${P[k]}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export function barWidget(data = widgetData()) {
  const b = data.bar, t = today(), d = b?.days?.[t] || { k: 'AFS LIFT', t: 'Open AFS Lift', s: '' }, ws = C.weekStartOf(t, b?.weekStart || 0);
  const dots = Array.from({ length: 7 }, (_, i) => { const x = C.addDays(ws, i), st = b?.dots?.[x] || ''; return `<i class="${st} ${x === t ? 'now' : ''}">${st === 'done' ? '●' : st === 'plan' ? '○' : '•'}</i>`; }).join('');
  const app = `<span class="wapp"><img src="${APP_ICON}" alt=""><span>AFS Lift</span></span>`;
  return `<div class="whbar ${data.iconSide === 'right' ? 'right' : ''}" aria-label="Bar widget">${app}<button class="wcard" data-act="wgo" data-go="workout"><span class="wtop"><em>${esc(d.k)}</em><span class="wdots">${dots}</span></span><b>${esc(d.t)}</b>${d.s ? `<small>${esc(d.s)}</small>` : ''}</button></div>`;
}
// eaten, then planned
const bar = (v, t, over, plan = 0) => { const a = t > 0 ? Math.min(100, (v / t) * 100) : 0; return `<u class="${over ? 'over' : ''}"><i style="width:${a}%"></i>${plan > 0 && t > 0 ? `<i class="plan" style="width:${Math.min(100 - a, (plan / t) * 100)}%"></i>` : ''}</u>`; };
// where fiber is, while fasting is on: a tall bar with when the fast (accent) or the eating
// window (gray) ends
export function fastCell(fast, now = Date.now()) {
  const s = fast.find((x) => now >= x.from && now < x.to), over = !s && fast.length > 0 && now >= fast.at(-1).to;
  const [time, label, part] = s ? [new Date(s.to).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }), s.k === 'fast' ? 'Fast ends' : 'Eat until', (now - s.from) / (s.to - s.from)] : over ? ['✓', 'Fast done', 1] : ['–', 'Fasting', 0];
  return `<span class="wfast ${s?.k || ''}" role="img" aria-label="${label} ${s ? time : ''}"><i style="width:${part * 100}%"></i><b>${time}</b></span>`;
}
// Over a closed day: what's done of the fast and what's to go, as two arcs with round ends and a gap between them,
// clockwise from the top, around a check. What's done and the check are
// hollow: only an outline, in the see-through white of what's to go.
export function ring(closed, now = Date.now()) {
  const r = 49, w = 8, pad = (w + 5) / 2 / r, room = 2 * Math.PI - 4 * pad, part = closed.from ? Math.min(1, Math.max(0, (now - closed.from) / (closed.to - closed.from))) : 1;
  const at = (a) => `${(54 + r * Math.sin(a)).toFixed(2)} ${(54 - r * Math.cos(a)).toFixed(2)}`;
  const arc = (from, len, c) => `<path class="${c}" d="M${at(from)}A${r} ${r} 0 ${len > Math.PI ? 1 : 0} 1 ${at(from + Math.max(len, .002))}"/>`;
  const line = (c) => (closed.from ? arc(pad, room * part, c) : `<circle class="${c}" cx="54" cy="54" r="${r}"/>`) + `<path class="${c}" d="M36 56l12.5 12.5L73 41.5"/>`;
  return `<svg class="wring" viewBox="-2 -2 112 112" role="img" aria-label="Day closed">${closed.from ? arc(3 * pad + room * part, room * (1 - part), 'to') : ''}<mask id="wring-in" maskUnits="userSpaceOnUse" x="-2" y="-2" width="112" height="112"><rect x="-2" y="-2" width="112" height="112" fill="#fff" stroke="none"/>${line('in')}</mask><g mask="url(#wring-in)">${line('edge')}</g></svg>`;
}
export function macroWidget(day = macroDay(today()), fast = fastSpans(), closed = closedNow()) {
  const n = day.now.n, t = { ...day.t, ...day.now.t }, left = (t.kcal || 0) - n.kcal, buf = left < 0 && -left <= t.spare, over = t.kcal > 0 && left < 0 && !buf;
  const cell = ([k, l]) => {
    const v = n[k], g = Math.round(t[k] || 0), ov = g > 0 && v > g && k !== 'p' && k !== 'fi';
    return `<span class="${ov ? 'over' : g > 0 && v >= g ? 'met' : ''}"><b>${!g ? `${v} g` : ov ? `+${v - g} g` : v >= g ? '✓' : `${g - v} g`}</b><small>${l}</small>${bar(v, g, ov, day.plan?.[k])}</span>`;
  };
  const due = day.s.due, k = day.now.k, all = due > 0 && k >= due;
  return `<div class="wmac ${closed ? 'closed' : ''}" aria-label="Calories and macros widget"><button class="wmain" data-act="wgo" data-go="food"><span class="wk ${over ? 'over' : ''}"><b>${n0(!t.kcal ? n.kcal : buf ? left + t.spare : Math.abs(left))}</b><small>${!t.kcal ? 'kcal eaten' : buf ? 'buffer left' : left >= 0 ? 'kcal left' : 'kcal over'}</small></span>${bar(n.kcal, buf ? t.kcal + t.spare : t.kcal, over, day.plan?.kcal)}
    <span class="wgrid">${[['p', 'Protein'], ['c', 'Carbs'], ['f', 'Fat'], ...(fast ? [] : [['fi', 'Fiber']])].map(cell).join('')}${fast ? fastCell(fast) : ''}</span></button>
    <div class="wbtns"><button class="log" data-act="wgo" data-go="log" aria-label="Log food">${ic('plus')}</button><button data-act="wgo" data-go="camera" aria-label="Log from a picture">${ic('camera')}</button><button class="${all ? 'took' : ''}" data-act="wsupps" aria-label="${all ? 'Supplements taken' : 'Take today\'s supplements'}" aria-pressed="${all}">${ic(all ? 'check' : 'pill')}${k > 0 && !all ? `<small>${k}/${due}</small>` : ''}</button></div>${closed ? `<button class="wover" data-act="wgo" data-go="food">${ring(closed)}</button>` : ''}</div>`;
}
// on a slice of Home Screen, with stand-ins for the icons around them
export function widgetPreview() {
  const app = '<span class="wapp ghost"><i></i><span></span></span>';
  const data = widgetData();
  return `<div class="whome"><div class="whrow">${barWidget(data)}${app}</div><div class="whrow"><div class="wapps">${app.repeat(6)}</div>${macroWidget()}</div></div>`;
}
A.wgo = (d) => openFromWidget(d.go);
A.wsupps = async () => {
  const d = macroDay(today());
  if (!d.s.due) return openFromWidget('supps');
  if (d.now.k >= d.s.due) return openFromWidget('food'); // taken: they're in the log, to change or remove
  await X.takeAll(today());
  if (ui.stack.length) renderLayer();
};

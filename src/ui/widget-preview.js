// AFS Lift UI: the two Home Screen widgets drawn in the page, at the size they have on the phone (1 dp = 1 px), for
// Settings. Same layouts as widget_bar.xml and widget_macros.xml. The buttons work here too.
import * as C from '../calc.js';
import { A, ui } from './state.js';
import { esc, renderLayer, today } from './core.js';
import * as X from '../supps.js';
import * as F from '../food.js';
import { closedNow, fastSpans, macroDay, openFromWidget, widgetData } from './widget.js';
import { mayLog } from './fasting.js';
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
// With fasting on, a time takes the calories' place at the top and its stretch their bar: when the eating window or
// the fast ends. A closed day says Done.
const box = (h) => `<span class="wbox">${h}</span>`;
function top(s, label, now = Date.now()) {
  const at = new Date(s.to).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/[^\d:.]+/g, '<i>$&</i>');
  return box(`<span class="wk"><b>${at}</b><small>${label}</small></span>${bar(now - s.from, s.to - s.from)}`);
}
const say = (b, l, v) => box(`<span class="wk"><b>${b}</b><small>${l}</small></span>${bar(v, 1)}`);
function fastTop(fast, now = Date.now()) {
  const s = fast.find((x) => now >= x.from && now < x.to);
  // fasted long enough, or nothing to count from yet: the next food opens the window
  return s ? top(s, s.k === 'fast' ? 'Fasting' : 'Eating') : say('Ready', 'to eat', fast.length ? 1 : 0);
}
// What's eaten, with the target small beside it, and how far off the calories are. With live, the day so far:
// { plan, spare }, a bar under each (calories share theirs) and orange when over
function went({ n, t }, live) {
  const off = n.kcal - t.kcal, buf = live && off > 0 && off <= live.spare, past = (k) => live && t[k] > 0 && n[k] > t[k] && !F.hit(k, n[k], t[k]) && !(k === 'kcal' && buf);
  const cell = (v, rest, l, over, b = '') => `<span class="${over ? 'over' : ''}"><b>${v === '✓' ? v : n0(v)}<i>${rest}</i></b><small>${l}</small>${b}</span>`;
  const line = (k) => (live ? bar(n[k], k === 'kcal' && buf ? t.kcal + live.spare : t[k], past(k), live.plan?.[k]) : '');
  const of = (k, l) => cell(n[k], (t[k] ? ` / ${n0(t[k])}` : '') + (k !== 'kcal' ? ' g' : t.kcal ? '' : ' kcal'), l, k !== 'kcal' && past(k), k === 'kcal' ? '' : line(k));
  const left = !t.kcal ? '<span></span>' : !buf && F.hit('kcal', n.kcal, t.kcal) ? cell('✓', '', 'On target') : cell(buf ? live.spare - off : Math.abs(off), ' kcal', off > 0 ? (buf ? 'Buffer left' : 'Over target') : live ? 'Left' : 'Under target', past('kcal'));
  return `<span class="wday"><span class="wcal">${of('kcal', 'Calories')}${left}${line('kcal')}</span>${of('p', 'Protein')}${of('c', 'Carbs')}${of('f', 'Fat')}${of('fi', 'Fiber')}</span>`;
}
export function macroWidget(day = macroDay(today()), fast = fastSpans(), closed = closedNow()) {
  const n = day.now.n, t = { ...day.t, ...day.now.t }, left = (t.kcal || 0) - n.kcal, buf = left < 0 && -left <= t.spare, hit = !buf && F.hit('kcal', n.kcal, t.kcal), over = t.kcal > 0 && left < 0 && !buf && !hit;
  const cell = ([k, l]) => {
    const v = n[k], g = Math.round(t[k] || 0), met = F.hit(k, v, g), ov = g > 0 && v > g && !met;
    return `<span class="${ov ? 'over' : met ? 'met' : ''}"><b>${!g ? `${v} g` : ov ? `+${v - g} g` : met ? '✓' : `${g - v} g`}</b><small>${l}</small>${bar(v, g, ov, day.plan?.[k])}</span>`;
  };
  const due = day.s.due, k = day.now.k, all = due > 0 && k >= due;
  return `<div class="wmac ${closed ? 'closed' : ''}" aria-label="Calories and macros widget"><button class="wmain" data-act="wgo" data-go="food">${closed ? (closed.from ? top(closed, '✓ Done') : say('Done', 'for today', 1)) + went({ n, t }) : fast ? fastTop(fast) + went({ n, t }, { plan: day.plan, spare: t.spare }) : `${box(`<span class="wk ${over ? 'over' : ''}"><b>${hit ? '✓' : n0(!t.kcal ? n.kcal : buf ? left + t.spare : Math.abs(left))}</b><small>${!t.kcal ? 'kcal eaten' : hit ? 'on target' : buf ? 'buffer left' : left >= 0 ? 'kcal left' : 'kcal over'}</small></span>${bar(n.kcal, buf ? t.kcal + t.spare : t.kcal, over, day.plan?.kcal)}`)}
    <span class="wgrid">${[['p', 'Protein'], ['c', 'Carbs'], ['f', 'Fat'], ['fi', 'Fiber']].map(cell).join('')}</span>`}</button>
    <div class="wbtns"><button class="log" data-act="wgo" data-go="log" aria-label="Log food">${ic('plus')}</button><button data-act="wgo" data-go="camera" aria-label="Log from a picture">${ic('camera')}</button><button class="${all ? 'took' : ''}" data-act="wsupps" aria-label="${all ? 'Supplements taken' : 'Take today\'s supplements'}" aria-pressed="${all}">${ic(all ? 'check' : 'pill')}${k > 0 && !all ? `<small>${k}/${due}</small>` : ''}</button></div></div>`;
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
  if (d.s.ask && !mayLog()) return openFromWidget('daily');
  await X.takeAll(today());
  if (ui.stack.length) renderLayer();
};

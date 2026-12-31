// AFS Lift UI: the last 7 days of food. One line on the Macros tab, and the page behind it: each day against its
// target, the rolling average, and lifting days next to rest days. The rules are in src/foodweek.js.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as F from '../food.js';
import * as N from '../foodprog.js';
import * as W from '../foodweek.js';
import * as T from '../fasting.js';
import { fastSpan } from './fasting.js';
import { lineChart } from '../chart.js';
import { A, top } from './state.js';
import { esc, icon, push, renderLayer, sheetHead, today } from './core.js';

const r0 = (v) => C.num(v, 0);
const fmtDay = (d, o) => C.parseIso(d).toLocaleDateString(undefined, o);
const short = (d) => fmtDay(d, { month: 'short', day: 'numeric' });
const wt = (kg) => `${C.num(C.toUnit(Math.abs(kg), S.settings.unit), 1)} ${S.settings.unit}`;
const by = (d) => (d ? `${r0(Math.abs(d))} ${d > 0 ? 'over' : 'under'}` : 'on target');

export function weekStrip(date) {
  const w = W.last7(W.endFor(date)), name = date < today() ? `7 days to ${short(w.end)}` : 'Last 7 days';
  if (!w.full) return '';
  const d = W.off('kcal', w.avg.kcal, w.target.kcal);
  const body = w.full < W.MIN_DAYS ? `<span>${w.full} full day${w.full === 1 ? '' : 's'} logged</span>`
    : `<b>${r0(w.avg.kcal)}<small> kcal</small></b>${d == null ? '' : `<em class="${d ? 'off' : ''}">${by(d)}</em>`}<b>${r0(w.avg.p)}${w.target.p ? `<small>/${r0(w.target.p)}</small>` : ''}<small> P</small></b>`;
  return `<button class="wk7" data-act="last7" data-end="${w.end}"><span>${name}</span>${body}</button>`;
}
A.last7 = (d) => push({ type: 'last7', end: d.end });
A.l7step = (d) => { const st = top(), max = W.endFor(today()), to = C.addDays(st.end, Number(d.d)); st.end = to > max ? max : to; renderLayer(); };

// the week in one sentence
function lead(w) {
  if (w.full < W.MIN_DAYS) return `Only ${w.full} full day${w.full === 1 ? '' : 's'} logged, too few to judge the week.`;
  const k = W.off('kcal', w.avg.kcal, w.target.kcal), p = W.off('p', w.avg.p, w.target.p), fi = W.off('fi', w.avg.fi, w.target.fi);
  if (k == null && p == null) return `${r0(w.avg.kcal)} kcal and ${r0(w.avg.p)} g protein a day.`;
  const miss = [p ? `protein ${r0(-p)}\u00a0g` : '', fi ? `fiber ${r0(-fi)}\u00a0g` : ''].filter(Boolean).join(' and ');
  const cal = k == null ? '' : k ? `${r0(Math.abs(k))} kcal a day ${k > 0 ? 'over' : 'under'} target` : 'Calories on target';
  return `${cal}${miss ? `${cal ? ', ' : ''}${miss} short` : p === 0 ? `${cal ? ', ' : ''}protein met` : ''}.`.replace(/^./, (x) => x.toUpperCase());
}
const ROWS = [['kcal', 'Calories'], ['p', 'Protein'], ['c', 'Carbs'], ['f', 'Fat'], ['fi', 'Fiber']];
function row(w, k, label) {
  const max = Math.max(1, ...w.days.map((d) => Math.max(d.n[k] || 0, d.goal[k])));
  const bars = w.days.map((d) => `<i class="${d.state === 'full' ? '' : 'part'}">${d.state !== 'none' ? `<b class="${d.hit[k] ? 'met' : ''}" style="height:${Math.max(4, (d.n[k] / max) * 100)}%"></b>` : ''}${d.goal[k] ? `<em style="bottom:${(d.goal[k] / max) * 100}%"></em>` : ''}</i>`).join('');
  const o = W.off(k, w.avg[k], w.target[k]), flag = o && !'cf'.includes(k); // carbs and fat trade with each other, so neither is a miss
  return `<div class="l7row"><span>${label}</span>${bars}<div><b>${w.full ? r0(w.avg[k]) : '–'}</b><small class="${flag ? 'off' : ''}">${o == null ? (k === 'kcal' ? 'a day' : 'g a day') : o === 0 && (k === 'p' || k === 'fi') ? 'met' : by(o)}</small></div></div>`;
}
// hours fasted before each day's first food
function fastRow(w) {
  const x = W.fasts(w.from, w.end);
  if (!x) return '';
  const max = Math.max(1, ...[...x.days.values()].map((f) => Math.max(f.fast, f.goal)));
  const bars = w.days.map(({ date }) => { const f = x.days.get(date); return `<i title="${f ? fastSpan(f.fast) : ''}">${f ? `<b class="${f.met ? 'met' : f.live ? '' : 'miss'}" style="height:${Math.max(4, (f.fast / max) * 100)}%"></b>` : ''}<em style="bottom:${((f?.goal ?? T.goalOn(date)) / max) * 100}%"></em></i>`; }).join('');
  return `<div class="l7row l7fast"><button data-act="fasting">Fasting</button>${bars}<div><b>${x.known ? `${C.num(x.avg, 1)}<small>h</small>` : '–'}</b><small class="${x.met < x.known ? 'off' : ''}">${x.known ? `met ${x.met} of ${x.known}` : 'not known'}</small></div></div>`;
}
// days that need a word from you before they count
const doubts = (w) => w.days.filter((d) => d.state === 'check').map((d) => {
  const n = F.planOn(d.date).length, name = fmtDay(d.date, { weekday: 'long' });
  return n ? `<div class="npday ask"><span>${name}: ${n} planned food${n === 1 ? '' : 's'} never ticked</span><button data-act="npgoday" data-date="${d.date}">Open</button></div>`
    : `<div class="npday ask"><span>${name}: only ${r0(d.n.kcal)} kcal. Is that everything?</span><button data-act="npday" data-date="${d.date}" data-v="full">Yes</button><button data-act="npday" data-date="${d.date}" data-v="part">No</button></div>`;
}).join('');

function lifting(end) {
  const x = W.liftFood(end), { lift, rest, weight: w, trend } = x;
  const need = (n, a) => Math.max(0, n - a);
  const [head, why] = {
    wait: ['Not enough days yet', `Needs ${[need(4, lift.full) ? `${need(4, lift.full)} more full lifting day${need(4, lift.full) === 1 ? '' : 's'}` : '', need(3, rest.full) ? `${need(3, rest.full)} more full rest day${need(3, rest.full) === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ')} to compare.`],
    unknown: ['Can\'t tell yet', 'It takes five weigh-ins over ten days, or four lifts done in both halves of the month, to see whether you\'re short.'],
    more: ['Yes, the week needs more', `You're losing weight faster than your plan while eating close to your target. Getting back to it takes about ${r0(x.week)} kcal more a week, and ${r0(x.more)} on each lifting day is a good place to start.`],
    reach: ['Yes, reach your target first', `You\'re losing weight faster than your plan, and eating ${r0(x.short)} kcal under target on lifting days.`],
    shift: ['Worth trying', 'Your weight doesn\'t call for more food overall, but your lifts are slipping. Move some from rest days to lifting days, so the week adds up the same.'],
    over: ['No, not extra', 'Your weight is already above your plan. If you want more on lifting days, take it from rest days.'],
    no: ['No sign that you do', w?.plan != null ? `Your weight is on plan${trend ? ' and your lifts are holding' : ''}.` : 'Your lifts are holding.'],
  }[x.say];
  const line = (l, s) => `<div><span>${l}<small>${s.full} full day${s.full === 1 ? '' : 's'}</small></span><b>${s.full ? r0(s.avg.kcal) : '–'}<small> kcal</small></b><b>${s.full ? r0(s.avg.p) : '–'}<small> P</small></b><b>${s.full ? r0(s.avg.c) : '–'}<small> C</small></b><em>${s.target.kcal ? by(W.off('kcal', s.avg.kcal, s.target.kcal)) : ''}</em></div>`;
  const pace = (v) => (Math.abs(v) < 0.045 ? 'steady' : `${v < 0 ? 'down' : 'up'} ${wt(v)} a week`);
  const facts = [w ? `Weight ${pace(w.perWeek)}${w.plan != null ? `, plan ${pace(w.plan)}` : ''}` : '', trend ? `Lifts ${Math.abs(trend.by) < 0.005 ? 'level' : `${trend.by > 0 ? 'up' : 'down'} ${C.num(Math.abs(trend.by) * 100, 1)}%`} on the two weeks before` : '', x.burn ? `Lifting burns about ${r0(Math.round(x.burn / 10) * 10)} kcal a session` : ''].filter(Boolean);
  const p = N.active();
  return `<h2>Do lifting days need more food?</h2><div class="card l7lift"><p class="flead">${head}</p><p class="small">${why}</p>
    ${line('Lifting', lift)}${line('Rest', rest)}
    ${facts.length ? `<p class="muted small">${facts.join('. ')}.</p>` : ''}
    <p class="muted small">From the four weeks to ${short(end)}. It's a hint from your logs, and your targets stay as they are.</p>
    ${p && !p.shift && ['shift', 'over'].includes(x.say) ? '<button class="wide" data-act="npedit">Set more on training days</button>' : ''}</div>`;
}

export function sheetLast7(st) {
  const w = W.last7(st.end), r = W.rolling(st.end), b = r.before, latest = st.end >= W.endFor(today());
  return `${sheetHead(latest ? 'Last 7 days' : 'Looking back')}<div class="scroll l7">
    <div class="l7nav"><button class="icon" data-act="l7step" data-d="-7" aria-label="7 days earlier">${icon('back')}</button><span>${short(w.from)} to ${short(w.end)}</span><button class="icon flip" data-act="l7step" data-d="7" aria-label="7 days later" ${latest ? 'disabled' : ''}>${icon('back')}</button></div>
    <p class="flead">${lead(w)}</p>${doubts(w)}
    <div class="card"><div class="l7row l7head"><span></span>${w.days.map((d) => `<button data-act="npgoday" data-date="${d.date}" aria-label="${esc(fmtDay(d.date, { weekday: 'long', month: 'long', day: 'numeric' }))}${d.lift ? ', lifted' : ''}${d.state === 'full' ? '' : ', not counted'}" class="${d.lift ? 'lift' : ''}">${fmtDay(d.date, { weekday: 'narrow' })}</button>`).join('')}<div><small>average</small></div></div>
      ${ROWS.map(([k, l]) => row(w, k, l)).join('')}${fastRow(w)}
      <p class="muted small l7key"><i class="dot"></i> Lifted <i class="line"></i> Target <i class="ok"></i> Within 5%${w.full < 7 ? `<br>${w.full} of 7 days counted` : ''}</p>
      ${b.full >= W.MIN_DAYS ? `<p class="muted small">7 days before: ${r0(b.avg.kcal)} kcal · ${r0(b.avg.p)} P · ${r0(b.avg.c)} C · ${r0(b.avg.f)} F</p>` : ''}</div>
    ${r.points.length > 6 ? `<h2>7-day average calories</h2>${lineChart(r.points, { fmt: r0, h: 150, dots: false, gap: 1, span: 500, extra: r.target.length > 1 ? [{ points: r.target, dash: true, color: 'var(--mute)' }] : [] })}${r.target.length > 1 ? '<p class="muted small npkey"><i></i> Average <i class="dash"></i> Target</p>' : ''}` : ''}
    ${lifting(st.end)}</div>`;
}

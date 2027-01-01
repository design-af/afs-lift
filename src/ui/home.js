// AFS Lift UI: the Home tab, a dashboard of what matters before and between workouts.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as P from '../programs.js';
import { ui } from './state.js';
import { esc, icon, shortDate, today, unit, setsOn } from './core.js';
import * as F from '../food.js';
import * as N from '../foodprog.js';
import { cfg, lastWeigh, weighDue } from '../remind.js';
import { recoveryCard } from './log.js';
import { anomalyRow } from './anomalies.js';
import { clubData } from './sheets-insights.js';

export function viewHome() {
  const d = new Date();
  const hello = d.getHours() < 12 ? 'Morning' : d.getHours() < 18 ? 'Afternoon' : 'Evening';
  const todaySets = setsOn(today());
  const live = todaySets.length > 0;
  const done = todaySets.filter(C.isDone).length;
  const ws = C.weekStartOf(today(), S.settings.weekStart);
  const week = S.data.sets.filter((s) => s.date >= ws && C.isDone(s) && C.isWork(s));
  const days = new Set(week.map((s) => s.date)).size;
  const dates = [...new Set(S.data.sets.filter(C.isDone).map((s) => s.date))];
  const streak = C.weekStreak(dates, today(), S.settings.weekStart);
  const cd = clubData();
  const total = C.CLUB_LIFTS.reduce((a, k) => a + (cd[k].cur || 0), 0);
  const goal = C.CLUBS_LB.find((lb) => total < lb * C.KG_PER_LB) || C.CLUBS_LB[C.CLUBS_LB.length - 1];
  const tot = C.num(C.toUnit(total, unit()), unit() === 'lb' ? 0 : 1);
  const clubPct = total ? Math.min(100, (total / (goal * C.KG_PER_LB)) * 100) : 0;
  const tile = (attrs, label, val, sub, extra = '') => `<button class="htile" ${attrs}><span class="muted small">${label}</span><span class="hval"><b>${val}</b><small>${sub}</small></span>${extra}</button>`;
  const stats = `<div class="hstats">
      ${tile('data-act="tab" data-tab="cal"', 'This week', days, days === 1 ? 'workout' : 'workouts')}
      ${tile('data-act="open" data-sheet="prog"', 'Streak', streak, streak === 1 ? 'week' : 'weeks')}
      ${total ? tile('data-act="open" data-sheet="hub:strength:club"', `${goal} lb club`, tot, `/ ${goal}`, `<div class="clbar"><i style="width:${clubPct}%"></i></div>`) : tile('data-act="open" data-sheet="hub:strength:club"', 'Club', '—', 'S·B·D')}
    </div>`;
  return `<header class="top homehead"><div><span class="muted small">${d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</span><h1>${hello}</h1></div></header>
    <div class="scroll home">
      ${live ? hcard('livecard', 'WORKOUT IN PROGRESS', `${done} of ${todaySets.length} sets`, '', `<button class="primary" data-act="today">Continue</button>`, 'data-act="today"') : nextCard()}
      ${checkinCard()}${stats}${bodyTiles(tile)}${anomalyRow()}
      ${recoveryCard({ compact: true })}
    </div>`;
}

// What's left to eat today and your weight, each a tap from where it's logged.
function bodyTiles(tile) {
  const d = today(), t = F.targetOn(d), n = F.dayTotal(d), left = F.leftOn(d);
  const eat = (k, label, l, had, u) => { const ok = l != null && F.hit(k, had, t?.[k]), v = l == null ? had : Math.abs(l), over = l != null && l < -0.5; return tile(`data-act="npgoday" data-date="${d}"`, label, ok ? icon('check') : C.num(v, 0), ok ? 'on target' : `${u}${l == null ? 'eaten' : over ? 'over' : 'left'}`); };
  const last = lastWeigh(d), rec = last && S.data.records.find((r) => r.measureId === 'bodyweight' && r.date === last);
  const due = !rec || (cfg().weigh && weighDue(d));
  return `<div class="hstats">
      ${eat('kcal', 'Calories', left?.kcal, n.kcal, '')}
      ${eat('p', 'Protein', t?.p ? left?.p : null, n.p, 'g ')}
      ${tile(`data-act="weighin"`, 'Weight', rec ? C.num(C.toUnit(rec.value, unit()), 1) : '–', due ? '<em>Weigh in</em>' : last === d ? `${unit()} today` : shortDate(last))}
    </div>`;
}
function checkinCard() {
  const p = N.active(), wk = p && N.status(p).due;
  return wk ? hcard('hcheck', `NUTRITION · ${esc(p.name).toUpperCase()}`, `Week ${wk} check-in`, '', '<button class="primary" data-act="npcheck">Check in</button>', 'data-act="npcheck"') : '';
}

// The top card: one line of what's happening and its buttons beside it, the same size whether a workout
// is under way or the next program day is waiting.
function hcard(cls, label, title, sub, btns, open = '') {
  return `<section class="card hcard ${cls}"><span class="muted small hlabel">${label}</span>
    <div class="hrow"><button class="hmain" ${open}><b>${title}</b>${sub ? `<span class="muted small">${sub}</span>` : ''}</button><div class="btns">${btns}</div></div></section>`;
}
function nextCard() {
  const p = P.active();
  if (!p) return hcard('upnext', 'NO PROGRAM RUNNING', 'Free training', '', `<button class="primary" data-act="today">Start</button>`);
  const st = P.status(p);
  if (st.finished) return hcard('upnext', 'PROGRAM COMPLETE', esc(p.name), `${st.done} workouts`, `<button class="primary" data-act="openprog" data-id="${p.id}">Results</button>`, `data-act="openprog" data-id="${p.id}"`);
  const n = st.next, day = p.days[n.dy];
  const deload = (p.deloadWeeks || []).includes(n.wk);
  const sub = `Week ${n.wk}${p.weeks ? ` of ${p.weeks}` : ''} · ${P.itemsFor(p, n.dy, n.wk).length} exercises${deload ? ' · deload' : ''}`;
  return hcard('upnext', `UP NEXT · ${esc(p.name).toUpperCase()}`, esc(day.name), sub,
    `<button class="primary" data-act="startday" data-id="${p.id}">${n.pending ? 'Continue' : 'Start'}</button><button data-act="skipday" data-id="${p.id}">Skip</button>`, `data-act="openprog" data-id="${p.id}"`);
}

// AFS Lift UI: the Home tab, a dashboard of what matters before and between workouts.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as P from '../programs.js';
import { ui } from './state.js';
import { esc, today, unit, setsOn } from './core.js';
import { upNextCard, recoveryCard } from './log.js';
import { clubData } from './sheets-insights.js';

export function viewHome() {
  requestAnimationFrame(fitHome);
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
  const tile = (attrs, label, val, sub, extra = '') => `<button class="htile" ${attrs}><span class="muted small">${label}</span><b>${val}</b><span class="muted small">${sub}</span>${extra}</button>`;
  const stats = `<div class="hstats">
      ${tile('data-act="tab" data-tab="cal"', 'This week', days, days === 1 ? 'workout' : 'workouts')}
      ${tile('data-act="tab" data-tab="prog"', 'Streak', streak, streak === 1 ? 'week' : 'weeks')}
      ${total ? tile('data-act="open" data-sheet="hub:strength:club"', `${goal} lb club`, tot, `of ${goal} lb`, `<div class="clbar"><i style="width:${clubPct}%"></i></div>`) : tile('data-act="open" data-sheet="hub:strength:club"', 'Club', '—', 'squat · bench · dead')}
    </div>`;
  return `<header class="top homehead"><div><span class="muted small">${d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</span><h1>${hello}</h1></div></header>
    <div class="scroll home homefit">
      ${live ? `<button class="card livecard" data-act="tab" data-tab="log"><span class="muted small">WORKOUT IN PROGRESS</span><b>${done} of ${todaySets.length} sets</b><span>Continue →</span></button>` : upNextCard({ max: 4 }) || `<section class="card upnext"><span class="muted small">NO PROGRAM RUNNING</span><h3>Free training</h3><button class="primary wide" data-act="tab" data-tab="log">Start a workout</button></section>`}
      ${stats}
      ${recoveryCard({ compact: true })}
    </div>`;
}
// Home fits one screen: on a short screen the next workout lists fewer exercises (down to two), then the
// recovery list shows as many muscles as fit, the rest behind "+N more".
export function fitHome() {
  const box = document.querySelector('#main .homefit');
  if (!box) return;
  box.classList.remove('over');
  // stop above the tab bar, or the rest timer's bar when it's showing over the page
  box.style.paddingBottom = '';
  const tops = ['nav', 'timerbar'].map((id) => document.getElementById(id)).filter((el) => el && !el.hidden && el.getBoundingClientRect().height > 0).map((el) => el.getBoundingClientRect().top).filter((t) => t > 0);
  const under = tops.length ? box.getBoundingClientRect().bottom - Math.min(...tops) : 0;
  if (under > 0) box.style.paddingBottom = `${under + 8}px`;
  const tooTall = () => box.scrollHeight > box.clientHeight + 1;
  const ul = box.querySelector('.upnext .unlist');
  if (ul) {
    const its = [...ul.querySelectorAll('li:not(.unmore)')], more = ul.querySelector('.unmore'), n = Number(ul.dataset.n) || its.length;
    its.forEach((li) => { li.hidden = false; });
    more.hidden = n <= its.length; more.textContent = `+${n - its.length} more`;
    for (let k = its.length - 1; k >= 2 && tooTall(); k--) { its[k].hidden = true; more.hidden = false; more.textContent = `+${n - k} more`; }
  }
  const list = box.querySelector('.rcompact .rlist');
  if (list) {
    const rows = [...list.querySelectorAll('li:not(.rmore)')], more = list.querySelector('.rmore'), btn = more.querySelector('button');
    rows.forEach((r) => { r.hidden = false; });
    more.hidden = true;
    const over = (el) => el.getBoundingClientRect().bottom > list.getBoundingClientRect().bottom + 1;
    let hid = 0;
    for (let i = rows.length - 1; i > 0 && over(rows[i]); i--) { rows[i].hidden = true; hid++; }
    if (hid) {
      more.hidden = false; btn.textContent = `+${hid} more on the body map`;
      for (let i = rows.length - 1 - hid; i > 0 && over(more); i--) { rows[i].hidden = true; hid++; btn.textContent = `+${hid} more on the body map`; }
    }
  }
  box.classList.toggle('over', tooTall());
}
addEventListener('resize', () => fitHome());

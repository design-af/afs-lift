// AFS Lift UI: the end-of-block report for one run of a program: how each lift's estimated max moved
// from the start of the run to the end, sets per muscle per week, how many workouts you made, the PRs,
// and what your post-workout feedback said. Opens when you end a program; past runs keep theirs.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as P from '../programs.js';
import * as F from '../feedback.js';
import { MUSCLE } from '../muscles.js';
import { muscleVolume } from './bodymap.js';
import { targetOf } from './weekly.js';
import { A, top } from './state.js';
import { esc, ex, prsFor, push, sheetHead, shortDate, today, uOf, We } from './core.js';

// Best estimated 1RM of one exercise's work sets on one day.
const dayBest = (sets) => Math.max(0, ...sets.filter((s) => C.isDone(s) && s.kind !== 'warm' && s.kg > 0 && s.reps > 0 && s.reps <= 15).map((s) => C.e1rm(s.kg, s.reps)));

export function runReport(p, runId) {
  const isCurrent = p.run?.id === runId;
  const h = isCurrent ? { id: runId, start: p.run.start, ended: null } : (p.history || []).find((x) => x.id === runId);
  if (!h) return null;
  const sets = P.runSets(p, runId);
  const done = sets.filter(C.isDone);
  const days = [...new Set(done.map((s) => s.date))].sort();
  const end = h.ended || days[days.length - 1] || today();
  const weeks = Math.max(1, Math.round((new Date(end + 'T12:00') - new Date(h.start + 'T12:00')) / (7 * 864e5)) + 1);
  // per exercise: first session vs last session (best e1RM), where the run has at least two sessions
  const byEx = new Map();
  for (const s of done) { if (!byEx.has(s.exerciseId)) byEx.set(s.exerciseId, new Map()); const m = byEx.get(s.exerciseId); (m.get(s.date) || m.set(s.date, []).get(s.date)).push(s); }
  const lifts = [];
  for (const [id, m] of byEx) {
    const e = ex(id);
    if (e?.type !== 'weight_reps') continue;
    const ds = [...m.keys()].sort();
    const first = dayBest(m.get(ds[0])), last = dayBest(m.get(ds[ds.length - 1]));
    const peak = Math.max(...ds.map((d) => dayBest(m.get(d))));
    if (!(first > 0)) continue;
    lifts.push({ id, e, sessions: ds.length, first, last, peak, change: ds.length > 1 && first > 0 ? (last - first) / first : null });
  }
  lifts.sort((a, b) => (b.change ?? -9) - (a.change ?? -9));
  // sets per muscle per week, over this run's sets only
  const runIds = new Set(sets.map((s) => s.id));
  const vol = muscleVolume('', (s) => runIds.has(s.id)).vol;
  const perWeek = [...vol.entries()].filter(([k]) => MUSCLE[k] && k !== 'cardio').map(([k, v]) => [k, v / weeks]).sort((a, b) => b[1] - a[1]);
  // PRs set during the run
  const prs = done.filter((s) => prsFor(s.exerciseId).has(s.id));
  // feedback during the run
  const fb = F.allFeedback().filter((f) => f.date >= h.start && f.date <= end);
  const hot = fb.filter((f) => Object.values(f.muscles || {}).some((a) => a.work >= 3 || a.sore >= 3)).length;
  const joint = fb.filter((f) => Object.values(f.joints || {}).some((v) => v >= 2)).length;
  const planned = isCurrent ? P.status(p).total : h.total || 0;
  return { p, h, isCurrent, end, weeks, workouts: days.length, planned, skipped: h.skipped || 0, lifts, perWeek, prs, fb, hot, joint };
}

const pct = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(x !== 0 && Math.abs(x) < 0.1 ? 1 : 0)}%`;

export function sheetRunReport(st) {
  const p = S.get('programs', st.prog);
  const r = p && runReport(p, st.run);
  if (!r) return `${sheetHead('Block report')}<div class="scroll"><p class="muted">This run isn't there any more.</p></div>`;
  const W = (kg, e) => `${C.num(C.toUnit(kg, uOf(e)), 0)} ${uOf(e)}`; // estimates: whole numbers
  const up = r.lifts.filter((l) => l.change > 0.001).length, down = r.lifts.filter((l) => l.change < -0.001).length;
  const avgChange = r.lifts.filter((l) => l.change != null);
  const avg = avgChange.length ? avgChange.reduce((a, l) => a + l.change, 0) / avgChange.length : null;
  const stat = (v, l) => `<div class="rrstat"><b>${v}</b><span>${l}</span></div>`;
  const liftRows = r.lifts.map((l) => `<button class="rrlift" data-act="openex" data-id="${l.id}">
      <span class="rrname">${esc(l.e.name)}<small>${l.sessions} session${l.sessions === 1 ? '' : 's'}</small></span>
      <span class="rrnums">${W(l.first, l.e)} → <b>${W(l.last, l.e)}</b></span>
      <span class="rrchg ${l.change == null ? '' : l.change > 0.001 ? 'up' : l.change < -0.001 ? 'down' : ''}">${l.change == null ? '—' : pct(l.change)}</span></button>`).join('');
  const muscleRows = r.perWeek.map(([k, v]) => { const t = targetOf(k); const s = !t ? '' : v < t[0] ? 'under' : v > t[1] ? 'over' : 'ok';
    return `<div class="rrmus ${s}"><span style="--c:${MUSCLE[k].color}">${esc(MUSCLE[k].label)}</span><b>${C.num(v, 1)}</b><small>${t ? `${t[0]}–${t[1]}` : ''}</small></div>`; }).join('');
  const prList = r.prs.slice(-8).reverse().map((s) => { const e = ex(s.exerciseId); return `<li>${shortDate(s.date)} · ${esc(e?.name || '')} <b>${We(s.kg, e)}×${s.reps}</b></li>`; }).join('');
  return `${sheetHead(r.isCurrent ? 'Block report so far' : 'Block report')}
    <div class="scroll">
      <h2 class="rrtitle">${esc(p.name)}</h2>
      <p class="muted small">${shortDate(r.h.start)} – ${r.isCurrent ? 'today' : shortDate(r.end)} · ${r.weeks} week${r.weeks === 1 ? '' : 's'}${r.isCurrent ? ' · still running' : ''}</p>
      <div class="rrstats">
        ${stat(`${r.workouts}${r.planned ? `<small>/${r.planned}</small>` : ''}`, 'workouts')}
        ${stat(avg == null ? '—' : pct(avg), 'avg 1RM change')}
        ${stat(r.prs.length, r.prs.length === 1 ? 'PR' : 'PRs')}
      </div>
      <section class="card"><h3>Estimated 1RM, first session → last</h3>
        ${liftRows || '<p class="muted small">No weighted lifts logged in this run.</p>'}
        ${r.lifts.length ? `<p class="muted small">${up} up, ${down} down. Best set by estimated 1RM (sets of 15 reps or fewer); tap a lift for its chart.</p>` : ''}
      </section>
      <section class="card"><h3>Sets per muscle, per week</h3>
        <div class="rrmuscles">${muscleRows || '<p class="muted small">No working sets.</p>'}</div>
        <p class="muted small">Average over the block. The small numbers are your weekly ranges; green is in range, amber below, red above.</p>
      </section>
      ${prList ? `<section class="card"><h3>PRs</h3><ul class="rrprs">${prList}</ul>${r.prs.length > 8 ? `<p class="muted small">Latest 8 of ${r.prs.length}.</p>` : ''}</section>` : ''}
      ${r.fb.length ? `<section class="card"><h3>Feedback</h3><p>${r.fb.length} workout${r.fb.length === 1 ? '' : 's'} answered${r.hot ? ` · ${r.hot} ran hot (too much or still sore)` : ''}${r.joint ? ` · ${r.joint} with joint pain` : ''}.</p><button class="ghostbtn" data-act="open" data-sheet="fbreport">Open the feedback page</button></section>` : ''}
    </div>`;
}
A.runreport = (d) => push({ type: 'runreport', prog: d.prog, run: d.run });

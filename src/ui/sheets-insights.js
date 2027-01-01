// AFS Lift UI: sheets-insights. Split from main.js; see src/main.js for boot.
import { weekBars } from './weekly.js';
import * as C from '../calc.js';
import { clockOf, ticks } from '../clock.js';
import * as S from '../store.js';
import * as K from '../calories.js';
import * as P from '../programs.js';
import { calendarWeek, off } from '../foodweek.js';
import { lineChart } from '../chart.js';
import { top } from './state.js';
import { standardFor } from '../standards.js';
import { loadingFor } from '../loading.js';
import { W, cat, dateLabel, esc, ex, fmtSet, icon, isBwPlus, prsFor, sheetHead, shortDate, today, uOf, unit } from './core.js';

// ---- weekly report
function weekKcal(dates) {
  let app = 0, watch = 0, nWatch = 0;
  for (const d of dates) { const e = K.estimate(d); if (e?.kcal) app += e.kcal; const wv = K.watchKept(d); if (wv?.lift != null) { watch += wv.lift; nWatch++; } }
  return { app, watch, nWatch };
}
export function weekSummary(ws) {
  const we = C.addDays(ws, 7);
  const sets = S.data.sets.filter((s) => s.date >= ws && s.date < we);
  const work = sets.filter(C.isWork);
  const dates = [...new Set(work.map((s) => s.date))].sort();
  let mins = 0;
  for (const d of dates) {
    const w = clockOf(d);
    if (w?.start && w?.end) { mins += (w.end - w.start) / 60000; continue; }
    const ats = ticks(d);
    if (ats.length > 1) mins += (Math.max(...ats) - Math.min(...ats)) / 60000 + 3;
  }
  const prs = [];
  for (const exId of new Set(work.map((s) => s.exerciseId))) {
    const p = prsFor(exId);
    for (const s of work) if (s.exerciseId === exId && p.has(s.id)) prs.push(s);
  }
  const vol = work.reduce((a, s) => a + Math.max(0, s.kg || 0) * (s.reps || 0), 0);
  const muscles = C.setsByCategory(S.data.sets, ex, ws, we);
  const doneDates = [...new Set(S.data.sets.filter(C.isDone).filter((s) => s.date < we).map((s) => s.date))];
  return { ws, we, dates, sets: work.length, mins: Math.round(mins), vol, prs, muscles, streak: C.weekStreak(doneDates, C.addDays(we, -1), S.settings.weekStart) };
}
export function deltaTag(a, b, fmt = (x) => x) {
  const d = a - b;
  if (!b && !a) return '';
  if (Math.abs(d) < 1e-9) return '<span class="muted small">same as the week before</span>';
  return `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${fmt(Math.abs(d))} vs the week before</span>`;
}
// the same week's food and body weight: what the training ran on
function weekFood(ws) {
  const w = calendarWeek(ws), n0 = (v) => C.num(v, 0);
  if (!w) return '';
  const k = w.full ? off('kcal', w.avg.kcal, w.target.kcal) : null;
  const food = w.full ? `<button class="card brow" data-act="last7" data-end="${w.end}"><span>${n0(w.avg.p)} g protein a day${w.target.p ? `, target ${n0(w.target.p)}` : ''}<small>${w.full} full day${w.full === 1 ? '' : 's'} logged${k == null ? '' : k ? `, ${n0(Math.abs(k))} kcal ${k > 0 ? 'over' : 'under'} target` : ', on target'}</small></span><b>${n0(w.avg.kcal)} kcal</b></button>` : '';
  const kg = w.kg ? `<button class="card brow" data-act="open" data-sheet="body"><span>Average weight${w.change != null ? `<small>${Math.abs(C.toUnit(w.change, unit())) < 0.05 ? 'same as the week before' : `${w.change > 0 ? 'up' : 'down'} ${C.num(Math.abs(C.toUnit(w.change, unit())), 1)} on the week before`}</small>` : ''}</span><b>${C.num(C.toUnit(w.kg, unit()), 1)} ${unit()}</b></button>` : '';
  return `<h2>Food and weight</h2><div class="repfood">${food}${kg}</div>`;
}
export function sheetReport(st) {
  const cur = C.weekStartOf(today(), S.settings.weekStart);
  st.ws ||= C.addDays(cur, -7);
  const w = weekSummary(st.ws);
  const prev = weekSummary(C.addDays(st.ws, -7));
  const label = `${shortDate(w.ws)} – ${shortDate(C.addDays(w.we, -1))}`;
  const muscles = [...w.muscles].map(([cid, n]) => [S.get('categories', cid), n]).filter(([c]) => c).sort((a, b) => b[1] - a[1]);
  const byEx = new Map();
  for (const s of S.data.sets) if (s.date >= w.ws && s.date < w.we && C.isWork(s)) byEx.set(s.exerciseId, (byEx.get(s.exerciseId) || 0) + Math.max(0, s.kg || 0) * (s.reps || 0));
  const topLifts = [...byEx].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const kU = (v) => `${C.num(C.toUnit(v, unit()) / 1000, 1)}k ${unit()}`;
  return `${sheetHead('Weekly report')}
    <div class="weeknav"><button class="icon" data-act="repweek" data-d="-7">${icon('back')}</button><b>${st.ws === cur ? 'This week' : st.ws === C.addDays(cur, -7) ? 'Last week' : label}</b><button class="icon flip" data-act="repweek" data-d="7" ${st.ws >= cur ? 'disabled' : ''}>${icon('back')}</button></div>
    <div class="scroll">
      <p class="muted small center">${label}</p>
      ${w.dates.length ? `
      <div class="report">
        <div class="rbig"><b>${w.dates.length}</b><span>workout${w.dates.length === 1 ? '' : 's'}</span>${deltaTag(w.dates.length, prev.dates.length)}</div>
        <div class="rgrid">
          <div><b>${w.mins ? `${Math.floor(w.mins / 60) ? Math.floor(w.mins / 60) + 'h ' : ''}${w.mins % 60}m` : '—'}</b><span>training time</span></div>
          <div><b>${kU(w.vol)}</b><span>lifted</span>${deltaTag(w.vol, prev.vol, kU)}</div>
          <div><b>${w.sets}</b><span>working sets</span></div>
          <div><b>${w.streak}</b><span>week streak</span></div>
          ${(() => { const k = weekKcal(w.dates); return k.app ? `<div><b>≈${k.app}</b><span>kcal (app estimate)</span></div>${S.settings.hcCalories && k.watch ? `<div><b>${k.watch}</b><span>active kcal (watch, ${k.nWatch} of ${w.dates.length})</span></div>` : ''}` : ''; })()}
        </div>
      </div>
      ${weekFood(w.ws)}
      <h2>New PRs (${w.prs.length})</h2>
      ${w.prs.length ? w.prs.slice(0, 12).map((s) => `<div class="card prrow" data-act="openex" data-id="${s.exerciseId}" data-date="${s.date}" style="--cat:${cat(ex(s.exerciseId)).color}"><span class="pr">${icon('trophy')}</span><div><b>${esc(ex(s.exerciseId)?.name)}</b><span class="muted small">${shortDate(s.date)}</span></div><span>${fmtSet(s, ex(s.exerciseId))}</span></div>`).join('') : '<p class="muted">No new PRs this week.</p>'}
      <h2>Sets per muscle</h2>
      <div class="card">${weekBars(w.ws)}<p class="muted small">Against your weekly ranges (green band). Tap a muscle to change its range.</p></div>
      <h2>Most volume</h2>
      ${topLifts.map(([id, v]) => `<div class="card brow" data-act="openex" data-id="${id}"><span>${esc(ex(id)?.name)}</span><b>${kU(v)}</b></div>`).join('')}
      <h2>Workouts</h2>
      ${w.dates.map((d) => { const n = S.get('notes', d); return `<div class="card brow" data-act="gotodate" data-date="${d}"><span>${dateLabel(d)}${dateLabel(d).includes(',') ? '' : ` · ${shortDate(d)}`}</span><b>${S.data.sets.filter((s) => s.date === d && C.isWork(s)).length} sets</b>${n ? `<span class="snote">${esc(n.text)}</span>` : ''}</div>`; }).join('')}
      ` : `<div class="empty"><p class="muted">No workouts logged this week.</p></div>${weekFood(w.ws)}`}
    </div>`;
}

// ---- progress photos
export function photoGrid(st) {
  const photos = [...S.data.photos].sort((a, b) => (a.date < b.date ? 1 : -1));
  st.pick ||= [];
  return `<div class="photobar"><label class="filebtn primary sm">+ Add photo<input type="file" id="photo-file" accept="image/*" hidden></label>
      <button class="chip" data-act="photocmp" ${st.pick.length < 2 ? 'disabled' : ''}>Compare ${st.pick.length ? `(${st.pick.length})` : ''}</button></div>
    <p class="muted small">Tap up to 4 photos to compare them side by side. Photos stay on this phone (and in full backups).</p>
    <div class="photogrid">${photos.map((p) => `<button class="ph ${st.pick.includes(p.id) ? 'on' : ''}" data-act="photopick" data-id="${p.id}"><img src="${p.data}" alt=""><span>${shortDate(p.date)}</span>${st.pick.includes(p.id) ? `<i>${st.pick.indexOf(p.id) + 1}</i>` : ''}</button>`).join('') || '<p class="muted">No photos yet.</p>'}</div>`;
}
// the closest weigh-in within a week of a photo
const photoWeight = (date) => {
  const off = (r) => Math.abs(C.parseIso(r.date) - C.parseIso(date)) / 864e5, r = S.data.records.filter((x) => x.measureId === 'bodyweight' && x.value > 0 && off(x) <= 7).sort((a, b) => off(a) - off(b))[0];
  return r ? ` · ${C.num(C.toUnit(r.value, unit()), 1)} ${unit()}` : '';
};
export function sheetPhotoCompare(st) {
  const list = st.ids.map((id) => S.get('photos', id)).filter(Boolean).sort((a, b) => (a.date < b.date ? -1 : 1));
  return `${sheetHead('Compare')}
    <div class="scroll"><div class="cmpgrid n${list.length}">${list.map((p) => `<figure><img src="${p.data}" alt=""><figcaption><span>${shortDate(p.date)}${photoWeight(p.date)}</span><button class="icon sm" data-act="delphoto" data-id="${p.id}" aria-label="Delete photo">${icon('x')}</button></figcaption></figure>`).join('')}</div>
    ${list.length > 1 ? `<p class="muted small center">${Math.round((C.parseIso(list[list.length - 1].date) - C.parseIso(list[0].date)) / 864e5)} days apart</p>` : ''}</div>`;
}
export async function compressImage(file, max = 1280) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const cv = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---- strength score
export function bodyweightKg() {
  const r = S.data.records.filter((x) => x.measureId === 'bodyweight').sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  return r?.value || 0;
}
export function scoreExercise(key) {
  const mapped = S.settings.scoreMap?.[key];
  if (mapped && ex(mapped)) return ex(mapped);
  const L = C.SCORE_LIFTS[key];
  const cands = S.data.exercises.filter((e) => L.match.test(e.name) && !L.avoid.test(e.name));
  const count = (e) => S.data.sets.filter((s) => s.exerciseId === e.id && C.isWork(s)).length;
  return cands.sort((a, b) => count(b) - count(a))[0] || null;
}
// Rows are scored as if the pull were heavier: a row max is about three quarters of a pull-up's.
const rowAdj = (key, e) => (key === 'pull' && /row/i.test(e.name) ? 0.75 : 1);
export function liftBest(key, bw) {
  const e = scoreExercise(key);
  if (!e) return null;
  if (e.type === 'weight_reps') {
    // weighted lifts use the one max rule, same as programs and clubs
    const m = P.maxOf(e.id);
    if (!m.value) return { e, e1: 0 };
    const { per, off } = e.logAs || { per: 1, off: 0 }, real = (m.value + off) / per; // logged another way than the standard
    return { e, e1: m.value, per: per * rowAdj(key, e), off, set: m.set || { kg: m.value, reps: 1, date: m.manualDate }, score: C.liftScore(real / rowAdj(key, e), bw, key, S.settings.sex, S.settings.age), ratio: real / bw };
  }
  const since = C.addDays(today(), -365);
  let best = null;
  for (const s of S.data.sets) {
    if (s.exerciseId !== e.id || !C.isWork(s) || s.date < since || !(s.reps > 0)) continue;
    // bodyweight pulls count your bodyweight plus anything added
    const load = e.type === 'reps' ? bw + (s.kg || 0) : s.kg || 0;
    const v = C.e1rm(load, s.reps);
    if (!best || v > best.e1) best = { e1: v, set: s };
  }
  if (!best) return { e, e1: 0 };
  return { e, e1: best.e1, set: best.set, score: C.liftScore(best.e1 / rowAdj(key, e), bw, key, S.settings.sex, S.settings.age), ratio: best.e1 / bw };
}
// One lift's levels by weight: the bar fills to your 1RM, and each line carries the 1RM that level starts at.
// per: what the weights you log are worth against the standard (2 when you log both dumbbells together); off: weight you leave out.
function levelBar(lift, r, bw, per = 1, off = 0) {
  const u = uOf(r.e), show = (kg) => C.num(C.toUnit(kg, u), u === 'lb' ? 0 : 1);
  const at = C.levelMaxes(bw, lift, S.settings.sex, S.settings.age).map((l) => ({ ...l, kg: Math.max(0, l.kg * per - off) }));
  const end = Math.max(at.at(-1).kg * 1.22, r.e1 * 1.04);
  const pos = (kg) => C.round((kg / end) * 100, 2);
  const me = pos(r.e1);
  return `<div class="lvlbar">${r.e1 ? `<div class="lvlme"><b style="left:${me}%;transform:translateX(-${me}%)">${show(r.e1)} ${u}</b></div>` : ''}
    <div class="lvltrack"><i style="width:${me}%"></i>${at.map((l) => `<em class="${r.e1 >= l.kg ? 'hit' : ''}" style="left:${pos(l.kg)}%" data-level="${l.name}">${show(l.kg)}</em>`).join('')}</div></div>`;
}
export function sheetStrength(st) {
  st.view ||= 'level';
  const bw = bodyweightKg();
  const keys = Object.keys(C.SCORE_LIFTS);
  const res = Object.fromEntries(keys.map((k) => [k, bw ? liftBest(k, bw) : null]));
  const scored = keys.filter((k) => res[k]?.score > 0);
  const overall = scored.length ? Math.round(scored.reduce((a, k) => a + res[k].score, 0) / scored.length) : 0;
  const profile = `<div class="card form profile">
      <div class="row3"><div><label class="lab">Sex</label><select data-score="sex"><option value="m" ${S.settings.sex !== 'f' ? 'selected' : ''}>Male</option><option value="f" ${S.settings.sex === 'f' ? 'selected' : ''}>Female</option></select></div>
      <div><label class="lab">Age</label><input data-score="age" inputmode="numeric" value="${C.okAge(S.settings.age) || ''}" placeholder="—"></div>
      <div><label class="lab">Body weight</label><button class="chip ghost bwbtn" data-act="open" data-sheet="body">${bw ? `${W(bw)} ${unit()}` : 'Add'}</button></div></div></div>`;
  if (!bw) return `${sheetHead('Strength score')}<div class="scroll">${profile}<div class="empty"><p class="muted">Log your body weight in the Body tracker first; the score is relative to it.</p></div></div>`;
  let body = '';
  if (st.view === 'level') {
    body = `<div class="scorebig"><b>${overall || '—'}</b><span>${overall ? C.scoreLevel(overall) : 'Log the main lifts to get a score'}</span><div class="scorebar"><i style="width:${overall}%"></i>${C.LEVELS.slice(1).map(([t]) => `<em style="left:${t}%"></em>`).join('')}</div>
      <div class="scorelabels">${C.LEVELS.map(([from, name], i) => `<span style="width:${(C.LEVELS[i + 1]?.[0] ?? 100) - from}%">${name}</span>`).join('')}</div></div>
      ${keys.map((k) => { const r = res[k]; return `<div class="card liftrow" ${r?.e ? `data-act="openex" data-id="${r.e.id}"` : ''}><div><b>${C.SCORE_LIFTS[k].label}</b><span class="muted small">${r?.e ? esc(r.e.name) + (r.e.type === 'reps' ? ', with your body weight' : '') + (r.ratio ? ` · ${C.num(r.ratio, 2)}× body weight` : '') : 'no matching exercise'}</span></div>
        <div class="lscore"><b>${r?.score || '—'}</b><span class="muted small">${r?.score ? C.scoreLevel(r.score) : r?.e ? 'no sets in 12 months' : ''}</span></div>${r?.e ? levelBar(k, r, bw, r.per || rowAdj(k, r.e), r.off) : ''}</div>`; }).join('')}`;
  } else {
    const weakest = scored.length > 1 ? scored.reduce((a, k) => (res[k].score < res[a].score ? k : a)) : null;
    body = `<div class="card mcard">${keys.map((k) => { const sc = res[k]?.score || 0; const d = sc - overall; if (!sc) return `<div class="mrow bal"><span class="mname">${C.SCORE_LIFTS[k].label}</span><span class="muted small">not logged</span><b>—</b><span></span></div>`; return `<div class="mrow bal"><span class="mname">${C.SCORE_LIFTS[k].label}</span><div class="mbar center0"><i style="left:${d < 0 ? 50 + d / 2 : 50}%;width:${Math.abs(d) / 2}%;background:${d < 0 ? 'var(--bad)' : 'var(--ok)'}"></i><em style="left:50%"></em></div><b>${sc || '—'}</b><span class="mdiff ${d > 0 ? 'up' : d < 0 ? 'down' : 'muted'}">${sc ? (d > 0 ? '+' : '') + d : ''}</span></div>`; }).join('')}
      <p class="muted small">Each lift against your overall score (${overall}). Bars to the left are lagging.</p></div>
      ${weakest ? `<div class="card upnext"><span class="muted small">WEAK LINK</span><h3>${C.SCORE_LIFTS[weakest].label}</h3><p class="muted">Bringing it up to your average would lift your overall score the most.</p></div>` : ''}`;
  }
  return `${sheetHead('Strength score')}
    <div class="tabs">${[['level', 'Level'], ['balance', 'Balance']].map(([k, l]) => `<button class="${st.view === k ? 'on' : ''}" data-act="scoreview" data-v="${k}">${l}</button>`).join('')}</div>
    <div class="scroll">${profile}${body}
      <h2>Which exercise counts</h2>
      ${keys.map((k) => `<div class="maprow"><span>${C.SCORE_LIFTS[k].label}</span><select data-scoremap="${k}"><option value="">Auto${res[k]?.e && !S.settings.scoreMap?.[k] ? ` (${esc(res[k].e.name)})` : ''}</option>${S.data.exercises.filter((e) => e.type === 'weight_reps' || e.type === 'reps').sort((a, b) => a.name.localeCompare(b.name)).map((e) => `<option value="${e.id}" ${S.settings.scoreMap?.[k] === e.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></div>`).join('')}
      <p class="muted small">AFS Lift's own rough guide: each lift is scored against a bodyweight multiple a well-trained lifter of your sex and age would hit (that scores 75). It's for tracking yourself over time, not a ranking.</p>
    </div>`;
}

// ---- every exercise you've done, each with its own score where there's a standard to score it against
// Any exercise's score: the Score page's own lifts read the same there and here.
// how you said a lift is logged, where that isn't how its standard counts (see levels.js)
export const LOG_AS = { sides: 'Both sides added together', plates: 'One side\'s plates', side: 'One side, without the bar', bar: 'Without the bar' };
export function anyScore(e, bw, mains = {}) {
  if (e.type !== 'weight_reps' && e.type !== 'reps') return { e, e1: 0, max: 0 };
  const max = e.type === 'weight_reps' ? P.maxOf(e.id).value || 0 : 0;
  if (mains[e.id]) { const { key, r } = mains[e.id]; return { ...r, max, lift: key, per: r.per || rowAdj(key, e), note: e.type === 'reps' ? 'With your body weight' : LOG_AS[e.logAs?.key] || '' }; }
  const std = standardFor(e.name);
  if (!std) return { e, e1: 0, max };
  if (!bw) return { e, e1: 0, max, std };
  const { sex, age } = S.settings;
  let e1 = max, per = 1, off = 0, note = '';
  if (std.how === 'bw') {
    // your body weight plus what you add. Some logs hold the total already: nobody adds most of their own weight.
    const since = C.addDays(today(), -365), added = isBwPlus(e);
    e1 = 0;
    for (const s of S.data.sets) {
      if (s.exerciseId !== e.id || !C.isWork(s) || s.date < since || !(s.reps > 0)) continue;
      const kg = s.kg || 0;
      e1 = Math.max(e1, C.e1rm(!added && kg > bw * 0.7 ? kg : bw + kg, s.reps));
    }
    note = 'With your body weight';
  } else if (std.how === 'db') {
    const log = e.loading?.log, elite = C.levelMaxes(bw, std, sex, age).at(-1).kg;
    // logged as both together when the exercise says so, or when one dumbbell that heavy is past any standard
    const both = log === 'total' || (!log && e1 > elite * 1.15);
    per = both ? 2 : 1;
    note = both ? 'Both dumbbells together' : 'Per dumbbell';
  } else if (e.logAs) {
    ({ per, off } = e.logAs); note = LOG_AS[e.logAs.key];
  } else {
    const lo = loadingFor(e.id);
    if (lo.kind === 'stack2' && lo.log !== 'total') { per = 0.5; note = 'Per stack'; }
    // one arm moving the pin at half weight works as hard as two arms on that pin; a one-arm standard counts the arm
    if (lo.kind === 'stack1') { const pin = lo.log === 'total'; per = std.one ? (pin ? 2 : 1) : pin ? 1 : 0.5; note = pin ? 'One arm, by the pin' : 'One arm'; }
  }
  return { e, e1, max, std, per, off, note, lift: std, score: C.liftScore((e1 + off) / per, bw, std, sex, age) };
}
// every exercise done, with its score, how many days it was done (n) and the last one
export function allScores(bw = bodyweightKg()) {
  const mains = {};
  if (bw) for (const key of Object.keys(C.SCORE_LIFTS)) { const r = liftBest(key, bw); if (r?.e) mains[r.e.id] ||= { key, r }; }
  const days = new Map();
  for (const s of S.data.sets) if (C.isWork(s) && ex(s.exerciseId)) days.has(s.exerciseId) ? days.get(s.exerciseId).add(s.date) : days.set(s.exerciseId, new Set([s.date]));
  return [...days].map(([id, d]) => ({ ...anyScore(ex(id), bw, mains), n: d.size, last: [...d].reduce((a, b) => (b > a ? b : a)) }));
}
const ALL_SORTS = [['times', 'Times done'], ['recent', 'Recent'], ['score', 'Score'], ['max', '1RM'], ['name', 'A–Z']];
export function sheetAllEx(st) {
  st.sort ||= 'times';
  const bw = bodyweightKg(), rows = allScores(bw);
  const by = { times: (a, b) => b.n - a.n, recent: (a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0), score: (a, b) => (b.score || 0) - (a.score || 0), max: (a, b) => b.max - a.max, name: () => 0 }[st.sort];
  rows.sort((a, b) => by(a, b) || a.e.name.localeCompare(b.e.name));
  const row = (r) => {
    const name = r.e.name.toLowerCase();
    // say what it was scored against when the name alone doesn't
    const as = r.score && r.std && !r.std.label.toLowerCase().split(/[^a-z]+/).every((w) => name.replace(/dumbell/g, 'dumbbell').replace(/[^a-z]+/g, ' ').includes(w.replace(/s$/, ''))) ? `Scored as ${r.std.label.toLowerCase().replace(/^(ez|t) /, (m) => m.toUpperCase())}` : '';
    const why = r.lift || r.std ? (bw ? (r.score ? '' : 'No sets in 12 months') : '') : 'No strength standard for this one';
    const more = [!r.score && r.max ? `1RM ${C.num(C.toUnit(r.max, uOf(r.e)), uOf(r.e) === 'lb' ? 0 : 1)} ${uOf(r.e)}` : '', why, as, r.score ? r.note : ''].filter(Boolean).join(' · ');
    return `<button class="card liftrow donerow" data-act="openex" data-id="${r.e.id}" data-name="${esc(name)}"><div><b>${esc(r.e.name)}</b><span class="muted small">${r.n} time${r.n === 1 ? '' : 's'} · ${shortDate(r.last)}</span>${more ? `<span class="muted small">${more}</span>` : ''}</div>
      ${r.score ? `<div class="lscore"><b>${r.score}</b><span class="muted small">${C.scoreLevel(r.score)}</span></div>${levelBar(r.lift, r, bw, r.per, r.off)}` : ''}</button>`;
  };
  return `${sheetHead('All exercises')}
    <div class="scroll">
      ${rows.length ? `<div class="segs allsort">${ALL_SORTS.map(([k, l]) => `<button class="${st.sort === k ? 'on' : ''}" data-act="allsort" data-v="${k}">${l}</button>`).join('')}</div>
      <input type="search" data-filter=".donerow" placeholder="Find an exercise">
      ${bw ? '' : '<button class="chip" data-act="open" data-sheet="body">Add your body weight to see scores</button>'}
      ${rows.map(row).join('')}
      <p class="muted small">Scores compare your 1RM with community standards from Strength Level for your sex, age and body weight. Machines differ between gyms, so treat those as rough.</p>` : '<div class="empty"><p class="muted">Exercises show up here once you log them.</p></div>'}
    </div>`;
}

// ---- 1000 lb club
export function clubData() {
  const now = today();
  const out = {};
  for (const k of C.CLUB_LIFTS) {
    const e = scoreExercise(k);
    if (!e || e.type !== 'weight_reps') { out[k] = { e: null, cur: 0 }; continue; }
    const sets = S.data.sets.filter((s) => s.exerciseId === e.id && C.isWork(s) && s.kg > 0 && s.reps > 0 && s.date >= (e.logSince || ''));
    const weekly = C.weeklyBestE1rm(sets);
    const info = P.maxInfo(e.id);
    const lastDate = sets.reduce((a, s) => (s.date > a ? s.date : a), '');
    const firstDate = sets.reduce((a, s) => (!a || s.date < a ? s.date : a), '');
    const singles = sets.filter((s) => s.reps === 1 && s.date >= C.addDays(now, -365));
    const tested = singles.reduce((a, s) => Math.max(a, s.kg), 0);
    out[k] = {
      e, weekly, lastDate, tested,
      ageWeeks: firstDate ? (C.parseIso(now) - C.parseIso(firstDate)) / (7 * 864e5) : 0,
      // Club max: best estimate from a 1–10 rep set in the last 12 months (or all time if none), or your entered max if higher.
      cur: info.value, // the one max rule (programs/maxes.js): entered max or best 1–10 rep set in 12 months
      manualOnly: !info.logged && info.manual > 0,
      curve: C.progressCurve(weekly),
      sinceBest: (() => { const lb = C.progressCurve(weekly).lastBestDate; return lb ? (C.parseIso(now) - C.parseIso(lb)) / (7 * 864e5) : null; })(),
    };
  }
  return out;
}
export const Wr = (kg) => C.num(C.toUnit(kg, unit()), unit() === 'lb' ? 0 : 1);
export const lbOrKg = (kg) => `${Wr(kg)} ${unit()}`;
export const perWk = (kg) => { const v = C.toUnit(kg, unit()); return v < 0.05 ? 'flat' : `+${C.num(v, v < 1 ? 2 : 1)} ${unit()}/wk`; };
export const pctWk = (p) => (p > 0 ? `+${C.num(p * 100, p < 0.001 ? 2 : 1)}%/wk` : 'flat');
export const fmtWeeks = (w) => (w == null ? null : w === Infinity || w > 520 ? '10+ years' : w < 1 ? '<1 week' : `${Math.ceil(w)} wk`);
export const perMonth = (kgPerWeek) => { const m = C.toUnit(Math.abs(kgPerWeek) * 4.345, unit()); return m < 0.5 ? 'flat' : `${kgPerWeek >= 0 ? '+' : '−'}${C.num(m, unit() === 'lb' ? 0 : 1)} ${unit()}/mo`; };
export const fmtWhen = (weeks) => {
  if (weeks == null) return null;
  if (weeks <= 0) return 'now';
  if (weeks > 156) return 'more than 3 years out';
  const d = C.parseIso(C.addDays(today(), Math.round(weeks * 7)));
  return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
};
export function sheetClub(st) {
  const d = clubData();
  const L = C.CLUB_LIFTS;
  const lab = (k) => (k === 'hpress' ? 'Bench' : C.SCORE_LIFTS[k].label);
  const cur = Object.fromEntries(L.map((k) => [k, d[k].cur]));
  const curve = Object.fromEntries(L.map((k) => [k, d[k].curve || {}]));
  const total = L.reduce((a, k) => a + cur[k], 0);
  const have = L.filter((k) => d[k].cur > 0);
  const clubKg = (lb) => lb * C.KG_PER_LB;
  st.club ||= C.CLUBS_LB.find((lb) => total < clubKg(lb)) || C.CLUBS_LB[C.CLUBS_LB.length - 1];
  const goal = clubKg(st.club);
  const togo = Math.max(0, goal - total);
  const tg = C.clubTargets(cur, goal);
  const wk = C.weeksToClubCurve(cur, curve, goal);
  const rateNow = L.reduce((a, k) => a + C.rateAt(curve[k].b, curve[k].tNow), 0);
  const rateYear = L.reduce((a, k) => a + C.rateAt(curve[k].b, curve[k].tNow, 52), 0);
  const bw = bodyweightKg();

  if (st.edit) {
    return `${sheetHead('Club lifts', `<button class="chip" data-act="clubedit">Done</button>`)}
      <div class="scroll">
        <h2>Which exercise counts</h2>
        ${L.map((k) => `<div class="maprow"><span>${lab(k)}</span><select data-scoremap="${k}"><option value="">Auto${d[k].e && !S.settings.scoreMap?.[k] ? ` (${esc(d[k].e.name)})` : ''}</option>${S.data.exercises.filter((e) => e.type === 'weight_reps').sort((a, b) => a.name.localeCompare(b.name)).map((e) => `<option value="${e.id}" ${S.settings.scoreMap?.[k] === e.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></div>`).join('')}
        <p class="muted small">Shared with the Strength score.</p>
        <h2>How it's worked out</h2>
        <p class="muted small">Maxes are the ones your programs plan from (My maxes): the higher of a max you entered and the best estimate from your logged sets. Each lift's share of a club splits it about 35 / 25 / 40 (squat / bench / deadlift), a common shape for a raw total; a lift already past its share keeps it and the rest is split between the other two. Your club max for each lift is your best estimated 1RM from a set of 1–10 reps in the last 12 months, or a max you entered if that's higher; the chart uses the same rule week by week. The projection fits a curve to your own new bests on each lift. Time on that curve only counts weeks you actually trained the lift, and a plateau only counts its first 3 weeks, so breaks and long stalls aren't held against you. The curve is logarithmic, the usual shape of long-term strength gains: your gain per week is roughly your curve's size divided by how many progressing weeks you've put in, so it keeps shrinking. It's fitted to your new bests from your last 52 training weeks on the lift (all of them if there are fewer than 3). "More of progressing training" is how many more such weeks each lift needs; the date assumes they start now and run back to back.</p>
      </div>`;
  }

  // ladder: 0 → 1500 with a tick for each club
  const top = Math.max(clubKg(1500), total);
  const ladder = `<div class="ladder"><i style="width:${(total / top) * 100}%"></i>${C.CLUBS_LB.map((lb) => `<em class="${total >= clubKg(lb) ? 'hit' : ''} ${lb === st.club ? 'sel' : ''}" style="left:${(clubKg(lb) / top) * 100}%"><span>${lb}</span></em>`).join('')}</div>`;

  let when;
  if (have.length < 3) when = 'Log all three lifts or set their maxes to get a date.';
  else if (total >= goal) when = `You're in on estimated maxes.`;
  else if (wk == null) when = 'Not enough new bests yet to draw your progress curve.';
  else when = `<b>${fmtWeeks(wk)}</b> more of progressing training gets you there${wk === Infinity ? '' : ` (${fmtWhen(wk)} if it starts now)`}<span class="block small">Total gaining ${perWk(rateNow)} now, slowing to ${perWk(rateYear)} after another year of progress</span>`;

  // what's holding it back (most important first, at most three)
  const notes = [];
  for (const k of L) {
    const r = d[k];
    if (!r.e) notes.push(`<b>${lab(k)}</b>: no matching exercise. Tap Lifts to pick one.`);
    else if (!r.cur) notes.push(`<b>${lab(k)}</b>: nothing logged. Tap its 1RM to set one.`);
    else if (r.manualOnly) notes.push(`<b>${lab(k)}</b> is a max you entered, with no logged sets to trend.`);
    else if (r.lastDate && r.lastDate < C.addDays(today(), -56)) notes.push(`<b>${lab(k)}</b> not trained since ${shortDate(r.lastDate)}; the max may be stale.`);
  }
  if (have.length === 3 && total < goal) {
    for (const k of L) { const r = d[k]; if (r.curve && r.curve.b === 0) notes.push(`<b>${lab(k)}</b>'s new bests aren't climbing, so it adds nothing to the projection.`); }
    const lag = L.map((k) => [k, total * C.CLUB_SPLIT[k] - cur[k]]).sort((a, b) => b[1] - a[1])[0];
    if (lag[1] > total * 0.03) notes.push(`<b>${lab(lag[0])}</b> is light for your other two: about ${lbOrKg(total * C.CLUB_SPLIT[lag[0]])} would match them.`);
    const big = L.map((k) => [k, Math.max(0, tg[k] - cur[k])]).sort((a, b) => b[1] - a[1])[0];
    if (big[1] > 0) notes.push(`<b>${lab(big[0])}</b> carries the most of the ${lbOrKg(togo)} left (+${lbOrKg(big[1])}).`);
    for (const k of L) { const r = d[k]; if (r.curve?.b > 0 && r.sinceBest >= 6 && !(r.lastDate && r.lastDate < C.addDays(today(), -56))) notes.push(`<b>${lab(k)}</b>: no new best in ${Math.round(r.sinceBest)} weeks. The plateau is left out, so its weeks count from when it moves again.`); }
  }
  const tested = L.reduce((a, k) => a + (d[k].tested || 0), 0);
  if (total >= goal && tested < goal) notes.push(`<b>On paper only</b>: your heaviest singles this year total ${tested ? lbOrKg(tested) : 'nothing yet'}. Test them to make it official.`);

  // chart: total over time + pace + the club line
  const tb = Object.fromEntries(L.map((k) => [k, C.trailingBest(d[k].weekly || [], 365)]));
  const weeks = [...new Set(L.flatMap((k) => tb[k].map((p) => p.date)))].sort();
  const at = (k, date) => { let y = 0; for (const p of tb[k]) { if (p.date > date) break; y = p.date >= C.addDays(date, -365) ? p.y : 0; } return y; };
  const pts = weeks.filter((date) => L.every((k) => at(k, date) > 0)).map((date) => ({ date, y: C.toUnit(L.reduce((a, k) => a + at(k, date), 0), unit()) }));
  if (pts.length && total > 0) pts.push({ date: today(), y: C.toUnit(total, unit()) }); // today = the header total (includes entered maxes)
  const extra = [];
  if (pts.length > 1) {
    let end = today();
    if (wk != null && wk > 0) {
      const w = Math.min(Math.max(wk, 26), 104);
      end = C.addDays(today(), Math.round(w * 7));
      const n = 16;
      extra.push({ points: Array.from({ length: n + 1 }, (_, i) => { const t = (w * i) / n; return { date: C.addDays(today(), Math.round(t * 7)), y: C.toUnit(C.projectTotal(cur, curve, t), unit()) }; }), color: 'var(--accent)', dash: true });
    }
    extra.push({ points: [{ date: pts[0].date, y: C.toUnit(goal, unit()) }, { date: end, y: C.toUnit(goal, unit()) }], color: '#8a8f98', dash: true });
  }

  const cols = L.map((k) => {
    const r = d[k];
    const gap = Math.max(0, tg[k] - cur[k]);
    const eta = !r.cur ? '—' : gap <= 0 ? 'There' : r.curve?.b > 0 ? `${fmtWeeks(C.weeksAt(cur[k], tg[k], r.curve.b, r.curve.tNow))} more` : r.curve?.b === 0 ? 'Stalled' : 'Need more data';
    return `<div class="clcol">
      <span class="muted small">${lab(k)}</span>
      ${r.e ? `<button class="clmax ${r.cur ? '' : 'none'}" data-act="setmax" data-id="${r.e.id}">${r.cur ? Wr(r.cur) : 'Set'}</button>` : '<b class="clmax none">—</b>'}
      <div class="clbar"><i style="width:${tg[k] > 0 ? Math.min(100, (cur[k] / tg[k]) * 100) : 0}%"></i></div>
      <span>${r.cur ? (gap > 0 ? `+${Wr(gap)} to ${Wr(tg[k])}` : `Past ${Wr(goal * C.CLUB_SPLIT[k])}`) : '—'}</span>
      <span class="muted">${r.curve?.b != null ? perWk(C.rateAt(r.curve.b, r.curve.tNow)) : 'No trend yet'}</span>
      <span class="cleta">${eta}</span>
    </div>`;
  }).join('');

  return `${sheetHead('Lifting clubs', `<button class="chip ghost" data-act="clubedit">Lifts</button>`)}
    <div class="tabs">${C.CLUBS_LB.map((lb) => `<button class="${st.club === lb ? 'on' : ''}" data-act="clubpick" data-v="${lb}">${lb}${total >= clubKg(lb) ? ' ✓' : ''}</button>`).join('')}</div>
    <div class="clubfit">
      <div class="clubhead">
        <div><b>${total ? Wr(total) : '—'}</b><span class="muted"> / ${st.club} lb${unit() === 'kg' ? ` (${C.num(C.toUnit(goal, 'kg'), 1)} kg)` : ''}</span></div>
        <span class="muted small">${total >= goal ? 'Reached' : total ? `${lbOrKg(togo)} to go` : ''}${bw && total ? ` · ${C.num(total / bw, 2)}× BW` : ''}</span>
      </div>
      ${ladder}
      <p class="clwhen">${when}</p>
      ${pts.length > 1 ? `<div class="clchart">${lineChart(pts, { fmt: (v) => C.num(v, 0), extra, h: 120, dots: false })}</div>` : ''}
      <div class="clcols">${cols}</div>
      ${notes.length ? `<div class="clnotes">${notes.slice(0, 3).map((n) => `<p>${n}</p>`).join('')}</div>` : ''}
    </div>`;
}

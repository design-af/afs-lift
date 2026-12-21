// AFS Lift UI: the post-workout survey (per muscle: recovery, pump, workload; per exercise: joint pain) and
// the feedback analysis page. Logic and storage live in src/feedback.js.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as F from '../feedback.js';
import { MUSCLE, muscleLabel } from '../muscles.js';
import { A, top, ui } from './state.js';
import { esc, ex, pop, push, render, renderLayer, sheetHead, shortDate, toast } from './core.js';

// Open the survey once the whole workout is logged (or on Finish), unless it's answered or you skipped it.
const skipped = new Set();
export function maybeSurvey(date, fromFinish = false) {
  if (S.settings.fbSurvey === false || F.fbOf(date)) return;
  if (!S.data.sets.some((s) => s.date === date && C.isDone(s) && s.kind !== 'warm')) return;
  if (!fromFinish && (skipped.has(date) || !F.dayComplete(date))) return;
  if (top()?.type === 'fbsurvey') return;
  push({ type: 'fbsurvey', date, auto: true });
}

// Did this muscle get trained in the two weeks before? (only then is "how did it recover" a fair question)
function trainedBefore(muscle, date) {
  const since = C.addDays(date, -14);
  return S.data.sets.some((s) => s.date < date && s.date >= since && C.isDone(s) && s.kind !== 'warm' && (ex(s.exerciseId)?.muscles?.primary || []).includes(muscle))
    || S.data.sets.some((s) => s.date < date && s.date >= since && C.isDone(s) && S.get('categories', ex(s.exerciseId)?.categoryId)?.muscle === muscle && !(ex(s.exerciseId)?.muscles?.primary?.length));
}

const seg = (opts, val, data) => `<div class="segs wide fbseg">${opts.map((o, i) => `<button class="${val === i ? 'on' : ''}" data-act="fbset" ${data} data-v="${i}">${o}</button>`).join('')}</div>`;

export function sheetFbSurvey(st) {
  const { exIds, muscles, exByMuscle } = F.surveyFor(st.date);
  if (!st.ans) {
    const prev = F.fbOf(st.date);
    st.ans = { muscles: structuredClone(prev?.muscles || {}), joints: { ...(prev?.joints || {}) }, note: prev?.note || '' };
  }
  const a = st.ans;
  const musc = muscles.map((k) => {
    const m = MUSCLE[k] || { label: k, color: 'var(--mute)' };
    const name = m.label.toLowerCase();
    const cur = a.muscles[k] || {};
    const qs = [...(trainedBefore(k, st.date) ? ['sore'] : []), 'pump', 'work'];
    return `<section class="card fbcard" style="--cat:${m.color}">
      <header><b>${esc(m.label)}</b><span class="muted small">${exByMuscle[k].map((id) => esc(ex(id)?.name || '')).join(' · ')}</span></header>
      ${qs.map((q) => `<p class="fbq">${F.Q[q].ask(name)}</p>${seg(F.Q[q].opts, cur[q], `data-q="${q}" data-k="${k}"`)}`).join('')}
    </section>`;
  }).join('');
  const joints = exIds.length ? `<section class="card fbcard"><header><b>Joints</b><span class="muted small">Any pain in a joint (not the muscle burn)?</span></header>
      ${exIds.map((id) => `<p class="fbq">${esc(ex(id)?.name || '')}</p>${seg(F.Q.joint.opts, a.joints[id], `data-q="joint" data-k="${id}"`)}`).join('')}</section>` : '';
  return `${sheetHead('How did it go?')}
    <div class="scroll form">
      <p class="muted small">${shortDate(st.date)}. Your answers go in the day's note, and the next time each exercise comes round a rough day holds the weight instead of adding more.</p>
      ${musc || '<p class="muted">Log some sets first.</p>'}
      ${joints}
      <label class="lab" for="fb-note">Anything else? <span class="muted small">optional</span></label>
      <textarea id="fb-note" rows="2" placeholder="Energy, sleep, what felt off…">${esc(a.note || '')}</textarea>
      <div class="btns"><button class="primary" data-act="fbsave">Save</button><button data-act="fbskip">${st.auto ? 'Not now' : 'Cancel'}</button></div>
    </div>`;
}
A.fbset = (d) => {
  const a = top().ans;
  a.note = document.getElementById('fb-note')?.value ?? a.note;
  const v = Number(d.v);
  if (d.q === 'joint') a.joints[d.k] = a.joints[d.k] === v ? undefined : v;
  else { const m = (a.muscles[d.k] ||= {}); m[d.q] = m[d.q] === v ? undefined : v; }
  renderLayer();
};
A.fbsave = async () => {
  const st = top();
  const a = st.ans;
  a.note = (document.getElementById('fb-note')?.value || '').trim();
  const muscles = Object.fromEntries(Object.entries(a.muscles).map(([k, m]) => [k, Object.fromEntries(Object.entries(m).filter(([, v]) => v != null))]).filter(([, m]) => Object.keys(m).length));
  const joints = Object.fromEntries(Object.entries(a.joints).filter(([, v]) => v != null));
  if (!Object.keys(muscles).length && !Object.keys(joints).length && !a.note) return toast('Answer at least one question, or tap Not now.');
  await F.saveFeedback(st.date, { muscles, joints, note: a.note });
  pop();
  toast('Feedback saved to the day\'s note');
  render();
};
A.fbskip = () => { skipped.add(top().date); pop(); };

// ---------------------------------------------------------------- analysis
// Colour = what the answer means for training (never on its own: every cell has a title, and the latest
// answer is written out). Status palette: on target / too little / some pain / too much.
const GOOD = '#0aac23', LOW = '#fbb315', MID = '#f18a59', HIGH = '#dc3c3d';
const TONE = {
  sore: [LOW, GOOD, GOOD, HIGH],
  pump: [LOW, GOOD, GOOD],
  work: [LOW, GOOD, GOOD, HIGH],
  joint: [GOOD, LOW, MID, HIGH],
};
const RANGES = [['8w', '8 weeks', 56], ['6m', '6 months', 183], ['all', 'All', 0]];

export function sheetFbReport(st) {
  st.range ||= '8w';
  const days = RANGES.find((r) => r[0] === st.range)[2];
  const since = days ? C.addDays(C.addDays(new Date().toISOString().slice(0, 10), 0), -days) : '';
  const all = F.allFeedback().filter((f) => f.date >= since);
  const ranges = `<div class="segs wide">${RANGES.map(([k, l]) => `<button class="${st.range === k ? 'on' : ''}" data-act="fbrange" data-v="${k}">${l}</button>`).join('')}</div>`;
  if (!all.length) {
    return `${sheetHead('Workout feedback')}<div class="scroll">${ranges}
      <div class="empty"><p class="muted">No feedback yet${days ? ' in this range' : ''}. Finish a workout (or pick “Give workout feedback” in the workout menu) and answer a few questions.</p></div></div>`;
  }
  // per muscle: the sessions where it was answered
  const byMuscle = {};
  for (const f of all) for (const [k, a] of Object.entries(f.muscles || {})) (byMuscle[k] ||= []).push({ date: f.date, ...a });
  const order = Object.keys(byMuscle).sort((x, y) => (MUSCLE[x]?.order ?? 99) - (MUSCLE[y]?.order ?? 99));
  const strip = (rows, q) => {
    const cells = rows.slice(-16);
    return `<div class="fbstrip"><span class="fblab">${F.Q[q].label}</span><span class="fbcells">${cells.map((r) => (r[q] == null
      ? '<i class="fbcell none" title="not asked"></i>'
      : `<i class="fbcell" data-act="fbcell" style="--c:${TONE[q][r[q]]}" title="${shortDate(r.date)}: ${F.Q[q].opts[r[q]]}"></i>`)).join('')}</span>
      <span class="fblast">${(() => { const l = [...cells].reverse().find((r) => r[q] != null); return l ? esc(F.Q[q].opts[l[q]]) : '—'; })()}</span></div>`;
  };
  const advice = (rows) => {
    const last = rows.slice(-3);
    const n = (fn) => last.filter(fn).length;
    if (n((r) => r.work >= 3 || r.sore >= 3) >= 2) return ['hot', 'Running hot: too much work or still sore in 2 of the last 3. Consider one fewer set.'];
    if (n((r) => r.work === 0 && (r.sore == null || r.sore <= 1)) >= 2) return ['cool', 'Room for more: easy and recovering early. Consider adding a set.'];
    if (n((r) => r.pump === 0) >= 2) return ['cool', 'Low pump in 2 of the last 3. More sets, slower reps or a different exercise may help.'];
    return null;
  };
  const muscleCards = order.map((k) => {
    const rows = byMuscle[k];
    const ad = advice(rows);
    const qs = ['sore', 'pump', 'work'].filter((q) => rows.some((r) => r[q] != null));
    return `<section class="card fbcard" style="--cat:${MUSCLE[k]?.color || 'var(--mute)'}">
      <header><b>${esc(muscleLabel(k))}</b><span class="muted small">${rows.length} session${rows.length === 1 ? '' : 's'} · last ${shortDate(rows[rows.length - 1].date)}</span></header>
      ${qs.map((q) => strip(rows, q)).join('')}
      ${ad ? `<p class="fbadvice ${ad[0]}">${ad[1]}</p>` : ''}
    </section>`;
  }).join('');
  // joint pain by exercise: how often it was moderate or worse
  const jt = {};
  for (const f of all) for (const [id, v] of Object.entries(f.joints || {})) (jt[id] ||= []).push({ date: f.date, joint: v });
  const sore = Object.entries(jt).filter(([, rows]) => rows.some((r) => r.joint > 0)).sort((a, b) => b[1].filter((r) => r.joint >= 2).length - a[1].filter((r) => r.joint >= 2).length);
  const jointCard = sore.length ? `<section class="card fbcard"><header><b>Joint pain</b><span class="muted small">Exercises where it came up</span></header>
      ${sore.map(([id, rows]) => { const bad = rows.slice(-4).filter((r) => r.joint >= 2).length; return `<div class="fbstrip"><span class="fblab wide" data-act="openex" data-id="${id}">${esc(ex(id)?.name || 'Deleted exercise')}</span><span class="fbcells">${rows.slice(-12).map((r) => `<i class="fbcell" data-act="fbcell" style="--c:${TONE.joint[r.joint]}" title="${shortDate(r.date)}: ${F.Q.joint.opts[r.joint]}"></i>`).join('')}</span><span class="fblast">${esc(F.Q.joint.opts[rows[rows.length - 1].joint])}</span></div>${bad >= 2 ? '<p class="fbadvice hot">Moderate pain or worse in 2 of the last 4. Consider a swap or a different grip or range.</p>' : ''}`; }).join('')}</section>` : '';
  const legend = `<p class="fblegend small"><span><i style="--c:${GOOD}"></i>On target</span><span><i style="--c:${LOW}"></i>Too little · mild pain</span><span><i style="--c:${MID}"></i>Moderate pain</span><span><i style="--c:${HIGH}"></i>Too much · a lot of pain</span></p>`;
  return `${sheetHead('Workout feedback')}
    <div class="scroll">
      ${ranges}
      <p class="muted small">${all.length} workout${all.length === 1 ? '' : 's'} answered. Each square is one session, oldest on the left; tap a square for the date and answer.</p>
      ${legend}
      ${muscleCards}
      ${jointCard}
    </div>`;
}
A.fbrange = (d) => { top().range = d.v; renderLayer(); };
A.fbcell = (d, el) => { if (el?.title) toast(el.title); };

// AFS Lift UI: nutrition programs. Set-up, the program's own page, the weekly check-in, and the strip that
// keeps the Food tab tied to it. The rules are in src/foodprog.js.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as F from '../food.js';
import * as L from '../foodplan.js';
import * as N from '../foodprog.js';
import { closeDay } from '../fasting.js';
import * as B from '../scans.js';
import { lineChart } from '../chart.js';
import { A, top, ui } from './state.js';
import { $, confirmBox, dateLabel, esc, icon, pop, push, render, renderLayer, sheetHead, toast, today } from './core.js';
import { dec } from './food.js';

const r0 = (v) => C.num(v, 0);
const U = () => S.settings.unit;
const wt = (kg, d = 1) => `${C.num(C.toUnit(kg, U()), d)} ${U()}`;
const signed = (kg) => `${kg < -0.02 ? '−' : kg > 0.02 ? '+' : ''}${wt(Math.abs(kg), 1)}`;
const chips = (k, list, on) => `<div class="chips">${list.map(([v, l]) => `<button class="chip ${String(v) === String(on) ? 'on' : ''}" data-act="npset" data-k="${k}" data-v="${v}">${l}</button>`).join('')}</div>`;
const cls = (r) => (r < 0 ? 'lose' : r > 0 ? 'gain' : 'hold');
const day = (d) => C.parseIso(d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
// the phases as one bar, each as long as its weeks, filled up to now
function phaseBar(p, st) {
  let done = st ? Math.min(st.weeks, Math.max(0, st.week - 1 + (st.over ? 1 : 0))) : 0;
  return `<div class="npbar">${p.phases.map((x) => { const f = Math.max(0, Math.min(1, done / x.weeks)); done -= x.weeks; return `<i class="${cls(x.rate)}" style="flex:${x.weeks}"><b style="width:${f * 100}%"></b></i>`; }).join('')}</div>`;
}

// ---------------------------------------------------------------- on the Food tab
export function progStrip(date) {
  const p = N.active();
  if (!p) return '<button class="npstrip new" data-act="npnew"><span><b>Start a nutrition program</b><small>Your log and weigh-ins set the calories, week by week</small></span></button>';
  const st = N.status(p);
  if (st.waiting) return `<button class="npstrip" data-act="npopen"><span><b>${esc(p.name)}</b><small>Starts ${day(p.start)}</small></span></button>`;
  return `<div class="npstrip slim"><button data-act="npopen"><b>${esc(p.name)}</b><span>${st.over ? 'Finished' : `Week ${st.week} of ${st.weeks}`}</span>${phaseBar(p, st)}</button>${st.due ? '<button class="go" data-act="npcheck">Check in</button>' : ''}</div>`;
}
// closing a day: this is what the program learns from
export function dayClose(date) {
  const s = F.dayState(date);
  if (!F.logged(date)) return '';
  const said = S.settings.foodDays?.[date];
  if (said) return `<div class="npday"><span>${said === 'full' ? `${icon('check')} Full day, counted in your TDEE` : 'Partly logged, left out of your TDEE'}</span><button data-act="npday" data-date="${date}" data-v="">Change</button></div>${said === 'full' && date === today() && !F.planOn(C.addDays(date, 1)).length ? '<button class="fplanbtn" data-act="foodtomorrow">Plan tomorrow</button>' : ''}`;
  return `<div class="npday ${s === 'check' && date < today() ? 'ask' : ''}"><span>${date === today() ? 'Done eating?' : s === 'check' ? 'This looks light. Is it everything?' : 'Is this everything you had?'}</span><button data-act="npday" data-date="${date}" data-v="full">${date === today() ? 'Close the day' : 'That\'s all'}</button><button data-act="npday" data-date="${date}" data-v="part">Missed some</button></div>`;
}
A.npday = async (d) => { await F.markDay(d.date, d.v); await closeDay(d.date, d.v); if (ui.stack.length) renderLayer(); else render(); };
// for the Programs tab
export function nutritionCard() {
  const p = N.active(), st = p && N.status(p);
  return `<h2>Nutrition</h2>${p ? `<section class="card progcard active" data-act="npopen"><h3>${esc(p.name)}</h3><span class="muted small">${st.waiting ? `Starts ${day(p.start)}` : st.over ? 'Finished' : `Week ${st.week} of ${st.weeks} · ${N.paceName(st.phase.rate)}${st.due ? ' · check-in ready' : ''}`}</span>${phaseBar(p, st)}</section>` : '<button class="wide" data-act="npnew">Start a nutrition program</button>'}`;
}

// ---------------------------------------------------------------- set-up
const cmOf = (d) => (U() === 'lb' ? (dec(d.ft) * 12 + dec(d.inch)) * 2.54 : dec(d.cm));
function draft(st) {
  const d = st.d, w = L.weightNow(), ex = L.expenditure(), kg = st.id ? d.kg : w?.kg, me = B.at(w?.kg);
  const cm = cmOf(d), rest = me ? B.resting(me.lean) : kg && cm > 100 && C.okAge(S.settings.age) ? L.resting({ kg, cm, age: S.settings.age, sex: S.settings.sex }) : 0;
  const how = d.how || (ex.ready ? 'logs' : me ? 'guess' : 'known');
  const burn = how === 'logs' ? (ex.ready ? ex.kcal : 0) : how === 'known' ? dec(d.burn) : rest ? Math.round((rest * d.act) / 10) * 10 : 0;
  const p = kg && burn >= 800 ? { id: st.id || S.uid(), name: (d.name || '').trim() || st.tplName || 'Nutrition program', start: d.start, phases: d.phases.map((x) => N.paced(x, burn, kg)), burn, how, act: Number(d.act), kg, per: me && d.per !== 'weight' ? 'lean' : 'weight', lean: d.lean || 'auto', protein: Number(d.protein), fat: Number(d.fat), shift: Number(d.shift) || 0, days: Number(d.days) || 0, checkins: d.checkins || [] } : null;
  return { w, ex, how, burn, p, me, rest };
}
const preview = (st) => {
  const { w, how, p } = draft(st);
  if (!w) return '<p class="muted small"><button class="link" data-act="open" data-sheet="body">Log your body weight</button> first. The program needs it.</p>';
  if (!p) return `<p class="muted small">${how === 'known' ? 'Enter your maintenance calories to see the plan.' : how === 'guess' ? 'Enter your height and age to see the plan.' : 'Pick one of the other two starting points to see the plan.'}</p>`;
  const o = N.outlook(p, w.kg);
  return `<div class="card nplan">${o.map((x) => `<div class="${cls(x.rate)}"><i></i><span><b>${N.paceName(x.rate)}</b><small>${x.weeks} weeks${x.cal ? `, ${N.CALS.find(([v]) => Math.abs(v - x.cal) < 0.001)?.[1] || `${r0(Math.abs(x.cal) * 100)}% ${x.cal < 0 ? 'under' : 'over'} TDEE`}` : ''}</small></span><span><b>${r0(x.target.kcal)}</b><small>${x.target.p} P · ${x.target.c} C · ${x.target.f} F</small></span><span><b>${wt(x.to, 0)}</b><small>by the end</small></span></div>`).join('')}
    ${[...new Set(o.flatMap((x) => x.target.notes))].map((n) => `<p class="small fwarn">${n}</p>`).join('')}
    <p class="muted small">Only the first week is fixed. Each check-in works it out again from what you ate and weighed.</p></div>`;
};
const stale = (w) => (w && w.date < C.addDays(today(), -14) ? `<p class="small fwarn">Your last weigh-in was ${day(w.date)}. <button class="link" data-act="open" data-sheet="body">Weigh in</button> first and the plan starts from where you are now.</p>` : '');
export function sheetProgSetup(st) {
  const d = st.d, { w, ex, how, me, rest } = draft(st), lean = me && d.per !== 'weight', tr = N.training();
  const inp = (k, l, ph = '') => `<div><label class="lab" for="np-${k}">${l}</label><input id="np-${k}" data-fin="np" data-f="${k}" inputmode="decimal" value="${esc(d[k] ?? '')}" placeholder="${ph}"></div>`;
  const src = {
    logs: ex.ready ? `<p class="muted small">Your last ${ex.days} full days and ${ex.weighs} weigh-ins put it near ${r0(ex.kcal)} kcal, training included.</p>` : `<p class="muted small">Not enough yet: ${ex.days} of ${L.NEED.days} full days and ${ex.weighs} of ${L.NEED.weighs} weigh-ins. Start from one of the other two and your logs take over within about three weeks.</p>`,
    known: `${inp('burn', 'Calories that keep your weight steady', 'kcal a day')}<p class="muted small">MacroFactor's expenditure number works well here.</p>`,
    guess: me ? `<p class="muted small">${wt(me.lean, 0)} lean burns about ${r0(rest)} kcal a day at rest. How you spend the day outside the gym does the rest.</p>${chips('act', L.ACTIVITY, d.act)}<p class="muted small">Follows your weight and your scans until your food log takes over, over about three weeks.</p>` : `<div class="row2">${U() === 'lb' ? inp('ft', 'Height (ft)') + inp('inch', 'and inches') : inp('cm', 'Height (cm)')}</div><div class="row2"><div><label class="lab" for="np-age">Age</label><input id="np-age" data-fin="np" data-f="age" inputmode="numeric" value="${C.okAge(S.settings.age) || ''}"></div><div><label class="lab">Formula for</label>${chips('sex', [['m', 'Male'], ['f', 'Female']], S.settings.sex)}</div></div>
      <label class="lab">Outside the gym</label>${chips('act', L.ACTIVITY, d.act)}<p class="muted small">Can be off by several hundred calories. Your logs correct it over the first three weeks.</p>`,
  }[how];
  const lbP = U() === 'lb', perLean = (v) => (lbP ? C.num(v, 2) : C.num(v / B.LB, 1)), autoLean = lean ? (d.lean && d.lean !== 'auto' ? d.lean : B.proteinPerLb(me.pct, S.settings.sex)) : 0;
  return `${sheetHead(st.id ? 'Edit program' : 'Nutrition program')}<div class="scroll form">
    ${me ? `<div class="card scanlead"><b>${wt(me.kg, 1)}, ${wt(me.lean, 0)} lean, ${C.num(me.pct, 0)}% fat</b><small>${me.base.from === 'scan' ? `Your weight now, with your scan from ${day(me.base.date)}` : `From your body fat entry on ${day(me.base.date)}`}</small></div>${stale(w)}<label class="lab">Work it out for</label>${chips('sex', [['m', 'Male'], ['f', 'Female']], S.settings.sex)}<label class="lab">Kind of program</label>` : '<button class="wide scanask" data-act="openscans">Add a body scan to plan from lean mass</button>'}
    <div class="chips">${[...(me ? [['recomp', 'Recomposition']] : []), ...N.TEMPLATES].map(([k, l]) => `<button class="chip ${st.tpl === k ? 'on' : ''}" data-act="nptpl" data-v="${k}">${l}</button>`).join('')}</div>
    <h2>Phases</h2>${d.phases.map((x, i) => `<div class="npph ${cls(x.rate)}"><i></i><select data-chg="npphase" data-i="${i}" aria-label="Pace"><optgroup label="By weekly pace">${N.PACES.map(([v, l]) => `<option value="${v}" ${x.cal == null && v === x.rate ? 'selected' : ''}>${l}${v ? ` (${Math.abs(v)}% a week)` : ''}</option>`).join('')}</optgroup><optgroup label="By calories">${N.CALS.map(([v, l]) => `<option value="cal${v}" ${x.cal != null && Math.abs(v - x.cal) < 0.001 ? 'selected' : ''}>${l}</option>`).join('')}</optgroup></select><button data-act="npweeks" data-i="${i}" data-d="-1" aria-label="One week less">−</button><b>${x.weeks}<small> wk</small></b><button data-act="npweeks" data-i="${i}" data-d="1" aria-label="One week more">+</button>${d.phases.length > 1 ? `<button class="x" data-act="npdrop" data-i="${i}" aria-label="Remove phase">${icon('x')}</button>` : ''}</div>`).join('')}
    <div class="btns"><button data-act="npaddphase">Add a phase</button>${tr?.left ? `<button data-act="npmatch">Match ${esc(tr.name)} (${tr.left} wk left)</button>` : ''}</div>
    <h2>Starting TDEE</h2>${chips('how', [['logs', 'My logs'], ...(me ? [['guess', 'My lean mass']] : []), ['known', 'A number I know'], ...(me ? [] : [['guess', 'A formula']])], how)}${src}
    <details class="acc" data-np="macros" ${st.open ? 'open' : ''}><summary><b>Macros and training days</b><span class="muted small">${lean ? `${perLean(autoLean)} g protein per ${U()} lean` : `${lbP ? { 1.6: '0.7', 1.8: '0.8', 2: '0.9', 2.2: '1.0' }[d.protein] : d.protein} g protein per ${U()}`}, ${d.fat <= 0.25 ? 'more carbs' : d.fat >= 0.35 ? 'more fat' : 'balanced'}${Number(d.shift) ? `, +${d.shift} on training days` : ''}</span></summary><div class="accbody">
      ${me ? `<label class="lab">Protein from</label>${chips('per', [['lean', 'Lean mass'], ['weight', 'Total weight']], lean ? 'lean' : 'weight')}` : ''}
      <label class="lab">Protein (g per ${U()} of ${lean ? 'lean mass' : 'body weight'})</label>${lean ? `${chips('lean', [['auto', `Auto (${perLean(B.proteinPerLb(me.pct, S.settings.sex))})`], ...[1.2, 1.3, 1.4, 1.5, 1.6].map((v) => [v, perLean(v)])], d.lean || 'auto')}<p class="muted small">Auto goes from ${perLean(1.6)} when you're lean down to ${perLean(1.2)} with more fat to lose.</p>` : chips('protein', [[1.6, lbP ? '0.7' : '1.6'], [1.8, lbP ? '0.8' : '1.8'], [2, lbP ? '0.9' : '2'], [2.2, lbP ? '1.0' : '2.2']], d.protein)}
      <label class="lab">Carbs and fat</label>${chips('fat', [[0.25, 'More carbs'], [0.3, 'Balanced'], [0.35, 'More fat']], d.fat)}
      <label class="lab">Calories across the week</label>${chips('shift', [[0, 'Same every day'], [150, '+150 when training'], [300, '+300 when training']], d.shift)}
      ${Number(d.shift) ? `<label class="lab">Training days a week</label>${chips('days', [1, 2, 3, 4, 5, 6].map((n) => [n, n]), d.days)}<p class="muted small">Rest days give it back, so the week adds up the same. Your exercise buffer then only shows what's beyond the extra.</p>` : ''}</div></details>
    <h2>The plan</h2><div id="np-out">${preview(st)}</div>
    <div class="row2"><div><label class="lab" for="np-name">Name</label><input id="np-name" data-fin="np" data-f="name" value="${esc(d.name || '')}" placeholder="${esc(st.tplName || 'Nutrition program')}"></div><div><label class="lab" for="np-start">Starts</label><input id="np-start" type="date" data-chg="npstart" value="${d.start}" ${d.checkins?.length ? 'disabled' : ''}></div></div></div>
    <div class="ffoot"><button class="primary" data-act="npsave">${st.id ? 'Save' : 'Start program'}</button></div>`;
}
A.npnew = () => {
  const tr = N.training(), [k, l, ph] = N.TEMPLATES[0];
  push({ type: 'npsetup', tpl: k, tplName: l, d: { act: 1.375, protein: 1.8, fat: 0.3, shift: 0, days: tr ? Math.min(6, tr.days) : 4, ...S.settings.foodPlan, name: '', start: today(), phases: structuredClone(ph) } });
  if (B.at(L.weightNow()?.kg)) { const st = top(); setRecomp(st); renderLayer(); }
};
// the recomposition set-up: its phases, and the fat share that goes with it
function setRecomp(st) { const me = B.at(L.weightNow()?.kg); st.tpl = 'recomp'; st.tplName = 'Recomposition'; st.d.phases = N.recompPhases(me.pct); st.d.fat = Math.round(B.fatShare(me.pct, S.settings.sex) * 20) / 20; }
// from the Scans tab, or with the phases Claude worked out from a report
export function planFromScan(plan) {
  if (!B.at(L.weightNow()?.kg)) return toast('Log your body weight first');
  A.npnew(); const st = top(); st.d.how = ''; st.d.per = 'lean'; st.d.lean = 'auto'; setRecomp(st);
  if (plan) { st.d.phases = plan.phases.map((x) => (x.cal ? { ...x, rate: Math.sign(x.cal) * 0.4 } : { rate: 0, weeks: x.weeks })); if (plan.act) st.d.act = plan.act; }
  renderLayer();
}
A.npedit = () => { const p = N.active(); push({ type: 'npsetup', id: p.id, tplName: p.name, d: { act: 1.375, days: 4, ...S.settings.foodPlan, ...structuredClone(p), how: p.how === 'logs' ? 'known' : p.how, burn: String(p.burn) } }); };
const redraw = () => { const st = top(), dt = $('#layer details[data-np]'); if (dt) st.open = dt.open; renderLayer(); };
A.nptpl = (d) => { if (d.v === 'recomp') { setRecomp(top()); return redraw(); } const st = top(), [k, l, ph] = N.TEMPLATES.find((t) => t[0] === d.v); st.tpl = k; st.tplName = l; st.d.phases = structuredClone(ph); redraw(); };
A.npset = async (d) => { if (d.k === 'sex') await S.saveSettings({ sex: d.v }); else top().d[d.k] = ['how', 'per'].includes(d.k) || d.v === 'auto' ? d.v : Number(d.v); if (d.k === 'sex' && top().tpl === 'recomp') setRecomp(top()); redraw(); };
A.npphase = (d) => { const x = top().d.phases[d.i], cal = /^cal/.test(d.value); top().d.phases[d.i] = cal ? { weeks: x.weeks, cal: Number(d.value.slice(3)), rate: Math.sign(Number(d.value.slice(3))) * 0.4 } : { weeks: x.weeks, rate: Number(d.value) }; top().tpl = ''; redraw(); };
A.npweeks = (d) => { const x = top().d.phases[d.i]; x.weeks = Math.min(52, Math.max(1, x.weeks + Number(d.d))); top().tpl = ''; redraw(); };
A.npdrop = (d) => { top().d.phases.splice(d.i, 1); top().tpl = ''; redraw(); };
A.npaddphase = () => { const st = top(), l = st.d.phases.at(-1); st.d.phases.push({ rate: l.rate ? 0 : -0.5, weeks: l.rate ? 2 : 6 }); st.tpl = ''; redraw(); };
// make the last phases fit the weeks left in the training program
A.npmatch = () => {
  const st = top(), left = N.training().left, out = [];
  let n = left;
  for (const x of st.d.phases) { if (n <= 0) break; const w = Math.min(x.weeks, n); out.push({ ...x, weeks: w }); n -= w; }
  if (n > 0) out.at(-1).weeks += n;
  st.d.phases = out; st.tpl = ''; redraw(); toast(`Set to ${left} weeks`);
};
A.npstart = (d) => { if (d.value) { top().d.start = d.value; redraw(); } };
A.npsave = async () => {
  const st = top(), { p, w } = draft(st);
  if (!w) return toast('Log your body weight first');
  if (!p) return toast('Set your starting TDEE first');
  const { act, how, burn, cm, ft, inch, protein, per, lean, fat, shift, days } = st.d;
  await S.saveSettings({ foodPlan: { act, how, burn, cm, ft, inch, protein, per, lean, fat, shift, days } });
  await N.start(p);
  ui.stack = [{ type: 'foodprog' }]; ui.tab = 'food'; render(); toast(st.id ? 'Saved' : 'Program started');
};

// ---------------------------------------------------------------- the program's page
export function sheetFoodProg() {
  const p = N.active();
  if (!p) return `${sheetHead('Nutrition program')}<div class="scroll"><button class="primary wide" data-act="npnew">Start a program</button></div>`;
  const st = N.status(p), b = N.burnNow(p), w = L.weightNow(), wk = N.weekOf(p, st.week), t = F.targetOn(today()), me = B.at(w?.kg);
  const recs = S.data.records.filter((r) => r.measureId === 'bodyweight' && r.value > 0 && r.date >= C.addDays(p.start, -7)).sort((a, c) => (a.date < c.date ? -1 : 1));
  const pts = [...new Map(recs.map((r) => [r.date, { date: r.date, y: C.toUnit(r.value, U()) }])).values()];
  const plan = Array.from({ length: st.weeks + 1 }, (_, i) => C.addDays(p.start, i * 7)).filter((d, i) => i <= Math.max(st.week + 2, 4)).map((d) => ({ date: d, y: C.toUnit(N.plannedKg(p, d), U()) }));
  const mark = { full: '', now: '', part: 'part', check: 'part', none: 'none' };
  return `${sheetHead(p.name, '<button class="chip ghost" data-act="npedit">Edit</button>')}<div class="scroll">
    <p class="flead">${st.waiting ? `Starts ${day(p.start)}` : st.over ? 'Program finished' : `Week ${st.week} of ${st.weeks}: ${N.paceName(st.phase.rate).toLowerCase()}`}</p>${phaseBar(p, st)}
    ${st.due ? `<button class="primary wide" data-act="npcheck">Week ${st.due} check-in</button>` : st.waiting || st.over ? '' : `<p class="muted small">Next check-in ${day(st.next)}</p>`}
    <div class="card"><div class="ftwo"><div class="fbig"><span class="flab">TDEE</span><b>${r0(b.kcal)}<small>kcal</small></b>${`<div class="fbar"><i style="width:${b.share * 100}%"></i></div>`}<span class="fsub">${b.share >= 1 ? 'All from your logs' : b.share ? `${r0(b.share * 100)}% from your logs so far` : p.how === 'guess' && me ? 'From your lean mass for now' : 'Your starting number'}</span></div>
      <button class="fbig" data-act="open" data-sheet="body"><span class="flab">Weight</span><b>${w ? C.num(C.toUnit(w.kg, U()), 1) : '–'}<small>${U()}</small></b><span class="fsub">${wk.change != null ? `${signed(wk.change)} on last week` : wk.weighs ? 'No weigh-in the week before' : 'Weigh in this week'}</span></button></div>${me ? `<p class="muted small scanfoot">About ${wt(me.lean, 0)} lean and ${C.num(me.pct, 0)}% fat${p.per === 'lean' ? '. Protein is set from the lean part.' : '.'} <button data-act="openscans">Scans</button></p>` : ''}</div>
    <h2>This week</h2><div class="card"><div class="npdots">${wk.states.map((x) => `<button class="${mark[x.state]} ${x.date === today() ? 'today' : ''}" data-act="npgoday" data-date="${x.date}"><span>${C.parseIso(x.date).toLocaleDateString(undefined, { weekday: 'narrow' })}</span><b>${x.state === 'none' ? '–' : r0(x.n.kcal)}</b><small>${x.state === 'none' ? '' : `${r0(x.n.p)} P`}</small></button>`).join('')}</div>
      <p class="muted small">${wk.full ? `${wk.full} full day${wk.full === 1 ? '' : 's'}, averaging ${r0(wk.kcal)} kcal and ${r0(wk.p)} g protein.` : 'No full days yet.'}${t ? ` Target ${r0(t.kcal)} kcal, ${r0(t.p)} g${t.shift ? ` (${t.train ? 'training' : 'rest'} day)` : ''}.` : ''} ${wk.trained} workout${wk.trained === 1 ? '' : 's'}.</p></div>
    <h2>Weight against the plan</h2>${pts.length ? lineChart(pts, { fmt: (v) => C.num(v, 1), h: 170, dots: pts.length < 40, extra: [{ points: plan, dash: true, color: 'var(--mute)' }] }) + '<p class="muted small npkey"><i></i> Weigh-ins <i class="dash"></i> Plan</p>' : '<p class="muted small">Weigh in to start the line.</p>'}
    ${p.checkins?.length ? `<h2>Check-ins</h2>${[...p.checkins].sort((a, c) => c.week - a.week).map((c) => `<div class="npci"><b>Week ${c.week}</b><span>${c.change != null ? signed(c.change) : 'no trend'} · ${c.full} full days · TDEE ${r0(c.burn)}</span><em>${c.after !== c.before ? `${r0(c.before)} to ${r0(c.after)}` : 'No change'}</em></div>`).join('')}` : ''}
    <button class="danger wide" data-act="npend">End program</button></div>`;
}
A.npopen = () => push({ type: 'foodprog' });
A.npgoday = (d) => { ui.food.date = d.date; ui.stack = []; ui.tab = 'food'; render(); };
A.npend = async () => { if (await confirmBox('End this program? Your targets stay as they are, and your log is kept.', 'End', true)) { await N.end(N.active()); pop(); } };

// ---------------------------------------------------------------- the check-in
export function sheetCheckin(st) {
  const p = N.active(), c = (st.c = N.checkin(p, st.week)), w = c.w;
  const doubt = w.states.filter((x) => x.state === 'check' && !S.settings.foodDays?.[x.date]);
  const stat = (l, v, s) => `<div><span>${l}</span><b>${v}</b><small>${s}</small></div>`;
  const diff = c.after && c.before ? c.after.kcal - c.before.kcal : 0;
  const col = (l, t, on) => `<div class="${on ? 'on' : ''}"><span>${l}</span><b>${r0(t.kcal)}</b><small>${r0(t.p)} P · ${r0(t.c)} C · ${r0(t.f)} F</small></div>`;
  return `${sheetHead(`Week ${c.week} check-in`)}<div class="scroll">
    ${doubt.map((x) => `<div class="npday ask"><span>${day(x.date)}: only ${r0(x.n.kcal)} kcal. Is that everything?</span><button data-act="npday" data-date="${x.date}" data-v="full">Yes</button><button data-act="npday" data-date="${x.date}" data-v="part">No</button></div>`).join('')}
    <div class="npstats">${stat(c.trend ? 'Trend a week' : 'Weight', c.change != null ? signed(c.change) : '–', `plan ${signed(c.plan)}`)}${stat('Calories', w.full ? r0(w.kcal) : '–', w.target ? `target ${r0(w.target)}` : 'a day')}${stat('Protein', w.full ? `${r0(w.p)} g` : '–', w.pTarget ? `target ${r0(w.pTarget)}` : 'a day')}${stat('Logged', `${w.full} of 7`, 'full days')}${stat('Weighed', `${w.weighs}`, 'times')}${stat('Trained', `${w.trained}`, p.days && p.shift ? `of ${p.days} days` : 'days')}</div>
    <h2>TDEE</h2><p class="flead">${r0(c.burn.kcal)} kcal</p><p class="muted small">${c.burn.own ? `Your logs say ${r0(c.burn.own)}: ${r0(c.burn.intake)} kcal a day while your weight ${Math.abs(c.burn.perWeek) < 0.05 ? 'held steady' : `went ${c.burn.perWeek < 0 ? 'down' : 'up'} ${wt(Math.abs(c.burn.perWeek))} a week`}.${c.burn.share < 1 ? ` That counts for ${r0(c.burn.share * 100)}% until there's more of it.` : ''}` : 'Still your starting number. It needs five full days and three weigh-ins to start moving.'}</p>${c.trend ? `<p class="muted small">With ${w.weighs ? 'one weigh-in' : 'no weigh-in'} this week, it goes by your trend: ${c.burn.weighs} weigh-ins over ${r0(c.burn.span / 7)} weeks.</p>` : ''}
    <h2>${c.last ? 'Program finished' : c.turn ? `Next: ${N.paceName(c.next.phase.rate).toLowerCase()} for ${c.next.phase.weeks} week${c.next.phase.weeks === 1 ? '' : 's'}` : 'Next week'}</h2>
    ${c.before ? `<div class="npnext">${col(c.hold ? 'Stays at' : 'Now', c.before, c.hold)}${c.hold ? '' : col(diff ? `${diff > 0 ? 'Up' : 'Down'} ${r0(Math.abs(diff))} to` : 'New split', c.after, true)}</div>` : `<div class="npnext">${col('Target', c.after, true)}</div>`}
    ${c.why ? `<p class="small">${c.why}</p>` : ''}${c.last ? '<p class="small">These are your maintenance calories. Start a new program whenever you\'re ready.</p>' : ''}${(c.notes || []).map((n) => `<p class="small fwarn">${n}</p>`).join('')}</div>
    <div class="ffoot">${c.hold ? '' : '<button data-act="npaccept" data-v="0">Keep the old ones</button>'}<button class="primary" data-act="npaccept" data-v="1">${c.hold ? 'Done' : 'Use these'}</button></div>`;
}
A.npcheck = () => push({ type: 'npcheck', week: N.status(N.active()).due });
A.npaccept = async (d) => { const st = top(), p = N.active(), c = st.c; await N.applyCheckin(p, c, d.v === '1'); if (c.last) await N.end(N.active()); pop(); if (c.last) { ui.stack = []; render(); } toast(d.v === '1' && !c.hold ? 'New targets from today' : 'Checked in'); };

document.addEventListener('input', (ev) => {
  const el = ev.target, st = top();
  if (el.dataset?.fin !== 'np' || !st?.d) return;
  if (el.dataset.f === 'age') S.saveSettings({ age: C.okAge(el.value) }); else st.d[el.dataset.f] = el.value;
  const o = $('#np-out'); if (o && el.dataset.f !== 'name') o.innerHTML = preview(st);
});

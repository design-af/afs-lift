// AFS Lift UI: planning the day's food. Working out targets, filling the day from staples, supplements,
// caffeine and the full nutrient list. Maths in src/foodplan.js and src/supps.js.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as F from '../food.js';
import * as L from '../foodplan.js';
import * as X from '../supps.js';
import { A, top, ui } from './state.js';
import { $, confirmBox, dateLabel, esc, icon, pop, push, render, renderLayer, sheetHead, toast, toastAction, today } from './core.js';
import { clockName, dec, plateAdd, plateNow, targetForm } from './food.js';

const r0 = (v) => C.num(v, 0);
const chips = (act, list, on) => `<div class="chips">${list.map(([v, l]) => `<button class="chip ${String(v) === String(on) ? 'on' : ''}" data-act="${act}" data-v="${v}">${l}</button>`).join('')}</div>`;
const wt = (kg, d = 1) => `${C.num(C.toUnit(kg, S.settings.unit), d)} ${S.settings.unit}`;

// ---------------------------------------------------------------- targets from your own numbers
const GOALS = [[-0.75, 'Lose faster'], [-0.5, 'Lose'], [-0.25, 'Lose slowly'], [0, 'Maintain'], [0.2, 'Gain slowly']];
const PROTEIN = [[1.6, '0.7'], [1.8, '0.8'], [2, '0.9'], [2.2, '1.0']];
function genNow(st) {
  const d = st.d, w = L.weightNow(), ex = L.expenditure(), kg = w?.kg;
  const cm = S.settings.unit === 'lb' ? (dec(d.ft) * 12 + dec(d.inch)) * 2.54 : dec(d.cm);
  const rest = kg && cm > 100 && S.settings.age > 0 ? L.resting({ kg, cm, age: S.settings.age, sex: S.settings.sex }) : 0;
  const how = d.how || (ex.ready ? 'logs' : 'known');
  const burn = how === 'logs' ? (ex.ready ? ex.kcal : 0) : how === 'known' ? dec(d.burn) : rest ? Math.round((rest * d.act) / 10) * 10 : 0;
  const out = kg && burn >= 800 ? L.generate({ burn, kg, rate: Number(d.goal), protein: Number(d.protein), fat: Number(d.fat), sex: S.settings.sex, rest }) : null;
  return { w, ex, how, burn, out, cm };
}
const genOut = (st) => {
  const { w, how, burn, out } = genNow(st);
  if (!w) return '<p class="muted small">Log your body weight first (More → Body), then come back.</p>';
  if (!out) return `<p class="muted small">${how === 'logs' ? 'Not enough logged yet to measure it.' : how === 'known' ? 'Enter the calories that keep your weight steady.' : 'Enter your height and age.'}</p>`;
  const wk = Number(st.d.goal) ? ((out.kcal - burn) * 7) / L.KCAL_PER_KG : 0;
  return `<div class="card"><div class="fitem"><b>${r0(out.kcal)}<small>kcal</small></b><span><b>${out.p}</b> protein</span><span><b>${out.c}</b> carbs</span><span><b>${out.f}</b> fat</span></div>
    <p class="muted small">Maintenance ${how === 'guess' ? 'guessed at' : ''} ${r0(burn)} kcal${wk ? `, so about ${wt(Math.abs(wk), 1)} ${wk < 0 ? 'lost' : 'gained'} a week` : ''}. Weight used: ${wt(w.kg)}${w.n > 1 ? ` (average of ${w.n} weigh-ins)` : `, from ${esc(dateLabel(w.date))}`}.</p>
    ${out.notes.map((n) => `<p class="small fwarn">${n}</p>`).join('')}</div>`;
};
export function sheetFoodGen(st) {
  const d = st.d, { ex, how } = genNow(st);
  const inp = (k, l, ph = '') => `<div><label class="lab" for="fg-${k}">${l}</label><input id="fg-${k}" data-fin="gen" data-f="${k}" inputmode="decimal" value="${esc(d[k] ?? '')}" placeholder="${ph}"></div>`;
  const need = [ex.days < L.NEED.days ? `${ex.days} of ${L.NEED.days} full days of food` : '', ex.weighs < L.NEED.weighs || ex.span < L.NEED.span ? `${ex.weighs} of ${L.NEED.weighs} weigh-ins over two weeks` : ''].filter(Boolean).join(' and ');
  const src = {
    logs: ex.ready ? `<p class="muted small">Over the last four weeks you averaged ${r0(ex.intake)} kcal across ${ex.days} full days, while your weight ${Math.abs(ex.perWeek) < 0.05 ? 'held steady' : `went ${ex.perWeek > 0 ? 'up' : 'down'} ${wt(Math.abs(ex.perWeek), 1)} a week`}. That puts maintenance near ${r0(ex.kcal)} kcal, usual training included.</p>` : `<p class="muted small">So far: ${need}. Until then, start from one of the other two.</p>`,
    known: `${inp('burn', 'Calories that keep your weight steady', 'kcal a day')}<p class="muted small">If MacroFactor has been tracking you, its expenditure number is the best one to use.</p>`,
    guess: `<div class="row2">${S.settings.unit === 'lb' ? inp('ft', 'Height (ft)') + inp('inch', 'and inches') : inp('cm', 'Height (cm)')}</div><div class="row2"><div><label class="lab" for="fg-age">Age</label><input id="fg-age" data-fin="gen" data-f="age" inputmode="numeric" value="${S.settings.age || ''}"></div><div><label class="lab">Formula for</label>${chips('fgsex', [['m', 'Male'], ['f', 'Female']], S.settings.sex)}</div></div>
      <label class="lab">Outside the gym</label>${chips('fgset-act', L.ACTIVITY, d.act)}<p class="muted small">Only a starting point: a formula can be off by several hundred calories. Work it out again from your logs in a few weeks.</p>`,
  }[how];
  return `${sheetHead('Work out targets')}<div class="scroll form">
    <label class="lab">Maintenance from</label>${chips('fgset-how', [['logs', 'My logs'], ['known', 'A number I know'], ['guess', 'A formula']], how)}${src}
    <label class="lab">Goal</label>${chips('fgset-goal', GOALS, d.goal)}
    <label class="lab">Protein (g per ${S.settings.unit} of body weight)</label>${chips('fgset-protein', S.settings.unit === 'lb' ? PROTEIN : PROTEIN.map(([v]) => [v, String(v)]), d.protein)}
    <label class="lab">The rest</label>${chips('fgset-fat', [[0.25, 'More carbs'], [0.3, 'Balanced'], [0.38, 'More fat']], d.fat)}
    <div id="fg-out">${genOut(st)}</div></div><div class="ffoot"><button class="primary" data-act="fguse">Use these numbers</button></div>`;
}
A.foodgen = () => push({ type: 'foodgen', d: { act: 1.375, goal: 0, protein: 1.8, fat: 0.3, ...S.settings.foodPlan } });
for (const k of ['act', 'how', 'goal', 'protein', 'fat']) A['fgset-' + k] = (d) => { top().d[k] = d.v; renderLayer(); };
A.fgsex = async (d) => { await S.saveSettings({ sex: d.v }); renderLayer(); };
A.fguse = async () => {
  const st = top(), { out } = genNow(st);
  if (!out) return toast('Something is still missing');
  await S.saveSettings({ foodPlan: { ...st.d } });
  pop();
  const t = top();
  if (t?.type === 'foodtargets') { t.t = targetForm(out); renderLayer(); toast('Check them, then save'); }
};

// ---------------------------------------------------------------- fill the day from staples
export function sheetFoodFill(st) {
  const rem = L.remaining(st.date, plateNow()), list = L.available(st.date, plateNow());
  st.plans = rem ? L.fill(rem, list) : [];
  const left = rem ? [rem.kcal != null ? `${r0(rem.kcal)} kcal` : '', rem.p != null ? `${r0(rem.p)} g protein` : ''].filter(Boolean).join(' and ') : '';
  const card = (p, i) => {
    const o = (k, u) => (rem[k] == null ? '' : `${r0(Math.abs(rem[k] - p.n[k]))} ${u} ${rem[k] - p.n[k] >= 0 ? 'left' : 'over'}`);
    return `<div class="card ffill"><header><b>${r0(p.n.kcal)} kcal</b><span>${r0(p.n.p)} P · ${r0(p.n.c)} C · ${r0(p.n.f)} F</span></header>
      ${p.items.map((e) => `<p><span>${esc(e.food.name)}</span><b>${esc(F.amountText(e))}</b></p>`).join('')}
      <footer><span class="muted small">${[o('kcal', 'kcal'), o('p', 'P')].filter(Boolean).join(', ')}</span><button data-act="fillpick" data-i="${i}">Put on plate</button></footer></div>`;
  };
  const why = !rem ? '<p class="muted center fhint">Set targets first, so there\'s something to fill.</p><button class="wide" data-act="foodtargets">Set targets</button>'
    : !L.staples().length ? '<p class="muted center fhint">Add the foods you keep around, with the portion you\'d normally have. This then works out which of them, and how much, fit what\'s left of your day.</p>'
      : !st.plans.length ? `<p class="muted center fhint">${rem.kcal != null && rem.kcal < 50 ? 'You\'re at your calories for the day.' : 'None of the staples you have in fit what\'s left.'}</p>` : '';
  return `${sheetHead('Fill my day', '<button class="chip ghost" data-act="staples">Staples</button>')}<div class="scroll">
    ${rem ? `<p class="flead">${left} to go${plateNow().length ? ', plate included' : ''}</p>` : ''}${st.plans.map(card).join('')}${why}
    ${L.staples().length ? '' : '<button class="primary wide" data-act="stapleadd">Add a staple</button>'}</div>`;
}
A.foodfill = () => push({ type: 'foodfill', date: ui.food.date });
A.fillpick = (d) => {
  const st = top(), p = st.plans[d.i];
  for (const it of p.items) plateAdd(it.food, it);
  pop();
  A.foodadd({}); A.foodplate();
};

export function sheetStaples() {
  const list = L.staples();
  return `${sheetHead('Staples')}<div class="scroll flogger">
    ${list.length ? '<p class="muted small">Untick what you\'ve run out of. Tap a food to change its portion.</p>' : '<p class="muted center fhint">Foods you usually have at home, each with the portion you\'d normally eat.</p>'}
    ${list.map((f) => `<div class="ffood ${f.stock.out ? 'dim' : ''}"><button class="fck" data-act="stapleout" data-id="${esc(f.id)}" role="checkbox" aria-checked="${!f.stock.out}" aria-label="${esc(f.name)} on hand">${f.stock.out ? '' : icon('check')}</button><button class="fmain" data-act="stapleopen" data-id="${esc(f.id)}"><span><b>${esc(f.name)}</b><small>${esc(F.amountText({ food: F.asFood(f), ...f.stock }))}, up to ${C.num(f.stock.max, 1)} a day</small></span></button></div>`).join('')}
    <button class="wide" data-act="stapleadd">Add a staple</button></div>`;
}
A.staples = () => push({ type: 'staples' });
A.stapleadd = () => push({ type: 'foodadd', tab: 'search', q: '', date: ui.food.date, min: F.nowMin(), lib: 'fav', quick: {}, text: '', staple: true });
A.stapleout = async (d) => { const f = S.get('foods', d.id); await S.put('foods', { ...f, stock: { ...f.stock, out: !f.stock.out } }); renderLayer(); };
A.stapleopen = (d) => { const f = S.get('foods', d.id); push({ type: 'staple', food: F.asFood(f), qty: String(f.stock.qty), u: f.stock.u, max: f.stock.max }); };
export function sheetStaple(st) {
  const us = F.unitsOf(st.food);
  return `${sheetHead('Staple')}<div class="scroll form"><h3 class="fname">${esc(st.food.name)}</h3>
    <label class="lab">One portion</label><div class="famt"><input data-fin="qty" inputmode="decimal" value="${esc(st.qty)}" aria-label="Amount"><select data-chg="fiunit" aria-label="Unit">${us.map((x) => `<option value="${esc(x.u)}" ${x.u === st.u ? 'selected' : ''}>${esc(x.u)}</option>`).join('')}</select></div>
    <label class="lab">Most portions in a day</label>${chips('staplemax', [1, 2, 3, 4, 5].map((n) => [n, n]), st.max)}
    <button class="danger wide" data-act="staplegone">Take off my staples</button></div><div class="ffoot"><button class="primary" data-act="staplesave">Save</button></div>`;
}
A.staplemax = (d) => { top().max = Number(d.v); renderLayer(); };
A.staplesave = async () => { const st = top(), qty = dec(st.qty); if (!(qty > 0)) return toast('Enter a portion'); await L.setStaple(st.food, { qty, u: st.u, max: st.max }); pop(); toast('Saved'); };
A.staplegone = async () => { await L.setStaple(top().food, null); pop(); toast('Removed from staples'); };

// ---------------------------------------------------------------- supplements
const SUPP = [['caf', 'Caffeine (mg)'], ['kcal', 'Calories'], ['p', 'Protein (g)'], ['c', 'Carbs (g)'], ['f', 'Fat (g)'], ['fi', 'Fibre (g)'], ['na', 'Sodium (mg)'], ...F.MICROS.slice(1).map(([k, l, u]) => [k, `${l} (${u})`])];
const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const gives = (n) => SUPP.filter(([k]) => n?.[k] > 0).map(([k, l]) => { const m = /^(.*) \((.*)\)$/.exec(l); return `${m ? m[1] : l} ${C.num(n[k], 1)}${m ? ` ${m[2]}` : ''}`; });
// the ticks on the day page
export function suppChips(date) {
  const list = X.dueOn(date);
  if (!list.length) return `<button class="fsupadd" data-act="${S.data.supps.length ? 'supps' : 'suppnew'}">${icon('plus')}<span>${S.data.supps.length ? 'No supplements due' : 'Add your supplements'}</span></button>`;
  return `<div class="fsupps">${list.map((s) => { const on = !!X.taken(date, s.id); return `<button class="${on ? 'on' : ''}" data-act="supptick" data-id="${s.id}" data-date="${date}" role="checkbox" aria-checked="${on}"><i>${on ? icon('check') : ''}</i>${esc(s.name)}</button>`; }).join('')}<button class="edit" data-act="supps" aria-label="Edit supplements">${icon('edit')}</button></div>`;
}
A.supptick = async (d) => { await X.toggle(d.date, d.id, d.date === today() ? F.nowMin() : 540); if (ui.stack.length) renderLayer(); else render(); };
export function sheetSupps() {
  const act = X.active(), off = S.data.supps.filter((s) => s.off);
  const rowOf = (s) => `<div class="ffood ${s.off ? 'dim' : ''}"><button class="fmain" data-act="suppopen" data-id="${s.id}"><span><b>${esc(s.name)}</b><small>${esc([s.dose, s.days?.length ? s.days.map((i) => C.parseIso(C.addDays('2026-01-04', i)).toLocaleDateString(undefined, { weekday: 'short' })).join(', ') : 'every day', ...gives(s.n).slice(0, 2)].filter(Boolean).join(' · '))}</small></span></button></div>`;
  return `${sheetHead('Supplements')}<div class="scroll flogger">${act.map(rowOf).join('') || '<p class="muted center fhint">Add what you take now. Each one gets a tick on the day, and what\'s in it counts toward that day\'s nutrients.</p>'}
    <button class="wide" data-act="suppnew">Add a supplement</button>${off.length ? `<h2>Stopped</h2>${off.map(rowOf).join('')}` : ''}</div>`;
}
A.supps = () => push({ type: 'supps' });
A.suppnew = () => push({ type: 'supp', d: { name: '', dose: '', days: [], n: {} } });
A.suppopen = (d) => { const s = structuredClone(S.get('supps', d.id)); s.n = Object.fromEntries(Object.entries(s.n).filter(([, v]) => v).map(([k, v]) => [k, String(v)])); push({ type: 'supp', d: s, all: SUPP.slice(3).some(([k]) => s.n[k]) }); };
export function sheetSupp(st) {
  const d = st.d;
  const f = ([k, l]) => `<div><label class="lab" for="sp-${k}">${l}</label><input id="sp-${k}" data-fin="supp" data-f="${k}" inputmode="decimal" value="${esc(d.n[k] || '')}" placeholder="0"></div>`;
  const pairs = (l) => { const o = []; for (let i = 0; i < l.length; i += 2) o.push(`<div class="row2">${f(l[i])}${l[i + 1] ? f(l[i + 1]) : '<div></div>'}</div>`); return o.join(''); };
  return `${sheetHead(d.id ? 'Supplement' : 'New supplement')}<div class="scroll form">
    <label class="lab" for="sp-name">Name</label><input id="sp-name" data-fin="suppt" data-f="name" value="${esc(d.name)}">
    <label class="lab" for="sp-dose">Dose (optional)</label><input id="sp-dose" data-fin="suppt" data-f="dose" value="${esc(d.dose || '')}" placeholder="e.g. 1 scoop, 2 capsules">
    <label class="lab">Days</label><div class="fdays">${DAYS.map((l, i) => `<button class="${!d.days.length || d.days.includes(i) ? 'on' : ''}" data-act="suppday" data-v="${i}" aria-label="${C.parseIso(C.addDays('2026-01-04', i)).toLocaleDateString(undefined, { weekday: 'long' })}">${l}</button>`).join('')}</div>
    <h2>What's in one dose</h2>${pairs(SUPP.slice(0, 2))}
    <details class="acc" ${st.all ? 'open' : ''}><summary><b>Macros, vitamins and minerals</b><span class="muted small">Copy them from the label</span></summary><div class="accbody">${pairs(SUPP.slice(2))}</div></details>
    ${d.id ? `<div class="btns"><button data-act="suppoff">${d.off ? 'Taking it again' : 'Stopped taking it'}</button><button class="danger" data-act="suppdel">Delete</button></div><p class="muted small">Days you already ticked keep what they had.</p>` : ''}</div>
    <div class="ffoot"><button class="primary" data-act="suppsave">Save</button></div>`;
}
A.suppday = (d) => { const x = top().d, i = Number(d.v), all = [0, 1, 2, 3, 4, 5, 6]; const on = x.days.length ? x.days : all; const next = on.includes(i) ? on.filter((y) => y !== i) : [...on, i].sort(); if (!next.length) return toast('Pick at least one day'); x.days = next.length === 7 ? [] : next; renderLayer(); };
const suppRec = (d) => ({ ...d, name: d.name.trim(), dose: (d.dose || '').trim(), n: { ...F.zero(), ...Object.fromEntries(Object.entries(d.n).map(([k, v]) => [k, dec(v)])) } });
A.suppsave = async () => {
  const d = top().d;
  if (!d.name.trim()) return toast('Give it a name');
  await S.put('supps', { ...suppRec(d), id: d.id || S.uid(), order: d.order || Date.now() });
  pop(); toast('Saved');
};
A.suppoff = async () => { const d = top().d; if (!d.name.trim()) return toast('Give it a name'); await S.put('supps', { ...suppRec(d), off: !d.off }); pop(); };
A.suppdel = async () => { if (await confirmBox('Delete this supplement? Days you ticked it stay as they are.', 'Delete', true)) { await S.del('supps', top().d.id); pop(); } };

// ---------------------------------------------------------------- caffeine
export function sheetCaffeine(st) {
  const list = X.caffeineOn(st.date), mg = list.reduce((a, x) => a + x.mg, 0), s = S.settings;
  const bed = /^(\d+):(\d+)/.exec(s.bedtime || '23:00'), bm = Number(bed[1]) * 60 + Number(bed[2]), at = bm < 720 ? bm + 1440 : bm;
  st.drinks = X.drinks();
  const by = s.cafBy ? Number(s.cafBy.slice(0, 2)) * 60 + Number(s.cafBy.slice(3, 5)) : null;
  const days = Array.from({ length: 7 }, (_, i) => C.addDays(st.date, i - 6)), tot = days.map((d) => X.caffeineOn(d).reduce((a, x) => a + x.mg, 0)), max = Math.max(...tot, s.cafLimit || 0, 1);
  return `${sheetHead('Caffeine')}<div class="scroll form">
    <div class="ftwo"><div class="fbig"><span class="flab">${esc(dateLabel(st.date))}</span><b>${r0(mg)}<small>mg${s.cafLimit ? ` of ${s.cafLimit}` : ''}</small></b></div><div class="fbig"><span class="flab">Still in you at ${clockName(bm)}</span><b>${r0(X.caffeineLeft(st.date, at))}<small>mg</small></b></div></div>
    ${s.cafLimit && mg > s.cafLimit ? `<p class="small fwarn">${r0(mg - s.cafLimit)} mg over your limit.</p>` : ''}
    <h2>Log one</h2><div class="fdrinks">${st.drinks.map((f, i) => { const a = F.usualAmount(f), n = F.nutrition({ food: f, ...a }); return `<button data-act="cafadd" data-i="${i}"><span>${esc(f.name)}</span><b>${r0(n.caf)}<small> mg</small></b><small>${esc(F.amountText({ food: f, ...a }))}</small></button>`; }).join('')}</div>
    <div class="fcaf"><input id="cf-name" placeholder="Something else" aria-label="Name"><input id="cf-mg" inputmode="numeric" placeholder="mg" aria-label="Caffeine in mg"><button data-act="cafown">Log</button></div>
    ${list.length ? `<h2>Logged</h2>${list.map((x) => `<${x.id ? `button data-act="foodedit1" data-id="${x.id}"` : 'div'} class="fcrow"><span>${clockName(x.min)}</span><b>${esc(x.name)}</b><em class="${by != null && x.min > by ? 'late' : ''}">${r0(x.mg)} mg${by != null && x.min > by ? ', late' : ''}</em></${x.id ? 'button' : 'div'}>`).join('')}` : ''}
    <h2>Last seven days</h2><div class="fweek tall">${days.map((d, i) => `<div class="${d === st.date ? 'on' : ''}"><small>${tot[i] ? r0(tot[i]) : '–'}</small><i>${tot[i] ? `<b style="height:${(tot[i] / max) * 100}%"></b>` : ''}${s.cafLimit ? `<em style="bottom:${(s.cafLimit / max) * 100}%"></em>` : ''}</i><span>${C.parseIso(d).toLocaleDateString(undefined, { weekday: 'narrow' })}</span></div>`).join('')}</div>
    <div class="row3"><div><label class="lab" for="cf-l">Daily limit (mg)</label><input id="cf-l" data-chg="caflimit" inputmode="numeric" value="${s.cafLimit || ''}" placeholder="none"></div><div><label class="lab" for="cf-b">None after</label><input id="cf-b" type="time" data-chg="cafby" value="${s.cafBy || ''}"></div><div><label class="lab" for="cf-t">Bedtime</label><input id="cf-t" type="time" data-chg="cafbed" value="${s.bedtime || '23:00'}"></div></div>
    <p class="muted small">Counts food, drinks and supplements you've logged. "Still in you" assumes half is gone every ${X.HALF_LIFE_H} hours, which varies a lot between people.</p></div>`;
}
A.caffeine = () => push({ type: 'caffeine', date: ui.food.date });
const cafLog = async (food, a) => {
  const st = top(), rows = await F.log([{ food, ...a }], st.date, F.nowMin());
  renderLayer();
  toastAction(`Logged ${food.name}`, 'Undo', async () => { await F.remove(rows.map((r) => r.id)); if (ui.stack.length) renderLayer(); else render(); });
};
A.cafadd = (d) => { const f = top().drinks[d.i]; return cafLog(f, F.usualAmount(f)); };
A.cafown = () => { const mg = dec($('#cf-mg').value); if (!mg) return toast('How many mg?'); return cafLog(X.drink($('#cf-name').value.trim() || 'Caffeine', mg), { qty: 1, u: 'serving' }); };
A.caflimit = async (d) => { await S.saveSettings({ cafLimit: Math.round(dec(d.value)) }); renderLayer(); };
A.cafby = async (d) => { await S.saveSettings({ cafBy: d.value }); renderLayer(); };
A.cafbed = async (d) => { if (d.value) await S.saveSettings({ bedtime: d.value }); renderLayer(); };

// ---------------------------------------------------------------- everything in the day
export function sheetNutrients(st) {
  const food = F.sum(F.onDay(st.date)), all = F.dayTotal(st.date);
  const line = (k, l, u, dv, max) => {
    const v = all[k], sup = v - food[k], pc = dv ? (v / dv) * 100 : 0;
    return `<div class="fnr"><span>${l}</span><b>${C.num(v, v < 10 ? 1 : 0)} ${u}</b><em>${dv ? `${r0(pc)}%${max ? ' of max' : ''}` : ''}</em>${dv ? `<i><s style="width:${Math.min(100, (food[k] / dv) * 100)}%"></s><s class="sup" style="width:${Math.max(0, Math.min(100, pc) - Math.min(100, (food[k] / dv) * 100))}%"></s></i>` : ''}${sup > 0.05 ? `<small>${C.num(sup, sup < 10 ? 1 : 0)} from supplements</small>` : ''}</div>`;
  };
  return `${sheetHead('Nutrients')}<div class="scroll"><p class="muted small">${esc(dateLabel(st.date))}. Percentages are of the FDA's Daily Values. Brand foods and quick adds often don't list vitamins and minerals, so treat these as at least this much.</p>
    ${line('fi', 'Fibre', 'g', 28)}${line('su', 'Sugar', 'g', 0)}${line('sf', 'Saturated fat', 'g', 20, true)}${line('na', 'Sodium', 'mg', 2300, true)}${F.MICROS.map(([k, l, u, dv]) => line(k, l, u, dv)).join('')}</div>`;
}
A.nutrients = () => push({ type: 'nutrients', date: ui.food.date });

// ---- typing
document.addEventListener('input', (ev) => {
  const el = ev.target, k = el.dataset?.fin, st = top();
  if (!k || !st) return;
  if (k === 'gen') { if (el.dataset.f === 'age') S.saveSettings({ age: Math.round(dec(el.value)) }); else st.d[el.dataset.f] = el.value; const o = $('#fg-out'); if (o) o.innerHTML = genOut(st); }
  if (k === 'suppt') st.d[el.dataset.f] = el.value;
  if (k === 'supp') st.d.n[el.dataset.f] = el.value;
});

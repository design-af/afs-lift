// AFS Lift UI: planning the day's food. Filling the day from staples, supplements,
// caffeine and the full nutrient list. Maths in src/foodplan.js and src/supps.js.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as F from '../food.js';
import * as L from '../foodplan.js';
import * as X from '../supps.js';
import { A, top, ui } from './state.js';
import { $, confirmBox, dateLabel, esc, icon, modal, pop, push, render, renderLayer, sheetHead, toast, toastAction, today } from './core.js';
import { clockName, dec, picksOn, plateAdd, plateNow, setPicks, usePlate } from './food.js';

const r0 = (v) => C.num(v, 0);
const chips = (act, list, on) => `<div class="chips">${list.map(([v, l]) => `<button class="chip ${String(v) === String(on) ? 'on' : ''}" data-act="${act}" data-v="${v}">${l}</button>`).join('')}</div>`;

// ---------------------------------------------------------------- fill the day: foods you want first, staples around them
const kp = (n) => [n.kcal != null ? `${r0(n.kcal)} kcal` : '', n.p != null ? `${r0(n.p)} g protein` : ''].filter(Boolean).join(' and ');
const pickRow = (e, i) => {
  const n = F.nutrition(e), x = L.servingsOf(e), name = esc(F.nameOf(e.food)), last = x <= 0.5;
  return `<div class="ffood fpick"><button class="fmain" data-act="pickopen" data-i="${i}"><span><b>${name}</b><small>${esc(F.amountText(e))} · ${r0(n.kcal)} kcal · ${r0(n.p)} P</small></span></button>
    <div class="fserv"><button data-act="pickstep" data-i="${i}" data-d="-1" aria-label="${last ? `Remove ${name}` : `Fewer servings of ${name}`}">${last ? icon('x') : '−'}</button><span><b>${C.num(x, 2)}</b><small>serving${x === 1 ? '' : 's'}</small></span><button data-act="pickstep" data-i="${i}" data-d="1" aria-label="More servings of ${name}">+</button></div></div>`;
};
// foods you've had or starred that aren't staples: what you might be in the mood for
function moods(taken) {
  const seen = new Set(taken);
  return [...F.usuals(F.nowMin()), ...S.data.foods.filter((f) => f.fav).map(F.asFood), ...F.latest(40)].filter((f) => { const k = F.keyOf(f); return f.ref && !f.ref.startsWith('caf:') && !seen.has(k) && !S.get('foods', f.ref)?.stock && seen.add(k); }).map((food) => ({ food }));
}
// worked out once for each set of picks: what to add next, and ways to finish the day in one go
function work(st, picks) {
  const key = `${S.changed()}|${JSON.stringify([picks, plateNow()].map((l) => l.map((e) => [F.keyOf(e.food), e.qty, e.u])))}`;
  if (st.key === key) return st;
  const { rem, plans } = L.around(st.date, picks, plateNow()), taken = picks.map((e) => F.keyOf(e.food));
  const stock = L.available(st.date, [...plateNow(), ...picks]).filter((s) => !taken.includes(F.keyOf(s.food)));
  return Object.assign(st, { key, rem, plans, staple: L.next(stock, rem), mood: L.next(moods(taken), rem, { min: F.nowMin(), asIs: true }).slice(0, 3) });
}
export function sheetFoodFill(st) {
  const picks = picksOn(st.date), { rem, plans, staple, mood } = work(st, picks);
  if (!rem) return `${sheetHead('Fill my day')}<div class="scroll"><p class="muted center fhint">Start a nutrition program or set targets first, so there's something to fill.</p><button class="wide" data-act="npnew">Start a program</button><button class="wide" data-act="foodtargets">Set targets myself</button></div>`;
  const over = picks.length ? -(F.leftOn(st.date, [...F.planOn(st.date), ...plateNow(), ...picks])?.kcal ?? 0) : 0, t = F.targetOn(st.date), near = (k) => rem[k] != null && F.hit(k, t[k] - rem[k], t[k]);
  const full = rem.kcal != null ? rem.kcal < 50 || (near('kcal') && (rem.p == null || near('p'))) : !(rem.p > 5), short = rem.p >= 5 && !near('p') ? `, ${r0(rem.p)} g protein short` : '';
  const past = over >= 50 && !F.hit('kcal', t.kcal + over, t.kcal), lead = past ? `${r0(over)} kcal over${short}` : full ? `That's your ${rem.kcal != null ? 'calories' : 'protein'} for the day${over >= 1 ? `, ${r0(over)} over` : ''}${short}` : rem.kcal != null && rem.p != null && near('p') ? `${r0(rem.kcal)} kcal to go, protein done` : `${kp(rem)} to go`;
  const row = (from) => (e, i) => { const n = F.nutrition(e), name = esc(F.nameOf(e.food)); return `<div class="ffood"><button class="fmain" data-act="nextadd" data-from="${from}" data-i="${i}"><span><b>${name}</b><small>${esc(F.amountText(e))}</small></span><span class="fnum"><b>${r0(n.kcal)}</b><small>${r0(n.p)} P</small></span></button><button class="fplus" data-act="nextadd" data-from="${from}" data-i="${i}" aria-label="Add ${name}">${icon('plus')}</button></div>`; };
  const none = !L.staples().length ? '<p class="muted small">Staples are foods you keep around. Add some and the ones that fit show up here.</p><button class="wide" data-act="stapleadd">Add a staple</button>' : staple.length ? '' : '<p class="muted small">None of your other staples fit what\'s left.</p>';
  const ways = plans.map((p, i) => `<div class="ffood fway"><button class="fmain" data-act="fillrest" data-i="${i}"><span><b>${p.items.map((e) => esc(F.nameOf(e.food))).join(', ')}</b></span><span class="fnum"><b>${r0(p.n.kcal)}</b><small>${r0(p.n.p)} P</small></span></button><button class="fplus" data-act="fillrest" data-i="${i}" aria-label="Add all ${p.items.length}">${icon('plus')}</button></div>`).join('');
  return `${sheetHead('Fill my day', '<button class="chip ghost" data-act="staples">Staples</button>')}<div class="scroll flogger">
    <p class="flead ${past ? 'fwarn' : ''}">${lead}</p>${picks.map(pickRow).join('')}
    <h2>${picks.length ? 'Something else I\'m in the mood for' : 'I\'m in the mood for'}</h2><button class="wide" data-act="pickadd">Search foods</button>${mood.map(row('mood')).join('')}
    ${full ? '' : `<h2>From my staples</h2>${staple.slice(0, st.more ? 99 : 4).map(row('staple')).join('')}${staple.length > 4 && !st.more ? '<button class="link fmore" data-act="nextmore">Show more</button>' : ''}${none}`}
    ${ways ? `<h2>${picks.length ? 'Or finish the day with' : 'Or fill it all with'}</h2>${ways}` : ''}</div>
    ${picks.length ? `<div class="ffoot"><button class="primary" data-act="fillpick">Plan ${picks.length === 1 ? 'this food' : `these ${picks.length}`}</button></div>` : ''}`;
}
// each one you add leaves less to fill, so the next suggestions are worked out again
A.nextadd = (d) => { const st = top(); setPicks(st.date, [...picksOn(st.date), st[d.from][d.i]]); renderLayer(); };
A.nextmore = () => { top().more = true; renderLayer(); };
A.fillrest = (d) => { const st = top(), was = picksOn(st.date), l = st.plans[d.i].items; setPicks(st.date, l.reduce((a, e) => L.pickAdd(a, e.food, e), was)); renderLayer(); toastAction(`Added ${l.length} food${l.length === 1 ? '' : 's'}`, 'Undo', () => { setPicks(st.date, was); if (ui.stack.length) renderLayer(); }); };
A.foodfill = () => { usePlate('plan'); push({ type: 'foodfill', date: ui.food.date < today() ? today() : ui.food.date }); };
A.pickadd = () => { const { date } = top(); push({ type: 'foodadd', picks: true, plan: true, tab: 'search', q: '', date, min: F.nowMin(), lib: 'fav', quick: {}, text: '' }); };
A.pickstep = (d) => {
  const { date } = top(), list = picksOn(date), e = list[d.i], x = L.servingsOf(e), next = Number(d.d) > 0 ? Math.floor(x * 2 + 1.001) / 2 : Math.ceil(x * 2 - 1.001) / 2;
  if (next > 0) { setPicks(date, list.map((y, i) => (i === Number(d.i) ? L.servings(y, next) : y))); return renderLayer(); }
  dropPick(date, Number(d.i));
};
const dropPick = (date, i) => { const was = picksOn(date); setPicks(date, was.filter((_, j) => j !== i)); renderLayer(); toastAction(`Removed ${F.nameOf(was[i].food)}`, 'Undo', () => { setPicks(date, was); if (ui.stack.length) renderLayer(); }); };
A.pickopen = (d) => { const { date } = top(), e = picksOn(date)[d.i]; push({ type: 'fooditem', mode: 'pick', i: Number(d.i), date, food: e.food, qty: String(e.qty), u: e.u }); };
A.pickgone = () => { const { date, i } = top(); pop(); dropPick(date, i); };
A.fillpick = () => {
  const st = top();
  for (const it of picksOn(st.date)) plateAdd(it.food, it);
  setPicks(st.date, []);
  pop();
  ui.food.date = st.date;
  A.foodadd({ plan: 1 }); A.foodplate();
};

export function sheetStaples() {
  const list = L.staples();
  return `${sheetHead('Staples')}<div class="scroll flogger">
    ${list.length ? '<p class="muted small">Untick what you\'ve run out of. Tap a food to change its portion.</p>' : '<p class="muted center fhint">Foods you usually have at home, each with the portion you\'d normally eat.</p>'}
    ${list.map((f) => `<div class="ffood ${f.stock.out ? 'dim' : ''}"><button class="fck" data-act="stapleout" data-id="${esc(f.id)}" role="checkbox" aria-checked="${!f.stock.out}" aria-label="${esc(f.name)} on hand">${f.stock.out ? '' : icon('check')}</button><button class="fmain" data-act="stapleopen" data-id="${esc(f.id)}"><span><b>${esc(F.nameOf(f))}</b><small>${esc(F.amountText({ food: F.asFood(f), ...f.stock }))}, up to ${C.num(f.stock.max, 1)} a day</small></span></button></div>`).join('')}
    <button class="wide" data-act="stapleadd">Add a staple</button></div>`;
}
A.staples = () => push({ type: 'staples' });
A.stapleadd = () => push({ type: 'foodadd', tab: 'search', q: '', date: ui.food.date, min: F.nowMin(), lib: 'fav', quick: {}, text: '', staple: true });
A.stapleout = async (d) => { const f = S.get('foods', d.id); await S.put('foods', { ...f, stock: { ...f.stock, out: !f.stock.out } }); renderLayer(); };
A.stapleopen = (d) => { const f = S.get('foods', d.id); push({ type: 'staple', food: F.asFood(f), qty: String(f.stock.qty), u: f.stock.u, max: f.stock.max }); };
export function sheetStaple(st) {
  const us = F.unitsOf(st.food);
  return `${sheetHead('Staple')}<div class="scroll form"><h3 class="fname">${esc(F.nameOf(st.food))}</h3>
    <label class="lab">One portion</label><div class="famt"><input data-fin="qty" inputmode="decimal" value="${esc(st.qty)}" aria-label="Amount"><select data-chg="fiunit" aria-label="Unit">${us.map((x) => `<option value="${esc(x.u)}" ${x.u === st.u ? 'selected' : ''}>${esc(x.u)}</option>`).join('')}</select></div>
    <label class="lab">Most portions in a day</label>${chips('staplemax', [1, 2, 3, 4, 5].map((n) => [n, n]), st.max)}
    <button class="danger wide" data-act="staplegone">Take off my staples</button></div><div class="ffoot"><button class="primary" data-act="staplesave">Save</button></div>`;
}
A.staplemax = (d) => { top().max = Number(d.v); renderLayer(); };
A.staplesave = async () => { const st = top(), qty = dec(st.qty); if (!(qty > 0)) return toast('Enter a portion'); await L.setStaple(st.food, { qty, u: st.u, max: st.max }); pop(); toast('Saved'); };
A.staplegone = async () => { await L.setStaple(top().food, null); pop(); toast('Removed from staples'); };

// ---------------------------------------------------------------- supplements
const SUPP = [['caf', 'Caffeine (mg)'], ['kcal', 'Calories'], ['p', 'Protein (g)'], ['c', 'Carbs (g)'], ['f', 'Fat (g)'], ['fi', 'Fiber (g)'], ['na', 'Sodium (mg)'], ...F.MICROS.slice(1).map(([k, l, u]) => [k, `${l} (${u})`])];
const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const gives = (n) => SUPP.filter(([k]) => n?.[k] > 0).map(([k, l]) => { const m = /^(.*) \((.*)\)$/.exec(l); return `${m ? m[1] : l} ${C.num(n[k], 1)}${m ? ` ${m[2]}` : ''}`; });
// the box in the macros card: one tap logs every daily that isn't logged yet, now, each as its own entry in the log
export function dailyBox(date) {
  const list = X.dailiesOn(date), k = list.filter((s) => X.taken(date, s.id)).length, all = list.length > 0 && k === list.length;
  if (!list.length) return `<button class="fbox" data-act="${S.data.supps.length ? 'supps' : 'suppnew'}" aria-label="Daily supplements: none${S.data.supps.length ? ' due' : ', add one'}"><span>Daily</span><b>${S.data.supps.length ? 'none' : 'Add'}</b></button>`;
  return `<button class="fbox daily ${all ? 'done' : ''}" data-act="suppsall" data-date="${date}" aria-label="${all ? 'Daily supplements logged' : `Log your daily supplements, ${k} of ${list.length} logged`}"><span>Daily</span><b>${all ? icon('check') : ''}${k}/${list.length}</b></button>`;
}
const redraw = () => { if (ui.stack.length) renderLayer(); else render(); };
const names = (l) => (l.length > 2 ? `${l.length} supplements` : l.map(X.shortOf).join(' and '));
A.suppsall = async (d) => {
  if (d.date > today()) return toast('You can log these on the day');
  const list = X.dailiesOn(d.date).filter((s) => !X.taken(d.date, s.id)), now = d.date === today();
  // on a day gone by, the time you'd normally take each
  const undo = await X.takeAll(d.date, now ? F.nowMin() : (s) => s.at ?? 540);
  if (!undo) return toast('Already logged. Tap one in the log to remove or move it');
  redraw(); toastAction(`Logged ${names(list)}`, 'Undo', async () => { await undo(); redraw(); });
};
// under the log: the ones taken now and then, and changing any of them
export const suppsBtn = () => `<button data-act="supps">${icon('pill')}<span>Supplements${X.active().some((s) => s.per100) ? '<small>One needs its dose</small>' : ''}</span></button>`;
A.supptick = async (d) => {
  const date = ui.food.date, s = S.get('supps', d.id);
  if (date > today()) return toast('You can log this on the day');
  if (X.taken(date, d.id)) return toast('Already logged. Tap it in the log to remove or move it');
  await X.toggle(date, d.id, date === today() ? F.nowMin() : 540);
  redraw();
  toastAction(`Logged ${X.shortOf(s)}`, 'Undo', async () => { if (X.taken(date, d.id)) await X.toggle(date, d.id); redraw(); });
};
const kind = (some, act, id = '') => `<div class="plseg suppseg">${[['', 'Daily'], ['1', 'Sometimes']].map(([v, l]) => `<button class="${!!v === !!some ? 'on' : ''}" aria-pressed="${!!v === !!some}" data-act="${act}" data-id="${id}" data-v="${v}">${l}</button>`).join('')}</div>`;
A.suppkind = async (d) => { await X.setSome(d.id, !!d.v); renderLayer(); };
A.suppsome = (d) => { top().d.some = !!d.v; renderLayer(); };
A.suppadds = (d) => { top().some = !!d.v; renderLayer(); };
export function sheetSupps() {
  const act = X.active(), off = S.data.supps.filter((s) => s.off);
  const at = (s) => X.taken(ui.food.date, s.id)?.min;
  const rowOf = (s) => `<div class="ffood ${s.off ? 'dim' : ''}"><button class="fmain" data-act="suppopen" data-id="${s.id}"><span><b>${esc(X.shortOf(s))}</b><small>${s.per100 ? 'Needs its dose · ' : ''}${esc([X.shortOf(s) === s.name ? '' : s.name, s.brand, s.dose, !s.some && s.at != null ? clockName(s.at) : '', s.some ? '' : s.days?.length ? s.days.map((i) => C.parseIso(C.addDays('2026-01-04', i)).toLocaleDateString(undefined, { weekday: 'short' })).join(', ') : 'every day', ...gives(s.n).slice(0, 2)].filter(Boolean).join(' · '))}</small></span></button>${s.off ? '' : kind(s.some, 'suppkind', s.id)}${s.some && !s.off ? `<button class="supplog ${at(s) != null ? 'on' : ''}" data-act="supptick" data-id="${s.id}" aria-label="${at(s) != null ? 'Logged' : 'Log'} ${esc(X.shortOf(s))}">${at(s) != null ? icon('check') : 'Log'}</button>` : ''}</div>`;
  const daily = act.filter((s) => !s.some), some = act.filter((s) => s.some);
  const part = (title, about, l, none) => `<h2>${title}</h2><p class="muted small">${about}</p>${l.map(rowOf).join('') || `<p class="muted small">${none}</p>`}`;
  return `${sheetHead('Supplements')}<div class="scroll flogger">${act.length ? part('Sometimes', `Logged only when you take one. Log puts it on ${ui.food.date === today() ? 'today, at this time' : dateLabel(ui.food.date)}.`, some, 'None yet. Switch one over with its Sometimes button.') + part('Daily', 'All logged together with the Daily button, here and on the widget.', daily, 'None yet.') : '<p class="muted center fhint">Add what you take now. One tap a day logs the lot, and what\'s in them counts toward that day\'s nutrients.</p>'}
    <button class="wide" data-act="suppnew">Add a supplement</button>${off.length ? `<h2>Stopped</h2>${off.map(rowOf).join('')}` : ''}</div>`;
}
A.supps = () => push({ type: 'supps' });
A.suppnew = () => push({ type: 'foodadd', supp: true, tab: 'search', q: '', date: ui.food.date, min: F.nowMin(), lib: 'fav', quick: {}, text: '' });
A.suppown = () => { const it = top(), st = it.from || it; if (it.from) pop(); push({ type: 'supp', d: { name: it.food?.name || st.q?.trim() || '', brand: it.food?.brand || '', dose: '', days: [], at: null, n: {}, some: !!st.some } }); };
A.suppopen = (d) => { const s = structuredClone(S.get('supps', d.id)); s.n = Object.fromEntries(Object.entries(s.n).filter(([, v]) => v).map(([k, v]) => [k, String(v)])); push({ type: 'supp', d: s, all: SUPP.slice(3).some(([k]) => s.n[k]) }); };
export function sheetSupp(st) {
  const d = st.d;
  const f = ([k, l]) => `<div><label class="lab" for="sp-${k}">${l}</label><input id="sp-${k}" data-fin="supp" data-f="${k}" inputmode="decimal" value="${esc(d.n[k] || '')}" placeholder="0"></div>`;
  const pairs = (l) => { const o = []; for (let i = 0; i < l.length; i += 2) o.push(`<div class="row2">${f(l[i])}${l[i + 1] ? f(l[i + 1]) : '<div></div>'}</div>`); return o.join(''); };
  return `${sheetHead(d.id ? 'Supplement' : 'New supplement')}<div class="scroll form">
    <label class="lab" for="sp-name">Name</label><input id="sp-name" data-fin="suppt" data-f="name" value="${esc(d.name)}">
    <label class="lab" for="sp-short">Short name (optional)</label><input id="sp-short" data-fin="suppt" data-f="short" maxlength="30" value="${esc(d.short || '')}" placeholder="e.g. Multi. Shown on the day">
    ${d.per100 ? `<div class="card"><b>Set the dose</b><p class="muted small">This was saved with the numbers for 100 g, so it isn't counted yet.</p><label class="lab" for="sp-cal">Calories in one dose, from the label</label><input id="sp-cal" data-fin="suppt" data-f="cal" inputmode="decimal" value="${esc(d.cal || '')}" placeholder="e.g. 15"></div>` : ''}
    <label class="lab" for="sp-dose">Dose (optional)</label><input id="sp-dose" data-fin="suppt" data-f="dose" value="${esc(d.dose || '')}" placeholder="e.g. 1 scoop, 2 capsules">
    <label class="lab">How you take it</label>${kind(d.some, 'suppsome')}
    ${d.some ? '<p class="muted small">Stays out of the Daily button. Log it from Supplements, under the day\'s log, when you take it.</p>' : `<label class="lab" for="sp-at">Time (optional)</label><div class="frowin"><input id="sp-at" type="time" data-chg="suppat" value="${d.at != null ? `${String(Math.floor(d.at / 60)).padStart(2, '0')}:${String(d.at % 60).padStart(2, '0')}` : ''}">${d.at != null ? '<button data-act="suppat" data-value="">Any time</button>' : ''}</div>
    <label class="lab">Days</label><div class="fdays">${DAYS.map((l, i) => `<button class="${!d.days.length || d.days.includes(i) ? 'on' : ''}" data-act="suppday" data-v="${i}" aria-label="${C.parseIso(C.addDays('2026-01-04', i)).toLocaleDateString(undefined, { weekday: 'long' })}">${l}</button>`).join('')}</div>`}
    <h2>What's in one dose</h2>${pairs(SUPP.slice(0, 2))}
    <details class="acc" ${st.all ? 'open' : ''}><summary><b>Macros, vitamins and minerals</b><span class="muted small">Copy them from the label</span></summary><div class="accbody">${pairs(SUPP.slice(2))}</div></details>
    ${d.id ? `<div class="btns"><button data-act="suppoff">${d.off ? 'Taking it again' : 'Stopped taking it'}</button><button class="danger" data-act="suppdel">Delete</button></div><p class="muted small">Days you already ticked keep what they had.</p>` : ''}</div>
    <div class="ffoot"><button class="primary" data-act="suppsave">Save</button></div>`;
}
A.suppat = (d) => { const m = /^(\d+):(\d+)/.exec(d.value || ''); top().d.at = m ? Number(m[1]) * 60 + Number(m[2]) : null; renderLayer(); };
A.suppday = (d) => { const x = top().d, i = Number(d.v), all = [0, 1, 2, 3, 4, 5, 6]; const on = x.days.length ? x.days : all; const next = on.includes(i) ? on.filter((y) => y !== i) : [...on, i].sort(); if (!next.length) return toast('Pick at least one day'); x.days = next.length === 7 ? [] : next; renderLayer(); };
const suppRec = ({ cal, some, ...d }) => ({ ...d, ...(some ? { some: true } : {}), name: d.name.trim(), short: (d.short || '').trim(), dose: (d.dose || '').trim(), n: { ...F.zero(), ...Object.fromEntries(Object.entries(d.n).map(([k, v]) => [k, dec(v)])) } });
A.suppsave = async () => {
  const d = top().d;
  if (!d.name.trim()) return toast('Give it a name');
  const rec = { ...suppRec(d), id: d.id || S.uid(), order: d.order || Date.now() };
  // numbers typed in by hand settle it too
  if (rec.per100 && Object.values(rec.n).some((v) => v > 0)) delete rec.per100;
  await S.put('supps', rec);
  if (rec.per100 && dec(d.cal) > 0 && rec.per100.kcal > 0) await X.setDose(rec.id, dec(d.cal));
  if (!d.id && ui.stack.at(-2)?.type === 'foodadd') ui.stack.pop(); // typed in from the search: done with both
  pop(); toast('Saved');
};
A.suppoff = async () => { const d = top().d; if (!d.name.trim()) return toast('Give it a name'); await S.put('supps', { ...suppRec(d), off: !d.off }); pop(); };
A.suppdel = async () => { if (await confirmBox('Delete this supplement? Days you ticked it stay as they are.', 'Delete', true)) { await S.del('supps', top().d.id); pop(); } };

// ---------------------------------------------------------------- caffeine
const CAFSAY = { ok: 'okay', near: 'borderline', over: 'too much' }, CAFDAY = { ...CAFSAY, near: 'upper limit' };
// the box in the macros card: the day's total, colored by whichever is worse, the day or bedtime
export function cafBox(date) {
  const list = date > today() ? X.planCaf(date) : X.caffeineOn(date), c = X.cafCheck(date, { list }), bad = [c.day, c.night].includes('over') ? 'over' : c.day === 'near' ? 'near' : c.night;
  const day = c.day === 'over' || (c.day === 'near' && c.night !== 'over'), say = !list.length ? 'none' : day ? CAFDAY[c.day] : CAFSAY[c.night];
  const more = say === 'none' || say === CAFSAY.ok ? '' : day ? `, ${r0(c.mg)} mg today` : `, ${r0(c.left)} mg left at bedtime`;
  return `<button class="fbox caf ${bad}" data-act="caffeine" aria-label="Caffeine: ${say}${more}"><span>Caffeine</span><b>${r0(c.mg)} mg</b></button>`;
}
// where you are on a line that turns into too much
function cafLine(label, v, state, okTo, badFrom, words = CAFSAY) {
  const max = Math.max(badFrom * 1.5, v * 1.08), x = (n) => `${((n / max) * 100).toFixed(1)}%`;
  return `<div class="cafl ${state}"><span>${label}</span><b>${r0(v)}<small> mg</small></b><em>${words[state]}</em>
    <i><s style="left:${x(okTo)};right:${(100 - (badFrom / max) * 100).toFixed(1)}%"></s><s class="bad" style="left:${x(badFrom)}"></s><u style="left:${x(v)}"></u></i>
    <p><span style="left:${x(okTo)}">${r0(okTo)}</span>${badFrom > okTo ? `<span style="left:${x(badFrom)}">${r0(badFrom)}</span>` : ''}</p></div>`;
}
// a time counted in minutes from today's midnight, with the day when it isn't today
const goneAt = (m) => { const at = Math.ceil(m / 5) * 5, d = Math.floor(at / 1440); return `${clockName(at % 1440)}${d === 1 ? ' tomorrow' : d > 1 ? ` ${C.parseIso(C.addDays(today(), d)).toLocaleDateString(undefined, { weekday: 'long' })}` : ''}`; };
// right now: what's in you, how much more is OK (with what's planned later counted), and when it's gone
function cafNow(st, c, list) {
  if (c.now == null) return '';
  const now = F.nowMin(), pl = X.planCaf(st.date).map((x) => ({ ...x, min: Math.max(x.min, now) })), l = X.cafLines();
  const room = X.cafCheck(st.date, { list: [...list, ...pl], now }).room, five = Math.floor((room || 0) / 5) * 5, mg = (v) => `${r0(v)}<small> mg</small>`;
  const [time, day] = c.gone ? goneAt(c.gone).split(/ (?=[A-Z][a-z]|tomorrow)/) : ['Already'];
  return `<div class="cafnow"><div><span>In you now</span><b>${mg(c.now)}</b></div><div class="${five ? '' : 'none'}"><span>OK to have now</span><b>${five ? `<small>up to </small>${mg(five)}` : 'No more'}</b></div><div><span>Gone by</span><b>${time.replace(/\s?([AP]M)$/, '<small> $1</small>')}</b>${day ? `<em>${day}</em>` : ''}</div></div>
    <p class="muted small cafkey">The amount OK now keeps today to ${r0(l.day)} mg and leaves ${r0(l.bed)} mg or less at ${clockName(c.bed % 1440)}${pl.length ? ', with what you\'ve planned counted' : ''}. Gone means under ${X.CAF_GONE} mg, about a cup of decaf.</p>`;
}
function cafSay(st, c, list) {
  const bed = clockName(c.bed % 1440), l = X.cafLines(), out = [];
  const toDay = l.day - c.mg, near = st.date === today() && c.day === 'near' && toDay >= 5, both = near && c.room >= toDay;
  if (near) out.push(`${r0(toDay)} mg more takes you to ${r0(l.day)}${both ? `, and you'd still be okay at ${bed}` : ''}. Past that is too much.`);
  if (c.room != null && c.room < 5) out.push(c.day === 'over' || l.day - c.mg < 5 ? 'You\'re at your limit for the day.' : `Any more now and you won't be okay at ${bed}.`);
  if (c.clear) out.push(`You're down to ${r0(l.bed)} mg around ${clockName(Math.round(c.clear / 5) * 5 % 1440)}.`);
  const now = F.nowMin(), pl = st.date === today() ? X.planCaf(st.date).map((x) => ({ ...x, min: Math.max(x.min, now) })) : [];
  if (pl.length) { const p = X.cafCheck(st.date, { list: [...list, ...pl], now }), mg = pl.reduce((a, x) => a + x.mg, 0); out.push(`With the ${r0(mg)} mg you've planned: ${r0(p.mg)} mg today, ${CAFDAY[p.day]}, and ${r0(p.left)} mg at bedtime, ${CAFSAY[p.night]}.${p.gone ? ` Gone by ${goneAt(p.gone)}.` : ''}`); }
  return out.map((t) => `<p class="cafsay">${t}</p>`).join('');
}
export function sheetCaffeine(st) {
  const s = S.settings, l = X.cafLines(), list = st.date > today() ? X.planCaf(st.date).map((x) => ({ ...x, name: 'Planned' })) : X.caffeineOn(st.date);
  const c = X.cafCheck(st.date, { list, now: st.date === today() ? F.nowMin() : null });
  st.drinks = X.drinks();
  const past = (f) => c.mg + F.nutrition({ food: f, ...F.usualAmount(f) }).caf > l.day;
  const by = s.cafBy ? Number(s.cafBy.slice(0, 2)) * 60 + Number(s.cafBy.slice(3, 5)) : null;
  const days = Array.from({ length: 7 }, (_, i) => C.addDays(st.date, i - 6)), tot = days.map((d) => X.caffeineOn(d).reduce((a, x) => a + x.mg, 0)), max = Math.max(...tot, l.day);
  const num = (id, act, label, v, ph) => `<div><label class="lab" for="${id}">${label}</label><input id="${id}" data-chg="${act}" inputmode="numeric" value="${v || ''}" placeholder="${ph}"></div>`;
  const time = (id, act, label, v) => `<div><label class="lab" for="${id}">${label}</label><input id="${id}" type="time" data-chg="${act}" value="${v}"></div>`;
  return `${sheetHead('Caffeine')}<div class="scroll form">
    <div class="card cafcard">${cafNow(st, c, list)}${cafLine(esc(dateLabel(st.date)), c.mg, c.day, l.dayNear, l.day, CAFDAY)}${cafLine(`Still in you at ${clockName(c.bed % 1440)}`, c.left, c.night, l.bed, l.bedMax)}${cafSay(st, c, list)}</div>
    <h2>Log one</h2>${st.date === today() && st.drinks.some(past) ? `<p class="muted small">Red ones would take you over ${r0(l.day)} mg today.</p>` : ''}<div class="fdrinks">${st.drinks.map((f, i) => { const a = F.usualAmount(f), n = F.nutrition({ food: f, ...a }); return `<button class="${st.date === today() && past(f) ? 'past' : ''}" data-act="cafadd" data-i="${i}"><span>${esc(F.nameOf(f))}</span><b>${r0(n.caf)}<small> mg</small></b><small>${esc(F.amountText({ food: f, ...a }))}</small></button>`; }).join('')}</div>
    <div class="fcaf"><input id="cf-name" placeholder="Something else" aria-label="Name"><input id="cf-mg" inputmode="numeric" placeholder="mg" aria-label="Caffeine in mg"><button data-act="cafown">Log</button></div>
    ${list.length ? `<h2>${st.date > today() ? 'Planned' : 'Logged'}</h2>${list.map((x) => `<${x.id ? `button data-act="foodedit1" data-id="${x.id}"` : 'div'} class="fcrow"><span>${clockName(x.min)}</span><b>${esc(x.name)}</b><em class="${by != null && x.min > by ? 'late' : ''}">${r0(x.mg)} mg${by != null && x.min > by ? ', late' : ''}</em></${x.id ? 'button' : 'div'}>`).join('')}` : ''}
    <h2>Last seven days</h2><div class="fweek tall">${days.map((d, i) => `<div class="${d === st.date ? 'on' : ''} ${tot[i] > l.day ? 'over' : ''}"><small>${tot[i] ? r0(tot[i]) : '–'}</small><i>${tot[i] ? `<b style="height:${(tot[i] / max) * 100}%"></b>` : ''}<em style="bottom:${(l.day / max) * 100}%"></em></i><span>${C.parseIso(d).toLocaleDateString(undefined, { weekday: 'narrow' })}</span></div>`).join('')}</div>
    <h2>Your lines</h2><div class="row2">${num('cf-l', 'caflimit', 'Too much in a day (mg)', s.cafLimit, 400)}${num('cf-o', 'cafokay', 'Okay at bedtime (mg)', s.cafBed, 50)}</div>
    <div class="row2">${time('cf-t', 'cafbed', 'Bedtime', s.bedtime || '23:00')}${time('cf-b', 'cafby', 'None after (optional)', s.cafBy || '')}</div>
    <p class="muted small">400 mg a day is the amount the FDA and Europe's food safety agency don't tie to harm in healthy adults. The bedtime line comes from a sleep trial: 100 mg four hours before bed made no difference, 400 mg twelve hours before did. At bedtime that's about 57 mg against 76, if half is gone every ${X.HALF_LIFE_H} hours. That speed varies a lot between people, so move the line if you sleep badly under it.</p></div>`;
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
A.cafokay = async (d) => { await S.saveSettings({ cafBed: Math.round(dec(d.value)) }); renderLayer(); };
A.cafby = async (d) => { await S.saveSettings({ cafBy: d.value }); renderLayer(); };
A.cafbed = async (d) => { if (d.value) await S.saveSettings({ bedtime: d.value }); renderLayer(); };

// ---------------------------------------------------------------- everything in the day
export function sheetNutrients(st) {
  const food = F.sum(F.onDay(st.date)), all = F.dayTotal(st.date);
  const line = (k, l, u, dv, max) => {
    const v = all[k], sup = v - food[k], pc = dv ? (v / dv) * 100 : 0;
    return `<div class="fnr"><span>${l}</span><b>${C.num(v, v < 10 ? 1 : 0)} ${u}</b><em>${dv ? `${r0(pc)}%${max ? ' of max' : ''}` : ''}</em>${dv ? `<i><s style="width:${Math.min(100, (food[k] / dv) * 100)}%"></s><s class="sup" style="width:${Math.max(0, Math.min(100, pc) - Math.min(100, (food[k] / dv) * 100))}%"></s></i>` : ''}${sup > 0.05 ? `<small>${C.num(sup, sup < 10 ? 1 : 0)} from supplements</small>` : ''}</div>`;
  };
  return `${sheetHead('Nutrients')}<div class="scroll"><p class="muted small">${esc(dateLabel(st.date))}. Percentages are of the FDA's Daily Values, and fiber is 14 g for every 1,000 kcal. Brand foods and quick adds often don't list vitamins and minerals, so treat these as at least this much.</p>
    ${line('fi', 'Fiber', 'g', F.fiberGoal(F.targetOn(st.date)?.kcal))}${line('su', 'Sugar', 'g', 0)}${line('sf', 'Saturated fat', 'g', 20, true)}${line('na', 'Sodium', 'mg', 2300, true)}${F.MICROS.map(([k, l, u, dv]) => line(k, l, u, dv)).join('')}</div>`;
}
A.nutrients = () => push({ type: 'nutrients', date: ui.food.date });

// ---- typing
document.addEventListener('input', (ev) => {
  const el = ev.target, k = el.dataset?.fin, st = top();
  if (!k || !st) return;
  if (k === 'suppt') st.d[el.dataset.f] = el.value;
  if (k === 'supp') st.d.n[el.dataset.f] = el.value;
});

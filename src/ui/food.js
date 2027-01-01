// AFS Lift UI: the Food tab. The day by the hour, the logger (plate, search, scan, quick add, library,
// describe), your own foods and recipes, and targets. The data and maths are in src/food.js.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as F from '../food.js';
import * as D from '../fooddb.js';
import { dosed } from '../labels.js';
import * as K from '../calories.js';
import * as L from '../foodplan.js';
import * as X from '../supps.js';
import { hcWorkoutStats, isNative, readText, scanBarcode } from '../native.js';
import { readLabel, SAMPLE } from '../labelread.js';
import { A, top, ui } from './state.js';
import { cafBox, dailyBox, suppsBtn } from './food-plan.js';
import { askBtn } from './food-ask.js';
import { dayClose, progStrip } from './food-prog.js';
import { weekStrip } from './food-week.js';
import * as N from '../foodprog.js';
import * as U from '../usda.js';
import * as T from '../fasting.js';
import { askFast, fastSpan, fastStrip, mayLog, openMin, outside } from './fasting.js';
import { $, confirmBox, dateLabel, esc, icon, modal, pop, push, render, renderLayer, sheetHead, toast, toastAction, today } from './core.js';

// targets as the form keeps them
export const targetForm = (t) => ({ kcal: t?.kcal || 0, p: t?.p || 0, c: t?.c || 0, f: t?.f || 0 });
const r0 = (v) => C.num(v, 0);
const hourName = (h) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' });
export const clockName = (m) => new Date(2000, 0, 1, Math.floor(m / 60), m % 60).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const toClock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const fromClock = (v) => { const m = /^(\d+):(\d+)/.exec(v || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : F.nowMin(); };
export const dec = (v) => { const x = parseFloat(String(v).replace(',', '.')); return Number.isFinite(x) && x >= 0 ? x : 0; };
const macros = (n) => `${r0(n.p)} P · ${r0(n.c)} C · ${r0(n.f)} F`;

// ---- state: the day on screen, what's selected, and the plate (kept if the app closes mid-meal)
// (today, worked out here because core.js, which imports this file, may not have finished loading)
const day0 = C.isoDate(new Date());
const st0 = (ui.food = { date: day0, day: day0, sel: new Set() });
const PLATE = 'afs-lift-plate';
// two plates: what you're eating now and what you're planning. `plate` is the one the logger is working on.
const plates = { log: [], plan: [] };
// the foods Fill my day is working around, for the day they were picked for
let picks = { date: '', items: [] };
let mode = 'log';
try { const p = JSON.parse(localStorage.getItem(PLATE) || '[]'), ok = (l) => (Array.isArray(l) ? l.filter((x) => x?.food?.n) : []); plates.log = ok(Array.isArray(p) ? p : p.log); plates.plan = ok(p.plan); if (p.picks?.date >= day0) picks = { date: p.picks.date, items: ok(p.picks.items).filter((x) => x.one?.qty > 0) }; } catch {}
let plate = plates.log;
const savePlate = () => { plates[mode] = plate; try { localStorage.setItem(PLATE, JSON.stringify({ ...plates, picks })); } catch {} };
export const usePlate = (m) => { mode = m; plate = plates[m]; };
export const plateNow = () => plate;
// takes off what `tag` put there before and adds these instead
export const plateSwap = (tag, items) => { plate = [...plate.filter((x) => x.ask !== tag), ...items.map((it) => ({ food: F.bare(it.food), qty: it.qty, u: it.u, ask: tag }))]; savePlate(); };
export const plateAdd = (food, amt) => { plate.push({ food: F.bare(food), qty: amt.qty, u: amt.u }); savePlate(); };

export const picksOn = (date) => (picks.date === date ? picks.items : []);
export const setPicks = (date, items) => { picks = { date, items }; savePlate(); };
const fixAll = (fix) => { plate = plate.map(fix); picks.items = picks.items.map((e) => { const x = fix(e); return x === e ? e : L.pick(x.food, x); }); savePlate(); };

// ---------------------------------------------------------------- the day
const bar = (v, t, plan = 0) => { const a = t > 0 ? Math.min(100, (v / t) * 100) : 0; return `<div class="fbar"><i style="width:${a}%"></i>${plan > 0 && t > 0 ? `<i class="plan" style="width:${Math.min(100 - a, (plan / t) * 100)}%"></i>` : ''}</div>`; };
// one of the five: what's still to go, a bar (eaten, then planned), and the numbers behind it
function need(k, label, v, t, { spare = 0, plan = 0, floor = false, ahead = false } = {}) {
  if (!t) return `<div class="fm"><span>${label}</span><b>${r0(ahead ? plan : v)}</b><small>${ahead ? 'planned' : k === 'kcal' ? 'eaten' : 'g eaten'}</small></div>`;
  let left = Math.round(t) - Math.round(v) - (ahead ? Math.round(plan) : 0), sub = `${r0(ahead ? plan : v)}/${r0(t)}`, top = t;
  if (spare > 0 && left < 0 && -left <= spare) { left += spare; top = t + spare; sub = 'of buffer'; }
  // within 5% is there (the numbers under it still say where you are); in the buffer, what's left of it shows
  const met = top === t && F.hit(k, v + (ahead ? plan : 0), t), over = left < 0 && !floor && !met, done = met || left <= 0;
  return `<div class="fm ${over ? 'over' : done ? 'met' : ''}"><span>${label}</span><b>${over ? `+${r0(-left)}` : done ? icon('check') : r0(left)}</b>${bar(v, top, plan)}<small>${sub}</small></div>`;
}
// what the day comes to once the plan is eaten: calories on one line, the macros spread out under it, 0 when met.
// Carbs and fat share their calories, so past one's target is over only once those are used up
function planEnd(t, n, pl) {
  const all = Object.fromEntries(F.NUTS.map((k) => [k, n[k] + pl[k]])), pool = F.poolOf(t, all), m = pool?.kcal > 0 ? F.moved(t, all) : t;
  const gap = (k) => { const d = Math.round(m[k]) - Math.round(all[k]); return d > 0 && pool?.kcal <= 0 && 'cf'.includes(k) ? 0 : d; };
  const macros = [['p', 'P'], ['c', 'C'], ['f', 'F']].filter(([k]) => t[k]).map(([k, l]) => `<span><b>${r0(Math.abs(gap(k)))}</b> ${l}${gap(k) < 0 ? ' over' : ''}</span>`).join('');
  return `<span class="fplanend">With the plan:${t.kcal ? ` <b>${r0(Math.abs(gap('kcal')))} kcal ${gap('kcal') < 0 ? 'over' : 'left'}</b>` : ''}</span>${macros ? `<span class="fplanend fpm">${macros}</span>` : ''}`;
}
function summary(date) {
  const n = F.dayTotal(date), t = F.targetOn(date), b = L.buffer(date), pl = F.sum(F.planOn(date));
  const ahead = date > today(), seen = Object.fromEntries(F.NUTS.map((k) => [k, n[k] + (ahead ? pl[k] : 0)])), pool = F.poolOf(t, seen), m = F.moved(t, seen);
  const one = (k, l, o = {}) => need(k, l, n[k], k === 'fi' ? F.fiberGoal(t?.kcal) : m?.[k], { plan: pl[k], ahead, ...o });
  const line = (t) => `<span class="fplanend">${t}</span>`;
  const notes = [b ? line(`<b>+${r0(b.kcal)} kcal</b> exercise buffer${b.app != null && b.watch != null ? `, ${b.from}` : ''}`) : '',
    pl.kcal && t && !ahead ? planEnd(t, n, pl) : ''].join('');
  const soft = pool?.over ? line(pool.over === 'f' ? `Fat is past its soft limit of ${r0(pool.fat[1])} g. The extra comes out of carbs.` : `Carbs are past their soft limit of ${r0(pool.carbs[1])} g, which leaves little room for fat.`) : '';
  // caffeine and the dailies sit under Fat and Fiber, beside the notes
  return `<div class="card fsum"><button data-act="nutrients" aria-label="All nutrients">
    <span class="fms">${one('kcal', 'Calories', { spare: b?.kcal })}${one('p', 'Protein', { floor: true })}${one('c', 'Carbs')}${one('f', 'Fat')}${one('fi', 'Fiber', { floor: true })}</span></button>
    <div class="fsub"><button data-act="nutrients" tabindex="-1">${notes || line('All nutrients')}</button>${cafBox(date)}${dailyBox(date)}</div>${soft}</div>`;
}
// the seven days up to the one on screen's week; days with nothing logged say so instead of showing 0
function week(date) {
  const from = C.weekStartOf(date, S.settings.weekStart);
  const half = (d) => ['part', 'check'].includes(F.dayState(d));
  const days = Array.from({ length: 7 }, (_, i) => C.addDays(from, i));
  const plan = days.map((d) => (d >= today() ? F.sum(F.planOn(d)).kcal : 0));
  const tot = days.map((d) => (F.logged(d) ? F.dayTotal(d).kcal : null));
  const fasts = T.cfg().on ? T.byDay(from, days[6]) : null; // a line under each bar: the day's fast, full once it reached its target
  const max = Math.max(...days.map((d, i) => Math.max((tot[i] || 0) + plan[i], F.targetOn(d)?.kcal || 0)), 1);
  return `<div class="fweek">${days.map((d, i) => {
    const t = F.targetOn(d)?.kcal, f = fasts?.get(d);
    return `<button class="${d === date ? 'on' : ''} ${d === today() ? 'today' : ''} ${half(d) && d !== today() ? 'part' : ''}" data-act="foodgo" data-date="${d}" aria-label="${esc(dateLabel(d, true))}: ${plan[i] ? `${r0(plan[i])} planned, ` : ''}${tot[i] == null ? 'nothing logged' : `${r0(tot[i])} calories${half(d) ? ', partly logged' : ''}`}${f ? `, fasted ${fastSpan(f.fast)} of ${f.goal}h` : ''}">
      <span>${C.parseIso(d).toLocaleDateString(undefined, { weekday: 'narrow' })}</span><i>${tot[i] != null ? `<b style="height:${Math.max(6, (tot[i] / max) * 100)}%"></b>` : ''}${plan[i] ? `<b class="plan" style="height:${Math.max(6, (plan[i] / max) * 100)}%;bottom:${((tot[i] || 0) / max) * 100}%"></b>` : ''}${t ? `<em style="bottom:${(t / max) * 100}%"></em>` : ''}</i>${fasts ? `<u class="${f?.met ? 'met' : f?.live ? 'live' : ''}">${f ? `<s style="width:${Math.min(100, (f.fast / f.goal) * 100)}%"></s>` : ''}</u>` : ''}</button>`;
  }).join('')}</div>`;
}
// calories, protein, carbs, fat in four columns, the same ones for a food and for its hour's totals
const cells = (n, cls = '', attrs = '') => `<span class="fcols ${cls}" ${attrs}><b>${r0(n.kcal)}<i>kcal</i></b>${[['p', 'P'], ['c', 'C'], ['f', 'F']].map(([k, l]) => `<span>${r0(n[k])}<i>${l}</i></span>`).join('')}</span>`;
// an hour's logged food folds away once the hour has passed; what's planned always shows. Your own choice wins:
// 'date|hour' is one you folded, 'date|hour|o' a passed one you opened
const FOLDS = 'afs-lift-folds';
let folds = new Set();
try { folds = new Set(JSON.parse(localStorage.getItem(FOLDS) || '[]')); } catch {}
const saveFolds = () => { try { localStorage.setItem(FOLDS, JSON.stringify([...folds].slice(-200))); } catch {} };
const hourPassed = (date, h) => date < today() || (date === today() && h < Math.floor(F.nowMin() / 60));
const landed = new Set(); // passed hours that just got food: open, so it's there to see, until you go to another day or the hour turns
const isShut = (date, h) => { const k = `${date}|${h}`; return folds.has(k) || (hourPassed(date, h) && !folds.has(k + '|o') && !landed.has(k)); };
function foldHour(date, h, shut) {
  const k = `${date}|${h}`;
  for (const x of [k, k + '|o']) folds.delete(x);
  landed.delete(k);
  if (shut) folds.add(k); else if (hourPassed(date, h)) folds.add(k + '|o');
  saveFolds();
}
const land = (date, min) => { const h = Math.floor(min / 60); if (hourPassed(date, h)) landed.add(`${date}|${h}`); };
const showHour = (date, min) => { if (folds.delete(`${date}|${Math.floor(min / 60)}`)) saveFolds(); land(date, min); };
// the hour turning with the page open: the one that just passed folds away
let hourWas = new Date().getHours();
setInterval(() => {
  const h = new Date().getHours();
  if (h === hourWas || document.hidden || ui.tab !== 'food' || ui.stack.length || st0.sel.size || document.querySelector('.modal, .frow.swiping')) return;
  hourWas = h; landed.clear(); render();
}, 5000);
let outs = new Map(); // planned foods that fall in a fast
const rowMain = (e, n) => `<button class="fline" data-act="foodsel" data-id="${e.id}" aria-pressed="${st0.sel.has(e.id)}"><span class="fname1"><b>${esc(F.nameOf(e.food))}</b> <small>${e.plan && outs.has(e.id) ? `${outs.get(e.id)} your window · ` : ''}${e.plan && e.min % 60 ? `${clockName(e.min)} · ` : ''}${esc(F.amountText(e))}${n.caf >= 1 ? ` · ${r0(n.caf)} mg caffeine` : ''}${e.food.brand ? ` · ${esc(e.food.brand)}` : ''}${e.food.est ? ' · estimate' : ''}</small></span>${cells(n)}</button>`;
// a logged supplement: its dose, and its macros only when it has any
const suppRow = (l) => {
  const on = st0.sel.has(l.id), name = X.shortOf(l), s = S.get('supps', l.supp);
  const sub = [l.per100 ? 'Needs its dose, not counted yet' : l.dose, l.n?.caf >= 1 ? `${r0(l.n.caf)} mg caffeine` : ''].filter(Boolean).join(' · ');
  return `<div class="frow supp ${on ? 'on' : ''}"><button class="fck" data-act="foodsel" data-id="${esc(l.id)}" role="checkbox" aria-checked="${on}" aria-label="Select ${esc(name)}">${on ? icon('check') : ''}</button>
    <button class="fline" data-act="foodsel" data-id="${esc(l.id)}" aria-pressed="${on}"><span class="fname1"><b>${esc(name)}</b> <small>${esc(sub)}</small></span>${l.n?.kcal >= 1 ? cells(l.n) : ''}</button></div>`;
};
// what's in the log: foods and logged supplements, by the time they were had
const item = (id) => S.get('foodlog', id) || S.get('supplog', id);
const logOf = (date) => [...F.allOn(date), ...F.suppsOn(date)].sort((a, b) => a.min - b.min);
const total = (list) => { const n = F.sum(list.filter((e) => !e.supp)); for (const l of list) if (l.supp) for (const k of F.NUTS) n[k] += l.n?.[k] || 0; return n; };
const things = (ids) => { const s = ids.filter((id) => S.get('supplog', id)).length, n = ids.length, w = !s ? 'food' : s === n ? 'supplement' : 'item'; return `${n} ${w}${n === 1 ? '' : 's'}`; };
// tapping a food selects it, planned or eaten, and the bar at the bottom has what to do with it. A planned one's box
// always means you had it
const row = (e) => {
  if (e.supp) return suppRow(e);
  const n = F.nutrition(e), on = st0.sel.has(e.id);
  if (e.plan) return `<div class="frow plan ${on ? 'on' : ''}"><button class="fck" data-act="foodhad" data-id="${e.id}" ${e.date > today() ? 'disabled' : ''} role="checkbox" aria-checked="false" aria-label="I had ${esc(F.nameOf(e.food))}"></button>${rowMain(e, n)}</div>`;
  return `<div class="frow ${on ? 'on' : ''}"><button class="fck" data-act="foodsel" data-id="${e.id}" role="checkbox" aria-checked="${on}" aria-label="Select ${esc(F.nameOf(e.food))}">${on ? icon('check') : ''}</button>
    ${rowMain(e, n)}</div>`;
};
function timeline(date) {
  const list = logOf(date), now = date === today() ? Math.floor(F.nowMin() / 60) : -1;
  const by = new Map();
  for (const e of list) { const h = Math.floor(e.min / 60); if (!by.has(h)) by.set(h, []); by.get(h).push(e); }
  const hours = S.settings.foodAllHours ? Array.from({ length: 24 }, (_, h) => h) : [...new Set([...by.keys(), ...(now >= 0 ? [now] : [])])].sort((a, b) => a - b);
  return hours.map((h) => {
    const l = by.get(h) || [], had = l.filter((e) => !e.plan), pl = l.filter((e) => e.plan), n = total(had);
    const min = h === now ? F.nowMin() : h * 60;
    // (one with something selected in it stays open)
    const shut = had.length > 0 && isShut(date, h) && !l.some((e) => st0.sel.has(e.id)), fold = had.length > 0 && !st0.sel.size, act = `data-act="foodhour" data-h="${h}"`;
    return `<section class="fhour ${h === now ? 'now' : ''} ${l.length ? '' : 'none'}"><header><button class="fh ${shut ? 'shut' : ''}" ${act} ${l.length ? '' : 'disabled'} ${fold ? `aria-expanded="${!shut}" aria-label="${hourName(h)}, ${shut ? 'show' : 'hide'} ${had.length} logged"` : ''}>${hourName(h)}${had.length ? icon('down') : ''}</button>${had.length ? cells(n, '', act) : pl.length ? cells(F.sum(pl), 'plan') : '<span></span>'}<button class="icon sm" data-act="foodadd" data-min="${min}" ${date > today() || (now >= 0 && h > now) ? 'data-plan="1"' : ''} aria-label="Add food at ${hourName(h)}">${icon('plus')}</button>${had.length && pl.length ? `<em>plan</em>${cells(F.sum(pl), 'plan')}` : ''}</header>${pl.length > 1 && date <= today() && !st0.sel.size ? `<button class="fhad" data-act="foodhadhour" data-h="${h}">Had all ${pl.length} planned</button>` : ''}${(shut ? pl : l).map(row).join('')}</section>`;
  }).join('');
}
export function viewFood() {
  // a new day: move on from yesterday if that was "today" when it was opened
  if (st0.day !== today()) { if (st0.date === st0.day) st0.date = today(); st0.day = today(); }
  const date = st0.date, past = date < today(), ahead = date > today();
  // repeating plans land on the days in view
  for (let i = 0, d = C.weekStartOf(date, S.settings.weekStart); i < 7; i++) F.ensurePlan(C.addDays(d, i));
  outs = outside();
  const list = F.allOn(date), waiting = past ? F.planOn(date) : [];
  // the watch's number arrives late: ask for it, and redraw if it changed
  if (isNative && S.settings.hcCalories && K.metFor(date)) queueMicrotask(async () => { const was = JSON.stringify(L.buffer(date)); await K.refreshWatch(date, hcWorkoutStats); if (JSON.stringify(L.buffer(date)) !== was && ui.tab === 'food' && !ui.stack.length) render(); });
  for (const id of st0.sel) if (!item(id)) st0.sel.delete(id);
  const prev = F.allOn(C.addDays(date, -1)).length;
  const sel = [...st0.sel].map(item), pills = sel.some((e) => e.supp), foods = sel.some((e) => !e.supp); // (with both picked, what only fits food leaves the supplements be)
  const one = sel.length === 1, acts = [...(one && (!pills || S.get('supps', sel[0].supp)) ? [['foodeditsel', pills ? 'Edit supplement' : 'Edit']] : []), ...(sel.length && !ahead && sel.every((e) => e.plan) ? [['foodhadsel', one ? 'I had this' : 'I had these']] : date === today() && foods ? [['foodunhad', 'Change to planned']] : [])];
  const foot = sel.length
    ? `<div class="ffoot fselbar"><div><b>${sel.length} selected</b><span>${r0(total(sel).kcal)} kcal · ${r0(total(sel).p)} P</span><button class="icon sm" data-act="foodunsel" aria-label="Clear selection">${icon('x')}</button></div>
        ${acts.length ? `<div class="btns">${acts.map(([act, l]) => `<button data-act="${act}">${l}</button>`).join('')}</div>` : ''}<div class="btns"><button data-act="foodmove" data-m="move">Move</button>${!foods ? '' : '<button data-act="foodmove" data-m="copy">Copy</button><button data-act="foodtorecipe">Recipe</button>'}<button class="danger" data-act="foodremove">Remove</button></div></div>`
    : `<div class="ffoot">${ahead ? '' : `<button class="primary" data-act="foodadd">Log food${plates.log.length ? ` (${plates.log.length})` : ''}</button>`}${past ? '' : `<button class="${ahead ? 'primary' : 'fplanbtn'}" data-act="foodadd" data-plan="1">Plan${ahead ? ' food' : ''}${plates.plan.length ? ` (${plates.plan.length})` : ''}</button>`}<button class="fscan" data-act="foodadd" data-tab="scan" ${ahead ? 'data-plan="1"' : ''} aria-label="Scan a barcode">${icon('scan')}</button></div>`;
  return `<header class="top daybar">
      <button class="icon" data-act="foodday" data-d="-1" aria-label="Day before">${icon('back')}</button>
      <button class="title" data-act="foodmenu"><span>${esc(dateLabel(date))}</span>${F.targetOn(date)?.shift ? `<small>${F.targetOn(date).train ? 'training' : 'rest'} day</small>` : ''}</button>
      <button class="icon flip" data-act="foodday" data-d="1" aria-label="Day after">${icon('back')}</button>
    </header>
    <div class="scroll food">
      ${progStrip(date)}${week(date)}${weekStrip(date)}${summary(date)}${fastStrip(date)}
      ${waiting.length ? `<div class="npday ask"><span>${waiting.length} planned food${waiting.length === 1 ? '' : 's'} never ticked. Did you have ${waiting.length === 1 ? 'it' : 'them'}?</span><button data-act="foodhadday">Yes</button><button data-act="foodclearplan">No</button></div>` : ''}
      ${list.length ? '' : `<div class="fempty"><p class="muted">${past ? 'No food logged on this day.' : ahead ? 'Nothing planned yet.' : 'No food logged or planned yet today.'}</p>${prev ? `<button data-act="foodcopyprev">${past ? 'Copy the day before' : 'Plan the same as the day before'}</button>` : ''}</div>`}
      ${timeline(date)}
      <footer class="fend">${dayClose(date)}<div class="fendgo"><button data-act="foodfill">${icon('food')}<span>Fill my day</span></button>${askBtn()}${suppsBtn()}</div></footer>
    </div>${foot}`;
}
const goto = (d) => { st0.date = d; landed.clear(); st0.sel.clear(); render(); $('#main .scroll')?.scrollTo(0, 0); };
A.foodday = (d) => goto(C.addDays(st0.date, Number(d.d)));
A.foodgo = (d) => goto(d.date);
A.foodsel = (d) => { st0.sel.has(d.id) ? st0.sel.delete(d.id) : st0.sel.add(d.id); render(); };
A.foodeditsel = () => { const [id] = st0.sel; const l = S.get('supplog', id); st0.sel.clear(); render(); if (l) A.suppopen({ id: l.supp }); else A.foodedit1({ id }); };
A.foodunsel = () => { st0.sel.clear(); render(); };
// tapping an hour folds its logged food away; while you're selecting, or when it's all planned, it selects the hour
A.foodhour = (d) => {
  if (!st0.sel.size && logOf(st0.date).some((e) => !e.plan && Math.floor(e.min / 60) === Number(d.h))) {
    foldHour(st0.date, Number(d.h), !isShut(st0.date, Number(d.h)));
    return render();
  }
  const ids = logOf(st0.date).filter((e) => Math.floor(e.min / 60) === Number(d.h)).map((e) => e.id);
  const all = ids.every((id) => st0.sel.has(id));
  for (const id of ids) all ? st0.sel.delete(id) : st0.sel.add(id);
  render();
};
// swiping a row: just that one, whatever is selected
A.foodswedit = (d) => { const l = S.get('supplog', d.id); if (!l) return A.foodedit1(d); if (S.get('supps', l.supp)) A.suppopen({ id: l.supp }); else toast('This supplement was deleted'); };
A.foodswdel = async (d) => { const msg = `Removed ${things([d.id])}`, food = await F.remove([d.id]), supp = await X.untake([d.id]); st0.sel.delete(d.id); render(); undoable(msg, async () => { await food(); await supp(); }); };
const undoable = (msg, undo) => toastAction(msg, 'Undo', async () => { await undo(); render(); });
A.foodremove = async () => { const ids = [...st0.sel], msg = `Removed ${things(ids)}`, food = await F.remove(ids), supp = await X.untake(ids); st0.sel.clear(); render(); undoable(msg, async () => { await food(); await supp(); }); };
// ticking planned foods as eaten
const tick = async (ids) => { const undo = await F.had(ids); render(); undoable(`Logged ${ids.length} food${ids.length === 1 ? '' : 's'}`, undo); };
A.foodhad = (d) => tick([d.id]);
A.foodhadsel = () => { const ids = [...st0.sel]; st0.sel.clear(); return tick(ids); };
A.foodunhad = async () => { const ids = [...st0.sel].filter((id) => { const e = S.get('foodlog', id); return e && !e.plan; }), undo = await F.unhad(ids); st0.sel.clear(); render(); undoable(`${ids.length} food${ids.length === 1 ? '' : 's'} changed to planned`, undo); };
A.foodhadhour = (d) => tick(F.planOn(st0.date).filter((e) => Math.floor(e.min / 60) === Number(d.h)).map((e) => e.id));
A.foodhadday = () => tick(F.planOn(st0.date).map((e) => e.id));
A.foodclearplan = async () => { const undo = await F.remove(F.planOn(st0.date).map((e) => e.id)); render(); undoable('Plan cleared', undo); };
A.fihad = async () => { const id = top().id; await A.fisave(); await tick([id]); };
A.fistoprepeat = async () => { const e = S.get('foodlog', top().id); if (!(await confirmBox('Stop repeating this? It comes off every day ahead. What you ate stays.', 'Stop', true))) return; await F.stopRepeat(e.sched); pop(); toast('Stopped repeating'); };
A.foodtomorrow = () => goto(C.addDays(today(), 1));
A.foodcopyprev = async () => { const plan = st0.date >= today(), ids = F.allOn(C.addDays(st0.date, -1)).filter((e) => plan || !e.plan).map((e) => e.id); if (!ids.length) return toast('Nothing logged the day before'); const undo = await F.transfer(ids, st0.date, null, false, plan); render(); undoable(`${plan ? 'Planned' : 'Copied'} ${ids.length} food${ids.length === 1 ? '' : 's'}`, undo); };
A.foodmenu = async () => {
  const date = st0.date, tg = F.targetOn(date), n = F.allOn(date).length;
  const b = (m, l, sub = '') => `<button data-m="${m}">${l}${sub ? `<span class="muted small block">${sub}</span>` : ''}</button>`;
  const v = await modal(`<label class="lab" for="fday">Go to a day</label><input type="date" id="fday" value="${date}"><div class="btns col2">
    ${date === today() ? '' : b('today', 'Today')}${b('prev', date >= today() ? 'Plan the same as the day before' : 'Copy the day before here')}${logOf(date).length ? b('all', 'Select the whole day') : ''}
    ${tg?.shift ? b('train', tg.train ? 'Make it a rest day' : 'Make it a training day', 'Moves the extra calories') : ''}
    ${b('hours', S.settings.foodAllHours ? 'Hide empty hours' : 'Show every hour')}${b('targets', 'Targets')}${b('fasting', 'Fasting', S.settings.fast?.on ? 'On' : 'Off')}</div>`);
  if (!v) return;
  if (v === 'today') return goto(today());
  if (v === 'prev') return A.foodcopyprev();
  if (v === 'all') { logOf(date).forEach((e) => st0.sel.add(e.id)); return render(); }
  if (v === 'train') { await S.saveSettings({ foodTrain: { ...(S.settings.foodTrain || {}), [date]: tg.train ? 0 : 1 } }); return render(); }
  if (v === 'fasting') return A.fasting();
  if (v === 'hours') { await S.saveSettings({ foodAllHours: !S.settings.foodAllHours }); return render(); }
  A.foodtargets();
};
document.addEventListener('change', (ev) => { if (ev.target.id === 'fday' && ev.target.value) { modal.close?.(); goto(ev.target.value); } });

// ---- copy or move to another day or time
const spread = (st) => { const m = st.ids.map((id) => item(id)?.min ?? 0); return [Math.min(...m), Math.max(...m)]; };
const clampMin = (m) => Math.max(0, Math.min(1439, m));
// where each one lands: the first at the time picked and the rest as far after it as they were, or all together
const placed = (st, min) => clampMin(st.together ? st.min : min + st.min - spread(st)[0]);
// planned or eaten: a day ahead is always a plan and a day gone never is, unless it only changes time there
const planned = (st, e) => (st.date > today() ? true : st.date < today() ? st.move && e.date === st.date && !!e.plan : st.as == null ? !!e.plan : st.as);
export function sheetFoodMove(st) {
  const es = st.ids.map(item).filter(Boolean), [a, b] = spread(st), same = st.move && es.every((e) => e.date === st.date);
  const chip = (d, l) => `<button class="chip ${st.date === d ? 'on' : ''}" data-act="fmday" data-date="${d}">${l}</button>`;
  const pick = (on, act, v, l) => `<button class="chip ${on ? 'on' : ''}" data-act="${act}" data-v="${v}">${l}</button>`;
  const mixed = es.some((e) => e.plan) && es.some((e) => !e.plan), as = st.as ?? (mixed ? null : !!es[0]?.plan);
  return `${sheetHead(`${st.move ? 'Move' : 'Copy'} ${things(st.ids)}`)}<div class="scroll form">
    <label class="lab" for="fm-time">${a === b || st.together ? 'Time' : 'Time of the first one'}</label><input id="fm-time" type="time" data-chg="fmclock" value="${toClock(st.min)}">
    <div class="chips">${st.date === today() ? '<button class="chip" data-act="fmstep" data-v="now">Now</button>' : ''}${[[-60, '−1 hr'], [-30, '−30 min'], [30, '+30 min'], [60, '+1 hr']].map(([v, l]) => `<button class="chip" data-act="fmstep" data-v="${v}">${l}</button>`).join('')}</div>
    ${a === b ? '' : `<div class="chips">${pick(!st.together, 'fmtime', '', 'Keep them spaced out')}${pick(st.together, 'fmtime', '1', 'All at this time')}</div>${st.together ? '' : `<p class="muted small">The last one lands at ${clockName(placed(st, b))}.</p>`}`}
    <label class="lab">Day</label><div class="chips">${chip(C.addDays(today(), -1), 'Yesterday')}${chip(today(), 'Today')}${chip(C.addDays(today(), 1), 'Tomorrow')}</div>
    <input type="date" data-chg="fmdate" value="${st.date}" aria-label="Day">
    ${st.date === today() && !same && es.some((e) => !e.supp) ? `<label class="lab">As</label><div class="chips">${mixed ? pick(as == null, 'fmas', '', 'As they are') : ''}${pick(as === false, 'fmas', '0', 'Eaten')}${pick(as === true, 'fmas', '1', 'Planned')}</div>` : ''}
    <button class="primary wide" data-act="fmgo">${st.move ? 'Move' : 'Copy'} to ${same ? '' : `${esc(dateLabel(st.date))}, `}${clockName(st.min)}</button></div>`;
}
A.foodmove = (d) => { const st = { type: 'foodmove', ids: [...st0.sel].filter((id) => d.m === 'move' || S.get('foodlog', id)), move: d.m === 'move', date: d.m === 'copy' && st0.date === today() ? C.addDays(today(), 1) : d.m === 'copy' ? today() : st0.date, together: false, as: null }; push({ ...st, min: spread(st)[0] }); };
A.fmas = (d) => { top().as = d.v === '' ? null : d.v === '1'; renderLayer(); };
A.fmday = (d) => { top().date = d.date; renderLayer(); };
A.fmdate = (d) => { if (d.value) { top().date = d.value; renderLayer(); } };
A.fmtime = (d) => { top().together = !!d.v; renderLayer(); };
A.fmstep = (d) => { const st = top(); st.min = d.v === 'now' ? F.nowMin() : clampMin(st.min + Number(d.v)); renderLayer(); };
A.fmclock = (d) => { if (d.value) { top().min = fromClock(d.value); renderLayer(); } };
A.fmgo = async () => {
  const st = top(), es = st.ids.map(item).filter(Boolean), pills = es.filter((e) => e.supp).map((e) => e.id), what = things(st.ids);
  if (pills.length && st.date > today()) return toast('Supplements are logged on the day you take them');
  if (st.move && es.every((e) => e.date === st.date && placed(st, e.min) === e.min)) return toast('Pick another time or day');
  const same = st.move && es.every((e) => e.date === st.date), to = es.map((e) => placed(st, e.min)), food = st.ids.filter((id) => !pills.includes(id));
  const undoFood = food.length ? await F.transfer(food, st.date, (e) => placed(st, e.min), st.move, (e) => planned(st, e)) : null, undoSupp = pills.length ? await X.moveTaken(pills, st.date, (l) => placed(st, l.min)) : null;
  // where they land is opened, so they're there to see
  for (const m of to) showHour(st.date, m);
  st0.sel.clear(); pop();
  undoable(`${what} ${st.move ? 'moved' : 'copied'} to ${same ? clockName(st.min) : dateLabel(st.date)}`, async () => { await undoFood?.(); await undoSupp?.(); });
};

// ---- targets
function targetNote(t) {
  if (!(t.c && t.f && t.p)) return 'Leave out anything you don\'t track.';
  const x = F.poolOf(t), sum = `Those macros add up to ${r0(F.kcalOf(t))} kcal.`;
  return x ? `${sum} Carbs and fat share ${r0(x.all)} of them, so more of one leaves less of the other. Soft limits: fat ${r0(x.fat[0])} to ${r0(x.fat[1])} g, carbs ${r0(x.carbs[0])} to ${r0(x.carbs[1])} g. Protein past its target comes out of the same calories.` : sum;
}
export function sheetFoodTargets(st) {
  const t = st.t;
  const f = (k, l, u) => `<div><label class="lab" for="ft-${k}">${l}</label><input id="ft-${k}" data-fin="target" data-f="${k}" inputmode="decimal" value="${t[k] || ''}" placeholder="${u}"></div>`;
  return `${sheetHead('Targets')}<div class="scroll form">
    ${N.active() ? '<p class="muted small">Your nutrition program set these. Change them here and they hold until its next check-in.</p>' : '<button class="wide" data-act="npnew">Start a program instead</button>'}
    <div class="row2">${f('kcal', 'Calories', 'kcal')}${f('p', 'Protein', 'g')}</div>
    <div class="row2">${f('c', 'Carbs (optional)', 'g')}${f('f', 'Fat (optional)', 'g')}</div>
    <p class="muted small" id="ft-out">${targetNote(t)}</p>
    <label class="lab" for="ft-from">Starting</label><input type="date" id="ft-from" data-chg="ftfrom" value="${st.from}">
    <p class="muted small">Days before this keep the target they had.</p>
    <label class="check"><input type="checkbox" data-chg="ftbuffer" ${S.settings.foodBuffer !== false ? 'checked' : ''}> Show exercise as a buffer</label>
    <p class="muted small">Spare room on top of your target on training days: the lower of the app's and your watch's active calories, when your watch logged it as lifting. It never raises the target itself.</p>
    <button class="primary wide" data-act="ftsave">Save targets</button></div>`;
}
A.foodtargets = () => { push({ type: 'foodtargets', t: targetForm(F.baseTarget(st0.date)), from: today() }); };
A.ftfrom = (d) => { if (d.value) top().from = d.value; };
A.ftbuffer = (d) => S.saveSettings({ foodBuffer: d.checked });
A.ftsave = async () => { const st = top(); if (!Object.values(st.t).some((x) => x > 0)) return toast('Enter at least one target'); const { shift, days, prog } = F.baseTarget(st.from) || {}; await F.setTarget({ ...st.t, ...(shift ? { shift, days } : {}), ...(prog ? { prog } : {}) }, st.from); pop(); toast('Targets saved'); };

// ---------------------------------------------------------------- the logger
const TABS = [['search', 'Search'], ['scan', 'Camera'], ['quick', 'Quick add'], ['library', 'Library'], ['describe', 'Describe']];
const add = (st, food, amt) => {
  if (st.staple) return L.setStaple(food, { qty: amt.qty, u: amt.u });
  if (st.supp) return X.addDaily(food, { qty: amt.qty, u: amt.u }, st.some);
  if (st.picks) return setPicks(st.date, L.pickAdd(picksOn(st.date), food, amt));
  const it = { food: F.bare(food), qty: amt.qty, u: amt.u };
  if (st.into) st.into.draft.items.push(it); else { plate.push(it); savePlate(); }
};
const listOf = (st) => (st.into ? st.into.draft.items : plate);
// where a plan starts: the next hour today, when the eating window opens (or breakfast) on a day ahead, or after what's already planned there
export const nextTime = (date) => { const l = F.allOn(date).at(-1)?.min; return date === today() ? Math.min(1380, (Math.floor(F.nowMin() / 60) + 1) * 60) : l != null ? Math.min(1380, l + 240) : openMin(date) ?? 480; };
A.foodadd = (d) => {
  const plan = !!d.plan || st0.date > today();
  if (!plan && !d.asked && st0.date === today() && !mayLog()) return askFast().then((go) => { if (go) A.foodadd({ ...d, asked: 1 }); });
  usePlate(plan ? 'plan' : 'log');
  const min = d.min != null ? Number(d.min) : plan ? nextTime(st0.date) : F.nowMin();
  push({ type: 'foodadd', plan, repeat: null, tab: d.tab || 'search', q: '', date: st0.date, min, lib: 'fav', quick: {}, text: '' });
  if (d.tab === 'scan' && isNative && !d.pick) A.foodscan();
};
// what's left of the day being logged, with the plate (and, when planning, the plan) counted
const roomFor = (st) => F.leftOn(st.date, [...plate, ...(st.picks ? picksOn(st.date) : []), ...(st.plan ? F.planOn(st.date) : [])]);
const fitChip = (st) => `<button class="chip ${st.fit ? 'on' : ''}" data-act="foodfit" aria-pressed="${!!st.fit}">Fits what's left${!st.fit && st.q?.trim() && st.fits != null ? `<i>${st.fits > 99 ? '99+' : st.fits}</i>` : ''}</button>`;
function banner(st) {
  if (st.staple) return '<div class="fban"><span>Pick a food, then set the portion you\'d normally have</span></div>';
  if (st.supp) return `<div class="fmode">${[['', 'Daily'], ['1', 'Sometimes']].map(([v, l]) => `<button class="${!!v === !!st.some ? 'on' : ''}" data-act="suppadds" data-v="${v}" aria-pressed="${!!v === !!st.some}">${l}</button>`).join('')}</div><div class="fban"><span>${st.some ? 'For things like pre-workout. Logged only when you take it.' : 'Logged together with one tap on Daily.'}</span></div>`;
  if (st.picks) { const l = picksOn(st.date), n = F.sum(l); return `<div class="fban"><span>${l.length ? `<b>${l.length} food${l.length === 1 ? '' : 's'}</b> to build around` : `Pick what you want to have ${st.date === today() ? 'today' : `on ${esc(dateLabel(st.date))}`}`}</span>${l.length ? `<span>${r0(n.kcal)} kcal · ${r0(n.p)} P</span>` : ''}</div>`; }
  if (st.into) { const n = F.sum(st.into.draft.items); return `<div class="fban"><span>Adding to <b>${esc(st.into.draft.name || 'your recipe')}</b></span><span>${r0(n.kcal)} kcal · ${r0(n.p)} P</span></div>`; }
  const t = F.targetOn(st.date), day = F.dayTotal(st.date), n = F.sum([...plate, ...(st.plan ? F.planOn(st.date) : [])]);
  const left = t?.kcal ? `${r0(t.kcal - day.kcal - n.kcal)} kcal` : null, pl = t?.p ? `${r0(Math.max(0, t.p - day.p - n.p))} P` : null;
  const what = left || pl ? `${left && pl ? `<span>${left} ·</span> ` : ''}<span>${pl || left} left</span>` : `${r0(day.kcal + n.kcal)} kcal · ${r0(day.p + n.p)} P today`;
  const m = (v, l, on) => `<button class="${on ? 'on' : ''}" data-act="foodmode" data-v="${v}" aria-pressed="${on}">${l}</button>`;
  return `<div class="fmode">${m('log', 'Eating now', !st.plan)}${m('plan', 'Planning', st.plan)}</div><div class="fban"><button data-act="foodwhen">${esc(dateLabel(st.date))}, ${clockName(st.min)}${st.repeat ? `, ${repeatText(st.repeat)}` : ''}</button>${st.tab === 'search' && roomFor(st) ? fitChip(st) : ''}<span>${what}</span></div>`;
}
const wd = (i, w = 'short') => C.parseIso(C.addDays('2026-01-04', i)).toLocaleDateString(undefined, { weekday: w });
const repeatText = (r) => (!r.length ? 'every day' : r.join() === '1,2,3,4,5' ? 'weekdays' : r.map((i) => wd(i)).join(' '));
// switching takes what's on the plate along
A.foodmode = (d) => {
  const st = [...ui.stack].reverse().find((s) => s.type === 'foodadd' || s.type === 'foodask'), plan = d.v === 'plan';
  if (!st || st.plan === plan) return;
  const carry = plate;
  plate = []; savePlate(); usePlate(d.v); plate.push(...carry); savePlate();
  st.plan = plan; st.repeat = null;
  if (plan) { if (st.date < today()) st.date = today(); st.min = nextTime(st.date); } else { if (st.date > today()) st.date = today(); st.min = F.nowMin(); }
  renderLayer();
};
A.foodrepeat = (d) => { const st = top().from || top(); st.repeat = d.v === 'once' ? null : d.v === 'daily' ? [] : d.v === 'week' ? [1, 2, 3, 4, 5] : [C.parseIso(st.date).getDay()]; renderLayer(); };
A.foodrepday = (d) => { const st = top().from || top(), i = Number(d.v), r = st.repeat, next = r.includes(i) ? r.filter((x) => x !== i) : [...r, i].sort(); if (next.length) st.repeat = next; renderLayer(); };
function repeatPick(st) {
  const r = st.repeat, k = !r ? 'once' : !r.length ? 'daily' : r.join() === '1,2,3,4,5' ? 'week' : 'days';
  return `<label class="lab">Repeat</label><div class="chips">${[['once', 'Just once'], ['daily', 'Every day'], ['week', 'Weekdays'], ['days', 'Pick days']].map(([v, l]) => `<button class="chip ${k === v ? 'on' : ''}" data-act="foodrepeat" data-v="${v}">${l}</button>`).join('')}</div>${r?.length ? `<div class="fdays">${[0, 1, 2, 3, 4, 5, 6].map((i) => `<button class="${r.includes(i) ? 'on' : ''}" data-act="foodrepday" data-v="${i}" aria-label="${wd(i, 'long')}">${wd(i, 'narrow')}</button>`).join('')}</div>` : ''}`;
}
// a food in a list: tap it for the amount, + adds your usual amount straight to the plate
// a restaurant you searched for isn't said again before each of its dishes
const dish = (st, food) => {
  const name = F.nameOf(food), said = new Set(F.words(st.q)), l = name.split(' ');
  while (l.length > 1 && /[A-Z]{2}/.test(l[0]) && F.words(l[0]).every((w) => said.has(w))) l.shift();
  const s = l.join(' ');
  return s === name ? s : s[0].toUpperCase() + s.slice(1);
};
const found = (st, food, full) => {
  const amt = F.usualAmount(food, st.min), e = { food, ...amt }, n = F.nutrition(e), i = st.found.push(food) - 1;
  return `<div class="ffood"><button class="fmain" data-act="foodpick" data-i="${i}"><span><b>${esc(full && st.q ? dish(st, food) : F.nameOf(food))}</b><small>${esc(F.amountText(e))}${food.brand ? ` · ${esc(food.brand)}` : ''}</small></span><span class="fnum">${st.supp && n.kcal < 1 ? (n.caf ? `<b>${r0(n.caf)}</b><small>mg caffeine</small>` : '') : `<b>${r0(n.kcal)}</b><small>${r0(n.p)} P${full ? ` · ${r0(n.c)} C · ${r0(n.f)} F` : ''}</small>`}</span></button><button class="fplus" data-act="foodquickadd" data-i="${i}" aria-label="Add ${esc(food.name)}">${icon((st.picks && picksOn(st.date).some((e) => F.keyOf(e.food) === F.keyOf(food))) || (st.staple && S.get('foods', food.ref)?.stock) || (st.supp && X.active().some((s) => s.name === food.name && (s.brand || '') === (food.brand || ''))) ? 'check' : 'plus')}</button></div>`;
};
const group = (st, title, foods, full) => (foods.length ? `<h2>${title}</h2>${foods.map((f) => found(st, f, full)).join('')}` : '');
// not something to suggest eating as it is
const UNREADY = /, dry$|(chicken|turkey|beef|salmon|shrimp|steak|potato).*, raw$/i;
// Everything a search finds that fits what's left, yours, common and brands in one list, best first. "High protein" or
// "snack" narrow it down; with nothing else typed they pick from your foods and the everyday ones.
function fits(st, q, brands, room, swapped) {
  const wish = F.wishes(q), seen = new Set(), yours = (l) => l.map((x) => ({ ...x, s: x.s + 16 }));
  const search = (t) => [...yours(F.searchMine(t, 60).scored), ...D.scoredCommon(t, 300)];
  const all = [...search(q), ...F.ranked(brands.map((f) => F.searchRow(f)), q, 60), ...brands.map((food) => ({ food, s: 0 }))];
  if (wish?.rest) all.push(...search(wish.rest));
  else if (wish) all.push(...yours([...F.usuals(st.min), ...F.latest(60).filter((f) => f.ref), ...F.mine('custom').map(F.asFood)].map((food) => ({ food, s: 18 }))), ...D.everyday().map((food) => ({ food, s: 18 })));
  const list = all.filter(({ food }) => { const k = F.keyOf(food); return !swapped.has(food.ref) && !seen.has(k) && seen.add(k) && (!wish || wish.ok(F.nutrition({ food, ...F.usualAmount(food, st.min) }), food)); });
  return F.bestFit(list, room, st.min, q);
}
function results(st) {
  st.found = []; st.fits = null;
  const q = st.q.trim(), room = st.into || st.staple || st.supp ? null : roomFor(st), left = st.fit ? room : null;
  // it sits beside the time; here only when that row isn't there: picking for Fill my day, or with the keyboard up
  // (the camera is for the keyboard alone, which hides the tabs)
  const chip = () => `<div class="chips ffit ${room && st.picks ? '' : 'kbfit'}">${room ? `${fitChip(st)}<span class="muted small">${r0(Math.max(0, room.kcal))} kcal${room.p != null ? ` · ${r0(Math.max(0, room.p))} P` : ''}</span>` : ''}<button class="icon kbfit" data-act="foodtab" data-t="scan" aria-label="Log with the camera">${icon('camera')}</button></div>`;
  const swapped = new Set(S.data.foods.map((f) => f.from).filter(Boolean));
  const keep = (l) => (left ? F.fitting(l, left, st.min) : l);
  if (!q && st.supp) return chip() + '<p class="muted center fhint">Search by name or brand, or scan the barcode. Tap + to add one serving, or a name to change the amount.</p><button class="wide" data-act="suppown">Enter one myself</button>';
  if (!q) {
    const us = F.usuals(st.min), have = new Set(us.map(F.keyOf));
    const fav = S.data.foods.filter((f) => f.fav && !have.has(f.id)).map(F.asFood);
    fav.forEach((f) => have.add(F.keyOf(f)));
    const last = F.latest(40).filter((f) => f.ref && !have.has(F.keyOf(f))).slice(0, 20);
    if (left) {
      const mine = keep([...us, ...fav, ...last]), refs = new Set(mine.map(F.keyOf)), plain = keep(D.everyday().filter((f) => !UNREADY.test(f.name) && !refs.has(f.ref) && !swapped.has(f.ref))).slice(0, 12);
      return chip() + (group(st, 'Yours that fit', mine.slice(0, 12), true) + group(st, 'Common foods that fit', plain, true) || `<p class="muted center fhint">${left.kcal < 5 ? 'No calories left in this day\'s target.' : 'Nothing of yours fits. Try a search.'}</p>`);
    }
    return chip() + (group(st, `Usually around ${hourName(Math.floor(st.min / 60))}`, us) + group(st, 'Favourites', fav) + group(st, 'Latest', last)
      || '<p class="muted center fhint">Search for a food. What you log shows up here next time, sorted by the hour you usually have it.</p>');
  }
  let say = q, m = F.searchMine(q), found0 = D.searchCommon(q, 40);
  // nothing by that spelling: try the nearest words
  if (!found0.length && !m.own.length && !m.history.length && !F.wishes(q)) { const r = D.respelled(q); if (r) { say = r; m = F.searchMine(r); found0 = D.searchCommon(r, 40); } }
  const b = st.brands?.q === q ? st.brands : null;
  const fit = room && fits(st, say, b?.list || [], room, swapped);
  if (fit) st.fits = fit.length;
  const seen = new Set([...m.own, ...m.history].map(F.keyOf));
  const fresh = (l) => l.filter((f) => !seen.has(f.ref) && !swapped.has(f.ref));
  const all = fresh(found0).slice(0, 40), common = all.slice(0, st.more ? 40 : 12);
  const brands = fresh(b?.list || []);
  const sup = st.supp ? X.searchCommon(q) : [];
  const plain = () => group(st, 'Common foods', common) + (all.length > common.length ? '<button class="link fmore" data-act="foodmore">Show more</button>' : '');
  const labels = () => group(st, 'Brands', brands);
  const none = !(left && fit.length) && D.commonReady() && !found0.length && !sup.length && !m.own.length && !m.history.length;
  const list = left ? fit.slice(0, st.more ? 60 : 12) : [];
  const suggested = () => (list.length ? `<h2>Best fit first</h2>${list.map((f) => found(st, f, true)).join('')}${Math.min(60, fit.length) > list.length ? '<button class="link fmore" data-act="foodmore">Show more</button>' : ''}`
    : none ? '' : `<p class="muted center fhint">${left.kcal < 5 ? 'No calories left in this day\'s target.' : 'None of these fit in what\'s left.'}</p>`);
  return chip() + (say !== q && !none ? `<p class="muted small fsay">Showing “${esc(say)}”</p>` : '')
    + (left ? suggested() : group(st, 'Supplements', sup) + group(st, 'You\'ve had', m.history) + group(st, 'Yours', m.own)
    + (D.typedBrand(q, brands) ? labels() + plain() : plain() + labels()))
    + (!D.commonReady() ? '<p class="muted small">Loading common foods…</p>' : none ? `<p class="muted small">No common food matches “${esc(q)}”.</p>` : '')
    + (b?.err ? `<p class="small fwarn">${esc(b.err)}</p>` : b && !b.busy && !b.list.length ? '<p class="muted small">No brands match that.</p>' : '')
    + (b && !b.err && !b.busy ? '' : autoBrands(st) && !b?.err ? `<p class="muted small">${b?.busy || q.length > 2 ? 'Searching brands…' : ''}</p>` : `<button class="wide" data-act="foodbrands" ${b?.busy ? 'disabled' : ''}>${b?.busy ? 'Searching brands…' : 'Search brands online'}</button>`)
    + (st.supp ? `<button class="wide" data-act="suppown">Enter “${esc(q)}” myself</button>` : `<button class="wide" data-act="foodnew">Create “${esc(q)}”</button>`);
}
// with your own USDA key brands are looked up as you type; the shared one has too few lookups for that
const autoBrands = (st) => !!S.settings.usdaKey && !st.supp && navigator.onLine !== false;
let typing = 0;
const brandsSoon = (st) => { clearTimeout(typing); if (autoBrands(st) && st.q.trim().length > 2) typing = setTimeout(() => { if (top() === st && st.brands?.q !== st.q.trim()) A.foodbrands(); }, 600); };
A.foodmore = () => { const st = top(); st.more = true; fill(st); };
A.foodfit = () => { const st = top(); st.fit = !st.fit; st.more = false; refill(st); $('#layer .flogger')?.scrollTo(0, 0); };
function quickTab(st) {
  const q = st.quick;
  const f = (k, l, ph) => `<div><label class="lab" for="fq-${k}">${l}</label><input id="fq-${k}" data-fin="quick" data-f="${k}" inputmode="decimal" value="${q[k] || ''}" placeholder="${ph}"></div>`;
  return `<div class="form"><label class="lab" for="fq-name">Name (optional)</label><input id="fq-name" data-fin="quick" data-f="name" value="${esc(q.name || '')}" placeholder="Quick add">
    <div class="row2">${f('kcal', 'Calories', String(r0(F.kcalOf(q))) )}${f('p', 'Protein (g)', '0')}</div><div class="row2">${f('c', 'Carbs (g)', '0')}${f('f', 'Fat (g)', '0')}</div>
    <div class="row2">${f('al', 'Alcohol (g)', '0')}<div></div></div>
    <p class="muted small">Leave calories empty to work them out from the rest.</p>
    <button class="wide" data-act="foodquick">${st.into ? 'Add to recipe' : st.picks ? 'Add to my day' : 'Add to plate'}</button></div>`;
}
function libraryTab(st) {
  st.found = [];
  const tabs = [['fav', 'Favourites'], ['custom', 'My foods'], ['recipe', 'Recipes']];
  const list = (st.lib === 'fav' ? S.data.foods.filter((f) => f.fav) : F.mine(st.lib)).filter((f) => !(st.into && f.id === st.into.draft.id)).map(F.asFood);
  const none = { fav: 'No favourites yet. Open a food and tap the star.', custom: 'Foods you create show up here.', recipe: 'Save meals you make often as recipes, then log them by the serving.' };
  return `<div class="chips">${tabs.map(([k, l]) => `<button class="chip ${st.lib === k ? 'on' : ''}" data-act="foodlib" data-v="${k}">${l}</button>`).join('')}</div>
    ${list.map((f) => found(st, f)).join('') || `<p class="muted center fhint">${none[st.lib]}</p>`}
    <div class="btns"><button data-act="foodnew">New food</button>${st.into ? '' : '<button data-act="recipenew">New recipe</button>'}</div>`;
}
function scanTab(st) {
  const key = !!S.settings.apiKey, pics = !(st.supp || st.staple), busy = st.reading ? 'disabled' : '', off = busy || (key ? '' : 'disabled');
  const pick = (id, cls, inner, extra = '', no = off) => `<label class="filebtn ${cls} ${no}">${inner}<input type="file" id="${id}" accept="image/*" ${extra} hidden ${no}></label>`;
  const snap = (b, small, cls = 'fcambtn') => (isNative ? pick('label-photo', cls, cls === 'fcambtn' ? `${icon('label')}<b>${b}</b><small>${small}</small>` : b, 'capture="environment"', busy) : `<button class="${cls === 'fcambtn' ? '' : cls}" data-act="labelsample">${cls === 'fcambtn' ? `${icon('label')}<b>${b}</b><small>${small}</small>` : b}</button>`);
  return `<div class="form"><div class="fcam">${isNative ? `<button data-act="foodscan">${icon('scan')}<b>Barcode</b><small>Look it up</small></button>` : ''}${st.supp ? '' : snap(st.reading === 'label' ? 'Reading…' : 'Label', 'Read on your phone')}${pics ? pick('food-photo', 'fcambtn', `${icon('camera')}<b>${st.reading === 'photo' ? 'Reading…' : 'Meal'}</b><small>Estimated by Claude</small>`, 'capture="environment"') : ''}</div>
    ${isNative ? '' : '<p class="muted small">The barcode scanner and camera work in the phone app. Here you can type the number, and Label opens a sample.</p>'}
    ${st.labelErr ? `<p class="small fwarn">${esc(st.labelErr)}</p>` : ''}
    ${isNative && !st.supp ? pick('label-photo2', 'wide', 'Read a label I already photographed', '', busy) : ''}
    ${pics ? `${key ? `<label class="lab" for="fp-note">Anything the picture can't show (optional)</label><input id="fp-note" data-fin="note" value="${esc(st.note || '')}" placeholder="e.g. cooked in butter, I ate half">${pick('food-photo2', 'wide', 'Send Claude a picture I already took')}` : ''}
    ${st.photoErr ? `<p class="small fwarn">${esc(st.photoErr)}</p>` : ''}
    <p class="muted small">${key ? 'A meal picture goes to Claude with your API key and comes back as estimates to check on your plate. It can also read a label your phone can\'t.' : 'Labels need no key. Meal photos need your <button class="link" data-act="open" data-sheet="settings" data-focus="claude">Claude API key</button>.'}</p>` : ''}
    <label class="lab" for="fs-code">Barcode number</label><div class="frowin"><input id="fs-code" data-fin="code" inputmode="numeric" autocomplete="off" value="${esc(st.code || '')}" placeholder="Under the bars"><button data-act="foodcode" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Looking…' : 'Look up'}</button></div>
    ${st.scanMsg ? `<div class="card"><p>${esc(st.scanMsg)}</p>${st.code ? `${st.supp ? '' : snap('Read its label', '', 'wide')}<button class="wide" data-act="foodnew" data-code="1">${st.supp ? 'Create it from the label' : 'Type it in from the label'}</button>` : ''}</div>` : ''}
    <p class="muted small">Your own foods are checked first, then ${S.settings.usdaKey ? 'the USDA and Open Food Facts' : 'Open Food Facts and the USDA'}.</p></div>`;
}
function describeTab(st) {
  const key = !!S.settings.apiKey;
  return `<div class="form"><label class="lab" for="fd-text">What did you have?</label><textarea id="fd-text" data-fin="text" rows="4" placeholder="2 eggs, a slice of toast with butter, black coffee">${esc(st.text)}</textarea>
    <button class="primary wide" data-act="fooddescribe" ${st.busy || !key ? 'disabled' : ''}>${st.busy ? 'Working it out…' : 'Find foods'}</button>
    ${st.descErr ? `<p class="small fwarn">${esc(st.descErr)}</p>` : ''}
    <p class="muted small">${key ? 'Sends this text to Claude, which estimates each food. Check the amounts on your plate before you log them.' : 'Needs your <button class="link" data-act="open" data-sheet="settings" data-focus="claude">Claude API key</button>.'}</p>${st.into || st.picks ? '' : '<button class="link fmore" data-act="foodask">Haven\'t eaten yet? Ask AI what to have</button>'}</div>`;
}
export function sheetFoodAdd(st) {
  st.after = (layer) => {
    if (st.tab === 'search') {
      if (!D.commonReady()) D.loadCommon().then(() => { if (top() === st) fill(st); }).catch(() => toast('Couldn\'t load the common foods'));
      if (!st.fresh) { st.fresh = true; U.freshen().then(() => { if (top() === st) fill(st); }); }
      if (!st.focused) { st.focused = true; $('#food-q', layer)?.focus({ preventScroll: true }); }
    }
  };
  const body = { search: () => `<div id="food-res">${results(st)}</div>`, scan: () => scanTab(st), quick: () => quickTab(st), library: () => libraryTab(st), describe: () => describeTab(st) }[st.tab]();
  const list = listOf(st), n = F.sum(list);
  const foot = st.into || st.staple || st.supp || st.picks ? `<button class="primary" data-act="back">Done</button>`
    : plate.length ? `<button class="fplate" data-act="foodplate"><b>${plate.length} on the plate</b><span>${r0(n.kcal)} kcal · ${macros(n)}</span></button><button class="primary" data-act="foodlogplate">${st.plan ? 'Plan' : 'Log'}</button>` : '';
  return `${sheetHead(st.into ? 'Add ingredient' : st.staple ? 'Add staples' : st.supp ? 'Add supplements' : st.picks ? 'Foods I want' : st.plan ? 'Plan food' : 'Log food')}<div id="food-ban">${banner(st)}</div>
    <nav class="hubtabs ftabs" role="tablist">${TABS.filter(([k]) => !(st.staple || st.supp) || !['quick', 'describe'].includes(k)).map(([k, l]) => `<button role="tab" aria-selected="${st.tab === k}" class="${st.tab === k ? 'on' : ''}" data-act="foodtab" data-t="${k}">${l}</button>`).join('')}</nav>
    ${st.tab === 'search' ? `<div class="searchwrap fsearch"><button class="icon" data-act="back" aria-label="Back">${icon('back')}</button><input id="food-q" data-fin="q" type="search" placeholder="${st.supp ? 'Search supplements' : st.plan && !st.picks ? 'Search foods to plan' : 'Search foods'}" value="${esc(st.q)}" autocomplete="off" enterkeyhint="search"></div>` : ''}
    <div class="scroll flogger">${body}</div>${foot ? `<div class="ffoot">${foot}</div>` : ''}`;
}
const fill = (st) => { const el = $('#food-res'); if (el) el.innerHTML = results(st); const c = $('#food-ban [data-act=foodfit]'); if (c) c.outerHTML = fitChip(st); };
const refill = (st) => { const b = $('#food-ban'); if (b) b.innerHTML = banner(st); if (st.tab === 'search') fill(st); else renderLayer(); };
A.foodtab = (d) => { const st = top(); st.tab = d.t; renderLayer(); };
A.foodlib = (d) => { top().lib = d.v; renderLayer(); };
A.foodwhen = async () => {
  const st = top();
  let date = st.date, min = st.min;
  const p = modal(`<label class="lab" for="fw-d">Day</label><input type="date" id="fw-d" value="${date}"><label class="lab" for="fw-t">Time</label><input type="time" id="fw-t" value="${toClock(min)}"><div class="btns"><button data-m="now">Now</button><button class="primary" data-m="set">Done</button></div>`);
  $('#fw-d').onchange = (e) => { date = e.target.value || date; };
  $('#fw-t').onchange = (e) => { min = fromClock(e.target.value); };
  const v = await p;
  if (!v) return;
  if (v === 'now') { st.date = today(); st.min = F.nowMin(); } else { st.date = date; st.min = min; }
  // a day ahead can only be planned, a day gone only logged
  if (st.date > today() && !st.plan) { const m = st.min; A.foodmode({ v: 'plan' }); st.min = m; } else if (st.date < today() && st.plan) { const at = [st.date, st.min]; A.foodmode({ v: 'log' }); [st.date, st.min] = at; }
  renderLayer();
};
// Fill my day: a food you pick goes straight in with a serving that fits, and you're back at the day to add the next
function choose(st, food) {
  const list = picksOn(st.date);
  if (list.some((e) => food.ref && F.keyOf(e.food) === F.keyOf(food))) return toast('Already in your day. Change it there with − and +');
  setPicks(st.date, [...list, L.suggest(food, L.remaining(st.date, [...plate, ...list]), { min: st.min })]);
  while (ui.stack.length > 1 && top().type !== 'foodfill') ui.stack.pop();
  renderLayer();
}
A.foodpick = (d) => { const st = top(), food = st.found[d.i]; if (st.picks && !food.ask) return choose(st, food); const a = F.usualAmount(food, st.min); push({ type: 'fooditem', mode: 'new', from: st, food, qty: String(a.qty), u: a.u }); moreMeasures(top()); };
// a USDA basic food comes without its household measures: look them up now, and once is enough
async function moreMeasures(it) {
  const f = it.food, was = it.qty;
  if (!/^fdc:/.test(f.ref) || f.brand || f.sv?.length || f.m) return;
  try {
    const full = await D.withMeasures(f);
    U.keepMeasures(full).catch(() => {});
    if (!full.sv.length || top() !== it || it.food !== f) return;
    it.food = full;
    // an amount you've typed or had before stays
    if (it.qty === was && it.u === 'g' && was === '100') { it.qty = String(full.sv[0].q || 1); it.u = full.sv[0].l; }
    const typing = document.activeElement?.id === 'fi-qty';
    renderLayer();
    if (typing) $('#fi-qty')?.focus();
  } catch { /* grams still work */ }
}
// + logs (or plans) your usual amount at the time shown and leaves the search open for the next one
A.foodquickadd = async (d) => { const st = top(), food = st.found[d.i]; if (st.picks) return A.foodpick(d); const a = F.usualAmount(food, st.min); 
  if (st.into || st.staple || st.supp) { await add(st, food, a); refill(st); return toast(st.supp ? `${food.name} added to ${st.some ? 'Sometimes' : 'Daily'}` : `${st.staple ? 'Staple added:' : 'Added'} ${F.amountText({ food, ...a })}`); }
  const it = [{ food: F.bare(food), qty: a.qty, u: a.u }], s = st.plan && st.repeat ? await F.repeat(it, st.date, st.min, st.repeat) : null;
  const rows = s ? [] : await F.log(it, st.date, st.min, st.plan);
  if (!st.plan) land(st.date, st.min);
  refill(st);
  undoable(`${st.plan ? 'Planned' : 'Logged'} ${F.amountText({ food, ...a })} ${food.name}`, async () => { if (s) await F.stopRepeat(s.id); else await S.delMany('foodlog', rows.map((r) => r.id)); });
};
// tapping + or the filter leaves the keyboard as it is
document.addEventListener('mousedown', (e) => { if (e.target.closest?.('#food-res .fplus, [data-act=foodfit]')) e.preventDefault(); });
// with the keyboard up there's little room, so everything above the search box steps aside (style.css, .kb)
let tall = { w: innerWidth, h: innerHeight };
addEventListener('resize', () => {
  if (innerWidth !== tall.w) tall = { w: innerWidth, h: innerHeight };
  tall.h = Math.max(tall.h, innerHeight);
  document.documentElement.classList.toggle('kb', innerHeight < tall.h * 0.78);
});
// supplement labels first, then USDA's branded foods; one failing doesn't lose the other
const suppBrands = async (q) => { const r = await Promise.allSettled([D.searchSupps(q), D.searchBrands(q)]); if (r.every((x) => x.status === 'rejected')) throw r[0].reason; return r.flatMap((x) => x.value || []); };
A.foodbrands = async () => {
  const st = top(), q = st.q.trim();
  st.brands = { q, busy: true }; fill(st);
  let got;
  try {
    got = { q, list: st.supp ? await suppBrands(q) : await D.searchBrands(q) };
    const r = !st.supp && !got.list.length && D.respelled(q);
    if (r) got.list = await D.searchBrands(r);
  } catch (e) { got = { q, err: navigator.onLine === false ? 'You\'re offline. Brands need a connection.' : `Couldn't search brands: ${e.message || e}` }; }
  if (st.q.trim() !== q) return; // you've typed on since
  st.brands = got;
  if (top() === st) fill(st);
};
A.foodquick = () => {
  const st = top(), q = st.quick;
  const n = { ...F.zero(), p: dec(q.p), c: dec(q.c), f: dec(q.f), al: dec(q.al) };
  n.kcal = dec(q.kcal) || F.kcalOf(n);
  if (!n.kcal) return toast('Enter calories or macros first');
  add(st, { ref: '', name: (q.name || '').trim() || 'Quick add', base: 1, n, sv: [] }, { qty: 1, u: 'serving' });
  st.quick = {}; renderLayer(); toast('Added');
};
A.foodcode = async () => {
  const st = top(), code = (st.code || '').replace(/\D/g, '');
  if (code.length < 6) return toast('Type the whole number');
  st.code = code; st.busy = true; st.scanMsg = ''; renderLayer();
  let food = F.byCode(code);
  try { food ||= await D.lookupCode(code); if (!food) st.scanMsg = 'Neither database has this product.'; }
  catch (e) { st.scanMsg = navigator.onLine === false ? 'You\'re offline, and this isn\'t a food you\'ve logged before.' : `Couldn't look it up: ${e.message || e}`; }
  st.busy = false;
  if (top() !== st) return;
  if (!food) return renderLayer();
  if (st.picks && !food.ask) return choose(st, food);
  const a = F.usualAmount(food, st.min);
  push({ type: 'fooditem', mode: 'new', from: st, food, qty: String(a.qty), u: a.u });
};
A.foodscan = async () => {
  const st = top();
  try { const code = await scanBarcode(); if (!code || top() !== st) return; st.tab = 'scan'; st.code = code; await A.foodcode(); }
  catch (e) { toast(`Scanner: ${e.message || e}`); }
};
// a photo, shrunk to what Claude can use, then straight to the plate, the food form or the barcode lookup
export async function shrink(file, max = 1568) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url;
    await img.decode().catch(() => { throw new Error('That picture could not be opened.'); });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85).split(',')[1];
  } finally { URL.revokeObjectURL(url); }
}
// a label, read on the phone: its numbers go in the food form beside the picture, for you to check. When the barcode
// wasn't in either database, the new food gets it.
const fromLabel = (st, lines, shot) => { const r = readLabel(lines); push({ type: 'foodedit', draft: { ...r.draft, code: st.scanMsg && st.code ? st.code : '' }, check: r.check, read: true, shot }); };
A.labelsample = () => fromLabel(top(), SAMPLE);
A.labelzoom = (_, el) => el.classList.toggle('big');
document.addEventListener('change', async (ev) => {
  const el = ev.target, st = top();
  if (!['label-photo', 'label-photo2'].includes(el.id) || !el.files?.[0] || st?.type !== 'foodadd') return;
  const file = el.files[0];
  st.labelErr = ''; st.reading = 'label'; renderLayer();
  let shot, lines, err = '';
  try { shot = await shrink(file, 2400); lines = await readText(shot); } catch (e) { err = e.message || String(e); }
  st.reading = false;
  if (top() !== st) return;
  try { if (!err) return fromLabel(st, lines, shot); } catch (e) { err = e.message; }
  st.labelErr = err; renderLayer();
});
document.addEventListener('change', async (ev) => {
  const el = ev.target, st = top();
  if (!['food-photo', 'food-photo2'].includes(el.id) || !el.files?.[0] || st?.type !== 'foodadd') return;
  const file = el.files[0];
  st.photoErr = ''; st.reading = 'photo'; renderLayer();
  let r = null;
  try { r = await D.readPhoto(await shrink(file), 'image/jpeg', st.note); } catch (e) { st.photoErr = navigator.onLine === false ? 'You\'re offline. Reading a photo needs a connection.' : e.message || String(e); }
  st.reading = false;
  if (!ui.stack.includes(st)) return;
  if (r?.kind === 'meal') { for (const x of r.items) add(st, x.food, x); st.note = ''; }
  if (top() !== st) return;
  if (r?.kind === 'meal') return st.into || st.picks ? pop() : push({ type: 'foodplate', from: st });
  if (r?.kind === 'label') return push({ type: 'foodedit', draft: r.draft });
  if (r?.kind === 'barcode') { st.code = r.code; return A.foodcode(); }
  renderLayer();
});
A.fooddescribe = async () => {
  const st = top();
  if (!st.text.trim()) return toast('Write what you had first');
  st.busy = true; st.descErr = ''; renderLayer();
  try { const l = await D.describe(st.text.trim()); for (const x of l) add(st, x.food, x); st.text = ''; st.busy = false; if (top() === st) { if (st.into || st.picks) pop(); else push({ type: 'foodplate', from: st }); } }
  catch (e) { st.descErr = e.message || String(e); st.busy = false; if (top() === st) renderLayer(); }
};
const logPlate = async (st) => {
  if (!plate.length) return;
  const n = plate.length, kept = plate, kind = mode, what = `${n} food${n === 1 ? '' : 's'}`;
  const s = st.plan && st.repeat ? await F.repeat(plate, st.date, st.min, st.repeat) : null, rows = s ? [] : await F.log(plate, st.date, st.min, st.plan);
  if (!st.plan) land(st.date, st.min);
  plate = []; savePlate();
  st0.date = st.date; ui.stack = []; ui.tab = 'food'; render();
  undoable(!st.plan ? `Logged ${what}` : `Planned ${what}${st.repeat ? `, ${repeatText(st.repeat)}` : ''}`, async () => { if (s) await F.stopRepeat(s.id); else await S.delMany('foodlog', rows.map((r) => r.id)); usePlate(kind); plate = kept; savePlate(); });
};
A.foodlogplate = () => logPlate(top().from || top());

// ---- the plate
export function sheetFoodPlate(st) {
  const n = F.sum(plate);
  return `${sheetHead(st.from.plan ? 'Plan' : 'Plate', plate.length ? '<button class="chip ghost" data-act="foodplateclear">Clear</button>' : '')}${banner(st.from)}<div class="scroll flogger">
    ${plate.map((e, i) => { const x = F.nutrition(e); return `<div class="ffood"><button class="fmain" data-act="foodplateitem" data-i="${i}"><span><b>${esc(F.nameOf(e.food))}</b><small>${esc(F.amountText(e))}${e.food.est ? ' · estimate' : ''}</small></span><span class="fnum"><b>${r0(x.kcal)}</b><small>${r0(x.p)} P</small></span></button><button class="fplus" data-act="foodplatedel" data-i="${i}" aria-label="Take ${esc(F.nameOf(e.food))} off the plate">${icon('x')}</button></div>`; }).join('') || '<p class="muted center fhint">Your plate is empty.</p>'}
    ${plate.length && st.from.plan ? repeatPick(st.from) : ''}${plate.length ? `<div class="card">${nutTable(n)}</div><button class="wide" data-act="foodplaterecipe">Save as a recipe</button>` : ''}</div>
    ${plate.length ? `<div class="ffoot"><button data-act="back">Add more</button><button class="primary" data-act="foodlogplate">${st.from.plan ? 'Plan' : 'Log'}</button></div>` : ''}`;
}
A.foodplate = () => push({ type: 'foodplate', from: top() });
A.foodplatedel = (d) => { plate.splice(d.i, 1); savePlate(); renderLayer(); };
A.foodplateclear = async () => { if (await confirmBox('Clear the plate?', 'Clear', true)) { plate = []; savePlate(); pop(); } };
A.foodplateitem = (d) => { const e = plate[d.i]; push({ type: 'fooditem', mode: 'plate', i: Number(d.i), from: top().from, food: e.food, qty: String(e.qty), u: e.u }); };
A.foodplaterecipe = () => push({ type: 'recipe', draft: { name: '', serves: 1, items: structuredClone(plate) } });

// ---------------------------------------------------------------- one food
// all: a supplement's, with its vitamins and minerals and without the macros it has none of
const nutTable = (n, all) => { const rows = [['Calories', n.kcal, 'kcal', 0], ['Protein', n.p, 'g', 1], ['Carbs', n.c, 'g', 1], ['Fiber', n.fi, 'g', 1], ['Sugar', n.su, 'g', 1], ['Fat', n.f, 'g', 1], ['Saturated fat', n.sf, 'g', 1], ['Sodium', n.na, 'mg', 0], ...(n.al ? [['Alcohol', n.al, 'g', 1]] : []), ...(n.caf >= 1 ? [['Caffeine', n.caf, 'mg', 0]] : []), ...(all ? F.MICROS.slice(1).filter(([k]) => n[k] > 0).map(([k, l, u]) => [l, n[k], u, n[k] < 10 ? 2 : 1]) : [])].filter(([, v]) => !all || v > 0).map(([l, v, u, d]) => `<div><dt>${l}</dt><dd>${C.num(v, d)} ${u}</dd></div>`).join(''); return rows ? `<dl class="fnut">${rows}</dl>` : '<p class="muted small">No calories, vitamins or minerals listed.</p>'; };
// a pill listed without what one weighs counts for nothing until you've given its calories
const dosedFood = (st) => (st.food.ask ? (dec(st.cal) > 0 && st.food.ask.kcal > 0 ? dosed(st.food, dec(st.cal)) : null) : st.food);
function itemOut(st) {
  const food = dosedFood(st);
  if (!food) return '';
  const e = { food, qty: dec(st.qty), u: st.u }, n = F.nutrition(e);
  const date = st.date || st.from?.date;
  const picked = st.mode === 'pick' || st.from?.picks, planned = picked || st.from?.plan || S.get('foodlog', st.id)?.plan;
  const t = date && !st.into && !st.from?.into && !st.from?.staple && !st.from?.supp && F.targetOn(date);
  let day = '';
  if (t) {
    const others = F.sum([...(planned ? F.allOn(date) : F.onDay(date)).filter((x) => x.id !== st.id), ...(st.mode === 'entry' ? [] : plate.filter((_, i) => !(st.mode === 'plate' && i === st.i))), ...(picked ? picksOn(date).filter((_, i) => !(st.mode === 'pick' && i === st.i)) : [])]), sup = F.suppsOn(date);
    for (const l of sup) { others.kcal += l.n.kcal || 0; others.p += l.n.p || 0; }
    day = `<p class="muted small">${planned ? 'Your day with everything planned' : 'Your day with this'}: ${[t.kcal ? `${r0(others.kcal + n.kcal)} of ${r0(t.kcal)} kcal` : '', t.p ? `${r0(others.p + n.p)} of ${r0(t.p)} g protein` : ''].filter(Boolean).join(', ')}</p>`;
  }
  return `<div class="fitem"><b>${r0(n.kcal)}<small>kcal</small></b><span><b>${C.num(n.p, 1)}</b> protein</span><span><b>${C.num(n.c, 1)}</b> carbs</span><span><b>${C.num(n.f, 1)}</b> fat</span></div>${day}<div class="card">${nutTable(n, !!st.from?.supp || !!st.food.ask)}</div>`;
}
const askDose = (st) => { const u = st.food.sv[0].l, one = u === 'serving' ? 'one serving' : `one ${u}`; return `<div class="card"><b>What's in ${one}?</b><p class="muted small">This listing has numbers for 100 g and not for ${one}.</p>${st.food.ask.kcal > 0 ? `<label class="lab" for="fi-cal">Calories in ${one}, from the label</label><input id="fi-cal" data-fin="dose" inputmode="decimal" value="${esc(st.cal || '')}" placeholder="e.g. 15">` : st.from?.supp ? '<button class="wide" data-act="suppown">Copy it from the label</button>' : '<p class="small">Tap Fix its numbers to copy them from the label.</p>'}</div>`; };
export function sheetFoodItem(st) {
  const f = st.food, us = F.unitsOf(f);
  if (!us.some((x) => x.u === st.u)) st.u = us[0].u;
  const own = f.ref && S.get('foods', f.ref);
  const src = f.est ? 'Estimated by AI' : f.web ? `Published on ${f.web}` : own?.kind === 'recipe' ? 'Your recipe' : own?.kind === 'custom' ? 'Your food' : f.ref.startsWith('sr:') ? 'USDA' : f.ref.startsWith('fdc:') ? (f.brand ? 'USDA branded foods' : 'USDA') : f.ref.startsWith('off:') ? 'Open Food Facts' : f.ref.startsWith('mf:') ? 'From MacroFactor' : f.ref.startsWith('dsld:') ? 'NIH supplement labels' : f.ref.startsWith('lab:') ? 'Copied from its label' : f.ref.startsWith('sup:') ? 'Typical amounts. Check your label' : 'Quick add';
  const star = f.ref ? `<button class="icon ${F.isFav(f) ? 'fav' : ''}" data-act="foodfav" aria-pressed="${F.isFav(f)}" aria-label="Favourite">${icon('star')}</button>` : '';
  const tools = st.from?.supp ? '' : [
    st.mode === 'entry' && S.get('foodsched', S.get('foodlog', st.id)?.sched) ? '<button data-act="fistoprepeat">Stop repeating</button>' : '',
    own?.kind === 'custom' ? '<button data-act="foodown">Edit food</button>' : '', own?.kind === 'recipe' ? '<button data-act="recipeopen">Edit recipe</button>' : '',
    own?.kind === 'recipe' && st.mode !== 'recipe' ? '<button data-act="foodexplode">Split into ingredients</button>' : '',
    f.ref ? '<button data-act="fishort">Short name</button>' : '',
    f.ref && !st.from?.staple && !f.ref.startsWith('caf:') ? `<button data-act="fistaple">${own?.stock ? 'Remove from staples' : 'Add to staples'}</button>` : '',
    !own || own.kind === 'saved' ? '<button data-act="foodcopyown">Fix its numbers</button>' : '',
  ].join('');
  const e0 = st.mode === 'entry' && S.get('foodlog', st.id);
  const foot = { new: st.from?.supp ? '<button class="primary" data-act="fiadd">Add to my supplements</button>' : st.from?.staple ? '<button class="primary" data-act="fiadd">Add to staples</button>' : st.into || st.from?.into ? '<button class="primary" data-act="fiadd">Add to recipe</button>' : st.from?.picks ? '<button class="primary" data-act="fiadd">Add to my day</button>' : `<button data-act="fiadd">Add to plate</button><button class="primary" data-act="filog">${st.from?.plan ? 'Plan' : 'Log'}${plate.length ? ` ${plate.length + 1}` : ''}</button>`,
    entry: `<button class="danger" data-act="firemove">Remove</button><button class="${e0?.plan && st.date <= today() ? '' : 'primary'}" data-act="fisave">Save</button>${e0?.plan && st.date <= today() ? '<button class="primary" data-act="fihad">I had this</button>' : ''}`, plate: '<button class="primary" data-act="fisave">Save</button>', recipe: '<button class="primary" data-act="fisave">Save</button>', pick: '<button class="danger" data-act="pickgone">Remove</button><button class="primary" data-act="fisave">Save</button>' }[st.mode];
  return `${sheetHead(st.from?.supp ? 'Add supplement' : st.mode === 'new' ? 'Add food' : 'Edit amount', st.from?.supp ? '' : star)}<div class="scroll form">
    <h3 class="fname">${esc(F.nameOf(f))}</h3><p class="muted small">${[F.nameOf(f) !== f.name ? f.name : '', f.brand, src].filter(Boolean).map(esc).join(' · ')}</p>
    <div class="famt"><input id="fi-qty" data-fin="qty" inputmode="decimal" value="${esc(st.qty)}" aria-label="Amount"><select data-chg="fiunit" aria-label="Unit">${us.map((x) => `<option value="${esc(x.u)}" ${x.u === st.u ? 'selected' : ''}>${esc(x.u)}${f.base !== 1 && !/^(g|ml|oz|lb|fl oz)$/.test(x.u) ? ` (${C.num(x.g, 0)} ${f.vol ? 'ml' : 'g'})` : ''}</option>`).join('')}</select></div>
    ${st.mode === 'entry' ? `<div class="row2"><div><label class="lab">Day</label><input type="date" data-chg="fidate" value="${st.date}" aria-label="Day"></div><div><label class="lab">Time</label><input type="time" data-chg="fitime" value="${toClock(st.min)}" aria-label="Time"></div></div>` : ''}
    ${f.ask ? askDose(st) : ''}<div id="fi-out">${itemOut(st)}</div>${tools ? `<div class="btns">${tools}</div>` : ''}</div><div class="ffoot">${foot}</div>`;
}
A.foodedit1 = (d) => { const e = S.get('foodlog', d.id); push({ type: 'fooditem', mode: 'entry', id: e.id, food: e.food, qty: String(e.qty), u: e.u, date: e.date, min: e.min }); };
A.fiunit = (d) => {
  // keep the same weight when only the unit changes: 2 slices → 64 g
  const st = top(), g = F.grams({ food: st.food, qty: dec(st.qty), u: st.u });
  st.u = d.value;
  const q = g / F.unitOf(st.food, st.u).g;
  st.qty = String(Number(q.toFixed(q >= 20 ? 0 : 2)) || 1);
  renderLayer();
};
A.fidate = (d) => { if (d.value) { top().date = d.value; renderLayer(); } };
A.fitime = (d) => { top().min = fromClock(d.value); };
A.foodfav = async () => { await F.toggleFav(top().food); renderLayer(); };
const amount = (st) => { const qty = dec(st.qty), food = dosedFood(st); if (!food) { toast(st.food.ask.kcal > 0 ? 'Enter the calories from the label' : 'Copy the numbers from the label first'); return null; } st.food = food; if (!(qty > 0)) { toast('Enter an amount'); return null; } return { qty, u: st.u }; };
A.fishort = async () => {
  const st = top(), f = st.food, now = F.nameOf(f);
  let name = now === f.name ? '' : now;
  const p = modal(`<label class="lab" for="fsn">Short name for ${esc(f.name)}</label><input id="fsn" maxlength="40" value="${esc(name)}" placeholder="${esc(f.name.slice(0, 40))}" autocomplete="off"><p class="muted small">Shown wherever this food appears. You can still search for either name.</p><div class="btns">${name ? '<button data-m="clear">Use the full name</button>' : ''}<button class="primary" data-m="set">Save</button></div>`);
  $('#fsn').oninput = (e) => { name = e.target.value; };
  $('#fsn').focus();
  const v = await p;
  if (!v) return;
  await F.setName(f, v === 'clear' ? '' : name);
  render(); toast(v === 'clear' || !name.trim() ? 'Back to its full name' : 'Renamed');
};
A.fistaple = async () => { const st = top(), a = amount(st); if (!a) return; const had = S.get('foods', st.food.ref)?.stock; await L.setStaple(st.food, had ? null : a); renderLayer(); toast(had ? 'Removed from staples' : `Staple saved: ${F.amountText({ food: st.food, ...a })} a portion`); };
A.fiadd = async () => { const st = top(), a = amount(st); if (!a) return; await add(st.from, st.food, a); pop(); toast(st.from.supp ? `${st.food.name} added to ${st.from.some ? 'Sometimes' : 'Daily'}` : 'Added'); };
A.filog = async () => { const st = top(), a = amount(st); if (!a) return; add(st.from, st.food, a); await logPlate(st.from); };
A.fisave = async () => {
  const st = top(), a = amount(st);
  if (!a) return;
  if (st.mode === 'entry') await S.put('foodlog', { ...S.get('foodlog', st.id), ...a, date: st.date, min: st.min, ...(st.date > today() ? { plan: true } : {}) });
  if (st.mode === 'plate') { plate[st.i] = { ...plate[st.i], ...a }; savePlate(); }
  if (st.mode === 'pick') setPicks(st.date, picksOn(st.date).map((e, i) => (i === st.i ? L.pick(st.food, a) : e)));
  if (st.mode === 'recipe') st.into.draft.items[st.i] = { ...st.into.draft.items[st.i], ...a };
  pop();
};
A.firemove = async () => { const undo = await F.remove([top().id]); pop(); undoable('Removed', undo); };
A.foodexplode = async () => {
  const st = top(), a = amount(st), items = a && F.explode({ food: st.food, ...a });
  if (!items) return;
  if (st.mode === 'entry') { const old = S.get('foodlog', st.id); await F.log(items, old.date, old.min, !!old.plan); await S.del('foodlog', old.id); }
  else if (st.mode === 'plate') { plate.splice(st.i, 1, ...items); savePlate(); }
  else if (st.mode === 'pick') setPicks(st.date, items.reduce((l, it) => L.pickAdd(l, it.food, it), picksOn(st.date).filter((_, i) => i !== st.i)));
  else for (const it of items) add(st.from, it.food, it);
  pop(); toast(`Split into ${items.length} ingredients`);
};

// ---------------------------------------------------------------- your own foods
const FIELDS = [['kcal', 'Calories'], ['p', 'Protein (g)'], ['c', 'Carbs (g)'], ['f', 'Fat (g)'], ['fi', 'Fiber (g)'], ['su', 'Sugar (g)'], ['sf', 'Saturated fat (g)'], ['na', 'Sodium (mg)'], ['caf', 'Caffeine (mg)'], ...F.MICROS.slice(1).map(([k, l, u]) => [k, `${l} (${u})`])];
// the form works per serving, as on a label
const toDraft = (f) => {
  const s = f.sv?.[0] || { l: f.vol ? '100 ml' : f.base === 1 ? 'serving' : '100 g', g: f.base === 1 ? 1 : 100 }, k = s.g / (f.base || 100);
  return { name: f.name, brand: f.brand || '', serving: s.l, weight: f.base === 1 ? '' : C.num(s.g, 1), vol: !!f.vol, code: f.code || '', rest: (f.sv || []).slice(1), ...Object.fromEntries(FIELDS.map(([x]) => [x, f.n[x] ? String(Number((f.n[x] * k).toFixed(x === 'kcal' || x === 'na' ? 0 : x.length > 1 && F.MICROS.some((m) => m[0] === x) ? 2 : 1))) : ''])) };
};
export function fromDraft(d) {
  const w = dec(d.weight), k = w > 0 ? 100 / w : 1;
  const n = { ...F.zero(), ...Object.fromEntries(FIELDS.map(([x]) => [x, dec(d[x]) * k])) };
  if (!String(d.kcal || '').trim()) n.kcal = F.kcalOf(n);
  const rest = w > 0 ? d.rest || [] : [];
  return { name: d.name.trim(), brand: (d.brand || '').trim(), base: w > 0 ? 100 : 1, ...(d.vol && w > 0 ? { vol: true } : {}), n, sv: [{ l: F.servingName(d.serving), g: w > 0 ? w : 1 }, ...rest], ...(d.code ? { code: d.code.replace(/\D/g, '') } : {}) };
}
export function sheetFoodEdit(st) {
  const d = st.draft;
  const f = (k, l, mode = 'decimal', ph = '') => `<div><label class="lab" for="fe-${k}">${l}</label><input id="fe-${k}" data-fin="draft" data-f="${k}" inputmode="${mode}" value="${esc(d[k] ?? '')}" placeholder="${ph}"></div>`;
  const pairs = [];
  const all = [...FIELDS.slice(0, 9), null, ...FIELDS.slice(9)];
  for (let i = 0; i < all.length; i += 2) pairs.push(`<div class="row2">${f(...all[i])}${all[i + 1] ? f(...all[i + 1]) : '<div></div>'}</div>`);
  return `${sheetHead(st.id ? 'Edit food' : st.from ? 'Fix its numbers' : 'New food')}<div class="scroll form">
    ${st.read ? `${st.shot ? `<button class="fshot" data-act="labelzoom" aria-label="Zoom the picture"><img src="data:image/jpeg;base64,${st.shot}" alt="The label you photographed"></button>` : ''}<div class="card fread">${(st.check || []).map((x) => `<p class="fwarn">${esc(x)}</p>`).join('')}<p class="muted small">${st.shot ? 'Read from your picture. Compare each number with the label, then add a name.' : 'A sample label, to show how it works. The phone app reads yours.'}</p></div>` : ''}
    ${f('name', 'Name', 'text')}${f('brand', 'Brand (optional)', 'text')}
    <div class="row2">${f('serving', 'One serving is', 'text', 'e.g. bar, scoop')}${f('weight', `Its weight (${d.vol ? 'ml' : 'g'}, optional)`)}</div>
    <p class="muted small">With a weight you can also log it in ${d.vol ? 'ml and cups' : 'grams and ounces'}.</p>
    <h2>In one serving</h2>${pairs.slice(0, 5).join('')}<details class="acc"><summary><b>Vitamins and minerals</b><span class="muted small">Optional</span></summary><div class="accbody">${pairs.slice(5).join('')}</div></details>${f('code', 'Barcode (optional)', 'numeric')}
    ${st.id ? '<p class="muted small">A new name shows everywhere, past days too. If you change the numbers, you choose whether what\'s already logged changes.</p><button class="danger wide" data-act="foodowndel">Delete this food</button>' : ''}</div>
    <div class="ffoot"><button class="primary" data-act="foodownsave">${st.id || st.from ? 'Save' : 'Create'}</button></div>`;
}
const logger = () => ui.stack.findLast((s) => s.type === 'foodadd');
A.foodnew = (d) => { const st = top(); push({ type: 'foodedit', draft: { name: st.tab === 'search' ? st.q.trim() : '', serving: '', code: d.code ? st.code : '' } }); };
A.foodown = () => { const f = S.get('foods', top().food.ref); push({ type: 'foodedit', id: f.id, draft: toDraft(f) }); };
// your corrected copy is used wherever the original would come up from then on
A.foodcopyown = () => { const f = top().food, had = f.ref && S.data.foods.find((x) => x.from === f.ref); push(had ? { type: 'foodedit', id: had.id, draft: toDraft(had) } : { type: 'foodedit', draft: toDraft(f), from: f.ref || '', src: f }); };
A.foodownsave = async () => {
  const st = top();
  if (!st.draft.name?.trim()) return toast('Give it a name');
  const old = st.id && S.get('foods', st.id), id = st.id || 'my:' + S.uid();
  const f = { ...fromDraft(st.draft), id, ref: id, kind: 'custom', fav: !!old?.fav, ...(old?.stock ? { stock: old.stock } : {}), ...(old?.from || st.from ? { from: old?.from || st.from } : {}) };
  // the form rounds: numbers you didn't touch stay exactly what they were
  const src = old ? F.asFood(old) : st.src, was = src && toDraft(src);
  if (was && was.vol === !!st.draft.vol && ['weight', ...FIELDS.map(([x]) => x)].every((x) => String(st.draft[x] ?? '') === was[x])) { f.n = { ...F.zero(), ...src.n }; f.base = src.base || 100; f.sv[0].g = src.sv?.[0]?.g || f.base; }
  if (!f.n.kcal && !f.n.p && !f.n.c && !f.n.f && !(await confirmBox('This food has no calories or macros. Save it anyway?', 'Save'))) return;
  const late = (old || f.from ? F.outdated(f) : []).length;
  const all = late && await modal(`<b>Use the new numbers on ${late === 1 ? 'the entry' : `the ${late} entries`} already logged or planned?</b><p class="muted small">Those days' totals will change.</p><div class="btns col2"><button data-m="no">Only from now on</button><button class="primary" data-m="yes">Update ${late === 1 ? 'it' : 'them'} too</button></div>`);
  if (late && !all) return; // closed without choosing: still editing
  await S.put('foods', f);
  if (!old && f.from) await F.moveName(f.from, f);
  const fix = await F.syncFoods([f], all === 'yes');
  fixAll(fix);
  ui.stack.pop();
  const below = top(), log = logger();
  if (below?.type === 'fooditem' && below.mode === 'new') { below.food = f; below.u = f.sv[0].l; if (!old) below.qty = '1'; } // edited from its page: show the new numbers
  else if (below?.type === 'fooditem') { const e = below.mode === 'entry' && S.get('foodlog', below.id), x = e || fix({ food: below.food, qty: dec(below.qty), u: below.u }); below.food = x.food; below.u = x.u; }
  else if (!old && log?.picks) choose(log, f);
  else if (!old && log) push({ type: 'fooditem', mode: 'new', from: log, food: f, qty: '1', u: f.sv[0].l });
  render(); toast('Saved');
};
A.foodowndel = async () => {
  if (!(await confirmBox('Delete this food? What you\'ve already logged stays.', 'Delete', true))) return;
  const id = top().id;
  await S.del('foods', id);
  ui.stack = ui.stack.filter((s) => s.type !== 'foodedit' && s.type !== 'recipe' && !(s.type === 'fooditem' && s.food.ref === id));
  render(); toast('Deleted');
};

// ---------------------------------------------------------------- recipes
export function sheetRecipe(st) {
  const d = st.draft, t = F.sum(d.items), k = 1 / (dec(d.serves) || 1);
  const per = Object.fromEntries(F.NUTS.map((x) => [x, t[x] * k]));
  return `${sheetHead(d.id ? 'Recipe' : 'New recipe')}<div class="scroll form">
    <label class="lab" for="rc-name">Name</label><input id="rc-name" data-fin="recipe" data-f="name" value="${esc(d.name)}" placeholder="e.g. Turkey chili">
    <div class="row2"><div><label class="lab" for="rc-serves">Servings it makes</label><input id="rc-serves" data-fin="recipe" data-f="serves" inputmode="decimal" value="${esc(d.serves)}"></div><div><label class="lab" for="rc-weight">Finished weight (g)</label><input id="rc-weight" data-fin="recipe" data-f="weight" inputmode="decimal" value="${esc(d.weight || '')}" placeholder="optional"></div></div>
    <p class="muted small">Weigh the finished dish to log it by the gram as well.</p>
    <h2>Ingredients</h2>
    ${d.items.map((e, i) => { const n = F.nutrition(e); return `<div class="ffood"><button class="fmain" data-act="recipeitem" data-i="${i}"><span><b>${esc(F.nameOf(e.food))}</b><small>${esc(F.amountText(e))}</small></span><span class="fnum"><b>${r0(n.kcal)}</b><small>${r0(n.p)} P</small></span></button><button class="fplus" data-act="recipedel" data-i="${i}" aria-label="Remove ${esc(F.nameOf(e.food))}">${icon('x')}</button></div>`; }).join('')}
    <button class="wide" data-act="recipeadd">Add ingredient</button>
    <div class="card"><b>One serving</b><div id="rc-out">${nutTable(per)}</div></div>
    <label class="lab" for="rc-notes">Steps or notes</label><textarea id="rc-notes" data-fin="recipe" data-f="notes" rows="3">${esc(d.notes || '')}</textarea>
    ${d.id ? '<button class="danger wide" data-act="recipedelete">Delete recipe</button>' : ''}</div>
    <div class="ffoot"><button class="primary" data-act="recipesave">Save recipe</button></div>`;
}
A.recipenew = () => push({ type: 'recipe', draft: { name: '', serves: 1, items: [] } });
A.recipeopen = () => push({ type: 'recipe', draft: structuredClone(S.get('foods', top().food.ref)) });
A.recipeadd = () => push({ type: 'foodadd', tab: 'search', q: '', date: st0.date, min: F.nowMin(), lib: 'fav', quick: {}, text: '', into: top() });
A.recipeitem = (d) => { const st = top(), e = st.draft.items[d.i]; push({ type: 'fooditem', mode: 'recipe', i: Number(d.i), into: st, food: e.food, qty: String(e.qty), u: e.u }); };
A.recipedel = (d) => { top().draft.items.splice(d.i, 1); renderLayer(); };
A.foodtorecipe = () => push({ type: 'recipe', draft: { name: '', serves: 1, items: [...st0.sel].map((id) => S.get('foodlog', id)).filter(Boolean).map((e) => ({ food: F.bare(e.food), qty: e.qty, u: e.u })) } });
A.recipedelete = async () => { top().id = top().draft.id; await A.foodowndel(); };
A.recipesave = async () => {
  const d = top().draft;
  if (!d.name.trim()) return toast('Give it a name');
  if (!d.items.length) return toast('Add an ingredient first');
  const id = d.id || 'my:' + S.uid();
  const r = { ...d, id, kind: 'recipe', name: d.name.trim(), serves: dec(d.serves) || 1, weight: dec(d.weight), notes: (d.notes || '').trim() };
  await S.put('foods', r);
  const fix = await F.syncFoods([r]);
  fixAll(fix);
  ui.stack.pop();
  const below = top();
  if (below?.type === 'fooditem' && below.mode !== 'new') below.food = fix({ food: below.food }).food;
  if (below?.type === 'fooditem' && below.food.ref === id && below.mode === 'new') below.food = F.recipeFood(r);
  st0.sel.clear(); render(); toast('Recipe saved');
};

// ---- typing: update what depends on it without redrawing the field
document.addEventListener('input', (ev) => {
  const el = ev.target, k = el.dataset?.fin, st = top();
  if (!k || !st) return;
  const v = el.value;
  if (k === 'q') { st.q = v; st.more = false; fill(st); brandsSoon(st); $('#layer .flogger')?.scrollTo(0, 0); }
  if (k === 'code') st.code = v;
  if (k === 'note') st.note = v;
  if (k === 'text') st.text = v;
  if (k === 'dose') { st.cal = v; $('#fi-out').innerHTML = itemOut(st); }
  if (k === 'qty') { st.qty = v; const o = $('#fi-out'); if (o) o.innerHTML = itemOut(st); }
  if (k === 'quick') { st.quick[el.dataset.f] = el.dataset.f === 'name' ? v : dec(v) ? v : ''; const c = $('#fq-kcal'); if (c && el !== c) c.placeholder = r0(F.kcalOf(Object.fromEntries(['p', 'c', 'f', 'al'].map((x) => [x, dec(st.quick[x])])))); }
  if (k === 'target') { st.t[el.dataset.f] = dec(v); const o = $('#ft-out'), t = st.t; if (o) o.textContent = targetNote(t); }
  if (k === 'draft') st.draft[el.dataset.f] = v;
  if (k === 'recipe') { st.draft[el.dataset.f] = v; if (el.dataset.f === 'serves') { const t = F.sum(st.draft.items), s = dec(v) || 1; $('#rc-out').innerHTML = nutTable(Object.fromEntries(F.NUTS.map((x) => [x, t[x] / s]))); } }
});

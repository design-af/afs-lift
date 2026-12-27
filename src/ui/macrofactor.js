// AFS Lift UI: bringing in food history and custom foods from MacroFactor. The rules are in src/macrofactor.js.
import * as S from '../store.js';
import * as F from '../food.js';
import * as C from '../calc.js';
import * as M from '../macrofactor.js';
import { A, top, ui } from './state.js';
import { esc, pop, push, render, renderLayer, sheetHead, shortDate, toastAction } from './core.js';

const r0 = (v) => C.num(v, 0);
const count = (n, w) => `${r0(n)} ${w}${n === 1 ? '' : 's'}`;
A.mfimport = () => push({ type: 'mfimport', log: null, custom: null, also: new Set(), whole: {}, err: [] });

const dayRow = (st, d) => `<label class="check wodd"><input type="checkbox" data-chg="mfwhole" data-d="${d.date}" ${M.counted(d, st.whole) ? 'checked' : ''}><span><b>${shortDate(d.date)}</b><small>${r0(d.kcal)} kcal, ${count(d.count, 'food')}</small></span></label>`;
const foodRow = (f) => {
  const x = F.asFood(f), u = F.unitsOf(x)[0], n = F.nutrition({ food: x, qty: u.q, u: u.u });
  return `<div class="card brow"><span class="mfname">${esc(f.name)}<small>${f.kind === 'recipe' ? `Recipe, ${f.items[0].food.ref ? count(f.items.length, 'ingredient') : 'as its total'}` : esc(F.amountText({ food: x, qty: u.q, u: u.u }))}${f.via ? `, from ${esc(f.via)}` : ''}</small></span><b>${r0(n.kcal)} kcal</b></div>`;
};
export function sheetMfImport(st) {
  const some = st.log || st.custom;
  const pick = `<label class="filebtn ${some ? '' : 'primary'}">${!some ? 'Choose the files' : st.log && st.custom ? 'Choose different files' : `Add the ${st.log ? 'custom foods' : 'food log'} file`}<input type="file" id="mf-file" multiple accept=".csv,.xlsx,text/csv,text/comma-separated-values,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden></label>`;
  const errs = st.err.map((e) => `<p class="small fwarn">${esc(e)}</p>`).join('');
  if (!some) return `${sheetHead('From MacroFactor')}<div class="scroll form"><p>Pick both files you exported: the food log (.csv) and the one with your custom foods and recipes (.xlsx). You see what's in them before anything is saved.</p>${errs}${pick}</div>`;
  const p = M.plan(st), n = p.entries.length, own = p.recipes.length + p.foods.length, days = p.days.filter((d) => d.list.length && !d.skip), ask = days.filter((d) => !d.said);
  const light = ask.filter((d) => d.light), rest = ask.filter((d) => !d.light), out = ask.filter((d) => !M.counted(d, st.whole)).length;
  const old = p.days.reduce((a, d) => a + d.count - d.list.length, 0);
  return `${sheetHead('From MacroFactor')}<div class="scroll form">${errs}
    ${st.log ? `<p class="flead">${count(n, 'food')} on ${count(days.length, 'day')}</p><p class="muted small">${shortDate(p.days[0].date)} to ${shortDate(p.days.at(-1).date)}, at the times you logged them. Days you didn't log stay empty.${old ? ` ${count(old, 'food')} already brought in.` : ''}</p>` : ''}
    ${p.clash.length ? `<h2>Days with food here already</h2><p class="muted small">Left as they are, so nothing counts twice. Tick a day to add MacroFactor's foods to it.</p>${p.clash.map((d) => `<label class="check wodd"><input type="checkbox" data-chg="mfalso" data-d="${d.date}" ${d.skip ? '' : 'checked'}><span><b>${shortDate(d.date)}</b><small>${d.here} here, ${d.list.length} from MacroFactor (${r0(F.sum(d.list).kcal)} kcal)</small></span></label>`).join('')}` : ''}
    ${light.length ? `<h2>Light days</h2><p class="muted small">Well under what you usually logged, so they stay out of your TDEE. Tick the ones that were everything you ate.</p>${light.map((d) => dayRow(st, d)).join('')}` : ''}
    ${rest.length ? `<details class="acc" data-mf="rest" ${st.rest ? 'open' : ''}><summary><b>${light.length ? 'The other' : 'All'} ${count(rest.length, 'day')}</b><span class="muted small">Count toward your TDEE. Untick any that are missing food</span></summary><div class="accbody">${rest.map((d) => dayRow(st, d)).join('')}</div></details>` : ''}
    ${own ? `<h2>Your foods and recipes</h2>${[...p.recipes, ...p.foods].map(foodRow).join('')}` : ''}
    ${p.foods.some((f) => f.filled) ? '<p class="muted small">MacroFactor leaves the numbers out for some custom foods. Those are filled in from the last time you logged them.</p>' : ''}
    ${p.had ? `<p class="muted small">${count(p.had, 'food')} already in your library.</p>` : ''}
    ${p.blank.length ? `<div class="card"><b>${p.blank.length} left out</b><p class="small">${p.blank.map(esc).join(', ')}. ${st.log ? 'No numbers in either file.' : 'No numbers in this file. Add the food log too, in case you logged them.'}</p></div>` : ''}
    ${pick}</div>
    <div class="ffoot"><button class="primary" data-act="mfbring" ${n || own ? '' : 'disabled'}>${n ? `Import ${count(n, 'food')}${out ? `, ${count(out, 'day')} left out of TDEE` : ''}` : own ? `Import ${count(own, 'food')}` : 'Nothing new to import'}</button></div>`;
}
A.mfwhole = (d) => { top().whole[d.d] = d.checked; renderLayer(); };
A.mfalso = (d) => { const s = top().also; if (d.checked) s.add(d.d); else s.delete(d.d); renderLayer(); };
A.mfbring = async () => {
  const st = top();
  if (st.saving) return;
  st.saving = true;
  const p = M.plan(st), undo = await M.bringIn(p, st.whole), n = p.entries.length, own = p.recipes.length + p.foods.length;
  pop(); render();
  if (ui.stack.length) renderLayer();
  toastAction([n ? count(n, 'food') : '', own ? `${own} for your library` : ''].filter(Boolean).join(' and ') + ' added', 'Undo', async () => { await undo(); render(); if (ui.stack.length) renderLayer(); }, 8000);
};
document.addEventListener('toggle', (ev) => { if (ev.target.dataset?.mf === 'rest' && top()?.type === 'mfimport') top().rest = ev.target.open; }, true);
document.addEventListener('change', async (ev) => {
  const el = ev.target;
  if (el.id !== 'mf-file' || !el.files?.length) return;
  const st = top(), files = [...el.files];
  st.err = [];
  for (const f of files) {
    try {
      const buf = await f.arrayBuffer(), b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
      if (b[0] === 0x50 && b[1] === 0x4b) st.custom = await M.readCustom(buf); // a spreadsheet is a zip
      else { st.log = M.readLog(new TextDecoder().decode(buf)); st.whole = {}; st.also = new Set(); }
    } catch (e) { st.err.push(files.length > 1 ? `${f.name}: ${e.message || e}` : e.message || String(e)); }
  }
  if (ui.stack.includes(st)) renderLayer();
});

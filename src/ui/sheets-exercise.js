// AFS Lift UI: sheets-exercise. Split from main.js; see src/main.js for boot.
import * as S from '../store.js';
import * as P from '../programs.js';
import * as C from '../calc.js';
import { maxBody } from './sheets-max.js';
import * as X from '../exlib.js';
import { MUSCLES, guessMuscles } from '../muscles.js';
import { A, top, ui } from './state.js';
import { $, W, blockOf, cat, dUnit, dateLabel, esc, ex, fmtSet, icon, isWeighted, prsFor, renderLayer, setsFor, setsOn, sheetHead, shortDate, today, unit, We, uOf } from './core.js';
import { graphBlock } from './views.js';
import { gvControls, gvFigure } from './gv-ui.js';
import { soreTag } from './sore.js';
import * as G from '../gvlib.js';
import * as T from '../ttf3d.js';

// ---- exercise picker
// A program slot's swaps: its own exercise, the program's alternates (by name, matched to yours by name or
// other name), and the ones you've swapped to before.
export function slotSwaps(p, item, wk) {
  const own = ex(P.itemAt(item, wk).exerciseId);
  const program = (item.subs || []).map((name) => ({ name, e: X.findByName(name) }));
  const mine = (item.mySubs || []).map(ex).filter(Boolean);
  return { own, program, mine };
}
export function pickerList(st) {
  const q = (st.q || '').trim().toLowerCase();
  const flagFor = ['log', 'swap', 'superset'].includes(st.purpose) ? (e) => soreTag(e, st.date || ui.date) : () => '';
  const row = (e) => `<button class="pickrow" data-act="pick" data-id="${e.id}" style="--cat:${cat(e).color}"><span>${esc(e.name)}${flagFor(e)}</span>${e.fav ? `<span class="fav">${icon('star')}</span>` : ''}</button>`;
  let subsHtml = '';
  if (st.purpose === 'swap' && !q) {
    // the exercise being swapped: from the workout screen (st.date/st.swapFor) or an exercise sheet below
    const below = ui.stack[ui.stack.length - 2];
    const xs = st.swapFor ? { date: st.date || ui.date, exId: st.swapFor } : below;
    const tagged = xs && setsOn(xs.date, xs.exId).find((s) => s.prog && s.item);
    const p = tagged && S.get('programs', tagged.prog);
    const item = p && P.findItem(p, tagged.item);
    const cur = xs?.exId;
    const sg = st.libReady ? X.swapSuggestions(cur) : { mine: [], more: [] };
    const taken = new Set([cur]);
    const slot = item ? slotSwaps(p, item, tagged.wk) : null;
    if (slot) {
      const rows = [];
      if (slot.own && slot.own.id !== cur) { rows.push(`<button class="pickrow" data-act="pick" data-id="${slot.own.id}" style="--cat:${cat(slot.own).color}"><span>${esc(slot.own.name)}</span><span class="muted small">program's exercise</span></button>`); taken.add(slot.own.id); }
      for (const x of slot.program) {
        if (x.e && taken.has(x.e.id)) continue;
        if (x.e) { taken.add(x.e.id); rows.push(`<button class="pickrow" data-act="pick" data-id="${x.e.id}" style="--cat:${cat(x.e).color}"><span>${esc(x.e.name)}</span><span class="muted small">program</span></button>`); }
        else rows.push(`<button class="pickrow" data-act="picknew" data-name="${esc(x.name)}"><span>${esc(x.name)}</span><span class="muted small">program · new</span></button>`);
      }
      for (const e of slot.mine) {
        if (taken.has(e.id)) continue;
        taken.add(e.id);
        rows.push(`<div class="pickrow2"><button class="pickrow" data-act="pick" data-id="${e.id}" style="--cat:${cat(e).color}"><span>${esc(e.name)}</span><span class="muted small">your swap</span></button><button class="icon sm" data-act="forgetsub" data-prog="${p.id}" data-item="${item.id}" data-id="${e.id}" aria-label="Forget ${esc(e.name)} as a swap">${icon('x')}</button></div>`);
      }
      if (rows.length) subsHtml = `<h2>Swaps for this slot</h2>${rows.join('')}`;
    }
    const mine = sg.mine.filter((x) => !taken.has(x.e.id));
    if (mine.length || sg.more.length) {
      subsHtml += `<h2>${sg.muscle ? `Also works your ${esc(sg.muscle)}` : 'Similar lifts'}</h2>`
        + mine.map((x) => `<button class="pickrow" data-act="pick" data-id="${x.e.id}" style="--cat:${cat(x.e).color}"><span>${esc(x.e.name)}</span><span class="muted small">${esc(x.eq)}</span></button>`).join('')
        + sg.more.map((l) => `<button class="pickrow" data-act="picknew" data-name="${esc(l.name)}"><span>${esc(l.name)}</span><span class="muted small">${esc(l.eq)}${l.eq ? ' · ' : ''}new</span></button>`).join('');
    }
  }
  if (q) {
    const hits = S.data.exercises.filter((e) => e.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
    return (hits.map(row).join('') || `<p class="muted">No match.</p>`) + `<button class="wide" data-act="newex" data-name="${esc(st.q)}">+ New exercise “${esc(st.q)}”</button>`;
  }
  if (st.cat) {
    const list = S.data.exercises.filter((e) => e.categoryId === st.cat).sort((a, b) => a.name.localeCompare(b.name));
    return list.map(row).join('') + `<button class="wide" data-act="newex">+ New exercise</button>`;
  }
  const favs = S.data.exercises.filter((e) => e.fav).sort((a, b) => a.name.localeCompare(b.name));
  if (subsHtml) return subsHtml + `<h2>Or anything else</h2>` + pickerRest(st, row, favs);
  return pickerRest(st, row, favs);
}
export function pickerRest(st, row, favs) {
  const recentIds = [...new Set([...S.data.sets].sort((a, b) => C.setOrder(b, a)).slice(0, 300).map((s) => s.exerciseId))].filter((id) => ex(id)).slice(0, 6);
  const cats = [...S.data.categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return `${favs.length ? `<h2>Favourites</h2>${favs.map(row).join('')}` : ''}
    ${recentIds.length ? `<h2>Recent</h2>${recentIds.map((id) => row(ex(id))).join('')}` : ''}
    <h2>Categories</h2>
    ${cats.map((c) => `<button class="pickrow cat" data-act="pickcat" data-id="${c.id}" style="--cat:${c.color}"><span>${esc(c.name)}</span><span class="muted">${S.data.exercises.filter((e) => e.categoryId === c.id).length}</span></button>`).join('')}
    <button class="wide" data-act="newex">+ New exercise</button>`;
}
export function sheetPicker(st) {
  const c = st.cat && S.get('categories', st.cat);
  st.after = (layer) => {
    if (st.purpose === 'swap' && !st.libReady) X.backfillLinks().then(() => { st.libReady = true; if (top() === st) { const el = $('#pick-list', layer); if (el) el.innerHTML = pickerList(st); } });
    else if (!st.cat && st.purpose !== 'swap') $('#pick-q', layer)?.focus({ preventScroll: true });
  };
  const was = st.purpose === 'swap' && ex(st.swapFor || ui.stack[ui.stack.length - 2]?.exId);
  return `${sheetHead(c ? esc(c.name) : was ? `Swap ${esc(was.name)} for` : 'Choose exercise')}
    <div class="searchwrap"><input id="pick-q" type="search" placeholder="Search exercises" value="${esc(st.q || '')}" autocomplete="off"></div>
    <div class="scroll" id="pick-list">${pickerList(st)}</div>`;
}

// ---- exercise screen: track / history / graph / records
export function prefill(st, e) {
  const sel = st.sel && S.get('sets', st.sel);
  if (sel) return sel;
  const todays = setsOn(st.date, e.id);
  const planned = todays.find((s) => !C.isDone(s));
  if (planned && (planned.kg || planned.reps || planned.dist || planned.secs)) return planned;
  const doneToday = todays.filter(C.isDone);
  if (doneToday.length) return doneToday[doneToday.length - 1];
  const prev = setsFor(e.id).filter((s) => s.date < st.date && C.isDone(s)).sort(C.setOrder);
  return prev[prev.length - 1] || { kg: 0, reps: 0, dist: 0, secs: 0 };
}

export function entryForm(st, e) {
  const p = prefill(st, e);
  const sel = st.sel && S.get('sets', st.sel);
  const h = Math.floor((p.secs || 0) / 3600), m = Math.floor(((p.secs || 0) % 3600) / 60), s = (p.secs || 0) % 60;
  const stepper = (id, label, val, mode) => `<label class="lab">${label}</label><div class="stepper">
      <button data-act="step" data-f="${id}" data-d="-1" aria-label="Less">−</button>
      <input id="${id}" inputmode="${mode}" value="${val}" autocomplete="off">
      <button data-act="step" data-f="${id}" data-d="1" aria-label="More">+</button></div>`;
  let fields = '';
  if (e.type === 'weight_reps') fields = stepper('in-w', `Weight (${unit()})`, p.kg ? W(p.kg) : '', 'decimal') + stepper('in-r', 'Reps', p.reps || '', 'numeric');
  else if (e.type === 'reps') fields = stepper('in-r', 'Reps', p.reps || '', 'numeric') + `<details class="addw"><summary>Add weight</summary>${stepper('in-w', `Added weight (${unit()})`, p.kg ? W(p.kg) : '', 'decimal')}</details>`;
  else {
    if (e.type === 'distance_time') fields += stepper('in-d', `Distance (${dUnit()})`, p.dist ? C.num(C.fromMetres(p.dist, dUnit()), 2) : '', 'decimal');
    fields += `<label class="lab">Time</label><div class="hms">
      <input id="in-h" inputmode="numeric" value="${h || ''}" placeholder="0"><span>h</span>
      <input id="in-m" inputmode="numeric" value="${m || ''}" placeholder="0"><span>m</span>
      <input id="in-s" inputmode="numeric" value="${s || ''}" placeholder="0"><span>s</span></div>`;
  }
  const isPlanned = sel && !C.isDone(sel);
  const mode = S.settings.effort;
  if (st.effort === undefined) st.effort = sel?.rpe || 0;
  if ((e.type === 'weight_reps' || e.type === 'reps') && mode !== 'off') {
    const choices = mode === 'rir' ? C.RIR_CHOICES.map((r) => [10 - r, r >= 5 ? '5+' : String(r)]) : C.RPE_CHOICES.map((r) => [r, String(r)]);
    fields += `<label class="lab">${mode === 'rir' ? 'Reps in reserve' : 'RPE'} <span class="muted small">optional${mode === 'rpe' ? ' · 10 = nothing left, 8 = 2 more in the tank' : ' · how many more you could have done'}</span></label>
      <div class="effort">${choices.map(([v, l]) => `<button class="${st.effort === v ? 'on' : ''}" data-act="effort" data-v="${v}">${l}</button>`).join('')}</div>`;
  }
  if (st.kind === undefined) st.kind = sel?.kind || '';
  if (e.type === 'weight_reps' || e.type === 'reps') {
    fields = `<div class="kinds">${[['', 'Working'], ['warm', 'Warm-up'], ['drop', 'Drop set']].map(([v, l]) => `<button class="${st.kind === v ? 'on' : ''}" data-act="kind" data-v="${v}">${l}</button>`).join('')}</div>` + fields;
  }
  return `<div class="entry">${fields}
    <input id="in-note" class="notein" placeholder="Note (optional)" value="${esc(sel?.note || '')}">
    <div class="btns">${sel
      ? sel.skipped && !C.isDone(sel) ? `<button class="primary" data-act="unskip">Un-skip</button><button data-act="unsel">Cancel</button>`
        : `<button class="primary" data-act="saveset">${isPlanned ? 'Log it' : 'Update'}</button>${isPlanned && sel.prog ? '<button data-act="skipset">Skip</button>' : ''}<button data-act="delset" class="danger">Delete</button><button data-act="unsel">Cancel</button>`
      : `<button class="primary" data-act="saveset">Save set</button><button data-act="clearset">Clear</button>`}</div></div>`;
}

export function trackTab(st, e) {
  const list = setsOn(st.date, e.id);
  const prs = prsFor(e.id);
  const tagged0 = list.find((s) => s.prog && s.item);
  const slot = tagged0 ? P.lastSlotSession(tagged0.prog, tagged0.item, st.date) : null;
  const prevDate = slot ? slot.date : (() => { let d = null; for (const s of setsFor(e.id)) if (s.date < st.date && C.isDone(s) && (!d || s.date > d)) d = s.date; return d; })();
  const prev = slot ? slot.sets.filter((s) => s.exerciseId === e.id || true) : prevDate ? setsOn(prevDate, e.id).filter(C.isDone) : [];
  const prevLabel = slot ? `Last time in this slot · ${shortDate(slot.date)}${slot.wk ? ` (W${slot.wk})` : ''}` : tagged0 ? `First time in this slot · last done any day: ${prevDate ? shortDate(prevDate) : '—'}` : `Last time · ${prevDate ? shortDate(prevDate) : ''}`;
  const exNote = S.get('notes', `${st.date}|${e.id}`);
  const grp = P.supersetOf(st.date, e.id);
  const ssBanner = grp ? `<div class="ssbanner"><span>Superset: ${grp.map((id) => (id === e.id ? `<b>${esc(ex(id)?.name)}</b>` : esc(ex(id)?.name))).join(' → ')}</span>
    <button class="chip sm" data-act="ssnext">Next ${icon('back', 'flip')}</button></div>` : '';
  let wn = 0;
  const label = (s) => (s.kind === 'warm' ? 'W' : s.kind === 'drop' ? 'D' : String(++wn));
  return `${programBanner(st, e, list)}${ssBanner}${suggestionChip(st, e, list, prev)}${entryForm(st, e)}
    <div class="toolrow">${e.type === 'weight_reps' ? `<button class="chip ghost sm" data-act="addwarm">+ Warm-ups</button>` : ''}
      <button class="chip ghost sm" data-act="sslink">${grp ? 'Edit superset' : 'Superset with…'}</button>
      <button class="chip ghost sm" data-act="swap">Swap exercise</button>
      ${tagged0 ? `<button class="chip ghost sm" data-act="adjust">Adjust plan…</button>` : ''}</div>
    ${e.notes ? `<p class="exnotes">${esc(e.notes)}</p>` : ''}
    <label class="lab">Note for this exercise today</label>
    <textarea id="ex-note" rows="2" placeholder="How it felt, form cues, what to change next time">${esc(exNote?.text || '')}</textarea>
    <ol class="sets">${list.map((s, i) => { const bk = blockOf(s); const prevBk = i ? blockOf(list[i - 1]) : null; return (bk && bk.id !== prevBk?.id ? `<li class="setsub">${esc(bk.name)}</li>` : '') + `<li class="${st.sel === s.id ? 'sel' : ''} ${C.isDone(s) ? '' : s.skipped ? 'skipped' : 'planned'}" data-act="selset" data-id="${s.id}">
      <span class="n ${s.kind || ''}">${label(s)}</span><span class="v">${fmtSet(s, e)}</span>
      ${prs.has(s.id) ? `<span class="pr">${icon('trophy')}PR</span>` : ''}${s.skipped && !C.isDone(s) ? '<span class="muted small">skipped</span>' : !C.isDone(s) ? '<span class="muted small">planned</span>' : ''}${s.extra ? '<span class="muted small">extra</span>' : ''}${s.adjusted ? '<span class="muted small">today only</span>' : ''}
      ${s.note ? `<span class="snote">${esc(s.note)}</span>` : ''}</li>`; }).join('')}</ol>
    ${prev.length ? `<div class="lasttime"><span class="muted small">${prevLabel}</span><p>${prev.map((s) => fmtSet(s, e)).join('<i>,</i> ')}</p></div>` : ''}
    ${formBlock(e)}`;
}

// The library's steps: the first two, the rest behind "All N steps" (they're long).
const stepsList = (steps) => `<ol class="steps small">${steps.slice(0, 2).map((t) => `<li>${esc(t)}</li>`).join('')}</ol>${steps.length > 2 ? `<details class="moresteps"><summary>All ${steps.length} steps</summary><ol class="steps small" start="3">${steps.slice(2).map((t) => `<li>${esc(t)}</li>`).join('')}</ol></details>` : ''}<p class="muted small">Photos and steps: free-exercise-db (public domain).</p>`;

// How to: your own general notes for the exercise, its demo link, library photos and steps.
export function howToTab(e) {
  const L = X.libEntry(e.fedb);
  if (e.fedb && !L) X.loadLib().then(() => { if (top()?.exId === e.id) renderLayer(); });
  return `<div class="howto">
    ${gvFigure(e, { cls: 'big' })}${gvControls(e)}
    <label class="lab">Your notes on doing this exercise</label>
    <textarea id="ex-howto" rows="3" placeholder="Setup, cues, machine settings — shown here, not in every workout">${esc(e.notes || '')}</textarea>
    ${e.formUrl ? `<button class="wide" data-act="openurl" data-url="${esc(e.formUrl)}">${icon('link')} ${/youtu/.test(e.formUrl) ? 'Watch the demo' : 'Open demo link'}</button>` : `<button class="wide ghostbtn" data-act="editex">Add a demo link or photos</button>`}
    ${L?.images?.length && !T.t3For(e) && !(G.gvOn() && G.gvReady() && G.gvFor(e)) ? `<div class="flip">${L.images.map((im) => `<img src="${X.FEDB_IMG}${esc(im)}" alt="" loading="lazy" onerror="this.parentElement.classList.add('noimg')">`).join('')}<span class="noimgmsg muted small">Photos load when you're online.</span></div>` : ''}
    ${L?.steps?.length ? stepsList(L.steps) : ''}
  </div>`;
}

// Form: a link (video) of your own and photos/steps from the public-domain exercise library.
export function formBlock(e) {
  const L = X.libEntry(e.fedb);
  if (e.fedb && !L) X.loadLib().then(() => { if (top()?.exId === e.id) renderLayer(); });
  const anim = gvFigure(e, { cls: 'big' });
  if (!e.formUrl && !L && !anim) return `<details class="form-card"><summary>Form</summary>${gvControls(e)}<p class="muted small">No form link or photos yet.</p><button class="chip ghost sm" data-act="editex">Add a link or find photos</button></details>`;
  return `<details class="form-card" ${S.settings.formOpen ? 'open' : ''}><summary>Form${L ? ` · <span class="muted small">${esc(L.name)}</span>` : ''}</summary>
    ${anim}${gvControls(e)}
    ${e.formUrl ? `<button class="wide" data-act="openurl" data-url="${esc(e.formUrl)}">${/youtu/.test(e.formUrl) ? 'Watch the demo video' : 'Open form link'}</button>` : ''}
    ${L?.images?.length && !T.t3For(e) && !(G.gvOn() && G.gvReady() && G.gvFor(e)) ? `<div class="flip">${L.images.map((im) => `<img src="${X.FEDB_IMG}${esc(im)}" alt="" loading="lazy" onerror="this.parentElement.classList.add('noimg')">`).join('')}<span class="noimgmsg muted small">Photos load when you're online.</span></div>` : ''}
    ${L?.steps?.length ? stepsList(L.steps) : ''}
  </details>`;
}

// Program context shown above the entry form when today's sets came from a program.
export function programBanner(st, e, list) {
  const tagged = list.find((s) => s.prog && s.run);
  if (!tagged) return '';
  const p = S.get('programs', tagged.prog);
  const item = p && P.findItem(p, tagged.item);
  if (!p || !item) return '';
  if (item.blocks?.length) {
    const sel = st.sel && S.get('sets', st.sel);
    const cur = sel?.block || list.find((s) => !C.isDone(s) && s.block)?.block;
    const why = (pl) => {
      if (pl.source === 'today') return `${pl.block.relPct}% of today's ${esc(pl.ref.name.toLowerCase())} (${W(pl.base)} ${unit()})`;
      if (pl.source === 'projected') return `${pl.block.relPct}% of the ${esc(pl.ref.name.toLowerCase())}; updates when you log it`;
      if (pl.source === 'e1rm') return `From your max (e1RM ${C.num(C.toUnit(pl.e1, unit()), 0)}) for ${pl.reps} reps at RPE ${pl.block.rpe || 8}`;
      if (pl.source === 'tm') return `${pl.block.pct}% of training max ${W(pl.tm)}`;
      if (pl.source === 'pct1rm') return `${C.num(pl.block.pct, 1)}% of your e1RM (${C.num(C.toUnit(pl.e1, unit()), 0)})`;
      if (pl.source === 'history') return pl.last === 'hit' ? `Hit it last time: +${W(P.stepKg(item))}` : pl.last === 'deload' ? 'Missed too often: reset lighter' : pl.last === 'reps' ? 'Rep range: add a rep' : pl.last === 'miss' ? 'Missed last time: same weight' : pl.last === 'hard' ? 'Harder than the target last time: same weight' : pl.last === 'match' ? `From last time, matched to ${pl.reps} reps${pl.block.rpe ? ` at RPE ${pl.block.rpe}` : ''}` : 'Same as last time';
      if (pl.source === 'start' || pl.source === 'last') return 'Starting weight';
      return 'No history yet: pick a weight';
    };
    const plans = P.plannedBlocks(p, item, tagged.wk, st.date);
    const iw = P.itemAt(item, tagged.wk);
    const perSet = (b) => (b.rpeBySet?.some((x) => x) ? ` · RPE by set ${b.rpeBySet.map((x) => x || '–').join(' / ')}` : b.lastRpe && b.lastRpe !== b.rpe ? ` · last set RPE ${b.lastRpe}` : '');
    return `<div class="progbanner"><div class="pbtop"><span>${esc(p.name)} · ${esc(p.days[tagged.dy]?.name || '')} · W${tagged.wk}${P.phaseFor(p, tagged.wk) ? ` · ${esc(P.phaseFor(p, tagged.wk).name)}` : ''}</span></div>
      ${plans.map((pl) => `<div class="bline ${pl.block.id === cur ? 'on' : ''}"><span class="bname">${esc(pl.block.name)}</span><b>${pl.block.sets}×${pl.block.amrap ? 'AMRAP' : pl.block.rule === 'double' && pl.block.repMax > pl.block.reps ? `${pl.block.reps}–${pl.block.repMax}` : pl.reps}${pl.block.rpe ? ` @ RPE ${pl.block.rpe}` : ''}${e.type === 'weight_reps' && pl.kg > 0 ? ` · ${W(pl.kg)} ${unit()}` : ''}</b><span class="muted small">${why(pl)}${perSet(pl.block)}</span></div>`).join('')}
      ${iw.technique && iw.technique !== '-' && iw.technique !== 'N/A' ? `<p class="tech">Last set: <b>${esc(iw.technique)}</b></p>` : ''}
      ${iw.rest ? `<p class="muted small">Rest ${C.fmtDuration(iw.rest)}${iw.warmupSets ? ` · ${iw.warmupSets} warm-up set${iw.warmupSets === 1 ? '' : 's'}` : ''}</p>` : ''}
      ${iw.note ? `<p class="coach">${esc(iw.note)}</p>` : ''}</div>`;
  }
  const t = P.planned(p, item, tagged.wk);
  if (item.mode === 'rpe' || item.mode === 'pct') {
    const line = item.mode === 'rpe'
      ? `${item.sets}×${t.reps} @ RPE ${item.rpe || 8}${t.kg ? ` · about ${W(t.kg)} ${unit()}` : ''}`
      : `${item.sets}×${t.reps} @ ${item.pct || 75}%${t.kg ? ` = ${W(t.kg)} ${unit()}` : ''}`;
    const sub = item.mode === 'rpe'
      ? (t.source === 'history' ? `${t.last === 'hit' ? `You hit every rep last time: +${W(P.stepKg(item))} ${unit()}` : 'From what you did here last time'}. Adjust the weight until it feels like RPE ${item.rpe || 8}.` : t.start ? `Estimated from your recent best (e1RM ${W(t.start)}). Adjust the weight until it feels like RPE ${item.rpe || 8}.` : 'No recent history: pick a weight that feels like the target RPE.')
      : (t.tm ? `Training max ${W(t.tm)} ${unit()}${t.last === 'hit' ? `: went up after you hit every rep` : ''}` : 'Set a training max for this lift in the program editor.');
    return `<div class="progbanner"><div class="pbtop"><span>${esc(p.name)} · ${esc(p.days[tagged.dy]?.name || '')} · W${tagged.wk}${t.phase ? ` · ${esc(t.phase.name)}` : ''}</span>${t.deload ? '<span class="progtag">deload</span>' : ''}</div>
      <b>${line}</b><span class="muted small">${sub}</span>${item.note ? `<p class="coach">${esc(item.note)}</p>` : ''}</div>`;
  }
  const why = {
    start: t.start ? 'Starting weight' : 'Pick a starting weight; it carries forward from here',
    hit: `You hit every rep last time: +${W(P.stepKg(item))} ${unit()}`,
    miss: `Missed reps last time: same weight${item.failLimit ? ` (${t.fails} of ${item.failLimit} misses before a reset)` : ''}`,
    reps: `Rep range: beat ${t.reps - 1} reps, then the weight goes up`,
    deload: `Missed ${item.failLimit}× in a row: reset ${Math.round((item.deloadPct ?? 0.1) * 100)}% lighter`,
    same: 'Fixed weight',
  }[t.last];
  const target = `${item.sets}×${item.rule === 'double' ? `${t.reps} (range ${item.reps}–${item.repMax})` : t.reps}${e.type === 'weight_reps' && t.kg > 0 ? ` @ ${W(t.kg)} ${unit()}` : ''}`;
  return `<div class="progbanner"><div class="pbtop"><span>${esc(p.name)} · ${esc(p.days[tagged.dy]?.name || '')} · W${tagged.wk}${t.phase ? ` · ${esc(t.phase.name)}` : ''}</span>${t.deload ? '<span class="progtag">deload</span>' : ''}</div>
    <b>${target}</b>${e.type === 'weight_reps' && !t.deload ? `<span class="muted small">${why}</span>` : t.deload ? `<span class="muted small">Deload week: ${Math.round((p.deloadPct ?? 0.2) * 100)}% lighter. Progression picks up after.</span>` : ''}
    ${item.note ? `<p class="coach">${esc(item.note)}</p>` : ''}</div>`;
}

// Outside programs: suggest the next weight from last session, tap to fill.
export function suggestionChip(st, e, list, prev) {
  if (e.type !== 'weight_reps' || list.some((s) => s.prog) || list.some(C.isDone) || st.sel || !prev.length) return '';
  const step = e.increment > 0 ? e.increment : C.defaultStepKg(unit());
  const sg = C.suggestFree(prev, step);
  if (!sg) return '';
  return `<button class="suggest" data-act="usesuggest" data-kg="${sg.kg}" data-reps="${sg.reps}">
    <span class="muted small">${sg.up ? `Last time: ${sg.from.sets}×${sg.from.reps} @ ${W(sg.from.kg)}, all reps held` : `Last time: reps dropped at ${W(sg.from.kg)}`}</span>
    <b>Try ${W(sg.kg)} ${unit()} × ${sg.reps}${sg.up ? ` (+${W(step)})` : ''}</b><span class="use">Use</span></button>`;
}

export function historyTab(st, e) {
  const W = (kg) => We(kg, e), unit = () => uOf(e);
  const all = setsFor(e.id).filter(C.isDone);
  if (!all.length) return '<p class="muted pad">No history yet.</p>';
  // filters: weight at least, reps (at least / exactly), a program block, warm-ups hidden
  const f = (st.hf ||= { min: '', reps: '', rmode: 'ge', run: '', warm: true });
  const minKg = parseFloat(f.min) > 0 ? C.fromUnit(parseFloat(f.min), unit()) - 1e-6 : 0;
  const reps = parseInt(f.reps, 10) > 0 ? parseInt(f.reps, 10) : 0;
  const filtering = !!(minKg || reps || f.run || !f.warm);
  const hit = (s) => (!minKg || (s.kg || 0) >= minKg) && (!reps || (f.rmode === 'eq' ? s.reps === reps : (s.reps || 0) >= reps)) && (!f.run || s.run === f.run) && (f.warm || s.kind !== 'warm');
  const runs = new Map();
  for (const s of all) if (s.run && s.prog) { const r = runs.get(s.run); if (!r || s.date < r.from) runs.set(s.run, { prog: s.prog, from: s.date }); }
  const by = new Map();
  for (const s of all.sort((a, b) => C.setOrder(b, a))) {
    if (!by.has(s.date)) by.set(s.date, []);
    by.get(s.date).push(s);
  }
  const dates = [...by.keys()].filter((d) => !filtering || by.get(d).some(hit));
  const nHit = filtering ? all.filter(hit).length : 0;
  const limit = st.histLimit || 30;
  const prs = prsFor(e.id);
  const bar = `<div class="hfilter">
      ${isWeighted(e) ? `<label><span>${unit()} at least</span><input inputmode="decimal" data-chg="hfset" data-f="min" value="${esc(f.min)}" placeholder="any"></label>` : ''}
      <label><span>Reps</span><span class="hfreps"><button class="chip ${f.rmode === 'eq' ? '' : 'on'}" data-act="hfmode" data-v="ge">≥</button><button class="chip ${f.rmode === 'eq' ? 'on' : ''}" data-act="hfmode" data-v="eq">=</button><input inputmode="numeric" data-chg="hfset" data-f="reps" value="${esc(f.reps)}" placeholder="any"></span></label>
      ${runs.size ? `<label class="hfrun"><span>Program block</span><select data-chg="hfset" data-f="run"><option value="">All</option>${[...runs].sort((a, b) => (a[1].from < b[1].from ? 1 : -1)).map(([id, r]) => `<option value="${id}" ${f.run === id ? 'selected' : ''}>${esc(S.get('programs', r.prog)?.name || 'Program')} · from ${esc(shortDate(r.from))}</option>`).join('')}</select></label>` : ''}
      <label class="check hfwarm"><input type="checkbox" data-chg="hfset" data-f="warm" ${f.warm ? 'checked' : ''}> Warm-ups</label>
    </div>
    ${filtering ? `<p class="muted small hfcount">${nHit} set${nHit === 1 ? '' : 's'} on ${dates.length} day${dates.length === 1 ? '' : 's'} match <button class="linkbtn" data-act="hfclear">Clear</button></p>` : ''}`;
  if (!dates.length) return bar + '<p class="muted pad">Nothing matches.</p>';
  return bar + dates.slice(0, limit).map((d) => {
    const list = by.get(d).sort(C.setOrder);
    const top = isWeighted(e) ? C.dayTop(list) : null; // the top working set's estimate; warm-ups alone show none
    const best = top ? C.e1rmAt(top.kg, top.reps, top.rpe) : 0; // same estimate as the 1RM tab
    const hn = S.get('notes', `${d}|${e.id}`);
    const shown = f.warm ? list : list.filter((s) => s.kind !== 'warm');
    return `<section class="card hist" data-act="gotodate" data-date="${d}">${hn ? `<p class="exnote">${esc(hn.text)}</p>` : ''}<div class="hhead"><b>${dateLabel(d)}${dateLabel(d).includes(',') ? '' : ` · ${shortDate(d)}`}</b>${best ? `<span class="muted small">e1RM ${W(best)} ${unit()}</span>` : ''}</div>
      ${shown.map((s) => `<div class="setrow ${filtering && hit(s) ? 'hit' : filtering ? 'miss' : ''}"><span>${fmtSet(s, e)}</span>${prs.has(s.id) ? `<span class="pr">${icon('trophy')}</span>` : ''}${s.note ? `<span class="snote">${esc(s.note)}</span>` : ''}</div>`).join('')}</section>`;
  }).join('') + (dates.length > limit ? `<button class="wide" data-act="morehist">Show more</button>` : '');
}
A.hfset = (d) => { const st = top(); st.hf = { ...(st.hf || {}), [d.f]: d.f === 'warm' ? d.checked : d.value }; st.histLimit = 30; renderLayer(); };
A.hfmode = (d) => { const st = top(); st.hf = { ...(st.hf || {}), rmode: d.v }; renderLayer(); };
A.hfclear = () => { const st = top(); st.hf = { min: '', reps: '', rmode: 'ge', run: '', warm: true }; renderLayer(); };

export function recordsTab(e) {
  const W = (kg) => We(kg, e), unit = () => uOf(e);
  const sets = setsFor(e.id).filter((s) => C.isDone(s) && s.date >= (e.logSince || ''));
  if (!sets.length) return '<p class="muted pad">No records yet.</p>';
  if (e.type === 'weight_reps') {
    const rm = C.repMaxes(sets, 15).filter((r) => r.set);
    let bestE = null;
    for (const s of sets) if (!bestE || C.e1rm(s.kg, s.reps) > C.e1rm(bestE.kg, bestE.reps)) bestE = s;
    const vol = C.series(sets, 'volume').reduce((a, p) => (p.y > a.y ? p : a), { y: 0 });
    return `<div class="daystats"><div><b>${W(C.e1rm(bestE.kg, bestE.reps))}</b><span>best est. 1RM (${unit()})</span></div><div><b>${C.num(C.toUnit(vol.y, unit()), 0)}</b><span>best day volume</span></div></div>
      <table class="rmtable"><thead><tr><th>Reps</th><th>Best (${unit()})</th><th>Set</th><th>Date</th></tr></thead><tbody>
      ${rm.map((r) => `<tr data-act="gotodate" data-date="${r.set.date}"><td>${r.reps}RM</td><td><b>${W(r.set.kg)}</b></td><td class="muted">${W(r.set.kg)}×${r.set.reps}</td><td class="muted">${shortDate(r.set.date)}</td></tr>`).join('')}
      </tbody></table><p class="muted small pad">Heaviest weight lifted for at least that many reps.${e.logSince ? ` Counting from ${esc(shortDate(e.logSince))}, when you changed how you log this.` : ''}</p>`;
  }
  const maxBy = (f) => sets.reduce((a, s) => (f(s) > f(a) ? s : a));
  const rows = [];
  if (sets.some((s) => s.reps > 0)) { const s = maxBy((x) => x.reps); rows.push(['Most reps in a set', `${s.reps}`, s.date]); }
  if (sets.some((s) => s.dist > 0)) { const s = maxBy((x) => x.dist); rows.push(['Longest distance', `${C.num(C.fromMetres(s.dist, dUnit()), 2)} ${dUnit()}`, s.date]); }
  if (sets.some((s) => s.secs > 0)) { const s = maxBy((x) => x.secs); rows.push(['Longest time', C.fmtDuration(s.secs), s.date]); }
  const paced = sets.filter((s) => s.dist > 0 && s.secs > 0);
  if (paced.length) { const s = paced.reduce((a, x) => (x.secs / x.dist < a.secs / a.dist ? x : a)); rows.push(['Best pace', `${C.fmtDuration((s.secs / (s.dist / 1000)))} /km`, s.date]); }
  return `<table class="rmtable"><tbody>${rows.map(([a, b, d]) => `<tr data-act="gotodate" data-date="${d}"><td>${a}</td><td><b>${b}</b></td><td class="muted">${shortDate(d)}</td></tr>`).join('')}</tbody></table>`;
}

export function sheetExercise(st) {
  const e = ex(st.exId);
  const W = (kg) => We(kg, e), unit = () => uOf(e);
  if (!e) return sheetHead('Exercise') + '<p class="pad">This exercise was deleted.</p>';
  st.tab ||= 'form';
  st.graph ||= { metric: null, range: '6m' };
  const tabs = [['form', 'How to'], ['history', 'History'], ['graph', 'Graph'], ...(e.type === 'weight_reps' ? [['1rm', '1RM']] : []), ['records', 'Records']];
  if (st.tab === '1rm' && e.type !== 'weight_reps') st.tab = 'records';
  st.id = e.id; // the 1RM tab's actions read it
  const body = st.tab === 'track' ? trackTab(st, e) : st.tab === 'history' ? historyTab(st, e) : st.tab === 'graph' ? graphBlock(e, st.graph) : st.tab === 'form' ? howToTab(e) : st.tab === '1rm' ? `<div class="form">${maxBody(st)}</div>` : recordsTab(e);
  return `${sheetHead(`<span class="dot" style="background:${cat(e).color}"></span><span class="ell">${esc(e.name)}</span>`,
      `<button class="icon" data-act="editex" aria-label="Edit exercise">${icon('edit')}</button>`)}
    ${st.date !== today() && st.tab === 'track' ? `<div class="subhead">Logging for ${dateLabel(st.date, true)}${dateLabel(st.date).includes(',') ? '' : `, ${shortDate(st.date)}`}</div>` : ''}
    <div class="tabs">${tabs.map(([k, l]) => `<button class="${st.tab === k ? 'on' : ''}" data-act="extab" data-t="${k}">${l}</button>`).join('')}</div>
    <div class="scroll">${body}</div>`;
}

// ---- exercise editor
export async function fillLibPicker(st) {
  const box = $('#ee-lib');
  if (!box) return;
  const name = $('#ee-name')?.value || st.name || '';
  const cur = st.fedb !== undefined ? st.fedb : box.dataset.cur;
  const hits = name.trim() ? await X.matchName(name, 4) : [];
  await X.loadLib();
  const curE = X.libEntry(cur);
  const opts = [...(curE ? [{ x: curE }] : []), ...hits.filter((h) => h.x.id !== cur)].slice(0, 5);
  box.innerHTML = opts.length
    ? opts.map(({ x }) => `<button class="libopt ${x.id === cur ? 'on' : ''}" data-act="libpick" data-id="${esc(x.id)}"><img src="${X.FEDB_IMG}${esc(x.images?.[0] || '')}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><span>${esc(x.name)}</span></button>`).join('') + (cur ? `<button class="chip ghost sm" data-act="libpick" data-id="">No photos</button>` : '')
    : '<p class="muted small">No library match for this name.</p>';
}
export function sheetExEdit(st) {
  st.after = () => fillLibPicker(st);
  const e = st.exId ? ex(st.exId) : { name: st.name || '', categoryId: st.catId || S.data.categories[0]?.id, type: 'weight_reps', notes: '', increment: 0, rest: 0, fav: false };
  const cats = [...S.data.categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const types = [['weight_reps', 'Weight and reps'], ['reps', 'Reps (bodyweight)'], ['distance_time', 'Distance and time'], ['time', 'Time only']];
  const count = st.exId ? setsFor(st.exId).length : 0;
  return `${sheetHead(st.exId ? 'Edit exercise' : 'New exercise')}
    <div class="scroll form">
      <label class="lab">Name</label><input id="ee-name" value="${esc(e.name)}" placeholder="e.g. Paused Squat">
      <label class="lab" for="ee-aka">Also known as <span class="muted small">other names for this lift, comma separated</span></label><input id="ee-aka" value="${esc((e.aliases || []).join(', '))}" placeholder="e.g. Back Squat, High-Bar Squat">
      <label class="lab">Muscles <span class="muted small">tap once: main · twice: also works</span></label>
      ${(() => {
        st.mus ||= e.muscles?.primary?.length ? { primary: [...e.muscles.primary], secondary: [...(e.muscles.secondary || [])] } : (() => { const g = guessMuscles(e); return g ? { primary: g.primary, secondary: g.secondary } : { primary: [], secondary: [] }; })();
        return `<div class="mchips" role="group" aria-label="Muscles">${MUSCLES.map(([k, l, color]) => { const s = st.mus.primary.includes(k) ? 'main' : st.mus.secondary.includes(k) ? 'also' : ''; return `<button class="${s}" style="--m:${color}" data-act="eemuscle" data-k="${k}" aria-pressed="${!!s}">${l}${s === 'also' ? ' <small>also</small>' : ''}</button>`; }).join('')}</div>`;
      })()}
      <label class="lab">Tracks</label><select id="ee-type">${types.map(([k, l]) => `<option value="${k}" ${k === e.type ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label class="lab" for="ee-unit">Weight unit</label><select id="ee-unit">${[['', `Automatic (${S.settings.unit}; kettlebells in kg)`], ['kg', 'kg (e.g. kettlebells)'], ['lb', 'lb']].map(([v, l]) => `<option value="${v}" ${(e.unit || '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label class="lab">Weight step (${uOf(e)}) <span class="muted small">blank = default</span></label><input id="ee-inc" inputmode="decimal" value="${e.increment ? We(e.increment, e) : ''}">
      <label class="lab">Rest timer (seconds) <span class="muted small">blank = ${S.settings.rest}s default</span></label><input id="ee-rest" inputmode="numeric" value="${e.rest || ''}">
      <label class="lab">Form link <span class="muted small">YouTube or any page</span></label><input id="ee-form" inputmode="url" value="${esc(e.formUrl || '')}" placeholder="https://…">
      <label class="lab">Form photos</label>
      <div id="ee-lib" class="libpick" data-cur="${esc(e.fedb || '')}"><p class="muted small">Looking for matches…</p></div>
      <label class="lab" for="ee-setup">Machine settings <span class="muted small">shown on the set card</span></label><input id="ee-setup" placeholder="Seat 4, pad 2, wide grip" value="${esc(e.setup || '')}">
      <label class="lab">Notes</label><textarea id="ee-notes" rows="3" placeholder="Setup cues, seat height…">${esc(e.notes)}</textarea>
      <label class="check"><input type="checkbox" id="ee-fav" ${e.fav ? 'checked' : ''}> Favourite</label>
      <div class="btns"><button class="primary" data-act="saveex">Save</button>${st.exId ? `<button class="danger" data-act="delex" data-count="${count}">Delete</button>` : ''}</div>
      ${st.exId ? `<button class="wide ghostbtn" data-act="mergeex">Merge with another exercise…</button><p class="muted small">Same lift under two names (e.g. from FitNotes and a program)? Merging moves this one's history, PRs and program spots into the other, and keeps this name as an alias.</p>` : ''}
    </div>`;
}

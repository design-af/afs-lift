// AFS Lift UI: copy / move a workout to another day, copy a previous workout here, and tag past
// workouts to program days (one day, or many from the program page).
import * as S from '../store.js';
import * as C from '../calc.js';
import * as P from '../programs.js';
import * as T from '../programTag.js';
import { A, top, ui } from './state.js';
import { confirmBox, esc, ex, pop, push, render, renderLayer, setsOn, sheetHead, shortDate, toast, toastAction, today } from './core.js';
import { liveWorkoutClear } from '../native.js';

const dayName = (p, dy) => esc(p.days[dy]?.name || `Day ${dy + 1}`);
const slotLabel = (p, wk, dy) => `Week ${wk} · ${dayName(p, dy)}`;
const exNames = (ids, n = 4) => { const names = ids.map((id) => esc(ex(id)?.name || 'Deleted')); return names.slice(0, n).join(', ') + (names.length > n ? ` +${names.length - n}` : ''); };
const tagOf = (date) => { const s = P.dayTag(setsOn(date)); const p = s && S.get('programs', s.prog); return p ? { p, wk: s.wk, dy: s.dy } : null; };
const exIdsOn = (date, open = false) => [...new Set((open ? T.openOn(date) : setsOn(date)).map((s) => s.exerciseId))];
// Moved, with a way back: the screen returns to the day it came from.
export function movedToast(r, to, back) {
  toastAction(`${r.sets} set${r.sets === 1 ? '' : 's'} moved to ${to === today() ? 'today' : shortDate(to)}`, 'Undo', async () => { await r.undo(); ui.date = back; render(); }, 8000);
}

// ---------- copy / move: { type: 'copy', mode: 'copy' | 'move' | 'here', from, to, open, pick } ----------
// open: move only what's still to do (the start when part of the day is logged), or everything.
export function sheetCopy(st) {
  const part = st.mode === 'move' && setsOn(st.from).some(C.isDone) && T.openOn(st.from).length > 0;
  st.open = part && st.open !== false && !(st.pick?.length && !T.openOn(st.from).some((s) => st.pick.includes(s.exerciseId))); // one that's fully logged moves as it is
  const ids = exIdsOn(st.from, st.open);
  st.pick ||= ids.slice();
  const here = st.mode === 'here';
  const title = st.mode === 'move' ? 'Move exercises' : 'Copy workout';
  const to = st.to || '';
  const there = to ? setsOn(to).length : 0;
  const tg = tagOf(st.from);
  const note = st.open ? `What you logged stays on ${esc(shortDate(st.from))} with its workout time.${tg ? ` The rest still counts toward ${slotLabel(tg.p, tg.wk, tg.dy)}.` : ''}`
    : st.mode === 'move'
    ? `Sets move with their logged state${tg ? `, and stay ${slotLabel(tg.p, tg.wk, tg.dy)} of ${esc(tg.p.name)}` : ''}.${st.pick.length === ids.length ? ` The workout note moves too${to >= today() && st.from < today() ? '; the time spent then doesn’t' : ', and the time'}.` : ''}`
    : to && to < today() ? 'Copying to a past day adds them as logged sets.' : 'Copies come in as planned sets with the same weights and reps; tick each one as you do it.';
  const rows = ids.map((id) => {
    const n = (st.open ? T.openOn(st.from).filter((s) => s.exerciseId === id) : setsOn(st.from, id)).length;
    return `<label class="check"><input type="checkbox" data-chg="copypick" data-id="${id}" ${st.pick.includes(id) ? 'checked' : ''}> ${esc(ex(id)?.name || 'Deleted')} <span class="muted small">&nbsp;${n} set${n === 1 ? '' : 's'}${st.open ? ' left' : ''}</span></label>`;
  }).join('');
  return `${sheetHead(title)}
    <div class="scroll form">
      <p class="muted small">${here ? `From <b>${esc(shortDate(st.from))}</b> into <b>${esc(shortDate(to))}</b>` : `From <b>${esc(shortDate(st.from))}</b>${tg ? ` · ${slotLabel(tg.p, tg.wk, tg.dy)}` : ''}`}</p>
      ${here ? '' : `<label class="lab" for="cp-to">${st.mode === 'move' ? 'Move to' : 'Copy to'}</label><input id="cp-to" type="date" value="${esc(to)}" data-chg="copyto">`}
      ${here ? '' : `<div class="chips">${[[today(), 'Today'], [C.addDays(today(), 1), 'Tomorrow']].filter(([d]) => d !== st.from).map(([d, l]) => `<button class="chip ${to === d ? 'on' : ''}" data-act="copyday" data-date="${d}">${l}</button>`).join('')}</div>`}
      ${there && to !== st.from ? `<p class="small warnline">${esc(shortDate(to))} already has ${there} set${there === 1 ? '' : 's'}; these are added alongside them.</p>` : ''}
      ${part ? `<div class="chips"><button class="chip ${st.open ? 'on' : ''}" data-act="copyopen" data-v="1">Unfinished</button><button class="chip ${st.open ? '' : 'on'}" data-act="copyopen" data-v="">Everything</button></div>` : ''}
      <span class="lab">Exercises</span>${rows}
      <p class="muted small">${note}</p>
      <button class="wide primary" data-act="copydo" ${!to || to === st.from || !st.pick.length ? 'disabled' : ''}>${st.mode === 'move' ? 'Move' : 'Copy'} ${st.pick.length === ids.length ? (st.open ? 'unfinished sets' : 'workout') : `${st.pick.length} exercise${st.pick.length === 1 ? '' : 's'}`}</button>
    </div>`;
}
A.copypick = (d) => { const st = top(); st.pick = d.checked ? [...new Set([...st.pick, d.id])] : st.pick.filter((x) => x !== d.id); renderLayer(); };
A.copyto = (d) => { top().to = d.value; renderLayer(); };
A.copyday = (d) => { top().to = d.date; renderLayer(); };
A.copyopen = (d) => { const st = top(); st.open = !!d.v; st.pick = null; renderLayer(); };
A.copydo = async () => {
  const st = top();
  const all = exIdsOn(st.from, st.open);
  const ids = st.pick.length === all.length ? null : st.pick;
  if (st.mode === 'move') {
    const r = await T.moveDay(st.from, st.to, ids, st.open);
    if (st.from === today() && r.whole) liveWorkoutClear();
    movedToast(r, st.to, st.from);
  } else {
    const r = await T.copyDay(st.from, st.to, ids);
    toast(`Copied ${r.sets} set${r.sets === 1 ? '' : 's'}${r.asPlan ? ' as planned' : ''}`);
  }
  ui.stack.length = 0;
  ui.date = st.to;
  render();
};

// ---------- copy a previous workout into this day: { type: 'copyfrom', to } ----------
export function sheetCopyFrom(st) {
  const days = T.workoutDays(null, 150).filter((d) => d.date !== st.to);
  const rows = days.map((d) => {
    const tg = tagOf(d.date);
    return `<button class="listbtn card" data-act="copyfrompick" data-date="${d.date}"><b>${esc(shortDate(d.date))}${tg ? ` <span class="progtag">${esc(tg.p.name)} · W${tg.wk} ${dayName(tg.p, tg.dy)}</span>` : ''}</b><span class="muted small">${exNames(d.exIds)} · ${d.sets} sets</span></button>`;
  }).join('');
  return `${sheetHead('Copy previous workout')}<div class="scroll">${rows || '<p class="muted pad">No logged workouts yet.</p>'}</div>`;
}
A.copyfrom = () => push({ type: 'copyfrom', to: ui.date });
A.copyfrompick = (d) => push({ type: 'copy', mode: 'here', from: d.date, to: top().to });
// ---------- move the program day planned here to another day: { type: 'moveplan', to } ----------
// If it's already set up on some day (nothing logged), its sets move; otherwise it's set up on the new day.
export function sheetMovePlan(st) {
  const p = P.active();
  const n = p && P.status(p).next;
  if (!n) return `${sheetHead('Move workout')}<p class="pad muted">No program day to move.</p>`;
  const day = p.days[n.dy];
  const from = n.pending?.date;
  const there = st.to ? setsOn(st.to).length : 0;
  return `${sheetHead('Move workout')}
    <div class="scroll form">
      <p class="muted small"><b>${esc(day.name)}</b> · ${esc(p.name)} · week ${n.wk}${from ? ` · set up on ${esc(shortDate(from))}` : ''}</p>
      <label class="lab" for="mp-to">Move to</label><input id="mp-to" type="date" value="${esc(st.to || '')}" data-chg="mpto">
      ${there ? `<p class="small warnline">${esc(shortDate(st.to))} already has ${there} set${there === 1 ? '' : 's'}; these are added alongside them.</p>` : ''}
      <button class="wide primary" data-act="mpdo" ${!st.to || st.to === from ? 'disabled' : ''}>Move ${esc(day.name)}${st.to ? ` to ${esc(shortDate(st.to))}` : ''}</button>
    </div>`;
}
A.moveplan = () => push({ type: 'moveplan', to: '' });
A.mpto = (d) => { top().to = d.value; renderLayer(); };
A.mpdo = async () => {
  const st = top();
  const p = P.active();
  const n = p && P.status(p).next;
  if (!n || !st.to) return;
  if (n.pending?.date) {
    const ids = [...new Set(n.pending.sets.filter((s) => s.date === n.pending.date).map((s) => s.exerciseId))];
    const all = [...new Set(setsOn(n.pending.date).map((s) => s.exerciseId))];
    await T.moveDay(n.pending.date, st.to, ids.length === all.length ? null : ids);
  } else await P.startSession(p, n.wk, n.dy, st.to);
  toast(`${p.days[n.dy].name} moved to ${shortDate(st.to)}`);
  ui.stack.length = 0;
  ui.date = st.to;
  render();
};
// ---------- put a program's day on this day: { type: 'progday', date, prog, wk } ----------
// The running program's days count toward it (if not done yet); any other day comes in as a plain copy.
export function sheetProgDay(st) {
  const progs = [...S.data.programs].sort((a, b) => (b === P.active()) - (a === P.active()));
  if (!progs.length) return `${sheetHead('Add a program day')}<p class="pad muted">You have no programs yet. Add or import one on the Programs tab.</p>`;
  if (!st.prog || !S.get('programs', st.prog)) st.prog = progs[0].id;
  const p = S.get('programs', st.prog);
  const running = !!(p.run && !p.run.ended);
  const pst = running ? P.status(p) : null;
  const weeks = p.weeks > 0 ? p.weeks : Math.max(pst?.week || 1, 1) + 1;
  st.wk ??= pst?.next?.wk || 1;
  st.wk = Math.min(Math.max(1, st.wk), weeks);
  const m = running ? P.sessions(p) : new Map();
  const days = p.days.map((d, di) => {
    const g = m.get(P.key(st.wk, di));
    const isNext = pst?.next && pst.next.wk === st.wk && pst.next.dy === di;
    const badge = !running ? '' : P.sessionDone(g) ? `done ${esc(shortDate(g.date))}` : g ? `set up ${esc(shortDate(g.date))}` : isNext ? 'next' : '';
    const items = P.itemsFor(p, di, st.wk);
    const names = items.map((it) => ex(P.itemAt(it, st.wk).exerciseId)?.name || '?');
    return `<button class="card pdrow" data-act="pdpick" data-dy="${di}"><span class="pdhead"><b>${esc(d.name)}</b>${badge ? `<em class="${isNext ? 'next' : ''}">${badge}</em>` : ''}</span>
      <span class="muted small">${items.length} exercise${items.length === 1 ? '' : 's'} · ${esc(names.slice(0, 4).join(', '))}${names.length > 4 ? '…' : ''}</span></button>`;
  }).join('');
  return `${sheetHead('Add a program day')}
    <div class="scroll form">
      <p class="muted small">Onto <b>${esc(shortDate(st.date))}</b>${setsOn(st.date).length ? `, alongside the ${setsOn(st.date).length} sets there` : ''}.</p>
      <div class="chips">${progs.map((x) => `<button class="chip ${x.id === p.id ? 'on' : ''}" data-act="pdprog" data-id="${x.id}">${esc(x.name)}${x === P.active() ? ' · running' : ''}</button>`).join('')}</div>
      <div class="pdweek"><button class="icon" data-act="pdwk" data-d="-1" ${st.wk <= 1 ? 'disabled' : ''} aria-label="Previous week">‹</button><b>Week ${st.wk}${p.weeks ? ` of ${p.weeks}` : ''}</b><button class="icon" data-act="pdwk" data-d="1" ${st.wk >= weeks ? 'disabled' : ''} aria-label="Next week">›</button></div>
      ${days}
      <p class="muted small">${running ? 'Days of the running program count toward it. A day you’ve already done comes in as a copy.' : 'This program isn’t running, so the day comes in as plain sets with its targets, not counted toward it.'}</p>
    </div>`;
}
A.progday = (d) => push({ type: 'progday', date: d?.date || ui.date });
A.pdprog = (d) => { const st = top(); st.prog = d.id; st.wk = undefined; renderLayer(); };
A.pdwk = (d) => { const st = top(); st.wk += Number(d.d); renderLayer(); };
A.pdpick = async (d) => {
  const st = top();
  const p = S.get('programs', st.prog);
  const wk = st.wk, dy = Number(d.dy);
  const running = !!(p.run && !p.run.ended);
  const g = running ? P.sessions(p).get(P.key(wk, dy)) : null;
  let copy = !running;
  if (running && g) {
    if (!(await confirmBox(`${esc(p.days[dy].name)} (week ${wk}) is already ${P.sessionDone(g) ? 'done' : 'set up'} on ${esc(shortDate(g.date))}. Add a copy here that doesn't count toward the program?`, 'Add a copy'))) return;
    copy = true;
  }
  if (running && !copy) {
    const skipped = (p.run.skipped || []).filter((x) => x !== P.key(wk, dy));
    if (skipped.length !== (p.run.skipped || []).length) await S.put('programs', { ...p, run: { ...p.run, skipped } });
  }
  await P.startSession(S.get('programs', p.id), wk, dy, st.date, { copy });
  ui.stack.length = 0;
  ui.tab = 'log';
  ui.date = st.date;
  render();
  toast(`${p.days[dy].name} (week ${wk}) added${copy ? ' as a copy' : ''} · tap a set when it's done`);
};
A.copyout = (d) => push({ type: 'copy', mode: d.m, from: d.from || ui.date, pick: d.id ? [d.id] : null, to: d.to || (ui.date === today() ? (d.m === 'move' ? C.addDays(today(), 1) : '') : today()) });
// Straight from the cards: what's left of a workout goes to today, no questions.
A.leftgo = async (d) => {
  const r = await T.moveDay(d.from, today(), null, true), back = ui.date;
  ui.date = today();
  if (S.settings.wview === 'focus') ui.focus = {};
  render();
  movedToast(r, today(), back);
};
A.leftdrop = async (d) => { await T.leaveOver(d.from); render(); toast(`Left on ${shortDate(d.from)}`); };

// ---------- tag one day to a program day: { type: 'progtag', date, prog, wk, dy } ----------
export function sheetProgTag(st) {
  const progs = S.data.programs;
  if (!progs.length) return `${sheetHead('Tag as program day')}<p class="pad muted">You have no programs yet. Add or import one on the Programs tab.</p>`;
  const cur = tagOf(st.date);
  if (!st.prog) {
    const p0 = cur?.p || P.active() || progs[0];
    st.prog = p0.id;
    if (cur && cur.p.id === p0.id) { st.wk = cur.wk; st.dy = cur.dy; }
  }
  const p = S.get('programs', st.prog);
  const running = !!(p.run && !p.run.ended);
  if (st.dy == null) {
    const sug = T.suggestSequence(p, [st.date])[0];
    st.wk = sug.wk || (running ? P.status(p).next?.wk || 1 : 1);
    st.dy = sug.dy ?? 0;
  }
  const maxWk = p.weeks > 0 ? p.weeks : Math.max(12, (running ? P.status(p).week : 1) + 4);
  const matches = T.dayMatches(p, st.date, st.wk);
  const days = p.days.map((d, dy) => {
    const m = matches.find((x) => x.dy === dy);
    const other = running ? T.slotSets(p, st.wk, dy).find((s) => s.date !== st.date && C.isDone(s)) : null;
    return `<label class="check tagday"><input type="radio" name="pt-day" data-chg="ptday" value="${dy}" ${st.dy === dy ? 'checked' : ''}>
      <span><b>${dayName(p, dy)}</b><small class="muted">${m.hits} of ${m.of} exercises match${other ? ` · already done ${esc(shortDate(other.date))}` : ''}</small></span></label>`;
  }).join('');
  // preview of what links
  const ids = new Set(setsOn(st.date).map((s) => s.exerciseId));
  const items = P.itemsFor(p, st.dy, st.wk).map((it) => P.itemAt(it, st.wk));
  const linkIds = new Set(items.map((it) => (p.run?.swaps || {})[it.id] || it.exerciseId));
  const prev = [...ids].map((id) => `<li class="${linkIds.has(id) ? 'ok' : 'off'}">${linkIds.has(id) ? '✓' : '–'} ${esc(ex(id)?.name || 'Deleted')}${linkIds.has(id) ? '' : ' <span class="muted small">extra, not part of this day</span>'}</li>`).join('');
  const missing = items.filter((it) => !ids.has((p.run?.swaps || {})[it.id] || it.exerciseId)).map((it) => esc(ex(it.exerciseId)?.name || 'Deleted'));
  const other = running ? T.slotSets(p, st.wk, st.dy).find((s) => s.date !== st.date && C.isDone(s)) : null;
  return `${sheetHead('Tag as program day')}
    <div class="scroll form">
      <p class="muted small">${esc(shortDate(st.date))}'s workout counts as this program day: the program's progress, its progression and the "last time" for each lift use it.</p>
      ${progs.length > 1 ? `<label class="lab" for="pt-prog">Program</label><select id="pt-prog" data-chg="ptprog">${progs.map((x) => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)}${x.run && !x.run.ended ? ' (running)' : ''}</option>`).join('')}</select>` : `<p><b>${esc(p.name)}</b></p>`}
      <label class="lab" for="pt-wk">Week</label><select id="pt-wk" data-chg="ptwk">${Array.from({ length: maxWk }, (_, i) => `<option value="${i + 1}" ${st.wk === i + 1 ? 'selected' : ''}>Week ${i + 1}${(p.deloadWeeks || []).includes(i + 1) ? ' (deload)' : ''}</option>`).join('')}</select>
      <span class="lab">Day</span>${days}
      <span class="lab">Exercises</span><ul class="tagprev">${prev}</ul>
      ${missing.length ? `<p class="muted small">Not done that day: ${missing.join(', ')}.</p>` : ''}
      ${!running ? `<p class="small warnline">${esc(p.name)} isn't running. Tagging starts it as of ${esc(shortDate(st.date))}${P.active() ? ` and ends ${esc(P.active().name)}` : ''}.</p>` : st.date < p.run.start ? `<p class="small warnline">This is before the run started (${esc(shortDate(p.run.start))}); the start moves back to ${esc(shortDate(st.date))}.</p>` : ''}
      ${other ? `<p class="small warnline">${esc(shortDate(other.date))} is ${slotLabel(p, st.wk, st.dy)} now; it loses that tag.</p>` : ''}
      <button class="wide primary" data-act="ptsave">Tag as ${slotLabel(p, st.wk, st.dy)}</button>
      ${cur ? `<button class="wide ghost" data-act="ptremove">Remove program tag (${esc(cur.p.name)}, ${slotLabel(cur.p, cur.wk, cur.dy)})</button>` : ''}
    </div>`;
}
A.progtag = () => push({ type: 'progtag', date: ui.date });
A.ptprog = (d) => { const st = top(); st.prog = d.value; st.dy = null; renderLayer(); };
A.ptwk = (d) => { top().wk = Number(d.value); renderLayer(); };
A.ptday = (d) => { top().dy = Number(d.value); renderLayer(); };
A.ptsave = async () => {
  const st = top();
  const p = S.get('programs', st.prog);
  const r = await T.tagDay(p, st.date, st.wk, st.dy);
  toast(`Tagged as ${slotLabel(p, st.wk, st.dy).replace(/&amp;/g, '&')}: ${r.linked} exercise${r.linked === 1 ? '' : 's'} linked${r.extra ? `, ${r.extra} extra` : ''}`);
  pop();
};
A.ptremove = async () => {
  const st = top();
  if (!(await confirmBox(`Remove the program tag from ${esc(shortDate(st.date))}? The sets stay; that program day goes back to not done.`, 'Remove tag', true))) return;
  await T.untagDay(st.date);
  toast('Program tag removed');
  pop();
};

// ---------- tag many past workouts: { type: 'backfill', id, from } ----------
export function sheetBackfill(st) {
  const p = S.get('programs', st.id);
  const running = !!(p.run && !p.run.ended);
  if (!st.from) st.from = running ? p.run.start : C.addDays(today(), -56);
  if (!st.rows) {
    const dates = T.workoutDays(null, 400).map((d) => d.date).filter((d) => d >= st.from && d <= today())
      .filter((d) => !setsOn(d).some((s) => s.prog === p.id && running && s.run === p.run.id)).sort();
    st.rows = T.suggestSequence(p, dates).map((r) => ({ ...r, on: r.wk != null }));
  }
  const maxWk = p.weeks > 0 ? p.weeks : 52;
  const opts = (r) => `<option value="">Not a program day</option>` + Array.from({ length: maxWk }, (_, w) => p.days.map((_, dy) => `<option value="${w + 1}|${dy}" ${r.wk === w + 1 && r.dy === dy ? 'selected' : ''}>W${w + 1} · ${dayName(p, dy)}</option>`).join('')).join('');
  const rows = st.rows.map((r, i) => {
    const ids = [...new Set(setsOn(r.date).filter(C.isDone).map((s) => s.exerciseId))];
    const tg = tagOf(r.date);
    return `<div class="bfrow ${r.on ? '' : 'off'}">
      <label class="bfdate"><input type="checkbox" data-chg="bfon" data-i="${i}" ${r.on ? 'checked' : ''}><b>${esc(shortDate(r.date))}</b></label>
      <select data-chg="bfslot" data-i="${i}">${opts(r)}</select>
      <span class="muted small bfex">${exNames(ids, 3)}${r.wk != null ? ` · ${r.hits}/${r.of} match` : ''}${tg && tg.p.id !== p.id ? ` · now ${esc(tg.p.name)}` : ''}</span>
    </div>`;
  }).join('');
  const n = st.rows.filter((r) => r.on && r.wk != null).length;
  return `${sheetHead('Tag past workouts')}
    <div class="scroll form">
      <p class="muted small">Each past workout is matched to the next ${esc(p.name)} day with the same exercises, in program order. Change any row, or untick it to leave it out.</p>
      <label class="lab" for="bf-from">Workouts since</label><input id="bf-from" type="date" value="${esc(st.from)}" data-chg="bffrom">
      ${!running && n ? `<p class="small warnline">${esc(p.name)} isn't running; tagging starts it as of the first tagged workout.</p>` : ''}
      <div class="bflist">${rows || '<p class="muted small">No logged workouts in that range.</p>'}</div>
      <button class="wide primary" data-act="bfsave" ${n ? '' : 'disabled'}>Tag ${n} workout${n === 1 ? '' : 's'}</button>
    </div>`;
}
A.backfill = (d) => push({ type: 'backfill', id: d.id });
A.bffrom = (d) => { const st = top(); st.from = d.value; st.rows = null; renderLayer(); };
A.bfon = (d) => { const r = top().rows[d.i]; r.on = d.checked; renderLayer(); };
A.bfslot = (d) => { const r = top().rows[d.i]; if (!d.value) { r.wk = null; r.dy = null; r.on = false; } else { const [w, dy] = d.value.split('|').map(Number); r.wk = w; r.dy = dy; r.on = true; } renderLayer(); };
A.bfsave = async () => {
  const st = top();
  const rows = st.rows.filter((r) => r.on && r.wk != null).sort((a, b) => (a.date < b.date ? -1 : 1));
  const seen = new Set();
  for (const r of rows) { const k = P.key(r.wk, r.dy); if (seen.has(k)) return toast(`Two workouts are set to W${r.wk} · ${S.get('programs', st.id).days[r.dy]?.name}. Change one.`); seen.add(k); }
  let linked = 0;
  for (const r of rows) { const res = await T.tagDay(S.get('programs', st.id), r.date, r.wk, r.dy); linked += res.linked; }
  toast(`Tagged ${rows.length} workout${rows.length === 1 ? '' : 's'} (${linked} exercises linked)`);
  pop();
};

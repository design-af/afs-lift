// AFS Lift UI: the workout's time: elapsed, pause, set the duration or start time, move it to another date.
import * as S from '../store.js';
import * as C from '../calc.js';
import { A, top, ui } from './state.js';
import { $, esc, render, renderLayer, setsOn, sheetHead, toast, toastAction, today, confirmBox, pop } from './core.js';
import { liveWorkoutClear } from '../native.js';
import { clockOf, dayStart, ticks } from '../clock.js';
import { moveDay } from '../programTag.js';
import { kcalBlock, kcalRefresh } from './kcal-ui.js';

// The workout record ("w|date"): start, end, pausedMs (total), pausedAt (while paused).
export function workoutRec(date) {
  const fin = clockOf(date);
  const ats = ticks(date);
  const start = fin?.start || (ats.length ? Math.min(...ats) - 120000 : 0);
  return { id: 'w|' + date, ...(fin || {}), start };
}
// Start the workout clock (once): when you start a program day, add the first exercise or log a set today.
export async function ensureStarted(date, back = 0) {
  if (date !== today()) return;
  const rec = clockOf(date);
  if (rec?.start || rec?.end) return;
  await S.put('notes', { ...(rec || {}), id: 'w|' + date, start: Date.now() - back });
}
// Still going: started, not finished, and not left open for over 12 hours.
export const isRunning = (r, now = Date.now()) => !!r.start && !r.end && now - r.start < 12 * 3600e3;
// A past day never finished: its clock stops a minute after the last set.
const openPast = (r) => r.start && !r.end && !isRunning(r) && r.id.slice(2) < today();
export function elapsedMs(r, now = Date.now()) {
  if (!r.start) return 0;
  const until = r.end || (openPast(r) ? Math.max(r.start, ...ticks(r.id.slice(2)).map((t) => t + 60000)) : r.pausedAt || now);
  return Math.max(0, until - r.start - (r.pausedMs || 0));
}

export function sheetWorkoutTime(st) {
  const date = st.date || ui.date;
  const r = workoutRec(date);
  const ms = elapsedMs(r);
  const h = Math.floor(ms / 3600e3), m = Math.floor((ms % 3600e3) / 60000);
  const startT = r.start ? new Date(r.start) : null;
  const hhmm = startT ? `${String(startT.getHours()).padStart(2, '0')}:${String(startT.getMinutes()).padStart(2, '0')}` : '';
  const live = r.start && !r.end && !openPast(r);
  st.was = { h: r.start ? String(h) : '', m: r.start ? String(m) : '', start: hhmm };
  const state = r.end ? 'Finished' : openPast(r) ? 'Not finished' : r.pausedAt ? 'Paused' : r.start ? 'Running' : 'Not started';
  st.after = (layer) => {
    kcalRefresh(date);
    clearInterval(sheetWorkoutTime.t);
    if (!live || r.pausedAt) return;
    sheetWorkoutTime.t = setInterval(() => { const el = $('#wt-big', layer); if (!el || top() !== st) return clearInterval(sheetWorkoutTime.t); el.textContent = C.fmtDuration(Math.round(elapsedMs(workoutRec(date)) / 1000)); }, 1000);
  };
  return `${sheetHead('Workout time')}
    <div class="scroll form wtime">
      <div class="wtbig"><b id="wt-big">${C.fmtDuration(Math.round(ms / 1000))}</b><span class="muted">${state}${r.pausedMs ? ` · ${Math.round(r.pausedMs / 60000)} min paused` : ''}</span></div>
      ${date === today() ? `<div class="wtrow">${live ? `<button class="${r.pausedAt ? 'primary' : ''}" data-act="wtpause">${r.pausedAt ? 'Resume' : 'Pause'}</button>` : r.end ? '<button data-act="wtreopen">Reopen workout</button>' : ''}<button data-act="wtzero">${r.start ? 'Restart from 0:00' : 'Start the clock'}</button></div>` : ''}
      <label class="lab">Duration</label>
      <div class="row2"><label class="unitin"><input id="wt-h" inputmode="numeric" value="${r.start ? h : ''}" aria-label="Hours"><span>h</span></label><label class="unitin"><input id="wt-m" inputmode="numeric" value="${r.start ? m : ''}" aria-label="Minutes"><span>min</span></label></div>
      <label class="lab" for="wt-start">Started at</label><input id="wt-start" type="time" value="${hhmm}">
      <label class="lab" for="wt-date">Date</label><input id="wt-date" type="date" value="${date}">
      <p class="muted small">Changing the date moves every set and note of this workout to that day.</p>
      ${setsOn(date).some(C.isDone) ? kcalBlock(date) : ''}
      <button class="primary wide" data-act="wtsave">Done</button>
      ${r.end && date !== today() ? `<button class="wide" data-act="wtreopen">Reopen workout</button>` : ''}
    </div>`;
}

async function saveRec(rec) { await S.put('notes', rec); }

A.wtime = () => push2({ type: 'wtime', date: ui.date });
function push2(s) { ui.stack.push(s); renderLayer(); }

A.wtpause = async () => {
  const st = top(); const r = workoutRec(st.date);
  if (r.pausedAt) { r.pausedMs = (r.pausedMs || 0) + (Date.now() - r.pausedAt); delete r.pausedAt; toast('Resumed'); }
  else { r.pausedAt = Date.now(); toast('Paused'); }
  await saveRec(r); renderLayer();
};
A.wtreopen = async () => { const st = top(); const r = workoutRec(st.date); delete r.end; await saveRec(r); toast('Workout reopened'); renderLayer(); };

// The clock from zero, today only. The sets stay as they are.
A.wtzero = async () => {
  const st = top(), id = 'w|' + st.date, was = S.get('notes', id);
  await saveRec({ id, start: Date.now() });
  renderLayer();
  toastAction('The clock starts now', 'Undo', async () => { if (was) await saveRec(was); else await S.del('notes', id); if (ui.stack.length) renderLayer(); else render(); });
};

// Works out the record from what was changed in the sheet; what wasn't touched stays as it is. A string says
// what's wrong. A start is a time on the workout's own day. Changing the length keeps a finished workout's start,
// or a running one's present: both changed on a running workout puts the difference down as paused.
function retimed(date, st) {
  const r = workoutRec(date), was = st.was;
  const hv = $('#wt-h').value.trim(), mv = $('#wt-m').value.trim(), sv = $('#wt-start').value;
  const long = (hv !== was.h || mv !== was.m) && (hv || mv), moved = sv && sv !== was.start;
  if (!long && !moved) return null;
  const want = ((parseInt(hv, 10) || 0) * 60 + (parseInt(mv, 10) || 0)) * 60000;
  const at = moved ? dayStart(date) + sv.split(':').reduce((a, x) => a * 60 + Number(x), 0) * 60000 : 0;
  if (at > Date.now()) return 'That start is later than now.';
  if (!r.end && (isRunning(r) || date === today())) {
    const now = r.pausedAt || Date.now();
    if (at > now) return 'That start is later than when you paused.';
    if (moved) { r.start = at; if (long) { if (want > now - at) return 'That’s longer than since the start.'; r.pausedMs = now - at - want; } else if ((r.pausedMs || 0) > now - at) r.pausedMs = 0; }
    else r.start = now - want - (r.pausedMs || 0);
    return r;
  }
  const len = long ? want : elapsedMs(r);
  if (!(len > 0)) return 'Give it a duration too.';
  r.start = at || r.start || dayStart(date) + 12 * 3600e3;
  r.end = r.start + len + (r.pausedMs || 0);
  delete r.pausedAt;
  return r;
}
// Leaving with the back button saves too, but never holds you there over a time that can't be right.
A.wtsave = async (d) => {
  const st = top(); const date = st.date;
  if (!$('#wt-h')) { clearInterval(sheetWorkoutTime.t); return pop(); }
  const newDate = $('#wt-date').value, r = retimed(date, st);
  if (typeof r === 'string') { toast(d?.leave ? `${r} The time stays as it was.` : r); if (!d?.leave) return; }
  const there = newDate && newDate !== date ? setsOn(newDate).length : 0;
  if (there && !(await confirmBox(`${esc(newDate)} already has ${there} sets. Move this workout onto that day anyway?`, 'Move', true))) return;
  if (r?.id) await saveRec(r);
  if (newDate && newDate !== date) {
    await moveDay(date, newDate);
    if (date === today()) liveWorkoutClear();
    ui.date = newDate;
    toast(`Moved to ${newDate}`);
  }
  clearInterval(sheetWorkoutTime.t);
  pop();
};

// Clear a whole day: every set (logged or not) and the day's workout notes.
export async function clearDay(date) {
  const sets = setsOn(date);
  const notes = S.data.notes.filter((n) => n.id === date || n.id.endsWith('|' + date));
  if (!sets.length && !notes.length) return toast('Nothing on this day.');
  const done = sets.filter(C.isDone).length;
  if (!(await confirmBox(`Clear <b>${esc(date)}</b>? ${sets.length} set${sets.length === 1 ? '' : 's'} (${done} logged) and the day's notes are deleted. A program day done here goes back to not done. This can't be undone, except by restoring a backup.`, 'Clear day', true))) return;
  await S.delMany('sets', sets.map((s) => s.id));
  for (const n of notes) await S.del('notes', n.id);
  if (date === today()) liveWorkoutClear();
  toast('Day cleared');
  render();
}

// AFS Lift UI: the workout's time: elapsed, pause, set the duration or start time, move it to another date.
import * as S from '../store.js';
import * as C from '../calc.js';
import { A, top, ui } from './state.js';
import { $, esc, render, renderLayer, setsOn, sheetHead, toast, today, confirmBox, pop } from './core.js';
import { liveWorkoutClear } from '../native.js';
import { kcalBlock, kcalRefresh } from './kcal-ui.js';

// The workout record ("w|date"): start, end, pausedMs (total), pausedAt (while paused).
export function workoutRec(date) {
  const fin = S.get('notes', 'w|' + date);
  const ats = setsOn(date).map((s) => s.at).filter((t) => t > 1e12);
  const start = fin?.start || (ats.length ? Math.min(...ats) - 120000 : 0);
  return { id: 'w|' + date, ...(fin || {}), start };
}
// Start the workout clock (once): when you start a program day, add the first exercise or log a set today.
export async function ensureStarted(date, back = 0) {
  if (date !== today()) return;
  const rec = S.get('notes', 'w|' + date);
  if (rec?.start || rec?.end) return;
  await S.put('notes', { ...(rec || {}), id: 'w|' + date, start: Date.now() - back });
}
// Still going: started, not finished, and not left open for over 12 hours.
export const isRunning = (r, now = Date.now()) => !!r.start && !r.end && now - r.start < 12 * 3600e3;
export function elapsedMs(r, now = Date.now()) {
  if (!r.start) return 0;
  const until = r.end || (r.pausedAt || now);
  return Math.max(0, until - r.start - (r.pausedMs || 0));
}

export function sheetWorkoutTime(st) {
  const date = st.date || ui.date;
  const r = workoutRec(date);
  const ms = elapsedMs(r);
  const h = Math.floor(ms / 3600e3), m = Math.floor((ms % 3600e3) / 60000);
  const startT = r.start ? new Date(r.start) : null;
  const hhmm = startT ? `${String(startT.getHours()).padStart(2, '0')}:${String(startT.getMinutes()).padStart(2, '0')}` : '';
  const state = r.end ? 'Finished' : r.pausedAt ? 'Paused' : r.start ? 'Running' : 'Not started';
  st.after = (layer) => {
    kcalRefresh(date);
    clearInterval(sheetWorkoutTime.t);
    if (r.end || r.pausedAt || !r.start) return;
    sheetWorkoutTime.t = setInterval(() => { const el = $('#wt-big', layer); if (!el || top() !== st) return clearInterval(sheetWorkoutTime.t); el.textContent = C.fmtDuration(Math.round(elapsedMs(workoutRec(date)) / 1000)); }, 1000);
  };
  return `${sheetHead('Workout time')}
    <div class="scroll form wtime">
      <div class="wtbig"><b id="wt-big">${C.fmtDuration(Math.round(ms / 1000))}</b><span class="muted">${state}${r.pausedMs ? ` · ${Math.round(r.pausedMs / 60000)} min paused` : ''}</span></div>
      ${r.start && !r.end ? `<button class="wide ${r.pausedAt ? 'primary' : ''}" data-act="wtpause">${r.pausedAt ? 'Resume' : 'Pause'}</button>` : ''}
      <label class="lab">Duration</label>
      <div class="row2"><label class="unitin"><input id="wt-h" inputmode="numeric" value="${r.start ? h : ''}" aria-label="Hours"><span>h</span></label><label class="unitin"><input id="wt-m" inputmode="numeric" value="${r.start ? m : ''}" aria-label="Minutes"><span>min</span></label></div>
      <label class="lab" for="wt-start">Started at</label><input id="wt-start" type="time" value="${hhmm}">
      <label class="lab" for="wt-date">Date</label><input id="wt-date" type="date" value="${date}">
      <p class="muted small">Changing the date moves every set and note of this workout to that day.</p>
      ${setsOn(date).some(C.isDone) ? kcalBlock(date) : ''}
      <button class="primary wide" data-act="wtsave">Done</button>
      ${r.end ? `<button class="wide" data-act="wtreopen">Reopen workout</button>` : ''}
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

A.wtsave = async () => {
  const st = top(); let date = st.date; const r = workoutRec(date);
  if (!$('#wt-h')) { clearInterval(sheetWorkoutTime.t); return pop(); }
  const h = parseInt($('#wt-h').value, 10) || 0, m = parseInt($('#wt-m').value, 10) || 0;
  const startVal = $('#wt-start').value, newDate = $('#wt-date').value;
  // start time
  if (startVal && r.start) {
    const [hh, mm] = startVal.split(':').map(Number);
    const d = new Date(r.start); d.setHours(hh, mm, 0, 0);
    const shift = d.getTime() - r.start;
    r.start = d.getTime();
    if (r.end) r.end += shift;
  }
  // duration: keep the start, move the end (or, while running, the start)
  const want = (h * 60 + m) * 60000;
  if (r.start && want > 0 && Math.abs(want - elapsedMs(r)) > 30000) {
    if (r.end) r.end = r.start + want + (r.pausedMs || 0);
    else r.start = (r.pausedAt || Date.now()) - want - (r.pausedMs || 0);
  }
  if (r.start) await saveRec(r);
  // move the whole workout to another date
  if (newDate && newDate !== date) {
    const there = setsOn(newDate);
    if (there.length && !(await confirmBox(`${esc(newDate)} already has ${there.length} sets. Move this workout onto that day anyway?`, 'Move', true))) return;
    const sets = setsOn(date);
    await S.putMany('sets', sets.map((s) => ({ ...s, date: newDate })));
    for (const n of S.data.notes.filter((x) => x.id === date || x.id.endsWith('|' + date))) {
      const id = n.id === date ? newDate : n.id.slice(0, -date.length) + newDate;
      if (!S.get('notes', id)) await S.put('notes', { ...n, id });
      await S.del('notes', n.id);
    }
    if (date === today()) liveWorkoutClear();
    ui.date = newDate; date = newDate;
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

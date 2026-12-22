// AFS Lift UI: reorder a day's exercises — just the names, in a list you can drag (or nudge with the
// arrows), with a link between neighbours to make them a superset. One sheet for both places:
//   workout:  today's exercises; saves the day's order and supersets as you go
//   program:  one day of the program you're editing; changes its items (saved with the program)
import * as S from '../store.js';
import * as P from '../programs.js';
import { A, top, ui } from './state.js';
import { cat, esc, ex, icon, renderLayer, sheetHead } from './core.js';
import { dayGroups, dayOrder } from './log.js';

// rows: [{ id, exId, link }] — link = superset with the next row
function workoutRows(date) {
  const groups = dayGroups(date);
  const order = dayOrder(date, groups);
  const ss = P.supersets(date);
  const seen = new Set(), out = [];
  for (const id of order) { // same order the workout shows: superset members together
    if (seen.has(id)) continue;
    const g = ss.find((x) => x.includes(id));
    const members = g ? order.filter((x) => g.includes(x)) : [id];
    members.forEach((x, i) => { seen.add(x); out.push({ id: x, exId: x, link: i < members.length - 1 }); });
  }
  return out;
}
function programRows(day) {
  return day.items.map((it, i) => {
    const g = (it.group || '').trim().toUpperCase();
    const nx = day.items[i + 1];
    return { id: it.id, exId: it.exerciseId, link: !!g && (nx?.group || '').trim().toUpperCase() === g };
  });
}

export function openReorder(opts) { ui.stack.push({ type: 'reorder', ...opts }); renderLayer(); }

export function sheetReorder(st) {
  const rows = st.mode === 'program' ? programRows(st.edit.draft.days[st.di]) : workoutRows(st.date);
  const list = rows.map((r, i) => {
    const e = ex(r.exId);
    const last = i === rows.length - 1;
    return `<li class="rorow ${r.link ? 'linked' : ''} ${i && rows[i - 1].link ? 'linkedabove' : ''}" data-i="${i}" style="--cat:${cat(e).color}">
        <span class="rohandle" data-drag="${i}" aria-label="Drag to move ${esc(e?.name || '')}">${icon('updown')}</span>
        <span class="ron">${i + 1}</span>
        <b class="roname">${esc(e?.name || 'Deleted exercise')}</b>
        <button class="icon sm" data-act="romove" data-i="${i}" data-d="-1" ${i ? '' : 'disabled'} aria-label="Move up">${icon('up')}</button>
        <button class="icon sm" data-act="romove" data-i="${i}" data-d="1" ${last ? 'disabled' : ''} aria-label="Move down">${icon('down')}</button>
      </li>${last ? '' : `<li class="rolink"><button class="${r.link ? 'on' : ''}" data-act="rolink" data-i="${i}" aria-pressed="${r.link}">${icon('link')}<span>${r.link ? 'Superset' : 'Superset'}</span></button></li>`}`;
  }).join('');
  return `${sheetHead(st.mode === 'program' ? `Reorder · ${esc(st.edit.draft.days[st.di].name || 'day')}` : 'Reorder exercises')}
    <div class="scroll">
      <p class="muted small">Drag the handle or use the arrows. Tap the link between two exercises to make them a superset (sets alternate); tap again to split them.${st.mode === 'program' ? ' Saved with the program.' : ''}</p>
      <ol class="rolist">${list || '<p class="muted">Nothing to reorder.</p>'}</ol>
    </div>`;
}

// Apply a new row list: order + superset runs.
async function apply(st, rows) {
  if (st.mode === 'program') {
    const day = st.edit.draft.days[st.di];
    const byId = new Map(day.items.map((it) => [it.id, it]));
    // superset runs get letters A, B, C…; lone exercises get none
    let letter = 0;
    const items = rows.map((r) => byId.get(r.id));
    for (let i = 0; i < items.length; i++) {
      const inRun = rows[i].link || (i && rows[i - 1].link);
      if (!inRun) { items[i].group = ''; continue; }
      if (!(i && rows[i - 1].link)) letter++;
      items[i].group = String.fromCharCode(64 + letter);
    }
    day.items = items;
  } else {
    const order = rows.map((r) => r.exId);
    await S.put('notes', { id: 'ord|' + st.date, order });
    const groups = [];
    let cur = [];
    rows.forEach((r, i) => { cur.push(r.exId); if (!r.link || i === rows.length - 1) { if (cur.length > 1) groups.push(cur); cur = []; } });
    await P.setSupersets(st.date, groups);
  }
  renderLayer();
}
const rowsOf = (st) => (st.mode === 'program' ? programRows(st.edit.draft.days[st.di]) : workoutRows(st.date));
// Moving a row takes it out of any superset it was in (link it again where it lands).
function moveRow(rows, i, j) {
  if (j < 0 || j >= rows.length || i === j) return rows;
  const r = [...rows].map((x) => ({ ...x }));
  if (i > 0) r[i - 1].link = r[i - 1].link && r[i].link; // the one above keeps a link only if it bridged through
  const [m] = r.splice(i, 1);
  m.link = false;
  r.splice(j, 0, m);
  if (j > 0) r[j - 1].link = false;
  if (r.length) r[r.length - 1].link = false;
  return r;
}
A.romove = (d) => { const st = top(); const i = Number(d.i); apply(st, moveRow(rowsOf(st), i, i + Number(d.d))); };
A.rolink = (d) => { const st = top(); const r = rowsOf(st).map((x) => ({ ...x })); const i = Number(d.i); r[i].link = !r[i].link; apply(st, r); };

// Drag by the handle: the row follows your finger; it lands where you let go.
let drag = null;
document.addEventListener('pointerdown', (ev) => {
  const h = ev.target.closest?.('[data-drag]');
  if (!h || top()?.type !== 'reorder') return;
  const li = h.closest('.rorow');
  const rowsEls = [...document.querySelectorAll('#layer .rorow')];
  drag = { i: Number(h.dataset.drag), li, y0: ev.clientY, pid: ev.pointerId, mids: rowsEls.map((el) => { const b = el.getBoundingClientRect(); return b.top + b.height / 2; }) };
  li.classList.add('dragging');
  h.setPointerCapture?.(ev.pointerId);
  ev.preventDefault();
});
document.addEventListener('pointermove', (ev) => {
  if (!drag || ev.pointerId !== drag.pid) return;
  drag.li.style.translate = `0 ${ev.clientY - drag.y0}px`;
});
const drop = (ev) => {
  if (!drag || ev.pointerId !== drag.pid) return;
  const { i, li, y0, mids } = drag;
  drag = null;
  li.classList.remove('dragging');
  li.style.translate = '';
  const y = mids[i] + (ev.clientY - y0);
  const j = mids.filter((m, k) => k !== i && m < y).length; // the other rows above the drop point
  if (j !== i) { const st = top(); apply(st, moveRow(rowsOf(st), i, j)); }
};
document.addEventListener('pointerup', drop);
document.addEventListener('pointercancel', drop);

A.wreorder = () => openReorder({ mode: 'workout', date: ui.date });
A.pgreorder = () => { const ed = top(); openReorder({ mode: 'program', edit: ed, di: ed.di }); };

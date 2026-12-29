// AFS Lift UI: swiping a row. A food in the Macros log: right to edit, left to delete, with Undo.
// A set (list view). Right: plate calculator at that set's weight.
// Left: delete it, after "Are you sure?" (with "don't ask again for this exercise today"), then Undo.
// The row follows your finger once the move is clearly sideways; past ~35% of its width it counts.
import * as S from '../store.js';
import * as C from '../calc.js';
import { A } from './state.js';
import { W, esc, ex, modal, render, toastAction, uOf } from './core.js';
import { openPlates } from './sheets-tools.js';

// the weight shown in the row right now (typed but not logged counts), in kg
function rowKg(row, s) {
  const v = parseFloat(row.querySelector('.win[data-wf="kg"]')?.value);
  return v > 0 || v < 0 ? C.fromUnit(v, uOf(ex(s.exerciseId))) : s.kg || s.tkg || 0;
}
const noAskKey = (s) => s.date + '|' + s.exerciseId;
async function askDelete(s) {
  if ((S.settings.noAskDel || {})[noAskKey(s)]) return true;
  const e = ex(s.exerciseId);
  const what = s.kg > 0 && s.reps > 0 ? `${W(s.kg)}×${s.reps}` : s.reps > 0 ? `${s.reps} reps` : 'this set';
  let noAsk = false;
  const p = modal(`<p>Delete this set?</p><p><b>${esc(e?.name || 'Set')}</b> · ${what}</p>
    <label class="chkline"><input type="checkbox" id="del-noask"> Don't ask again for this exercise today</label>
    <div class="btns"><button data-m="no">Cancel</button><button class="danger" data-m="del">Delete</button></div>`);
  document.getElementById('del-noask')?.addEventListener('change', (ev) => { noAsk = ev.target.checked; });
  const v = await p;
  if (v !== 'del') return false;
  if (noAsk) {
    const today = s.date, keep = Object.fromEntries(Object.entries(S.settings.noAskDel || {}).filter(([k]) => k.startsWith(today + '|')));
    await S.saveSettings({ noAskDel: { ...keep, [noAskKey(s)]: true } });
  }
  return true;
}

// what each kind of row does: right and left get the row's id, and `back` to slide it home again. A left that goes
// ahead resolves true once the row may fade out, and `gone` then takes it off.
const KINDS = [
  { rows: '.wscroll .wrow:not(.whead)',
    right: (id, row, back) => { const set = S.get('sets', id); back(); if (set) openPlates(set.exerciseId, rowKg(row, set), set.id); else render(); },
    left: async (id) => { const set = S.get('sets', id); if (!set) render(); return !!set && askDelete(set); },
    gone: async (id) => {
      const set = S.get('sets', id);
      await S.del('sets', id);
      render();
      toastAction('Set deleted', 'Undo', async () => { await S.put('sets', set); render(); });
    } },
  // a food or supplement in the log goes straight away, as Remove does, with Undo
  { rows: '.fhour .frow', right: (id, row, back) => { back(); A.foodswedit({ id }); }, left: () => true, gone: (id) => A.foodswdel({ id }) },
];

let g = null; // { kind, row, id, x0, y0, dx, on }
const reset = (row) => { row.classList.remove('swiping', 'swdel', 'swgo'); row.style.translate = ''; };

document.addEventListener('pointerdown', (ev) => {
  if (ev.pointerType === 'mouse' && ev.button !== 0) return;
  const kind = KINDS.find((k) => ev.target.closest?.(k.rows)), row = kind && ev.target.closest(kind.rows);
  const id = row?.querySelector('[data-id]')?.dataset.id;
  if (!row || !id) return;
  g = { kind, row, id, x0: ev.clientX, y0: ev.clientY, dx: 0, on: false, pid: ev.pointerId };
}, { passive: true });

document.addEventListener('pointermove', (ev) => {
  if (!g || ev.pointerId !== g.pid) return;
  const dx = ev.clientX - g.x0, dy = ev.clientY - g.y0;
  if (!g.on) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { g = null; return; } // a scroll, not a swipe
    if (Math.abs(dx) < 14) return;
    g.on = true;
    g.row.classList.add('swiping');
    document.activeElement?.blur?.();
  }
  g.dx = dx;
  g.row.style.translate = `${dx}px 0`;
  const past = Math.abs(dx) > g.row.offsetWidth * 0.35;
  g.row.classList.toggle('swdel', past && dx < 0);
  g.row.classList.toggle('swgo', past && dx > 0);
  g.row.dataset.dir = dx < 0 ? 'l' : 'r';
}, { passive: true });

const end = async (ev) => {
  if (!g || ev.pointerId !== g.pid) return;
  const { kind, row, id, dx, on } = g;
  g = null;
  if (!on) return;
  // swallow the click that follows a drag
  const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
  document.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => document.removeEventListener('click', stop, { capture: true }), 50);
  if (Math.abs(dx) <= row.offsetWidth * 0.35) return reset(row);
  if (dx > 0) return kind.right(id, row, () => reset(row));
  row.style.translate = '-110% 0';
  if (!(await kind.left(id))) return reset(row);
  row.classList.add('gone');
  await new Promise((r) => setTimeout(r, 160));
  await kind.gone(id);
};
document.addEventListener('pointerup', end);
document.addEventListener('pointercancel', (ev) => { if (g && ev.pointerId === g.pid) { reset(g.row); g = null; } });

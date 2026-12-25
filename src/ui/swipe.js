// AFS Lift UI: swipe a set row (list view). Right: plate calculator at that set's weight.
// Left: delete it, after "Are you sure?" (with "don't ask again for this exercise today"), then Undo.
// The row follows your finger once the move is clearly sideways; past ~35% of its width it counts.
import * as S from '../store.js';
import * as C from '../calc.js';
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

let g = null; // { row, id, x0, y0, dx, on }
const rowOf = (t) => t.closest?.('.wscroll .wrow:not(.whead)');

document.addEventListener('pointerdown', (ev) => {
  if (ev.pointerType === 'mouse' && ev.button !== 0) return;
  const row = rowOf(ev.target);
  const id = row?.querySelector('[data-id]')?.dataset.id;
  if (!row || !id) return;
  g = { row, id, x0: ev.clientX, y0: ev.clientY, dx: 0, on: false, pid: ev.pointerId };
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
  g.row.classList.toggle('swplates', past && dx > 0);
  g.row.dataset.dir = dx < 0 ? 'l' : 'r';
}, { passive: true });

const end = async (ev) => {
  if (!g || ev.pointerId !== g.pid) return;
  const { row, id, dx, on } = g;
  g = null;
  if (!on) return;
  // swallow the click that follows a drag
  const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
  document.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => document.removeEventListener('click', stop, { capture: true }), 50);
  if (Math.abs(dx) <= row.offsetWidth * 0.35) {
    row.classList.remove('swiping', 'swdel', 'swplates');
    row.style.translate = '';
    return;
  }
  const set = S.get('sets', id);
  const back = () => { row.classList.remove('swiping', 'swdel', 'swplates'); row.style.translate = ''; };
  if (!set) return render();
  if (dx > 0) { back(); openPlates(set.exerciseId, rowKg(row, set), set.id); return; }
  row.style.translate = '-110% 0';
  if (!(await askDelete(set))) { back(); return; }
  row.classList.add('gone');
  await new Promise((r) => setTimeout(r, 160));
  await S.del('sets', id);
  render();
  toastAction('Set deleted', 'Undo', async () => { await S.put('sets', set); render(); });
};
document.addEventListener('pointerup', end);
document.addEventListener('pointercancel', (ev) => { if (g && ev.pointerId === g.pid) { g.row.classList.remove('swiping', 'swdel', 'swplates'); g.row.style.translate = ''; g = null; } });

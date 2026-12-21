// AFS Lift UI: swipe a set row left or right to delete it (list view), with Undo.
// The row follows your finger once the move is clearly sideways; past ~35% of its width it slides off.
import * as S from '../store.js';
import { render, toastAction } from './core.js';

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
  g.row.classList.toggle('swdel', Math.abs(dx) > g.row.offsetWidth * 0.35);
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
    row.classList.remove('swiping', 'swdel');
    row.style.translate = '';
    return;
  }
  row.style.translate = `${dx < 0 ? '-' : ''}110% 0`;
  row.classList.add('gone');
  const set = S.get('sets', id);
  await new Promise((r) => setTimeout(r, 160));
  if (!set) return render();
  await S.del('sets', id);
  render();
  toastAction('Set deleted', 'Undo', async () => { await S.put('sets', set); render(); });
};
document.addEventListener('pointerup', end);
document.addEventListener('pointercancel', (ev) => { if (g && ev.pointerId === g.pid) { g.row.classList.remove('swiping', 'swdel'); g.row.style.translate = ''; g = null; } });

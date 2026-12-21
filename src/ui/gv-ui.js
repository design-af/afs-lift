// AFS Lift UI: exercise animations (© Gym visual) — the figure with its credit, and the picker to choose one.
import * as S from '../store.js';
import * as G from '../gvlib.js';
import { A, top } from './state.js';
import { esc, ex, pop, push, render, renderLayer, sheetHead } from './core.js';

let asked = false;
export function gvEnsure() {
  if (G.gvReady() || asked || !G.gvOn()) return;
  asked = true;
  G.loadGv().then(() => { render(); if (top()) renderLayer(); });
}

// The animation for an exercise, credited. act/id make the picture tappable (e.g. open the exercise).
export function gvFigure(e, { cls = '', act = '', id = '' } = {}) {
  gvEnsure();
  const g = G.gvFor(e);
  if (!g) return '';
  const tap = act ? ` data-act="${act}" data-id="${esc(id)}"` : '';
  return `<figure class="gvfig ${cls}"><img src="${G.gvUrl(g)}" alt="${esc(g.name)}"${tap} loading="lazy" onerror="this.closest('figure').classList.add('gvoff')">
    <span class="gvoffmsg">Animation loads when you're online</span>
    <figcaption class="gvcap"><button class="gvc" data-act="gvcred" aria-label="Animation credit" aria-expanded="false">©</button><button class="gvcredit" data-act="openurl" data-url="${G.CREDIT_URL}" tabindex="-1">${G.CREDIT}</button></figcaption></figure>`;
}

// Under the figure on the exercise screen: which animation it is, and a way to change it.
export function gvControls(e) {
  if (!G.gvOn()) return '';
  gvEnsure();
  const g = G.gvReady() ? G.gvFor(e) : null;
  return `<p class="gvctl muted small">${g ? `Animation: ${esc(g.name)}${e.gv ? '' : ' (matched by name)'}` : 'No animation linked.'}
    <button class="chip ghost sm" data-act="gvpick" data-id="${e.id}">${g ? 'Change' : 'Find one'}</button></p>`;
}

// ---- picker: { type: 'gvpick', id, q }
export function sheetGvPick(st) {
  gvEnsure();
  const e = ex(st.id);
  st.q ??= e?.name || '';
  const cur = G.gvReady() ? G.gvFor(e) : null;
  return `${sheetHead('Choose an animation')}
    <div class="scroll form">
      <input class="search" id="gv-q" type="search" placeholder="Search, e.g. lever chest press" value="${esc(st.q)}" autocomplete="off">
      <p class="muted small">Machine lifts are called "lever" here (Machine Chest Press is Lever Chest Press). Animations © Gym visual, loaded online.</p>
      <div class="gvgrid" id="gv-list">${gvResults(st.q, cur?.id, e)}</div>
      <button class="wide ghost" data-act="gvset" data-v="-">No animation for ${esc(e?.name || 'this exercise')}</button>
      ${e?.gv ? '<button class="wide ghost" data-act="gvset" data-v="">Go back to the automatic match</button>' : ''}
    </div>`;
}
export function gvResults(q, curId) {
  if (!G.gvReady()) return '<p class="muted small">Loading…</p>';
  const list = G.gvSearch(q, 30);
  return list.length ? list.map((r) => `<button class="gvopt ${r.id === curId ? 'on' : ''}" data-act="gvset" data-v="${r.id}"><img src="${G.gvUrl(r)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><span>${esc(r.name)}</span></button>`).join('') : '<p class="muted small">Nothing by that name. Try fewer words.</p>';
}
A.gvpick = (d) => push({ type: 'gvpick', id: d.id });
// the faded © opens to show who owns the animation (tap the name to visit them); no redraw
A.gvcred = (d, el) => {
  const cap = (el || document.activeElement)?.closest?.('.gvcap');
  if (!cap) return;
  const open = cap.classList.toggle('open');
  cap.querySelector('.gvc')?.setAttribute('aria-expanded', String(open));
  cap.querySelector('.gvcredit')?.setAttribute('tabindex', open ? '0' : '-1');
};
A.gvset = async (d) => {
  const st = top();
  const e = ex(st.id);
  const next = { ...e, gv: d.v };
  if (d.v === '') delete next.gvAuto; // re-match by name next time
  await S.put('exercises', next);
  pop();
};

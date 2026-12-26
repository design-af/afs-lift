// AFS Lift UI: exercise animations (© Gym visual) — the figure with its credit, and the picker to choose one.
import * as S from '../store.js';
import * as G from '../gvlib.js';
import * as T from '../ttf3d.js';
import { t3Figure } from './t3-ui.js';
import { A, top } from './state.js';
import { esc, ex, pop, push, render, renderLayer, sheetHead } from './core.js';

let asked = false;
export function gvEnsure() {
  if (G.gvReady() || asked || !G.gvOn()) return;
  asked = true;
  G.loadGv().then(() => { render(); if (top()) renderLayer(); });
}

// Animations start paused on their first frame: the GIF plays underneath, hidden, and a canvas shows a
// still of it. Tap plays it; tap again freezes it on the frame it's on. What you started keeps playing
// when the screen redraws (e.g. after logging a set), for this session.
const playing = new Set();
const still = (img) => {
  const c = img.parentElement?.querySelector('canvas.gvstill');
  if (!c || !img.naturalWidth) return;
  const x = c.getContext('2d'), s = Math.min(c.width / img.naturalWidth, c.height / img.naturalHeight);
  const w = img.naturalWidth * s, h = img.naturalHeight * s;
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(img, (c.width - w) / 2, (c.height - h) / 2, w, h);
  img.closest('.gvfig, .gvopt')?.classList.add('gvready');
};
window.gvStill = still;
const anim = (url, alt) => `<span class="gvbox"><img src="${url}" alt="${esc(alt)}" loading="lazy" onload="gvStill(this)" onerror="this.closest('figure,.gvopt').classList.add('gvoff')"><canvas class="gvstill" width="180" height="180" aria-hidden="true"></canvas></span>`;

// The animation for an exercise, credited. Tapping it plays or pauses.
export function gvFigure(e, { cls = '' } = {}) {
  const r3 = T.t3For(e);
  if (r3) return t3Figure(e, r3, { cls });
  gvEnsure();
  const g = G.gvFor(e);
  if (!g) return '';
  const url = G.gvUrl(g), on = playing.has(url);
  return `<figure class="gvfig ${on ? 'playing' : 'paused'} ${cls}" data-act="gvplay" data-url="${esc(url)}" role="button" aria-label="${on ? 'Pause' : 'Play'} the ${esc(g.name)} animation">${anim(url, g.name)}
    <span class="gvoffmsg">Animation loads when you're online</span>
    <figcaption class="gvcap"><button class="gvc" data-act="gvcred" aria-label="Animation credit" aria-expanded="false">©</button><button class="gvcredit" data-act="openurl" data-url="${G.CREDIT_URL}" tabindex="-1">${G.CREDIT}</button></figcaption></figure>`;
}

// Under the figure on the exercise screen: which animation it is, and a way to change it.
export function gvControls(e) {
  const r3 = T.t3For(e);
  if (r3) return `<p class="gvctl muted small">3D: ${esc(r3.name)}${e.t3 ? '' : ' (matched by name)'}</p>`;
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
  return list.length ? list.map((r) => `<button class="gvopt paused ${r.id === curId ? 'on' : ''}" data-act="gvset" data-v="${r.id}">${anim(G.gvUrl(r), '')}<span>${esc(r.name)}</span></button>`).join('') : '<p class="muted small">Nothing by that name. Try fewer words.</p>';
}
A.gvpick = (d) => push({ type: 'gvpick', id: d.id });
A.gvplay = (d, fig) => {
  if (!fig || fig.classList.contains('gvoff')) return;
  const img = fig.querySelector('img');
  if (fig.classList.contains('paused')) { fig.classList.replace('paused', 'playing'); playing.add(d.url); }
  else { still(img); fig.classList.replace('playing', 'paused'); playing.delete(d.url); } // freeze on this frame
  fig.setAttribute('aria-label', fig.getAttribute('aria-label').replace(/^(Play|Pause)/, fig.classList.contains('playing') ? 'Pause' : 'Play'));
};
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

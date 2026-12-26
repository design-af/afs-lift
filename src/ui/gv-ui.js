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

// Under the figure on the exercise screen: which animation it is, and a way to change it (3D or GIF).
export function gvControls(e) {
  if (!e) return '';
  const r3 = T.t3For(e);
  if (!r3) gvEnsure();
  const g = !r3 && G.gvOn() && G.gvReady() ? G.gvFor(e) : null;
  const what = r3 ? `3D: ${esc(r3.name)}${e.t3 ? '' : ' (matched by name)'}` : g ? `Animation: ${esc(g.name)}${e.gv ? '' : ' (matched by name)'}` : 'No animation linked.';
  return `<p class="gvctl muted small">${what} <button class="chip ghost sm" data-act="gvpick" data-id="${e.id}">${r3 || g ? 'Change' : 'Find one'}</button></p>`;
}

// ---- picker: { type: 'gvpick', id, q, kind: '3d' | 'gif' } — 3D first; GIFs on their own tab
export function sheetGvPick(st) {
  const e = ex(st.id);
  st.q ??= e?.name || '';
  st.kind ??= T.t3On() ? '3d' : 'gif';
  if (st.kind === 'gif') gvEnsure();
  const name = esc(e?.name || 'this exercise');
  const custom = e && ((e.t3 && e.t3 !== '') || (e.gv && e.gv !== ''));
  return `${sheetHead('Choose an animation')}
    <div class="scroll form">
      <div class="segs">${T.t3On() ? `<button class="${st.kind === '3d' ? 'on' : ''}" data-act="gvkind" data-v="3d">3D</button>` : ''}<button class="${st.kind === 'gif' ? 'on' : ''}" data-act="gvkind" data-v="gif">GIF</button></div>
      <input class="search" id="gv-q" type="search" placeholder="${st.kind === '3d' ? 'Search, e.g. machine pec fly' : 'Search, e.g. lever chest press'}" value="${esc(st.q)}" autocomplete="off">
      <p class="muted small">${st.kind === '3d' ? '680 exercises in 3D (TalktoFit, MIT). Tap one to use it for this exercise.' : 'Machine lifts are called "lever" here (Machine Chest Press is Lever Chest Press). Animations © Gym visual, loaded online.'}</p>
      <div class="${st.kind === '3d' ? 't3list' : 'gvgrid'}" id="gv-list">${gvResults(st.q, null, e, st.kind)}</div>
      ${st.kind === '3d' ? `<button class="wide ghost" data-act="gvset3" data-v="-">No 3D for ${name} (show the GIF)</button>` : ''}
      <button class="wide ghost" data-act="gvnone">No animation for ${name}</button>
      ${custom ? '<button class="wide ghost" data-act="gvauto">Go back to the automatic match</button>' : ''}
    </div>`;
}
export function gvResults(q, _cur, e, kind) {
  const st = top();
  e ??= ex(st?.id);
  kind ??= st?.kind || 'gif';
  if (kind === '3d') {
    const cur = T.t3For(e)?.id, auto = T.t3Auto(e)?.id;
    let list = T.t3Search(q, 40);
    const first = [cur, auto].filter(Boolean).map(T.t3ById).filter(Boolean);
    list = [...first, ...list.filter((r) => !first.includes(r))];
    return list.length ? list.map((r) => `<button class="t3opt ${r.id === cur ? 'on' : ''}" data-act="gvset3" data-v="${r.id}"><b>${esc(r.name)}</b><span class="muted small">${r.id === cur ? 'In use · ' : r.id === auto ? 'Automatic match · ' : ''}${esc(r.muscles.slice(0, 3).map((m) => m.name).join(', '))}</span></button>`).join('') : '<p class="muted small">Nothing by that name. Try fewer words.</p>';
  }
  if (!G.gvReady()) return '<p class="muted small">Loading…</p>';
  const curId = G.gvFor(e)?.id;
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
const saveEx = async (patch, drop = []) => {
  const e = ex(top().id);
  const next = { ...e, ...patch };
  for (const k of drop) delete next[k];
  await S.put('exercises', next);
  pop();
};
A.gvkind = (d) => { top().kind = d.v; renderLayer(); };
// a GIF: it shows only without 3D, so picking one also turns 3D off for this exercise
A.gvset = (d) => saveEx({ gv: d.v, t3: '-' });
A.gvset3 = (d) => saveEx({ t3: d.v });
A.gvnone = () => saveEx({ t3: '-', gv: '-' });
A.gvauto = () => saveEx({}, ['t3', 'gv', 'gvAuto']);

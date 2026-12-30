// AFS Lift UI: 3D exercise animations. The small one works like the GIF did: a fixed view, paused on its first
// frame, tap to play or pause. The expand button opens the full viewer: turn and zoom the body, scrub, slow it
// down, show one muscle, switch body, and compare the correct form with common mistakes.
// Each slot keeps one canvas (and one WebGL player) that is moved into the new markup after every redraw,
// so redraws don't flicker or reload.
import * as S from '../store.js';
import * as T from '../ttf3d.js';
import { A, top } from './state.js';
import { esc, icon, push, render, renderLayer, sheetHead } from './core.js';

const slots = new Map(); // key -> { canvas, player: Promise, id, sex }
const playing = new Set(); // small views you started, by exercise id, for this session
const accent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3b82f6';

// Only draw what you can see: a player stops when its canvas leaves the page, scrolls away or folds, or has a
// page open over it, and carries on when it's back.
const settle = (s) => s.player.then((p) => p.show(s.seen && s.canvas.isConnected && (!top() || !!s.canvas.closest('#layer')))).catch(() => {});
const watch = new IntersectionObserver((list) => {
  for (const x of list) for (const s of slots.values()) if (s.canvas === x.target) { s.seen = x.isIntersecting; settle(s); }
});

function slot(key, full) {
  let s = slots.get(key);
  if (s) return s;
  const canvas = document.createElement('canvas');
  canvas.className = 't3c';
  s = { canvas, id: '', sex: '', seen: false };
  s.player = T.loadPlayer().then(({ ExercisePlayer }) => new ExercisePlayer(canvas, {
    data: T.DATA, interactive: full, accent: accent(), background: null,
    onFrame: full ? (f) => frameOut(f) : undefined,
    onMuscle: full ? (m) => { const st = top(); if (st?.type === 't3view') { st.muscle = m; renderLayer(); } } : undefined,
  }));
  slots.set(key, s);
  watch.observe(canvas);
  settle(s);
  return s;
}
function frameOut(f) {
  const r = document.getElementById('t3-seek'), l = document.getElementById('t3-fno');
  if (r && document.activeElement !== r) r.value = f;
  if (l) l.textContent = f + 1;
}

// a newer catalogue kept from an earlier check, then (once a day) look for updated files
let started = false;
function start() {
  if (started) return;
  started = true;
  T.loadKeptCatalog().then((ok) => ok && render());
  T.t3Sync().then((ok) => ok && render());
}

// put each slot's canvas into the figure drawn for it, and load what that figure shows
async function mount(fig) {
  start();
  const id = fig.dataset.t3, full = fig.dataset.key === 'full', sex = full ? (top()?.sex || T.t3Sex()) : T.t3Sex();
  const s = slot(fig.dataset.key, full);
  fig.querySelector('.t3box').appendChild(s.canvas);
  const p = await s.player;
  // opening the viewer again starts it playing, however you left it
  const st = full ? top() : null, fresh = full && s.st !== st;
  if (fresh) s.st = st;
  if (s.id !== id || s.sex !== sex) {
    s.id = id; s.sex = sex;
    const r = T.t3ById(id);
    fig.classList.remove('t3ready', 't3off');
    if (!full && !playing.has(id)) p.pause(); else p.play();
    try {
      await p.load(id, sex, r.muscles.map((m) => m.share));
      if (s.id !== id) return;
      s.frames = p.frames;
      fig.isConnected && fig.classList.add('t3ready');
      const seek = full && document.getElementById('t3-seek');
      if (seek) seek.max = p.frames - 1;
      if (full) apply(p, top());
    } catch (err) {
      if (err?.name === 'AbortError') return;
      s.id = ''; fig.classList.add('t3off');
      // not kept and can't download (offline): the small view falls back to the GIF for this session
      if (!full) { T.t3Fail(id); render(); if (top()) renderLayer(); }
    }
  } else { fig.classList.add('t3ready'); if (fresh) apply(p, st); }
}
let queued = false;
new MutationObserver(() => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; document.querySelectorAll('figure.t3fig[data-t3]').forEach((f) => { if (!f.querySelector('canvas')) mount(f); }); slots.forEach(settle); });
}).observe(document.documentElement, { childList: true, subtree: true });

// The small view (in place of the GIF). Tap plays or pauses; the corner button opens the full viewer.
export function t3Figure(e, r, { cls = '' } = {}) {
  const on = playing.has(r.id);
  return `<figure class="gvfig t3fig ${on ? 'playing' : 'paused'} ${cls}" data-act="t3play" data-key="mini-${cls || 'x'}" data-t3="${r.id}" role="button" aria-label="${on ? 'Pause' : 'Play'} the ${esc(r.name)} animation">
    <span class="t3box"></span><span class="t3load muted small">Loading 3D…</span><span class="gvoffmsg">3D loads when you're online</span>
    <span class="t3pp" aria-hidden="true">${icon('play')}</span>
    <button class="t3exp" data-act="t3open" data-id="${e.id}" data-t3="${r.id}" aria-label="Open the 3D viewer">${icon('expand')}</button></figure>`;
}
A.t3play = async (d, fig) => {
  const s = slots.get(fig?.dataset.key);
  if (!s || fig.classList.contains('t3off')) return;
  const p = await s.player, on = fig.classList.contains('paused');
  if (on) { p.play(); playing.add(d.t3); fig.classList.replace('paused', 'playing'); } else { p.pause(); playing.delete(d.t3); fig.classList.replace('playing', 'paused'); }
  fig.setAttribute('aria-label', fig.getAttribute('aria-label').replace(/^(Play|Pause)/, on ? 'Pause' : 'Play'));
};
A.t3open = (d) => {
  // pause the small one while the big one plays
  for (const [k, s] of slots) if (k !== 'full') s.player.then((p) => p.pause());
  document.querySelectorAll('figure.t3fig.playing').forEach((f) => f.classList.replace('playing', 'paused'));
  playing.clear();
  push({ type: 't3view', t3: d.t3, id: d.id, sex: T.t3Sex(), muscle: 0, mis: -1, wrong: true, speed: 1, playing: true });
};

// ---- the full viewer: { type: 't3view', t3, id, sex, muscle, mis, wrong, speed, playing }
function apply(p, st) {
  if (!st || st.type !== 't3view') return;
  const r = T.t3ById(st.t3);
  p.speed = st.speed;
  st.playing ? p.play() : p.pause();
  p.select(st.muscle);
  const m = r.mistakes[st.mis];
  p.compare(m ? { id: m.id, region: m.region } : null, st.wrong);
}
const withPlayer = (fn) => { const s = slots.get('full'); if (s) s.player.then((p) => { fn(p); }); };
export function sheetT3View(st) {
  const r = T.t3ById(st.t3);
  if (!r) return `${sheetHead('3D')}<div class="scroll"><p class="muted">Not found.</p></div>`;
  const seg = (act, val, cur, label) => `<button class="${cur ? 'on' : ''}" data-act="${act}" data-v="${val}">${label}</button>`;
  const m = r.mistakes[st.mis];
  return `${sheetHead(esc(r.name))}
    <div class="scroll t3full">
      <figure class="t3fig t3big" data-key="full" data-t3="${r.id}"><span class="t3box"></span><span class="t3load muted small">Loading 3D…</span><span class="gvoffmsg">3D loads when you're online</span>
        <span class="t3hint">Drag to turn · pinch to zoom · tap a muscle</span></figure>
      <div class="t3ctl">
        <button class="icon" data-act="t3step" data-v="-1" aria-label="Back one frame">${icon('stepb')}</button>
        <button class="icon t3main" data-act="t3pp" aria-label="${st.playing ? 'Pause' : 'Play'}">${icon(st.playing ? 'pause' : 'play')}</button>
        <button class="icon" data-act="t3step" data-v="1" aria-label="Forward one frame">${icon('stepf')}</button>
        <input id="t3-seek" type="range" min="0" max="${Math.max(1, (slots.get('full')?.frames || 120) - 1)}" value="0" oninput="t3Seek(this.value)" aria-label="Frame">
        <select data-chg="t3speed" aria-label="Speed">${[0.25, 0.5, 1].map((v) => `<option value="${v}" ${st.speed === v ? 'selected' : ''}>${v}×</option>`).join('')}</select>
      </div>
      <div class="t3row"><div class="segs t3sex">${seg('t3sex', 'male', st.sex === 'male', 'M')}${seg('t3sex', 'female', st.sex === 'female', 'F')}</div>
        <div class="chips t3mus">${seg('t3mus', 0, !st.muscle, 'All')}${r.muscles.map((x, i) => seg('t3mus', i + 1, st.muscle === i + 1, esc(x.name))).join('')}</div></div>
      ${r.mistakes.length ? `<div class="t3row">${m ? `<div class="segs t3wr">${seg('t3wrong', 0, !st.wrong, 'Right')}${seg('t3wrong', 1, st.wrong, 'Wrong')}</div>` : '<span class="muted small t3lbl">Mistakes</span>'}
        <div class="chips t3mis">${r.mistakes.map((x, i) => seg('t3mis', i, st.mis === i, esc(x.label))).join('')}</div></div>` : ''}
      <p class="muted small t3cred">3D: <button class="link" data-act="openurl" data-url="${T.CREDIT_URL}">TalktoFit 3D Exercises</button> (MIT) · machines: gym3d (MIT)</p>
    </div>`;
}
window.t3Seek = (v) => withPlayer((p) => { p.seek(Number(v)); const st = top(); if (st?.type === 't3view' && st.playing) { st.playing = false; p.pause(); renderLayer(); } });
const set = (patch) => { const st = top(); if (st?.type !== 't3view') return; Object.assign(st, patch); withPlayer((p) => apply(p, st)); renderLayer(); };
A.t3pp = () => set({ playing: !top().playing });
A.t3step = (d) => { withPlayer((p) => p.seek(p.frame + Number(d.v))); set({ playing: false }); };
A.t3speed = (d) => set({ speed: Number(d.value) });
A.t3mus = (d) => set({ muscle: Number(d.v) });
A.t3mis = (d) => { const i = Number(d.v), st = top(); set(st.mis === i ? { mis: -1 } : { mis: i, wrong: true }); };
A.t3wrong = (d) => set({ wrong: d.v === '1' });
A.t3sex = (d) => { S.settings.t3Sex = d.v; S.saveSettings(); set({ sex: d.v, mis: -1, muscle: 0 }); for (const [k, s] of slots) if (k !== 'full') s.id = ''; };

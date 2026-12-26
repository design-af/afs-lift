// AFS Lift: 3D exercise animations from TalktoFit 3D Exercises (MIT, github.com/cihataykas/talktofit-3d-exercises;
// gym machines from gym3d, MIT). Only the catalogue (names, muscles, mistakes) ships in the app. On the phone
// the clips, bodies and machines are downloaded from this repo's GitHub Pages the first time each is needed
// and kept in the app's storage, so they work offline and never make the APK bigger. A manifest with a
// fingerprint per file tells the app which kept files changed upstream; only those are fetched again.
// In the browser test space a bundled starter set is used instead (cat.web).
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import * as S from './store.js';
import { matchIn, toks } from './gvlib.js';
import cat from './data/ttf3d.json';

// test hook: localStorage.t3Remote points the browser at another copy and turns on keeping files
const testRemote = (() => { try { return localStorage.getItem('t3Remote'); } catch { return null; } })();
export const native = Capacitor.isNativePlatform() || !!testRemote;
export const REMOTE = testRemote || 'https://design-af.github.io/afs-lift/3d';
export const DATA = native ? REMOTE : './ttf3d';
export const CREDIT_URL = 'https://github.com/cihataykas/talktofit-3d-exercises';
const DIR = Directory.Data, ROOT = 'ttf3d';

let rows = [];
function setCatalog(list, only) {
  const keep = only ? new Set(only) : null;
  rows = list.filter(([id]) => !keep || keep.has(id)).map(([id, name, muscles, mistakes]) => ({
    id, name, eq: '', toks: toks(name),
    muscles: muscles.map(([n, share]) => ({ name: n, share })),
    mistakes: mistakes.map(([mid, region, label]) => ({ id: mid, region, label })),
  }));
}
setCatalog(cat.rows, native ? null : cat.web);

export const t3On = () => S.settings.t3Animations !== false;
export const t3ById = (id) => rows.find((r) => r.id === id) || null;
export const t3Sex = () => (S.settings.t3Sex === 'female' ? 'female' : 'male');
export const t3Match = (name) => matchIn(rows, name, { eqWild: true });
// For the picker: most words in common first (a word counts if a name word starts with it).
export function t3Search(q, n = 40) {
  const want = [...toks(q)];
  if (!want.length) return rows.slice(0, n);
  return rows.map((r) => { let k = 0; for (const w of want) if ([...r.toks].some((t) => t.startsWith(w))) k++; return { r, k }; })
    .filter((x) => x.k).sort((a, b) => b.k - a.k || a.r.toks.size - b.r.toks.size).slice(0, n).map((x) => x.r);
}
// what the automatic match would pick (ignoring any choice you made)
export const t3Auto = (e) => (e ? t3Match(e.name) || (e.aliases || []).map(t3Match).find(Boolean) || null : null);

// Exercises whose 3D couldn't load this session (offline and not kept yet): they show the GIF instead.
const failed = new Set();
export const t3Failed = (id) => failed.has(id);
export const t3Fail = (id) => failed.add(id);

// The 3D animation for one of your exercises: the one you picked ("-" = none), else a clear match by name.
export function t3For(e) {
  if (!e || !t3On()) return null;
  if (e.t3 === '-') return null;
  const r = e.t3 ? t3ById(e.t3) : t3Match(e.name) || (e.aliases || []).map(t3Match).find(Boolean) || null;
  return r && !failed.has(r.id) ? r : null;
}

// ---------------------------------------------------------------- keeping files on the phone
const b64 = (buf) => {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (str) => {
  const s = atob(str), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u.buffer;
};
const readText = async (path) => { try { return (await Filesystem.readFile({ path: `${ROOT}/${path}`, directory: DIR, encoding: Encoding.UTF8 })).data; } catch { return null; } };
const writeText = (path, data) => Filesystem.writeFile({ path: `${ROOT}/${path}`, directory: DIR, encoding: Encoding.UTF8, data, recursive: true });

// what's kept: { path: [fingerprint, bytes] } (the fingerprint from the manifest it was fetched under)
let kept = null, man = null, saving = 0;
async function keptIndex() {
  if (!kept) { try { kept = JSON.parse((await readText('kept.json')) || '{}'); } catch { kept = {}; } }
  return kept;
}
function saveKept() {
  clearTimeout(saving);
  saving = setTimeout(() => writeText('kept.json', JSON.stringify(kept)).catch(() => {}), 800);
}
async function manifest() {
  if (!man) { try { man = JSON.parse((await readText('manifest.json')) || 'null'); } catch { man = null; } }
  return man;
}

// fetch for the player: kept copy if there is one, else download and keep it
async function keptFetch(url, signal) {
  if (!native || !url.startsWith(REMOTE + '/')) return fetch(url, { signal });
  const rel = url.slice(REMOTE.length + 1);
  const idx = await keptIndex();
  if (idx[rel]) {
    try { return new Response(unb64((await Filesystem.readFile({ path: `${ROOT}/${rel}`, directory: DIR })).data)); } catch { delete idx[rel]; }
  }
  const res = await fetch(url, { signal });
  if (!res.ok) return res;
  const buf = await res.arrayBuffer();
  const m = await manifest();
  Filesystem.writeFile({ path: `${ROOT}/${rel}`, directory: DIR, data: b64(buf), recursive: true })
    .then(() => { idx[rel] = [m?.files?.[rel]?.[0] || '', buf.byteLength]; saveKept(); }).catch(() => {});
  return new Response(buf);
}

let lib = null;
export const loadPlayer = () => (lib ||= import('./vendor/ttf3d/index.ts').then((m) => { m.setFetcher(keptFetch); return m; }));

// Once a day (on the phone): get the manifest; forget kept files that changed upstream so they're fetched
// again when next needed; take a newer catalogue.
let synced = false;
export async function t3Sync(force = false) {
  if (!native || (synced && !force)) return false;
  synced = true;
  if (!force && Date.now() - (S.settings.t3Checked || 0) < 20 * 3600e3) return false;
  let next;
  try { const r = await fetch(`${REMOTE}/manifest.json`, { cache: 'no-store' }); if (!r.ok) return false; next = await r.json(); } catch { return false; }
  const idx = await keptIndex();
  for (const [rel, [fp]] of Object.entries(idx)) {
    const now = next.files[rel];
    if (!now || (fp && now[0] !== fp)) { delete idx[rel]; Filesystem.deleteFile({ path: `${ROOT}/${rel}`, directory: DIR }).catch(() => {}); }
    else if (!fp) idx[rel][0] = now[0];
  }
  saveKept();
  await writeText('manifest.json', JSON.stringify(next)).catch(() => {});
  const changedCat = (man?.files?.['catalog.json']?.[0]) !== next.files['catalog.json']?.[0];
  man = next;
  S.settings.t3Checked = Date.now(); S.saveSettings();
  if (changedCat || !(await readText('catalog.json'))) {
    try {
      const c = await (await fetch(`${REMOTE}/catalog.json`, { cache: 'no-store' })).json();
      await writeText('catalog.json', JSON.stringify(c.map(({ id, name, muscles, mistakes }) => [id, name, muscles.map((m) => [m.name, m.share]), mistakes.map((m) => [m.id, m.region, m.label])])));
      return await loadKeptCatalog();
    } catch { return false; }
  }
  return false;
}
// a newer catalogue fetched earlier, if any (adds exercises released after this app version)
export async function loadKeptCatalog() {
  if (!native) return false;
  try { const t = await readText('catalog.json'); if (!t) return false; const list = JSON.parse(t); if (list.length >= rows.length) { setCatalog(list); return true; } } catch {}
  return false;
}

// ---------------------------------------------------------------- Settings: what's kept, download all, delete
export async function t3Stats() {
  const idx = native ? await keptIndex() : {};
  return { files: Object.keys(idx).length, bytes: Object.values(idx).reduce((a, [, n]) => a + n, 0) };
}
// every file one body needs for every exercise
async function allFor(sex) {
  await t3Sync(true);
  const m = await manifest();
  if (!m) return null;
  const other = sex === 'male' ? 'female' : 'male';
  return Object.entries(m.files).filter(([rel]) => !rel.endsWith('.txt') && rel !== 'manifest.json' && !rel.includes(`-${other}.`) && !rel.includes(`-${other}-`) && rel !== `skins/${other}.jpg`);
}
export async function t3AllSize(sex = t3Sex()) {
  const list = await allFor(sex);
  if (!list) return null;
  const idx = await keptIndex();
  const need = list.filter(([rel]) => !idx[rel]);
  return { files: need.length, bytes: need.reduce((a, [, [, n]]) => a + n, 0) };
}
let busy = null;
export async function t3DownloadAll(onProgress, sex = t3Sex()) {
  if (busy) return busy;
  busy = (async () => {
    const list = await allFor(sex);
    if (!list) throw new Error('offline');
    const idx = await keptIndex();
    const need = list.filter(([rel]) => !idx[rel]);
    let done = 0;
    for (let i = 0; i < need.length; i += 4) {
      await Promise.all(need.slice(i, i + 4).map(async ([rel]) => { try { const r = await keptFetch(`${REMOTE}/${rel}`); await r.arrayBuffer(); } catch {} done++; }));
      onProgress?.(done, need.length);
    }
    await new Promise((r) => setTimeout(r, 1000));
    saveKept();
  })().finally(() => { busy = null; });
  return busy;
}
export async function t3DeleteAll() {
  try { await Filesystem.rmdir({ path: ROOT, directory: DIR, recursive: true }); } catch {}
  kept = {}; man = null; synced = false;
  S.settings.t3Checked = 0; S.saveSettings();
}

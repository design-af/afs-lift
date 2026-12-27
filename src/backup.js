// Automatic backups. On the phone each backup is a dated JSON file in Documents/AFS Lift backups,
// where it survives an app reinstall and shows up in the Files app; in a browser (the test space)
// backups go to a separate IndexedDB database. The newest `keep` are kept; older ones are removed.
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { isNative } from './native.js';
import * as S from './store.js';
import { tidyFoods } from './food.js';
import { mendSaved, sortSaved } from './supps.js';
import { assignMuscles } from './muscles.js';

export const FOLDER = 'AFS Lift backups';
const PREFIX = 'afs-lift-backup-';
const EVERY_MS = { daily: 864e5, weekly: 7 * 864e5 };

const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};
const dateOfName = (name) => {
  const m = name.match(/(\d{4}-\d{2}-\d{2})(?:_(\d{2})(\d{2}))?/);
  return m ? new Date(`${m[1]}T${m[2] || '00'}:${m[3] || '00'}:00`) : null;
};

// ---- browser store (test space)
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('afs-lift-backups', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbDo(mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction('files', mode);
    const out = fn(tx.objectStore('files'));
    tx.oncomplete = () => res(out?.result ?? out);
    tx.onerror = () => rej(tx.error);
  });
}

export async function listBackups() {
  if (isNative) {
    try {
      const r = await Filesystem.readdir({ path: FOLDER, directory: Directory.Documents });
      return r.files.filter((f) => f.name.startsWith(PREFIX)).map((f) => ({ name: f.name, size: f.size || 0, date: dateOfName(f.name) || new Date(f.mtime || 0) })).sort((a, b) => b.date - a.date);
    } catch { return []; }
  }
  const keys = await idbDo('readonly', (st) => st.getAllKeys());
  const out = [];
  for (const k of keys) { const v = await idbDo('readonly', (st) => st.get(k)); out.push({ name: k, size: v.length, date: dateOfName(k) }); }
  return out.sort((a, b) => b.date - a.date);
}
export async function readBackup(name) {
  if (isNative) return (await Filesystem.readFile({ path: `${FOLDER}/${name}`, directory: Directory.Documents, encoding: Encoding.UTF8 })).data;
  return idbDo('readonly', (st) => st.get(name));
}
async function writeBackup(name, text) {
  if (isNative) return Filesystem.writeFile({ path: `${FOLDER}/${name}`, data: text, directory: Directory.Documents, encoding: Encoding.UTF8, recursive: true });
  return idbDo('readwrite', (st) => st.put(text, name));
}
async function deleteBackup(name) {
  if (isNative) return Filesystem.deleteFile({ path: `${FOLDER}/${name}`, directory: Directory.Documents }).catch(() => {});
  return idbDo('readwrite', (st) => st.delete(name));
}

// Make a backup now; keep the newest `keep`.
export async function backupNow(reason = 'manual') {
  const name = `${PREFIX}${stamp()}.json`;
  await writeBackup(name, JSON.stringify({ ...S.snapshot(), backupReason: reason }));
  await S.saveSettings({ lastBackup: new Date().toISOString(), lastBackupError: '' });
  const keep = Math.max(1, S.settings.backupKeep || 14);
  const all = await listBackups();
  for (const b of all.slice(keep)) await deleteBackup(b.name);
  return name;
}

// Called on app start and when it comes back to the front: backs up if one is due and anything changed.
export async function backupIfDue() {
  const s = S.settings;
  if (s.backupEvery === 'off') return null;
  const every = EVERY_MS[s.backupEvery || 'daily'] || EVERY_MS.daily;
  const last = s.lastBackup ? Date.parse(s.lastBackup) : 0;
  if (Date.now() - last < every) return null;
  if (!['sets', 'programs', 'foodlog', 'foods', 'supps', 'records', 'scans'].some((c) => S.data[c].length)) return null; // nothing worth saving yet
  try { return await backupNow('auto'); } catch (e) { await S.saveSettings({ lastBackupError: String(e.message || e) }); return null; }
}

// Throws unless it's a whole-app file that can be put back. Files from earlier builds lack the newer kinds of data.
export function checkSnapshot(snap) {
  if (snap?.app !== 'afs-lift') throw new Error('Not an AFS Lift export.');
  const has = S.COLLECTIONS.filter((c) => snap[c] !== undefined);
  if (!has.length || has.some((c) => !Array.isArray(snap[c]) || snap[c].some((o) => !o || !['string', 'number'].includes(typeof o.id)))) throw new Error('This AFS Lift export is damaged, so nothing was changed.');
}

// Puts a backup in place of everything here, brought up to date the way opening the app would. What's here now is
// backed up first, once the one to restore has been read: a new backup can push the oldest one out.
export async function restoreFrom(snap) {
  checkSnapshot(snap);
  await backupNow('before-restore');
  await S.restore(snap);
  await mendSaved();
  await tidyFoods();
  await sortSaved();
  await assignMuscles().catch((e) => console.warn('muscles', e));
}
export const restoreBackup = async (name) => restoreFrom(JSON.parse(await readBackup(name)));

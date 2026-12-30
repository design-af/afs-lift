// IndexedDB persistence with an in-memory copy of everything.
// All reads come from `data`; every write goes to memory and IndexedDB together.

const DB_NAME = 'afs-lift';
const DB_VERSION = 6;
export const COLLECTIONS = ['categories', 'exercises', 'sets', 'programs', 'measures', 'records', 'notes', 'photos', 'foods', 'foodlog', 'supps', 'supplog', 'foodprogs', 'foodsched', 'scans'];

export const data = Object.fromEntries(COLLECTIONS.map((c) => [c, []]));
const index = Object.fromEntries(COLLECTIONS.map((c) => [c, new Map()]));

export const DEFAULT_SETTINGS = {
  unit: 'lb',
  distUnit: 'mi',
  rest: 90,
  autoTimer: true,
  bar: 20.4117, // 45 lb
  plates: { kg: [25, 20, 15, 10, 5, 2.5, 1.25], lb: [100, 45, 35, 25, 10, 5, 2.5] },
  plates100: true, // 100 lb plates have been put on a list saved before they existed (withPlates)
  weekStart: 0,
  effort: 'rpe', // 'rpe' | 'rir' | 'off'
  sex: 'm',
  age: 0,
  scoreMap: {},
  hcWeight: false,
  hcWorkouts: false,
  hcCalories: false,
  apiKey: '',
  model: 'claude-sonnet-5-5',
  warmups: null, // {1: [[pct, reps]...], 2: ..., 3: ..., 4: ...}; null = defaults
  accent: 'blue', // a name from ui/theme.js ACCENTS, or a #rrggbb colour
  startPage: 'home', // tab or sheet the app opens to (and the widget opens)
  widgetItems: null, // the two stats under today's workout on the Home Screen bar; null = defaults
  widgetIcon: 'left', // which end of that bar the app icon is on
  liveTimers: true, // workout + rest timers in the notification bar
  backupEvery: 'daily', // daily | weekly | off
  backupKeep: 14,
  usdaKey: '', // your FoodData Central key (1,000 lookups an hour); empty = its shared demo key, for brand search only
  foodTargets: [], // [{ from, kcal, p, c, f }]
  foodDays: {}, // what you said about a day's log: 'full' or 'part' (part days stay out of averages)
  foodTrain: {}, // days you marked as training (1) or not (0) for the food target
  foodAllHours: false,
  foodBuffer: true, // show the workout's calories as spare room
  foodPlan: {}, // the last program set-up's answers: { act, how, burn, cm, per, protein, lean, fat, shift }
  dosesFixed: false, // supplement doses saved wrong by builds up to 17 have been put right (src/supps.js)
  suppsSorted: false, // supplements saved before daily and sometimes were told apart have been sorted (src/supps.js)
  foodNames: {}, // your short names for foods: { ref: { s, food } }
  fast: null, // fasting: { on, hours, min, down, ask, notifyOpen, notifyClose } (src/fasting.js)
  fastGoals: [], // [{ from, hours }]: the hours picked over time, so past days keep their target
  fastDays: {}, // { date: { open, close, start } }: windows opened, closed or put right by hand
  cafLimit: 0, // mg a day that's too much; 0 = the usual 400
  cafBed: 0, // mg still in you at bedtime that's okay; 0 = the usual 50
  cafBy: '', // 'HH:MM', no caffeine after
  bedtime: '23:00',
  lastBackup: '',
  lastBackupError: '',
  warmupRange: 'high', // a "2-3" in a program uses the high or low end
};
export let settings = structuredClone(DEFAULT_SETTINGS);
// Saved settings from before the 100 lb plate get it once; taking it off the list after that sticks.
function withPlates(next, saved) {
  if (saved?.plates && !saved.plates100) next.plates = { ...saved.plates, lb: [...new Set([100, ...(saved.plates.lb || DEFAULT_SETTINGS.plates.lb)])] };
  return next;
}

let db;
let version = 0; // bumps on every change; views use it to cache derived data
export const changed = () => version;

function req(r) {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function done(tx) {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  });
}

export async function openStore() {
  db = await new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const c of COLLECTIONS) if (!d.objectStoreNames.contains(c)) d.createObjectStore(c, { keyPath: 'id' });
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const tx = db.transaction([...COLLECTIONS, 'kv'], 'readonly');
  for (const c of COLLECTIONS) {
    data[c] = await req(tx.objectStore(c).getAll());
    index[c] = new Map(data[c].map((o) => [o.id, o]));
  }
  const saved = await req(tx.objectStore('kv').get('settings'));
  settings = withPlates({ ...structuredClone(DEFAULT_SETTINGS), ...(saved || {}) }, saved);
  version++;
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
export function get(coll, id) {
  return index[coll].get(id);
}

function upsertMem(coll, obj) {
  const prev = index[coll].get(obj.id);
  if (prev) data[coll][data[coll].indexOf(prev)] = obj;
  else data[coll].push(obj);
  index[coll].set(obj.id, obj);
}

export async function put(coll, obj) {
  upsertMem(coll, obj);
  version++;
  const tx = db.transaction(coll, 'readwrite');
  tx.objectStore(coll).put(obj);
  await done(tx);
  return obj;
}

export async function putMany(coll, list) {
  if (!list.length) return;
  for (const o of list) upsertMem(coll, o);
  version++;
  const tx = db.transaction(coll, 'readwrite');
  const st = tx.objectStore(coll);
  for (const o of list) st.put(o);
  await done(tx);
}

export async function del(coll, id) {
  const prev = index[coll].get(id);
  if (prev) {
    data[coll].splice(data[coll].indexOf(prev), 1);
    index[coll].delete(id);
  }
  version++;
  const tx = db.transaction(coll, 'readwrite');
  tx.objectStore(coll).delete(id);
  await done(tx);
}

export async function delMany(coll, ids) {
  const set = new Set(ids);
  data[coll] = data[coll].filter((o) => !set.has(o.id));
  for (const id of ids) index[coll].delete(id);
  version++;
  const tx = db.transaction(coll, 'readwrite');
  const st = tx.objectStore(coll);
  for (const id of ids) st.delete(id);
  await done(tx);
}

export async function clear(colls) {
  const tx = db.transaction(colls, 'readwrite');
  for (const c of colls) {
    tx.objectStore(c).clear();
    data[c] = [];
    index[c] = new Map();
  }
  version++;
  await done(tx);
}

// one-off values that aren't part of a backup (they can be downloaded again)
export const kvGet = (k) => req(db.transaction('kv', 'readonly').objectStore('kv').get(k));
export async function kvPut(k, v) {
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put(v, k);
  await done(tx);
}

export async function saveSettings(patch) {
  Object.assign(settings, patch);
  version++;
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put(structuredClone(settings), 'settings');
  await done(tx);
}

// Wipes everything on this device (workouts, exercises, programs, body data, photos, settings).
export async function eraseAll() {
  await clear(COLLECTIONS);
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').clear();
  await done(tx);
  settings = structuredClone(DEFAULT_SETTINGS);
  version++;
}

// A build can ask for one fresh start (VITE_RESET_EPOCH): used for the browser test space.
export async function resetIfAsked(epoch) {
  if (!epoch) return false;
  let seen = '';
  try { seen = localStorage.getItem('afs-lift-reset') || ''; } catch {}
  if (seen === String(epoch)) return false;
  await eraseAll();
  try { localStorage.setItem('afs-lift-reset', String(epoch)); } catch {}
  return true;
}

export function snapshot() {
  return { app: 'afs-lift', format: 1, exported: new Date().toISOString(), settings, ...data };
}

export async function restore(snap) {
  if (!snap || snap.app !== 'afs-lift') throw new Error('Not an AFS Lift backup file.');
  // settings the backup doesn't know go back to their defaults, or one feature's choices would be left pointing at
  // data that's gone. Your keys stay when the backup has none: they can't be got back from it.
  const { apiKey, usdaKey } = settings;
  const next = { ...structuredClone(DEFAULT_SETTINGS), apiKey, usdaKey, ...Object.fromEntries(Object.entries(snap.settings || {}).filter(([k, v]) => v || !['apiKey', 'usdaKey'].includes(k))) };
  withPlates(next, snap.settings);
  // one transaction: either all of it goes in or everything here stays
  const lists = Object.fromEntries(COLLECTIONS.map((c) => [c, [...new Map((snap[c] || []).map((o) => [o.id, o])).values()]]));
  const tx = db.transaction([...COLLECTIONS, 'kv'], 'readwrite'), end = done(tx);
  try {
    for (const c of COLLECTIONS) { const st = tx.objectStore(c); st.clear(); for (const o of lists[c]) st.put(o); }
    tx.objectStore('kv').put(next, 'settings');
  } catch (e) { end.catch(() => {}); tx.abort(); throw e; }
  await end;
  for (const c of COLLECTIONS) { data[c] = lists[c]; index[c] = new Map(lists[c].map((o) => [o.id, o])); }
  settings = next;
  version++;
}

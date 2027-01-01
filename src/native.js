// Thin wrappers over Capacitor plugins, with browser fallbacks so the app also runs in `vite dev`.
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';

export const isNative = Capacitor.isNativePlatform();

export async function shareFile(name, text, mime = 'text/plain') {
  if (!isNative) {
    if (window.claude?.use) {
      // the test space can't start a download itself, so it asks the app around it
      const files = await window.claude.use('downloads');
      if (!files) throw new Error('This view can\'t save files');
      try { await files.save({ filename: name, data: text }); } catch (e) { throw new Error(e?.code === 'declined' ? 'Export cancelled' : 'This view can\'t save files'); }
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return;
  }
  const res = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
  await Share.share({ title: name, files: [res.uri], dialogTitle: `Save or send ${name}` });
}

export async function tap() {
  if (isNative) Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
}

export async function buzz() {
  if (isNative) {
    try {
      await Haptics.vibrate({ duration: 500 });
      setTimeout(() => Haptics.vibrate({ duration: 500 }).catch(() => {}), 800);
    } catch {}
  } else if (navigator.vibrate) navigator.vibrate([500, 300, 500]);
}

const REST_ID = 4201;
let notifReady = null;

async function prepNotifications() {
  if (!isNative) return false;
  if (!notifReady) {
    notifReady = (async () => {
      try {
        let p = await LocalNotifications.checkPermissions();
        if (p.display !== 'granted') p = await LocalNotifications.requestPermissions();
        if (p.display !== 'granted') return false;
        await LocalNotifications.createChannel({ id: 'rest', name: 'Rest timer', description: 'Tells you when rest is over', importance: 5, vibration: true, visibility: 1 });
        return true;
      } catch {
        return false;
      }
    })();
  }
  return notifReady;
}

// A normal (not pinned) notification, so a paired watch shows it like a text: it says what's next.
export async function scheduleRestEnd(at, next = '') {
  if (!(await prepNotifications())) return;
  await cancelRestEnd();
  await LocalNotifications.schedule({
    notifications: [{ id: REST_ID, title: 'Rest is over', body: next || 'Time for your next set.', channelId: 'rest', group: 'afs_rest_over', schedule: { at: new Date(at), allowWhileIdle: true } }],
  }).catch(() => {});
}

export async function cancelRestEnd() {
  if (!isNative) return;
  await LocalNotifications.cancel({ notifications: [{ id: REST_ID }] }).catch(() => {});
}

// New words on a "Rest is over" that's still showing, without buzzing again; nothing when it's gone
export function restOverText(text) { if (isNative) Timers.restOverText({ id: REST_ID, text }).catch(() => {}); }

// "Rest is over" tapped, now or to start the app
export function onRestOverTap(fn) {
  if (!isNative) return;
  LocalNotifications.addListener('localNotificationActionPerformed', (a) => { if (a?.notification?.id === REST_ID) fn(); }).catch?.(() => {});
}

// ---------- fasting reminders: the whole set each time, replacing the ones before ----------
const FAST_IDS = { open: 4401, close: 4402 };
export const askNotifications = () => prepNotifications();
export async function scheduleFast(list) {
  if (!isNative) return;
  await LocalNotifications.cancel({ notifications: Object.values(FAST_IDS).map((id) => ({ id })) }).catch(() => {});
  if (!list.length || !(await prepNotifications())) return;
  await LocalNotifications.createChannel({ id: 'fasting', name: 'Fasting', description: 'When your eating window opens and closes', importance: 4, vibration: true, visibility: 1 }).catch(() => {});
  await LocalNotifications.schedule({
    notifications: list.map((r) => ({ id: FAST_IDS[r.key], title: r.title, body: r.body, channelId: 'fasting', group: 'afs_fasting', schedule: { at: new Date(r.at), allowWhileIdle: true } })),
  }).catch(() => {});
}

// ---------- weigh-in and check-in reminders, a few weeks of them at a time ----------
const REMIND_IDS = { weigh: 4501, check: 4511 }, REMIND_N = 4;
const remindId = (key) => REMIND_IDS[key.slice(0, -1)] + Number(key.at(-1));
export async function scheduleReminders(list) {
  if (!isNative) return;
  await LocalNotifications.cancel({ notifications: Object.values(REMIND_IDS).flatMap((id) => Array.from({ length: REMIND_N }, (_, i) => ({ id: id + i }))) }).catch(() => {});
  if (!list.length || !(await prepNotifications())) return;
  await LocalNotifications.createChannel({ id: 'reminders', name: 'Weigh-ins and check-ins', description: 'Once a week at most for each', importance: 3, vibration: true, visibility: 1 }).catch(() => {});
  await LocalNotifications.schedule({
    notifications: list.map((r) => ({ id: remindId(r.key), title: r.title, body: r.body, channelId: 'reminders', group: 'afs_reminders', schedule: { at: new Date(r.at), allowWhileIdle: true } })),
  }).catch(() => {});
}
export function onRemindTap(fn) {
  if (!isNative) return;
  LocalNotifications.addListener('localNotificationActionPerformed', (a) => {
    const id = a?.notification?.id, kind = Object.keys(REMIND_IDS).find((k) => id >= REMIND_IDS[k] && id < REMIND_IDS[k] + REMIND_N);
    if (kind) fn(kind);
  }).catch?.(() => {});
}

// ---------- live timers in the notification bar (WorkoutTimersPlugin.kt) ----------
const Timers = registerPlugin('WorkoutTimers');
let lastWorkout = '', shown = null;
// action: { id, label } puts a "Log 200×6" button on the notification for that set
const act = (a) => (a ? { actionId: a.id, actionLabel: a.label } : {});
export async function liveWorkout(start, title, text, action = null) {
  if (!isNative) return;
  const key = `${start}|${title}|${text}|${action?.id || ''}|${action?.label || ''}`;
  if (key === lastWorkout) return;
  if (!(await prepNotifications())) return;
  lastWorkout = key;
  shown = { start, title, text, ...act(action) };
  Timers.showWorkout(shown).catch(() => { lastWorkout = ''; });
}
// the same one once more, silently: nothing changes if it's still there
export function liveWorkoutAgain() { if (isNative && lastWorkout) Timers.showWorkout(shown).catch(() => {}); }
export function liveWorkoutClear() { if (isNative && lastWorkout) { lastWorkout = ''; Timers.clearWorkout().catch(() => {}); } }
export async function liveRest(end, text, action = null) {
  if (!isNative || !(await prepNotifications())) return;
  Timers.showRest({ end, title: 'Rest', text: text || '', ...act(action) }).catch(() => {});
}
// Sets logged from a notification button: queued natively, handed over here (now, and on every start).
export function onNotificationLog(fn) {
  if (!isNative) return;
  const drain = async () => { try { const r = await Timers.takePending(); for (const id of r?.ids || []) await fn(id); } catch {} };
  Timers.addListener('logSet', drain).catch?.(() => {});
  drain();
}
// Keep the screen on during a workout: the window flag on the phone, a wake lock in a browser.
let awake = null, awakeLock = null;
export const isAwake = () => !!awake;
export async function keepAwake(on) {
  if (awake === on) return;
  awake = on;
  if (isNative) return Timers.keepScreenOn({ on }).catch(() => {});
  try {
    if (on && navigator.wakeLock) awakeLock = await navigator.wakeLock.request('screen');
    else if (!on && awakeLock) { await awakeLock.release(); awakeLock = null; }
  } catch { awakeLock = null; }
}
// a browser wake lock drops when the page is hidden; take it again when it's back
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!isNative && awake && document.visibilityState === 'visible') { awake = null; keepAwake(true); } });
export function liveRestClear() { if (isNative) Timers.clearRest().catch(() => {}); }

// ---------- barcode scanner (BarcodePlugin.kt, Google's own scanner screen) ----------
const Barcode = registerPlugin('Barcode');
// the number, or '' when you back out
export async function scanBarcode() {
  if (!isNative) throw new Error('works in the phone app');
  return (await Barcode.scan())?.code || '';
}

// ---------- the text in a picture (LabelTextPlugin.kt, on the phone itself) ----------
const LabelText = registerPlugin('LabelText');
export const readText = async (data) => (await LabelText.read({ data }))?.lines || [];

// ---------- Health Connect ----------
// Body weight: @capgo/capacitor-health (read + write). Workouts: the app's own WorkoutHealth plugin (write).
import { registerPlugin } from '@capacitor/core';
const WorkoutHealth = registerPlugin('WorkoutHealth');
// Never return a Capacitor plugin from an async function: `await` looks for `.then`, the plugin proxy answers
// with a native call that never settles, and everything hangs ("Checking…" forever). Keep the module
// and reach the plugin through it.
let healthMod = null;
const healthLib = async () => (healthMod ||= await import('@capgo/capacitor-health'));

export async function hcAvailable() {
  if (!isNative) return { available: false, reason: 'Health Connect works in the Android app, not the browser.' };
  try {
    const r = await (await healthLib()).Health.isAvailable();
    return { available: !!r.available, reason: r.reason || '' };
  } catch (e) {
    return { available: false, reason: e.message || String(e) };
  }
}

export async function hcConnect() {
  const { Health: H } = await healthLib();
  await H.requestAuthorization({ read: ['weight'], write: ['weight'] });
  let workouts = false, calories = false, heart = false;
  try { ({ granted: workouts, calories, heart } = await WorkoutHealth.requestPermission()); } catch {}
  const st = await H.checkAuthorization({ read: ['weight'], write: ['weight'] });
  return { weightRead: (st.readAuthorized || []).includes('weight'), weightWrite: (st.writeAuthorized || []).includes('weight'), workouts: !!workouts, calories: !!calories, heart: !!heart };
}
// what's allowed now (without asking)
export async function hcPerms() {
  if (!isNative) return null;
  try { const r = await WorkoutHealth.hasPermission(); return { workouts: !!r.granted, calories: !!r.calories, heart: !!r.heart, exercise: !!r.exercise }; } catch { return null; }
}
// what a watch (or anything else) recorded in Health Connect during a workout: kcal and heart rate
export async function hcWorkoutStats(start, end) {
  if (!isNative) return null;
  return WorkoutHealth.readStats({ start, end });
}

const noonIso = (date) => new Date(`${date}T12:00:00`).toISOString();

export async function hcSaveWeight(kg, date) {
  await (await healthLib()).Health.saveSample({ dataType: 'weight', value: kg, unit: 'kilogram', startDate: noonIso(date), endDate: noonIso(date) });
}

export async function hcReadWeights(days = 365) {
  const end = new Date();
  const start = new Date(end.getTime() - days * 864e5);
  const r = await (await healthLib()).Health.readSamples({ dataType: 'weight', startDate: start.toISOString(), endDate: end.toISOString(), limit: 2000 });
  return (r.samples || []).map((s) => ({ kg: s.value, at: new Date(s.startDate), source: s.sourceName || s.sourceId || '' }));
}

export async function hcSaveWorkout({ start, end, title, notes }) {
  await WorkoutHealth.saveWorkout({ start, end, title, notes });
}

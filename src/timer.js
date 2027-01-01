// Rest timer. Runs in the page while the app is open and schedules a notification for when it isn't.
import { buzz, scheduleRestEnd, cancelRestEnd, restOverText, liveRest, liveRestClear } from './native.js';
import { settings } from './store.js';
const live = (fn) => { if (settings.liveTimers !== false) fn(); };
let label = '';
let action = null; // { id, label } → a "Log …" button on the rest notification
export function setLabel(t, a = null) { label = t || ''; action = a; }
let alert = ''; // what the "Rest is over" alert says
const scheduleAlert = () => { alert = label; scheduleRestEnd(end, label); };
// New text for a rest that's already running: updates its notification and the "Rest is over" alert, which
// keeps following the next set for as long as it's up.
export function relabel(t, a = null) {
  const same = (t || '') === label && (a?.id || '') === (action?.id || '') && (a?.label || '') === (action?.label || '');
  setLabel(t, a);
  if (!end) { if (label !== alert) { alert = label; restOverText(label); } return; }
  if (same) return;
  scheduleAlert();
  live(() => liveRest(end, label, action));
}

const KEY = 'afs-lift-timer';
let end = 0;
let total = 0;
let tick = null;
let listener = () => {};

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && s.end > Date.now()) { end = s.end; total = s.total; }
  } catch {}
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(end ? { end, total } : null)); } catch {}
}

export function onTimer(fn) {
  listener = fn;
  load();
  if (end) loop();
  fn(state());
}

export function state() {
  const left = end ? Math.max(0, Math.ceil((end - Date.now()) / 1000)) : 0;
  return { running: !!end, left, total };
}

function loop() {
  clearInterval(tick);
  tick = setInterval(() => {
    const st = state();
    if (end && st.left <= 0) {
      end = 0;
      save();
      clearInterval(tick);
      buzz();
      liveRestClear();
      listener({ running: false, left: 0, total, finished: true });
      return;
    }
    listener(st);
  }, 250);
}

export function start(secs) {
  total = secs;
  end = Date.now() + secs * 1000;
  save();
  scheduleAlert();
  live(() => liveRest(end, label, action));
  loop();
  listener(state());
}

export function adjust(delta) {
  if (!end) return;
  end = Math.max(Date.now() + 1000, end + delta * 1000);
  total = Math.max(total + delta, 1);
  save();
  scheduleAlert();
  live(() => liveRest(end, label, action));
  listener(state());
}

export function stop() {
  end = 0;
  save();
  clearInterval(tick);
  cancelRestEnd();
  liveRestClear();
  listener(state());
}

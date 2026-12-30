// AFS Lift UI: a workout's calories — the app's estimate beside your watch's number (from Health Connect).
import * as S from '../store.js';
import * as K from '../calories.js';
import { hcWorkoutStats, isNative } from '../native.js';
import { esc } from './core.js';

const watchHtml = (w) => {
  if (!S.settings.hcCalories) return `<span class="muted small">${isNative ? 'Turn on watch calories in Settings → Health Connect.' : 'From Health Connect, in the phone app.'}</span>`;
  if (!w) return '<span class="muted small">Nothing from your watch for this time yet. Watches can take a while to sync.</span>';
  const n = w.active ?? w.total, how = K.moveName(w.seen);
  const kc = w.lift != null ? `<b>${w.lift}</b> kcal active` : '';
  // not lifting, or we can't tell: say what it was, and that it isn't used
  const not = w.lift != null || n == null ? '' : `<span class="muted small">${n} kcal${K.lifted(w.seen) ? `, but the lifting it logged covers too little of the workout. Not used.` : w.seen ? ` from ${how || 'steps'}, not lifting. Not used.` : ', maybe only steps, so not used. To check for a lifting session, connect again in Settings → Health Connect and allow Exercise.'}</span>`;
  const tot = w.lift != null && w.total != null ? `<span class="muted small">${w.total} kcal total</span>` : '';
  const hr = w.hrAvg != null ? `<span class="muted small">♥ ${w.hrAvg} avg${w.hrMax != null ? ` · ${w.hrMax} max` : ''}</span>` : '';
  const src = K.sourceName(w.sources);
  return `${kc ? `<span>${kc}</span>` : ''}${not}${tot}${hr}${src ? `<span class="muted small">${esc(src)}</span>` : ''}`;
};
const appHtml = (e) => {
  if (!e) return '<span class="muted small">No logged sets.</span>';
  if (e.need === 'weight') return '<span class="muted small"><button class="link" data-act="open" data-sheet="body">Add your body weight</button> to estimate this.</span>';
  if (e.need === 'time') return '<span class="muted small">Needs the workout\'s time.</span>';
  return `<span>≈ <b>${e.kcal}</b> kcal${e.live ? ' so far' : ''}</span><span class="muted small">${e.active} kcal active</span><span class="muted small">${e.counted} of ${e.mins} min counted</span><span class="muted small">${e.met} MET · ${esc(e.why)}</span>`;
};
// the two side by side (workout time sheet)
export function kcalBlock(date) {
  return `<label class="lab">Calories</label>
    <div class="kcal" id="kcal-${date}"><div><em>This app</em>${appHtml(K.estimate(date))}</div><div><em>Your watch</em><span class="kw">${watchHtml(K.watchKept(date))}</span></div></div>
    <p class="muted small">The app's number counts only the time your sets account for: each set's reps plus up to 2 minutes' rest (1 minute after a warm-up), so waiting around doesn't add calories. It uses your body weight and how hard the sets were (MET values from the 2024 Compendium of Physical Activities); expect ±25–30%. Active leaves out what you'd burn at rest. Your watch measures your heart rate, so it counts the waiting at its true (lower) cost. It's only used when it logged the workout as lifting: otherwise its calories are mostly your steps.</p>`;
}
// one line (calendar day, weekly report)
export function kcalLine(date) {
  const e = K.estimate(date), w = K.watchKept(date);
  const parts = [];
  if (e?.kcal) parts.push(`≈ ${e.kcal} kcal <span class="muted">app</span>`);
  if (S.settings.hcCalories && w?.lift != null) parts.push(`${w.lift} active <span class="muted">watch</span>`);
  return parts.length ? `<p class="small kline" data-kline="${date}">${parts.join(' · ')}</p>` : `<p class="small kline" data-kline="${date}" hidden></p>`;
}
// ask Health Connect (on the phone) and update what's on screen without a redraw
export async function kcalRefresh(date) {
  if (!isNative || !S.settings.hcCalories) return;
  const before = JSON.stringify(K.watchKept(date));
  const w = await K.refreshWatch(date, hcWorkoutStats);
  if (JSON.stringify(w) === before) return;
  document.querySelectorAll(`#kcal-${date} .kw`).forEach((el) => { el.innerHTML = watchHtml(w); });
  document.querySelectorAll(`[data-kline="${date}"]`).forEach((el) => { const tmp = document.createElement('div'); tmp.innerHTML = kcalLine(date); el.replaceWith(tmp.firstElementChild); });
}

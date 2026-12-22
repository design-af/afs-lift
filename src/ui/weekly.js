// AFS Lift UI: this week's working sets per muscle against a target range, live as you log.
// Counting matches the body map: a set counts 1 for the muscles an exercise targets and ½ for the ones it
// only helps. Targets are starting points (sets per week); tap a muscle to change its range.
import * as S from '../store.js';
import * as C from '../calc.js';
import { MUSCLE, MUSCLES } from '../muscles.js';
import { muscleVolume } from './bodymap.js';
import { A, top, ui } from './state.js';
import { esc, icon, promptBox, render, renderLayer, sheetHead, shortDate, toast, today } from './core.js';

// Default ranges, sets per week. null = no target (still counted, no band).
const DEFAULTS = {
  chest: [10, 20], 'front delts': [6, 12], 'side delts': [8, 20], 'rear delts': [8, 16],
  triceps: [8, 16], biceps: [8, 16], forearms: null,
  lats: [10, 20], 'middle back': [10, 20], traps: [6, 14], 'lower back': [4, 10],
  abdominals: [6, 16], obliques: null,
  quadriceps: [10, 20], hamstrings: [8, 16], glutes: [8, 16], adductors: [4, 10], abductors: [4, 10], calves: [8, 16],
  neck: null,
};
export const targetOf = (k) => {
  const t = S.settings.muscleTargets?.[k];
  return t === null ? null : Array.isArray(t) ? t : DEFAULTS[k] ?? null;
};

// The week (by your week-start setting) holding `date`.
export function weekOf(date) {
  const start = C.weekStartOf(date, S.settings.weekStart || 0);
  return { start, end: C.addDays(start, 6) };
}
// Sets per muscle in [start, end], plus how much of that came on `day`.
export function weekVolume(date) {
  const { start, end } = weekOf(date);
  const inWeek = (s) => s.date >= start && s.date <= end;
  const vol = sum(inWeek), dayVol = sum((s) => s.date === date);
  const prev = sum((s) => s.date >= C.addDays(start, -7) && s.date < start);
  return { start, end, vol, dayVol, prev };
}
// the body map's counting, so both always agree
const sum = (keep) => muscleVolume('', keep).vol;

const fmt = (v) => C.num(v, v % 1 ? 1 : 0);
const status = (v, t) => (!t ? 'none' : v < t[0] ? 'under' : v > t[1] ? 'over' : 'ok');
const STATUS_TXT = { under: 'below range', ok: 'in range', over: 'above range', none: '' };

// One bar: the target band drawn behind, this week's sets on top (today's share lighter).
function bar(k, v, day, t, scale) {
  const pct = (x) => `${Math.min(100, (x / scale) * 100)}%`;
  const st = status(v, t);
  return `<button class="wkrow ${st}" data-act="wktarget" data-k="${esc(k)}" aria-label="${esc(MUSCLE[k].label)}: ${fmt(v)} sets${t ? `, target ${t[0]} to ${t[1]}, ${STATUS_TXT[st]}` : ''}">
    <span class="wkname" style="--c:${MUSCLE[k].color}">${esc(MUSCLE[k].label)}</span>
    <span class="wkbar">${t ? `<i class="wkband" style="left:${pct(t[0])};width:calc(${pct(t[1])} - ${pct(t[0])})"></i>` : ''}<i class="wkfill" style="width:${pct(v)}"></i>${day > 0 ? `<i class="wkday" style="left:calc(${pct(v)} - ${pct(day)});width:${pct(day)}"></i>` : ''}</span>
    <span class="wkval"><b>${fmt(v)}</b>${t ? `<small>/${t[0]}–${t[1]}</small>` : ''}</span>
  </button>`;
}

function rows(date, { all = false, day = true } = {}) {
  const { vol, dayVol: dv } = weekVolume(date);
  const dayVol = day ? dv : new Map();
  const keys = MUSCLES.map((m) => m[0]).filter((k) => k !== 'cardio' && (all || vol.get(k) > 0 || targetOf(k)));
  const scale = Math.max(20, ...keys.map((k) => Math.max(vol.get(k) || 0, targetOf(k)?.[1] || 0))) * 1.05;
  return keys.map((k) => bar(k, vol.get(k) || 0, dayVol.get(k) || 0, targetOf(k), scale)).join('');
}


// The bars for any week, without today's mark (the weekly report's muscles section).
export const weekBars = (date) => `<div class="wkrows">${rows(date, { day: false })}</div>`;

// For the Progress tile: how many muscles with a range are in it this week.
export function weeklySummary() {
  const { vol } = weekVolume(today());
  const keys = MUSCLES.map((m) => m[0]).filter((k) => targetOf(k));
  const st = keys.map((k) => status(vol.get(k) || 0, targetOf(k)));
  return { keys: keys.length, ok: st.filter((x) => x === 'ok').length, under: st.filter((x) => x === 'under').length, over: st.filter((x) => x === 'over').length };
}

// Progress tab card: the muscles that are short or over, with the full list one tap away.
export function weeklyCard() {
  const d = today();
  const { start, end, vol } = weekVolume(d);
  const keys = MUSCLES.map((m) => m[0]).filter((k) => targetOf(k));
  if (!S.data.sets.some((s) => s.date >= start && C.isDone(s))) return '';
  const under = keys.filter((k) => status(vol.get(k) || 0, targetOf(k)) === 'under');
  const over = keys.filter((k) => status(vol.get(k) || 0, targetOf(k)) === 'over');
  const ok = keys.length - under.length - over.length;
  return `<button class="card listbtn reportcard" data-act="open" data-sheet="weekly"><span class="muted small">SETS THIS WEEK · ${shortDate(start)}–${shortDate(end)}</span>
    <b>${ok} of ${keys.length} muscles in range</b>
    <span class="muted small">${under.length ? `Short: ${under.slice(0, 4).map((k) => MUSCLE[k].label).join(', ')}${under.length > 4 ? ` +${under.length - 4}` : ''}` : 'Nothing short'}${over.length ? ` · Over: ${over.map((k) => MUSCLE[k].label).join(', ')}` : ''}</span></button>`;
}

export function sheetWeekly(st) {
  const date = st.date || today();
  const { start, end, vol, prev } = weekVolume(date);
  const total = [...vol.values()].reduce((a, b) => a + b, 0);
  const lastTotal = [...prev.values()].reduce((a, b) => a + b, 0);
  const info = st.info ? `<div class="wkinfo small"><p>A set counts 1 for the muscles an exercise targets and ½ for the ones it helps. The green band is your range for the week; the white part of a bar is today. Tap a muscle to change its range.</p>
      <div class="btns"><button data-act="wkall">${st.all ? 'Hide muscles with no range or sets' : 'Show every muscle'}</button><button data-act="wkreset">Reset ranges</button></div></div>` : '';
  return `${sheetHead('Sets this week')}
    <div class="scroll">
      <div class="wktop"><span class="muted small">${shortDate(start)} – ${shortDate(end)} · <b>${fmt(total)}</b> sets (last week ${fmt(lastTotal)})</span>
        <button class="icon sm ${st.info ? 'on' : ''}" data-act="wkinfo" aria-label="How this is counted" aria-expanded="${!!st.info}">${icon('info')}</button></div>
      ${info}
      <div class="wkrows">${rows(date, { all: !!st.all })}</div>
    </div>`;
}
A.wkinfo = () => { const st = top(); st.info = !st.info; renderLayer(); };
A.wkall = () => { const st = top(); st.all = !st.all; renderLayer(); };
A.wktarget = async (d) => {
  const t = targetOf(d.k);
  const v = await promptBox(`${esc(MUSCLE[d.k]?.label || d.k)}: sets per week, as a range like 10-20 (blank = no target)`, t ? `${t[0]}-${t[1]}` : '', 'text');
  if (v === null) return;
  const m = v.trim().match(/^(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)$/);
  if (v.trim() && !m) return toast('Use a range like 10-20');
  const lo = m ? Math.min(+m[1], +m[2]) : 0, hi = m ? Math.max(+m[1], +m[2]) : 0;
  await S.saveSettings({ muscleTargets: { ...(S.settings.muscleTargets || {}), [d.k]: m ? [lo, hi] : null } });
  top()?.type === 'weekly' ? renderLayer() : render();
};
A.wkreset = async () => { await S.saveSettings({ muscleTargets: {} }); toast('Ranges reset to the starting points'); renderLayer(); };

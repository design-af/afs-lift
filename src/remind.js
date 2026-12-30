// AFS Lift: weigh-in and check-in reminders. A weigh-in is only asked for once a week has gone by without one,
// and then once a week until there is; a check-in, on the day its week is done.
import * as S from './store.js';
import * as C from './calc.js';
import * as N from './foodprog.js';
import { stamp } from './fasting.js';

export const GAP = 7, AHEAD = 4;
export const cfg = () => { const { weigh = true, check = true, at = 480 } = S.settings.remind || {}; return { weigh, check, at }; };
export const save = (patch) => S.saveSettings({ remind: { ...cfg(), ...patch } });
const iso = (now) => C.isoDate(new Date(now));
export const lastWeigh = (date) => S.data.records.reduce((a, r) => (r.measureId === 'bodyweight' && r.value > 0 && r.date <= date && r.date > a ? r.date : a), '');
// a week without a weigh-in; with none at all, only a nutrition program needs one
export function weighDue(date = iso(Date.now())) {
  const last = lastWeigh(date);
  return last ? C.addDays(last, GAP) <= date : !!N.active();
}
// What the phone should show from here: [{ key, at, week? }], one a day at most
export function reminders(now = Date.now()) {
  const c = cfg(), p = N.active(), out = [], days = new Set();
  if (c.check && p) {
    const last = Math.max(0, ...(p.checkins || []).map((x) => x.week));
    for (let wk = last + 1; wk <= N.weeksOf(p) && out.length < AHEAD; wk++) {
      const date = C.addDays(p.start, 7 * wk), at = stamp(date, c.at);
      if (at > now) { out.push({ key: `check${out.length}`, at, week: wk }); days.add(date); }
    }
  }
  const from = c.weigh ? lastWeigh(iso(now)) || p?.start : '';
  if (from) {
    for (let k = 1, n = 0; n < AHEAD; k++) {
      const date = C.addDays(from, GAP * k), at = stamp(date, c.at);
      if (at <= now) continue;
      const both = out.find((r) => r.week && days.has(date) && r.at === at);
      if (both) both.weigh = true; else out.push({ key: `weigh${n}`, at });
      n++;
    }
  }
  return out;
}

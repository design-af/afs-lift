// AFS Lift: supplements and caffeine.
// `supps`: { id, name, dose, n (nutrients in one dose), days: [0–6] or [] for every day, off (stopped), order }
// `supplog`: { id: 'date|supp', date, min, supp, name, dose, n }: what you ticked, with its own copy of the numbers,
// so changing or stopping a supplement leaves past days alone. Caffeine has no log of its own: it's whatever
// foods, drinks and supplements with caffeine you logged.
import * as S from './store.js';
import * as C from './calc.js';
import * as F from './food.js';

export const active = () => S.data.supps.filter((s) => !s.off).sort((a, b) => (a.order || 0) - (b.order || 0));
export const taken = (date, id) => S.get('supplog', `${date}|${id}`);
// the day's checklist: what's due, plus anything ticked that day that has since been stopped or changed
export function dueOn(date) {
  const wd = C.parseIso(date).getDay();
  const due = active().filter((s) => !s.days?.length || s.days.includes(wd) || taken(date, s.id));
  const gone = F.suppsOn(date).filter((l) => !due.some((s) => s.id === l.supp)).map((l) => ({ ...l, id: l.supp }));
  return [...due, ...gone];
}
export async function toggle(date, id, min = F.nowMin()) {
  const l = taken(date, id);
  if (l) return S.del('supplog', l.id);
  const s = S.get('supps', id);
  return S.put('supplog', { id: `${date}|${id}`, date, min, supp: id, name: s.name, dose: s.dose || '', n: { ...s.n } });
}

// ---- caffeine
// everything with caffeine on a day: [{ min, mg, name, id? }] (id when it's a food entry you can edit)
export function caffeineOn(date) {
  return [
    ...F.onDay(date).map((e) => ({ min: e.min, mg: F.nutrition(e).caf, name: e.food.name, id: e.id })),
    ...F.suppsOn(date).map((l) => ({ min: l.min, mg: l.n.caf || 0, name: l.name })),
  ].filter((x) => x.mg >= 1).sort((a, b) => a.min - b.min);
}
// Still in you at a time (minutes since midnight of `date`, can run past 1440), halving every 5 hours, which is
// typical; people range from about 2 to 10. Yesterday's counts too.
export const HALF_LIFE_H = 5;
export function caffeineLeft(date, at) {
  const all = [...caffeineOn(C.addDays(date, -1)).map((x) => ({ ...x, min: x.min - 1440 })), ...caffeineOn(date)];
  return all.filter((x) => x.min <= at).reduce((a, x) => a + x.mg * 0.5 ** ((at - x.min) / 60 / HALF_LIFE_H), 0);
}
// Typical amounts; your own can differ a lot, so what you logged before comes first.
const DRINKS = [['Coffee', 'cup (8 oz)', 95], ['Cold brew', 'glass (16 oz)', 200], ['Espresso', 'shot', 63], ['Energy drink', 'can', 160], ['Black tea', 'cup', 47], ['Cola', 'can', 34]];
export const drink = (name, mg, u = 'serving') => ({ ref: 'caf:' + `${name}|${mg}`.toLowerCase(), name, brand: '', base: 1, n: { ...F.zero(), caf: mg }, sv: [{ l: u, g: 1 }] });
export function drinks() {
  const mine = F.latest(200).filter((f) => f.n.caf >= 1).slice(0, 6), have = new Set(mine.map(F.keyOf));
  return [...mine, ...DRINKS.map(([l, u, mg]) => drink(l, mg, u)).filter((f) => !have.has(f.ref))].slice(0, 8);
}

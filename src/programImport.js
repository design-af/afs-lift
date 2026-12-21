// AFS Lift program import format (format: "afs-lift-program", version 1). See docs/program-format.md.
// A file lists every week explicitly, like the PDF it came from. The importer folds that into one program:
// each exercise slot becomes one item (with the weeks it appears in), each block keeps per-week changes
// in byWeek, and ids stay stable across weeks so progression carries through the whole program.
import * as S from './store.js';
import { newProgram } from './programs.js';
import { findOrCreate, autofill } from './exlib.js';
import { parseDuration } from './calc.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const range = (v) => (Array.isArray(v) ? v.filter(isNum) : isNum(v) ? [v] : []);
const lo = (v) => (range(v).length ? Math.min(...range(v)) : 0);
const hi = (v) => (range(v).length ? Math.max(...range(v)) : 0);
const mid = (v) => (range(v).length ? (lo(v) + hi(v)) / 2 : 0);

// "2-3 min", "90 sec", "1:30", 120 → seconds (upper end of a range)
export function restSeconds(v) {
  if (isNum(v)) return Math.round(v);
  const s = String(v || '').toLowerCase().trim();
  if (!s || s === '-' || s === 'n/a') return 0;
  const nums = (s.match(/\d+(\.\d+)?/g) || []).map(Number);
  if (!nums.length) return 0;
  if (s.includes(':')) return parseDuration(s.split(/[-–]/).pop().trim());
  const top = Math.max(...nums);
  return Math.round(/min/.test(s) ? top * 60 : top);
}

// Compact form (what the in-app PDF import asks Claude for, since a whole 12-week file is too long for one
// reply): "template" is one week's days, and "changes" lists only what differs in other weeks. Expanded to
// the normal week-by-week form before validation.
//   template: [{ day, notes?, items: [ITEM] }]
//   changes:  [{ weeks: [2, 3] | from/to, day, slot, block?, set?: {block fields}, item?: {item fields},
//                remove?: true, add?: ITEM, after?: slot, deload?: true, label? }]
export function expandCompact(doc) {
  if (!doc || !Array.isArray(doc.template)) return doc;
  const n = Math.max(1, Number(doc.program?.weeks) || 1);
  const inWeek = (c, w) => (Array.isArray(c.weeks) ? c.weeks.includes(w) : w >= (c.from || 1) && w <= (c.to || c.from || n));
  const weeks = [];
  for (let w = 1; w <= n; w++) {
    const days = JSON.parse(JSON.stringify(doc.template));
    const wk = { week: w, days };
    for (const c of doc.changes || []) {
      if (!inWeek(c, w)) continue;
      if (c.deload) wk.deload = true;
      if (c.label) wk.label = c.label;
      const d = c.day && days.find((x) => x.day === c.day);
      if (!d) continue;
      if (c.add) {
        const at = c.after ? d.items.findIndex((it) => it.slot === c.after) + 1 : d.items.length;
        d.items.splice(at > 0 ? at : d.items.length, 0, JSON.parse(JSON.stringify(c.add)));
        continue;
      }
      const i = d.items.findIndex((it) => it.slot === c.slot);
      if (i < 0) continue;
      if (c.remove) { d.items.splice(i, 1); continue; }
      if (c.item) Object.assign(d.items[i], c.item);
      if (c.set) {
        const blocks = d.items[i].blocks || [];
        const b = c.block ? blocks.find((x) => x.key === c.block) : blocks[0];
        if (b) Object.assign(b, c.set);
      }
    }
    weeks.push(wk);
  }
  const { template, changes, compact, ...rest } = doc;
  return { ...rest, weeks };
}

export function validate(doc) {
  const errors = [];
  const warnings = [];
  if (!doc || doc.format !== 'afs-lift-program') errors.push('Not an AFS Lift program file (format must be "afs-lift-program").');
  if (doc?.version !== 1) warnings.push(`Version ${doc?.version} — this app reads version 1.`);
  const p = doc?.program || {};
  if (!p.name) errors.push('program.name is missing.');
  const days = doc?.days || [];
  if (!days.length) errors.push('days is empty.');
  const dayKeys = new Set(days.map((d) => d.key));
  const weeks = doc?.weeks || [];
  if (!weeks.length) errors.push('weeks is empty.');
  weeks.forEach((w, wi) => {
    if (!isNum(w.week)) errors.push(`weeks[${wi}].week must be a number.`);
    (w.days || []).forEach((d, di) => {
      if (!dayKeys.has(d.day)) errors.push(`Week ${w.week}, day ${di + 1}: unknown day key "${d.day}".`);
      (d.items || []).forEach((it, ii) => {
        const where = `Week ${w.week} · ${d.day} · item ${ii + 1}`;
        if (!it.exercise) errors.push(`${where}: exercise name missing.`);
        if (!it.slot) errors.push(`${where}: slot missing.`);
        if (!(it.blocks || []).length) errors.push(`${where} (${it.exercise}): needs at least one block.`);
        (it.blocks || []).forEach((b, bi) => {
          if (!isNum(b.sets) || b.sets < 1) errors.push(`${where} (${it.exercise}) block ${bi + 1}: sets must be ≥ 1.`);
          if (b.reps === undefined) warnings.push(`${where} (${it.exercise}) block ${bi + 1}: no reps.`);
        });
      });
    });
  });
  const slots = new Map();
  for (const w of weeks) for (const d of w.days || []) for (const it of d.items || []) {
    const prev = slots.get(it.slot);
    if (prev && prev.day !== d.day) errors.push(`Slot "${it.slot}" is used on two different days (${prev.day}, ${d.day}).`);
    if (!prev) slots.set(it.slot, { day: d.day });
  }
  return { errors, warnings, stats: { weeks: weeks.length, days: days.length, slots: slots.size } };
}

function blockFrom(b, key) {
  const reps = b.reps;
  const amrap = reps === 'AMRAP' || reps === 'amrap';
  const repLo = amrap ? 0 : lo(reps);
  const repHi = amrap ? 0 : hi(reps);
  const rpe = b.rpe !== undefined ? mid(b.rpe) : b.rir !== undefined ? 10 - mid(b.rir) : 0;
  const lastRpe = b.last_set_rpe !== undefined ? mid(b.last_set_rpe) : b.last_set_rir !== undefined ? 10 - mid(b.last_set_rir) : 0;
  const bySet = Array.isArray(b.rpe_by_set) ? b.rpe_by_set.map((v) => (v === null ? 0 : mid(v)))
    : Array.isArray(b.rir_by_set) ? b.rir_by_set.map((v) => (v === null ? 0 : 10 - mid(v))) : null;
  const pct = b.pct_1rm !== undefined ? mid(b.pct_1rm) : 0;
  const setAvg = bySet && bySet.some((x) => x) ? bySet.filter((x) => x).reduce((a, x) => a + x, 0) / bySet.filter((x) => x).length : 0;
  let mode = 'progress';
  if (pct) mode = 'pct';
  else if (b.relative_pct) mode = 'relative';
  else if (repHi === repLo && (rpe || lastRpe || bySet) && b.progression !== 'double' && b.progression !== 'linear') mode = 'rpe';
  const rule = b.progression === 'none' ? 'none' : b.progression === 'linear' ? 'linear' : repHi > repLo ? 'double' : mode === 'progress' ? 'linear' : 'none';
  return {
    key,
    name: b.name || (key === 'main' ? 'Working sets' : key.replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase())),
    sets: b.sets, reps: repLo, repMax: repHi > repLo ? repHi : 0, amrap,
    mode, rule, pct: pct || 75, pctOf: '1rm', rpe: rpe || Math.round(setAvg * 2) / 2 || lastRpe || 0, lastRpe, rpeBySet: bySet,
    relPct: b.relative_pct || 80, kind: b.kind === 'drop' ? 'drop' : '',
    note: b.notes || '',
  };
}
const PER_WEEK = ['sets', 'reps', 'repMax', 'amrap', 'mode', 'rule', 'pct', 'rpe', 'lastRpe', 'rpeBySet', 'relPct', 'kind', 'note'];

// Builds (and saves) the program. Returns {program, createdExercises}.
export async function importProgram(doc, opts = {}) {
  const { errors } = validate(doc);
  if (errors.length) throw new Error(errors.slice(0, 5).join('\n'));
  const meta = new Map((doc.exercises || []).map((e) => [String(e.name).toLowerCase(), e]));
  const exIds = new Map();
  const created = [];
  const exFor = async (name, extra = {}) => {
    const k = name.toLowerCase();
    if (exIds.has(k)) return exIds.get(k);
    const m = meta.get(k) || {};
    const pick = opts.map?.[k];
    if (pick && pick !== 'new' && S.get('exercises', pick)) {
      // you matched this name to one of your exercises: remember the program's name as an AKA
      const e = S.get('exercises', pick);
      if (e.name.toLowerCase() !== k && !(e.aliases || []).some((a) => a.toLowerCase() === k)) await S.put('exercises', { ...e, aliases: [...(e.aliases || []), name] });
      exIds.set(k, e.id);
      return e.id;
    }
    if (pick === 'new') {
      const e = await autofill({ id: S.uid(), name, categoryId: '', type: m.type || '', notes: '', increment: 0, rest: 0, fav: false }, { category: m.category, type: m.type, formUrl: m.form_url || extra.formUrl });
      await S.put('exercises', e);
      created.push(e.name); exIds.set(k, e.id);
      return e.id;
    }
    const { ex, created: made } = await findOrCreate(name, { category: m.category, type: m.type, formUrl: m.form_url || extra.formUrl });
    if (made) created.push(ex.name);
    exIds.set(k, ex.id);
    return ex.id;
  };

  const p = newProgram();
  p.name = doc.program.name;
  p.notes = [doc.program.notes, doc.program.warmup_notes ? `Warm-up: ${doc.program.warmup_notes}` : ''].filter(Boolean).join('\n\n');
  p.source = doc.program.source || doc.program.author || '';
  const weeks = [...doc.weeks].sort((a, b) => a.week - b.week);
  p.weeks = doc.program.weeks || weeks[weeks.length - 1].week;
  p.deloadWeeks = doc.program.deload_weeks || weeks.filter((w) => w.deload).map((w) => w.week);
  p.deloadPct = 0; // imported programs already write their deload loads into the weeks
  p.phases = (doc.program.phases || []).map((ph) => ({ name: ph.name, from: ph.from, to: ph.to, intensity: 1, reps: 0, note: ph.notes || '' }));
  p.weekLabels = Object.fromEntries(weeks.filter((w) => w.label).map((w) => [w.week, w.label]));

  // one program day per day key, items in order of first appearance
  const days = doc.days.map((d) => ({ id: S.uid(), key: d.key, name: d.name, notes: d.notes || '', items: [] }));
  const dayByKey = new Map(days.map((d) => [d.key, d]));
  const itemBySlot = new Map();
  for (const w of weeks) {
    for (const wd of w.days || []) {
      const day = dayByKey.get(wd.day);
      if (wd.notes) (day.weekNotes ||= {})[w.week] = wd.notes;
      let prevIdx = -1;
      for (const it of wd.items || []) {
        let item = itemBySlot.get(it.slot);
        const exerciseId = await exFor(it.exercise, { formUrl: it.form_url });
        const subs = [];
        for (const s of it.substitutions || []) subs.push(typeof s === 'string' ? s : s.name);
        for (const s of it.substitutions || []) if (typeof s === 'object' && s.form_url) await exFor(s.name, { formUrl: s.form_url });
        if (!item) {
          item = {
            id: S.uid(), slot: it.slot, exerciseId, weeks: [], byWeek: {},
            sets: 0, reps: 0, repMax: 0, rule: 'none', inc: 0, failLimit: 0, deloadPct: 0.1, startKg: 0, mode: 'weight', pct: 75, rpe: 0,
            group: (it.superset || '').replace(/\d+$/, '').toUpperCase(), warmup: false, warmupSets: hi(it.warmup_sets), warmupRange: range(it.warmup_sets), // warm-ups are added by hand in the workout
            rest: restSeconds(it.rest), technique: it.technique || '', note: it.notes || '', subs, blocks: [],
          };
          itemBySlot.set(it.slot, item);
          // keep the order the program lists them in
          day.items.splice(prevIdx + 1, 0, item);
        }
        prevIdx = day.items.indexOf(item);
        item.weeks.push(w.week);
        // per-week item changes (exercise swaps, rest, notes, technique, warm-ups)
        const wkItem = {};
        if (exerciseId !== item.exerciseId) wkItem.exerciseId = exerciseId;
        if ((it.notes || '') !== item.note) wkItem.note = it.notes || '';
        if ((it.technique || '') !== item.technique) wkItem.technique = it.technique || '';
        if (restSeconds(it.rest) !== item.rest) wkItem.rest = restSeconds(it.rest);
        if (hi(it.warmup_sets) !== item.warmupSets) { wkItem.warmupSets = hi(it.warmup_sets); wkItem.warmupRange = range(it.warmup_sets); }
        if (Object.keys(wkItem).length) item.byWeek[w.week] = wkItem;
        // blocks, matched by key across weeks
        const keys = new Set();
        (it.blocks || []).forEach((b, bi) => {
          let key = b.key || (bi === 0 ? 'main' : `block${bi + 1}`);
          while (keys.has(key)) key += '+';
          keys.add(key);
          const nb = blockFrom(b, key);
          let blk = item.blocks.find((x) => x.key === key);
          if (!blk) {
            blk = { id: S.uid(), ...nb, inc: 0, failLimit: 0, deloadPct: 0.1, startKg: 0, tmKg: 0, ref: '', relKg: 0, byWeek: {}, weeks: [] };
            item.blocks.push(blk);
          }
          blk.weeks.push(w.week);
          const diff = {};
          for (const f of PER_WEEK) if (JSON.stringify(nb[f]) !== JSON.stringify(blk[f])) diff[f] = nb[f];
          if (Object.keys(diff).length) blk.byWeek[w.week] = diff;
        });
      }
    }
  }
  for (const it of itemBySlot.values()) {
    for (const b of it.blocks) {
      if (b.mode === 'relative' && !b.ref) b.ref = it.blocks[0].id !== b.id ? it.blocks[0].id : '';
      if (b.weeks.length === it.weeks.length) delete b.weeks;
    }
    if (it.weeks.length === p.weeks) delete it.weeks;
    Object.assign(it, { sets: it.blocks[0].sets, reps: it.blocks[0].reps, repMax: it.blocks[0].repMax, rule: it.blocks[0].rule });
  }
  p.days = days.filter((d) => d.items.length);
  await S.put('programs', p);
  return { program: p, createdExercises: created };
}

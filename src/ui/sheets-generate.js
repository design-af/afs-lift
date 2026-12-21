// AFS Lift UI: sheets-generate. Split from main.js; see src/main.js for boot.
import * as S from '../store.js';
import * as P from '../programs.js';
import * as C from '../calc.js';
import * as X from '../exlib.js';
import { esc, sheetHead } from './core.js';
import { bodyweightKg } from './sheets-insights.js';

// ---- program generator (Claude)
export const GEN_TOOL = {
  name: 'create_program',
  description: 'Return the complete training program.',
  input_schema: {
    type: 'object',
    required: ['name', 'notes', 'weeks', 'days'],
    properties: {
      name: { type: 'string' },
      notes: { type: 'string', description: 'Short overview: goal, how progression works, warm-up and what to do after a missed session.' },
      weeks: { type: 'integer' },
      deload_weeks: { type: 'array', items: { type: 'integer' } },
      phases: { type: 'array', items: { type: 'object', required: ['name', 'from', 'to'], properties: { name: { type: 'string' }, from: { type: 'integer' }, to: { type: 'integer' }, intensity_pct: { type: 'number' }, reps: { type: 'integer' } } } },
      days: {
        type: 'array',
        items: {
          type: 'object',
          required: ['name', 'items'],
          properties: {
            name: { type: 'string' },
            notes: { type: 'string' },
            items: {
              type: 'array',
              items: {
                type: 'object',
                required: ['exercise', 'category', 'type', 'sets', 'reps', 'prescription', 'progression'],
                properties: {
                  exercise: { type: 'string', description: 'Use the exact name from the library list when one fits.' },
                  category: { type: 'string', description: 'Muscle group, e.g. Chest, Back, Legs, Shoulders, Biceps, Triceps, Core, Cardio' },
                  type: { type: 'string', enum: ['weight_reps', 'reps', 'distance_time', 'time'] },
                  sets: { type: 'integer' },
                  reps: { type: 'integer', description: 'Reps per set (bottom of the range for rep-range progression).' },
                  rep_max: { type: 'integer', description: 'Top of the range, only for rep-range progression.' },
                  prescription: { type: 'string', enum: ['weight', 'pct', 'rpe'] },
                  pct: { type: 'number', description: '% of training max when prescription is pct' },
                  rpe: { type: 'number', description: 'Target RPE when prescription is rpe' },
                  progression: { type: 'string', enum: ['linear', 'double', 'none'] },
                  increment_kg: { type: 'number' },
                  superset: { type: 'string', description: 'Same letter for exercises done back to back, else empty' },
                  warmup: { type: 'boolean' },
                  note: { type: 'string', description: 'One short coaching cue' },
                  blocks: {
                    type: 'array',
                    description: 'Optional. Use when one exercise has differently progressed groups of sets, e.g. a heavy top set then back-off sets. When present it replaces sets/reps/prescription for this exercise.',
                    items: { type: 'object', required: ['name', 'sets', 'reps', 'source'], properties: {
                      name: { type: 'string' }, sets: { type: 'integer' }, reps: { type: 'integer' }, rep_max: { type: 'integer' },
                      rpe: { type: 'number' },
                      source: { type: 'string', enum: ['progress', 'rpe', 'pct', 'relative'], description: 'progress = last time then progression; rpe = from estimated max at that RPE; pct = % of training max; relative = % of the first block as lifted today' },
                      progression: { type: 'string', enum: ['linear', 'double', 'none'] }, pct: { type: 'number' }, relative_pct: { type: 'number' },
                    } },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};
export function sheetGenerate(st) {
  st.f ||= { goal: 'Strength', level: 'Intermediate', days: 4, minutes: 60, weeks: 8, equipment: ['Barbell', 'Dumbbells', 'Cable machine', 'Pull-up bar', 'Bench'], limits: '', extra: '' };
  const f = st.f;
  const eq = ['Barbell', 'Dumbbells', 'Kettlebells', 'Cable machine', 'Machines', 'Pull-up bar', 'Bench', 'Squat rack', 'Bands', 'Cardio machines'];
  if (st.result) {
    const r = st.result;
    return `${sheetHead('Generated program')}
      <div class="scroll"><h2>${esc(r.name)}</h2><p class="prognotes">${esc(r.notes || '')}</p>
      <p class="muted small">${r.weeks} weeks · ${r.days.length} days a week${(r.deload_weeks || []).length ? ` · deload week ${r.deload_weeks.join(', ')}` : ''}${(r.phases || []).length ? ` · ${r.phases.map((p) => esc(p.name)).join(' → ')}` : ''}</p>
      ${r.days.map((d) => `<section class="card pday"><h3>${esc(d.name)}</h3>${d.notes ? `<p class="exnotes">${esc(d.notes)}</p>` : ''}
        ${d.items.map((it) => `<div class="pitem"><div><b>${esc(it.exercise)}</b><span class="muted small">${it.prescription === 'pct' ? `${it.pct}% TM` : it.prescription === 'rpe' ? `RPE ${it.rpe}` : it.progression}${it.superset ? ` · superset ${esc(it.superset)}` : ''}${S.data.exercises.some((e) => e.name.toLowerCase() === it.exercise.toLowerCase()) ? '' : ' · new exercise'}</span>${it.note ? `<span class="coach">${esc(it.note)}</span>` : ''}</div><span class="tgt">${it.sets}×${it.rep_max ? `${it.reps}–${it.rep_max}` : it.reps}</span></div>`).join('')}</section>`).join('')}
      <div class="btns"><button class="primary" data-act="gensave">Save and edit</button><button data-act="genagain">Start over</button></div></div>`;
  }
  const sel = (k, opts) => `<select data-gen="${k}">${opts.map((o) => `<option ${f[k] === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
  return `${sheetHead('Generate a program')}
    <div class="scroll form">
      ${S.settings.apiKey ? '' : `<div class="card bad"><b>Needs your Claude API key</b><p>Add it in More → Settings. It stays on this phone and is only used when you tap Generate.</p></div>`}
      <div class="row2"><div><label class="lab">Goal</label>${sel('goal', ['Strength', 'Muscle size', 'Strength and size', 'Powerlifting meet prep', 'General fitness', 'Athletic performance'])}</div>
        <div><label class="lab">Experience</label>${sel('level', ['Beginner', 'Intermediate', 'Advanced'])}</div></div>
      <div class="row3"><div><label class="lab">Days / week</label><input data-gen="days" inputmode="numeric" value="${f.days}"></div>
        <div><label class="lab">Minutes</label><input data-gen="minutes" inputmode="numeric" value="${f.minutes}"></div>
        <div><label class="lab">Weeks</label><input data-gen="weeks" inputmode="numeric" value="${f.weeks}"></div></div>
      <label class="lab">Equipment</label>
      <div class="chips">${eq.map((x) => `<button class="chip sm ${f.equipment.includes(x) ? 'on' : ''}" data-act="geneq" data-v="${x}">${x}</button>`).join('')}</div>
      <label class="lab">Injuries or limits</label><textarea data-gen="limits" rows="2" placeholder="e.g. cranky left shoulder, no overhead pressing">${esc(f.limits)}</textarea>
      <label class="lab">Anything else</label><textarea data-gen="extra" rows="2" placeholder="e.g. bring up my bench, keep deadlifts once a week">${esc(f.extra)}</textarea>
      <button class="primary wide" data-act="generate" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Claude is writing your program…' : 'Generate with Claude'}</button>
      ${st.error ? `<div class="card bad"><b>Couldn't generate</b><p>${esc(st.error)}</p></div>` : ''}
      <p class="muted small">Sends these answers, your exercise list and your recent best lifts to Claude. You review the result before anything is saved.</p>
    </div>`;
}
export async function generateProgram(f) {
  const best = [];
  for (const e of S.data.exercises) {
    const e1 = P.recentE1rm(e.id);
    if (e1) best.push(`${e.name}: e1RM ${C.num(e1, 1)} kg`);
  }
  const prompt = `Design a training program for me in AFS Lift, my workout log app.

Goal: ${f.goal}
Experience: ${f.level}
Days per week: ${f.days}
Session length: about ${f.minutes} minutes
Length: ${f.weeks} weeks
Equipment: ${f.equipment.join(', ') || 'bodyweight only'}
Injuries or limits: ${f.limits || 'none'}
Other wishes: ${f.extra || 'none'}
Body weight: ${bodyweightKg() ? C.num(bodyweightKg(), 1) + ' kg' : 'unknown'}

Recent best lifts (estimated 1RM):
${best.slice(0, 40).join('\n') || 'no history yet'}

Exercises already in my library (reuse these names exactly when they fit):
${S.data.exercises.map((e) => e.name).join(', ')}

How the app works, so use its features properly:
- prescription "weight" + progression "linear": add weight when all sets hit the reps; "double": rep range (reps..rep_max), add weight at the top of the range.
- prescription "pct": % of a training max (90% of e1RM by default); with progression the training max rises after a fully completed session.
- prescription "rpe": the app suggests a weight from the lifter's recent e1RM for that RPE.
- Phases scale planned weights (intensity_pct, 100 = no change) and can set reps for their weeks. Deload weeks drop weights automatically.
- Supersets: give exercises in the same day the same letter.
Keep each session realistic for the time given. Call create_program with the full program.`;
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': S.settings.apiKey.trim(), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model: S.settings.model || 'claude-sonnet-5-5', max_tokens: 12000, tools: [GEN_TOOL], tool_choice: { type: 'tool', name: 'create_program' }, messages: [{ role: 'user', content: prompt }] }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error?.message || `Claude API returned ${res.status}`);
  const tool = (j.content || []).find((c) => c.type === 'tool_use');
  if (!tool?.input?.days?.length) throw new Error('Claude did not return a program. Try again.');
  return tool.input;
}
export async function saveGenerated(r) {
  const days = [];
  for (const d of r.days) {
    const items = [];
    for (const it of d.items) {
      const { ex: e } = await X.findOrCreate(String(it.exercise), { category: it.category, type: it.type });
      const item = P.newItem(e.id);
      Object.assign(item, {
        sets: Math.max(1, it.sets || 3), reps: it.reps || 0, repMax: it.rep_max || 0,
        mode: e.type === 'weight_reps' ? it.prescription || 'weight' : 'weight', pct: it.pct || 75, rpe: it.rpe || 8,
        rule: e.type === 'weight_reps' ? (it.progression === 'double' && !(it.rep_max > it.reps) ? 'linear' : it.progression || 'linear') : 'none',
        inc: it.increment_kg > 0 ? it.increment_kg : 0, group: (it.superset || '').toUpperCase(), warmup: !!it.warmup, note: it.note || '',
      });
      if (e.type === 'weight_reps' && it.blocks?.length) {
        const ids = it.blocks.map(() => S.uid());
        item.blocks = it.blocks.map((b, bi) => ({ ...P.newBlock(b.name), id: ids[bi], sets: b.sets || 1, reps: b.reps || 0, repMax: b.rep_max || 0, rpe: b.rpe || 0,
          mode: b.source === 'relative' && bi > 0 ? 'relative' : b.source === 'relative' ? 'progress' : b.source || 'progress',
          rule: b.progression === 'double' && !(b.rep_max > b.reps) ? 'linear' : b.progression || 'linear', pct: b.pct || 75, relPct: b.relative_pct || 80, ref: bi > 0 ? ids[0] : '' }));
        Object.assign(item, { sets: item.blocks[0].sets, reps: item.blocks[0].reps });
      }
      items.push(item);
    }
    days.push({ id: S.uid(), name: d.name, notes: d.notes || '', items });
  }
  const p = { ...P.newProgram(), name: r.name, notes: r.notes || '', weeks: r.weeks || 0, deloadWeeks: r.deload_weeks || [], days,
    phases: (r.phases || []).map((ph) => ({ name: ph.name, from: ph.from, to: ph.to, intensity: (ph.intensity_pct || 100) / 100, reps: ph.reps || 0 })) };
  await S.put('programs', p);
  return p;
}

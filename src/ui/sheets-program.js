// AFS Lift UI: sheets-program. Split from main.js; see src/main.js for boot.
import * as P from '../programs.js';
import * as C from '../calc.js';
import * as S from '../store.js';
import { validate as validateProgram } from '../programImport.js';
import * as X from '../exlib.js';
import { A, top, ui } from './state.js';
import { W, cat, dateLabel, esc, ex, icon, modal, push, renderLayer, sheetHead, shortDate, today, unit } from './core.js';
import { actionSheet } from './log.js';
import { progBar } from './views.js';

// ---- program: its own space (overview / schedule / history / stats)
export const RULE_LABEL = { linear: 'Add weight when all reps are hit', double: 'Rep range, then add weight', none: 'Fixed (no auto progression)' };
export const blockShort = (b) => (b.mode === 'relative' ? `${b.relPct || 100}% of ${b.ref ? 'an earlier block' : 'the first block'}${b.relKg ? ` ${b.relKg > 0 ? '+' : '−'}${W(Math.abs(b.relKg))}` : ''}` : b.mode === 'rpe' ? `RPE ${b.rpe || 8} from your max` : b.mode === 'pct' ? `${b.pct || 75}% TM` : b.rule === 'double' ? `reps ${b.reps}–${b.repMax}` : b.rule === 'linear' ? 'linear' : 'fixed');
export const ruleShort = (it) => it.blocks?.length ? it.blocks.map((b) => `${esc(b.name)}: ${blockShort(b)}`).join(' · ') + (it.group ? ` · superset ${it.group}` : '') + (it.warmup ? ' · warm-ups' : '') : (it.mode === 'pct' ? `${it.pct || 75}% of training max${it.rule !== 'none' ? ' · TM +' : ''}` : it.mode === 'rpe' ? `RPE ${it.rpe || 8} target` : it.rule === 'linear' ? 'Linear' : it.rule === 'double' ? `Reps ${it.reps}–${it.repMax || it.reps}` : 'Fixed') + (it.group ? ` · superset ${it.group}` : '') + (it.warmup ? ' · warm-ups' : '');

export function itemTargetLine(p, it, wk) {
  const e = ex(it.exerciseId);
  if (it.blocks?.length) {
    return P.plannedBlocks(p, it, wk).map((pl) => `${pl.block.sets}×${pl.block.amrap ? 'AMRAP' : pl.block.rule === 'double' && pl.block.repMax > pl.block.reps ? `${pl.block.reps}–${pl.block.repMax}` : pl.reps || '—'}${pl.block.mode === 'pct' && pl.block.pctOf === '1rm' ? ` @${C.num(pl.block.pct, 1)}%` : pl.block.rpe ? ` @${pl.block.rpe}` : ''}${e?.type === 'weight_reps' && pl.kg > 0 ? ` ${W(pl.kg)}` : ''}`).join(' + ') + (e?.type === 'weight_reps' ? ` ${unit()}` : '');
  }
  const t = P.planned(p, it, wk);
  const reps = it.rule === 'double' && it.repMax > it.reps ? `${t.reps} (${it.reps}–${it.repMax})` : t.reps || it.reps;
  let line = `${it.sets}×${reps || '—'}`;
  if (it.mode === 'rpe') line += ` @ RPE ${it.rpe || 8}`;
  if (e?.type === 'weight_reps') {
    if (t.kg > 0) line += ` ${it.mode === 'rpe' ? '≈' : '@'} ${W(t.kg)} ${unit()}`;
    else line += ' · weight: you choose';
  }
  return line;
}

export function sheetProgram(st) {
  const p = S.get('programs', st.id);
  if (!p) return sheetHead('Program') + '<p class="pad">This program was deleted.</p>';
  st.tab ||= 'overview';
  const running = !!(p.run && !p.run.ended);
  if (st.tab === 'schedule') st.tab = 'overview'; // the schedule is on the overview now
  const tabs = [['overview', 'Overview'], ['history', 'History'], ['stats', 'Stats']];
  let body = '';
  if (st.tab === 'overview') body = progOverview(p, running);
  else if (!running && st.tab !== 'history') body = `<div class="empty"><p class="muted">Start the program to see its ${st.tab}.</p><button class="primary wide" data-act="startprog" data-id="${p.id}">Start program</button></div>`;
  else if (st.tab === 'schedule') body = progSchedule(p);
  else if (st.tab === 'history') body = progHistory(p);
  else body = progStats(p);
  return `${sheetHead(`<span class="ell">${esc(p.name)}</span>`, `<button class="icon" data-act="editprog" data-id="${p.id}" aria-label="Edit program">${icon('edit')}</button><button class="icon" data-act="progmenu" data-id="${p.id}" aria-label="More program options">${icon('more')}</button>`)}
    <div class="tabs">${tabs.map(([k, l]) => `<button class="${st.tab === k ? 'on' : ''}" data-act="progtab" data-t="${k}">${l}</button>`).join('')}</div>
    <div class="scroll ${st.tab === 'overview' ? 'pofit' : ''}">${body}</div>`;
}

// One screen: where you are and what's next, then the whole schedule as a grid you can tap. Each day's
// column header opens its exercises; notes, past runs and ending early are in ⋯ and the History tab.
export function progOverview(p, running) {
  const st = running ? P.status(p) : null;
  const other = P.active();
  const deload = new Set(p.deloadWeeks || []);
  const meta = `${p.weeks ? `${p.weeks} weeks` : 'repeats'} · ${p.days.length} days a week${deload.size ? ` · deload ${[...deload].join(', ')}` : ''}`;
  let head;
  if (running && st.finished) {
    head = `<section class="card pohero"><span class="muted small">COMPLETE · ${st.done} workouts${st.skipped ? `, ${st.skipped} skipped` : ''}</span>
      <div class="btns"><button class="primary" data-act="endprog" data-id="${p.id}">Finish program</button><button data-act="progtab" data-t="stats">See what moved</button></div></section>`;
  } else if (running && top()?.type === 'program' && top().sel) {
    head = selPanel(p, st, top().sel);
  } else if (running) {
    const day = p.days[st.next.dy];
    const ph = P.phaseFor(p, st.next.wk);
    head = `<section class="card pohero">
      <div class="pohead"><span class="muted small">WEEK ${st.next.wk}${p.weeks ? ` OF ${p.weeks}` : ''}${ph ? ` · ${esc(ph.name).toUpperCase()}` : ''}${p.weekLabels?.[st.next.wk] ? ` · ${esc(p.weekLabels[st.next.wk]).toUpperCase()}` : ''}</span><span class="muted small">${st.done}/${st.total || '∞'} done${st.skipped ? ` · ${st.skipped} skipped` : ''}</span></div>
      ${progBar(st)}
      <div class="ponext"><h3>Next: ${esc(day.name)}${deload.has(st.next.wk) ? ' <span class="progtag">deload</span>' : ''}</h3>
        <div class="btns"><button class="primary" data-act="startday" data-id="${p.id}">${st.next.pending ? 'Continue' : 'Start'}</button><button data-act="skipday" data-id="${p.id}">Skip</button></div></div>
    </section>`;
  } else {
    head = `<section class="card pohero"><span class="muted small">${esc(meta).toUpperCase()}</span>
      <button class="primary wide" data-act="startprog" data-id="${p.id}">Start program${other ? ` (ends ${esc(other.name)})` : ''}</button></section>`;
  }
  const ps = top()?.type === 'program' ? top() : {};
  return `${head}${progGrid(p, running, st, ps.sel)}
    <p class="muted small pometa">${running ? `${esc(meta)} · ` : ''}Tap a day's name for its exercises${running ? ', a square to see that day' : ''}.</p>`;
}
// What the selected square is, and what you can do with it — so you see your pick before anything opens.
// It takes the place of the "Next" card, same size, so the grid doesn't move.
function selPanel(p, st, sel) {
  const { wk, dy } = sel;
  const d = p.days[dy];
  const g = P.sessions(p).get(P.key(wk, dy));
  const isNext = st.next && st.next.wk === wk && st.next.dy === dy;
  const skipped = (p.run.skipped || []).includes(P.key(wk, dy));
  const ph = P.phaseFor(p, wk);
  const n = P.itemsFor(p, dy, wk).length;
  const state = P.sessionDone(g) ? `done ${esc(shortDate(g.date))}` : g ? `set up ${esc(shortDate(g.date))}` : isNext ? 'next up' : skipped ? 'skipped' : 'not done yet';
  const act = P.sessionDone(g) || g ? `<button class="primary" data-act="gotodate" data-date="${g.date}">Open</button>`
    : isNext ? `<button class="primary" data-act="startday" data-id="${p.id}">${st.next.pending ? 'Continue' : 'Start'}</button>`
    : `<button class="primary" data-act="startslot" data-id="${p.id}" data-wk="${wk}" data-dy="${dy}">Log it…</button>`;
  return `<section class="card pohero posel">
      <div class="pohead"><span class="muted small">WEEK ${wk}${p.weeks ? ` OF ${p.weeks}` : ''}${ph ? ` · ${esc(ph.name).toUpperCase()}` : ''}${p.weekLabels?.[wk] ? ` · ${esc(p.weekLabels[wk]).toUpperCase()}` : ''}</span><span class="small">${state} · ${n} ex</span></div>
      ${progBar(st)}
      <div class="ponext"><h3>${esc(d.name)}${(p.deloadWeeks || []).includes(wk) ? ' <span class="progtag">deload</span>' : ''}</h3>
        <div class="btns">${act}<button data-act="pdayview" data-id="${p.id}" data-dy="${dy}" data-wk="${wk}">Exercises</button><button class="icon posx" data-act="pgsel" data-wk="${wk}" data-dy="${dy}" aria-label="Back to next up">${icon('x')}</button></div></div>
    </section>`;
}
// tap a square to select it (again to unselect)
A.pgsel = (d) => { const st = top(); const wk = Number(d.wk), dy = Number(d.dy); st.sel = st.sel && st.sel.wk === wk && st.sel.dy === dy ? null : { wk, dy }; renderLayer(); };
// The schedule grid: weeks down, days across. Done ✓ (tap: that day), next, skipped, set up (dot), or open.
function progGrid(p, running, st, sel) {
  const m = running ? P.sessions(p) : new Map();
  const skipped = new Set(p.run?.skipped || []);
  const lastW = p.weeks > 0 ? p.weeks : Math.max((st?.week || 1) + 1, 4);
  const deload = new Set(p.deloadWeeks || []);
  const phases = p.phases || [];
  const heads = p.days.map((d, di) => `<button class="pgday ${running && st?.next?.dy === di ? 'on' : ''}" data-act="pdayview" data-id="${p.id}" data-dy="${di}">${esc(d.name)}<span>${P.itemsFor(p, di, st?.next?.wk || 1).length} ex</span></button>`).join('');
  let rows = '';
  for (let w = 1; w <= lastW; w++) {
    const ph = P.phaseFor(p, w);
    const pi = ph ? phases.indexOf(ph) : -1;
    const cells = p.days.map((d, di) => {
      const k = P.key(w, di);
      if (!running) return `<span class="pgc"></span>`;
      const g = m.get(k);
      const isNext = st.next && st.next.wk === w && st.next.dy === di;
      const on = sel && sel.wk === w && sel.dy === di ? ' sel' : '';
      const a = `data-act="pgsel" data-wk="${w}" data-dy="${di}"`;
      if (P.sessionDone(g)) return `<button class="pgc done${on}" ${a} aria-label="Week ${w} ${esc(d.name)}, done ${shortDate(g.date)}">${icon('check')}</button>`;
      if (isNext) return `<button class="pgc next${on}" ${a} aria-label="Next: week ${w} ${esc(d.name)}">${g ? 'on' : 'next'}</button>`;
      if (g) return `<button class="pgc setup${on}" ${a} aria-label="Set up ${shortDate(g.date)}"><i></i></button>`;
      return `<button class="pgc ${skipped.has(k) ? 'skip' : ''}${on}" ${a} aria-label="Week ${w} ${esc(d.name)}${skipped.has(k) ? ', skipped' : ''}">${skipped.has(k) ? '–' : ''}</button>`;
    }).join('');
    const cur = running && st.next?.wk === w;
    rows += `<span class="pgw ${cur ? 'on' : ''} ${pi >= 0 ? 'ph' + (pi % 4) : ''}">${w}${deload.has(w) ? '<i>D</i>' : ''}</span>${cells}`;
  }
  const legend = phases.length ? `<div class="pglegend">${phases.map((ph, i) => `<span class="ph${i % 4}"><i></i>${esc(ph.name || 'Phase')} W${ph.from}${ph.to && ph.to !== ph.from ? `–${ph.to}` : ''}</span>`).join('')}${deload.size ? '<span><b>D</b> deload</span>' : ''}</div>` : '';
  return `<section class="card pogrid"><div class="pgg" style="grid-template-columns:28px repeat(${p.days.length},1fr);grid-template-rows:auto repeat(${lastW},minmax(0,1fr))"><span></span>${heads}${rows}</div>${legend}</section>`;
}
// A program day's exercises and targets for a week (from the grid's column headers).
export function sheetPDay(st) {
  const p = S.get('programs', st.id);
  if (!p) return sheetHead('Program day');
  const running = !!(p.run && !p.run.ended);
  const ps = running ? P.status(p) : null;
  const weeks = p.weeks > 0 ? p.weeks : Math.max(ps?.week || 1, 1) + 1;
  st.wk ??= ps?.next?.wk || 1;
  st.wk = Math.min(Math.max(1, st.wk), weeks);
  const d = p.days[st.dy];
  const items = P.itemsFor(p, st.dy, st.wk);
  return `${sheetHead(esc(d.name))}
    <div class="scroll form">
      <div class="pdweek"><button class="icon" data-act="pdvwk" data-d="-1" ${st.wk <= 1 ? 'disabled' : ''} aria-label="Previous week">‹</button><b>Week ${st.wk}${p.weeks ? ` of ${p.weeks}` : ''}${p.weekLabels?.[st.wk] ? ` · ${esc(p.weekLabels[st.wk])}` : ''}</b><button class="icon" data-act="pdvwk" data-d="1" ${st.wk >= weeks ? 'disabled' : ''} aria-label="Next week">›</button></div>
      ${d.notes ? `<p class="exnotes">${esc(d.notes)}</p>` : ''}
      ${items.map((it0) => {
        const it = P.itemAt(it0, st.wk);
        const e = ex(it.exerciseId);
        return `<button class="pitem" data-act="openex" data-id="${it.exerciseId}" style="--cat:${cat(e).color}"><div><b>${esc(e?.name || 'Deleted exercise')}</b><span class="muted small">${ruleShort(it)}${it.rule !== 'none' && it.mode !== 'rpe' && e?.type === 'weight_reps' ? ` +${W(P.stepKg(it))} ${unit()}` : ''}</span>${it.note ? `<span class="coach">${esc(it.note)}</span>` : ''}</div><span class="tgt">${itemTargetLine(p, it0, st.wk)}</span></button>`;
      }).join('') || '<p class="muted small">No exercises yet.</p>'}
      ${running ? `<button class="wide" data-act="startslot" data-id="${p.id}" data-wk="${st.wk}" data-dy="${st.dy}">Log this day…</button>` : ''}
    </div>`;
}
A.pdayview = (d) => push({ type: 'pday', id: d.id, dy: Number(d.dy), ...(d.wk ? { wk: Number(d.wk) } : {}) });
A.pdvwk = (d) => { const st = top(); st.wk += Number(d.d); renderLayer(); };
// The program's ⋯: the less-used actions that used to sit on the Overview.
A.progmenu = async (d) => {
  const p = S.get('programs', d.id);
  if (!p) return;
  const running = P.active()?.id === p.id;
  const k = await actionSheet(p.name, [
    ...(p.notes || p.source ? [{ k: 'about', label: 'About this program', icon: 'info' }] : []),
    { k: 'maxes', label: 'My maxes', value: 'check or enter your 1RMs', icon: 'trophy' },
    ...(running && P.runSets(p).some(C.isDone) ? [{ k: 'report', label: 'Block report so far', icon: 'prog' }] : []),
    { k: 'backfill', label: 'Tag past workouts to this program', icon: 'cal' },
    { k: 'dup', label: 'Duplicate', icon: 'copy' },
    ...(running ? [{ k: 'end', label: 'End program early', icon: 'x' }] : []),
    { k: 'del', label: 'Delete program', icon: 'trash' },
  ]);
  if (k === 'about') return modal(`<h3>${esc(p.name)}</h3>${p.source ? `<p class="muted small">${esc(p.source)}</p>` : ''}${p.notes ? `<p class="prognotes">${esc(p.notes)}</p>` : ''}<div class="btns"><button class="primary" data-m="ok">Close</button></div>`);
  if (k === 'end') return A.endprog({ id: p.id });
  if (k === 'maxes') push({ type: 'maxes' });
  if (k === 'report') A.runreport({ prog: p.id, run: p.run.id });
  if (k === 'backfill') A.backfill({ id: p.id });
  if (k === 'dup') A.dupprog({ id: p.id });
  if (k === 'del') A.delprog({ id: p.id });
};

export function progSchedule(p) {
  const st = P.status(p);
  const m = P.sessions(p);
  const skipped = new Set(p.run.skipped || []);
  const lastW = p.weeks > 0 ? p.weeks : Math.max(st.week + 1, 2);
  const deload = new Set(p.deloadWeeks || []);
  let rows = '';
  for (let w = 1; w <= lastW; w++) {
    const cells = p.days.map((d, di) => {
      const k = P.key(w, di);
      const g = m.get(k);
      const isNext = st.next && st.next.wk === w && st.next.dy === di;
      if (P.sessionDone(g)) return `<button class="scell done" data-act="gotodate" data-date="${g.date}">${icon('check')}<span>${shortDate(g.date)}</span></button>`;
      if (isNext) return `<button class="scell next" data-act="startday" data-id="${p.id}"><b>${esc(d.name)}</b><span>${g ? 'in progress' : 'next'}</span></button>`;
      if (g) return `<button class="scell" data-act="gotodate" data-date="${g.date}"><span>${esc(d.name)}</span><span class="small">${esc(shortDate(g.date))}</span></button>`;
      // any other day can be logged out of order (skipped ones too): tap to put it on a day
      return `<button class="scell ${skipped.has(k) ? 'skip' : ''}" data-act="startslot" data-id="${p.id}" data-wk="${w}" data-dy="${di}"><span>${skipped.has(k) ? 'skipped' : esc(d.name)}</span></button>`;
    }).join('');
    const ph = P.phaseFor(p, w);
    rows += `<div class="srow"><div class="swk">W${w}${deload.has(w) ? '<i>deload</i>' : ph ? `<i>${esc(ph.name)}</i>` : ''}</div><div class="scells" style="grid-template-columns:repeat(${p.days.length},1fr)">${cells}</div></div>`;
  }
  return `<p class="muted small">${st.done} done · ${st.skipped} skipped${st.total ? ` · ${st.total - st.done - st.skipped} to go` : ''}</p>${progBar(st)}<div class="sched">${rows}</div><p class="muted small">Tap any day to log it, even out of order.</p>`;
}

export function progHistory(p) {
  const runs = [];
  if (p.run) runs.push({ id: p.run.id, label: 'Current run' });
  for (const h of (p.history || []).slice().reverse()) runs.push({ id: h.id, label: `Run from ${shortDate(h.start)}` });
  const out = runs.map((r) => {
    const list = [...P.sessions(p, r.id).values()].filter(P.sessionDone).sort((a, b) => (a.date < b.date ? 1 : -1));
    if (!list.length) return `<h2>${r.label}</h2><p class="muted small">No workouts logged yet.</p>`;
    return `<h2>${r.label}</h2>` + list.map((g) => {
      const done = g.sets.filter(C.isDone);
      const exIds = [...new Set(done.map((s) => s.exerciseId))];
      const note = S.get('notes', g.date);
      return `<section class="card hist" data-act="gotodate" data-date="${g.date}">
        <div class="hhead"><b>${esc(p.days[g.dy]?.name || 'Day')} · W${g.wk}</b><span class="muted small">${shortDate(g.date)}</span></div>
        <p class="muted small">${exIds.map((id) => esc(ex(id)?.name || '?')).join(', ')} · ${done.length} set${done.length === 1 ? '' : 's'}</p>
        ${note ? `<p class="snote">${esc(note.text)}</p>` : ''}</section>`;
    }).join('');
  }).join('');
  return out || '<p class="muted pad">Nothing yet.</p>';
}

export function progStats(p) {
  const s = P.stats(p);
  const rows = s.rows.filter((r) => ex(r.exId)?.type === 'weight_reps').map((r) => {
    const gain = r.e1Before > 0 && r.e1Now > 0 ? ((r.e1Now / r.e1Before - 1) * 100) : null;
    return `<tr data-act="openex" data-id="${r.exId}"><td><b>${esc(ex(r.exId)?.name)}</b><span class="muted small block">${r.sets} sets</span></td>
      <td>${r.start ? W(r.start) : '—'} → <b>${r.next ? W(r.next) : '—'}</b></td>
      <td>${r.e1Now ? C.num(C.toUnit(r.e1Now, unit()), 1) : '—'}${gain !== null ? `<span class="${gain >= 0 ? 'up' : 'down'} block">${gain >= 0 ? '+' : ''}${C.num(gain, 1)}%</span>` : ''}</td></tr>`;
  }).join('');
  const adher = s.st.done + s.st.skipped ? Math.round((100 * s.st.done) / (s.st.done + s.st.skipped)) : 100;
  return `<div class="daystats"><div><b>${s.st.done}</b><span>workouts</span></div><div><b>${adher}%</b><span>attendance</span></div><div><b>${C.num(C.toUnit(s.volume, unit()) / 1000, 1)}k</b><span>${unit()} lifted</span></div></div>
    ${rows ? `<table class="rmtable"><thead><tr><th>Lift</th><th>Working (${unit()})</th><th>Best e1RM</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="muted small">Working weight: where the lift started in this program → what it'll be next session. e1RM % compares your best in this program with your best before it.</p>` : '<p class="muted">Log a few workouts and the numbers show up here.</p>'}`;
}

// ---- set blocks editor (inside a program item)
export const BLOCK_MODES = [['progress', 'Last time, then progression'], ['rpe', 'RPE target, from last time'], ['pct', '% of training max'], ['relative', '% of another block today']];
export function blockEditor(it, ii) {
  const u = unit();
  const ew = top()?.ew || 0;
  const blocks = P.blocksOf(it).map((b) => P.blockAt(b, ew));
  return `<div class="blocks">${blocks.map((b, bi) => {
    const f = (k, v, mode = 'numeric', ph = '') => `<input data-bind="pblock" data-ii="${ii}" data-bi="${bi}" data-f="${k}" inputmode="${mode}" value="${v}" placeholder="${ph}">`;
    const others = blocks.filter((x) => x.id !== b.id);
    const modes = BLOCK_MODES.filter(([k]) => k !== 'relative' || others.length);
    return `<div class="blockedit">
      <div class="bhead">${f('name', esc(b.name || ''), 'text', 'Block name')}${blocks.length > 1 ? `<button class="icon sm" data-act="pgdelblock" data-ii="${ii}" data-bi="${bi}" aria-label="Remove block">${icon('x')}</button>` : ''}</div>
      <div class="row4"><div><label class="lab">Sets</label>${f('sets', b.sets || 1)}</div>
        <div><label class="lab">${b.rule === 'double' && b.mode === 'progress' ? 'Reps from' : 'Reps'}</label>${f('reps', b.reps || '')}</div>
        <div><label class="lab">${b.rule === 'double' && b.mode === 'progress' ? 'to' : 'RPE'}</label>${b.rule === 'double' && b.mode === 'progress' ? f('repMax', b.repMax || '') : f('rpe', b.rpe || '', 'decimal', '—')}</div>
        <div><label class="lab">Type</label><select data-bind="pblock" data-ii="${ii}" data-bi="${bi}" data-f="kind"><option value="" ${!b.kind ? 'selected' : ''}>Work</option><option value="drop" ${b.kind === 'drop' ? 'selected' : ''}>Drop</option></select></div></div>
      <label class="lab">Weight comes from</label>
      <select data-bind="pblock" data-ii="${ii}" data-bi="${bi}" data-f="mode">${modes.map(([k, l]) => `<option value="${k}" ${b.mode === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${b.mode === 'relative' ? `<div class="row3"><div><label class="lab">% of</label>${f('relPct', b.relPct || 80)}</div>
          <div><label class="lab">± ${u}</label>${f('relKg', b.relKg ? C.num(C.toUnit(b.relKg, u), 2) : '', 'decimal', '0')}</div>
          <div><label class="lab">Block</label><select data-bind="pblock" data-ii="${ii}" data-bi="${bi}" data-f="ref">${others.map((o) => `<option value="${o.id}" ${(b.ref || others[0].id) === o.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></div></div>
        <p class="muted small">Uses the heaviest set you actually logged in that block today, so a big top set pulls this block up with it.</p>` : ''}
      ${b.mode === 'pct' ? `<div class="row3"><div><label class="lab">% of TM</label>${f('pct', b.pct || 75)}</div><div><label class="lab">TM (${u})</label>${f('tmKg', b.tmKg ? W(b.tmKg) : '', 'decimal', 'auto')}</div><div></div></div>` : ''}
      ${b.mode === 'rpe' ? `<p class="muted small">Weight for ${b.reps || '?'} reps at RPE ${b.rpe || 8}, from what this block did last time, a step up when you got every rep. The first time, it's worked out from your max.</p>` : ''}
      ${b.mode === 'progress' || b.mode === 'pct' ? `<label class="lab">Progression</label><select data-bind="pblock" data-ii="${ii}" data-bi="${bi}" data-f="rule">${Object.entries(RULE_LABEL).map(([k, l]) => `<option value="${k}" ${b.rule === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        ${b.rule !== 'none' ? `<div class="row3"><div><label class="lab">Add (${u})</label>${f('inc', b.inc ? W(b.inc) : '', 'decimal', W(P.stepKg({ ...it, inc: 0 })))}</div>
          <div><label class="lab">Misses → reset</label>${f('failLimit', b.failLimit || '', 'numeric', 'never')}</div>
          <div><label class="lab">Reset %</label>${f('deloadPct', b.failLimit ? Math.round((b.deloadPct ?? 0.1) * 100) : '', 'numeric', '10')}</div></div>` : ''}
        ${b.mode === 'progress' ? `<label class="lab">Starting weight (${u}) <span class="muted small">blank = from your max${b.rpe ? ` at RPE ${b.rpe}` : ' at RPE 8'}</span></label>${f('startKg', b.startKg ? W(b.startKg) : '', 'decimal')}` : ''}` : ''}
    </div>`;
  }).join('')}
  <div class="chips"><button class="chip ghost sm" data-act="pgaddblock" data-ii="${ii}" data-kind="backoff">+ Back-off block</button><button class="chip ghost sm" data-act="pgaddblock" data-ii="${ii}">+ Block</button></div></div>`;
}

// ---- program editor
export function sheetProgEdit(st) {
  const d = st.draft;
  st.di = Math.min(st.di || 0, d.days.length - 1);
  const day = d.days[st.di];
  const u = unit();
  const itemRow = (it, ii) => {
    const e = ex(it.exerciseId);
    const open = st.open === it.id;
    const f = (k, v, mode = 'numeric', ph = '') => `<input data-bind="pitem" data-ii="${ii}" data-f="${k}" inputmode="${mode}" value="${v}" placeholder="${ph}">`;
    const weighted = e?.type === 'weight_reps';
    return `<section class="card ritem" style="--cat:${cat(e).color}">
      <div class="rihead" data-act="pgopen" data-id="${it.id}"><div class="grow col"><b>${esc(e?.name || 'Deleted exercise')}</b><span class="muted small">${it.blocks?.length ? it.blocks.map((b) => `${b.sets}×${b.rule === 'double' && b.repMax > b.reps ? `${b.reps}–${b.repMax}` : b.reps || '—'}`).join(' + ') : `${it.sets}×${it.rule === 'double' ? `${it.reps}–${it.repMax || it.reps}` : it.reps || '—'}`} · ${ruleShort(it)}</span></div>${icon(open ? 'up' : 'down')}</div>
      ${open ? `<div class="iedit">
        ${weighted ? blockEditor(it, ii) : `<div class="row3"><div><label class="lab">Sets</label>${f('sets', it.sets)}</div>
          <div><label class="lab">Reps</label>${f('reps', it.reps || '')}</div><div></div></div>`}
        ${weighted ? `<label class="check"><input type="checkbox" data-bind="pitem" data-ii="${ii}" data-f="warmup" ${it.warmup ? 'checked' : ''}> Add warm-up sets automatically</label>` : ''}
        <div class="row3"><div><label class="lab">Superset</label><input data-bind="pitem" data-ii="${ii}" data-f="group" value="${esc(it.group || '')}" placeholder="—" maxlength="2"></div><div class="span2 muted small sshelp">Give exercises the same letter (A, B…) to do them back to back.</div></div>
        <label class="lab">Note for this exercise <span class="muted small">shown while you log it</span></label>
        <textarea data-bind="pitem" data-ii="${ii}" data-f="note" rows="2" placeholder="e.g. 2-second pause, belt on last set">${esc(it.note || '')}</textarea>
        <label class="lab">Swaps <span class="muted small">offered first when you tap Swap on this exercise</span></label>
        <div class="akas">${[...(it.subs || []).map((n, si) => { const m = X.findByName(n); return `<span class="aka">${esc(m?.name || n)}${m ? '' : ' <i class="muted small">new</i>'}<button data-act="pgdelsub" data-ii="${ii}" data-k="subs" data-si="${si}" aria-label="Remove ${esc(n)}">×</button></span>`; }),
          ...(it.mySubs || []).map((id, si) => `<span class="aka mine">${esc(ex(id)?.name || 'Deleted')}<button data-act="pgdelsub" data-ii="${ii}" data-k="mySubs" data-si="${si}" aria-label="Remove">×</button></span>`)].join('') || '<span class="muted small">None yet. Exercises you swap to are added here.</span>'}
          <button class="chip ghost sm" data-act="pgaddsub" data-ii="${ii}">+ Add</button></div>
        <div class="btns"><button data-act="pgmove" data-ii="${ii}" data-d="-1">${icon('up')}</button><button data-act="pgmove" data-ii="${ii}" data-d="1">${icon('down')}</button><button data-act="pgchangeex" data-ii="${ii}">Change exercise</button><button class="danger" data-act="pgdelitem" data-ii="${ii}">Remove</button></div>
      </div>` : ''}
    </section>`;
  };
  return `${sheetHead(st.id ? 'Edit program' : 'New program')}
    <div class="scroll form">
      <label class="lab">Name</label><input data-bind="pg" data-f="name" value="${esc(d.name)}" placeholder="e.g. Strength block, Upper/Lower">
      <label class="lab">About this program</label><textarea data-bind="pg" data-f="notes" rows="3" placeholder="Goal, how to warm up, what to do when you miss…">${esc(d.notes || '')}</textarea>
      <div class="row3"><div><label class="lab">Weeks</label><input data-bind="pg" data-f="weeks" inputmode="numeric" value="${d.weeks || ''}" placeholder="repeat"></div>
        <div><label class="lab">Deload weeks</label><input data-bind="pg" data-f="deloadWeeks" value="${(d.deloadWeeks || []).join(', ')}" placeholder="e.g. 4, 8"></div>
        <div><label class="lab">Deload −%</label><input data-bind="pg" data-f="deloadPct" inputmode="numeric" value="${Math.round((d.deloadPct ?? 0.2) * 100)}"></div></div>
      <h2>Phases <span class="muted small">optional</span></h2>
      ${(d.phases || []).map((ph, pi) => `<div class="card phedit">
        <div class="row2"><input data-bind="phase" data-pi="${pi}" data-f="name" value="${esc(ph.name || '')}" placeholder="e.g. Volume"><button class="chip ghost sm" data-act="pgdelphase" data-pi="${pi}">Remove</button></div>
        <div class="row4"><div><label class="lab">From wk</label><input data-bind="phase" data-pi="${pi}" data-f="from" inputmode="numeric" value="${ph.from || ''}"></div>
          <div><label class="lab">To wk</label><input data-bind="phase" data-pi="${pi}" data-f="to" inputmode="numeric" value="${ph.to || ''}"></div>
          <div><label class="lab">Weight %</label><input data-bind="phase" data-pi="${pi}" data-f="intensity" inputmode="numeric" value="${Math.round((ph.intensity || 1) * 100)}"></div>
          <div><label class="lab">Reps</label><input data-bind="phase" data-pi="${pi}" data-f="reps" inputmode="numeric" value="${ph.reps || ''}" placeholder="—"></div></div>
      </div>`).join('')}
      <button class="chip ghost" data-act="pgaddphase">+ Phase</button>
      <p class="muted small">A phase scales the planned weights (e.g. 90% in a volume block) and can set the reps for its weeks.</p>
      ${(() => {
        const nW = d.weeks > 0 ? d.weeks : 0;
        const varied = d.days.some((x) => x.items.some((it) => it.byWeek && Object.keys(it.byWeek).length || (it.blocks || []).some((b) => b.byWeek && Object.keys(b.byWeek).length) || it.weeks));
        if (!nW || (!varied && !st.ew)) return nW ? `<p class="muted small">Every week uses the same plan. <button class="chip ghost sm" data-act="pgweek" data-w="1">Edit week by week</button></p>` : '';
        return `<h2>Editing</h2><div class="chips weekchips"><button class="chip sm ${!st.ew ? 'on' : ''}" data-act="pgweek" data-w="0">All weeks</button>${Array.from({ length: nW }, (_, i) => `<button class="chip sm ${st.ew === i + 1 ? 'on' : ''}" data-act="pgweek" data-w="${i + 1}">W${i + 1}${d.weekLabels?.[i + 1] ? '·' : ''}</button>`).join('')}</div>
          ${st.ew ? `<div class="chips"><span class="muted small">Changes apply to</span><button class="chip sm ${st.escope === 'week' ? 'on' : ''}" data-act="pgscope" data-v="week">Week ${st.ew} only</button><button class="chip sm ${(st.escope || 'rest') === 'rest' ? 'on' : ''}" data-act="pgscope" data-v="rest">Week ${st.ew} and later</button></div>` : '<p class="muted small">Edits here change every week (and clear week-specific values for that field).</p>'}`;
      })()}
      <h2>Training days</h2>
      <div class="chips">${d.days.map((x, i) => `<button class="chip ${i === st.di ? 'on' : ''}" data-act="pgday" data-i="${i}">${esc(x.name || `Day ${i + 1}`)}</button>`).join('')}<button class="chip ghost" data-act="pgaddday">+ Day</button></div>
      <div class="card dayedit">
        <label class="lab">Day name</label><input data-bind="pday" data-f="name" value="${esc(day.name)}">
        <label class="lab">Day notes</label><input data-bind="pday" data-f="notes" value="${esc(day.notes || '')}" placeholder="Optional">
        ${d.days.length > 1 ? `<button class="chip ghost" data-act="pgdelday">Remove this day</button>` : ''}
      </div>
      ${day.items.map((it, ii) => (st.ew && !P.activeIn(it, st.ew) ? `<p class="muted small">${esc(ex(it.exerciseId)?.name || '')} · not in week ${st.ew}</p>` : itemRow(it, ii))).join('')}
      <div class="row2"><button data-act="pgaddex">+ Add exercise</button>${day.items.length > 1 ? `<button data-act="pgreorder">${icon('updown')} Reorder · supersets</button>` : '<span></span>'}</div>
      <div class="btns"><button class="primary" data-act="saveprog">Save program</button></div>
    </div>`;
}

// ---- adjust the plan from inside a workout: today only, or written back into the program
export function sheetAdjust(st) {
  const p = S.get('programs', st.prog);
  const item = p && P.findItem(p, st.item);
  if (!item) return sheetHead('Adjust plan') + '<p class="pad">This program item no longer exists.</p>';
  const plans = P.plannedBlocks(p, item, st.wk, st.date);
  st.vals ||= Object.fromEntries(plans.map((pl) => [pl.block.id, { sets: pl.block.sets, reps: pl.block.reps, repMax: pl.block.repMax || 0, rpe: pl.block.rpe || 0, pct: pl.block.pct || 0, mode: pl.block.mode }]));
  const scopes = [['today', 'Today only', "This workout. Progression treats it as a one-off: no step up or down."],
    ['week', `Week ${st.wk} only`, 'Every session of this slot in this week of the program.'],
    ['rest', 'From now on', `Week ${st.wk} and every later week, and today's remaining sets.`],
    ['all', 'All weeks', 'The whole program, including past weeks for future runs.']];
  const f = (bid, k, v, mode = 'numeric', ph = '') => `<input data-bind="adj" data-b="${bid}" data-f="${k}" inputmode="${mode}" value="${v || ''}" placeholder="${ph}">`;
  return `${sheetHead(`Adjust · ${esc(ex(st.exId)?.name || '')}`)}
    <div class="scroll form">
      ${plans.map((pl) => { const v = st.vals[pl.block.id]; return `<div class="blockedit"><b>${esc(pl.block.name)}</b>
        <div class="row4"><div><label class="lab">Sets</label>${f(pl.block.id, 'sets', v.sets)}</div>
          <div><label class="lab">Reps</label>${f(pl.block.id, 'reps', v.reps)}</div>
          <div><label class="lab">to</label>${f(pl.block.id, 'repMax', v.repMax, 'numeric', '—')}</div>
          <div><label class="lab">${v.mode === 'pct' ? '% 1RM' : 'RPE'}</label>${v.mode === 'pct' ? f(pl.block.id, 'pct', v.pct, 'decimal') : f(pl.block.id, 'rpe', v.rpe, 'decimal', '—')}</div></div></div>`; }).join('')}
      <label class="lab">Apply to</label>
      <div class="scopes">${scopes.map(([k, l, d]) => `<button class="scope ${st.scope === k ? 'on' : ''}" data-act="adjscope" data-v="${k}"><b>${l}</b><span class="muted small">${d}</span></button>`).join('')}</div>
      <button class="primary wide" data-act="adjapply">Apply</button>
    </div>`;
}

// ---- maxes: the 1RM per lift that programs plan from
export function maxSource(m) {
  if (!m.value) return 'Not set — tap to add';
  if (m.source === 'entered') return `You set it${m.manualDate ? ` · ${shortDate(m.manualDate)}` : ''}`;
  const set = `${W(m.set.kg)}×${m.set.reps}${m.set.rpe ? ` @${m.set.rpe}` : ''} · ${shortDate(m.set.date)}`;
  return m.source === 'old' ? `From ${set} · over a year ago` : `From ${set}`;
}
export function sheetMaxes(st) {
  const act = P.active();
  const progIds = new Set(act ? act.days.flatMap((d) => d.items.flatMap((it) => [it.exerciseId, ...Object.values(it.byWeek || {}).map((w) => w.exerciseId).filter(Boolean)])) : []);
  const weighted = S.data.exercises.filter((e) => e.type === 'weight_reps');
  const withData = weighted.filter((e) => progIds.has(e.id) || e.max1rm || S.data.sets.some((s) => s.exerciseId === e.id && C.isWork(s) && s.kg > 0));
  const q = (st.q || '').toLowerCase();
  const row = (e) => {
    const m = P.maxInfo(e.id);
    const src = maxSource(m);
    return `<button class="maxrow" data-act="maxchart" data-id="${e.id}"><span><b>${esc(e.name)}</b><small>${src}</small></span><em class="${m.value ? '' : 'muted'}">${m.value ? `${C.num(C.toUnit(m.value, unit()), unit() === 'lb' ? 0 : 1)} ${unit()}` : '—'}</em></button>`;
  };
  const inProg = withData.filter((e) => progIds.has(e.id) && e.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  const others = withData.filter((e) => !progIds.has(e.id) && e.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  return `${sheetHead('My maxes')}
    <div class="searchwrap"><input id="max-q" type="search" placeholder="Find a lift" value="${esc(st.q || '')}"></div>
    <div class="scroll">
      <p class="muted small">One max per lift, used everywhere: programs, the 1RM tags in a workout, clubs and the strength score. Each is the higher of what you enter and your best logged set of 1–10 reps in the last 12 months, so a strong set raises it automatically. Enter a 1RM or any recent set like <b>185x8</b>.</p>
      ${inProg.length ? `<h2>In ${esc(act.name)}</h2>${inProg.map(row).join('')}` : ''}
      ${others.length ? `<h2>${inProg.length ? 'Other lifts' : 'Your lifts'}</h2>${others.map(row).join('')}` : ''}
    </div>`;
}

// ---- program file import
// Exercise matching: each name in the program → one of your exercises, or a new one.
function matchBlock(st, names) {
  if (!st.matched) {
    st.after = async () => {
      if (st.matching || st.matched) return;
      st.matching = true;
      await X.backfillLinks();
      st.cands = {}; st.map ||= {};
      for (const n of names) {
        const c = await X.matchExisting(n);
        st.cands[n.toLowerCase()] = c;
        const k = n.toLowerCase();
        if (!(k in st.map)) st.map[k] = c[0] && c[0].sc >= 0.8 ? c[0].ex.id : 'new';
      }
      st.matched = true; st.matching = false;
      if (top() === st) renderLayer();
    };
    return '<p class="muted small">Matching exercises to yours…</p>';
  }
  st.after = null;
  const all = [...S.data.exercises].sort((a, b) => a.name.localeCompare(b.name));
  const rows = names.sort((a, b) => a.localeCompare(b)).map((n) => {
    const k = n.toLowerCase(), cur = st.map[k] || 'new', cs = st.cands[k] || [];
    const ids = new Set(cs.map((c) => c.ex.id));
    const opts = `<option value="new" ${cur === 'new' ? 'selected' : ''}>New exercise</option>`
      + (cs.length ? `<optgroup label="Likely">${cs.map((c) => `<option value="${c.ex.id}" ${cur === c.ex.id ? 'selected' : ''}>${esc(c.ex.name)} · ${c.how}</option>`).join('')}</optgroup>` : '')
      + `<optgroup label="All exercises">${all.filter((e) => !ids.has(e.id)).map((e) => `<option value="${e.id}" ${cur === e.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</optgroup>`;
    const same = cur !== 'new' && S.get('exercises', cur)?.name.toLowerCase() === k;
    return `<div class="matchrow ${cur === 'new' ? 'isnew' : same ? 'same' : 'mapped'}"><span>${esc(n)}</span><select data-match="${esc(k)}" aria-label="Match ${esc(n)}">${opts}</select></div>`;
  }).join('');
  const mapped = names.filter((n) => { const c = st.map[n.toLowerCase()]; return c && c !== 'new' && S.get('exercises', c)?.name.toLowerCase() !== n.toLowerCase(); }).length;
  const fresh = names.filter((n) => (st.map[n.toLowerCase()] || 'new') === 'new').length;
  return `<details class="matchbox" ${mapped || fresh ? 'open' : ''}><summary>Exercise matching · ${names.length - fresh - mapped} same name, ${mapped} matched, ${fresh} new</summary>
    <p class="muted small">Check which of your exercises each program name is, so history and maxes carry over. A matched name is saved as an "also known as" name for that exercise. If your own exercises have duplicates, <button class="linkbtn" data-act="exnames">merge them first</button>.</p>${rows}</details>`;
}
export function sheetProgImport(st) {
  let preview = '';
  if (st.doc) {
    const v = validateProgram(st.doc);
    const names = new Set();
    for (const w of st.doc.weeks || []) for (const d of w.days || []) for (const it of d.items || []) names.add(String(it.exercise || ''));
    const newNames = [...names].filter((n) => n && !S.data.exercises.some((e) => e.name.toLowerCase() === n.toLowerCase()));
    preview = `<div class="card ${v.errors.length ? 'bad' : 'ok'}"><b>${esc(st.doc.program?.name || 'Program')}</b>
      <p>${v.stats.weeks} weeks · ${v.stats.days} training days · ${v.stats.slots} exercise slots · ${names.size} exercises (${newNames.length} new)</p>
      ${v.errors.length ? `<p><b>Can't import:</b></p><ul>${v.errors.slice(0, 8).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${v.warnings.length ? `<details><summary>${v.warnings.length} warning${v.warnings.length === 1 ? '' : 's'}</summary><ul>${v.warnings.slice(0, 20).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
      ${!v.errors.length ? matchBlock(st, [...names].filter(Boolean)) : ''}
      ${!v.errors.length ? `<button class="primary wide" data-act="doprogimport">Import program</button>` : ''}</div>`;
  }
  return `${sheetHead('Import a program')}
    <div class="scroll form">
      ${st.fromPdf ? `<p class="muted small">Converted by Claude from <b>${esc(st.fromPdf)}</b>. Check the weeks, days and exercises before importing.</p>` : `<button class="primary wide" data-act="openpdfimport">From a PDF, with Claude</button>
      <p class="muted small">Or pick an <b>AFS Lift program file</b> (.json), e.g. one made with the <i>afs-lift-program-json</i> skill in Claude.</p>
      <label class="filebtn">Choose a .json file<input type="file" id="pi-file" accept=".json,application/json" hidden></label>`}
      <details><summary>Or paste the JSON</summary><textarea id="pi-text" rows="6" placeholder='{"format":"afs-lift-program", …}'>${esc(st.text || '')}</textarea><button class="wide" data-act="pireadtext">Check it</button></details>
      ${st.err ? `<div class="card bad"><p>${esc(st.err)}</p></div>` : ''}
      ${preview}
    </div>`;
}

// ---- missing maxes: asked when a program or a day starts, so targets aren't blank
export function missingMaxes(p, dayIdx) {
  const ids = new Set();
  const days = dayIdx == null ? p.days : [p.days[dayIdx]];
  for (const d of days) for (const it of d.items) {
    for (const id of [it.exerciseId, ...Object.values(it.byWeek || {}).map((w) => w.exerciseId).filter(Boolean)]) {
      const e = S.get('exercises', id);
      if (e && e.type === 'weight_reps' && !P.maxOf(id).value) ids.add(id);
    }
  }
  return [...ids];
}
export function sheetNeedMax(st) {
  const rows = st.ids.map((id) => {
    const e = S.get('exercises', id);
    return `<div class="needrow"><label for="nm-${id}"><b>${esc(e.name)}</b><small class="muted">1RM, or a recent set like 185x8</small></label><input id="nm-${id}" data-nm="${id}" inputmode="decimal" placeholder="${unit()}" value="${esc(st.vals?.[id] || '')}"></div>`;
  }).join('');
  return `${sheetHead('Missing maxes')}
    <div class="scroll form">
      <p class="muted small">${st.ids.length === 1 ? 'This lift has' : `These ${st.ids.length} lifts have`} no logged sets or max yet, so ${st.dayName ? `today's ${esc(st.dayName)}` : 'the program'} can't fill in ${st.ids.length === 1 ? 'its' : 'their'} weights. Add what you know; anything left blank stays empty and you fill it in as you lift.</p>
      ${rows}
      <button class="wide primary" data-act="needmaxsave">Save and continue</button>
      <button class="wide ghost" data-act="needmaxskip">Skip for now</button>
    </div>`;
}

// AFS Lift UI: Exercise names. One place to consolidate exercises that are the same lift under different
// names (from FitNotes, programs, typos), and to see and edit every pairing afterwards.
//   Review   likely duplicates, grouped; pick the name to keep, merge or mark as different lifts
//   Pairings every exercise's other names and merges, each removable / undoable
//   All      every exercise with a search; tick any to merge by hand
import * as S from '../store.js';
import * as C from '../calc.js';
import * as X from '../exlib.js';
import { A, top } from './state.js';
import { confirmBox, esc, ex, push, render, renderLayer, setsFor, sheetHead, shortDate, toast } from './core.js';
import { mergeExercises, sharedSlots, unmergeExercise } from './actions.js';
import { MUSCLE } from '../muscles.js';

const TABS = [['review', 'Review'], ['pairs', 'Pairings'], ['all', 'All exercises']];
const lastUsed = (id) => { let d = ''; for (const s of S.data.sets) if (s.exerciseId === id && s.date > d) d = s.date; return d; };
const stats = (e) => { const n = setsFor(e.id).length; const d = lastUsed(e.id); return `${n} set${n === 1 ? '' : 's'}${d ? ` · last ${esc(shortDate(d))}` : ''}`; };
const muscle = (e) => { const k = e.muscles?.primary?.[0]; return k && MUSCLE[k] ? `<span class="exmus" style="color:${MUSCLE[k].color}">${esc(MUSCLE[k].label)}</span>` : ''; };
const gkey = (members) => members.map((e) => e.id).sort().join('|');

// A merge card: tick which to include, choose the one to keep. Used for suggested groups and hand picks.
function mergeCard(st, members, why, k) {
  st.keep ||= {}; st.skip ||= {};
  const keep = st.keep[k] && members.some((e) => e.id === st.keep[k]) ? st.keep[k] : [...members].sort((a, b) => setsFor(b.id).length - setsFor(a.id).length)[0].id;
  st.keep[k] = keep;
  const skip = new Set(st.skip[k] || []);
  const rows = members.map((e) => `<div class="mrow ${skip.has(e.id) ? 'off' : ''} ${e.id === keep ? 'kept' : ''}">
      ${e.id === keep ? '<span class="mspace"></span>' : `<input type="checkbox" aria-label="Include ${esc(e.name)}" data-chg="nminc" data-k="${esc(k)}" data-id="${e.id}" ${skip.has(e.id) ? '' : 'checked'}>`}
      <div class="mname"><b>${esc(e.name)}</b><span class="muted small">${stats(e)}${(e.aliases || []).length ? ` · aka ${esc(e.aliases.join(', '))}` : ''}</span></div>
      <button class="keepbtn ${e.id === keep ? 'on' : ''}" data-act="nmkeep" data-k="${esc(k)}" data-id="${e.id}">${e.id === keep ? 'Keep' : 'Use name'}</button>
    </div>`).join('');
  const n = members.filter((e) => e.id !== keep && !skip.has(e.id)).length;
  const kept = members.find((e) => e.id === keep);
  return `<div class="card mgroup">
    ${why?.length ? `<p class="muted small">${why.map(esc).join(' · ')}</p>` : ''}
    ${rows}
    <div class="mbtns"><button class="primary" data-act="nmmerge" data-k="${esc(k)}" ${n ? '' : 'disabled'}>Merge ${n} into ${esc(kept.name)}</button>
    ${why ? `<button class="ghost" data-act="nmnot" data-k="${esc(k)}">Different lifts</button>` : ''}</div>
  </div>`;
}

export function sheetNames(st) {
  st.tab ||= 'review';
  st.after = st.linked ? null : () => { if (st.linked) return; st.linked = true; X.backfillLinks().then(() => { if (top() === st) renderLayer(); }); };
  const groups = X.findGroups().sort((a, b) => b.members.length - a.members.length || a.members[0].name.localeCompare(b.members[0].name));
  const paired = S.data.exercises.filter((e) => (e.aliases || []).length || (e.merged || []).length).sort((a, b) => a.name.localeCompare(b.name));
  const tabs = `<div class="segs wide">${TABS.map(([k, l]) => `<button class="${st.tab === k ? 'on' : ''}" data-act="nmtab" data-v="${k}">${l}${k === 'review' && groups.length ? ` <span class="badge">${groups.length}</span>` : k === 'pairs' && paired.length ? ` <span class="badge muted">${paired.length}</span>` : ''}</button>`).join('')}</div>`;
  let body = '';
  if (st.tab === 'review') {
    body = groups.length
      ? `<p class="muted small">Each card looks like one lift under different names. Pick the name to keep and merge: history, maxes and programs move to it, and the other names are kept as "also known as" so imports still match. Every merge can be undone under Pairings.</p>${groups.map((g) => mergeCard(st, g.members, g.why, gkey(g.members))).join('')}`
      : `<p class="muted pad">No likely duplicates left. If two lifts are still split, tick them under <b>All exercises</b> and merge them there.</p>`;
  } else if (st.tab === 'pairs') {
    body = `<p class="muted small">Other names each exercise answers to (imports and programs match these), and the exercises merged into it.</p>` + (paired.length ? paired.map((e) => `<div class="card pcard">
        <div class="pname"><b>${esc(e.name)}</b>${muscle(e)}<span class="muted small">${stats(e)}</span></div>
        ${(e.aliases || []).length ? `<div class="akas">${e.aliases.map((a, i) => `<span class="aka">${esc(a)}<button data-act="nmaliasdel" data-id="${e.id}" data-i="${i}" aria-label="Remove ${esc(a)}">×</button></span>`).join('')}</div>` : ''}
        <div class="akadd"><input placeholder="Add another name" data-akfor="${e.id}" enterkeyhint="done"><button class="chip" data-act="nmaliasadd" data-id="${e.id}">Add</button></div>
        ${(e.merged || []).map((m) => `<div class="mline"><span>Merged in <b>${esc(m.ex.name)}</b> <span class="muted small">${m.sets.length} sets · ${esc(shortDate(C.isoDate(new Date(m.at))))}</span></span><button class="chip" data-act="nmunmerge" data-id="${e.id}" data-at="${m.at}">Undo</button></div>`).join('')}
      </div>`).join('') : '<p class="muted pad">No pairings yet.</p>');
  } else {
    st.sel ||= [];
    const all = [...S.data.exercises].sort((a, b) => a.name.localeCompare(b.name));
    const sel = st.sel.map(ex).filter(Boolean);
    body = `<input class="search" type="search" placeholder="Search exercises" data-filter=".allrow" value="${esc(st.q || '')}">
      ${sel.length >= 2 ? mergeCard(st, sel, null, 'sel') : `<p class="muted small">Tick two or more exercises that are the same lift to merge them.</p>`}
      <div class="alllist">${all.map((e) => `<label class="allrow" data-name="${esc([e.name, ...(e.aliases || [])].join(' ').toLowerCase())}"><input type="checkbox" data-chg="nmsel" data-id="${e.id}" ${st.sel.includes(e.id) ? 'checked' : ''}>
        <span class="mname"><b>${esc(e.name)}</b><span class="muted small">${muscle(e)} ${stats(e)}${(e.aliases || []).length ? ` · aka ${esc(e.aliases.join(', '))}` : ''}</span></span></label>`).join('')}</div>`;
  }
  return `${sheetHead('Exercise names')}<div class="scroll form">${tabs}${body}</div>`;
}

A.nmtab = (d) => { top().tab = d.v; renderLayer(); };
A.nmkeep = (d) => { const st = top(); st.keep[d.k] = d.id; if (st.skip?.[d.k]) st.skip[d.k] = st.skip[d.k].filter((x) => x !== d.id); renderLayer(); };
A.nminc = (d) => { const st = top(); const s = new Set(st.skip[d.k] || []); d.checked ? s.delete(d.id) : s.add(d.id); st.skip[d.k] = [...s]; renderLayer(); };
A.nmsel = (d) => { const st = top(); st.sel = d.checked ? [...new Set([...st.sel, d.id])] : st.sel.filter((x) => x !== d.id); renderLayer(); };
function membersOf(st, k) { return k === 'sel' ? st.sel.map(ex).filter(Boolean) : k.split('|').map(ex).filter(Boolean); }
A.nmmerge = async (d) => {
  const st = top();
  const members = membersOf(st, d.k);
  const keep = ex(st.keep[d.k]);
  const skip = new Set(st.skip[d.k] || []);
  const from = members.filter((e) => e.id !== keep.id && !skip.has(e.id));
  if (!keep || !from.length) return;
  const n = from.reduce((a, e) => a + setsFor(e.id).length, 0);
  const shared = [...new Set(from.flatMap((e) => sharedSlots(e.id, keep.id)))];
  const warn = shared.length ? `<br><br><b class="warnline">These are separate exercises in ${esc(shared.join(', '))}.</b> Merging puts those slots on one exercise. If they're different lifts, cancel and tap Different lifts.` : '';
  if (!(await confirmBox(`Merge ${from.map((e) => `<b>${esc(e.name)}</b>`).join(', ')} into <b>${esc(keep.name)}</b>? ${n} logged set${n === 1 ? '' : 's'} move over; the old names become "also known as". You can undo it under Pairings.${warn}`, 'Merge', !!shared.length))) return;
  for (const e of from) await mergeExercises(ex(e.id), ex(keep.id), { ask: false, quiet: true });
  if (d.k === 'sel') st.sel = [];
  // anything left out of this group is a different lift from the kept one
  const left = members.filter((e) => skip.has(e.id) && ex(e.id));
  if (left.length) await S.put('exercises', { ...ex(keep.id), notSame: [...new Set([...(ex(keep.id).notSame || []), ...left.map((e) => e.id)])] });
  toast(`Merged ${from.length} into ${keep.name}`);
  renderLayer();
};
A.nmnot = async (d) => {
  const members = membersOf(top(), d.k);
  for (const a of members) {
    const cur = ex(a.id);
    await S.put('exercises', { ...cur, notSame: [...new Set([...(cur.notSame || []), ...members.filter((b) => b.id !== a.id).map((b) => b.id)])] });
  }
  toast('Marked as different lifts');
  renderLayer();
};
A.nmaliasdel = async (d) => {
  const e = ex(d.id);
  const a = e.aliases[Number(d.i)];
  if (!(await confirmBox(`Remove "${esc(a)}" as another name for <b>${esc(e.name)}</b>? Imports and programs using that name will no longer match it.`, 'Remove', true))) return;
  await S.put('exercises', { ...e, aliases: e.aliases.filter((_, i) => i !== Number(d.i)) });
  renderLayer();
};
A.nmaliasadd = async (d) => {
  const inp = document.querySelector(`[data-akfor="${d.id}"]`);
  const v = inp?.value.trim();
  if (!v) return;
  const e = ex(d.id);
  const clash = S.data.exercises.find((x) => x.id !== e.id && (x.name.toLowerCase() === v.toLowerCase() || (x.aliases || []).some((a) => a.toLowerCase() === v.toLowerCase())));
  if (clash) return toast(`"${v}" is already ${clash.name}. Merge them under Review or All exercises instead.`);
  await S.put('exercises', { ...e, aliases: [...new Set([...(e.aliases || []), v])] });
  renderLayer();
};
A.nmunmerge = async (d) => {
  const e = ex(d.id);
  const m = e.merged.find((x) => x.at === Number(d.at));
  if (!(await confirmBox(`Undo merging <b>${esc(m.ex.name)}</b> into <b>${esc(e.name)}</b>? ${esc(m.ex.name)} comes back with the ${m.sets.length} sets it brought; sets logged since stay with ${esc(e.name)}, and programs keep using ${esc(e.name)}.`, 'Undo merge', false))) return;
  const back = await unmergeExercise(e.id, m.at);
  toast(back ? `${back.name} restored` : 'Nothing to undo');
  renderLayer();
  render();
};
A.exnames = (d) => push({ type: 'exnames', tab: d?.tab || 'review' });

// AFS Lift UI: every import in one place (More → Import). Each says where what it brings in ends up.
import * as S from '../store.js';
import * as C from '../calc.js';
import { isNative } from '../native.js';
import { A } from './state.js';
import { push, sheetHead } from './core.js';

const count = (n, w) => `${C.num(n, 0)} ${w}${n === 1 ? '' : 's'}`;
export function sheetImports() {
  const row = (act, title, what, into, have = '') => `<button class="card listbtn" ${act}><b>${title}</b><span class="muted small">${what}</span><span class="small">Goes to ${into}</span>${have ? `<span class="impin small">${have}</span>` : ''}</button>`;
  const foods = S.data.foodlog.filter((e) => e.id.startsWith('mf-')), days = new Set(foods.map((e) => e.date)).size;
  const own = S.data.foods.filter((f) => f.id.startsWith('mf:') && f.kind !== 'saved').length;
  const from = (note) => S.data.records.filter((r) => r.measureId === 'bodyweight' && r.note === note).length;
  const cm = from('Cronometer'), hc = from('Health Connect'), scans = S.data.scans.length;
  const mf = [foods.length ? `${count(foods.length, 'food')} on ${count(days, 'day')}` : '', own ? `${own} in your Library` : ''].filter(Boolean).join(', ');
  return `${sheetHead('Import')}<div class="scroll">
    <h2>Food</h2>
    ${row('data-act="mfimport"', 'MacroFactor', 'Food history, custom foods and recipes', 'each day in Macros, and the Library tab when you log food', mf && `${mf} so far`)}
    <h2>Workouts</h2>
    ${row('data-act="open" data-sheet="import"', 'FitNotes', 'Workouts, routines, body weight and notes', 'your Calendar, Programs and Body tracker')}
    ${row('data-act="open" data-sheet="progimport"', 'A program', 'From a PDF or an AFS Lift program file', 'Programs')}
    <h2>Body</h2>
    ${row('data-act="wimport"', 'Cronometer', 'Weigh-ins and body fat', 'Body weight in the Body tracker, and your TDEE', cm && `${count(cm, 'weigh-in')} so far`)}
    ${isNative ? row(`data-act="${S.settings.hcWeight ? 'hcpull' : 'open'}" data-sheet="settings"`, 'Health Connect', S.settings.hcWeight ? 'Weigh-ins from the past year' : 'Weigh-ins. Connect it in Settings first', 'Body weight in the Body tracker, and your TDEE', hc && `${count(hc, 'weigh-in')} so far`) : ''}
    ${row('data-act="scannew"', 'Body scan', 'A DEXA or other body composition report', 'Scans in the Body tracker, and your protein and TDEE', scans && `${count(scans, 'scan')} so far`)}
    <h2>Everything</h2>
    ${row('data-act="open" data-sheet="export"', 'Backup', 'Restore from an AFS Lift backup', 'the whole app, replacing what\'s on this phone')}
  </div>`;
}
A.imports = () => push({ type: 'imports' });

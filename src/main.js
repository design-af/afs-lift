import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800.css';
import './style.css';
import { applyAccent } from './ui/theme.js';
import { backupIfDue, backupNow } from './backup.js';
import { assignMuscles } from './muscles.js';
import { applyStartPage, listenToWidgets, openFromWidget, scheduleWidgetUpdate, applyTaps, drainTaps, widgetData } from './ui/widget.js';
import { sheetPdfImport } from './ui/sheets-pdf.js';
import { isRunning, sheetWorkoutTime, workoutRec } from './ui/sheets-workout.js';
import { nowMin, tidyFoods } from './food.js';
import { restoreLive } from './ui/log.js';
import './ui/views.js';
import './ui/actions.js';
import './ui/cal-plan.js';
import './ui/actions-workout.js';
import './ui/events.js';
import * as Timer from './timer.js';
import * as C from './calc.js';
import { App } from '@capacitor/app';
import * as S from './store.js';
import { mendSaved, sortSaved } from './supps.js';
import { seedIfEmpty } from './seed.js';
import { isNative, onNotificationLog } from './native.js';
import { quickAction, quickLog } from './ui/actions-workout.js';
import { A, SHEETS, ui } from './ui/state.js';
import { $, esc, icon, modal, pop, render, renderLayer, toast, today } from './ui/core.js';
import { sheetExEdit, sheetExercise, sheetPicker } from './ui/sheets-exercise.js';
import { sheetPDay, sheetNeedMax, sheetAdjust, sheetMaxes, sheetProgEdit, sheetProgImport, sheetProgram } from './ui/sheets-program.js';
import { sheet1RM, sheetBody, sheetLibrary, sheetPlates } from './ui/sheets-tools.js';
import { sheetAbout, sheetDatePick, sheetImport, sheetNote, sheetSettings } from './ui/sheets-data.js';
import { sheetClub, sheetAllEx, sheetPhotoCompare, sheetReport, sheetStrength } from './ui/sheets-insights.js';
import { sheetBackfill, sheetCopy, sheetMovePlan, sheetProgDay, sheetCopyFrom, sheetProgTag } from './ui/sheets-copytag.js';
import { sheetNames } from './ui/sheets-names.js';
import { sheetMaxChart } from './ui/sheets-max.js';
import { sheetAnomalies } from './ui/anomalies.js';
import { sheetGvPick } from './ui/gv-ui.js';
import { sheetT3View } from './ui/t3-ui.js';
import { sheetFbSurvey, sheetFbReport } from './ui/sheets-feedback.js';
import { sheetWeekly } from './ui/weekly.js';
import { sheetRunReport } from './ui/runreport.js';
import { sheetProgress, sheetPRs, sheetBodyMap } from './ui/views.js';
import { sheetFoodAdd, sheetFoodEdit, sheetFoodItem, sheetFoodMove, sheetFoodPlate, sheetFoodTargets, sheetRecipe } from './ui/food.js';
import { sheetCaffeine, sheetFoodFill, sheetNutrients, sheetStaple, sheetStaples, sheetSupp, sheetSupps } from './ui/food-plan.js';
import { sheetFasting } from './ui/fasting.js';
import { sheetCheckin, sheetFoodProg, sheetProgSetup } from './ui/food-prog.js';
import { sheetLast7 } from './ui/food-week.js';
import { sheetScan, sheetScanPaste } from './ui/scans.js';
import { sheetWeightImport } from './ui/weights.js';
import { sheetMfImport } from './ui/macrofactor.js';
import { sheetRestore, sheetTransfer } from './ui/transfer.js';
import { sheetFoodAsk } from './ui/food-ask.js';
import { sheetReorder } from './ui/reorder.js';
import './ui/swipe.js';
import { sheetGenerate } from './ui/sheets-generate.js';

// every sheet, now that all modules are loaded
Object.assign(SHEETS, {
  gvpick: sheetGvPick,
  t3view: sheetT3View,
  fbsurvey: sheetFbSurvey,
  fbreport: sheetFbReport,
  weekly: sheetWeekly,
  runreport: sheetRunReport,
  prog: sheetProgress,
  foodadd: sheetFoodAdd,
  foodplate: sheetFoodPlate,
  fooditem: sheetFoodItem,
  foodedit: sheetFoodEdit,
  foodmove: sheetFoodMove,
  foodtargets: sheetFoodTargets,
  recipe: sheetRecipe,
  scan: sheetScan,
  scanpaste: sheetScanPaste,
  weightimport: sheetWeightImport,
  mfimport: sheetMfImport,
  transfer: sheetTransfer,
  restore: sheetRestore,
  npsetup: sheetProgSetup,
  foodprog: sheetFoodProg,
  npcheck: sheetCheckin,
  last7: sheetLast7,
  foodfill: sheetFoodFill,
  foodask: sheetFoodAsk,
  staples: sheetStaples,
  staple: sheetStaple,
  supps: sheetSupps,
  supp: sheetSupp,
  caffeine: sheetCaffeine,
  nutrients: sheetNutrients,
  fasting: sheetFasting,
  prs: sheetPRs,
  bodymap: sheetBodyMap,
  reorder: sheetReorder,
  maxchart: sheetMaxChart,
  anomalies: sheetAnomalies,
  exnames: sheetNames,
  copy: sheetCopy,
  moveplan: sheetMovePlan,
  pday: sheetPDay,
  progday: sheetProgDay,
  copyfrom: sheetCopyFrom,
  progtag: sheetProgTag,
  backfill: sheetBackfill,
  picker: sheetPicker,
  exercise: sheetExercise,
  exedit: sheetExEdit,
  program: sheetProgram,
  progedit: sheetProgEdit,
  body: sheetBody,
  plates: sheetPlates,
  onerm: sheet1RM,
  library: sheetLibrary,
  import: sheetImport,
  settings: sheetSettings,
  about: sheetAbout,
  note: sheetNote,
  datepick: sheetDatePick,
  progimport: sheetProgImport,
  maxes: sheetMaxes,
  adjust: sheetAdjust,
  report: sheetReport,
  photocmp: sheetPhotoCompare,
  strength: sheetStrength,
  club: sheetClub,
  allex: sheetAllEx,
  generate: sheetGenerate,
  needmax: sheetNeedMax,
  pdfimport: sheetPdfImport,
  wtime: sheetWorkoutTime,
});


// ---------------------------------------------------------------- timer bar
function renderTimer(st) {
  const bar = $('#timerbar');
  if (st.finished) {
    bar.hidden = false;
    bar.className = 'done';
    bar.innerHTML = `<span>Rest over. Go.</span><button class="icon sm" data-act="timerclose">${icon('x')}</button>`;
    setTimeout(() => { if (!Timer.state().running) bar.hidden = true; }, 4000);
    return;
  }
  if (!st.running) { bar.hidden = true; return; }
  bar.hidden = false;
  bar.className = '';
  const pct = st.total ? (st.left / st.total) * 100 : 0;
  bar.innerHTML = `<i style="width:${pct}%"></i><span>Rest <b>${C.fmtDuration(st.left)}</b></span>
    <button data-act="timeradj" data-d="-15">−15</button><button data-act="timeradj" data-d="15">+15</button><button data-act="timerstop">Stop</button>`;
}
A.timeradj = (d) => Timer.adjust(Number(d.d));
A.timerstop = () => Timer.stop();
A.timerclose = () => ($('#timerbar').hidden = true);

// ---------------------------------------------------------------- back button
App.addListener('backButton', () => {
  if (document.querySelector('.modal')) return modal.close?.();
  if (ui.stack.length) return A.back();
  if (ui.tab !== 'log') return A.tab({ tab: 'log' });
  App.minimizeApp();
}).catch(() => {});

App.addListener('appStateChange', ({ isActive }) => {
  if (!isActive) return scheduleWidgetUpdate();
  backupIfDue();
  newDay();
  restoreLive();
  drainTaps();
}).catch(() => {});

// A page left open overnight still shows yesterday as today, and what you log or start would land there.
let dayWas = today();
function newDay() {
  const was = dayWas, now = today();
  if (now === was) return;
  dayWas = now;
  // a workout that runs past midnight stays on the day it started
  if (!isRunning(workoutRec(was)) && (ui.date === was || (ui.tab === 'log' && !ui.stack.length))) ui.date = now;
  const open = ui.stack.find((s) => s.type === 'foodadd');
  if (open && !open.plan && !open.into && open.date === was) { open.date = now; open.min = nowMin(); }
  if (document.querySelector('.modal')) return;
  if (!ui.stack.length) render(); else if (open && ui.stack.at(-1) === open) renderLayer();
}
setInterval(() => { if (!document.hidden) newDay(); }, 20000);

// ---------------------------------------------------------------- boot
(async function boot() {
  try {
    await S.openStore();
    if (await S.resetIfAsked(import.meta.env.VITE_RESET_EPOCH)) setTimeout(() => toast('Fresh start: all data cleared'), 600);
    await seedIfEmpty();
    await mendSaved();
    await tidyFoods();
    await sortSaved();
  } catch (e) {
    document.body.innerHTML = `<p style="padding:24px;color:#fff">Storage failed to open: ${esc(e.message)}</p>`;
    return;
  }
  applyAccent();
  // the Home tab is new: open to it unless a start page was chosen on purpose
  if (!S.settings.homeTab) await S.saveSettings({ homeTab: true, ...(S.settings.startPage === 'log' ? { startPage: 'home' } : {}) });
  if (!S.settings.muscleModel && (S.data.sets.length || S.data.exercises.length)) {
    try { await backupNow('before-muscle-groups'); } catch {}
  }
  await assignMuscles().catch((e) => console.warn('muscles', e));
  applyStartPage();
  render();
  Timer.onTimer(renderTimer);
  restoreLive();
  setTimeout(() => backupIfDue(), 4000); // after the first screen is up
  if (!isNative) window.__afsQuick = { quickLog, quickAction, openFromWidget, applyTaps, widgetData }; // browser tests press the notification button through this
  listenToWidgets();
  onNotificationLog((id) => quickLog(id)); // "Log 200×6" pressed on a notification (now or while closed)
  if (isNative) document.body.classList.add('native');
})();

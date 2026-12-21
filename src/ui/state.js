// AFS Lift UI: state. Split from main.js; see src/main.js for boot.
import * as C from '../calc.js';
const today = () => C.isoDate(new Date());

export const ui = {
  tab: 'log',
  date: today(),
  month: today().slice(0, 7),
  stack: [],
  prog: { exId: null, metric: null, range: '6m' },
};
export const top = () => ui.stack[ui.stack.length - 1];
export const SHEETS = {};


// ---------------------------------------------------------------- actions
export const A = {};

// AFS Lift UI: ask Claude what to eat. Say what you feel like, or where you're eating (its name, or photos of the
// menu), and it comes back with meals that fit the day, to put on the plate. The question itself is in src/foodask.js.
import * as S from '../store.js';
import * as C from '../calc.js';
import * as F from '../food.js';
import * as L from '../foodplan.js';
import * as Q from '../foodask.js';
import { isNative } from '../native.js';
import { A, top, ui } from './state.js';
import { $, dateLabel, esc, icon, push, renderLayer, sheetHead, toast, today } from './core.js';
import { clockName, nextTime, plateNow, plateSwap, shrink, usePlate } from './food.js';
import { askFast, mayLog } from './fasting.js';

const r0 = (v) => C.num(v, 0);
const PICS = 5, SHARES = [[1, 'All of it'], [0.5, 'Half'], [0.33, 'A third']];
let kept = null; // what you were asking stays while you look elsewhere
// what's left once the plan and the plate count too, without the meal this page put there itself
const roomIn = (st) => L.remaining(st.date, plateNow().filter((x) => x.ask !== st.id));
const inStock = () => L.staples().filter((f) => !f.stock.out).map((f) => F.asFood(f));
const redraw = (st) => { if (top() === st) renderLayer(); };

A.foodask = (d) => {
  // from the logger it's for the day and time being logged there
  const from = top()?.type === 'foodadd' && top().date >= today() ? top() : null;
  const date = from ? from.date : ui.food.date < today() ? today() : ui.food.date, plan = from ? !!from.plan : date > today();
  usePlate(plan ? 'plan' : 'log');
  // the page you left, unless its meal is already logged or it's from hours ago
  const used = kept?.put != null && !plateNow().some((x) => x.ask === kept.id);
  if (!kept || used || kept.date !== date || Date.now() - kept.at > 3 * 36e5) kept = { type: 'foodask', id: S.uid(), kind: 'home', text: '', place: '', pics: [], rules: S.settings.foodRules || '', have: false, share: !plan && F.nowMin() >= 900 ? 1 : 0.5, change: '', repeat: null };
  Object.assign(kept, { at: Date.now(), date, plan, min: from ? from.min : plan ? nextTime(date) : F.nowMin(), ...(d?.kind ? { kind: d.kind } : {}) });
  push(kept);
};

function form(st) {
  const key = !!S.settings.apiKey, out = st.kind === 'out', rem = roomIn(st), stock = inStock();
  const seg = [['home', 'Make a meal'], ['out', 'At a restaurant']].map(([v, l]) => `<button class="${st.kind === v ? 'on' : ''}" data-act="askkind" data-v="${v}" aria-pressed="${st.kind === v}">${l}</button>`).join('');
  const file = (id, label, extra) => `<label class="filebtn">${icon('camera')}<span>${label}</span><input type="file" id="${id}" accept="image/*" ${extra} hidden></label>`;
  const where = `<label class="lab" for="fa-place">Restaurant</label><input id="fa-place" data-fin="ask" data-f="place" value="${esc(st.place)}" placeholder="Its name, and the town if it's local" autocomplete="off">
    <label class="lab">Photos of its menu, instead or as well</label>${st.pics.length ? `<div class="fapics">${st.pics.map((p, i) => `<button data-act="askunpic" data-i="${i}" aria-label="Remove photo ${i + 1}"><img src="data:image/jpeg;base64,${p}" alt="Menu photo ${i + 1}">${icon('x')}</button>`).join('')}</div>` : ''}
    ${st.pics.length < PICS ? `<div class="faadd">${file('ask-snap', st.pics.length ? 'Another photo' : 'Take a photo', 'capture="environment"')}${file('ask-pick', 'Choose photos', 'multiple')}</div>` : ''}`;
  const fit = rem?.kcal == null ? '<p class="muted small">You have no calorie target, so the meals won\'t be sized to your day.</p>'
    : rem.kcal < 100 ? `<p class="small fwarn">${rem.kcal < 1 ? 'Nothing' : `Only ${r0(rem.kcal)} kcal`} left ${st.date === today() ? 'today' : 'that day'}. Claude will look for the lightest version.</p>`
      : `<label class="lab">Use how much of what's left</label><div class="plseg faseg">${SHARES.map(([v, l]) => `<button class="${st.share === v ? 'on' : ''}" data-act="askshare" data-v="${v}" aria-pressed="${st.share === v}"><b>${r0(rem.kcal * v)}</b> kcal<small>${l}</small></button>`).join('')}</div>`;
  return `${sheetHead('Ask Claude')}<div class="scroll form">
    <div class="plseg faseg">${seg}</div>
    ${out ? where : ''}
    <label class="lab" for="fa-text">${out ? 'What are you in the mood for? (optional)' : 'What would you like to eat?'}</label><textarea id="fa-text" data-fin="ask" data-f="text" rows="${out ? 2 : 3}" placeholder="${out ? 'Something with steak, no fries' : 'Something warm with chicken, 15 minutes, no oven'}">${esc(st.text)}</textarea>
    ${!out && stock.length ? `<label class="check"><input type="checkbox" data-chg="askhave" ${st.have ? 'checked' : ''}> Use my staples (${stock.length} in)</label>` : ''}
    ${fit}
    <label class="lab" for="fa-rules">Always keep in mind (saved for next time)</label><input id="fa-rules" data-fin="ask" data-f="rules" value="${esc(st.rules)}" placeholder="e.g. no shellfish, I don't like olives" autocomplete="off">
    ${st.err ? `<p class="small fwarn">${esc(st.err)}</p>` : ''}
    <p class="muted small">${key ? `Sends this${out ? ', any photos' : ''} and what's left of your macros to Claude with your API key.${out ? ' With a name, it looks the restaurant up online.' : ''}` : 'Needs your <button class="link" data-act="open" data-sheet="settings" data-focus="claude">Claude API key</button>.'}</p>
    ${key || isNative ? '' : '<button class="wide" data-act="asksample">Show a sample answer</button>'}
    </div><div class="ffoot"><button class="primary" data-act="askgo" ${key && !st.busy ? '' : 'disabled'}>${st.busy ? busyText(st) : out ? 'What should I order?' : 'Suggest a meal'}</button></div>`;
}
const busyText = (st) => (st.kind === 'out' && st.place.trim() ? 'Looking up the restaurant…' : st.kind === 'out' && st.pics.length ? 'Reading the menu…' : 'Thinking of meals…');

const BASIS = { menu: 'calories from the menu, macros estimated', estimate: 'estimate', yours: 'from your staples' };
function answer(st) {
  const rem = roomIn(st), { options, note } = st.res;
  const card = (o, i) => {
    const gap = (k) => (rem?.[k] == null ? null : rem[k] - o.n[k]), dk = gap('kcal'), dp = gap('p');
    const say = dk == null ? '' : dk < -0.5 ? `<span class="fwarn">${r0(-dk)} kcal over</span>` : `Leaves ${r0(dk)} kcal${dp > 0.5 ? ` and ${r0(dp)} g protein to go` : ''}`;
    const on = st.put === i && plateNow().some((x) => x.ask === st.id);
    return `<div class="card ffill fask"><h3>${esc(o.title)}</h3><header><b>${r0(o.n.kcal)} kcal</b><span>${r0(o.n.p)} P · ${r0(o.n.c)} C · ${r0(o.n.f)} F</span></header>
      ${o.how ? `<p class="fahow">${esc(o.how)}</p>` : ''}
      ${o.items.map((e) => `<p><span>${esc(F.nameOf(e.food))}<small>${e.u === 'serving' && e.qty === 1 ? '' : `${esc(F.amountText(e))} · `}${e.src ? `published on <a href="${esc(e.src.url)}" target="_blank" rel="noopener noreferrer">${esc(e.src.host)}</a>` : BASIS[e.basis]}</small></span><b>${r0(F.nutrition(e).kcal)}</b></p>`).join('')}
      <footer><span class="muted small">${say}</span><button class="${on ? '' : 'primary'}" data-act="askuse" data-i="${i}">${on ? 'On your plate' : 'Pick this'}</button></footer></div>`;
  };
  const guess = options.some((o) => o.items.some((e) => ['estimate', 'menu'].includes(e.basis)));
  return `${sheetHead(esc(st.res.where || 'Ideas'), '<button class="chip ghost" data-act="askagain">Start over</button>')}<div class="scroll form">
    ${st.res.sample ? '<p class="muted small">A made-up answer, to show how it looks. On your phone Claude answers.</p>' : ''}${note ? `<p class="small fwarn">${esc(note)}</p>` : ''}
    ${options.map(card).join('')}
    ${guess ? '<p class="muted small">Estimates can be well off, restaurant food most of all. You can change any amount on your plate before logging.</p>' : ''}
    ${st.err ? `<p class="small fwarn">${esc(st.err)}</p>` : ''}
    ${st.res.sample ? '' : `<label class="lab" for="fa-change">Not quite?</label><div class="frowin"><input id="fa-change" data-fin="ask" data-f="change" value="${esc(st.change)}" placeholder="No fish, more protein…" autocomplete="off"><button data-act="askmore" ${st.busy ? 'disabled' : ''}>${st.busy ? 'Asking…' : 'Ask again'}</button></div>`}
    </div>`;
}
export const sheetFoodAsk = (st) => (st.res ? answer(st) : form(st));

A.askkind = (d) => { const st = top(); st.kind = d.v; st.err = ''; renderLayer(); };
A.askshare = (d) => { top().share = Number(d.v); renderLayer(); };
A.askhave = (d) => { top().have = d.checked; };
A.askunpic = (d) => { top().pics.splice(d.i, 1); renderLayer(); };
A.askagain = () => { const st = top(); Object.assign(st, { res: null, err: '', change: '', text: '', place: '', pics: [], run: null, busy: false }); renderLayer(); };
const packed = (st, more) => ({ kind: st.kind, text: st.text.trim(), place: st.place.trim(), pics: st.pics, rules: st.rules.trim(), budget: Q.budget(roomIn(st), st.share), clock: `${clockName(st.min)}${st.date === today() ? '' : ` on ${dateLabel(st.date)}`}`, staples: st.kind === 'home' && st.have ? inStock() : [], ...more });
async function run(st, more = {}) {
  const id = (st.run = {}); // starting over drops an answer still on its way
  st.busy = true; st.err = ''; renderLayer();
  if (st.rules.trim() !== (S.settings.foodRules || '')) await S.saveSettings({ foodRules: st.rules.trim() });
  let res, err = '';
  try { res = await Q.suggest(packed(st, more)); } catch (e) { err = navigator.onLine === false ? 'You\'re offline. Asking Claude needs a connection.' : e.message || String(e); }
  if (st.run !== id) return;
  st.busy = false; st.err = err;
  if (res) { st.res = res; st.change = ''; st.put = null; st.at = Date.now(); }
  redraw(st);
  if (res && top() === st) $('#layer .scroll')?.scrollTo(0, 0);
  else if (res && !ui.stack.includes(st)) toast('Claude has a meal for you, in Ask Claude');
}
A.askgo = () => {
  const st = top();
  if (st.kind === 'home' && !st.text.trim() && !st.have) return toast('Say what you\'d like first');
  if (st.kind === 'out' && !st.place.trim() && !st.pics.length) return toast('Name the restaurant or add its menu');
  return run(st);
};
A.askmore = () => { const st = top(); return run(st, { before: st.res.options.map((o) => `${o.title} (${o.items.map((e) => e.food.name).join(', ')})`), change: st.change.trim() }); };
A.asksample = () => { const st = top(); st.res = { ...Q.sample(packed(st)), sample: true, note: '' }; renderLayer(); };
// picking another option swaps it for the one picked before; whatever else is on the plate stays
A.askuse = async (d) => {
  const st = top(), o = st.res.options[d.i];
  if (st.date < today()) st.date = today(); // left open past midnight
  if (!st.plan && !mayLog() && !(await askFast())) return;
  if (!(st.put === Number(d.i) && plateNow().some((x) => x.ask === st.id))) plateSwap(st.id, o.items);
  st.put = Number(d.i);
  if (!st.plan) st.min = F.nowMin();
  A.foodplate();
};
document.addEventListener('input', (ev) => { const el = ev.target; if (el.dataset?.fin === 'ask' && top()?.type === 'foodask') top()[el.dataset.f] = el.value; });
document.addEventListener('change', async (ev) => {
  const el = ev.target, st = top();
  if (!['ask-snap', 'ask-pick'].includes(el.id) || !el.files?.length || st?.type !== 'foodask') return;
  const files = [...el.files].slice(0, PICS - st.pics.length);
  st.err = files.length < el.files.length ? `Up to ${PICS} photos at a time. The first ones were added.` : '';
  // sharp enough for a menu's small print
  for (const f of files) { try { st.pics.push(await shrink(f, 2000)); } catch (e) { st.err = e.message; } }
  redraw(st);
});

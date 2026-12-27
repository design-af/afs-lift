// AFS Lift: what a picked file is, worked out from what's in it and never from its name.
// To read a new kind of file: add a line here that recognizes it, and what opens it in OPEN (src/ui/transfer.js).
import { parseCSV } from './calc.js';

const cols = (...need) => (f) => need.every((k) => (Array.isArray(k) ? k : [k]).some((x) => f.head.includes(x)));
export const SOURCES = [
  { id: 'app', is: (f) => f.json?.app === 'afs-lift' },
  { id: 'program', is: (f) => f.json?.format === 'afs-lift-program' },
  { id: 'scan', is: (f) => f.json?.format === 'afs-lift-scan' },
  { id: 'pdf', is: (f) => f.magic.startsWith('%PDF') },
  { id: 'workouts', is: (f) => f.magic.startsWith('SQLite format 3') }, // a FitNotes backup
  { id: 'foodlog', is: cols('date', 'food name', 'serving qty') }, // MacroFactor's food log
  { id: 'foods', is: (f) => f.magic.startsWith('PK') }, // MacroFactor's custom foods, a spreadsheet
  { id: 'weights', is: cols(['day', 'date'], 'metric', 'unit', 'amount') }, // Cronometer's biometrics
  { id: 'workouts', is: cols('date', 'exercise') }, // a workout list, from FitNotes or from here
];

// → { id, file, buf, text, json, head, magic }. Throws when it's nothing the app knows.
export async function identify(file) {
  const buf = await file.arrayBuffer(), f = { file, buf, magic: String.fromCharCode(...new Uint8Array(buf, 0, Math.min(16, buf.byteLength))), text: '', json: null, head: [] };
  if (!buf.byteLength) throw new Error('That file is empty.');
  if (!/^(%PDF|SQLite format 3|PK)/.test(f.magic)) {
    f.text = new TextDecoder().decode(buf).replace(/^\uFEFF/, '');
    if (/^\s*\{/.test(f.text)) {
      try { f.json = JSON.parse(f.text); } catch { throw new Error('That file is damaged or was cut short. Export it again.'); }
    } else f.head = (parseCSV(f.text.trimStart().split(/\r?\n/, 1)[0])[0] || []).map((h) => h.trim().toLowerCase());
  }
  const hit = SOURCES.find((s) => s.is(f));
  if (!hit) throw new Error('AFS Lift doesn\'t know this kind of file. It reads its own exports, training programs, and exports from FitNotes, MacroFactor and Cronometer.');
  return { ...f, id: hit.id };
}

// AFS Lift UI: import a program from a PDF with Claude (uses your Claude API key from Settings).
// The PDF goes straight from the phone to Anthropic's API; Claude writes the program in the compact
// form (one template week + what changes), which the app expands and shows for review before importing.
import * as S from '../store.js';
import formatDoc from '../../docs/program-format.md?raw';
import { expandCompact } from '../programImport.js';
import { A, top, ui } from './state.js';
import { esc, push, renderLayer, sheetHead, toast } from './core.js';

const MAX_BYTES = 22 * 1024 * 1024; // base64 grows ~4/3; the API takes up to 32 MB per request
const MAX_PAGES = 100;

export function sheetPdfImport(st) {
  const key = !!S.settings.apiKey;
  const f = st.pdf;
  const busy = st.phase === 'reading';
  return `${sheetHead('Program from a PDF')}
    <div class="scroll form">
      ${key ? '' : `<div class="card bad"><p>Add your <button class="link" data-act="open" data-sheet="settings" data-focus="claude">Claude API key</button> first.</p></div>`}
      <p class="muted small">Claude reads the program's pages and writes an AFS Lift program file you can check before importing. The PDF is sent from this phone to Anthropic's API with your key; nothing else is shared.</p>
      <label class="filebtn ${f ? '' : 'primary'}">${f ? 'Choose a different PDF' : 'Choose a PDF'}<input type="file" id="pdf-file" accept="application/pdf,.pdf" hidden ${busy ? 'disabled' : ''}></label>
      ${f ? `<div class="card"><b>${esc(f.name)}</b><p class="muted small">${f.pages} pages · ${(f.size / 1048576).toFixed(1)} MB</p>
        <label class="lab" for="pdf-from">Pages with the program (weeks, days, sets and reps)</label>
        <div class="row2"><input id="pdf-from" inputmode="numeric" value="${st.from || 1}" aria-label="From page"><input id="pdf-to" inputmode="numeric" value="${st.to || f.pages}" aria-label="To page"></div>
        <p class="muted small">Up to ${MAX_PAGES} pages and about ${MAX_BYTES / 1048576} MB at a time. Leave out intro chapters and exercise descriptions to keep it quick.</p>
        <label class="lab" for="pdf-hint">Anything Claude should know (optional)</label>
        <input id="pdf-hint" value="${esc(st.hint || '')}" placeholder="e.g. use the 4x/week version; I train in lb">
        <button class="primary wide" data-act="pdfgo" ${!key || busy ? 'disabled' : ''}>${busy ? 'Reading…' : 'Convert with Claude'}</button></div>` : ''}
      ${st.phase ? `<p class="small" id="pdf-status">${esc(st.status || '')}</p>` : ''}
      ${st.err ? `<div class="card bad"><p>${esc(st.err)}</p></div>` : ''}
    </div>`;
}

async function loadPdfLib() { return (await import('pdf-lib')).PDFDocument; }

export async function pickPdf(file, st = top()) {
  st.err = ''; st.phase = ''; st.status = '';
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const PDFDocument = await loadPdfLib();
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    st.pdf = { name: file.name, size: bytes.length, pages: doc.getPageCount() };
    st.bytes = bytes; st.from = 1; st.to = Math.min(doc.getPageCount(), MAX_PAGES);
  } catch (e) { st.err = `That PDF couldn't be opened: ${e.message || e}`; }
  if (ui.stack.includes(st)) renderLayer();
}

async function pagesToSend(st) {
  const from = Math.max(1, parseInt(document.getElementById('pdf-from')?.value, 10) || 1);
  const to = Math.min(st.pdf.pages, parseInt(document.getElementById('pdf-to')?.value, 10) || st.pdf.pages);
  st.from = from; st.to = to; st.hint = document.getElementById('pdf-hint')?.value || '';
  if (to < from) throw new Error('The last page is before the first.');
  if (to - from + 1 > MAX_PAGES) throw new Error(`That's ${to - from + 1} pages; send at most ${MAX_PAGES} at a time.`);
  let bytes = st.bytes;
  if (from !== 1 || to !== st.pdf.pages) {
    const PDFDocument = await loadPdfLib();
    const src = await PDFDocument.load(st.bytes, { ignoreEncryption: true });
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i));
    pages.forEach((p) => out.addPage(p));
    bytes = await out.save();
  }
  if (bytes.length > MAX_BYTES) throw new Error(`Those pages are ${(bytes.length / 1048576).toFixed(1)} MB; pick fewer pages (about ${MAX_BYTES / 1048576} MB at most).`);
  return bytes;
}
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function instructions() {
  return `You convert a training program PDF into an AFS Lift program file for the person's own use in their workout log.

The full file format follows between <format> tags. Write it in the COMPACT form described after it, not week by week.

<format>
${formatDoc}
</format>

COMPACT FORM (required; a full week-by-week file is too long):
{
  "format": "afs-lift-program", "version": 1, "compact": true,
  "program": { "name", "author", "source", "notes", "weeks", "deload_weeks", "phases" },
  "days": [{ "key", "name" }],
  "exercises": [ ... optional ... ],
  "template": [{ "day": "<day key>", "items": [ITEM, ...] }],      // the most common week, usually week 1
  "changes": [                                                     // only what differs from the template
    { "weeks": [2, 3] or "from": 4, "to": 6, "day": "<key>", "slot": "<slot>", "block": "<block key>", "set": { BLOCK fields that change } },
    { "weeks": [...], "day": "<key>", "slot": "<slot>", "item": { ITEM fields that change, e.g. "exercise" } },
    { "weeks": [...], "day": "<key>", "slot": "<slot>", "remove": true },
    { "weeks": [...], "day": "<key>", "add": ITEM, "after": "<slot>" },
    { "weeks": [...], "deload": true, "day": "<any day key>" }
  ]
}

Rules:
- Every week of the program must come out right after the changes are applied. Prefer "from"/"to" ranges.
- Slots: "<day>-01", "<day>-02"… in the order the PDF lists them; keep a slot when an exercise is swapped in a later week.
- Use the PDF's exercise names, tidied (e.g. "DB" → "Dumbbell"). Reuse these names from the person's library when they are the same exercise: ${S.data.exercises.map((e) => e.name).slice(0, 300).join(', ')}.
- notes fields: at most one short sentence each, in your own words (a cue or a rule like "pause 1 s at the bottom"). Do not copy the PDF's text or explanations.
- Output ONLY the JSON object, no prose, no code fences.`;
}

export async function convertPdf() {
  const st = top();
  st.err = '';
  let bytes;
  try { bytes = await pagesToSend(st); } catch (e) { st.err = e.message; return renderLayer(); }
  st.phase = 'reading'; st.status = 'Sending the pages to Claude…';
  renderLayer();
  let text = '';
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': S.settings.apiKey.trim(), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({
        model: S.settings.model || 'claude-sonnet-5-5', max_tokens: 32000, stream: true,
        system: instructions(),
        messages: [{ role: 'user', content: [
          { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64(bytes) } },
          { type: 'text', text: `Convert this program (pages ${st.from}–${st.to} of ${st.pdf.name}).${st.hint ? ` Note from me: ${st.hint}` : ''}` },
        ] }],
      }),
    });
    if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error?.message || `Claude API error ${res.status}`); }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '', shown = 0, stop = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        let ev; try { ev = JSON.parse(line.slice(5)); } catch { continue; }
        if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') text += ev.delta.text;
        if (ev.type === 'message_delta' && ev.delta?.stop_reason) stop = ev.delta.stop_reason;
        if (ev.type === 'error') throw new Error(ev.error?.message || 'Claude stopped with an error');
      }
      if (text.length - shown > 800) {
        shown = text.length;
        const el = document.getElementById('pdf-status');
        if (el) el.textContent = `Claude is writing the program… ${text.length.toLocaleString()} characters so far`;
      }
    }
    if (stop === 'max_tokens') throw new Error('The program was too long for one reply. Try fewer pages, e.g. one phase at a time.');
    const a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a < 0 || b < a) throw new Error("Claude's reply didn't contain a program file.");
    const doc = expandCompact(JSON.parse(text.slice(a, b + 1)));
    // review it on the normal import screen
    st.phase = ''; st.status = '';
    push({ type: 'progimport', doc, err: '', fromPdf: st.pdf.name });
    toast('Program ready to review');
  } catch (e) {
    st.phase = ''; st.status = '';
    st.err = `${e.message || e}`;
    renderLayer();
  }
}

A.pdfgo = () => convertPdf();
A.openpdfimport = () => push({ type: 'pdfimport' });

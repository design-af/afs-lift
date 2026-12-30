// AFS Lift: one question to Claude, answered through a tool, with your API key.
import * as S from './store.js';

// A reply that arrives in pieces, put back together. `on.step(kind, text)` hears what it's doing as it happens
// (start, search, found, answer) and `on.heard()` every sign of life, so a page can show it isn't stuck.
export async function readStream(res, on) {
  const reader = res.body.getReader(), dec = new TextDecoder(), msg = { content: [] }, json = {};
  let buf = '', whole = false;
  const take = (ev) => {
    const b = msg.content[ev.index], d = ev.delta;
    if (ev.type === 'message_start') { msg.id = ev.message?.id; on.step?.('start'); }
    else if (ev.type === 'content_block_start') {
      const c = (msg.content[ev.index] = structuredClone(ev.content_block));
      if (c.type === 'tool_use') on.step?.('answer');
      if (c.type === 'web_search_tool_result') on.step?.('found');
    } else if (ev.type === 'content_block_delta' && b) {
      if (d.type === 'text_delta') b.text = (b.text || '') + d.text;
      else if (d.type === 'input_json_delta') json[ev.index] = (json[ev.index] || '') + d.partial_json;
      else if (d.type === 'thinking_delta') b.thinking = (b.thinking || '') + d.thinking;
      else if (d.type === 'signature_delta') b.signature = (b.signature || '') + d.signature;
      else if (d.type === 'citations_delta') b.citations = [...(b.citations || []), d.citation];
    } else if (ev.type === 'content_block_stop' && b && json[ev.index]) {
      // one cut off by the length limit doesn't parse; the stop reason says so
      try { b.input = JSON.parse(json[ev.index]); } catch { b.input = null; }
      if (b.type === 'server_tool_use' && b.name === 'web_search') on.step?.('search', b.input?.query);
    } else if (ev.type === 'message_delta') { if (d?.stop_reason) msg.stop_reason = d.stop_reason; }
    else if (ev.type === 'message_stop') whole = true;
    else if (ev.type === 'error') throw new Error(ev.error?.message || 'The answer stopped with an error.');
  };
  for (;;) {
    const { value, done } = await reader.read();
    on.heard?.();
    buf += done ? `${dec.decode()}\n` : dec.decode(value, { stream: true });
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (line.startsWith('data:')) take(JSON.parse(line.slice(5)));
    }
    if (done) break;
  }
  if (!whole) throw new Error('The connection dropped before the answer was finished. Try again.');
  msg.content = msg.content.filter(Boolean);
  return msg;
}

async function send(body, on) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': S.settings.apiKey.trim(), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify(on ? { ...body, stream: true } : body), signal: on?.signal,
  });
  const j = on && res.ok && /event-stream/.test(res.headers.get('content-type') || '') ? await readStream(res, on) : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error?.message || `Claude API returned ${res.status}`);
  if (j.stop_reason === 'max_tokens') throw new Error('Claude\'s answer was cut off. Try again with less.');
  if (j.stop_reason === 'refusal') throw new Error('Claude turned this one down. Try wording it another way.');
  return j;
}

// Current models refuse a forced tool choice, so the question itself says to answer with the tool.
export async function askClaude(tool, content, max = 16000, on = null) {
  return (await ask(tool, content, max, [], on)).input;
}
// The same, with a few web searches first: → { input, urls }, the pages the searches really returned.
// Called directly rather than from code, so every model that can search takes it.
export const askWeb = (tool, content, on = null, searches = 4) => ask(tool, content, 16000, [{ type: 'web_search_20260318', name: 'web_search', max_uses: searches, allowed_callers: ['direct'] }], on);

async function ask(tool, content, max, more = [], on = null) {
  const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : content;
  const say = `${more.length ? 'Answer' : 'Answer only'} by calling the ${tool.name} tool, once, with everything in it.`;
  const messages = [{ role: 'user', content: [...parts, { type: 'text', text: say }] }], urls = [];
  let nudged = false;
  for (let i = 0; i < 6; i++) {
    const j = await send({ model: S.settings.model || 'claude-sonnet-5-5', max_tokens: max, tools: [...more, tool], messages }, on);
    for (const c of j.content || []) if (c.type === 'web_search_tool_result' && Array.isArray(c.content)) urls.push(...c.content.map((x) => x.url).filter(Boolean));
    const input = (j.content || []).find((c) => c.type === 'tool_use' && c.name === tool.name)?.input;
    // with searches, a long turn can pause (send it back as it is to go on) or end in words instead of the tool (ask once more)
    if (input || !more.length || (j.stop_reason !== 'pause_turn' && nudged)) return { input: input || null, urls };
    messages.push({ role: 'assistant', content: j.content });
    if (j.stop_reason !== 'pause_turn') { nudged = true; messages.push({ role: 'user', content: say }); }
  }
  return { input: null, urls };
}

// AFS Lift: one question to Claude, answered through a tool, with your API key.
import * as S from './store.js';

async function send(body) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': S.settings.apiKey.trim(), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error?.message || `Claude API returned ${res.status}`);
  if (j.stop_reason === 'max_tokens') throw new Error('Claude\'s answer was cut off. Try again with less.');
  if (j.stop_reason === 'refusal') throw new Error('Claude turned this one down. Try wording it another way.');
  return j;
}

// Current models refuse a forced tool choice, so the question itself says to answer with the tool.
export async function askClaude(tool, content, max = 16000) {
  return (await ask(tool, content, max)).input;
}
// The same, with a few web searches first: → { input, urls }, the pages the searches really returned.
// Called directly rather than from code, so every model that can search takes it.
export const askWeb = (tool, content, searches = 4) => ask(tool, content, 16000, [{ type: 'web_search_20260318', name: 'web_search', max_uses: searches, allowed_callers: ['direct'] }]);

async function ask(tool, content, max, more = []) {
  const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : content;
  const say = `${more.length ? 'Answer' : 'Answer only'} by calling the ${tool.name} tool, once, with everything in it.`;
  const messages = [{ role: 'user', content: [...parts, { type: 'text', text: say }] }], urls = [];
  let nudged = false;
  for (let i = 0; i < 6; i++) {
    const j = await send({ model: S.settings.model || 'claude-sonnet-5-5', max_tokens: max, tools: [...more, tool], messages });
    for (const c of j.content || []) if (c.type === 'web_search_tool_result' && Array.isArray(c.content)) urls.push(...c.content.map((x) => x.url).filter(Boolean));
    const input = (j.content || []).find((c) => c.type === 'tool_use' && c.name === tool.name)?.input;
    // with searches, a long turn can pause (send it back as it is to go on) or end in words instead of the tool (ask once more)
    if (input || !more.length || (j.stop_reason !== 'pause_turn' && nudged)) return { input: input || null, urls };
    messages.push({ role: 'assistant', content: j.content });
    if (j.stop_reason !== 'pause_turn') { nudged = true; messages.push({ role: 'user', content: say }); }
  }
  return { input: null, urls };
}

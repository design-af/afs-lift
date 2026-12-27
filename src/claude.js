// AFS Lift: one question to Claude, answered through a tool, with your API key.
import * as S from './store.js';

// Current models refuse a forced tool choice, so the question itself says to answer with the tool.
export async function askClaude(tool, content, max = 16000) {
  const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : content;
  const model = S.settings.model || 'claude-sonnet-5-5';
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': S.settings.apiKey.trim(), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model, max_tokens: max, tools: [tool], messages: [{ role: 'user', content: [...parts, { type: 'text', text: `Answer only by calling the ${tool.name} tool, once, with everything in it.` }] }] }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error?.message || `Claude API returned ${res.status}`);
  if (j.stop_reason === 'max_tokens') throw new Error('Claude\'s answer was cut off. Try again with less.');
  return (j.content || []).find((c) => c.type === 'tool_use' && c.name === tool.name)?.input || null;
}

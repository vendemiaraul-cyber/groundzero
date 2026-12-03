// Ground Zero on Cloudflare Workers.
// Static assets (the game in public/) are served directly. This script only runs for /api/*:
//   GET  /api/health  -> tells the game this site has a built-in LLM
//   POST /api/llm     -> the LLM Bot's brain: OpenAI-style chat in, OpenAI-style chat out, answered by gpt-oss-120b

const MODEL = '@cf/openai/gpt-oss-120b';
const MAX_BODY = 16_000;       // bytes; the game's prompt is about 2-3 KB
const MAX_PART = 8_000;        // characters per message
const MAX_TOKENS = 1200;       // cap on the answer, including the tokens gpt-oss spends reasoning

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/health') return json({ ok: true, provider: 'cloudflare-workers-ai', model: MODEL });
    if (url.pathname === '/api/llm') return handleLLM(request, env, url);
    if (url.pathname.startsWith('/api/')) return json({ error: 'not found' }, 404);
    return env.ASSETS.fetch(request);
  },
};

async function handleLLM(request, env, url) {
  if (request.method !== 'POST') return json({ error: 'use POST' }, 405, { allow: 'POST' });

  // Only the game on this site may use the endpoint, so nobody else spends this account's Workers AI budget.
  const origin = request.headers.get('origin');
  const allowed = new Set([url.origin, ...String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)]);
  if (!origin || !allowed.has(origin)) return json({ error: 'forbidden origin' }, 403);

  // A per-visitor limit (per Cloudflare location). The game asks at most every couple of seconds.
  if (env.LLM_LIMIT) {
    const key = request.headers.get('cf-connecting-ip') || 'anon';
    const { success } = await env.LLM_LIMIT.limit({ key });
    if (!success) return json({ error: 'slow down: too many LLM requests' }, 429, { 'retry-after': '10' });
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: 'request too large' }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: 'invalid JSON' }, 400); }

  const msgs = Array.isArray(body?.messages) ? body.messages : [];
  const clean = s => String(s ?? '').replace(/\/no_think/g, '').slice(0, MAX_PART).trim();
  const system = clean(msgs.filter(m => m && m.role === 'system').map(m => m.content).join('\n'));
  const user = clean(msgs.filter(m => m && m.role === 'user').map(m => m.content).pop());
  if (!user) return json({ error: 'no user message' }, 400);
  const maxTokens = Math.max(64, Math.min(MAX_TOKENS, Number(body.max_tokens) || 400));
  // medium by default: the bot should actually think; the game can ask for low or high
  const effort = ['low', 'medium', 'high'].includes(body.reasoning_effort) ? body.reasoning_effort : 'medium';

  let text = '', lastErr = null;
  // gpt-oss on the binding speaks the Responses API.
  try {
    const r = await env.AI.run(MODEL, { instructions: system || undefined, input: user, reasoning: { effort }, max_output_tokens: maxTokens });
    text = textOf(r);
  } catch (e) { lastErr = e; }
  // Fallback: the Chat Completions shape, which the binding also accepts for gpt-oss.
  if (!text) {
    try {
      const messages = system ? [{ role: 'system', content: system }, { role: 'user', content: user }] : [{ role: 'user', content: user }];
      const r = await env.AI.run(MODEL, { messages, max_tokens: maxTokens });
      text = textOf(r);
    } catch (e) { lastErr = e; }
  }
  if (!text) return json({ error: 'the model gave no answer' + (lastErr ? ': ' + String(lastErr.message || lastErr).slice(0, 200) : '') }, 502);

  return json({
    id: 'gz-' + crypto.randomUUID(),
    object: 'chat.completion',
    model: MODEL,
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
  });
}

// Pull the answer text out of whichever response shape the model returned.
export function textOf(r) {
  if (!r) return '';
  if (typeof r === 'string') return r;
  if (typeof r.output_text === 'string' && r.output_text) return r.output_text;
  if (typeof r.response === 'string' && r.response) return r.response;
  const ch = r.choices && r.choices[0];
  if (ch) {
    if (ch.message && typeof ch.message.content === 'string') return ch.message.content;
    if (typeof ch.text === 'string') return ch.text;
  }
  if (Array.isArray(r.output)) {
    return r.output
      .filter(o => o && o.type === 'message')
      .flatMap(o => Array.isArray(o.content) ? o.content : [])
      .filter(c => c && typeof c.text === 'string' && c.type !== 'reasoning_text')
      .map(c => c.text).join('');
  }
  if (r.result) return textOf(r.result);
  return '';
}

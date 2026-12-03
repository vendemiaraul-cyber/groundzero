// Runs the Worker in Node with a fake Workers AI binding and fake static assets.
// Usage: node test/worker.test.js
import worker, { textOf } from '../src/worker.js';

let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

const responsesShape = text => ({ id: 'resp_1', object: 'response', output: [
  { type: 'reasoning', content: [{ type: 'reasoning_text', text: 'thinking about it' }] },
  { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] },
] });
const calls = [];
const makeEnv = (impl, limitOk = true) => ({
  AI: { run: async (model, input) => { calls.push({ model, input }); return impl(input); } },
  ASSETS: { fetch: async req => new Response('<!doctype html>game', { headers: { 'content-type': 'text/html' } }) },
  LLM_LIMIT: { limit: async () => ({ success: limitOk }) },
});
const post = (body, origin = 'https://gz.example.workers.dev') => new Request('https://gz.example.workers.dev/api/llm', {
  method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: typeof body === 'string' ? body : JSON.stringify(body),
});
const gameBody = { messages: [{ role: 'system', content: 'You are the brain of LLM Bot.' }, { role: 'user', content: 'YOU: hp 100\nChoose your next action.\n/no_think' }], temperature: 0.8, max_tokens: 400 };

// health
let r = await worker.fetch(new Request('https://gz.example.workers.dev/api/health'), makeEnv(() => ({})));
let j = await r.json();
ok(r.status === 200 && j.ok === true && j.model === '@cf/openai/gpt-oss-120b', 'GET /api/health reports gpt-oss-120b');

// a normal LLM Bot request (Responses API shape back)
calls.length = 0;
r = await worker.fetch(post(gameBody), makeEnv(() => responsesShape('{"action":"spawn","what":"minigun","thought":"need firepower"}')));
j = await r.json();
ok(r.status === 200 && j.choices[0].message.content.includes('"minigun"'), 'POST /api/llm returns the model answer in chat-completions shape');
ok(calls[0].model === '@cf/openai/gpt-oss-120b' && calls[0].input.instructions.includes('LLM Bot') && !calls[0].input.input.includes('/no_think') && calls[0].input.reasoning.effort === 'medium', 'sends instructions + input with medium reasoning by default, strips /no_think');
calls.length = 0;
await worker.fetch(post({ ...gameBody, reasoning_effort: 'high' }), makeEnv(() => responsesShape('{}')));
ok(calls[0].input.reasoning.effort === 'high', 'the game can ask for a reasoning effort');

// fallback to the messages shape when the Responses call fails
calls.length = 0;
r = await worker.fetch(post(gameBody), makeEnv(input => { if (input.input) throw new Error('schema'); return { choices: [{ message: { content: '{"action":"fight"}' } }] }; }));
j = await r.json();
ok(r.status === 200 && j.choices[0].message.content === '{"action":"fight"}' && calls.length === 2 && Array.isArray(calls[1].input.messages), 'falls back to the messages format');

// protections
r = await worker.fetch(post(gameBody, 'https://evil.example'), makeEnv(() => responsesShape('x')));
ok(r.status === 403, 'rejects other origins (403)');
r = await worker.fetch(post(gameBody, null), makeEnv(() => responsesShape('x')));
ok(r.status === 403, 'rejects requests with no Origin (403)');
r = await worker.fetch(post(gameBody), makeEnv(() => responsesShape('x'), false));
ok(r.status === 429, 'rate limited (429)');
r = await worker.fetch(post('x'.repeat(20000)), makeEnv(() => responsesShape('x')));
ok(r.status === 413, 'rejects huge bodies (413)');
r = await worker.fetch(new Request('https://gz.example.workers.dev/api/llm'), makeEnv(() => responsesShape('x')));
ok(r.status === 405, 'GET /api/llm is 405');
r = await worker.fetch(post(gameBody), makeEnv(() => ({ output: [] })));
ok(r.status === 502, 'empty model answer gives 502 (the game falls back to its local brain)');

// assets pass-through
r = await worker.fetch(new Request('https://gz.example.workers.dev/'), makeEnv(() => ({})));
ok((await r.text()).includes('game'), 'non-API paths are served from static assets');

ok(textOf({ response: 'a' }) === 'a' && textOf({ output_text: 'b' }) === 'b' && textOf({ result: { response: 'c' } }) === 'c', 'textOf handles the other response shapes');

console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);

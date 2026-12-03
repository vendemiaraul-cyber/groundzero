# groundzero

A Melon Playground copy with more features (still working on it). The whole game is one HTML file, hosted on Cloudflare Workers. The **LLM Bot** thinks with **gpt-oss-120b** on Workers AI, so it works on the site with no setup.

## How it fits together

```
public/index.html   the whole game (static asset, served directly)
src/worker.js       runs only for /api/*
  GET  /api/health  tells the game this site has a built-in LLM
  POST /api/llm     the LLM Bot's brain: OpenAI-style chat in -> @cf/openai/gpt-oss-120b -> OpenAI-style chat out
wrangler.jsonc      assets + Workers AI binding (AI) + a rate limiter (LLM_LIMIT)
test/worker.test.js the Worker with a fake Workers AI binding
```

When the game loads from this site, it checks `/api/health` and points the LLM Bot at `/api/llm`. The bot's tag then reads `LLM BOT [ONLINE]`, and its thoughts show `[gpt-oss-120b]`. The **LLM brain** button still lets a player switch to their own server (LM Studio, Ollama). If the API is down, the bot falls back to its built-in local brain.

## How the LLM Bot sees

No vision model is involved. Before each decision the game itself:

- **reads the arena's pixels**: it shrinks the canvas to a 48×12 grid and compares it with the empty wall and with a grab taken a few frames earlier. That marks explosions and flashes (`*`), fire (`^`), movement (`~`) and anything that isn't the wall (`#`). Screen shake and flashes are cancelled out, and the HUD is skipped.
- **scans every entity**: characters (numbered, nearest first, with hp, weapon, on fire, coming at you), floor items (lettered) and projectiles flying at the bot.

Both go into the prompt as a small text map, so gpt-oss-120b can "look" at the fight. The **LLM brain** panel shows the bot's last look.

Players can also **give orders**: when an LLM Bot is in the arena, a "Tell LLM Bot what to do…" box appears at the bottom of the arena. The order goes into the next decision. Without a model, the built-in brain picks the closest action from keywords. The bot can now also **drop** what it is holding.

## Deploy

You need a Cloudflare account. Workers AI is included, with a daily free allocation, and is billed per token beyond that (gpt-oss-120b: $0.35 per million input tokens, $0.75 per million output tokens).

**Option A: from your computer**

```sh
npm install
npx wrangler login
npm run deploy
```

Wrangler prints the site's URL (`https://ground-zero.<your-subdomain>.workers.dev`).

**Option B: from GitHub, deploying on every push**

In the Cloudflare dashboard: **Workers & Pages → Create → Import a repository**, then pick this repo. The defaults work: build command empty, deploy command `npx wrangler deploy`.

## Develop

```sh
npm run dev     # http://localhost:8787 (Workers AI calls still use your account)
npm test        # Worker tests, no account needed
```

## Protecting your Workers AI budget

`/api/llm` only answers requests from the site itself (the `Origin` header must match). Each visitor gets about 30 decisions a minute per Cloudflare location (`LLM_LIMIT` in `wrangler.jsonc`). Each request is capped at 16 KB in and 1,200 tokens out (reasoning included). To allow another domain, set `ALLOWED_ORIGINS` in `vars`.

## Updating the game

`public/index.html` is the game file (`ground-zero.html`) wrapped in `<!doctype html><html lang="en">` … `</html>`, so browsers use standards mode. To update, wrap the new file the same way and deploy.

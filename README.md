# Playwright Demo

End-to-end testing showcase built with [Playwright](https://playwright.dev).
Includes a self-contained local demo app and an optional Claude-driven browser agent.

## Getting started

```bash
npm install
npx playwright install --with-deps chromium
```

## Running tests

```bash
# Run all tests (starts the demo app automatically)
npm test

# Run with a visible browser
npm run test:headed

# Run the AI agent tests (requires an Anthropic API key)
ANTHROPIC_API_KEY=sk-... npm run test:agent

# Open the HTML report after a run
npm run test:report
```

## Project structure

```
demo-app/
  index.html               # Self-contained vanilla-JS Todo app
  server.js                # Minimal Node HTTP server (auto-started by Playwright)
agent/
  playwright-agent.js      # Claude-driven browser agent
  claude-client.js         # Claude-backed LLM client (Anthropic API)
  ollama-client.js         # Local open-source LLM client (Ollama HTTP API)
  self-healing-locator.js  # Self-healing locator (works with either client)
playwright-tests/
  todo-app.spec.js         # 37 tests — Playwright capabilities demo
  agent-search.spec.js     # AI agent tests (skipped without ANTHROPIC_API_KEY)
  self-healing-claude.spec.js  # Claude-powered self-healing (local, deterministic)
  seb-landing.spec.js      # seb.se landing page + Ollama self-healing demo
  google-search.spec.js    # Retired (replaced by todo-app.spec.js)
playwright.config.js       # Config — includes webServer block
.github/workflows/
  playwright-manual.yml    # Manual GitHub Actions run
```

## Self-healing locators with a local open-source LLM

`agent/self-healing-locator.js` adds a `SelfHealingLocator` that first tries
your primary CSS selector and, if it can't find the element, asks a local
**open-source LLM** for a fresh selector based on a trimmed snapshot of the
current DOM. The healed selector is cached per test run.

**Recommended model: `llama3.1:8b` via [Ollama](https://ollama.com).**
Why this choice:

- **Open weights** (Meta Llama 3.1 community license) — no vendor lock-in.
- **Runs entirely on your machine** — page HTML never leaves localhost, which
  matters when tests touch authenticated banking flows like seb.se.
- **Small enough for a laptop** (~5 GB) but capable of structured JSON output
  for selector responses.
- **No API key required** — Ollama exposes a plain HTTP server on
  `127.0.0.1:11434`.

Setup:

```bash
# Install Ollama: https://ollama.com/download
ollama pull llama3.1:8b
ollama serve   # usually started automatically by the desktop app
```

Override the defaults with `OLLAMA_HOST` and `OLLAMA_MODEL` if needed
(e.g. `OLLAMA_MODEL=qwen2.5:7b` or `mistral:7b` are good alternatives).

### seb.se landing-page demo

```bash
npm run test:seb           # tests the seb.se landing page
npm run test:seb -- --headed
```

The spec includes a deliberately broken cookie-button selector to demonstrate
the self-healing path. Tests gracefully skip when seb.se is unreachable or
when Ollama isn't running locally.

## Self-healing locators with a Claude agent

`agent/claude-client.js` is a **drop-in replacement** for the Ollama client:
it exposes the same `isAvailable()` / `chat()` interface, so the exact same
`SelfHealingLocator` heals broken selectors using Claude (via the Anthropic
API) instead of a local model.

This is the option to reach for when running an **open-source model locally
isn't an option** — for example on a managed corporate laptop where you can't
install or run model weights:

- **Nothing to download, verify or run locally** — no untrusted model files,
  no license review, no local GPU/RAM requirements.
- **No software to get IT-approved separately** — an API key is enough.
- **The model runs at Anthropic**; the agent only runs auditable Playwright
  tools.

Trade-off vs. the local Ollama path: with Claude, the (trimmed) DOM snapshot
**leaves the machine** and is sent to the Anthropic API. For authenticated
sessions with sensitive data (e.g. a logged-in banking flow), prefer the local
Ollama client, which keeps page HTML on `localhost`. Pick the backend per use
case — the locator code is identical either way.

### Demo (local + deterministic)

```bash
ANTHROPIC_API_KEY=sk-... npm run test:self-heal
```

`playwright-tests/self-healing-claude.spec.js` runs against the local Todo app
(no third-party site needed). Each test points at a deliberately broken
selector — `SelfHealingLocator` detects the miss, asks Claude for a fresh
selector from a DOM snapshot, and completes the action so the test passes. One
test also asserts the healed selector is **cached** (Claude is queried only
once across repeated lookups). The suite skips when `ANTHROPIC_API_KEY` is
unset.

Override the model with `ANTHROPIC_MODEL` (default: `claude-haiku-4-5-20251001`,
the cheapest Claude 4.x model — ample for healing locators).

### Browserless live check

If you can reach the Anthropic API but can't install the Playwright browser
(e.g. a locked-down CI sandbox), run the browserless demo — it feeds a static
DOM snapshot plus a broken selector to Claude and prints the healed selector:

```bash
ANTHROPIC_API_KEY=sk-ant-... node scripts/self-heal-live-demo.js
```

## Demo app

The tests run against a local Todo app served by Playwright's built-in
`webServer` feature — no external network access required. The app is started
and stopped automatically around each test run.

```bash
# Start the demo app manually (optional — Playwright does this for you)
node demo-app/server.js   # → http://localhost:3000
```

## Playwright capabilities demonstrated

`playwright-tests/todo-app.spec.js` covers 11 feature areas across 37 tests:

| # | Topic | What's shown |
|---|-------|-------------|
| 1 | **Locators** | `getByRole`, `getByLabel`, `getByText`, `getByPlaceholder`, `locator()` |
| 2 | **Form interactions** | `fill`, `click`, Enter key, empty-input guard |
| 3 | **Assertions** | `toBeVisible`, `toHaveCount`, `toHaveText`, `toHaveValue`, `toBeChecked`, `toBeFocused`, `toBeHidden` |
| 4 | **Completing todos** | Checkbox check/uncheck, live counter updates |
| 5 | **Deleting todos** | ARIA-label–targeted delete buttons |
| 6 | **Filtering** | All / Active / Completed views, `aria-pressed` state |
| 7 | **Persistence** | `localStorage` survives `page.reload()`, `page.evaluate()` |
| 8 | **Screenshots** | Full-page and element-level captures |
| 9 | **Viewport emulation** | Mobile 375 px (iPhone SE) and desktop 1440 px |
| 10 | **Network interception** | `route.fulfill()` body rewrite, request spy, `route.abort()` |
| 11 | **Multiple contexts** | Two isolated `browser.newContext()` instances |

## AI agent

`agent/playwright-agent.js` is a Claude-powered browser agent that drives
Playwright via a tool-use loop — Claude picks an action, Playwright executes
it, and the result is fed back until the task is complete.

```
Task (plain text)
     │
     ▼
┌──────────────────────────────────────────┐
│              PlaywrightAgent             │
│                                          │
│  while not done:                         │
│    1. Send conversation → Claude         │
│    2. Claude picks tool + arguments      │
│    3. Run tool in Playwright             │
│    4. Feed result back to Claude         │
│                                          │
│  Available tools:                        │
│   • navigate   – go to URL              │
│   • click      – click an element       │
│   • fill       – type into a field      │
│   • press_key  – press a key (Enter…)   │
│   • get_text   – read page text         │
│   • screenshot – take a screenshot      │
└──────────────────────────────────────────┘
     │
     ▼
Final answer (text)
```

### Usage

```js
const { PlaywrightAgent } = require('./agent/playwright-agent');

const agent = new PlaywrightAgent(page); // Playwright Page object

const result = await agent.run(
  'Go to https://example.com and tell me the page heading.'
);
console.log(result); // "The heading is: Example Domain"
```

## GitHub Actions

The workflow `playwright-manual.yml` is triggered manually via:
**Actions → Playwright Tests (Manual) → Run workflow**

> **Note:** To run the AI agent tests in CI, add `ANTHROPIC_API_KEY` as a
> GitHub Secret and pass it as an environment variable in the workflow file.

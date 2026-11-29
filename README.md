# Playwright Demo

End-to-end testing showcase built with [Playwright](https://playwright.dev).
Includes a self-contained local demo app and **self-healing locators powered by
a local open-source LLM** (via [Ollama](https://ollama.com)) — free to run, no
API keys, and no page content ever leaves your machine.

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

# Self-healing against the local Todo app (requires Ollama)
npm run test:self-heal

# seb.se landing page + self-healing on a real site (requires Ollama + internet)
npm run test:seb

# Open the HTML report after a run
npm run test:report
```

## Project structure

```
demo-app/
  index.html               # Self-contained vanilla-JS Todo app
  server.js                # Minimal Node HTTP server (auto-started by Playwright)
agent/
  ollama-client.js         # Local open-source LLM client (Ollama HTTP API)
  self-healing-locator.js  # Self-healing locator
playwright-tests/
  todo-app.spec.js             # 37 tests — Playwright capabilities demo
  self-healing-ollama.spec.js  # Local-LLM self-healing (local, deterministic)
  seb-landing.spec.js          # seb.se landing page + self-healing demo
  google-search.spec.js        # Retired (replaced by todo-app.spec.js)
playwright.config.js       # Config — includes webServer block
.github/workflows/
  playwright-manual.yml    # Manual GitHub Actions run
```

## Self-healing locators with a local open-source LLM

`agent/self-healing-locator.js` adds a `SelfHealingLocator` that first tries
your primary CSS selector and, if it can't find the element, asks a local LLM
for a fresh selector:

1. It collects a compact list of the page's **visible interactive elements**
   (buttons, links, form fields, ARIA roles) — not a truncated DOM dump. On
   real sites like seb.se the cookie banner sits ~29 000 characters into the
   DOM and would otherwise be cut off before the model ever sees it. The
   smaller prompt also makes CPU-only inference much faster.
2. The model replies with JSON (`{"selector": "...", "strategy": "css|text"}`).
3. The suggestion is **validated against the page**; if it is invalid or
   matches nothing, the error is fed back and the model gets another attempt
   (`maxAttempts`, default 2).
4. The healed selector is cached for the rest of the test.

### Setup (Windows)

```powershell
winget install Ollama.Ollama   # or download from https://ollama.com/download
ollama pull qwen2.5:3b
```

Ollama runs in the background and serves `http://127.0.0.1:11434`.

### Choosing a model

The default is **`qwen2.5:3b`** (~2 GB) — it runs on a laptop with 8 GB RAM
and no GPU, and is good at structured JSON output. Expect roughly 20–60 s per
healing call on CPU. With more hardware, pick a larger model:

| Hardware | Model |
|---|---|
| 8 GB RAM, no GPU | `qwen2.5:3b` (default) |
| 16 GB RAM or 8 GB VRAM | `qwen2.5:7b`, `llama3.1:8b` |
| 16 GB+ VRAM | `qwen2.5:14b` |

```powershell
$env:OLLAMA_MODEL="qwen2.5:7b"
$env:OLLAMA_HOST="http://127.0.0.1:11434"   # or another machine on your LAN
npm run test:self-heal
```

To serve Ollama from another machine, set `OLLAMA_HOST=0.0.0.0` on that
machine and restart Ollama.

Self-healing tests get a 180 s timeout and run serially, since a local model
handles one request at a time. They skip automatically when Ollama isn't
running.

### Local demo (deterministic)

`playwright-tests/self-healing-ollama.spec.js` runs against the local Todo app
(no internet needed). Each test points at a deliberately broken selector —
`SelfHealingLocator` detects the miss, asks the local model for a fresh
selector and completes the action so the test passes. One test also asserts
the healed selector is **cached** (the model is queried only once across
repeated lookups).

### seb.se landing-page demo

```bash
npm run test:seb
npm run test:seb -- --headed
```

The spec includes a deliberately broken cookie-button selector to demonstrate
the self-healing path on a real site. Tests skip when seb.se is unreachable or
when Ollama isn't running.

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

## GitHub Actions

The workflow `playwright-manual.yml` is triggered manually via:
**Actions → Playwright Tests (Manual) → Run workflow**

GitHub-hosted runners have no Ollama, so the self-healing tests are skipped
there automatically; everything else runs as usual.

// @ts-check
/**
 * Browserlöst live-demo av Claude-driven self-healing.
 *
 * Visar att en Claude-agent kan laga en trasig selektor på riktigt — utan att
 * starta en webbläsare. Vi matar in en statisk, förenklad DOM (samma sorts
 * ögonblicksbild som SelfHealingLocator skickar) tillsammans med en trasig
 * primärselektor, och låter Claude föreslå en fungerande selektor.
 *
 * Användbart i miljöer där Playwright-webbläsaren inte kan installeras men
 * Anthropics API går att nå.
 *
 * Krav: ANTHROPIC_API_KEY måste vara satt.
 * Kör:  ANTHROPIC_API_KEY=sk-ant-... node scripts/self-heal-live-demo.js
 */

const { ClaudeClient } = require('../agent/claude-client');

// En förenklad DOM-ögonblicksbild av todo-appen (jfr. demo-app/index.html).
const DOM_SNAPSHOT = `
<body>
  <main>
    <h1>todos</h1>
    <form id="todo-form" aria-label="Add todo">
      <input type="text" id="new-todo" name="todo" placeholder="What needs to be done?" aria-label="New todo">
      <button type="submit" id="add-button">Add</button>
    </form>
    <ul id="todo-list" role="list" aria-label="Todo list"></ul>
  </main>
</body>`.trim();

const FAILED_SELECTOR = '#submit-todo-button-renamed-2099';
const DESCRIPTION =
  'Knappen som lägger till en ny todo i listan. Sitter i formuläret bredvid ' +
  'textfältet och har texten "Add".';

async function main() {
  const client = new ClaudeClient();
  if (!(await client.isAvailable())) {
    console.error('✗ ' + client.unavailableHint);
    process.exit(1);
  }

  console.log('Trasig primärselektor :', FAILED_SELECTOR);
  console.log('Söker element         :', DESCRIPTION);
  console.log('Frågar Claude…\n');

  const system =
    'Du är en Playwright-expert. Du får en beskrivning av ett HTML-element och en förenklad ' +
    'kopia av sidans DOM. Returnera EXAKT en JSON med formen {"selector":"...","strategy":"css|text|role"} ' +
    'där selector är en CSS-selektor (helst), eller en synlig text (om strategy="text"), eller en ARIA-role ' +
    '(om strategy="role"). Föreslå inget som inte tydligt finns i den givna DOM:en. Inget annat än JSON.';
  const user =
    `Element jag letar efter: ${DESCRIPTION}\n` +
    `Selektor som slutade fungera: ${FAILED_SELECTOR}\n\n` +
    `Förenklad DOM:\n${DOM_SNAPSHOT}`;

  const raw = await client.chat({ system, user, format: 'json', temperature: 0 });
  const parsed = JSON.parse(raw);

  const healed =
    parsed.strategy === 'text' ? `text=${parsed.selector}`
    : parsed.strategy === 'role' ? `role=${parsed.selector}`
    : parsed.selector;

  console.log('Claude föreslog       :', JSON.stringify(parsed));
  console.log('Läkt selektor         :', healed);

  // Verifiera att förslaget faktiskt finns i DOM:en (enkel kontroll för css-id).
  const ok =
    parsed.strategy === 'css'
      ? DOM_SNAPSHOT.includes(parsed.selector.replace(/^#/, 'id="').concat('"')) ||
        DOM_SNAPSHOT.includes(parsed.selector)
      : true;

  console.log(ok ? '\n✔ Self-healing via Claude fungerade live.' : '\n✗ Förslaget hittades inte i DOM:en.');
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error('✗ Fel under live-demo:', err.message || err);
  process.exit(1);
});

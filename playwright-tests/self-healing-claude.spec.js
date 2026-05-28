/**
 * Self-healing locators drivna av en Claude-agent.
 *
 * Demonstrerar att self-healing fungerar utan en lokal open source-LLM:
 * i stället för Ollama används ClaudeClient (Anthropic-API:t).
 *
 * Upplägg — körs helt lokalt mot demo-appen (todo-appen), så testet är
 * deterministiskt och kräver ingen internetåtkomst till tredje part utöver
 * Anthropics API:
 *
 *   1. Vi pekar med flit på en trasig primärselektor (ett id som inte finns).
 *   2. SelfHealingLocator upptäcker missen, skickar en bantad DOM-ögonblicks-
 *      bild till Claude och ber om en ny selektor.
 *   3. Den läkta selektorn används för att slutföra åtgärden — testet blir
 *      grönt trots den trasiga selektorn.
 *
 * Krav: ANTHROPIC_API_KEY måste vara satt (testet hoppas över annars).
 *
 * Kör: ANTHROPIC_API_KEY=sk-... npx playwright test self-healing-claude
 */

const { test, expect } = require('@playwright/test');
const { SelfHealingLocator } = require('../agent/self-healing-locator');
const { ClaudeClient } = require('../agent/claude-client');

test.describe('Self-healing med Claude-agent', () => {
  test.beforeEach(() => {
    test.skip(
      !process.env.ANTHROPIC_API_KEY,
      'ANTHROPIC_API_KEY saknas — hoppar över Claude-driven self-healing',
    );
  });

  test('läker en trasig selektor för "Add"-knappen och lägger till en todo', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const healer = new SelfHealingLocator(page, { client: new ClaudeClient() });

    // Det riktiga id:t är #add-button. Vi anger med flit ett id som inte finns
    // för att simulera att en utvecklare döpt om knappen. Self-healingen ska
    // fråga Claude och få tillbaka en fungerande selektor.
    const addButton = await healer.find({
      primary: '#submit-todo-button-renamed-2099',
      description:
        'Knappen som lägger till en ny todo i listan. Sitter i formuläret ' +
        'bredvid textfältet och har texten "Add".',
      timeout: 3000,
    });

    await page.locator('#new-todo').fill('Köp mjölk');
    await addButton.click();

    // Todon ska nu finnas i listan — beviset på att den läkta selektorn fungerade.
    await expect(page.locator('#todo-list .todo-item')).toHaveCount(1);
    await expect(page.locator('#todo-list')).toContainText('Köp mjölk');
  });

  test('läker en trasig selektor för todo-textfältet', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const healer = new SelfHealingLocator(page, { client: new ClaudeClient() });

    // Trasig selektor för inmatningsfältet (riktigt id är #new-todo).
    const input = await healer.find({
      primary: 'input#todo-text-field-old',
      description:
        'Textfältet där man skriver in en ny todo. Har platshållartexten ' +
        '"What needs to be done?".',
      timeout: 3000,
    });

    await input.fill('Boka tandläkare');
    // Här använder vi en stabil selektor — bara fältet var "trasigt".
    await page.locator('#add-button').click();

    await expect(page.locator('#todo-list')).toContainText('Boka tandläkare');
  });

  test('den läkta selektorn cachas — andra anropet frågar inte Claude igen', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    let healCalls = 0;
    // Wrappa klienten för att räkna hur många gånger Claude faktiskt frågas.
    const realClient = new ClaudeClient();
    const countingClient = {
      get unavailableHint() {
        return realClient.unavailableHint;
      },
      isAvailable: () => realClient.isAvailable(),
      chat: (args) => {
        healCalls++;
        return realClient.chat(args);
      },
    };

    const healer = new SelfHealingLocator(page, { client: countingClient });

    const args = {
      primary: '#add-button-does-not-exist',
      description: 'Knappen "Add" som lägger till en ny todo.',
      timeout: 3000,
    };

    const first = await healer.find(args);
    await page.locator('#new-todo').fill('Första');
    await first.click();

    const second = await healer.find(args);
    await page.locator('#new-todo').fill('Andra');
    await second.click();

    await expect(page.locator('#todo-list .todo-item')).toHaveCount(2);
    // Claude ska bara ha frågats en gång; andra anropet träffade cachen.
    expect(healCalls).toBe(1);
  });
});

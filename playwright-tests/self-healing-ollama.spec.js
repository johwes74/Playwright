/**
 * Self-healing locators med en lokal open source-LLM (Ollama).
 *
 * Körs helt lokalt mot demo-appen (todo-appen) — ingen internetåtkomst och
 * inga API-nycklar behövs, och inget sidinnehåll lämnar maskinen:
 *
 *   1. Vi pekar med flit på en trasig primärselektor (ett id som inte finns).
 *   2. SelfHealingLocator upptäcker missen, skickar en lista över sidans
 *      interaktiva element till den lokala modellen och ber om en ny selektor.
 *   3. Den läkta selektorn används för att slutföra åtgärden — testet blir
 *      grönt trots den trasiga selektorn.
 *
 * Krav: Ollama körs lokalt med en hämtad modell (testet hoppas över annars):
 *   ollama pull qwen2.5:3b
 *
 * Kör: npm run test:self-heal
 */

const { test, expect } = require('@playwright/test');
const { SelfHealingLocator } = require('../agent/self-healing-locator');
const { OllamaClient } = require('../agent/ollama-client');

test.describe('Self-healing med lokal LLM (Ollama)', () => {
  // En lokal modell hanterar en fråga i taget; parallella tester skulle bara
  // köa och riskera timeout. Kör seriellt och ge gott om tid på CPU.
  test.describe.configure({ mode: 'serial', timeout: 180_000 });

  test.beforeEach(async () => {
    if (!(await new OllamaClient().isAvailable())) {
      test.skip(true, 'Ollama körs inte lokalt — hoppar över self-healing');
    }
  });

  test('läker en trasig selektor för "Add"-knappen och lägger till en todo', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const healer = new SelfHealingLocator(page, { client: new OllamaClient() });

    // Det riktiga id:t är #add-button. Vi anger med flit ett id som inte finns
    // för att simulera att en utvecklare döpt om knappen.
    const addButton = await healer.find({
      primary: '#submit-todo-button-renamed-2099',
      description:
        'Knappen som lägger till en ny todo i listan. Sitter i formuläret ' +
        'bredvid textfältet och har texten "Add".',
      timeout: 3000,
    });

    await page.locator('#new-todo').fill('Köp mjölk');
    await addButton.click();

    await expect(page.locator('#todo-list .todo-item')).toHaveCount(1);
    await expect(page.locator('#todo-list')).toContainText('Köp mjölk');
  });

  test('läker en trasig selektor för todo-textfältet', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const healer = new SelfHealingLocator(page, { client: new OllamaClient() });

    // Trasig selektor för inmatningsfältet (riktigt id är #new-todo).
    const input = await healer.find({
      primary: 'input#todo-text-field-old',
      description:
        'Textfältet där man skriver in en ny todo. Har platshållartexten ' +
        '"What needs to be done?".',
      timeout: 3000,
    });

    await input.fill('Boka tandläkare');
    await page.locator('#add-button').click();

    await expect(page.locator('#todo-list')).toContainText('Boka tandläkare');
  });

  test('den läkta selektorn cachas — andra anropet frågar inte LLM:en igen', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    let healCalls = 0;
    // Wrappa klienten för att räkna hur många gånger modellen faktiskt frågas.
    const realClient = new OllamaClient();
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

    const healer = new SelfHealingLocator(page, { client: /** @type {any} */ (countingClient) });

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
    // Modellen ska bara ha frågats en gång; andra anropet träffade cachen.
    expect(healCalls).toBe(1);
  });
});

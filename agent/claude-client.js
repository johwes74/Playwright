// @ts-check
/**
 * Claude-baserad LLM-klient för self-healing locators.
 *
 * Detta är en drop-in-ersättare för OllamaClient: samma `isAvailable()`- och
 * `chat()`-gränssnitt, så SelfHealingLocator kan använda endera backend utan
 * att veta vilken.
 *
 * Varför Claude i stället för en lokal open source-LLM?
 *   - Inga modellvikter att ladda ner, verifiera eller köra lokalt — hela den
 *     risk-kategorin (otrygga modellfiler, licensfrågor, lokal GPU/RAM) faller
 *     bort.
 *   - Modellen körs hos Anthropic; agenten kör bara Playwright-verktyg i en
 *     granskbar miljö.
 *   - På en företagsdator slipper man installera programvara som måste
 *     IT-godkännas separat — det räcker med en API-nyckel.
 *
 * OBS: till skillnad från den lokala Ollama-varianten lämnar den (bantade)
 * DOM-ögonblicksbilden datorn och skickas till Anthropics API. Använd därför
 * inte denna backend för inloggade sessioner med känslig data — välj Ollama
 * då. Se README för avvägningen.
 *
 * Kräver miljövariabeln ANTHROPIC_API_KEY. Modell kan styras med
 * ANTHROPIC_MODEL (default: claude-haiku-4-5-20251001 — billigast i Claude
 * 4.x-familjen och fullt tillräcklig för self-healing av locators).
 */

const Anthropic = require('@anthropic-ai/sdk');

const DEFAULT_MODEL = process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001';

class ClaudeClient {
  /**
   * @param {{ apiKey?: string, model?: string }} [opts]
   */
  constructor(opts = {}) {
    this.apiKey = opts.apiKey ?? process.env.ANTHROPIC_API_KEY;
    this.model = opts.model ?? DEFAULT_MODEL;
    this._client = this.apiKey ? new Anthropic({ apiKey: this.apiKey }) : null;
  }

  /** Hjälptext som SelfHealingLocator visar om klienten inte är tillgänglig. */
  get unavailableHint() {
    return 'Self-healing via Claude aktiverades men ANTHROPIC_API_KEY saknas. ' +
      'Sätt miljövariabeln ANTHROPIC_API_KEY=sk-... och försök igen.';
  }

  /** Returnerar true om en API-nyckel finns konfigurerad. */
  async isAvailable() {
    return Boolean(this.apiKey);
  }

  /**
   * Skicka ett chat-meddelande och få tillbaka modellens textsvar.
   * Samma signatur som OllamaClient.chat().
   *
   * När format === 'json' förfyller vi assistentens svar med '{' så att Claude
   * tvingas returnera ett rent JSON-objekt utan kodstaket eller inledande text.
   *
   * @param {{ system?: string, user: string, format?: 'json', temperature?: number }} args
   * @returns {Promise<string>}
   */
  async chat({ system, user, format, temperature = 0 }) {
    if (!this._client) {
      throw new Error(this.unavailableHint);
    }

    const wantJson = format === 'json';

    /** @type {import('@anthropic-ai/sdk').MessageParam[]} */
    const messages = [{ role: 'user', content: user }];
    // Förfyll assistentens svar så att JSON-läget blir robust.
    if (wantJson) {
      messages.push({ role: 'assistant', content: '{' });
    }

    const res = await this._client.messages.create({
      model: this.model,
      max_tokens: 512,
      temperature,
      ...(system ? { system } : {}),
      messages,
    });

    const text = res.content
      .filter((b) => b.type === 'text')
      .map((b) => /** @type {{ text: string }} */ (b).text)
      .join('');

    // Lägg tillbaka det förfyllda '{' så att anroparen får giltig JSON.
    return wantJson ? `{${text}` : text;
  }
}

module.exports = { ClaudeClient, DEFAULT_MODEL };

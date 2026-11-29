// @ts-check
/**
 * Self-healing locator för Playwright.
 *
 * Idé: Tester går sönder när webbutvecklare ändrar klassnamn, struktur eller
 * id:n. En self-healing locator försöker först med den ursprungliga selektorn.
 * Om den inte hittar något element ber vi en lokal LLM (via Ollama) att
 * föreslå en ny selektor utifrån sidans förenklade DOM och en beskrivning av
 * elementet vi letar efter. Den nya selektorn cachas under testkörningen så
 * att efterföljande anrop går snabbt.
 *
 * Allt resonemang sker lokalt — inget sidinnehåll skickas till externa
 * tjänster. Se ollama-client.js för motiveringen.
 */

const { OllamaClient } = require('./ollama-client');

/**
 * Bygg en bantad version av sidans HTML som är lagom stor för en LLM-prompt.
 * Tar bort <script>, <style>, kommentarer och de flesta attribut som inte
 * hjälper till att identifiera element.
 *
 * @param {import('@playwright/test').Page} page
 * @param {number} maxChars
 * @returns {Promise<string>}
 */
async function snapshotDom(page, maxChars = 8000) {
  return await page.evaluate((limit) => {
    const KEEP_ATTRS = new Set([
      'id', 'name', 'class', 'role', 'type', 'href', 'aria-label',
      'aria-labelledby', 'placeholder', 'title', 'alt', 'for',
      'data-testid', 'data-test', 'data-qa', 'data-cy',
    ]);

    /** @param {Element} el */
    function serialize(el) {
      const tag = el.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'svg') {
        return '';
      }

      const attrs = [];
      for (const attr of Array.from(el.attributes)) {
        if (!KEEP_ATTRS.has(attr.name)) continue;
        let val = attr.value;
        if (attr.name === 'class') val = val.split(/\s+/).slice(0, 4).join(' ');
        if (val.length > 80) val = val.slice(0, 80);
        attrs.push(`${attr.name}="${val.replace(/"/g, '&quot;')}"`);
      }

      const open = attrs.length ? `<${tag} ${attrs.join(' ')}>` : `<${tag}>`;

      const children = [];
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          children.push(serialize(/** @type {Element} */ (child)));
        } else if (child.nodeType === Node.TEXT_NODE) {
          const text = (child.textContent || '').trim();
          if (text) children.push(text.length > 80 ? text.slice(0, 80) + '…' : text);
        }
      }

      return `${open}${children.join('')}</${tag}>`;
    }

    const html = serialize(document.body);
    return html.length > limit ? html.slice(0, limit) + '…(trunkerad)' : html;
  }, maxChars);
}

/**
 * Kompakt lista över sidans *synliga interaktiva* element (knappar, länkar,
 * formulärfält, element med ARIA-roll), en rad per element.
 *
 * Varför inte hela DOM:en? På riktiga sajter hamnar t.ex. cookie-bannern
 * långt ner i DOM:en (på seb.se efter ~29 000 tecken) och klipps bort av en
 * trunkerad ögonblicksbild — modellen ser då aldrig elementet och hittar på en
 * selektor. Listan är dessutom mycket mindre, vilket gör en lokal LLM på CPU
 * betydligt snabbare.
 *
 * @param {import('@playwright/test').Page} page
 * @param {number} maxChars
 * @returns {Promise<string>}
 */
async function snapshotInteractive(page, maxChars = 6000) {
  return await page.evaluate((limit) => {
    const KEEP_ATTRS = [
      'id', 'name', 'class', 'role', 'type', 'aria-label', 'placeholder',
      'title', 'data-testid', 'data-test', 'data-qa', 'data-cy',
    ];
    const SELECTOR =
      'button, a[href], input, select, textarea, [role="button"], [role="link"], ' +
      '[role="checkbox"], [role="tab"], [role="menuitem"], [onclick]';

    /** @param {Element} el */
    function visible(el) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const s = getComputedStyle(el);
      return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
    }

    const lines = [];
    for (const el of Array.from(document.querySelectorAll(SELECTOR))) {
      if (!visible(el)) continue;
      const tag = el.tagName.toLowerCase();
      const attrs = [];
      for (const name of KEEP_ATTRS) {
        let val = el.getAttribute(name);
        if (!val) continue;
        if (name === 'class') val = val.split(/\s+/).slice(0, 3).join(' ');
        attrs.push(`${name}="${val.slice(0, 60).replace(/"/g, '&quot;')}"`);
      }
      const text = (/** @type {HTMLElement} */ (el).innerText || '').replace(/\s+/g, ' ').trim();
      const shown = text.length > 60 ? text.slice(0, 60) + '…' : text;
      lines.push(`<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>${shown}</${tag}>`);
    }

    // Element med "starka" träffar (cookie/acceptera/knappar) ska inte
    // klippas bort — sortera inte, men lägg knappar före länkar så att
    // trunkeringen främst drabbar navigationslänkar.
    const buttons = lines.filter((l) => !l.startsWith('<a'));
    const links = lines.filter((l) => l.startsWith('<a'));
    const out = [...buttons, ...links].join('\n');
    return out.length > limit ? out.slice(0, limit) + '\n…(trunkerad)' : out;
  }, maxChars);
}

/**
 * Be LLM om en ny selektor när den primära misslyckats.
 *
 * @param {OllamaClient} client
 * @param {string} description - Mänsklig beskrivning av elementet
 * @param {string} failedSelector - Selektorn som inte fungerade
 * @param {string} domSnapshot - Lista över sidans interaktiva element
 * @param {string} [feedback] - Felmeddelande från ett tidigare försök
 * @returns {Promise<string>}
 */
async function askLlmForSelector(client, description, failedSelector, domSnapshot, feedback) {
  const system =
    'Du är en Playwright-expert. Du får en beskrivning av ett element och en lista över ' +
    'sidans synliga interaktiva element (en per rad). Välj det element som bäst matchar ' +
    'beskrivningen och returnera EXAKT en JSON: {"selector":"...","strategy":"css|text"}. ' +
    'strategy="css": selector är en giltig CSS-selektor, helst baserad på id (#id) eller ' +
    'ett unikt attribut. strategy="text": selector är elementets exakta synliga text. ' +
    'Använd bara element som finns i listan. Inget annat än JSON.';

  let user =
    `Element jag letar efter: ${description}\n` +
    `Selektor som slutade fungera: ${failedSelector}\n\n` +
    `Interaktiva element på sidan:\n${domSnapshot}`;
  if (feedback) user += `\n\nDitt förra förslag fungerade inte: ${feedback}\nFöreslå en annan selektor.`;

  const raw = await client.chat({ system, user, format: 'json', temperature: 0 });

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`LLM returnerade ogiltig JSON: ${raw.slice(0, 200)}`);
  }
  if (!parsed?.selector || typeof parsed.selector !== 'string') {
    throw new Error(`LLM-svaret saknar 'selector': ${raw.slice(0, 200)}`);
  }
  // Små modeller märker ibland en CSS-selektor (#id, .klass, tag[attr]) som
  // "text" — tolka den då som CSS.
  const looksLikeCss = /^[#.\[]|^[a-z]+[#.\[]/i.test(parsed.selector);
  return parsed.strategy === 'text' && !looksLikeCss ? `text=${parsed.selector}` : parsed.selector;
}

/**
 * Self-healing locator-wrapper. Skapa en instans per testkörning så att
 * cachen lever under testet men inte läcker mellan tester.
 */
class SelfHealingLocator {
  /**
   * @param {import('@playwright/test').Page} page
   * @param {{ client?: OllamaClient, logger?: (msg: string) => void, maxAttempts?: number }} [opts]
   */
  constructor(page, opts = {}) {
    this.page = page;
    this.client = opts.client ?? new OllamaClient();
    this.maxAttempts = opts.maxAttempts ?? 2;
    this.log = opts.logger ?? ((msg) => console.log(`[self-heal] ${msg}`));
    /** @type {Map<string, string>} */
    this.cache = new Map();
  }

  /**
   * Hitta ett element. Försöker primärselektorn först; vid miss frågar vi
   * LLM:en om en ny selektor.
   *
   * @param {{ primary: string, description: string, timeout?: number }} args
   * @returns {Promise<import('@playwright/test').Locator>}
   */
  async find({ primary, description, timeout = 4000 }) {
    const cached = this.cache.get(description);
    if (cached) {
      const loc = this.page.locator(cached).first();
      if ((await loc.count()) > 0) return loc;
      this.cache.delete(description);
    }

    const primaryLoc = this.page.locator(primary).first();
    try {
      await primaryLoc.waitFor({ state: 'attached', timeout });
      this.cache.set(description, primary);
      return primaryLoc;
    } catch {
      this.log(`Primär selektor "${primary}" misslyckades — frågar LLM om "${description}"`);
    }

    if (!(await this.client.isAvailable())) {
      throw new Error(
        this.client.unavailableHint ??
          'Self-healing aktiverades men LLM-backenden är inte tillgänglig.',
      );
    }

    const dom = await snapshotInteractive(this.page);

    // Små lokala modeller ger ibland ogiltiga eller felaktiga selektorer.
    // Validera varje förslag mot sidan och ge felet som återkoppling.
    let feedback;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      let healed;
      try {
        healed = await askLlmForSelector(this.client, description, primary, dom, feedback);
      } catch (err) {
        feedback = /** @type {Error} */ (err).message;
        this.log(`Försök ${attempt}: ${feedback}`);
        continue;
      }
      this.log(`Försök ${attempt}: LLM föreslog ${healed}`);

      const healedLoc = this.page.locator(healed).first();
      try {
        await healedLoc.waitFor({ state: 'attached', timeout: timeout + 2000 });
        this.cache.set(description, healed);
        return healedLoc;
      } catch (err) {
        const msg = /** @type {Error} */ (err).message.split('\n')[0];
        feedback = `"${healed}" gav fel: ${msg}`;
        this.log(`Försök ${attempt}: ${feedback}`);
      }
    }
    throw new Error(
      `Self-healing misslyckades efter ${this.maxAttempts} försök för "${description}". ` +
        `Senaste fel: ${feedback}`,
    );
  }
}

module.exports = { SelfHealingLocator, snapshotDom, snapshotInteractive };

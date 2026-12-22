import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const CONTENT_SCRIPT_PATH = resolve('dist/content.js');

// ============================================================================
// Тестові фікстури
// ============================================================================

const PLATFORM_FIXTURES = [
  {
    name: 'ChatGPT',
    url: 'https://chatgpt.com/c/example',
    expected: 'Latest answer.',
    html: `
      <div data-message-author-role="assistant"><p>Previous answer.</p></div>
      <div data-message-author-role="user"><p>User question.</p></div>
      <div data-message-author-role="assistant"><p>Latest answer.</p></div>
    `,
  },
  {
    name: 'Claude',
    url: 'https://claude.ai/chat/example',
    expected: 'Latest answer.',
    html: `
      <div class="font-claude-response"><p>Previous answer.</p></div>
      <div data-is-streaming="false">
        <div class="font-claude-response"><p>Latest answer.</p></div>
      </div>
    `,
  },
  {
    name: 'Gemini',
    url: 'https://gemini.google.com/app/example',
    expected: 'Latest answer.',
    html: `
      <model-response><p>Previous answer.</p></model-response>
      <model-response><p>Latest answer.</p></model-response>
    `,
  },
  {
    name: 'Kimi',
    url: 'https://www.kimi.com/chat/example',
    expected: 'Latest answer.\n\nSecond paragraph.',
    html: `
      <div class="chat-content-item"><div class="markdown"><p>Previous answer.</p></div></div>
      <div class="chat-content-item chat-content-item-user"><div class="markdown"><p>User question.</p></div></div>
      <div class="chat-content-item">
        <div class="markdown">
          <div class="paragraph">Latest <strong>answer</strong>.</div>
          <div class="markdown"><p>Second paragraph.</p></div>
        </div>
      </div>
    `,
  },
  {
    name: 'Meta AI',
    url: 'https://www.meta.ai/prompt/example',
    expected: 'Latest answer.',
    html: `
      <div class="group/assistant-message"><p>Previous answer.</p></div>
      <div class="group/user-message"><p>User question.</p></div>
      <div class="group/assistant-message"><p>Latest answer.</p><button>Copy</button></div>
    `,
  },
  {
    name: 'DeepSeek',
    url: 'https://chat.deepseek.com/a/chat/s/example',
    expected: 'Latest answer.\n\nSecond paragraph.',
    html: `
      <div class="ds-markdown"><p>Previous answer.</p></div>
      <div class="ds-user-message"><div class="ds-markdown"><p>User question.</p></div></div>
      <div class="ds-think-content"><div class="ds-markdown"><p>Reasoning.</p></div></div>
      <div class="ds-assistant-message-main-content">
        <div class="ds-markdown"><p>Latest answer.</p><p>Second paragraph.</p></div>
      </div>
    `,
  },
  {
    name: 'Grok',
    url: 'https://grok.com/c/example',
    expected: 'Latest answer.',
    html: `
      <article data-testid="assistant-message">
        <div class="response-content-markdown"><p>Previous answer.</p></div>
      </article>
      <article data-testid="user-message">
        <div class="response-content-markdown"><p>User question.</p></div>
      </article>
      <article data-testid="assistant-message">
        <div class="thinking-container"><p>Reasoning.</p></div>
        <div data-response-markdown><p>Latest answer.</p></div>
      </article>
    `,
  },
  {
    name: 'Grok legacy markup',
    url: 'https://grok.com/chat/example',
    expected: 'Latest answer.',
    html: `
      <div class="items-end"><div class="response-content-markdown"><p>User question.</p></div></div>
      <div class="response-content-markdown"><p>Latest answer.</p></div>
    `,
  },
  {
    name: 'Google AI Mode',
    url: 'https://www.google.com/search?udm=50&q=example',
    expected: 'Latest answer.',
    html: `
      <div data-subtree="aimc"><div data-container-id="main-col"><p>Previous answer.</p></div></div>
      <div data-subtree="aimc">
        <div data-container-id="main-col"><p>Latest answer.</p></div>
        <div data-container-id="side-col"><p>Source card.</p></div>
      </div>
    `,
  },
  {
    name: 'Google AI Overview',
    url: 'https://www.google.com/search?q=example',
    expected: 'Latest answer.',
    html: `
      <div id="m-x-content"><p>Latest answer.</p></div>
      <div id="search"><p>Search result.</p></div>
    `,
  },
];

// ============================================================================
// Хелпери середовища Playwright та Chrome API
// ============================================================================

function injectChromeMock() {
  const noop = () => {};

  window.chrome = {
    runtime: {
      id: 'test',
      onMessage: {
        addListener(fn) {
          window.extract = (mode, ui = 'en') =>
            new Promise(resolve =>
              fn(
                { v: 1, action: 'EXTRACT', mode, config: { ui } },
                { id: 'test' },
                resolve
              )
            );
        },
        removeListener: noop,
      },
    },
    storage: {
      onChanged: {
        addListener: noop,
        removeListener: noop,
      },
      local: {
        get: async () => ({ config: {} }),
      },
    },
  };
}

// ============================================================================
// Набір E2E-тестів
// ============================================================================

describe('Content script: витягування відповідей ШІ у браузері', () => {
  let browser;
  let context;
  let page;

  before(async () => {
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || undefined,
      channel: process.env.CHROME_PATH ? undefined : 'chromium',
    });
    context = await browser.newContext();
    page = await context.newPage();
    await page.addInitScript(injectChromeMock);
  });

  after(async () => {
    await browser?.close();
  });

  async function runExtraction(url, html, ui = 'en') {
    await page.route(url, route =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset="utf-8">${html}`,
      })
    );

    try {
      await page.goto(url);
      await page.addScriptTag({ path: CONTENT_SCRIPT_PATH });
      return await page.evaluate(locale => window.extract('answer', locale), ui);
    } finally {
      await page.unroute(url);
    }
  }

  describe('Підтримувані платформи', () => {
    for (const { name, url, html, expected } of PLATFORM_FIXTURES) {
      test(`витягує останню відповідь: ${name}`, async () => {
        const result = await runExtraction(url, html);

        assert.equal(result.text, expected);
        assert.equal(result.index, 0);
      });
    }
  });

  describe('Граничні випадки та фільтрація', () => {
    test('ігнорує приховані альтернативні відповіді ([hidden])', async () => {
      const result = await runExtraction(
        'https://grok.com/c/hidden',
        `
          <article data-testid="assistant-message"><p>Latest answer.</p></article>
          <article hidden data-testid="assistant-message"><p>Hidden answer.</p></article>
        `
      );

      assert.equal(result.text, 'Latest answer.');
    });

    test('повертає READ_AI_NOT_FOUND на звичайній сторінці пошуку Google', async () => {
      const result = await runExtraction(
        'https://www.google.com/search?q=ordinary',
        '<div id="search"><p>Search result.</p></div>',
        'uk'
      );

      assert.equal(result.error, 'READ_AI_NOT_FOUND');
    });
  });
});

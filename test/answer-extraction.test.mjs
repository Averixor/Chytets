import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const fixtures = [
 ['ChatGPT', 'https://chatgpt.com/c/example', '<div data-message-author-role="assistant"><p>Previous answer.</p></div><div data-message-author-role="user"><p>User question.</p></div><div data-message-author-role="assistant"><p>Latest answer.</p></div>'],
 ['Claude', 'https://claude.ai/chat/example', '<div class="font-claude-response"><p>Previous answer.</p></div><div data-is-streaming="false"><div class="font-claude-response"><p>Latest answer.</p></div></div>'],
 ['Gemini', 'https://gemini.google.com/app/example', '<model-response><p>Previous answer.</p></model-response><model-response><p>Latest answer.</p></model-response>'],
 ['Kimi', 'https://www.kimi.com/chat/example', '<div class="chat-content-item"><div class="markdown"><p>Previous answer.</p></div></div><div class="chat-content-item chat-content-item-user"><div class="markdown"><p>User question.</p></div></div><div class="chat-content-item"><div class="markdown"><div class="paragraph">Latest <strong>answer</strong>.</div><div class="markdown"><p>Second paragraph.</p></div></div></div>'],
 ['Meta AI', 'https://www.meta.ai/prompt/example', '<div class="group/assistant-message"><p>Previous answer.</p></div><div class="group/user-message"><p>User question.</p></div><div class="group/assistant-message"><p>Latest answer.</p><button>Copy</button></div>'],
 ['DeepSeek', 'https://chat.deepseek.com/a/chat/s/example', '<div class="ds-markdown"><p>Previous answer.</p></div><div class="ds-user-message"><div class="ds-markdown"><p>User question.</p></div></div><div class="ds-think-content"><div class="ds-markdown"><p>Reasoning.</p></div></div><div class="ds-assistant-message-main-content"><div class="ds-markdown"><p>Latest answer.</p><p>Second paragraph.</p></div></div>'],
 ['Grok', 'https://grok.com/c/example', '<article data-testid="assistant-message"><div class="response-content-markdown"><p>Previous answer.</p></div></article><article data-testid="user-message"><div class="response-content-markdown"><p>User question.</p></div></article><article data-testid="assistant-message"><div class="thinking-container"><p>Reasoning.</p></div><div data-response-markdown><p>Latest answer.</p></div></article>'],
 ['Grok legacy markup', 'https://grok.com/chat/example', '<div class="items-end"><div class="response-content-markdown"><p>User question.</p></div></div><div class="response-content-markdown"><p>Latest answer.</p></div>'],
 ['Google AI Mode', 'https://www.google.com/search?udm=50&q=example', '<div data-subtree="aimc"><div data-container-id="main-col"><p>Previous answer.</p></div></div><div data-subtree="aimc"><div data-container-id="main-col"><p>Latest answer.</p></div><div data-container-id="side-col"><p>Source card.</p></div></div>'],
 ['Google AI Overview', 'https://www.google.com/search?q=example', '<div id="m-x-content"><p>Latest answer.</p></div><div id="search"><p>Search result.</p></div>'],
];

test('the content script extracts the latest AI answer on supported sites', async t => {
 const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chromium' });
 t.after(() => browser.close());
 const context = await browser.newContext();
 const page = await context.newPage();
 await page.addInitScript(() => {
  const noop = () => {};
  window.chrome = {
   runtime: { id: 'test', onMessage: { addListener(fn) { window.extract = (mode, ui = 'en') => new Promise(resolve => fn({ v: 1, action: 'EXTRACT', mode, config: { ui } }, { id: 'test' }, resolve)); }, removeListener: noop } },
   storage: { onChanged: { addListener: noop, removeListener: noop }, local: { get: async () => ({ config: {} }) } },
  };
 });
 async function extract(url, html, ui = 'en') {
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8">' + html }));
  await page.goto(url);
  await page.addScriptTag({ path: resolve('dist/content.js') });
  const result = await page.evaluate(ui => window.extract('answer', ui), ui);
  await page.unroute(url);
  return result;
 }
 for (const [name, url, html] of fixtures) {
  await t.test(name, async () => {
   const result = await extract(url, html);
   assert.equal(result.text, html.includes('Second paragraph.') ? 'Latest answer.\n\nSecond paragraph.' : 'Latest answer.');
   assert.equal(result.index, 0);
  });
 }
 await t.test('hidden alternate answers and ordinary search results are ignored', async () => {
  const result = await extract('https://grok.com/c/hidden', '<article data-testid="assistant-message"><p>Latest answer.</p></article><article hidden data-testid="assistant-message"><p>Hidden answer.</p></article>');
  assert.equal(result.text, 'Latest answer.');
  const missing = await extract('https://www.google.com/search?q=ordinary', '<div id="search"><p>Search result.</p></div>', 'uk');
  assert.equal(missing.error, 'READ_AI_NOT_FOUND');
 });
});

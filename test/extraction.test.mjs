import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

import {
  aiPlatform,
  collectBlocks,
  hiddenSelector,
  latestAnswer,
} from '../src/extraction.js';

import { readError } from '../src/read-errors.js';

// ============================================================================
// Хелпери
// ============================================================================

const isVisible = el =>
  !el.closest(`${hiddenSelector}, [style="display:none"]`);

function parseDoc(html) {
  return parseHTML(`<html><body>${html}</body></html>`).document;
}

function extractAnswer(url, html) {
  const location = new URL(url);
  const document = parseDoc(html);
  return latestAnswer(document, location.hostname, isVisible, location);
}

const getTexts = result => result.blocks?.map(block => block.text);

// ============================================================================
// Тестові фікстури
// ============================================================================

const PLATFORM_CASES = [
  {
    name: 'ChatGPT',
    url: 'https://chatgpt.com/c/test',
    html: `
      <article data-turn="assistant">
        <div data-message-author-role="assistant">
          <div class="markdown"><p>Old.</p></div>
        </div>
      </article>
      <div data-message-author-role="user">Prompt</div>
      <article data-turn="assistant">
        <div data-message-author-role="assistant">
          <div class="markdown"><p>New.</p><button>Copy</button></div>
        </div>
        <div>Feedback</div>
      </article>
    `,
  },
  {
    name: 'ChatGPT Work',
    url: 'https://chatgpt.com/c/test',
    html: `
      <div data-markdown-text-style="assistant-message"><p>Old.</p></div>
      <div data-message-author-role="user">Prompt</div>
      <div data-markdown-text-style="assistant-message"><p>New.</p></div>
      <div data-markdown-text-style="assistant-message" data-markdown-text-tone="tertiary">Thinking</div>
    `,
  },
  {
    name: 'Claude',
    url: 'https://claude.ai/chat/test',
    html: `
      <div data-is-streaming="false">
        <div class="font-claude-response"><p>Old.</p></div>
      </div>
      <div data-testid="user-message">Prompt</div>
      <div data-cds="AssistantMessage">
        <div data-perf-reply-text>
          <div class="font-claude-response"><p>New.</p></div>
        </div>
        <button>Copy</button>
      </div>
    `,
  },
  {
    name: 'Gemini',
    url: 'https://gemini.google.com/app/test',
    html: `
      <model-response><message-content>Old.</message-content></model-response>
      <user-query>Prompt</user-query>
      <model-response>
        <div class="model-response-text">
          <message-content><p>New.</p></message-content>
        </div>
        <button>Copy</button>
      </model-response>
    `,
  },
  {
    name: 'Grok (modern)',
    url: 'https://grok.com/c/test',
    html: `
      <article data-testid="assistant-message">
        <div data-response-markdown>Old.</div>
      </article>
      <article data-testid="user-message">
        <div data-response-markdown>Prompt</div>
      </article>
      <article data-testid="assistant-message">
        <div class="thinking-container">Thinking</div>
        <div data-response-markdown><p>New.</p></div>
        <div data-no-copy>Excluded</div>
      </article>
    `,
  },
  {
    name: 'Grok (legacy)',
    url: 'https://grok.com/c/test',
    html: `
      <div class="items-start">
        <div class="message-bubble">
          <div class="response-content-markdown">Old.</div>
        </div>
      </div>
      <div class="items-end">
        <div class="message-bubble">
          <div class="response-content-markdown">Prompt</div>
        </div>
      </div>
      <div class="items-start">
        <div class="message-bubble" role="article" aria-label="Grok">
          <div class="response-content-markdown"><p>New.</p></div>
        </div>
      </div>
    `,
  },
  {
    name: 'DeepSeek',
    url: 'https://chat.deepseek.com/chat/s/test',
    html: `
      <div class="ds-message"><div class="ds-markdown">Old.</div></div>
      <div class="ds-message" data-message-role="user">Prompt</div>
      <div class="ds-message">
        <div class="ds-think-content"><div class="ds-markdown">Thinking</div></div>
        <div>Thinking completed</div>
        <div class="ds-markdown"><p>New.</p></div>
        <button>Copy</button>
      </div>
    `,
  },
  {
    name: 'Meta AI',
    url: 'https://www.meta.ai/prompt/test',
    html: `
      <div data-message-item>Old.</div>
      <div data-message-item data-user-message>Prompt</div>
      <div data-message-item><p>New.</p><button>Copy</button></div>
      <div data-message-item data-message-type="user">New prompt</div>
    `,
  },
  {
    name: 'Kimi',
    url: 'https://www.kimi.com/chat/test',
    html: `
      <div class="chat-content-item chat-content-item-assistant">
        <div class="markdown">Old.</div>
      </div>
      <div class="chat-content-item chat-content-item-user">
        <div class="markdown">Prompt</div>
      </div>
      <div class="chat-content-item chat-content-item-assistant">
        <div class="toolcall-container"><div class="markdown">Tool</div></div>
        <div class="markdown"><p>New.</p></div>
      </div>
    `,
  },
  {
    name: 'Google AI Mode',
    url: 'https://www.google.com/search?sourceid=chrome&udm=50&aep=42&source=chrome.crn.rb',
    html: `
      <div data-aim="1">
        <div class="VndcI">Prompt</div>
        <div class="CKgc1d"><div class="mZJni">Old.</div></div>
        <div class="VndcI">Next prompt</div>
        <div class="CKgc1d">
          <div class="mZJni"><p>New.</p></div>
          <div>Sources</div>
        </div>
      </div>
    `,
  },
];

const EMPTY_OR_PENDING_CASES = [
  {
    label: 'Grok: only user prompts',
    url: 'https://grok.com/',
    html: `
      <div data-testid="user-message">Prompt</div>
      <div class="items-end">
        <div class="message-bubble">
          <div class="response-content-markdown">Prompt</div>
        </div>
      </div>
    `,
  },
  {
    label: 'DeepSeek: only thinking block without answer',
    url: 'https://chat.deepseek.com/',
    html: `
      <div class="ds-message">Prompt</div>
      <div class="ds-message">
        <div class="ds-think-content"><div class="ds-markdown">Thinking</div></div>
      </div>
    `,
  },
  {
    label: 'Kimi: only user message',
    url: 'https://www.kimi.com/',
    html: `
      <div class="chat-content-item chat-content-item-user">
        <div class="markdown">Prompt</div>
      </div>
    `,
  },
  {
    label: 'Meta AI: only user prompts',
    url: 'https://www.meta.ai/',
    html: `
      <div data-message-item data-user-message>Prompt</div>
      <div data-message-item data-message-type="user">Prompt</div>
    `,
  },
  {
    label: 'Google AI Mode: only prompt without response',
    url: 'https://www.google.com/search?udm=50',
    html: `<div class="VndcI">Prompt</div>`,
  },
];

// ============================================================================
// Набори тестів
// ============================================================================

describe('latestAnswer: платформа та вибір останньої відповіді', () => {
  for (const { name, url, html } of PLATFORM_CASES) {
    test(`${name} читає лише останню видиму відповідь`, () => {
      assert.deepEqual(getTexts(extractAnswer(url, html)), ['New.']);
    });
  }

  test('Google AI Mode працює після SPA-переходу за маркером [data-aim="1"]', () => {
    const result = extractAnswer(
      'https://www.google.com/search?q=hello',
      '<div data-aim="1"><div class="CKgc1d"><div class="mZJni">New.</div></div></div>'
    );
    assert.deepEqual(getTexts(result), ['New.']);
  });
});

describe('latestAnswer: фільтрація нецільових сторінок та порожніх станів', () => {
  test('ігнорує звичайний пошук Google та підробні домени', () => {
    assert.equal(
      extractAnswer(
        'https://www.google.com/search?q=hello',
        '<div class="CKgc1d"><div class="mZJni">Snippet</div></div>'
      ).error,
      'READ_AI_NOT_FOUND'
    );

    assert.equal(
      extractAnswer(
        'https://www.google.com/?udm=50',
        '<div class="CKgc1d"><div class="mZJni">Snippet</div></div>'
      ).error,
      'READ_AI_NOT_FOUND'
    );

    assert.equal(
      extractAnswer(
        'https://grok.com.example.org/',
        '<div data-testid="assistant-message">Fake</div>'
      ).error,
      'READ_AI_UNSUPPORTED'
    );

    assert.equal(aiPlatform('notkimi.com'), null);
  });

  for (const { label, url, html } of EMPTY_OR_PENDING_CASES) {
    test(`повертає READ_AI_NOT_FOUND (${label})`, () => {
      assert.equal(extractAnswer(url, html).error, 'READ_AI_NOT_FOUND');
    });
  }
});

describe('collectBlocks: парсинг DOM-структури та діапазонів', () => {
  test('зберігає порядок фрагментів відповіді та пропускає приховані елементи', () => {
    const result = extractAnswer(
      'https://grok.com/',
      `
        <article data-testid="assistant-message">
          <div data-response-markdown><p>First.</p></div>
          <div data-no-copy>Controls</div>
          <div data-response-markdown>
            <p hidden>Invisible</p>
            <p>Second.</p>
          </div>
        </article>
      `
    );
    assert.deepEqual(getTexts(result), ['First.', 'Second.']);
  });

  test('коректно обробляє вкладені списки, inline-теги, переноси та ranges', () => {
    const document = parseDoc(`
      <main>
        First <strong>part</strong>
        <p>Paragraph.</p>
        After.
        <ul>
          <li>Parent
            <ul><li>Child</li></ul>
            Tail
          </li>
        </ul>
        <div>Line 1<br>Line 2</div>
        <div role="button">Action</div>
        <p style="display:none">Invisible</p>
      </main>
    `);

    const blocks = collectBlocks(document.querySelector('main'), isVisible);

    assert.deepEqual(
      blocks.map(b => b.text),
      [
        'First part',
        'Paragraph.',
        'After.',
        'Parent',
        'Child',
        'Tail',
        'Line 1',
        'Line 2',
      ]
    );

    for (const block of blocks) {
      const joinedNodes = block.ranges.map(r => r.node.nodeValue).join('');
      const sliced = joinedNodes.slice(
        block.start,
        block.start + block.text.length
      );
      assert.equal(sliced, block.text);
    }
  });
});

describe('readError: локалізація повідомлень про помилки', () => {
  const ERROR_KEYS = [
    'READ_AI_UNSUPPORTED',
    'READ_AI_NOT_FOUND',
    'READ_NO_TEXT',
    'READ_NO_SELECTION',
    'READ_NO_TAB',
    'READ_PAGE_BLOCKED',
  ];

  test('повертає локалізований опис для uk, ru та en', () => {
    for (const lang of ['uk', 'ru', 'en']) {
      for (const key of ERROR_KEYS) {
        assert.notEqual(readError(key, lang), key);
      }
    }
  });

  test('залишає невідомі системні помилки без змін', () => {
    assert.equal(readError('Network error', 'uk'), 'Network error');
  });
});

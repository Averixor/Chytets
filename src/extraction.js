// Keep all extraction local. Never use prompts, chat history APIs or the whole page
// as a fallback for "latest AI answer".

// ============================================================
// 1. Селекторы: что никогда не читаем и что считаем блоком текста.
// ============================================================
export const hiddenSelector = 'script,style,noscript,button,input,textarea,select,nav,footer,aside,svg,canvas,[role=navigation],[role=dialog],[role=toolbar],[role=button],[aria-hidden=true],[hidden],[data-no-copy],.cookie-banner,.advertisement,.ad,.ads,[data-chytets]';
export const blockSelector = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,td,th,dd,dt,figcaption';
const containerSelector = 'div,section,article,main,[role=main]';

// ============================================================
// 2. Реестр платформ: как выглядит ход ассистента и где внутри
//    него лежит контент. required: нет корня контента - scope
//    пропускается, а не читается целиком.
// ============================================================
const EXPLICIT_ASSISTANT = [
  '[data-testid="assistant-message"]',
  '[data-message-author-role="assistant"]',
  '[data-message-role="assistant"]',
  '[data-turn="assistant"]',
  '[data-author="assistant"]',
  '[data-message-type="assistant"]',
  '[data-message-author="assistant"]',
].join(',');

const USER_SELECTOR = [
  '[data-testid="user-message"]',
  '[data-message-author-role="user"]',
  '[data-message-role="user"]',
  '[data-author="user"]',
  '[data-turn="user"]',
  '[data-message-type="user"]',
  '[data-message-author="user"]',
  '[data-user-message]',
  '[class~="group/user-message"]',
  '.chat-content-item-user',
  '.user-content',
  '.segment-user',
  'user-query',
  '.VndcI',
].join(',');

const REASONING_SELECTOR = [
  '.thinking-container',
  '.ds-think-content',
  '[class*="think-content"]',
  '[class*="thinking-content"]',
  '[data-testid="thinking-content"]',
  '[data-message-role="reasoning"]',
  '[data-markdown-text-tone="tertiary"]',
  '.toolcall-container',
  '.tool-call-container',
].join(',');

// Текст внутри этих поддеревьев не читается никогда: промпты
// пользователя и рассуждения/вызовы инструментов модели.
const EXCLUDED_SELECTOR = `${USER_SELECTOR},${REASONING_SELECTOR}`;

const GROK_CONTENT = '[data-response-markdown],.response-content-markdown';

const PLATFORMS = {
  chatgpt: {
    turn: [EXPLICIT_ASSISTANT, 'article[data-turn="assistant"]',
      '[data-markdown-text-style="assistant-message"]:not([data-markdown-text-tone="tertiary"])'].join(','),
    content: '.markdown,[data-markdown-text-style="assistant-message"]',
  },
  claude: {
    turn: [EXPLICIT_ASSISTANT, '[data-cds="AssistantMessage"]', '.font-claude-response'].join(','),
    content: '[data-perf-reply-text],.font-claude-response',
  },
  gemini: {
    turn: [EXPLICIT_ASSISTANT, 'model-response', '.model-response-text'].join(','),
    content: '.model-response-text,message-content,.response-content .markdown',
  },
  grok: {
    turn: [EXPLICIT_ASSISTANT, '.message-bubble.assistant',
      '[data-message-bubble][aria-label="Grok" i]',
      '.message-bubble[aria-label="Grok" i]',
      '.message-bubble[role="article"][aria-label^="Grok" i]'].join(','),
    content: GROK_CONTENT,
  },
  deepseek: {
    turn: [EXPLICIT_ASSISTANT, '.ds-message:has(.ds-markdown)',
      '.ds-assistant-message-main-content'].join(','),
    content: '.ds-markdown',
    required: true,
  },
    meta: {
    turn: [EXPLICIT_ASSISTANT, '[class~="group/assistant-message"]',
      '[data-message-item]:not([data-user-message]):not([data-message-type="user"])'].join(','),
    content: '.markdown,[data-response-markdown]',
  },
  kimi: {
    turn: [EXPLICIT_ASSISTANT, '.chat-content-item-assistant',
      '.chat-content-item:not(.chat-content-item-user):has(.markdown)'].join(','),
    content: '.markdown',
    required: true,
  },
  google: {
    turn: '.CKgc1d,[data-subtree="aimc"] [data-container-id="main-col"],#m-x-content',
    content: '.mZJni,[data-container-id="main-col"],#m-x-content',
    required: true,
  },
};

// ============================================================
// 3. Определение платформы по хосту.
// ============================================================
const hostMatches = (host, domain) => host === domain || host.endsWith('.' + domain);

const HOST_RULES = [
  ['grok', ['grok.com']],
  ['chatgpt', ['chatgpt.com', 'chat.openai.com']],
  ['claude', ['claude.ai']],
  ['gemini', ['gemini.google.com']],
  ['deepseek', ['chat.deepseek.com']],
  ['meta', ['meta.ai']],
  ['kimi', ['kimi.com', 'kimi.ai', 'kimi.moonshot.cn']],
];
// Google - только точный список: поддомены google.com это другие
// продукты, а не AI-поиск.
const GOOGLE_HOSTS = new Set(['google.com', 'www.google.com', 'google.com.ua', 'www.google.com.ua']);

export function aiPlatform(host) {
  const normalized = String(host || '').trim().toLowerCase().replace(/\.$/, '');
  for (const [platform, domains] of HOST_RULES)
    if (domains.some(domain => hostMatches(normalized, domain))) return platform;
  return GOOGLE_HOSTS.has(normalized) ? 'google' : null;
}

// ============================================================
// 4. Контекст чтения: visible/allowed с кэшем на один вызов.
//    Экстракция синхронная, DOM за время вызова не меняется,
//    поэтому кэш не может устареть.
// ============================================================
const queryAll = (root, selector) => [...root.querySelectorAll(selector)];

function memoizeByElement(fn) {
  const cache = new WeakMap();
  return el => {
    if (!cache.has(el)) cache.set(el, !!fn(el));
    return cache.get(el);
  };
}

function createReadContext(visible) {
  const isVisible = memoizeByElement(visible);
  const isAllowed = memoizeByElement(
    el => isVisible(el) && !el.closest(EXCLUDED_SELECTOR));
  return { isVisible, isAllowed };
}

// Оставляет только внешние элементы: вложенные кандидаты того же
// сообщения не должны читаться второй раз.
function outermost(nodes) {
  const set = new Set(nodes);
  const seen = new Set();
  return nodes.filter(el => {
    if (seen.has(el)) return false;
    seen.add(el);
    for (let p = el.parentElement; p; p = p.parentElement)
      if (set.has(p)) return false;
    return true;
  });
}

// ============================================================
// 5. Особые случаи платформ, изолированные от общего алгоритма.
// ============================================================
const GOOGLE_AI_MARKERS =
  '[data-aim="1"] .CKgc1d .mZJni,[data-subtree="aimc"] [data-container-id="main-col"],#m-x-content';

function isGoogleAiSearch(doc, loc) {
  if (loc?.pathname !== '/search') return false;
  // udm=50 - AI Mode; иначе требуем видимый AI Overview на странице.
  if (new URLSearchParams(loc?.search || '').get('udm') === '50') return true;
  return !!doc.querySelector(GOOGLE_AI_MARKERS);
}

function grokCandidates(doc, ctx, candidates) {
  // Old Grok: markdown in a left-aligned bubble; never read a right-aligned prompt.
  const legacy = queryAll(doc, '.message-bubble,[data-message-bubble]').filter(el =>
    ctx.isAllowed(el)
    && !el.closest('.items-end')
    && el.closest('.items-start')
    && (el.matches(GROK_CONTENT) || el.querySelector(GROK_CONTENT)));

  const accepted = new Set([...candidates, ...legacy]);
  // Пересобираем в порядке документа: legacy и явные кандидаты
  // должны перемежаться так, как стоят на странице.
  const ordered = queryAll(doc,
    `${PLATFORMS.grok.turn},.message-bubble,[data-message-bubble]`)
    .filter(el => accepted.has(el));
  if (ordered.length) return ordered;

  if (!doc.querySelector('.items-end .response-content-markdown')) return ordered;
  return queryAll(doc, '.response-content-markdown')
    .filter(el => ctx.isAllowed(el) && !el.closest('.items-end'));
}

// ============================================================
// 6. Поиск ходов ассистента: последний первым.
// ============================================================
function contentRoots(scope, rules, ctx) {
  const found = [
    ...(scope.matches(rules.content) ? [scope] : []),
    ...scope.querySelectorAll(rules.content),
  ].filter(ctx.isAllowed);
  const roots = outermost(found);
  if (roots.length) return roots;
  return rules.required ? [] : [scope];
}

function findAssistantScopes(doc, host, ctx, loc) {
  const platform = aiPlatform(host);
  const rules = PLATFORMS[platform];
  if (!rules) return [];
  if (platform === 'google' && !isGoogleAiSearch(doc, loc)) return [];

  let candidates = queryAll(doc, rules.turn).filter(ctx.isAllowed);
  if (platform === 'grok') candidates = grokCandidates(doc, ctx, candidates);

  return outermost(candidates).reverse()
    .map(scope => ({ scope, roots: contentRoots(scope, rules, ctx) }));
}

export function assistantScopes(doc, host, visible, loc = doc.location) {
  return findAssistantScopes(doc, host, createReadContext(visible), loc);
}

// ============================================================
// 7. Сборка блоков текста с офсетами текстовых узлов.
//    ranges + start - контракт с подсветкой: по ним сегмент
//    отображается обратно в DOM. Не ломать.
//    canRead решает, чей текст вообще можно брать: latestAnswer
//    передаёт сюда строгий allowed, обычный visible - для статей.
// ============================================================
export function collectBlocks(scope, canRead) {
  const readable = memoizeByElement(canRead);
  if (!scope || !readable(scope)) return [];

  const out = [];
  const ownerCache = new WeakMap();
  let current = null;

  function finish() {
    if (!current) return;
    const { el, raw, ranges } = current;
    const text = raw.trim();
    if (text) out.push({ el, text, ranges, start: raw.length - raw.trimStart().length });
    current = null;
  }

  function ownerFor(parent) {
    if (!ownerCache.has(parent)) {
      const block = parent.closest(blockSelector);
      const container = parent.closest(containerSelector);
      ownerCache.set(parent,
        block && scope.contains(block) ? block
        : container && scope.contains(container) ? container
        : scope);
    }
    return ownerCache.get(parent);
  }

  function append(node) {
    const parent = node.parentElement;
    const value = node.nodeValue || '';
    if (!parent || !value || !readable(parent)) return;
    const owner = ownerFor(parent);
    if (current?.el !== owner) {
      if (!value.trim()) return; // пробелы между блоками - не блок
      finish();
      current = { el: owner, raw: '', ranges: [] };
    }
    const start = current.raw.length;
    current.raw += value;
    current.ranges.push({ node, start, end: current.raw.length });
  }

  // Retain text-node offsets for highlighting, and keep nested lists, plain
  // DIV text, inline formatting and paragraph order rather than leaf-only text.
  // Итеративно: глубина DOM чатов рекурсию не прощает.
  const stack = [scope];
  while (stack.length) {
    const node = stack.pop();
    if (node.nodeType === 3) { append(node); continue; }
    if (node.nodeType === 1) {
      if (node.matches(hiddenSelector)) continue;
      if (node.tagName === 'BR') { finish(); continue; }
    }
    const children = node.childNodes;
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  finish();
  return out;
}

// ============================================================
// 8. Последний ответ ассистента. Никакого фолбэка на страницу.
// ============================================================
export function latestAnswer(doc, host, visible, loc = doc.location) {
  if (!aiPlatform(host)) return { error: 'READ_AI_UNSUPPORTED' };
  const ctx = createReadContext(visible);
  for (const { scope, roots } of findAssistantScopes(doc, host, ctx, loc)) {
    const blocks = roots.flatMap(root => collectBlocks(root, ctx.isAllowed));
    if (blocks.length) return { scope, blocks };
  }
  return { error: 'READ_AI_NOT_FOUND' };
}
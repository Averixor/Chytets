import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { message, settings } from '../dist/core.js';
import { createContextGuard } from '../dist/context.js';
import 'fake-indexeddb/auto';

// --- Константи ---
const base = 'chrome-extension://chytets-test/';

const sender = { id: 'test', url: base + 'popup.html' };
const content = {
  id: 'test',
  url: 'https://claude.ai/chat/example',
  tab: { id: 7 },
};
const offSender = { id: 'test', url: base + 'offscreen.html' };

// --- Сховище ---
const log = [];

const storage = {
  local: {
    config: { autoRead: true, shortcutsEnabled: true },
  },
  session: {
    reading: {
      text: 'OLD',
      state: { sessionId: 'old', status: 'playing' },
    },
  },
};

const area = name => ({
  async get(keys) {
    const values = storage[name];

    return Object.fromEntries(
      (Array.isArray(keys) ? keys : [keys])
        .filter(k => k in values)
        .map(k => [k, structuredClone(values[k])])
    );
  },

  async set(obj) {
    Object.assign(storage[name], structuredClone(obj));
  },

  async remove(keys) {
    for (const k of Array.isArray(keys) ? keys : [keys]) {
      delete storage[name][k];
    }
  },
});

const event = () => ({
  listeners: [],
  addListener(f) {
    this.listeners.push(f);
  },
});

// --- Стан ---
let extractError;
let current = { status: 'idle', sessionId: null };
let hasOffscreen = true;
let reg = [{ id: 'chytets-ai' }];
let commandEvents;

// --- Мок Chrome ---
const mock = {
  runtime: {
    id: 'test',
    getURL: p => base + p,
    onInstalled: event(),
    onMessage: event(),

    async getContexts() {
      return hasOffscreen ? [{}] : [];
    },

    async sendMessage(m) {
      log.push(m);
      if (m.to !== 'off') return { ok: true };

      switch (m.cmd) {
        case 'START':
          current = {
            sessionId: m.data.sessionId,
            status: m.data.restore ? 'paused' : 'playing',
            tabId: m.data.tabId,
          };
          break;

        case 'STOP':
          current = { status: 'stopped', sessionId: null };
          break;

        case 'PAUSE':
          current = { ...current, status: 'paused' };
          break;

        case 'RESUME':
        case 'TOGGLE':
          current = { ...current, status: 'playing' };
          break;
      }

      return { ok: true, state: current };
    },
  },

  storage: {
    local: area('local'),
    session: area('session'),
  },

  scripting: {
    async getRegisteredContentScripts() {
      return reg;
    },

    async unregisterContentScripts({ ids }) {
      log.push({ unregistered: ids });
      reg = [];
    },

    async executeScript() {
      log.push({ inject: true });
    },
  },

  offscreen: {
    async createDocument() {
      hasOffscreen = true;
      log.push({ create: true });
    },

    async closeDocument() {
      hasOffscreen = false;
      log.push({ close: true });
    },
  },

  contextMenus: {
    onClicked: event(),
    removeAll: fn => fn(),
    create() {},
  },

  commands: {
    onCommand: event(),
  },

  tabs: {
    onRemoved: event(),
    onUpdated: event(),

    async query() {
      return [{ id: 7 }];
    },

    async sendMessage(tab, m) {
      log.push({ tab, m });

      if (m.action === 'EXTRACT') {
        return extractError
          ? { error: extractError }
          : { text: 'Hello, manual text.', index: 0 };
      }

      return { ok: true };
    },
  },

  i18n: {
    getMessage: k => k,
  },

  action: {
    async setBadgeText() {},
    async setTitle() {},
  },
};

globalThis.chrome = mock;

// --- fetch для file: ---
const nativeFetch = globalThis.fetch;

globalThis.fetch = async url =>
  String(url).startsWith('file:')
    ? new Response(readFileSync(new URL(url)))
    : nativeFetch(url);

await import('../dist/background.js');

// --- Допоміжні ---
const deliver = (cmd, data = {}, s = sender) =>
  new Promise(resolve => {
    mock.runtime.onMessage.listeners[0](
      message('bg', cmd, data),
      s,
      resolve
    );
  });

const starts = () =>
  log.filter(x => x.to === 'off' && x.cmd === 'START');

const wait = () => new Promise(r => setTimeout(r, 25));

// --- Тест 1 ---
test('migration disables old automatic reading, hotkeys, persistent injection and old session', async () => {
  assert.equal((await deliver('STATE')).state.status, 'idle');
  assert.deepEqual(reg, []);
  assert.equal(storage.local.config.autoRead, false);
  assert.equal(storage.local.config.shortcutsEnabled, false);
  assert.equal(storage.session.reading, undefined);
  assert.equal(hasOffscreen, false);
  assert.equal(starts().length, 0);
});

// --- Тест 2 ---
test('site messages cannot read, even when legacy autoRead is imported or old script is present', async () => {
  assert.equal(settings({ autoRead: true }).autoRead, false);

  for (const s of [content, sender]) {
    const r = await deliver('READ', { mode: 'answer', automatic: true }, s);
    assert.equal(r.ok, false);
  }

  assert.equal(
    (await deliver('READ', { mode: 'answer' }, content)).ok,
    false
  );
  assert.equal(
    (await deliver('START', { text: 'unauthorized' }, content)).ok,
    false
  );

  await deliver('CONFIG', { config: { autoRead: true } });
  assert.equal(storage.local.config.autoRead, false);

  mock.commands.onCommand.listeners[0]('read-selection');
  await wait();

  assert.equal(starts().length, 0);
  assert.equal(log.filter(x => x.inject).length, 0);
});

// --- Тест 3 ---
test('only explicit UI can read, stop revokes session and stale worker messages cannot restore it', async () => {
  const r = await deliver('START', {
    text: 'Explicit test',
    config: { lang: 'en' },
  });

  assert.equal(r.ok, true);

  const id = r.state.sessionId;
  assert.equal(starts().length, 1);

  await deliver(
    'CHECKPOINT',
    { text: 'Explicit test', state: r.state, config: {} },
    offSender
  );
  await deliver('STATE');

  assert.equal(storage.session.reading.text, 'Explicit test');
  assert.equal((await deliver('TOGGLE', {}, content)).ok, false);
  assert.equal((await deliver('STOP')).state.status, 'stopped');

  await deliver(
    'CHECKPOINT',
    {
      text: 'stale',
      state: { sessionId: id, status: 'playing' },
      config: {},
    },
    offSender
  );

  await deliver(
    'EVENT',
    { state: { sessionId: id, status: 'playing', tabId: 7 } },
    offSender
  );

  for (const cmd of [
    'STATE', 'SEEK', 'STEP', 'PARAGRAPH', 'RESUME', 'TOGGLE',
  ]) {
    await deliver(cmd);
  }

  assert.equal(storage.session.reading, undefined);
  assert.equal(storage.session.manualSession, undefined);
  assert.equal(starts().length, 1);

  assert.equal(
    log.some(x => x.m?.action === 'STATE' && x.m.state.status === 'playing'),
    false
  );
});

// --- Тест 4 ---
test('manual page reading binds the player before worker START', async () => {
  const r = await deliver('READ', { mode: 'page' });

  assert.ok(r.ok);
  assert.equal(starts().length, 2);

  const bind = log.findIndex(
    x => x.m?.action === 'BIND' && x.m.sessionId === r.state.sessionId
  );

  const start = log.findIndex(
    x =>
      x.to === 'off' &&
      x.cmd === 'START' &&
      x.data.sessionId === r.state.sessionId
  );

  assert.ok(bind >= 0 && bind < start);
  assert.equal((await deliver('STOP', { sessionId: 'old' }, content)).ok, false);
  assert.equal(
    (await deliver('STOP', { sessionId: r.state.sessionId }, content)).ok,
    true
  );
});

// --- Тест 5 ---
test('navigation away from source stops playback; unrelated tabs do not', async () => {
  const r = await deliver('READ', { mode: 'page' });

  assert.ok(r.ok);

  mock.tabs.onUpdated.listeners[0](99, { status: 'loading' });
  await wait();

  assert.equal((await deliver('STATE')).state.status, 'playing');

  mock.tabs.onUpdated.listeners[0](7, { status: 'loading' });
  await wait();

  assert.equal((await deliver('STATE')).state.status, 'idle');
});

// --- Тест 6 ---
test('context guard catches synchronous and asynchronous extension invalidation exactly once', async () => {
  let calls = 0;
  const api = { runtime: { id: 'ok' } };

  const g = createContextGuard(() => api, () => calls++);

  await assert.rejects(
    g.call(() => {
      throw Error('Extension context invalidated.');
    }),
    /invalidated/
  );

  assert.equal(g.alive(), false);
  assert.equal(calls, 1);

  await assert.rejects(g.call(() => Promise.resolve(1)), /invalidated/);
  assert.equal(calls, 1);

  const second = createContextGuard(() => api, () => calls++);

  await assert.rejects(
    second.call(() =>
      Promise.reject(Error('Extension context invalidated.'))
    ),
    /invalidated/
  );

  assert.equal(calls, 2);

  const normal = createContextGuard(() => api, () => calls++);

  await assert.rejects(
    normal.call(() => Promise.reject(Error('No receiving end'))),
    /receiving/
  );

  assert.equal(normal.alive(), true);
});

// --- Тест 7 ---
test('production content script has no MutationObserver or registration path; no persistent AI host permissions', () => {
  const src = readFileSync(
    new URL('../src/content.js', import.meta.url),
    'utf8'
  );

  assert.doesNotMatch(src, /MutationObserver|automatic\s*:\s*true/);

  assert.doesNotMatch(
    readFileSync(new URL('../src/background.js', import.meta.url), 'utf8'),
    /\.registerContentScripts\(/
  );

  const man = JSON.parse(
    readFileSync(new URL('../dist/manifest.json', import.meta.url), 'utf8')
  );

  assert.equal(man.version, '1.1.3');
  assert.equal(man.content_scripts, undefined);
  assert.equal(man.commands['read-selection'].suggested_key, undefined);

  assert.equal(
    man.optional_host_permissions.some(s =>
      /claude|chatgpt|gemini|grok|deepseek|meta\.ai|kimi|google\.com/.test(s)
    ),
    false
  );
});

// --- Тест 8 ---
test('failed AI extraction does not start playback or fall back to the page', async () => {
  const n = starts().length;
  extractError = 'READ_AI_NOT_FOUND';

  try {
    const r = await deliver('READ', { mode: 'answer' });

    assert.equal(r.ok, false);
    assert.equal(r.error, extractError);
    assert.equal(starts().length, n);
  } finally {
    extractError = undefined;
  }
});

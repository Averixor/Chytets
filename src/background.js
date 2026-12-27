import { message, validateMessage, settings } from './core.js';
import { installedCatalog } from './models.js';

// ============================================================
// 0. Константы и доменная модель
// ============================================================
const base = chrome.runtime.getURL('');
const offUrl = base + 'offscreen.html';

const IDLE = Object.freeze({
  status: 'idle', sessionId: null, index: 0, total: 0,
  elapsed: 0, duration: 0, estimate: 0, provider: 'wasm', error: null,
});
const stoppedState = (error = null) => ({ ...IDLE, status: 'stopped', error });
const isTerminal = s => ['idle', 'stopped', 'completed', 'error'].includes(s?.status);

const MENU = [
  ['selection', 'readSelection', ['selection']],
  ['article',   'readArticle',   ['page', 'selection']],
  ['page',      'readPage',      ['page', 'selection']],
  ['from',      'readFrom',      ['page', 'selection']],
  ['toggle',    'playPause',     ['all']],
  ['stop',      'stop',          ['all']],
  ['options',   'settings',      ['all']],
];
const label = k => chrome.i18n.getMessage(k) || k;

class AppError extends Error {
  constructor(code) { super(code); this.code = code; }
}

// ============================================================
// 1. Очередь: все мутации сессии идут строго по порядку.
//    EVENT вне очереди - он только relay-ит, ничего не меняет.
// ============================================================
let chain = Promise.resolve();
const enqueue = fn => (chain = chain.catch(() => {}).then(fn));

// ============================================================
// 2. Session: единственное место, которое трогает
//    chrome.storage.session (manualSession + reading).
// ============================================================
const session = {
  async current() {
    return (await chrome.storage.session.get('manualSession')).manualSession ?? null;
  },

  // Новая сессия: старый чекпоинт умирает до выдачи прав новой.
  // Все операции сессии и CHECKPOINT уже сериализованы в enqueue().
  async begin(sessionId, tabId) {
    await chrome.storage.session.remove('manualSession');
    await chrome.storage.session.remove('reading');
    await chrome.storage.session.set({ manualSession: { sessionId, tabId } });
  },

  // Отзыв прав ПЕРВЫМ. Поздние сообщения не воскресят чтение.
  async revoke() {
    await chrome.storage.session.remove('manualSession');
    await chrome.storage.session.remove('reading');
  },

  async checkpoint() {
    const { reading, manualSession } =
      await chrome.storage.session.get(['reading', 'manualSession']);
    return reading?.state?.sessionId === manualSession?.sessionId ? reading : null;
  },

  // Вызывается только из offscreen, уже внутри очереди роутера.
  async saveCheckpoint(d) {
    const gate = await this.current();
    const id = d.clear ? d.sessionId : d.state?.sessionId;
    if (!gate || id !== gate.sessionId) return;

    const old = (await chrome.storage.session.get('reading')).reading;
    if (d.clear) {
      if (!old || old.state?.sessionId === id)
        await chrome.storage.session.remove('reading');
      return;
    }
    if (typeof d.text === 'string')
      await chrome.storage.session.set({ reading: { text: d.text, config: d.config, state: d.state } });
    else if (old?.state?.sessionId === id)
      await chrome.storage.session.set({ reading: { ...old, config: d.config, state: d.state } });
  },

  async patchCheckpointConfig(config) {
    const cp = await this.checkpoint();
    if (cp?.text) await chrome.storage.session.set({ reading: { ...cp, config } });
  },
};

// ============================================================
// 3. Offscreen: тупой транспорт. Не знает про idle и сессии.
//    send()    - создать документ, если нет, и отправить
//    trySend() - null, если документа нет; ничего не создаёт
// ============================================================
const offscreen = {
  creating: null,

  async exists() {
    const ctx = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [offUrl],
    });
    return ctx.length > 0;
  },

  ensure() {
    if (this.creating) return this.creating;
    this.creating = (async () => {
      if (!await this.exists())
        await chrome.offscreen.createDocument({
          url: 'offscreen.html',
          reasons: ['AUDIO_PLAYBACK', 'WORKERS'],
          justification: 'Play explicitly requested local speech and run the Piper inference worker.',
        });
    })().finally(() => { this.creating = null; });
    return this.creating;
  },

  async send(cmd, data = {}) {
    if (!await this.exists()) await this.ensure();
    try {
      return await chrome.runtime.sendMessage(message('off', cmd, data));
    } catch (e) {
      if (await this.exists()) throw e;
      await this.ensure();
      return chrome.runtime.sendMessage(message('off', cmd, data));
    }
  },

  async trySend(cmd, data = {}) {
    if (!await this.exists()) return null;
    return chrome.runtime.sendMessage(message('off', cmd, data)).catch(() => null);
  },

  async close() {
    if (await this.exists()) await chrome.offscreen.closeDocument();
  },
};

// ============================================================
// 4. Relay: состояние -> таб (подсветка/плеер) и UI (popup).
// ============================================================
let lastRelayedTabId = null;

async function isReaderPage(tabId) {
  const contexts = await chrome.runtime.getContexts({ tabIds: [tabId], contextTypes: ['TAB'] });
  return contexts.some(c => c.tabId === tabId &&
    ['options.html', 'export.html', 'popup.html'].some(page =>
      c.documentUrl?.split(/[?#]/)[0] === base + page));
}

async function sendToReader(tabId, payload) {
  if (await isReaderPage(tabId))
    return chrome.runtime.sendMessage({ ...payload, readerTab: tabId });
  return chrome.tabs.sendMessage(tabId, payload);
}

function resetTab(tabId) {
  if (Number.isInteger(tabId))
    void sendToReader(tabId, { v: 1, action: 'RESET' }).catch(() => {});
}

function relay(state) {
  if (lastRelayedTabId != null && lastRelayedTabId !== state.tabId)
    resetTab(lastRelayedTabId);
  lastRelayedTabId = state.tabId ?? null;
  if (state.tabId != null)
    void sendToReader(state.tabId, { v: 1, action: 'STATE', state }).catch(() => {});
  void chrome.runtime.sendMessage(message('ui', 'EVENT', { state })).catch(() => {});
}

// ============================================================
// 5. Config
// ============================================================
const appConfig = async () =>
  settings((await chrome.storage.local.get('config')).config);

// ============================================================
// 6. Player: бизнес-логика. Единственный, кто решает,
//    что значит "нет offscreen" для каждой команды.
// ============================================================
const player = {
  async getState() {
    const gate = await session.current();
    if (!gate?.sessionId) return { ok: true, state: IDLE };

    const live = await offscreen.trySend('STATE');
    if (live?.state?.sessionId === gate.sessionId) return live;

    const cp = await session.checkpoint();
    if (!cp?.text) return { ok: true, state: IDLE };
    return {
      ok: true,
      state: cp.state.status === 'completed'
        ? cp.state
        : { ...cp.state, status: 'paused', error: 'Offscreen was closed; Resume restores the current sentence.' },
    };
  },

  async restore() {
    const cp = await session.checkpoint();
    if (!cp?.text || (isTerminal(cp.state) && cp.state.status !== 'completed')) return false;
    const r = await offscreen.send('START', {
      ...cp, sessionId: cp.state.sessionId,
      tabId: cp.state.tabId, index: cp.state.status === 'completed' ? 0 : cp.state.index, restore: true,
    });
    if (!r?.ok) throw new Error(r?.error || 'Restore failed');
    return true;
  },

  async start(text, config, tabId = null, index = 0) {
    if (typeof text !== 'string' || !text.trim()) throw new AppError('READ_NO_TEXT');

    const sessionId = crypto.randomUUID();
    const prior = await session.current();
    if (prior?.tabId != null && prior.tabId !== tabId) resetTab(prior.tabId);

    await session.begin(sessionId, tabId);
    try {
      if (tabId !== null)
        await sendToReader(tabId, { v: 1, action: 'BIND', sessionId, config }).catch(() => {});

      const r = await offscreen.send('START', { text, config, tabId, index, sessionId });
      if (!r?.ok) throw new Error(r?.error || 'Cannot start');

      if (tabId !== null && config.floating) await this.showFloating(tabId, sessionId, config);
      return r;
    } catch (e) {
      await this.stop().catch(() => {});
      throw e;
    }
  },

  // Плавающий плеер показываем только если сессия ещё та же
  // и воркер не успел завершиться, пока грузился каталог.
  async showFloating(tabId, sessionId, config) {
    try {
      const models = await installedCatalog();
      const current = await this.getState();
      if (current.state?.sessionId === sessionId && !isTerminal(current.state))
        void sendToReader(tabId, {
          v: 1, action: 'DISPLAY', state: current.state, config, models,
        }).catch(() => {});
    } catch (e) {
      console.warn('Player unavailable', e.message);
    }
  },

  async stop() {
    const gate = await session.current();
    await session.revoke(); // права отозваны до отмены воркера
    let r = null;
    try {
      r = await offscreen.trySend('STOP');
    } finally {
      resetTab(gate?.tabId);
      relay(stoppedState());
    }
    return { ok: true, state: stoppedState(r?.error || null) };
  },

  // RESUME/TOGGLE могут воскресить закрытый offscreen из чекпоинта.
  // SEEK/STEP/PARAGRAPH - никогда: навигация не запускает инференс.
  async navigate(cmd, data = {}) {
    const gate = await session.current();
    if (!gate) return { ok: true, state: IDLE };

    const live = await offscreen.trySend('STATE');
    if (live?.state?.sessionId !== gate.sessionId) {
      const canRestore = ['RESUME', 'TOGGLE'].includes(cmd) && await this.restore();
      if (!canRestore) return this.getState();
    }
    return (await offscreen.trySend(cmd, data)) ?? this.getState();
  },

  async pause() {
    if (!await session.current()) return { ok: true, state: IDLE };
    return (await offscreen.trySend('PAUSE')) ?? this.getState();
  },

  async applyConfig(config) {
    await chrome.storage.local.set({ config });
    await session.patchCheckpointConfig(config);
    if (!await session.current()) return { ok: true, state: IDLE };
    return (await offscreen.trySend('CONFIG', { config })) ?? this.getState();
  },

  async exportText() {
    const gate = await session.current();
    if (!gate) return { ok: false, error: 'Start reading before exporting.' };
    const live = await offscreen.trySend('EXPORT');
    if (live?.text && live.state?.sessionId === gate.sessionId) return live;
    const cp = await session.checkpoint();
    return cp?.text
      ? { ok: true, text: cp.text, config: cp.config, state: cp.state }
      : { ok: false, error: 'Start reading before exporting.' };
  },

  async systemVoices(data) {
    return offscreen.send('SYSTEM_VOICES', data);
  },
};

// ============================================================
// 7. Reader: инжект content script и извлечение текста.
// ============================================================
const reader = {
  async inject(tabId) {
    if (await isReaderPage(tabId)) return;
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['readability/Readability.js', 'content.js'],
    });
  },

  async activeTab() {
    return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  },

  async readTab(tabId, mode, selectionText) {
    if (!Number.isInteger(tabId)) throw new AppError('READ_NO_TAB');
    const config = await appConfig();
    let result;
    try {
      await this.inject(tabId);
      result = await sendToReader(tabId, { v: 1, action: 'EXTRACT', mode, config });
    } catch (e) {
      if (selectionText && mode === 'selection') result = { text: selectionText };
      else throw new AppError('READ_PAGE_BLOCKED');
    }
    if (!result?.text?.trim() && selectionText && mode === 'selection')
      result = { text: selectionText, index: 0 };
    if (!result?.text?.trim()) throw new AppError(result?.error || 'READ_NO_TEXT');
    return player.start(result.text, config, tabId, result.index || 0);
  },

  async showPlayer() {
    const current = await player.getState();
    if (!current.state?.sessionId || (isTerminal(current.state) && current.state.status !== 'completed'))
      throw new Error('Start reading first');
    const tab = await this.activeTab();
    if (!tab?.id) throw new AppError('READ_NO_TAB');
    await this.inject(tab.id);
    await sendToReader(tab.id, {
      v: 1, action: 'DISPLAY', state: current.state,
      config: await appConfig(), models: await installedCatalog(), explicit: true,
    });
    return current;
  },
};

// ============================================================
// 8. Миграция: гасит persistent auto-injection версии 1.0.0
//    даже после unpacked-обновления или рестарта воркера.
// ============================================================
async function migrate() {
  const registered = await chrome.scripting.getRegisteredContentScripts();
  const legacy = registered.filter(x => x.id === 'chytets-ai').map(x => x.id);
  if (legacy.length) await chrome.scripting.unregisterContentScripts({ ids: legacy });

  const local = await chrome.storage.local.get(['config', 'manualOnlyMigration', 'ukMediumApplied']);
  if (!local.ukMediumApplied) {
    const config = settings(local.config);
    if (config.voices.uk.endsWith('-high')) {
      config.voices.uk = 'uk';
      config.speakers.uk = 0;
      local.config = config;
      await chrome.storage.local.set({ config, ukMediumApplied: true });
    } else {
      await chrome.storage.local.set({ ukMediumApplied: true });
    }
  }
  if (local.manualOnlyMigration !== '1.0.1') {
    await chrome.storage.session.remove(['reading', 'manualSession']);
    await offscreen.close();
    await chrome.storage.local.set({
      config: { ...settings(local.config), autoRead: false, shortcutsEnabled: false },
      manualOnlyMigration: '1.0.1',
    });
  } else if (local.config?.autoRead === true) {
    await chrome.storage.local.set({
      config: { ...settings(local.config), autoRead: false },
    });
  }
}
const boot = migrate().catch(e => {
  console.warn('Manual-only migration failed', e.message);
  throw e;
});
void boot.catch(() => {});

// ============================================================
// 9. Роутер: доверие к отправителю отдельно от команд.
//    from: 'ui' | 'offscreen' | 'ui|content'
// ============================================================
const isUiSender = s =>
  typeof s.url === 'string' &&
  ['popup.html', 'options.html', 'export.html'].some(p =>
    s.url === base + p || s.url.startsWith(base + p + '#') || s.url.startsWith(base + p + '?'));

// Content может трогать только эти поля конфига.
async function configFromContent(patchRaw) {
  const old = await appConfig();
  const patch = settings(patchRaw);
  return {
    ...old,
    speed: patch.speed, volume: patch.volume, mute: patch.mute,
    lang: patch.lang, voices: patch.voices,
    speakers: patch.speakers, fallback: patch.fallback,
  };
}

const ROUTES = {
  // --- только UI, только вручную ---
  START: { from: 'ui', run: async d => {
    if (d.automatic) throw new Error('Manual reading only');
    return player.start(d.text, settings(d.config || await appConfig()));
  }},
  READ: { from: 'ui', run: async d => {
    if (d.automatic) throw new Error('Manual reading only');
    const tab = await reader.activeTab();
    const mode = ['selection', 'article', 'page', 'from', 'answer'].includes(d.mode)
      ? d.mode : 'article';
    return reader.readTab(tab?.id, mode);
  }},
  SHOW:          { from: 'ui', run: () => reader.showPlayer() },
  SYSTEM_VOICES: { from: 'ui', run: d => player.systemVoices(d) },

  // --- только offscreen ---
  CHECKPOINT: { from: 'offscreen', run: d => session.saveCheckpoint(d).then(() => ({ ok: true })) },
  EVENT: { from: 'offscreen', queued: false, run: async d => {
    const gate = await session.current();
    if (gate && d.state?.sessionId === gate.sessionId) relay(d.state);
    return { ok: true };
  }},

  // --- UI или content текущей сессии ---
  STATE:        { from: 'ui|content', run: () => player.getState() },
  DIAG:         { from: 'ui|content', run: () => player.getState() },
  STOP:         { from: 'ui|content', run: () => player.stop() },
  PAUSE:        { from: 'ui|content', run: () => player.pause() },
  RESUME:       { from: 'ui|content', run: d => player.navigate('RESUME', d) },
  TOGGLE:       { from: 'ui|content', run: d => player.navigate('TOGGLE', d) },
  SEEK:         { from: 'ui|content', run: d => player.navigate('SEEK', d) },
  STEP:         { from: 'ui|content', run: d => player.navigate('STEP', d) },
  PARAGRAPH:    { from: 'ui|content', run: d => player.navigate('PARAGRAPH', d) },
  EXPORT:       { from: 'ui|content', run: () => player.exportText() },
  OPEN_OPTIONS: { from: 'ui|content', run: async () => {
    await chrome.runtime.openOptionsPage(); return { ok: true };
  }},
  OPEN_EXPORT:  { from: 'ui|content', run: async () => {
    await chrome.tabs.create({ url: base + 'export.html' }); return { ok: true };
  }},
  CONFIG: { from: 'ui|content', run: async (d, sender) =>
    player.applyConfig(isUiSender(sender)
      ? settings(d.config)
      : await configFromContent(d.config)) },
};

async function authorize(route, sender, data) {
  const ui = isUiSender(sender);
  if (route.from === 'ui') {
    if (!ui) throw new Error('Manual reading only');
    return;
  }
  if (route.from === 'offscreen') {
    if (sender.url !== offUrl) throw new Error('Untrusted sender');
    return;
  }
  // ui|content: UI доверяем, content - только с sessionId живой сессии.
  // Старые content-скрипты без sessionId новым аудио не управляют.
  if (ui) return;
  if (!sender.tab || sender.url?.startsWith(base))
    throw new Error('Untrusted command');
  const gate = await session.current();
  if (!gate || typeof data.sessionId !== 'string' || data.sessionId !== gate.sessionId)
    throw new Error('No active reading in this player');
}

async function handle(m, sender) {
  await boot;
  const route = ROUTES[m.cmd];
  if (!route) throw new Error(`Unknown command: ${m.cmd}`);
  await authorize(route, sender, m.data);
  return route.run(m.data, sender);
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !validateMessage(m, 'bg')) return;
  const route = ROUTES[m.cmd];
  const execute = () => handle(m, sender);
  // EVENT не ждёт очередь, остальное - строго по порядку.
  const p = route?.queued === false ? execute() : enqueue(execute);
  p.then(r => reply(r ?? { ok: true }))
   .catch(e => reply({ ok: false, error: e.message || String(e) }));
  return true;
});

// ============================================================
// 10. Слушатели Chrome: меню, хоткеи, жизнь вкладок.
//     Все входы - через ту же очередь и тот же boot-гейт.
// ============================================================
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const [id, key, contexts] of MENU)
      chrome.contextMenus.create({ id, title: label(key), contexts });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  void enqueue(async () => {
    await boot;
    switch (info.menuItemId) {
      case 'options': await chrome.runtime.openOptionsPage(); break;
      case 'toggle':  await player.navigate('TOGGLE'); break;
      case 'stop':    await player.stop(); break;
      case 'selection':
      case 'article':
      case 'page':
      case 'from':
        await reader.readTab(tab?.id, info.menuItemId, info.selectionText);
        break;
    }
  }).catch(async e => {
    await chrome.action.setBadgeText({ text: '!' });
    await chrome.action.setTitle({ title: e.message });
  });
});

chrome.commands.onCommand.addListener(cmd => {
  void enqueue(async () => {
    await boot;
    if (!(await appConfig()).shortcutsEnabled) return;
    const tab = await reader.activeTab();
    switch (cmd) {
      case 'read-selection': await reader.readTab(tab?.id, 'selection'); break;
      case 'play-pause':     await player.navigate('TOGGLE'); break;
      case 'stop-reading':   await player.stop(); break;
      case 'next-sentence':  await player.navigate('STEP', { dir: 1 }); break;
    }
  }).catch(e => console.warn(e.message));
});

// Вкладку закрыли или ушли со страницы - чтение умирает вместе с ней.
const stopIfTabGone = tabId => void enqueue(async () => {
  await boot;
  if ((await session.current())?.tabId === tabId) await player.stop();
}).catch(() => {});

chrome.tabs.onRemoved.addListener(stopIfTabGone);
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.status === 'loading' || change.url) stopIfTabGone(id);
});


import test from 'node:test';
import assert from 'node:assert/strict';
import { message, defaults } from '../dist/core.js';

// Simulated Chrome runtime/audio for deterministic state/queue race tests.
// No claim of browser playback.

let listen;
let events = [];
let calls = [];
let workers = [];
let lastAudio;

// --- Фейкове аудіо ---
class FakeAudio {
  constructor() {
    this.volume = 1;
    this.currentTime = 0;
    this.duration = 1;
    this.paused = true;
    lastAudio = this;
  }

  play() {
    this.paused = false;
    return Promise.resolve();
  }

  pause() {
    this.paused = true;
  }

  load() {
    this.currentTime = 0;
  }

  removeAttribute() {
    this.src = '';
  }
}

// --- Фейковий Worker ---
class FakeWorker {
  constructor() {
    this.closed = false;
    this.worker = true;
    workers.push(this);
  }

  postMessage(m) {
    calls.push(m);

    setTimeout(() => {
      if (!this.closed) {
        const pcm = new Float32Array(22050).fill(0.15);

        this.onmessage({
          data: {
            job: m.job,
            ok: true,
            pcm,
            rate: 22050,
            ms: 7,
            loadMs: 2,
            rtf: 0.007,
            peak: 0.15,
            skipped: [],
          },
        });
      }
    }, 25);
  }

  terminate() {
    this.closed = true;
  }
}

// --- Глобальні заглушки ---
globalThis.Audio = FakeAudio;
globalThis.Worker = FakeWorker;

globalThis.speechSynthesis = {
  cancel() {},
  pause() {},
  resume() {},
  getVoices() {
    return [];
  },
};

globalThis.chrome = {
  runtime: {
    id: 'extension-id',
    getURL: p => 'chrome-extension://extension-id/' + p,
    onMessage: {
      addListener: f => (listen = f),
    },
    sendMessage: async m => {
      events.push(m);
      return { ok: true };
    },
  },
};

// --- Допоміжні ---
const wait = ms => new Promise(r => setTimeout(r, ms));

const command = (cmd, data = {}) =>
  new Promise(r =>
    listen(
      message('off', cmd, data),
      { id: 'extension-id', url: 'chrome-extension://extension-id/background.js' },
      r
    )
  );

const realInterval = globalThis.setInterval;

globalThis.setInterval = (...args) => realInterval(...args).unref();

await import('../dist/offscreen.js');

globalThis.setInterval = realInterval;

// --- Тест 1 ---
test('offscreen state machine: start, pause, resume, seek, voice change, stop, stale response', async () => {
  const config = { ...defaults, lang: 'uk' };

  let r = await command('START', {
    text: 'Перше речення. Друге речення.\nТретє речення.',
    config,
  });

  assert.equal(r.state.total, 3);
  assert.equal(r.state.status, 'loading-model');

  await wait(100);
  assert.equal((await command('STATE')).state.status, 'playing');

  await command('PAUSE');
  assert.equal(lastAudio.paused, true);
  assert.equal((await command('STATE')).state.status, 'paused');

  await command('RESUME');
  await wait(0);
  assert.equal((await command('STATE')).state.status, 'playing');

  await command('STEP', { dir: 1 });
  await wait(80);
  assert.equal((await command('STATE')).state.index, 1);

  await command('PARAGRAPH', { dir: 1 });
  await wait(80);
  assert.equal((await command('STATE')).state.index, 2);

  await command('CONFIG', {
    config: { ...config, speakers: { uk: 2, ru: 0, en: 0 } },
  });
  await wait(80);
  assert.equal((await command('STATE')).state.speaker, 2);

  const previous = (await command('STATE')).state.sessionId;

  await command('START', { text: 'Новий тест. Далі.', config });
  await command('STOP');
  await wait(100);

  assert.equal((await command('STATE')).state.status, 'stopped');
  assert.notEqual((await command('STATE')).state.sessionId, previous);

  assert.ok(events.some(e => e.cmd === 'CHECKPOINT' && e.data.clear));
  assert.ok(calls.length >= 4);
});

// --- Тест 2 ---
test('completion and export retain temporary text, then clear on stop', async () => {
  await command('START', { text: 'Тест.', config: defaults });
  await wait(80);

  lastAudio.onended();

  assert.equal((await command('STATE')).state.status, 'completed');
  assert.equal((await command('EXPORT')).text, 'Тест.');

  await command('STOP');
  assert.equal((await command('EXPORT')).text, '');
});

// --- Тест 3 ---
test('seek keeps idle worker alive and terminates busy worker', async () => {
  workers = [];
  calls = [];

  await command('START', {
    text: 'Перше. Друге. Третє. Четверте.',
    config: { ...defaults, lang: 'uk' },
  });

  // Wait until prefetch of the first 3 sentences finishes and worker becomes idle.
  await wait(140);

  const idleWorker = workers.at(-1);
  assert.ok(idleWorker);
  assert.equal(idleWorker.closed, false);

  const countBeforeIdleSeek = workers.length;

  await command('STEP', { dir: 1 });
  await wait(10);

  assert.equal(idleWorker.closed, false);
  assert.equal(workers.length, countBeforeIdleSeek);

  // Trigger seek while worker is actively synthesizing the next uncached sentence.
  await wait(100);

  await command('START', {
    text: 'Один. Два. Три. Чотири. Пять.',
    config: { ...defaults, lang: 'uk' },
  });

  await wait(5);

  const busyWorker = workers.at(-1);
  assert.ok(busyWorker);
  assert.equal(busyWorker.closed, false);

  await command('SEEK', { index: 4 });

  assert.equal(busyWorker.closed, true);
  assert.notEqual(workers.at(-1), busyWorker);

  await wait(80);

  const st = (await command('STATE')).state;

  assert.equal(st.index, 4);
  assert.equal(st.status, 'playing');

  await command('STOP');
  assert.equal(workers.at(-1).closed, true);
});

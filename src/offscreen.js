import {
  message,
  validateMessage,
  settings,
  segmentText,
  languageFor,
  target,
  audioBlob,
  clamp,
} from './core.js';
import { SynthClient } from './client.js';

/* ============================================================
   Constants
   ============================================================ */

const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const LOOKAHEAD = 3; // segments synthesized ahead of playback
const CHARS_PER_SECOND = 15; // rough estimate for remaining time
const VOICES_TIMEOUT_MS = 1500;
const PROGRESS_INTERVAL_MS = 500;

const SYSTEM_LANGS = { uk: 'uk-UA', ru: 'ru-RU', en: 'en-US' };
const TERMINAL = new Set(['idle', 'stopped', 'completed', 'error']);

/* ============================================================
   State
   ============================================================ */

const idleState = () => ({
  status: 'idle',
  sessionId: null,
  index: 0,
  total: 0,
  paragraph: 0,
  tabId: null,
  elapsed: 0,
  duration: 0,
  estimate: 0,
  engine: 'piper',
  provider: 'wasm',
  speed: 1,
  volume: 1,
  mute: false,
  model: null,
  speaker: 0,
  generated: 0,
  error: null,
  firstAudioMs: null,
});

let state = idleState();
let config = settings({});
let text = '';
let segments = [];
let remaining = []; // remaining[i] = chars from segment i to the end

let client = null;
let epoch = 0; // bumped on cancel; stale async work checks it
let busy = false; // a synth job or voice lookup is in flight
let jobIndex = -1;
let paused = false;
let startedAt = 0;
let pendingOffset = 0; // resume position inside the current segment

const cache = new Map(); // index -> { pcm, rate, id, speaker, ... }

const audio = new Audio();
audio.preload = 'auto';
audio.preservesPitch = true;

let audioUrl = null;
let activeIndex = -1; // segment currently loaded into <audio>
let utterance = null; // current system-voice utterance

const terminal = () => TERMINAL.has(state.status);
const fallbackModels = new Set();
const isSystem = () => config.engine === 'system' || config.engine === 'online' ||
  (config.engine === 'auto' && segments[state.index] &&
    fallbackModels.has(target(config, languageFor(segments[state.index].text, config)).id));

/* ============================================================
   Reporting to the background worker
   ============================================================ */

async function send(cmd, data) {
  try {
    return await chrome.runtime.sendMessage(message('bg', cmd, data));
  } catch {
    // Background worker may be asleep or restarting; state is
    // re-sent on the next event and via checkpoint.
  }
}

function snapshot() {
  const playing = !isSystem() && activeIndex === state.index;
  return {
    ...state,
    metrics: playing ? cache.get(state.index)?.metrics ?? null : null,
    elapsed:
      playing && Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
    duration:
      playing && Number.isFinite(audio.duration)
        ? audio.duration
        : state.duration,
    generated: cache.size,
  };
}

const emit = () => send('EVENT', { state: snapshot() });

function checkpoint(full = false) {
  if (!state.sessionId) return;
  send('CHECKPOINT', {
    ...(full ? { text } : {}),
    config,
    state: snapshot(),
  });
}

function update(status, extra = {}) {
  Object.assign(state, { status }, extra);
  emit();
}

/* ============================================================
   Cancellation / lifecycle
   ============================================================ */

function closeAudio() {
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = null;
  activeIndex = -1;
  utterance = null;
  try {
    speechSynthesis.cancel();
  } catch {}
}

/**
 * Aborts in-flight work. An idle worker keeps its loaded model;
 * a busy one is terminated, which is the only way to abort
 * inference already running inside it.
 */
function cancel({ clearCache = true, keepIdleWorker = false } = {}) {
  epoch++;
  if (!keepIdleWorker || busy) {
    client?.close();
    client = null;
  }
  busy = false;
  jobIndex = -1;
  closeAudio();
  if (clearCache) {
    cache.clear();
    fallbackModels.clear();
  }
}

function finalize(status, error = null) {
  cancel();
  paused = false;
  update(status, { error, elapsed: 0, duration: 0 });

  if (status === 'completed') {
    // Keep text and segments so the session can be exported.
    checkpoint();
    return;
  }

  text = '';
  segments = [];
  remaining = [];
  send('CHECKPOINT', { clear: true, sessionId: state.sessionId });
}

const stop = () => finalize('stopped');

function failure(e, token = epoch) {
  if (token !== epoch) return; // superseded by a newer session
  finalize('error', e?.message || String(e));
}

/* ============================================================
   Position and cache
   ============================================================ */

function setPosition(i) {
  state.index = i;
  state.paragraph = segments[i]?.paragraph ?? 0;
  state.elapsed = 0;
  state.duration = 0;
  state.estimate = (remaining[i] || 0) / CHARS_PER_SECOND / config.speed;
  state.error = null;
  checkpoint();
}

function pruneCache() {
  let bytes = 0;
  for (const entry of cache.values()) bytes += entry.pcm.byteLength;

  for (const [i, entry] of cache) {
    if (bytes <= MAX_CACHE_BYTES) break;
    // Never evict the neighbourhood of the playhead.
    if (i >= state.index - 1 && i < state.index + LOOKAHEAD) continue;
    cache.delete(i);
    bytes -= entry.pcm.byteLength;
  }
}

function configureAudio() {
  audio.playbackRate = config.speed;
  audio.volume = config.mute ? 0 : config.volume;
  Object.assign(state, {
    speed: config.speed,
    volume: config.volume,
    mute: config.mute,
  });
  if (segments.length) {
    state.estimate =
      (remaining[state.index] || 0) / CHARS_PER_SECOND / config.speed;
  }
}

/* ============================================================
   Playback: synthesized audio
   ============================================================ */

async function playAudio(i, offset = 0) {
  const token = epoch;
  if (paused || i !== state.index || terminal()) return;

  const entry = cache.get(i);
  if (!entry && activeIndex !== i) return;

  if (activeIndex !== i) {
    closeAudio();
    audioUrl = URL.createObjectURL(audioBlob(entry.pcm, entry.rate));
    activeIndex = i;
    audio.src = audioUrl;
    configureAudio();
    state.duration = entry.pcm.length / entry.rate;
    state.provider = 'wasm';
    state.model = entry.id;
    state.speaker = entry.speaker;
  }

  if (offset > 0) {
    try {
      audio.currentTime = Math.min(state.duration, offset);
    } catch {}
  }

  try {
    await audio.play();
    if (token !== epoch || paused) return;
    update('playing', {
      firstAudioMs:
        state.firstAudioMs ?? Math.round(performance.now() - startedAt),
    });
    checkpoint();
  } catch (e) {
    if (token !== epoch || paused) return;
    paused = true;
    update('paused', {
      error: 'PLAYBACK: ' + e.message + '; press Resume',
    });
    checkpoint();
  }
}

audio.onended = () => {
  if (!terminal() && !paused && activeIndex === state.index) advance();
};

audio.onerror = () => {
  if (audioUrl && !terminal()) {
    failure(new Error('PLAYBACK: audio decoding failed'));
  }
};

function advance() {
  if (state.index + 1 >= segments.length) {
    finalize('completed');
    return;
  }
  closeAudio();
  setPosition(state.index + 1);
  pump();
}

/* ============================================================
   Playback: system voice
   ============================================================ */

function availableVoices() {
  const ss = globalThis.speechSynthesis;
  if (!ss) return Promise.resolve([]);

  const current = ss.getVoices();
  if (current.length) return Promise.resolve(current);

  return new Promise(resolve => {
    const finish = () => {
      ss.removeEventListener('voiceschanged', finish);
      clearTimeout(timer);
      resolve(ss.getVoices());
    };
    const timer = setTimeout(finish, VOICES_TIMEOUT_MS);
    ss.addEventListener('voiceschanged', finish, { once: true });
  });
}

async function systemPlay() {
  if (paused || terminal() || busy) return;

  busy = true;
  const token = epoch;
  const i = state.index;
  const lang = languageFor(segments[i].text, config);

  let voices;
  try {
    voices = await availableVoices();
  } finally {
    if (token === epoch) busy = false;
  }
  if (token !== epoch || paused || terminal()) return;

  // Never leave voice selection to the browser: that may pick a remote default.
  const online = config.engine === 'online';
  const allowed = voices.filter(v =>
    v.lang.toLowerCase().split(/[-_]/)[0] === lang &&
    (online ? config.systemRemote && v.localService === false : v.localService === true),
  );
  const preferred = online ? config.onlineVoice : config.systemVoice;
  const chosen = allowed.find(v => v.voiceURI === preferred) || allowed[0];

  if (!chosen) {
    failure(
      new Error(
        (online ? 'ONLINE_VOICE: no remote voice for ' : 'SYSTEM_VOICE: no local voice for ') +
          (SYSTEM_LANGS[lang] || lang),
      ),
    );
    return;
  }

  utterance = new SpeechSynthesisUtterance(segments[i].text);
  utterance.voice = chosen;
  utterance.lang = chosen.lang;
  utterance.rate = config.speed;
  utterance.volume = config.mute ? 0 : config.volume;

  utterance.onstart = () => {
    if (token === epoch && !paused) {
      update('playing', {
        model: chosen.name,
        provider: chosen.localService ? 'system-local' : 'system-remote',
      });
    }
  };
  utterance.onend = () => {
    if (token === epoch && !paused) advance();
  };
  utterance.onerror = e => {
    if (
      token === epoch &&
      e.error !== 'canceled' &&
      e.error !== 'interrupted'
    ) {
      failure(new Error('SYSTEM: ' + e.error));
    }
  };

  update('buffering');
  speechSynthesis.speak(utterance);
}

/* ============================================================
   Synthesis pump
   ============================================================ */

function pump() {
  if (terminal() || paused) return;

  if (isSystem()) {
    const token = epoch;
    if (!utterance) systemPlay().catch(e => failure(e, token));
    return;
  }

  const i = state.index;

  if (cache.has(i) && activeIndex !== i) {
    const offset = pendingOffset;
    pendingOffset = 0;
    void playAudio(i, offset);
  } else if (activeIndex !== i && !cache.has(i)) {
    update(busy ? 'buffering' : client ? 'generating' : 'loading-model');
  }

  if (busy) return;

  let next = -1;
  const limit = Math.min(segments.length, i + LOOKAHEAD);
  for (let j = i; j < limit; j++) {
    if (!cache.has(j)) {
      next = j;
      break;
    }
  }
  if (next < 0) return;

  const lang = languageFor(segments[next].text, config);
  const { id, speaker } = target(config, lang);
  // A failed prefetch must wait its turn before starting local speech.
  if (fallbackModels.has(id)) return;

  client ??= new SynthClient();
  busy = true;
  jobIndex = next;
  const token = epoch;

  client
    .synth(id, segments[next].text, speaker)
    .then(result => {
      if (token !== epoch) return;
      busy = false;
      jobIndex = -1;
      const metrics = {
        index: next,
        ms: Math.round(result.ms),
        loadMs: Math.round(result.loadMs),
        threads: result.threads,
        rtf: +result.rtf.toFixed(3),
        peak: result.peak,
        skipped: result.skipped,
      };
      cache.set(next, { pcm: result.pcm, rate: result.rate, id, speaker, metrics });
      pruneCache();
      emit();
      pump();
    })
    .catch(e => {
      if (token !== epoch) return;
      if (config.engine !== 'auto') return failure(e, token);
      busy = false;
      jobIndex = -1;
      fallbackModels.add(id);
      pump();
    });
}

/* ============================================================
   Commands
   ============================================================ */

function begin(data) {
  if (typeof data?.text !== 'string' || !data.text.trim()) {
    throw Error('NO_TEXT: no readable text');
  }

  const nextSegments = segmentText(data.text);
  if (!nextSegments.length) {
    throw Error('NO_TEXT: no readable sentences');
  }

  cancel();

  text = data.text;
  segments = nextSegments;
  remaining = new Array(segments.length);
  for (let i = segments.length - 1, sum = 0; i >= 0; i--) {
    remaining[i] = sum += segments[i].text.length;
  }

  config = settings(data.config);
  paused = data.restore === true;
  pendingOffset = paused ? clamp(data.state?.elapsed, 0, 180, 0) : 0;
  startedAt = performance.now();

  state = {
    ...idleState(),
    sessionId:
      typeof data.sessionId === 'string'
        ? data.sessionId
        : crypto.randomUUID(),
    status: paused ? 'paused' : 'loading-model',
    tabId: Number.isInteger(data.tabId) ? data.tabId : null,
    total: segments.length,
    engine: config.engine,
    provider: isSystem() ? 'system' : 'wasm',
  };

  configureAudio();
  setPosition(Math.floor(clamp(data.index, 0, segments.length - 1, 0)));
  emit();
  checkpoint(true);
  if (!paused) pump();
}

function pause() {
  if (terminal() || paused) return;
  paused = true;
  audio.pause();
  try {
    speechSynthesis.pause();
  } catch {}
  update('paused');
  checkpoint();
}

function resume() {
  if (terminal() || !paused) return;
  paused = false;
  state.error = null;

  if (isSystem() && utterance) {
    speechSynthesis.resume();
    update('playing');
  } else if (activeIndex === state.index && audioUrl) {
    void playAudio(state.index, audio.currentTime);
  } else {
    pump();
  }
  checkpoint();
}

function seek(index) {
  if (terminal() || !segments.length) return;
  pendingOffset = 0;
  const i = Math.floor(clamp(index, 0, segments.length - 1, state.index));
  cancel({ clearCache: false, keepIdleWorker: true });
  setPosition(i);
  pruneCache();
  update(paused ? 'paused' : 'buffering');
  if (!paused) pump();
}

function seekParagraph(dir) {
  if (terminal() || !segments.length) return;
  const targetParagraph = segments[state.index].paragraph + dir;
  let i = segments.findIndex(s => s.paragraph === targetParagraph);
  if (i < 0) i = dir < 0 ? 0 : segments.length - 1;
  seek(i);
}

function changeConfig(next) {
  const old = config;
  config = settings({ ...config, ...next });
  configureAudio();
  state.engine = config.engine;

  const resynth =
    old.lang !== config.lang ||
    old.fallback !== config.fallback ||
    old.engine !== config.engine ||
    old.systemVoice !== config.systemVoice ||
    old.onlineVoice !== config.onlineVoice ||
    old.systemRemote !== config.systemRemote ||
    JSON.stringify(old.voices) !== JSON.stringify(config.voices) ||
    JSON.stringify(old.speakers) !== JSON.stringify(config.speakers);

  // System voice bakes rate/volume into the utterance, so even
  // those changes need a restart of the current segment.
  const restartSystem =
    isSystem() &&
    (old.speed !== config.speed ||
      old.volume !== config.volume ||
      old.mute !== config.mute);

  if (!terminal() && (resynth || restartSystem)) {
    cancel();
    update(paused ? 'paused' : 'buffering');
    if (!paused) pump();
  }

  emit();
  if (!terminal()) checkpoint();
}

function clearCache() {
  for (const i of cache.keys()) {
    if (i !== activeIndex) cache.delete(i);
  }
  emit();
}

/* ============================================================
   Message handling
   ============================================================ */

setInterval(() => {
  if (!terminal() && state.status === 'playing') emit();
}, PROGRESS_INTERVAL_MS);

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  const fromExtensionPage =
    !sender.tab &&
    (!sender.url || sender.url.startsWith(chrome.runtime.getURL('')));

  if (
    sender.id !== chrome.runtime.id ||
    !fromExtensionPage ||
    !validateMessage(msg, 'off')
  ) {
    return;
  }

  try {
    const d = msg.data;
    const dir = d?.dir === -1 ? -1 : 1;

    switch (msg.cmd) {
      case 'START': begin(d); break;
      case 'STOP': stop(); break;
      case 'PAUSE': pause(); break;
      case 'RESUME': resume(); break;
      case 'TOGGLE':
        if (state.status === 'completed' && text)
          begin({ text, config, sessionId: state.sessionId, tabId: state.tabId });
        else if (paused) resume();
        else pause();
        break;
      case 'STEP': seek(state.index + dir); break;
      case 'PARAGRAPH': seekParagraph(dir); break;
      case 'SEEK':
        if (
          typeof d.seconds === 'number' &&
          activeIndex === state.index &&
          Number.isFinite(audio.duration)
        ) {
          audio.currentTime = clamp(d.seconds, 0, audio.duration, 0);
        } else {
          seek(d.index);
        }
        break;
      case 'CONFIG': changeConfig(d.config); break;
      case 'CLEAR': clearCache(); break;
      case 'EXPORT':
        respond({ ok: true, text, config, state: snapshot() });
        return;
      case 'SYSTEM_VOICES':
        availableVoices().then(
          voices =>
            respond({
              ok: true,
              voices: voices.map(v => ({
                id: v.voiceURI,
                name: v.name,
                lang: v.lang,
                local: v.localService,
              })),
            }),
          e => respond({ ok: false, error: e?.message || String(e) }),
        );
        return true; // async response
      case 'STATE':
      case 'DIAG':
        break;
      default:
        throw Error('COMMAND: unsupported command');
    }

    respond({ ok: true, state: snapshot() });
  } catch (e) {
    respond({ ok: false, error: e.message });
  }
});

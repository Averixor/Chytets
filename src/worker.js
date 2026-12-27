import * as ort from './ort/ort.wasm.min.mjs';
import create from './espeak/espeak-ng.js';
import { synth, validateSession } from './engine.js';
import { synthKokoro, validateKokoroSession } from './kokoro.js';
import { loadModel } from './models.js';

/* ============================================================
   Runtime setup: WASM, no proxy worker.
   ============================================================ */

const threads = globalThis.crossOriginIsolated && typeof SharedArrayBuffer === 'function'
  ? Math.min(4, navigator.hardwareConcurrency || 1)
  : 1;
ort.env.wasm.numThreads = threads;
ort.env.wasm.proxy = false;
ort.env.wasm.wasmPaths = new URL('./ort/', import.meta.url).href;

const espeakOpts = {
  locateFile: file => new URL('./espeak/' + file, import.meta.url).href,
};

const MAX_TEXT_LENGTH = 4000;

/* ============================================================
   Loaded model state: at most one session at a time.
   ============================================================ */

let session = null;
let activeId = null;
let cfg = null;
let meta = null;
let extras = null;

// Jobs run strictly one after another, so a release can
// never land in the middle of a synthesis.
let chain = Promise.resolve();

async function releaseSession() {
  const old = session;
  session = activeId = cfg = meta = extras = null;
  await old?.release();
}

/**
 * Loads and validates the model, replacing whatever was
 * loaded before. On any failure the worker is left empty
 * rather than holding a half-initialised session.
 * Returns the load time in ms.
 */
async function loadSession(id) {
  await releaseSession();
  const start = performance.now();

  try {
    const model = await loadModel(id);
    const created = await ort.InferenceSession.create(
      new Uint8Array(model.bytes),
      { executionProviders: ['wasm'], graphOptimizationLevel: 'all' },
    );

    try {
      if (model.meta.engine === 'kokoro') {
        validateKokoroSession(created);
      } else {
        validateSession(created, model.cfg);
      }
    } catch (e) {
      await created.release();
      throw e;
    }

    session = created;
    cfg = model.cfg;
    meta = model.meta;
    extras = model.extras;
    activeId = id;
  } catch (e) {
    await releaseSession();
    throw e;
  }

  return performance.now() - start;
}

/* ============================================================
   Job handling
   ============================================================ */

function validateRequest(m) {
  const valid =
    m?.cmd === 'synth' &&
    typeof m.id === 'string' &&
    typeof m.text === 'string' &&
    m.text.length <= MAX_TEXT_LENGTH;
  if (!valid) {
    throw Error('WORKER_REQUEST: invalid synthesis request');
  }
}

async function synthesize(m) {
  validateRequest(m);

  const loadMs =
    activeId === m.id && session ? 0 : await loadSession(m.id);

  const start = performance.now();
  const result =
    meta.engine === 'kokoro'
      ? await synthKokoro(ort, session, cfg, meta, extras, m.text, {
          speaker: m.speaker,
          create,
          opts: espeakOpts,
        })
      : await synth(ort, session, cfg, m.text, {
          speaker: m.speaker,
          create,
          opts: espeakOpts,
        });
  const ms = performance.now() - start;

  const audioSeconds = result.pcm.length / result.rate;
  return {
    ...result,
    ms,
    loadMs,
    threads,
    rtf: audioSeconds > 0 ? ms / 1000 / audioSeconds : 0,
    provider: 'wasm',
  };
}

async function run(m) {
  if (m?.cmd === 'release') {
    await releaseSession();
    return { released: true };
  }
  return synthesize(m);
}

self.onmessage = ({ data }) => {
  chain = chain.then(async () => {
    try {
      const result = await run(data);
      // Transfer the PCM buffer instead of copying it.
      const transfer = result.pcm ? [result.pcm.buffer] : [];
      self.postMessage({ job: data.job, ok: true, ...result }, transfer);
    } catch (e) {
      self.postMessage({
        job: data?.job,
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  });
};

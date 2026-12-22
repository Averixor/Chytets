import { Worker } from 'node:worker_threads';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import os from 'node:os';

import { wavHeader, pcm16 } from '../dist/core.js';
import * as ort from '../dist/ort/ort.wasm.min.mjs';
import create from '../dist/espeak/espeak-ng.js';
import { synth } from '../dist/engine.js';

// --- Директорії ---
mkdirSync('samples', { recursive: true });
mkdirSync('reports', { recursive: true });

let worker;
const results = [];

// --- Worker ---
function open() {
  worker = new Worker(new URL('./node-worker.mjs', import.meta.url));
}

function run(id, text, speaker) {
  return new Promise((res, rej) => {
    const job = crypto.randomUUID();

    const timer = setTimeout(
      () => rej(Error('worker timeout')),
      180000
    );

    const error = e => {
      clearTimeout(timer);
      rej(e);
    };

    worker.once('error', error);

    const listener = m => {
      if (m.job !== job) return;

      worker.off('message', listener);
      worker.off('error', error);
      clearTimeout(timer);

      m.ok ? res(m) : rej(Error(m.error));
    };

    worker.on('message', listener);
    worker.postMessage({ cmd: 'synth', id, text, speaker, job });
  });
}

// --- Запис результату ---
function record(name, r, text, provider = 'Node WebAssembly worker') {
  assert.ok(r.pcm instanceof Float32Array);
  assert.ok(r.pcm.length > r.rate * 0.5);
  assert.ok(r.peak > 0.001);
  assert.ok(r.pcm.every(Number.isFinite));

  const wav = Buffer.concat([
    wavHeader(r.rate, r.pcm.length),
    Buffer.from(pcm16(r.pcm).buffer),
  ]);

  writeFileSync('samples/' + name + '.wav', wav);

  results.push({
    name,
    text,
    provider,
    rate: r.rate,
    duration: r.pcm.length / r.rate,
    peak: r.peak,
    ms: r.ms,
    loadMs: r.loadMs,
    rtf: r.rtf,
    skipped: r.skipped,
  });

  console.log(
    name,
    'PASS',
    r.rate,
    (r.pcm.length / r.rate).toFixed(2) + 's',
    'RTF',
    r.rtf?.toFixed(3),
    'skipped',
    JSON.stringify(r.skipped)
  );
}

// --- Тестові фрази ---
const uk =
  "Доброго дня! Це локальна нейромережева озвучка. Україна, Київ, ґанок, їжак і п'ятнадцять відсотків.";

const cases = [
  ['uk-lada', 'uk', 0, uk],
  ['uk-mykyta', 'uk', 1, uk],
  ['uk-tetiana', 'uk', 2, uk],
  [
    'ru-dmitri',
    'ru',
    0,
    'Здравствуйте! Это проверка русской речи. Всё работает без интернета. Температура 25 градусов.',
  ],
  [
    'en-ljspeech',
    'en',
    0,
    'Hello! This is local neural speech. The system is offline. Today is December 22, 2026.',
  ],
];

// --- Прогін через worker ---
try {
  open();

  for (const [name, id, speaker, text] of cases) {
    record(name, await run(id, text, speaker), text);
  }

  await assert.rejects(run('uk', 'Тест', 10));
} finally {
  await worker?.terminate();
}

// --- ONNX Runtime ---
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('../dist/ort/', import.meta.url).href;

// --- Опційні моделі (прямий прогін) ---
for (const [name, id, text] of [
  ['uk-mykyta-high', 'uk_UA-mykyta-high', uk],
  ['en-ryan', 'en_US-ryan-medium', cases.at(-1)[3]],
]) {
  const p = 'optional/' + id;
  if (!existsSync(p + '/voice.onnx')) continue;

  const cfg = JSON.parse(readFileSync(p + '/voice.json'));

  const before = performance.now();
  const sess = await ort.InferenceSession.create(
    readFileSync(p + '/voice.onnx')
  );
  const loadMs = performance.now() - before;

  try {
    const at = performance.now();

    const r = await synth(ort, sess, cfg, text, {
      speaker: 0,
      create,
      opts: {
        locateFile: f =>
          new URL('../dist/espeak/' + f, import.meta.url).href,
      },
    });

    const ms = performance.now() - at;

    record(
      name,
      {
        ...r,
        loadMs,
        ms,
        rtf: ms / 1000 / (r.pcm.length / r.rate),
      },
      text,
      'Node WASM direct (optional installed asset)'
    );
  } finally {
    await sess.release();
  }
}

// --- Звіт ---
writeFileSync(
  'reports/integration.json',
  JSON.stringify(
    {
      host: os.cpus()[0].model,
      node: process.version,
      network: 'Node worker fetch rejects every non-file URL',
      results,
    },
    null,
    2
  )
);

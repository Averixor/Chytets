import {
  readFileSync, writeFileSync, mkdirSync, existsSync,
} from 'node:fs';

import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

import * as ort from '../dist/ort/ort.wasm.min.mjs';
import create from '../dist/espeak/espeak-ng.js';
import { synth } from '../dist/engine.js';
import { synthKokoro } from '../dist/kokoro.js';
import { wavHeader, pcm16 } from '../dist/core.js';

// --- Каталог ---
const cat = JSON.parse(readFileSync('dist/catalog.json'));

// --- Тестові фрази ---
const cases = {
  uk: 'Добрий день! Сонце вже зійшло, і Київ прокидається. Сьогодні двадцять два грудня.',
  ru: 'Добрый день! Сегодня прекрасное утро, солнце уже взошло. Как ваши дела?',
  en: 'Good morning! The sun is rising, and the city is coming to life. How are you today?',
};

// --- ONNX Runtime ---
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('../dist/ort/', import.meta.url).href;

const opts = {
  locateFile: f => new URL('../dist/espeak/' + f, import.meta.url).href,
};

const results = [];

mkdirSync('samples/voices', { recursive: true });

// --- Прогін по моделях ---
for (const m of cat) {
  const p = (m.bundled ? 'dist/model/' : 'optional/') + m.id;

  if (!existsSync(p + '/voice.onnx')) {
    throw Error('Missing voice ' + m.id);
  }

  // Перевірка розмірів і SHA-256
  for (const [n, info] of Object.entries(m.files)) {
    const b = readFileSync(p + '/' + n);

    assert.equal(b.byteLength, info.size, n);
    assert.equal(
      createHash('sha256').update(b).digest('hex'),
      info.sha256,
      n
    );
  }

  // Конфіг і додаткові файли
  const cfg = JSON.parse(readFileSync(p + '/voice.json'));

  const extras = Object.fromEntries(
    (m.voiceFiles || []).map(n => {
      const b = readFileSync(p + '/' + n);
      return [
        n,
        b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
      ];
    })
  );

  let session;

  try {
    // --- Сесія ---
    const at = performance.now();

    session = await ort.InferenceSession.create(
      readFileSync(p + '/voice.onnx'),
      {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      }
    );

    const loadMs = performance.now() - at;

    // --- Прогін по спікерах ---
    for (const [name, speaker] of Object.entries(m.speakers)) {
      const start = performance.now();

      const r =
        m.engine === 'kokoro'
          ? await synthKokoro(
              ort, session, cfg, m, extras, cases[m.lang],
              { speaker, create, opts }
            )
          : await synth(
              ort, session, cfg, cases[m.lang],
              { speaker, create, opts }
            );

      const ms = performance.now() - start;
      const duration = r.pcm.length / r.rate;

      assert.ok(
        duration > 0.5 &&
          r.peak > 0.001 &&
          r.pcm.every(Number.isFinite)
      );

      // --- WAV ---
      const wav = Buffer.concat([
        wavHeader(r.rate, r.pcm.length),
        Buffer.from(pcm16(r.pcm).buffer),
      ]);

      const file = m.id + '-' + speaker + '.wav';
      writeFileSync('samples/voices/' + file, wav);

      // --- Результат ---
      results.push({
        id: m.id,
        name,
        gender: m.genders?.[name],
        engine: m.engine,
        quality: m.quality,
        rate: r.rate,
        duration,
        ms,
        loadMs,
        rtf: ms / 1000 / duration,
        skipped: r.skipped,
        file,
      });

      console.log(
        'PASS',
        m.id,
        name,
        m.engine,
        duration.toFixed(2) + 's',
        'RTF',
        (ms / 1000 / duration).toFixed(2),
        JSON.stringify(r.skipped)
      );
    }
  } catch (e) {
    console.error('FAIL', m.id, e);
    results.push({ id: m.id, error: String(e) });
  } finally {
    await session?.release();
  }

  writeFileSync(
    'reports/voices.json',
    JSON.stringify(results, null, 2)
  );
}

if (results.some(r => r.error)) process.exitCode = 1;
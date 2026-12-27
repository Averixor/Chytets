import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  segmentText, detect, settings, validateMessage, message,
  wavHeader, pcm16, resample,
} from '../dist/core.js';

import {
  phonemize, tokenIds, validateConfig, validateSession,
} from '../dist/engine.js';
import createESpeak from '../dist/espeak/espeak-ng.js';

import { normalize, ukrainianNumber } from '../dist/normalization.js';

import {
  sha256, checked, importModel, storeModel,
  deleteModel, getModel, installedCatalog,
} from '../dist/models.js';

import 'fake-indexeddb/auto';

// --- Конфігурація української моделі ---
const cfg = JSON.parse(readFileSync('dist/model/uk/voice.json'));

test('eSpeak treats leading hyphens as text, including bullets and negative numbers', async () => {
  const errors = [];
  const opts = { printErr: msg => errors.push(msg) };
  const ipa = text => phonemize(createESpeak, text, 'en-us', opts);

  assert.equal(await ipa('- Hello world'), await ipa('Hello world'));
  assert.equal(await ipa('--hello'), await ipa('hello'));
  assert.equal(await ipa('-3 degrees'), await ipa('minus three degrees'));
  assert.deepEqual(errors, []);
});

// --- Тест 1 ---
test('Unicode text model mapping and speaker IDs', () => {
  assert.equal(validateConfig(cfg).num_speakers, 3);

  const r = tokenIds(cfg, "ї й ґ є і п'ять");

  assert.deepEqual(r.skipped, []);
  assert.equal(r.ids[0], 1);
  assert.equal(r.ids.at(-1), 2);
  assert.ok(r.ids.includes(24));

  assert.throws(() => tokenIds(cfg, '🦊'));
  assert.throws(() => validateConfig({ ...cfg, phoneme_type: 'fake' }));
  assert.throws(() =>
    validateConfig({ ...cfg, speaker_id_map: { bad: 9 } })
  );
});

// --- Тест 2 ---
test('language detection with fallback and mixed sentences', () => {
  assert.equal(detect('Здравствуйте! Всё отлично.'), 'ru');
  assert.equal(detect('Привіт! Це Україна.'), 'uk');
  assert.equal(detect('Hello, world.'), 'en');
  assert.equal(detect('Мама', 'ru'), 'ru');
  assert.equal(detect('для', 'ru'), 'ru');
  assert.equal(detect('для', 'uk'), 'uk');
});

// --- Тест 3 ---
test('segmentation preserves exact offsets and paragraph order', () => {
  const text =
    '  Добрий день!  Це тест.\r\n\r\nHello world. ' +
    'longword '.repeat(200);

  const list = segmentText(text);

  assert.ok(list.length > 3);

  for (const s of list) {
    assert.equal(text.slice(s.start, s.end), s.text);
    assert.ok(s.text.length <= 240);
  }

  assert.equal(list[0].paragraph, 0);
  assert.equal(list[2].paragraph, 1);
});

// --- Тест 4 ---
test('no hard total-text limit, segments <=240', () => {
  const text = 'Звичайне речення. Another sentence.\n'.repeat(3000);
  const s = segmentText(text);

  assert.ok(s.length > 5000);
  assert.ok(s.every(x => x.text.length <= 240));
});

// --- Тест 5 ---
test('text model number expansion, apostrophe, Unicode', () => {
  assert.equal(ukrainianNumber('42'), 'сорок два');
  assert.equal(ukrainianNumber('2001'), 'дві тисячі один');
  assert.equal(ukrainianNumber('21', true), 'двадцять одна');

  const t = normalize('Її 15% у Києві, п’ять. 42 ₴', cfg);

  assert.ok(t.includes("п'ятнадцять відсотків"));
  assert.ok(t.includes("п'ять"));
  assert.ok(t.includes('сорок дві гривні'));
  assert.ok(!/\d/.test(t));
});

// --- Тест 6 ---
test('Ukrainian time, percent, hryvnia, URL and text-model apostrophe agreement', () => {
  for (const [input, expected] of [
    ['01:05', "одна година п'ять хвилин"],
    ['1:05', "одна година п'ять хвилин"],
    ['1:01', "одна година одна хвилина"],
    ['02:01', "дві години одна хвилина"],
    ['22:02', "двадцять дві години дві хвилини"],
    ['14:00', 'чотирнадцять годин'],
    ['00:00', 'нуль годин'],
    ['1%', 'один відсоток'],
    ['2%', 'два відсотки'],
    ['22%', 'двадцять два відсотки'],
    ['5%', "п'ять відсотків"],
    ['11 %', 'одинадцять відсотків'],
    ['1,5%', "один кома п'ять відсотка"],
    ['1.5%', "один кома п'ять відсотка"],
    ['1 ₴', 'одна гривня'],
    ['2₴', 'дві гривні'],
    ['5 грн', "п'ять гривень"],
    ['21 грн', 'двадцять одна гривня'],
    ['42 ₴', 'сорок дві гривні'],
    ['₴42', 'сорок дві гривні'],
    ['2,5 ₴', "два кома п'ять гривні"],
    ['₴12.50', "дванадцять кома п'ять нуль гривні"],
  ]) {
    assert.equal(normalize(input, cfg), expected, input);
  }

  assert.deepEqual(
    tokenIds(cfg, normalize('5 9 15 50 90', cfg)).skipped,
    []
  );

  const url = normalize('https://example.com/a_b-c', cfg);

  assert.ok(url.includes('крапка'));
  assert.ok(url.includes('слеш'));
  assert.ok(url.includes('підкреслення'));
  assert.ok(url.includes('дефіс'));
  assert.equal((url.match(/крапка/g) || []).length, 1);
  assert.ok(!/\s{2,}/.test(normalize('https://a.ua/', cfg)));
});

// --- Тест 7 ---
test('typed protocol rejects invalid commands and parameters', () => {
  assert.ok(validateMessage(message('bg', 'START', { text: 'test' }), 'bg'));
  assert.ok(!validateMessage({ v: 0, to: 'bg', cmd: 'START', requestId: 'x', data: {} }, 'bg'));
  assert.ok(!validateMessage({ v: 1, to: 'bg', cmd: 'BAD', requestId: 'x', data: {} }, 'bg'));

  assert.equal(settings({ speed: 99, volume: -1, lang: 'x', color: 'bad' }).speed, 3);
  assert.equal(settings({ volume: -1 }).volume, 0);
});

// --- Тест 8 ---
test('PCM WAV headers and resample', () => {
  const h = new DataView(wavHeader(22050, 100).buffer);

  assert.equal(h.getUint32(24, true), 22050);
  assert.equal(h.getUint32(40, true), 200);
  assert.equal(h.getUint16(34, true), 16);
  assert.equal(resample(new Float32Array([0, 1, 0, -1]), 22050, 44100).length, 8);
  assert.throws(() => pcm16(new Float32Array([NaN])));
});

// --- Тест 9 ---
test('model graph contract', () => {
  assert.throws(() =>
    validateSession({ inputNames: ['wrong'], outputNames: ['out'] }, cfg)
  );
  assert.doesNotThrow(() =>
    validateSession(
      { inputNames: ['input', 'input_lengths', 'scales', 'sid'], outputNames: ['output'] },
      cfg
    )
  );
});

// --- Тест 10 ---
test('catalog checksums and IndexedDB import/delete', async () => {
  const b = new Uint8Array([1, 2, 3]).buffer;
  const hash = await sha256(b);

  await checked(b, { size: 3, sha256: hash }, 'test');
  await assert.rejects(checked(b, { size: 3, sha256: 'foo' }, 'test'));

  const model = await importModel(
    new File([b], 'test.onnx'),
    new File([JSON.stringify(cfg)], 'test.json'),
    'Test',
    'uk'
  );

  await storeModel(model);
  assert.equal((await getModel(model.id)).meta.name, 'Test');

  await deleteModel(model.id);
  assert.equal(await getModel(model.id), undefined);
});

// --- Тест 11 ---
async function checkDownloadRetry(interruption, expectedRange) {
  const { downloadModel, clearPartialDownloads } = await import('../dist/models.js');
  await clearPartialDownloads();

  const enc = new TextEncoder();
  const config = enc.encode(JSON.stringify(cfg));
  const card = enc.encode('test card');
  const bytes = new Uint8Array([1, 2, 3, 4, 5, 6]);

  const files = {};
  for (const [k, value] of Object.entries({
    'voice.json': config,
    MODEL_CARD: card,
    'voice.onnx': bytes,
  })) {
    files[k] = { size: value.length, sha256: await sha256(value.buffer) };
  }

  const revision = 'a'.repeat(40);
  const base = 'https://huggingface.co/rhasspy/piper-voices/resolve/' + revision + '/';

  const m = {
    id: 'fixture',
    revision,
    files,
    urls: {
      'voice.json': base + 'config',
      MODEL_CARD: base + 'card',
      'voice.onnx': base + 'onnx',
    },
    size: config.length + card.length + bytes.length,
  };

  const old = globalThis.fetch;
  let attempt = 0;
  let range;

  globalThis.fetch = async (url, opts) => {
    const p = new URL(url).pathname;

    if (p.endsWith('config')) return new Response(config);
    if (p.endsWith('card')) return new Response(card);

    if (attempt++ === 0) {
      let first = true;

      return new Response(
        new ReadableStream({
          pull(controller) {
            if (first) {
              first = false;
              controller.enqueue(bytes.subarray(0, 3));
            } else {
              controller.error(interruption);
            }
          },
        })
      );
    }

    range = opts.headers.Range;

    if (!range) return new Response(bytes);
    return new Response(bytes.subarray(3), {
      status: 206,
      headers: { 'Content-Range': 'bytes 3-5/6' },
    });
  };

  try {
    await assert.rejects(downloadModel(m), error => error === interruption);

    const r = await downloadModel(m);

    assert.equal(range, expectedRange);
    assert.deepEqual([...new Uint8Array(r.bytes)], [...bytes]);
  } finally {
    globalThis.fetch = old;
    await clearPartialDownloads();
  }
}

test('resume a pinned model download after a network interruption', () =>
  checkDownloadRetry(new TypeError('interrupted'), 'bytes=3-'));

test('resume a pinned model download after cancellation', () =>
  checkDownloadRetry(new DOMException('cancelled', 'AbortError'), 'bytes=3-'));

test('discard partial model bytes on ordinary errors', () =>
  checkDownloadRetry(new Error('invalid stream'), undefined));

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import 'fake-indexeddb/auto';

import {
  downloadModel,
  storeModel,
  loadModel,
  installedCatalog,
  deleteModel,
  sha256,
} from '../dist/models.js';

import {
  normalizeIPA,
  tokenizeKokoro,
  validateKokoroConfig,
} from '../dist/kokoro.js';

// --- Каталог ---
const cat = JSON.parse(readFileSync('dist/catalog.json'));

// --- Тест 1 ---
test('every supported language has two or more independent male and female identities', () => {
  for (const lang of ['uk', 'ru', 'en']) {
    for (const gender of ['male', 'female']) {
      const names = new Set(
        cat
          .filter(m => m.lang === lang)
          .flatMap(m =>
            Object.keys(m.speakers)
              .filter(n => m.genders?.[n] === gender)
              .map(n => n.toLowerCase())
          )
      );

      assert.ok(names.size >= 2, lang + ' ' + gender + ': ' + names.size);
    }
  }
});

// --- Тест 2 ---
test('Kokoro vocabulary, normalization, unsupported symbols and session length', () => {
  const cfg = {
    model: {
      vocab: {
        $: 0,
        ' ': 16,
        l: 54,
        ɹ: 123,
        ʧ: 133,
        ɡ: 92,
        a: 43,
        o: 57,
        ʒ: 147,
      },
    },
  };

  assert.equal(validateKokoroConfig(cfg), cfg);
  assert.equal(normalizeIPA('t͡ʃ r g', 'en'), 'ʧ ɹ ɡ');

  assert.deepEqual(tokenizeKokoro(cfg, 'ʧ ɹ🙂'), {
    ids: [133, 16, 123],
    skipped: ['🙂'],
  });

  assert.throws(() => tokenizeKokoro(cfg, '🙂'), /NO_PHONEMES/);
});

// --- Тест 3 ---
test('download verifies and stores multi-file Kokoro assets, pending models stay hidden', async () => {
  const repo = 'onnx-community/Kokoro-82M-v1.0-ONNX';
  const revision = 'a'.repeat(40);

  const config = JSON.stringify({ model: { vocab: { $: 0, ' ': 16, a: 43 } } });
  const enc = new TextEncoder();

  const contents = {
    'voice.json': enc.encode(config),
    MODEL_CARD: enc.encode('Apache 2.0'),
    'voice.onnx': new Uint8Array([1, 2, 3]),
    'voice.bin': new Uint8Array(1024),
  };

  const entries = await Promise.all(
    Object.entries(contents).map(async ([k, b]) => [
      k,
      {
        size: b.byteLength,
        sha256: await sha256(b.buffer),
      },
    ])
  );

  const m = {
    id: 'test-kokoro',
    name: 'Test',
    engine: 'kokoro',
    lang: 'en',
    revision,
    repo,
    bundled: false,
    voiceFiles: ['voice.bin'],
    speakers: { Test: 0 },
    files: Object.fromEntries(entries),
    size: entries.reduce((n, [, x]) => n + x.size, 0),
    urls: Object.fromEntries(
      Object.keys(contents).map(n => [
        n,
        'https://huggingface.co/' + repo + '/resolve/' + revision + '/' + n,
      ])
    ),
  };

  const original = globalThis.fetch;

  globalThis.fetch = async url => {
    const u = new URL(url);

    if (u.protocol === 'file:') {
      return new Response(JSON.stringify(cat));
    }

    return new Response(contents[u.pathname.split('/').at(-1)]);
  };

  try {
    const data = await downloadModel(m);

    assert.equal(data.extras['voice.bin'].byteLength, 1024);

    await storeModel({ ...data, pending: true });

    assert.ok(
      !(await installedCatalog()).some(x => x.id === m.id)
    );

    const loaded = await loadModel(m.id);

    assert.equal(loaded.meta.engine, 'kokoro');
    assert.deepEqual(loaded.cfg.model.vocab, {
      $: 0,
      ' ': 16,
      a: 43,
    });
    assert.equal(loaded.extras['voice.bin'].byteLength, 1024);

    await storeModel({ ...data, pending: false });

    assert.ok((await installedCatalog()).some(x => x.id === m.id));

    await deleteModel(m.id);

    await assert.rejects(
      downloadModel({ ...m, repo: 'untrusted/repo' }),
      /not allowlisted/
    );

    await assert.rejects(
      downloadModel({
        ...m,
        files: {
          ...m.files,
          'voice.bin': {
            ...m.files['voice.bin'],
            sha256: '0'.repeat(64),
          },
        },
      }),
      /MODEL_HASH/
    );
  } finally {
    globalThis.fetch = original;
    await deleteModel(m.id);
  }
});

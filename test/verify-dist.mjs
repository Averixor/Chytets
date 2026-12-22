import { readFileSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

// --- Хелпери ---
const hash = p =>
  createHash('sha256').update(readFileSync(p)).digest('hex');

// --- Метадані ---
const cat = JSON.parse(readFileSync('dist/catalog.json'));
const man = JSON.parse(readFileSync('dist/manifest.json'));

assert.equal(man.manifest_version, 3);

// --- Перевірка вбудованих моделей ---
for (const m of cat.filter(x => x.bundled)) {
  for (const [f, x] of Object.entries(m.files)) {
    const p = 'dist/model/' + m.id + '/' + f;

    assert.equal(statSync(p).size, x.size);
    assert.equal(hash(p), x.sha256);
  }
}

// --- Перевірка обов'язкових файлів ---
for (const f of [
  'offscreen.js',
  'offscreen.html',
  'worker.js',
  'background.js',
  'popup.html',
  'options.html',
  'export.html',
  'content.js',
  'readability/Readability.js',
  'ort/ort.wasm.min.mjs',
  'ort/ort-wasm-simd-threaded.mjs',
  'ort/ort-wasm-simd-threaded.wasm',
  'espeak/espeak-ng.js',
  'espeak/espeak-ng.wasm',
  'pdf/pdf.min.mjs',
  'pdf/pdf.worker.min.mjs',
  'icons/128.png',
  '_locales/uk/messages.json',
  '_locales/ru/messages.json',
  '_locales/en/messages.json',
  'licenses/onnxruntime.txt',
]) {
  assert.ok(existsSync('dist/' + f), 'Missing ' + f);
}

console.log('Verified bundled assets, hashes, MV3 and local runtime files.');

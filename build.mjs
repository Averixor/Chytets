import {
  cpSync, rmSync, mkdirSync, readdirSync, existsSync, readFileSync,
} from 'node:fs';

import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';

// --- Вбудовані моделі ---
if (!existsSync('assets/model') && existsSync('dist/model')) {
  cpSync('dist/model', 'assets/model', { recursive: true });
}

if (!existsSync('assets/model')) {
  throw Error(
    'Missing bundled models: restore dist/model from the distribution archive.'
  );
}

// --- Очищення dist ---
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });

// --- Копіювання джерел (крім тих, що збираються окремо) ---
for (const file of readdirSync('src')) {
  if (!['core.ts', 'content.js'].includes(file)) {
    cpSync('src/' + file, 'dist/' + file, { recursive: true });
  }
}

// --- Компіляція TypeScript ---
execFileSync(
  process.execPath,
  ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'],
  { stdio: 'inherit' }
);

// --- Збірка content.js ---
await build({
  entryPoints: ['src/content.js'],
  outfile: 'dist/content.js',
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  logLevel: 'warning',
});

// --- ONNX Runtime ---
for (const f of [
  'ort.wasm.min.mjs',
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
]) {
  cpSync(
    'node_modules/onnxruntime-web/dist/' + f,
    'dist/ort/' + f
  );
}

// --- eSpeak NG ---
for (const f of ['espeak-ng.js', 'espeak-ng.wasm']) {
  cpSync(
    'node_modules/espeak-ng/dist/' + f,
    'dist/espeak/' + f
  );
}

// --- Моделі ---
cpSync('assets/model', 'dist/model', { recursive: true });

// --- Readability ---
cpSync(
  'node_modules/@mozilla/readability/Readability.js',
  'dist/readability/Readability.js'
);

// --- PDF.js ---
for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
  cpSync(
    'node_modules/pdfjs-dist/legacy/build/' + f,
    'dist/pdf/' + f
  );
}

for (const f of ['cmaps', 'standard_fonts', 'wasm']) {
  if (existsSync('node_modules/pdfjs-dist/' + f)) {
    cpSync(
      'node_modules/pdfjs-dist/' + f,
      'dist/pdf/' + f,
      { recursive: true }
    );
  }
}

// --- Ліцензії ---
for (const [src, dst] of [
  ['node_modules/espeak-ng/LICENSE', 'espeak-ng.txt'],
  ['node_modules/@mozilla/readability/LICENSE.md', 'readability.md'],
  ['node_modules/pdfjs-dist/LICENSE', 'pdfjs.txt'],
]) {
  cpSync(src, 'dist/licenses/' + dst);
}

for (const f of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
  cpSync(f, 'dist/' + f);
}

if (existsSync('licenses')) {
  cpSync('licenses', 'dist/licenses', { recursive: true });
}

// --- Перевірка обов'язкових файлів ---
const manifest = JSON.parse(readFileSync('dist/manifest.json'));

for (const path of [
  manifest.background.service_worker,
  manifest.action.default_popup,
  manifest.options_ui.page,
  'offscreen.html',
  'worker.js',
  'content.js',
  'catalog.json',
]) {
  if (!existsSync('dist/' + path)) {
    throw Error('Missing ' + path);
  }
}

console.log('Production extension built: dist/');
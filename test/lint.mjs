import { ESLint } from 'eslint';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

// --- Збір файлів ---
const list = dir =>
  readdirSync(dir).flatMap(f => {
    const p = dir + '/' + f;
    return statSync(p).isDirectory() ? list(p) : [p];
  });

const files = [
  ...list('src'),
  ...list('test'),
  'build.mjs',
  'package.mjs',
].filter(f => /\.(m?js)$/.test(f) && f !== 'test/synth.mjs');

// --- Синтаксична перевірка ---
for (const f of files) {
  execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });
}

// --- ESLint ---
const eslint = new ESLint({
  overrideConfigFile: true,
  overrideConfig: [
    {
      files: ['**/*.js', '**/*.mjs'],
      languageOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
      rules: {
        'no-dupe-keys': 'error',
        'no-duplicate-case': 'error',
        'no-unreachable': 'error',
        'no-func-assign': 'error',
        'no-invalid-regexp': 'error',
        'no-unsafe-finally': 'error',
        'no-constant-condition': ['error', { checkLoops: false }],
        'no-obj-calls': 'error',
        'no-fallthrough': 'error',
      },
    },
  ],
});

const results = await eslint.lintFiles(files);
const formatter = await eslint.loadFormatter('stylish');
const out = formatter.format(results);

if (out) console.log(out);
if (results.some(r => r.errorCount)) process.exitCode = 1;

// --- Перевірка manifest / CSP ---
const manifest = JSON.parse(readFileSync('src/manifest.json'));

if (
  manifest.manifest_version !== 3 ||
  !manifest.content_security_policy.extension_pages.includes(
    "'wasm-unsafe-eval'"
  ) ||
  manifest.content_security_policy.extension_pages.includes("'unsafe-eval'")
) {
  throw Error('Invalid manifest CSP');
}

// --- Перевірка HTML ---
for (const f of list('src').filter(f => f.endsWith('.html'))) {
  const text = readFileSync(f, 'utf8');

  if (
    /<script\b[^>]*src\s*=\s*["']https?:/i.test(text) ||
    /<script\s*>(?!<\/script>)/i.test(text)
  ) {
    throw Error('External/inline executable script: ' + f);
  }
}

console.log('Syntax, ESLint and manifest/CSP checks finished');

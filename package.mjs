import { createWriteStream, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { ZipArchive } from 'archiver';

// --- Збірка й перевірка ---
execFileSync(process.execPath, ['build.mjs'], { stdio: 'inherit' });
execFileSync(process.execPath, ['test/verify-dist.mjs'], { stdio: 'inherit' });

// --- Архів ---
const filename = 'Chytets-1.1.3-full.zip';
const out = createWriteStream(filename);
const zip = new ZipArchive({ zlib: { level: 6 } });

const done = new Promise((resolve, reject) => {
  out.on('close', resolve);
  out.on('error', reject);
  zip.on('error', reject);
});

zip.pipe(out);

// --- Директорії ---
for (const dir of [
  'src', 'dist', 'test', 'reports', 'samples',
  'licenses', 'upstream', 'docs',
]) {
  if (existsSync(dir)) zip.directory(dir, dir);
}

// --- Файли в корені ---
for (const f of [
  'package.json', 'package-lock.json', 'build.mjs', 'package.mjs',
  'tsconfig.json', 'README.md', 'LICENSE',
  'THIRD_PARTY_NOTICES.md', 'CHANGELOG.md',
]) {
  if (existsSync(f)) zip.file(f, { name: f });
}

await zip.finalize();
await done;

console.log(filename, zip.pointer(), 'bytes');
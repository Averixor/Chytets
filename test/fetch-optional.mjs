import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// --- Каталог ---
const catalog = JSON.parse(readFileSync('src/catalog.json'));

// --- Завантаження опційних моделей ---
for (const m of catalog.filter(x => x.urls)) {
  const p = 'optional/' + m.id;
  mkdirSync(p, { recursive: true });

  for (const [name, url] of Object.entries(m.urls)) {
    const r = await fetch(url);

    if (!r.ok) throw Error('Download: HTTP ' + r.status);

    const data = Buffer.from(await r.arrayBuffer());

    if (
      data.length !== m.files[name].size ||
      createHash('sha256').update(data).digest('hex') !== m.files[name].sha256
    ) {
      throw Error('Model verification failed: ' + name);
    }

    writeFileSync(p + '/' + name, data);
  }

  console.log('Verified ' + m.id);
}

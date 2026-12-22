import { segmentText } from '../dist/core.js';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';

// --- Результати ---
const result = [];

// --- Розміри текстів ---
for (const size of [1000, 10000, 100000, 1000000]) {
  const text = ('Це тестове речення. Hello world.\n')
    .repeat(Math.ceil(size / 33))
    .slice(0, size);

  const start = performance.now();
  const segments = segmentText(text);
  const ms = performance.now() - start;

  assert.ok(segments.length);
  assert.ok(
    segments.every(
      s => s.text.length <= 240 && text.slice(s.start, s.end) === s.text
    )
  );

  result.push({
    size: text.length,
    segments: segments.length,
    ms,
    scope: 'Segmentation only; full audio not generated',
  });

  console.log(size, segments.length, ms.toFixed(2) + ' ms');
}

// --- Збереження ---
mkdirSync('reports', { recursive: true });

writeFileSync(
  'reports/performance.json',
  JSON.stringify(result, null, 2)
);

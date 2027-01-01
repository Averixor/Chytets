import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import * as pdf from '../dist/pdf/pdf.min.mjs';
import { htmlLeafTexts, htmlToPlainText } from '../src/html-text.js';

pdf.GlobalWorkerOptions.workerSrc = new URL(
  '../dist/pdf/pdf.worker.min.mjs',
  import.meta.url
).href;

test('HTML document extraction excludes inert and hidden content', async () => {
  const { readDocument } = await import('../dist/ui.js');
  const file = new File(
    ['<html><head><style>body { display: none }</style></head><body><h1>Hello</h1><script>alert(1)</script><div hidden>Secret</div><p>World</p></body></html>'],
    'fixture.html',
    { type: 'text/html' },
  );

  assert.equal(await readDocument(file), 'Hello\nWorld');
});

// --- Фікстура PDF ---
function fixture() {
  const content = 'BT /F1 18 Tf 72 720 Td (Hello Chytets PDF) Tj ET';

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream',
  ];

  let text = '%PDF-1.4\n';
  const offsets = [0];

  for (let i = 0; i < objects.length; i++) {
    offsets.push(text.length);
    text += (i + 1) + ' 0 obj\n' + objects[i] + '\nendobj\n';
  }

  const start = text.length;

  text +=
    'xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map(o => String(o).padStart(10, '0') + ' 00000 n \n')
      .join('') +
    'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\n' +
    'startxref\n' + start + '\n%%EOF\n';

  return new TextEncoder().encode(text);
}

// --- Тест ---
test('local PDF.js reads a real PDF text layer', async () => {
  const task = pdf.getDocument({
    data: fixture(),
    isEvalSupported: false,
    useSystemFonts: false,
    standardFontDataUrl: fileURLToPath(
      new URL('../dist/pdf/standard_fonts/', import.meta.url)
    ).replace(/\\/g, '/'),
    enableXfa: false,
  });

  const d = await task.promise;

  try {
    const page = await d.getPage(1);
    const content = await page.getTextContent();

    assert.ok(
      content.items
        .map(x => x.str)
        .join(' ')
        .includes('Hello Chytets PDF')
    );
  } finally {
    await task.destroy();
  }
});

test('HTML import keeps article text and drops scripts, nav and hidden nodes', () => {
  const text = htmlToPlainText(`<!DOCTYPE html>
    <html>
      <head><title>Ignore title</title><script>window.pwned = true</script></head>
      <body>
        <nav>Skip this menu</nav>
        <p hidden>Hidden paragraph</p>
        <p>Hello Chytets</p>
        <p>Fish &amp; chips</p>
        <script>window.pwned = true</script>
      </body>
    </html>`);

  assert.match(text, /Hello Chytets/);
  assert.match(text, /Fish & chips/);
  assert.doesNotMatch(text, /Skip this menu/);
  assert.doesNotMatch(text, /Hidden paragraph/);
  assert.doesNotMatch(text, /Ignore title/);
  assert.doesNotMatch(text, /pwned/);
});

test('Readability HTML maps to leaf block texts without a live parser', () => {
  const blocks = htmlLeafTexts(
    '<div><h1>Title</h1><p>First paragraph.</p><ul><li>Item one</li></ul></div>',
    'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,td,th,dd,dt,figcaption',
  );

  assert.deepEqual(blocks, ['Title', 'First paragraph.', 'Item one']);
});

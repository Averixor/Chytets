import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';

import {
  bindDownloadConfirmation,
  countVoices,
  minimumDownloads,
  recommendedDownloads,
  downloadOrigins,
} from '../src/voice-install.js';

// --- Каталог ---
const catalog = JSON.parse(readFileSync('src/catalog.json'));

const base = catalog.map(m => ({
  ...m,
  installed: m.bundled,
}));

const addInstalled = (models, ids) =>
  models.map(m => ({
    ...m,
    installed: m.installed || ids.includes(m.id),
  }));

// --- Тест 1 ---
test('minimum plan installs distinct two female and two male voices for all languages', () => {
  const p = minimumDownloads(base);

  assert.ok(p.complete);
  assert.deepEqual(
    p.models.map(m => m.id).sort(),
    [
      'en-kokoro-q8',
      'ru-kokoro-q8',
      'ru_RU-denis-medium',
      'uk_UA-oleksa-high',
    ].sort()
  );

  const after = addInstalled(
    base,
    p.models.map(m => m.id)
  ).filter(m => m.installed);

  for (const lang of ['uk', 'ru', 'en']) {
    const count = countVoices(after, lang);
    assert.ok(count.female >= 2 && count.male >= 2);
  }

  assert.deepEqual(
    minimumDownloads(addInstalled(base, p.models.map(m => m.id))),
    { models: [], complete: true }
  );
});

// --- Тест 2 ---
test('minimum and recommended plans respect installed models; quality variants do not inflate counts', () => {
  const m = addInstalled(base, [
    'uk_UA-mykyta-high',
    'uk_UA-tetiana-high',
    'ru-kokoro-q8',
    'ru_RU-natasha-medium',
  ]);

  assert.deepEqual(
    countVoices(m.filter(x => x.installed), 'uk'),
    { female: 2, male: 1 }
  );

  assert.deepEqual(
    countVoices(m.filter(x => x.installed), 'ru'),
    { female: 3, male: 1 }
  );

  const missing = minimumDownloads(m).models.map(m => m.id);

  assert.deepEqual(
    missing.sort(),
    ['en-kokoro-q8', 'ru_RU-denis-medium', 'uk_UA-oleksa-high'].sort()
  );

  const rec = recommendedDownloads(m);

  assert.ok(rec.every(m => !m.installed && m.recommended));
  assert.deepEqual(
    new Set(rec.map(x => x.lang)),
    new Set(['uk', 'ru', 'en'])
  );
});

// --- Фікстура для DOM ---
function fixture(granted = true, throws = false) {
  const { document } = parseHTML(readFileSync('src/options.html', 'utf8'));

  const get = id => document.getElementById(id);
  const dialog = get('downloadDialog');

  dialog.showModal = () => {
    dialog.open = true;
  };
  dialog.close = () => {
    dialog.open = false;
  };

  const accept = get('downloadAccept');
  const cancel = get('downloadDismiss');
  const summary = get('downloadPlan');
  const log = [];

  let gesture = false;
  let resolvePermission;

  const permission = new Promise(r => (resolvePermission = r));

  const permissions = {
    request(p) {
      assert.equal(
        gesture,
        true,
        'permission must be requested synchronously in the button click'
      );
      assert.deepEqual(p, { origins: downloadOrigins });
      log.push('permission');
      if (throws) {
        throw Error('This function must be called during a user gesture');
      }
      return permission;
    },
  };

  const ui = bindDownloadConfirmation({
    dialog,
    summary,
    accept,
    cancel,
    permissions,
    install: list => {
      log.push(['install', list.map(m => m.id)]);
    },
    onBusy: v => log.push(['busy', v]),
    onError: e => log.push(['error', e.message]),
    denied: () => 'denied',
  });

  function click(el) {
    gesture = true;
    try {
      return el.onclick();
    } finally {
      gesture = false;
    }
  }

  return {
    ui,
    dialog,
    summary,
    accept,
    cancel,
    log,
    click,
    resolve: () => resolvePermission(granted),
  };
}

// --- Тест 3 ---
test('opening the download dialog neither requests permission nor downloads; confirm requests on the same user gesture', async () => {
  const f = fixture();
  const m = minimumDownloads(base).models;

  assert.ok(f.ui.open(m, 'Review plan'));
  assert.equal(f.summary.textContent, 'Review plan');
  assert.deepEqual(f.log, []);

  const p = f.click(f.accept);

  assert.deepEqual(f.log, ['permission', ['busy', true]]);
  assert.equal(f.dialog.open, false);

  f.click(f.accept);
  assert.equal(f.ui.open(m, 'duplicate'), false);

  f.resolve();
  await p;

  assert.deepEqual(f.log, [
    'permission',
    ['busy', true],
    ['install', m.map(x => x.id)],
    ['busy', false],
  ]);
});

// --- Тест 4 ---
test('cancel and Escape never ask permission or start downloads', () => {
  const f = fixture();
  const m = minimumDownloads(base).models;

  f.ui.open(m, 'Review');
  f.click(f.cancel);
  f.click(f.accept);
  assert.deepEqual(f.log, []);

  f.ui.open(m, 'Review');
  f.dialog.dispatchEvent(
    new f.dialog.ownerDocument.defaultView.Event('cancel')
  );
  f.dialog.close();
  f.click(f.accept);
  assert.deepEqual(f.log, []);
});

// --- Тест 5 ---
test('denied permissions never start a download; retry is enabled', async () => {
  const f = fixture(false);
  const m = minimumDownloads(base).models;

  f.ui.open(m, 'Review');
  const p = f.click(f.accept);
  f.resolve();
  await p;

  assert.deepEqual(f.log, [
    'permission',
    ['busy', true],
    ['error', 'denied'],
    ['busy', false],
  ]);

  assert.ok(f.ui.open(m, 'Retry'));
});

// --- Тест 6 ---
test('synchronous permission rejection leaves dialog usable and reports error', () => {
  const f = fixture(false, true);
  const m = minimumDownloads(base).models;

  f.ui.open(m, 'Review');
  f.click(f.accept);

  assert.deepEqual(f.log, [
    'permission',
    ['error', 'This function must be called during a user gesture'],
  ]);

  assert.ok(f.ui.open(m, 'Retry'));
});

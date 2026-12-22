import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

// --- Підготовка ---
const profile = await mkdtemp(resolve(tmpdir(), 'chytets-e2e-'));
const dist = resolve('dist');

let browser;
let phase = 'launch';
const result = [];

const pass = name => {
  result.push({ name, status: 'PASS' });
  console.log('PASS', name);
};

try {
  // --- Запуск Chromium ---
  const executablePath = process.env.CHROME_PATH || undefined;

  browser = await chromium.launchPersistentContext(profile, {
    executablePath,
    channel: executablePath ? undefined : 'chromium',
    headless: true,
    ignoreDefaultArgs: ['--disable-extensions', '--mute-audio'],
    args: [
      '--no-sandbox',
      '--disable-extensions-except=' + dist,
      '--load-extension=' + dist,
      '--autoplay-policy=no-user-gesture-required',
    ],
  });

  // --- Service worker ---
  const worker =
    browser.serviceWorkers()[0] ||
    (await browser.waitForEvent('serviceworker', { timeout: 15000 }));

  const id = new URL(worker.url()).host;
  pass('clean MV3 service worker installed');
  phase = 'extension';

  // --- Popup ---
  const p = await browser.newPage();
  const errors = [];

  p.on('pageerror', e => errors.push(e.message));

  await p.goto('chrome-extension://' + id + '/popup.html');
  await p.locator('#text').waitFor();

  const command = (cmd, data = {}) =>
    p.evaluate(
      ({ cmd, data }) =>
        chrome.runtime.sendMessage({
          v: 1,
          to: 'bg',
          cmd,
          data,
          requestId: crypto.randomUUID(),
        }),
      { cmd, data }
    );

  const until = async predicate => {
    for (let n = 0; n < 240; n++) {
      const r = await command('STATE');

      if (r.state?.status === 'error') throw Error(r.state.error);
      if (predicate(r.state)) return r.state;

      await p.waitForTimeout(500);
    }

    throw Error('State timeout');
  };

  // --- Мережа заблокована ---
  await browser.route(/^https?:\/\//, r => r.abort());

  await p
    .locator('#text')
    .fill(
      'Добрий день! Це тест локального українського голосу. Наступне речення для перевірки паузи.'
    );

  await p.locator('#read').click();

  await until(s => s.status === 'playing');
  pass('new local PCM plays after network blocked');

  // --- Пауза / 35с / продовження ---
  await command('PAUSE');
  assert.equal((await command('STATE')).state.status, 'paused');

  await p.waitForTimeout(35000);
  await command('RESUME');

  await until(s => s.status === 'playing');
  pass('pause / 35s / resume');

  // --- Стоп ---
  const stopped = await command('STOP');
  assert.equal(stopped.state.status, 'stopped');

  const cleared = (await command('STATE')).state;
  assert.equal(cleared.status, 'idle');
  assert.equal(cleared.sessionId, null);
  pass('stop');

  // --- Інші мови ---
  for (const [lang, text] of [
    ['ru', 'Здравствуйте. Это проверка звука.'],
    ['en', 'Hello. This is the English voice.'],
  ]) {
    await command('START', { text, config: { lang } });
    await until(s => s.status === 'playing');
    await command('STOP');
    pass(lang + ' speech');
  }

  // --- Експорт WAV ---
  await command('START', {
    text: 'Текст для експорту. Друге речення.',
    config: { lang: 'uk' },
  });

  await until(s => s.status === 'playing');

  const e = await browser.newPage();
  await e.goto('chrome-extension://' + id + '/export.html');
  await e.locator('#start').click();
  await e.locator('#download').waitFor();

  await e.waitForFunction(
    () => !document.querySelector('#download').disabled,
    { timeout: 120000 }
  );

  pass('WAV export generated');
  await e.close();

  // --- Каталог моделей ---
  const options = await browser.newPage();
  await options.goto('chrome-extension://' + id + '/options.html#models');
  await options.locator('#modelList .model-card').first().waitFor();

  assert.ok((await options.locator('.model-card').count()) >= 3);
  pass('models catalogue');

  // --- Помилки popup ---
  assert.deepEqual(errors, []);
  pass('popup no uncaught errors');
} catch (e) {
  result.push({
    name: phase,
    status: phase === 'launch' ? 'BLOCKED' : 'FAIL',
    error: e.message.slice(0, 3000),
  });

  console.error(e.message);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
  await mkdir('reports', { recursive: true });

  await writeFile(
    'reports/e2e.json',
    JSON.stringify(result, null, 2)
  );
}

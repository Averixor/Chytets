import { monitor, preparePair } from './parallel-benchmark.mjs';
import { chromium } from 'playwright';
import { appendFile, cp, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const temp = await mkdtemp(join(tmpdir(), 'reader-bench-'));
const dist = join(temp, 'dist');
const text = 'Добрий день! Це тест локального українського голосу. Наступне речення для перевірки паузи.';
const high = 'uk_UA-mykyta-high';

const compare = process.argv.includes('--compare');
const probe = compare || process.argv.includes('--probe');
const runs = Number(process.env.BENCH_RUNS ?? (probe ? 1 : 10));
assert.ok(Number.isSafeInteger(runs) && runs > 0);
const hosts = new Map();
const launched = new Set();
async function run(id, n, folder, attempt) {
  const firstForBuild = !launched.has(folder);
  launched.add(folder);
  let stage = 'launch';
  const started = performance.now();
  const log = (phase, extra = {}) => console.error(JSON.stringify({
    phase, n, id, attempt, firstForBuild, elapsedMs: Math.round(performance.now() - started), ...extra
  }));
  let finish;
  let extensionHost = hosts.get(folder);
  const profile = join(temp, id + n);
  const browser = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROME_PATH,
    // Avoid Playwright's legacy headless switch: Chrome 120 needs new headless for MV3 here.
    headless: false,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--headless=new', '--mute-audio', '--disable-background-networking', '--disable-extensions-except=' + folder,
      '--load-extension=' + folder, '--autoplay-policy=no-user-gesture-required'],
  });
  try {
    browser.setDefaultTimeout(15000);
    await browser.route(/^https?:/, route => route.abort());
    if (!extensionHost) {
      stage = 'discovery';
      const find = w => w.url().startsWith('chrome-extension://');
      for (const timeout of [15000, 30000]) {
        try {
          const worker = browser.serviceWorkers().find(find) ||
            await browser.waitForEvent('serviceworker', { predicate: find, timeout });
          extensionHost = new URL(worker.url()).host;
          log('discovered');
          break;
        } catch (e) {
          log('discovery-failure', { timeout, message: e.message.slice(0, 120) });
          if (timeout === 30000 || e.name !== 'TimeoutError') throw e;
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }
    }
    stage = 'ready';
    const page = await browser.newPage();
    page.on('pageerror', e => log(stage + '-page-error', { message: e.message.slice(0, 120) }));

    await page.goto('chrome-extension://' + extensionHost + '/popup.html');
    await page.locator('#text').waitFor();
    const reply = await page.evaluate(() => chrome.runtime.sendMessage({
      v: 1, to: 'bg', cmd: 'STATE', data: {}, requestId: crypto.randomUUID()
    }));
    assert.ok(reply?.ok, 'Background STATE failed');
    log('ready');
    hosts.set(folder, extensionHost);
    stage = 'setup';
    if (id === high) {
      await page.evaluate(() => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.id = 'benchInput';
        input.hidden = true;
        document.body.append(input);
      });
      await page.locator('#benchInput').setInputFiles(['voice.onnx', 'voice.json'].map(f => resolve('optional', id, f)));
      await page.evaluate(async id => {
        const { catalog, storeModel } = await import('./models.js');
        const meta = (await catalog()).find(m => m.id === id);
        const [model, config] = document.querySelector('#benchInput').files;
        await storeModel({ id, meta, bytes: await model.arrayBuffer(), config: await config.text() });
        await chrome.storage.local.set({ config: { lang: 'uk', voices: { uk: id }, speakers: { uk: 0 } } });
      }, id);
      await page.reload();
    }
    await page.locator('#text').fill(text);
    await page.evaluate(() => {
      window.samples = [];
      window.timeline = [];
      chrome.runtime.onMessage.addListener(m => {
        if (m.probe) window.timeline.push(m.probe);
        if (m.sample) window.samples.push(m.sample);
      });
      document.querySelector('#read').addEventListener('click', () => {
        window.clickTime = performance.timeOrigin + performance.now();
      }, true);
    });
    if (compare) finish = await monitor(browser);
    stage = 'playback';
    await page.click('#read');
    await page.waitForFunction(() => window.samples.length >= 6 ||
      document.querySelector('#status').dataset.status === 'error', null, { timeout: 90000 });
    const result = await page.evaluate(() => {
      const s = window.samples;
      if (s.length < 6) throw Error(document.querySelector('#status').textContent);
      return {
        id: s[0].model, speaker: s[0].speaker, threads: s[0].threads,
        start: Math.round(s[0].time - window.clickTime),
        gaps: [2, 4].map(i => Math.round(s[i].time - s[i - 1].time)),
        timeline: window.timeline,
        samples: s,
        events: s.map(x => x.type).join(' '),
      };
    });
    assert.equal(result.id, id);
    assert.equal(result.speaker, 0);
    assert.equal(result.events, 'playing ended playing ended playing ended');
    const { samples, timeline, ...summary } = result;
    if (probe) {
      const levels = samples.at(-1).levels;
      assert.ok(levels?.length, 'No audio at the meter');
      summary.quietMs = [1, 3].map(i => {
        const mid = (samples[i].clock + samples[i + 1].clock) / 2;
        const before = levels.findLast(t => t <= mid);
        const after = levels.find(t => t > mid);
        assert.ok(before && after, 'Missing audio around boundary');
        return after - before - 10;
      });
      summary.clockGaps = [1, 3].map(i => samples[i + 1].clock - samples[i].clock);
      summary.timeline = timeline.map(t => ({ ...t, at: Math.round(t.at - samples[0].time) }));
    }
    if (compare) {
      const clients = folder === dist ? 1 : 2;
      assert.equal(result.threads, 4 / clients);
      summary.clients = clients;
      summary.resources = await finish();
      finish = null;
      summary.totalMs = Math.round(samples.at(-1).time - samples[0].time + result.start);
    }
    console.log(JSON.stringify({ n, ...summary }));
  } catch (error) {
    log(stage + '-failure', { message: error.message.slice(0, 100) });
    throw error;
  } finally {
    if (finish) await finish().catch(() => {});
    await browser.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
}

const meterCode = `class LevelMeter extends AudioWorkletProcessor {
  count = 0;
  energy = 0;

  process(inputs, outputs) {
    const channel = inputs[0][0];
    const size = outputs[0][0].length;
    for (let i = 0; i < size; i++) {
      const sample = channel?.[i] ?? 0;
      this.energy += sample * sample;
      if (++this.count === Math.round(sampleRate / 100)) {
        if (this.energy / this.count >= 1e-5)
          this.port.postMessage((currentFrame + i + 1) / sampleRate);
        this.energy = this.count = 0;
      }
    }
    return true;
  }
}
registerProcessor('level-meter', LevelMeter);`;

const probeCode = `const ctx = new AudioContext();
await ctx.audioWorklet.addModule('./level-meter.js');
const meter = new AudioWorkletNode(ctx, 'level-meter', { channelCount: 1, channelCountMode: 'explicit' });
ctx.createMediaElementSource(audio).connect(meter).connect(ctx.destination);
await ctx.resume();
const levels = [];
meter.port.onmessage = e => levels.push(Math.round(e.data * 1000));
let lastEvent;
for (const type of ['playing', 'ended']) {
  audio.addEventListener(type, () => {
    if (type === lastEvent) return;
    lastEvent = type;
    const now = performance.timeOrigin + performance.now();
    if (type === 'playing') traceJob('playing', activeIndex);
    const entry = cache.get(activeIndex);
    const record = {
      type, model: state.model, speaker: state.speaker, time: now,
      clock: Math.round(ctx.currentTime * 1000), threads: entry?.metrics.threads
    };
    if (type === 'ended' && state.status === 'completed')
      setTimeout(() => chrome.runtime.sendMessage({ sample: { ...record, levels } }), 250);
    else chrome.runtime.sendMessage({ sample: record });
  });
}
function traceJob(kind, index, result) {
  const readyAhead = [...cache.keys()].filter(j => j > index).length;
  chrome.runtime.sendMessage({ probe: {
    kind, index, readyAhead, jobIndex, at: performance.timeOrigin + performance.now(),
    synthMs: result && Math.round(result.ms), loadMs: result && Math.round(result.loadMs),
    pcmMs: result && Math.round(1000 * result.pcm.length / result.rate)
  }});
}
`;

try {
  await cp('dist', dist, { recursive: true });
  if (probe) {
    const file = join(dist, 'offscreen.js');
    const source = await readFile(file, 'utf8');
    for (const marker of ['jobIndex = next;', 'cache.set(next,', 'audio.onended = () => {'])
      assert.ok(source.includes(marker), 'Missing benchmark hook: ' + marker);
    const instrumented = source
      .replace('jobIndex = next;', "jobIndex = next; traceJob('start', next);")
      .replace('cache.set(next,', "traceJob('ready', next, result); cache.set(next,")
      .replace('audio.onended = () => {', "audio.onended = () => { traceJob('end', activeIndex);");
    await writeFile(file, instrumented);
    await writeFile(join(dist, 'level-meter.js'), meterCode);
  }
  await appendFile(join(dist, 'offscreen.js'), probe ? probeCode : `
let lastEvent;
for (const type of ['playing', 'ended']) {
  audio.addEventListener(type, () => {
    if (type === lastEvent) return;
    lastEvent = type;
    chrome.runtime.sendMessage({ sample: {
      type, model: state.model, speaker: state.speaker, threads: snapshot().metrics?.threads,
      time: performance.timeOrigin + performance.now()
    }});
  });
}
`);
  const variants = compare ? [dist, await preparePair(dist)] : [dist];
  for (let n = 1; n <= runs; n++) {
    if (n > 1) variants.reverse();
    for (const folder of variants) {
      for (const id of (probe ? [high] : ['uk', high])) {
        for (let attempt = 1; attempt <= 4; attempt++) {
          try {
            await run(id, n, folder, attempt);
            break;
          } catch (e) {
            console.error('Failed', id, n, attempt, e.message.slice(0, 90));
            if (attempt === 4) throw e;
          }
        }
      }
    }
  }
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 4 });
}

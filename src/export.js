import { $, init, config, send, act, status, t, fillLang, fillVoices, download, readDocument } from './ui.js';
import { segmentText, languageFor, target, pcm16, resample, wavHeader, settings } from './core.js';
import { SynthClient } from './client.js';

// ============================================================
// Константы экспорта
// ============================================================
const RATE = 24000;
const PAUSE_SENTENCE = 0.1;   // внутри абзаца, секунды
const PAUSE_PARAGRAPH = 0.25; // между абзацами
const MAX_SAMPLES = Math.floor((0xffffffff - 36) / 2); // лимит RIFF

const el = Object.fromEntries(
  ['text', 'lang', 'voice', 'start', 'cancel', 'progress', 'position',
   'download', 'file', 'import'].map(id => [id, $(id)]));

// ============================================================
// Состояние страницы: idle | running | done
// Единственное место, где решается, что доступно пользователю.
// ============================================================
let pageState = 'idle';
let blob = null;
let exportConfig;
let running = null; // { client, controller } пока идёт синтез

function render() {
  const busy = pageState === 'running';
  el.start.disabled = busy;
  el.cancel.disabled = !busy;
  el.download.disabled = !(pageState === 'done' && blob);
  // Пока синтезируем, вход заморожен: parts и cfg уже зафиксированы,
  // UI не должен делать вид, что правки на что-то влияют.
  for (const node of [el.text, el.lang, el.voice, el.import]) node.disabled = busy;
}

function setState(next) {
  pageState = next;
  render();
}

// ============================================================
// Конфиг экспорта: база из сессии чтения + выбор в UI.
// Экспорт всегда Piper, системный движок WAV не отдаёт.
// ============================================================
function buildConfig() {
  let cfg = settings({ ...exportConfig, lang: el.lang.value, engine: 'piper' });
  if (el.voice.value) {
    const [lang, id, speaker] = JSON.parse(el.voice.value);
    cfg = settings({
      ...cfg,
      voices: { ...cfg.voices, [lang]: id },
      speakers: { ...cfg.speakers, [lang]: speaker },
    });
  }
  return cfg;
}

// ============================================================
// Синтез: части -> WAV Blob. Про DOM не знает, прогресс - колбэком,
// отмена - AbortSignal + закрытие клиента снаружи.
// ============================================================
async function exportWav(client, parts, cfg, signal, onProgress) {
  const pieces = [];
  let count = 0;

  const push = samples => {
    if (count + samples.length > MAX_SAMPLES)
      throw Error('WAV exceeds RIFF 4 GB technical limit. Split the document.');
    pieces.push(new Blob([samples]));
    count += samples.length;
  };

  for (let i = 0; i < parts.length; i++) {
    signal.throwIfAborted();
    const lang = languageFor(parts[i].text, cfg);
    const { id, speaker } = target(cfg, lang);
    const r = await client.synth(id, parts[i].text, speaker, { signal });
    push(pcm16(resample(r.pcm, r.rate, RATE)));

    if (i + 1 < parts.length) {
      const pauseSec = parts[i].paragraph === parts[i + 1].paragraph
        ? PAUSE_SENTENCE : PAUSE_PARAGRAPH;
      push(new Int16Array(Math.round(RATE * pauseSec)));
    }
    onProgress(i + 1, parts.length, count / RATE);
  }

  return new Blob([wavHeader(RATE, count), ...pieces], { type: 'audio/wav' });
}

async function runExport() {
  const parts = segmentText(el.text.value);
  if (!parts.length) throw Error(t('noText'));
  const cfg = buildConfig();

  // Pause active reading while generating another full session.
  await send('PAUSE');

  const client = new SynthClient();
  const controller = new AbortController();
  running = { client, controller };
  blob = null;
  el.progress.value = 0;
  el.position.textContent = '';
  setState('running');

  try {
    blob = await exportWav(client, parts, cfg, controller.signal,
      (done, total, seconds) => {
        el.progress.value = done / total * 100;
        el.position.textContent = `${done} / ${total} · ${seconds.toFixed(1)} s`;
      });
    setState('done');
    status(t('exportDone'));
  } catch (e) {
    setState('idle');
    // Отмена - не ошибка: не показываем её через act() как сбой.
    if (controller.signal.aborted) return;
    throw e;
  } finally {
    client.close();
    running = null;
    render();
  }
}

function cancelExport() {
  if (!running) return;
  running.controller.abort();
  // signal отменяет ожидание, close() реально убивает воркер:
  // уже запущенный синтез иначе доработает предложение до конца.
  running.client.close();
}

// ============================================================
// Инициализация и обработчики
// ============================================================
await act(async () => {
  await init();
  exportConfig = config;
  try {
    const r = await send('EXPORT');
    if (r.text) el.text.value = r.text;
    exportConfig = settings(r.config);
  } catch {
    // Нет активной сессии чтения - страница всё равно рабочая:
    // текст можно вставить или импортировать вручную.
  }

  fillLang(el.lang);
  el.lang.value = exportConfig.lang;
  fillVoices(el.voice, exportConfig.lang);
  render();

  el.lang.onchange = () => fillVoices(el.voice, el.lang.value);

  el.import.onclick = () => el.file.click();
  el.file.onchange = () => act(async () => {
    const file = el.file.files[0];
    // Сброс до чтения: тот же файл можно выбрать повторно,
    // даже если чтение упадёт.
    el.file.value = '';
    if (file) el.text.value = await readDocument(file);
  });

  el.start.onclick = () => {
    if (pageState === 'running') return;
    void act(runExport);
  };
  el.cancel.onclick = cancelExport;
  el.download.onclick = () => {
    if (blob) download(blob, `chytets-${new Date().toISOString().slice(0, 10)}.wav`);
  };
});

window.addEventListener('pagehide', cancelExport);

import {
  $, t, init, config, models, save, send, act, status,
  fillLang, refreshEngine, selectEngine, chooseVoice, reloadModels,
  examples, opt, download, defaults, languages,
} from './ui.js';
import {
  importModel, storeModel, deleteModel,
  downloadModel, clearPartialDownloads,
} from './models.js';
import { SynthClient } from './client.js';
import {
  bindDownloadConfirmation, countVoices,
  minimumDownloads, recommendedDownloads,
} from './voice-install.js';

/* ============================================================
   State
   ============================================================ */

const TABS = ['general', 'models', 'appearance', 'privacy'];
const MAX_SETTINGS_BYTES = 100_000;

let controller = null; // AbortController for the active download
let probe = null; // SynthClient used to test a fresh install
let working = false; // download or import in progress
let sampleAudio = null;
let confirmation = null;

/* ============================================================
   Small DOM helpers
   ============================================================ */

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function button(text, handler, primary = false) {
  const b = node('button', primary ? 'primary' : '', text);
  b.type = 'button';
  b.disabled = working;
  b.onclick = () => act(handler);
  return b;
}

const megabytes = bytes => (bytes / 1e6).toFixed(1);
const totalSize = list => list.reduce((sum, m) => sum + m.size, 0);

const throwIfCancelled = () => {
  if (controller?.signal.aborted) {
    throw new DOMException('Cancelled', 'AbortError');
  }
};

/* ============================================================
   Installing models
   ============================================================ */

/**
 * Stores the model as pending, synthesizes a probe sentence
 * with it, and only then marks it installed. A model that
 * fails the probe is deleted again, so a broken download
 * never appears as a usable voice.
 */
async function testInstall(model) {
  await storeModel({ ...model, pending: true });

  try {
    throwIfCancelled();
    probe = new SynthClient();

    // Downloaded models are probed with every speaker;
    // user-imported ones only with the first, since their
    // speaker list comes from an untrusted config.
    const speakers = Object.values(model.meta.speakers);
    const toProbe = model.meta.urls ? speakers : speakers.slice(0, 1);

    for (const speaker of toProbe) {
      throwIfCancelled();
      await probe.synth(model.id, examples[model.meta.lang], speaker);
    }

    throwIfCancelled();
    await storeModel({ ...model, pending: false });
  } catch (e) {
    await deleteModel(model.id);
    throw e;
  } finally {
    probe?.close();
    probe = null;
  }
}

function prepareInstall(list) {
  if (working) return;

  const missing = list.filter(m => !m.installed);
  if (!missing.length) return;

  const lines = missing.map(
    m =>
      `${m.name} · ${languages[m.lang]} · ${megabytes(m.size)} MB · ${m.license}`,
  );
  lines.push('', `${t('modelSize')}: ${megabytes(totalSize(missing))} MB`);

  confirmation.open(missing, lines.join('\n'));
}

async function installSet(list) {
  const size = totalSize(list);
  let loaded = 0;

  try {
    for (const model of list) {
      throwIfCancelled();

      const data = await downloadModel(model, {
        signal: controller.signal,
        onProgress: n => {
          $('downloadProgress').value = ((loaded + n) / size) * 100;
          status(
            `${model.name} · ${megabytes(loaded + n)} / ${megabytes(size)} MB`,
          );
        },
      });

      status(`${model.name} · ${t('working')}`);
      await testInstall(data);
      loaded += model.size;

      await reloadModels();
      await fillGeneral();
      renderModels();
    }
    status(t('installed'));
  } finally {
    await reloadModels();
    await fillGeneral();
  }
}

function setWorking(value) {
  working = value;
  $('downloadProgress').hidden = !value;
  $('cancel').hidden = !value;
  $('add').disabled = value;
  renderModels();
}

function downloadStatus(value) {
  if (value) {
    controller = new AbortController();
    sampleAudio?.pause();
    $('downloadProgress').value = 0;
    status(t('working'));
  } else {
    controller = null;
  }
  setWorking(value);
}

function showInstallError(e) {
  const cancelled = e?.name === 'AbortError';
  const message = cancelled
    ? t('downloadCancelled')
    : e?.message?.includes('user gesture')
      ? t('gestureError')
      : e?.message || String(e);
  status(message, !cancelled);
}

async function useModel(model, speaker) {
  await save({
    engine: 'piper',
    voices: { ...config.voices, [model.lang]: model.id },
    speakers: { ...config.speakers, [model.lang]: speaker },
    lang: model.lang,
  });
  await fillGeneral();
  status(t('ready'));
}

/* ============================================================
   Model list rendering
   ============================================================ */

function renderVoiceSummary() {
  const installed = models.filter(m => m.installed);
  const counts = Object.keys(languages).map(lang => {
    const count = countVoices(installed, lang);
    const enough = count.female >= 2 && count.male >= 2 ? ' ✓' : '';
    return `${languages[lang]}: ${count.female} ♀️ / ${count.male} ♂️${enough}`;
  });
  $('voiceSummary').textContent =
    `${t('readyVoices')} · ${counts.join('  |  ')}`;
}

function renderInstallButtons() {
  // Download plans deliberately ignore the presentation filters.
  const recommended = recommendedDownloads(models);
  const minimum = minimumDownloads(models);

  const setup = (id, list, label, enabled = true) => {
    const b = $(id);
    b.disabled = working || !enabled || !list.length;
    b.textContent =
      t(label) +
      (list.length
        ? ` · ${(totalSize(list) / 1e6).toFixed(0)} MB`
        : '');
    b.onclick = () => act(() => prepareInstall(list));
  };

  setup('installSet', recommended, 'installSet');
  setup('installMinimum', minimum.models, 'installMinimum', minimum.complete);

  $('voiceMinimumStatus').textContent = t(
    !minimum.complete
      ? 'minimumUnavailable'
      : minimum.models.length
        ? 'minimumMissing'
        : 'minimumReady',
  );
}

function matchesFilters(model, { query, lang, gender }) {
  if (lang && lang !== 'auto' && lang !== model.lang) return false;

  if (
    gender &&
    gender !== 'auto' &&
    !Object.values(model.genders || {}).includes(gender)
  ) {
    return false;
  }

  const haystack =
    `${model.name} ${model.modelId} ${Object.keys(model.speakers).join(' ')}`
      .toLowerCase();
  return haystack.includes(query);
}

function speakerSelect(model, gender) {
  const select = document.createElement('select');
  select.setAttribute('aria-label', t('voice'));

  for (const [name, id] of Object.entries(model.speakers)) {
    if (gender && gender !== 'auto' && model.genders?.[name] !== gender) {
      continue;
    }
    const suffix = model.genders?.[name]
      ? ` · ${t(model.genders[name])}`
      : '';
    opt(select, String(id), name + suffix);
  }

  return select;
}

function modelDetails(model) {
  const details = document.createElement('details');
  const hash = model.files?.['voice.onnx']?.sha256 || '—';

  details.append(
    node('summary', '', t('modelDetails')),
    node(
      'pre',
      '',
      [
        model.modelId,
        model.license,
        `SHA-256: ${hash}`,
        model.revision || 'Bundle content hash',
      ].join('\n'),
    ),
  );

  if (model.source) {
    const link = node('a', '', 'Source / MODEL_CARD');
    link.href = model.source;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    details.append(link);
  }

  return details;
}

async function playSample(model, speakerId) {
  sampleAudio?.pause();

  const file = model.sampleFiles[speakerId];
  if (!file) throw Error(t('unavailable'));

  sampleAudio = $('samplePlayer');
  sampleAudio.hidden = false;
  sampleAudio.src = chrome.runtime.getURL('previews/' + file);

  try {
    await Promise.all([send('PAUSE'), sampleAudio.play()]);
  } catch (e) {
    sampleAudio.pause();
    throw e;
  }
}

async function previewModel(model, speaker) {
  sampleAudio?.pause();
  await send('START', {
    text: examples[model.lang],
    config: {
      ...config,
      engine: 'piper',
      lang: model.lang,
      voices: { ...config.voices, [model.lang]: model.id },
      speakers: { ...config.speakers, [model.lang]: speaker },
    },
  });
  status(t('playing'));
}

async function removeModel(model) {
  if (!confirm(`${t('remove')} ${model.name}?`)) return;

  await send('STOP');
  await deleteModel(model.id);

  if (config.voices[model.lang] === model.id) {
    await save({
      voices: { ...config.voices, [model.lang]: model.lang },
      speakers: { ...config.speakers, [model.lang]: 0 },
    });
  }

  await reloadModels();
  await fillGeneral();
  renderModels();
}

function modelActions(model, voice) {
  const actions = node('div', 'card-actions');
  const speaker = () => +voice.value;

  if (model.sampleFiles) {
    actions.append(
      button(t('sample'), () => playSample(model, voice.value)),
    );
  }

  if (model.installed) {
    actions.append(
      button(t('use'), () => useModel(model, speaker()), true),
      button(t('preview'), () => previewModel(model, speaker())),
    );
    if (!model.bundled) {
      actions.append(button(t('remove'), () => removeModel(model)));
    }
  } else if (model.urls) {
    actions.append(
      button(t('download'), () => prepareInstall([model]), true),
    );
  } else {
    actions.append(node('span', 'mini', t('unavailable')));
  }

  return actions;
}

function modelCard(model, gender) {
  const card = node('article', 'panel model-card');

  const head = node('div', 'row');
  head.append(
    node('div', 'title grow', model.name),
    node(
      'span',
      'chip',
      model.bundled
        ? t('bundled')
        : model.installed
          ? t('installed')
          : t('notInstalled'),
    ),
  );

  const voice = speakerSelect(model, gender);

  card.append(
    head,
    node(
      'p',
      '',
      `${languages[model.lang]} · ${model.engine} ${model.quality} · ` +
        `${model.rate} Hz · ${megabytes(model.size)} ${t('bytes')}`,
    ),
    voice,
  );

  if (model.recommended) {
    card.append(node('p', 'mini', t('recommended')));
  }
  if (model.frontend) {
    card.append(node('p', 'mini', t('kokoroRU')));
  }

  card.append(modelDetails(model), modelActions(model, voice));
  return card;
}

function renderModels() {
  renderVoiceSummary();
  renderInstallButtons();

  const filters = {
    query: $('search').value.toLowerCase(),
    lang: $('filter').value,
    gender: $('genderFilter').value,
  };

  const output = $('modelList');
  output.replaceChildren(
    ...models
      .filter(m => matchesFilters(m, filters))
      .map(m => modelCard(m, filters.gender)),
  );
}

/* ============================================================
   General tab
   ============================================================ */

async function fillGeneral() {
  fillLang($('lang'));
  $('lang').value = config.lang;

  fillLang($('fallback'), false);
  $('fallback').value = config.fallback;

  fillLang($('ui'));
  $('ui').value = config.ui;

  await refreshEngine();
}

/* ============================================================
   Privacy tab
   ============================================================ */

async function renderStorage() {
  try {
    const { usage, quota } = await navigator.storage.estimate();
    const lang = document.documentElement.lang;
    const units = [
      [1e12, 'terabyte'],
      [1e9, 'gigabyte'],
      [1e6, 'megabyte'],
      [1e3, 'kilobyte'],
    ];
    const format = bytes => {
      if (!Number.isFinite(bytes) || bytes < 0) return t('unavailable');
      const [scale, unit] = units.find(([scale]) => bytes >= scale) ?? [1, 'byte'];
      return new Intl.NumberFormat(lang, {
        style: 'unit',
        unit,
        unitDisplay: 'short',
        maximumFractionDigits: 2,
      }).format(bytes / scale);
    };

    $('storage').textContent =
      `${t('storage')}: ${t('storageUsed')} ${format(usage)} · ` +
      `${t('storageQuota')} ${format(quota)}`;
  } catch {
    $('storage').textContent = `${t('storage')}: ${t('unavailable')}`;
  }
}

async function downloadDiagnostics() {
  const { state } = await send('DIAG');
  const storage = await navigator.storage.estimate();

  // Deliberately no text, URLs or tab information: only
  // versions, counters and the error code prefix.
  const safe = {
    version: chrome.runtime.getManifest().version,
    runtime: { ort: '1.31.1', espeak: '1.0.2', provider: 'wasm', threads: state?.metrics?.threads ?? null },
    state: {
      status: state.status,
      engine: state.engine,
      provider: state.provider,
      model: state.model,
      speaker: state.speaker,
      total: state.total,
      index: state.index,
      firstAudioMs: state.firstAudioMs,
      metrics: state.metrics
        ? {
            ms: state.metrics.ms,
            loadMs: state.metrics.loadMs,
            rtf: state.metrics.rtf,
            peak: state.metrics.peak,
          }
        : null,
      errorCode: state.error
        ? String(state.error).split(':')[0].slice(0, 30)
        : null,
    },
    storage,
    models: models.map(m => ({
      id: m.id,
      installed: m.installed,
      size: m.size,
    })),
  };

  download(
    new Blob([JSON.stringify(safe, null, 2)], { type: 'application/json' }),
    'chytets-diagnostics.json',
  );
}

async function importSettings() {
  const input = $('configFile');
  const file = input.files[0];
  input.value = ''; // allow importing the same file again
  if (!file) return;

  if (file.size > MAX_SETTINGS_BYTES) {
    throw Error('Settings file exceeds 100 KB');
  }

  const parsed = JSON.parse(await file.text());
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Error('Settings file is not a settings object');
  }

  await save(parsed);
  location.reload();
}

/* ============================================================
   Custom model import
   ============================================================ */

async function addCustomModel() {
  const onnx = $('onnx').files[0];
  const json = $('json').files[0];
  if (!onnx || !json) throw Error(t('modelWarning'));
  if (working) return;

  setWorking(true);
  try {
    status(t('working'));
    const model = await importModel(
      onnx,
      json,
      $('modelName').value,
      $('modelLang').value,
    );

    if (models.some(m => m.id === model.id && m.installed)) {
      throw Error('Identical model already installed');
    }

    await testInstall(model);
    await reloadModels();
    await fillGeneral();
    status(t('installed'));
  } finally {
    setWorking(false);
  }
}

/* ============================================================
   Tabs
   ============================================================ */

function showTab(id) {
  if (!TABS.includes(id)) id = 'general';
  if (id !== 'models') sampleAudio?.pause();

  const notice = [$('modelNotice'), $('notice')].find(el => el && !el.hidden);
  for (const tab of TABS) $(tab).hidden = tab !== id;
  if (notice) status(notice.textContent, notice.classList.contains('error'));
  for (const b of document.querySelectorAll('[data-tab]')) {
    const active = b.dataset.tab === id;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }

  history.replaceState(null, '', '#' + id);

  if (id === 'models') renderModels();
  if (id === 'privacy') void renderStorage();
}

/* ============================================================
   Control bindings
   ============================================================ */

function bindSelects() {
  const ids = [
    'lang', 'fallback', 'engine', 'ui',
    'theme', 'highlight', 'color', 'systemVoice',
  ];

  for (const id of ids) {
    $(id).value = config[id];
    $(id).onchange = () =>
      act(async () => {
        if (id === 'engine') await selectEngine($(id).value);
        else {
          const key = id === 'systemVoice' && config.engine === 'online' ? 'onlineVoice' : id;
          await save({ [key]: $(id).value });
        }
        await fillGeneral();
        renderModels();
      });
  }

  $('voice').onchange = () => act(() => chooseVoice($('voice').value));
}

function bindCheckboxes() {
  const ids = ['scroll', 'floating', 'shortcutsEnabled', 'systemRemote'];

  for (const id of ids) {
    $(id).checked = config[id];
    $(id).onchange = () =>
      act(async () => {
        if (
          id === 'systemRemote' &&
          $(id).checked &&
          !confirm(`${t('remote')}\n${t('confirm')}`)
        ) {
          $(id).checked = false;
          return;
        }
        const patch = { [id]: $(id).checked };
        if (id === 'systemRemote' && !patch[id] && config.engine === 'online')
          patch.engine = 'piper';
        await save(patch);
        if (id === 'systemRemote') await fillGeneral();
      });
  }
}

function bindRanges() {
  const ids = ['speed', 'volume', 'opacity', 'playerOpacity'];

  for (const id of ids) {
    const input = $(id);
    const output = document.getElementById(id + 'Val');
    input.value = config[id];

    const update = () => {
      if (!output) return;
      output.textContent =
        id === 'speed'
          ? `${(+input.value).toFixed(1)}×`
          : `${Math.round(+input.value * 100)}%`;
    };

    update();
    input.oninput = update;
    input.onchange = () => act(() => save({ [id]: +input.value }));
  }
}

function bindButtons() {
  $('shortcuts').onclick = () =>
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });

  $('cache').onclick = () =>
    act(async () => {
      await send('CLEAR');
      await clearPartialDownloads();
      status(t('ready'));
    });

  $('clearHistory').onclick = () =>
    act(async () => {
      await send('STOP');
      status(t('ready'));
    });

  $('reset').onclick = () =>
    act(async () => {
      if (!confirm(t('confirm'))) return;
      await save(defaults);
      location.reload();
    });

  $('diag').onclick = () => act(downloadDiagnostics);

  $('configExport').onclick = () =>
    download(
      new Blob([JSON.stringify(config, null, 2)], {
        type: 'application/json',
      }),
      'chytets-settings.json',
    );

  $('configImport').onclick = () => $('configFile').click();
  $('configFile').onchange = () => act(importSettings);

  $('cancel').onclick = () => {
    controller?.abort();
    probe?.close();
  };

  $('add').onclick = () => act(addCustomModel);
}

function bindModelFilters() {
  fillLang($('modelLang'), false);
  fillLang($('filter'));
  $('filter').options[0].textContent = t('all');

  $('search').oninput = renderModels;
  $('filter').onchange = renderModels;
  $('genderFilter').onchange = renderModels;
}

/* ============================================================
   Init
   ============================================================ */

await act(async () => {
  await init();

  confirmation = bindDownloadConfirmation({
    dialog: $('downloadDialog'),
    summary: $('downloadPlan'),
    accept: $('downloadAccept'),
    cancel: $('downloadDismiss'),
    permissions: chrome.permissions,
    install: installSet,
    onBusy: downloadStatus,
    onError: showInstallError,
    denied: () => t('downloadDenied'),
  });

  await fillGeneral();
  bindModelFilters();

  for (const el of document.querySelectorAll('[data-tab]')) {
    el.onclick = () => showTab(el.dataset.tab);
  }
  showTab(location.hash.slice(1));

  bindSelects();
  bindCheckboxes();
  bindRanges();
  bindButtons();
});

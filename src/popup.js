import {
  $, t, init, config, save, send, act, status,
  fillLang, fillVoices, chooseVoice, bindControls,
  readDocument, examples, opt,
} from './ui.js';

/* ============================================================
   Voice / engine controls
   ============================================================ */

// Guards against a slow SYSTEM_VOICES reply overwriting a
// newer refresh after the user flipped engine or language.
let refreshToken = 0;

async function fillSystemVoices(token) {
  const response = await send('SYSTEM_VOICES');
  if (token !== refreshToken) return;

  const select = $('systemVoice');
  select.replaceChildren();
  opt(select, '', t('auto'));

  for (const voice of response?.voices || []) {
    const allowed = voice.local || config.systemRemote;
    const matchesLang =
      config.lang === 'auto' ||
      voice.lang.toLowerCase().startsWith(config.lang);
    if (!allowed || !matchesLang) continue;

    opt(
      select,
      voice.id,
      `${voice.name} · ${voice.local ? 'local' : 'online'}`,
    );
  }

  select.value = config.systemVoice;
}

async function refresh() {
  const token = ++refreshToken;
  const system = config.engine === 'system';

  fillLang($('lang'));
  $('lang').value = config.lang;
  $('engine').value = config.engine;
  fillVoices($('voice'), config.lang);

  $('voiceRow').hidden = system;
  $('systemRow').hidden = !system;

  if (system) await fillSystemVoices(token);
}

/* ============================================================
   Reading actions
   ============================================================ */

const READ_MODES = ['article', 'selection', 'page', 'from', 'answer'];

async function readPastedText() {
  const text = $('text').value;
  if (!text.trim()) throw Error(t('noText'));
  await send('START', { text, config });
}

async function importFile() {
  const input = $('file');
  const file = input.files[0];
  input.value = ''; // allow importing the same file again
  if (!file) return;

  status(t('working'));
  try {
    $('text').value = await readDocument(file);
  } finally {
    status('');
  }
}

async function previewVoice() {
  const lang = config.lang === 'auto' ? config.fallback : config.lang;
  const text = examples[lang] || examples[config.fallback];
  if (!text) throw Error(t('unavailable'));
  await send('START', { text, config: { ...config, lang } });
}

/* ============================================================
   Bindings
   ============================================================ */

function bindSelect(id, saveValue) {
  $(id).onchange = () =>
    act(async () => {
      await saveValue($(id).value);
      await refresh();
    });
}

function bindControlsLocal() {
  bindSelect('engine', engine => save({ engine }));
  bindSelect('lang', lang => save({ lang }));

  $('voice').onchange = () => act(() => chooseVoice($('voice').value));
  $('systemVoice').onchange = () =>
    act(() => save({ systemVoice: $('systemVoice').value }));

  for (const mode of READ_MODES) {
    $(mode).onclick = () => act(() => send('READ', { mode }));
  }

  $('read').onclick = () => act(readPastedText);
  $('preview').onclick = () => act(previewVoice);

  $('import').onclick = () => $('file').click();
  $('file').onchange = () => act(importFile);

  $('options').onclick = () => chrome.runtime.openOptionsPage();
  $('models').onclick = () =>
    chrome.tabs.create({
      url: chrome.runtime.getURL('options.html#models'),
    });
}

/* ============================================================
   Init
   ============================================================ */

await act(async () => {
  await init();
  await refresh();
  bindControls(); // transport, speed, volume: shared with other pages
  bindControlsLocal();
});

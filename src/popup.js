import {
  $, t, init, config, save, send, act, status,
  fillLang, refreshEngine, selectEngine, chooseVoice, bindControls,
  readDocument, examples,
} from './ui.js';

/* ============================================================
   Voice / engine controls
   ============================================================ */

async function refresh() {
  fillLang($('lang'));
  $('lang').value = config.lang;
  await refreshEngine();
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
  bindSelect('engine', selectEngine);
  bindSelect('lang', lang => save({ lang }));

  $('voice').onchange = () => act(() => chooseVoice($('voice').value));
  $('systemVoice').onchange = () =>
    act(() => save({ [config.engine === 'online' ? 'onlineVoice' : 'systemVoice']: $('systemVoice').value }));

  for (const mode of READ_MODES) {
    $(mode).onclick = () => act(async () => {
      // A toolbar popup has no tab. When opened as a tab, read its editor.
      const tab = await chrome.tabs.getCurrent();
      if (tab?.active && mode !== 'answer') {
        const input = $('text');
        const text = mode === 'selection'
          ? input.value.slice(input.selectionStart, input.selectionEnd)
          : mode === 'from' ? input.value.slice(input.selectionStart) : input.value;
        if (!text.trim()) throw Error(t('noText'));
        return send('START', { text, config });
      }
      return send('READ', { mode });
    });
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

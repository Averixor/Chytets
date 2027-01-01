import { readError } from './read-errors.js';
import { message, settings, defaults } from './core.js';
import { installedCatalog } from './models.js';
import { htmlToPlainText } from './html-text.js';

export { defaults };

/* ============================================================
   Translations
   ============================================================ */

const translations = {
  en: {
    app: 'Chytets', tag: 'Local neural reader',
    read: 'Read', article: 'Article', page: 'Page', selection: 'Selection',
    from: 'From cursor', answer: 'Latest AI answer',
    paste: 'Paste text to read', import: 'Import document',
    play: 'Play / pause', stop: 'Stop',
    prev: 'Previous sentence', next: 'Next sentence',
    prevP: 'Previous paragraph', nextP: 'Next paragraph',
    speed: 'Speed', volume: 'Volume', mute: 'Mute',
    language: 'Language', voice: 'Voice', engine: 'Engine',
    piper: 'Offline', onlineEngine: 'Online', system: 'System',
    autoEngineHint: 'Auto: offline first, then a local system voice',
    noOnlineVoice: 'No online voices for this language',
    noLocalVoice: 'No local system voices for this language',
    systemVoice: 'System voice', auto: 'Automatic',
    settings: 'Settings', models: 'Voices & models',
    show: 'Show player', export: 'Export WAV',
    ready: 'Ready', idle: 'Ready', loading_model: 'Loading model',
    slowModel: 'Model slower than real time',
    generating: 'Generating', buffering: 'Buffering', playing: 'Playing',
    paused: 'Paused', stopped: 'Stopped', completed: 'Completed',
    error: 'Error', estimate: 'Estimated remaining',
    status: 'Status', current: 'Current sentence',
    general: 'General', appearance: 'Appearance',
    privacy: 'Privacy & diagnostics',
    fallback: 'Ambiguous text language',
    theme: 'Theme', light: 'Light', dark: 'Dark',
    interface: 'Interface language',
    highlight: 'Highlight', sentence: 'Sentence', paragraph: 'Paragraph',
    off: 'Off', color: 'Highlight color', highlightColor: 'Color',
    opacity: 'Highlight opacity', scroll: 'Auto-scroll',
    floating: 'Floating player',
    shortcutsEnabled: 'Enable explicitly assigned keyboard shortcuts',
    playerOpacity: 'Player opacity',
    remote: 'Allow remote system voices (text may be sent online)',
    shortcuts: 'Keyboard shortcuts',
    cache: 'Clear temporary audio cache', reset: 'Reset settings',
    diag: 'Download diagnostics',
    configExport: 'Export settings', configImport: 'Import settings',
    search: 'Search voices', all: 'All languages',
    installed: 'Installed', notInstalled: 'Not installed',
    bundled: 'Bundled · offline', download: 'Download', remove: 'Remove',
    preview: 'Preview', use: 'Use voice', sample: 'Listen to sample',
    custom: 'Import Piper model', name: 'Model name',
    onnx: 'ONNX model', json: 'Piper JSON', add: 'Validate & install',
    cancel: 'Cancel', bytes: 'MB', modelSize: 'Model size',
    male: 'Male', female: 'Female', anyGender: 'All voices',
    recommended: 'Recommended', selectVoice: 'Choose voice',
    readyVoices: 'Installed distinct voices',
    installSet: 'Install recommended voices · all languages',
    installMinimum: 'Install minimum 2 female + 2 male · each language',
    minimumMissing: 'Some languages have fewer than 2 voices of each gender installed.',
    minimumReady: 'All three languages have at least 2 female and 2 male voices.',
    minimumUnavailable: 'The available catalog cannot satisfy the minimum.',
    installSetInfo: 'Downloads missing models for all languages, regardless of the list filters. Text and synthesis remain local.',
    qualityNote: 'Larger models can be slower. Listen before choosing.',
    kokoroRU: 'Russian Kokoro uses local eSpeak with IPA normalization, not RUAccent. Stress can differ from the upstream demo.',
    downloadTitle: 'Confirm voice download',
    downloadConsent: 'Only the selected model files will be downloaded. Chrome may ask for network permission.',
    downloadDenied: 'Network permission was not granted. Click Download again and allow access to the model files.',
    downloadCancelled: 'Download cancelled. Previously installed voices remain available.',
    gestureError: 'Chrome rejected the permission request. Click Download again and confirm directly in the dialog.',
    online: 'Network permission',
    noText: 'Enter text or choose a page source.',
    noSystem: 'No matching system voice on this device.',
    fileSelect: 'TXT, Markdown, HTML, PDF',
    voiceInfo: 'Built-in voices are packaged with the extension. Downloaded voices can be removed.',
    localInfo: 'Text is processed locally. No telemetry; only explicit model downloads use the internet.',
    exportInfo: 'Export regenerates all sentences locally. No system voice PCM is available.',
    startExport: 'Generate WAV', downloadWav: 'Save WAV', back: 'Back',
    first: 'Choose a language and voice, then start reading.',
    seconds: 's', confirm: 'Continue?', working: 'Working…',
    fileError: 'This document has no readable text.',
    clearHistory: 'Clear active reading', unavailable: 'Unavailable',
    exportDone: 'WAV ready', modelDetails: 'Model details',
    modelWarning: 'Only install models from sources you trust. A test inference is required.',
    privacyPolicy: 'Privacy policy',
    storage: 'Storage', storageUsed: 'used', storageQuota: 'browser quota', singleThread: '1 thread',
  },
  ru: {
    app: 'Читець', tag: 'Локальная нейросетевая озвучка',
    read: 'Читать', article: 'Статья', page: 'Страница', selection: 'Выделение',
    from: 'Отсюда', answer: 'Последний ответ ИИ',
    paste: 'Вставьте текст для озвучки', import: 'Импорт документа',
    play: 'Пауза / продолжить', stop: 'Стоп',
    prev: 'Предыдущее предложение', next: 'Следующее предложение',
    prevP: 'Предыдущий абзац', nextP: 'Следующий абзац',
    speed: 'Скорость', volume: 'Громкость', mute: 'Без звука',
    language: 'Язык', voice: 'Голос', engine: 'Движок',
    piper: 'Офлайн', onlineEngine: 'Онлайн', system: 'Системный',
    autoEngineHint: 'Авто: сначала офлайн, затем локальный системный голос',
    noOnlineVoice: 'Нет онлайн-голосов для этого языка',
    noLocalVoice: 'Нет локальных системных голосов для этого языка',
    systemVoice: 'Системный голос', auto: 'Автоматически',
    settings: 'Настройки', models: 'Голоса и модели',
    show: 'Показать плеер', export: 'Экспорт WAV',
    ready: 'Готово', idle: 'Готово', loading_model: 'Загрузка модели',
    slowModel: 'Модель медленнее реального времени',
    generating: 'Генерация', buffering: 'Буферизация', playing: 'Чтение',
    paused: 'Пауза', stopped: 'Остановлено', completed: 'Завершено',
    error: 'Ошибка', estimate: 'Осталось примерно',
    status: 'Статус', current: 'Текущее предложение',
    general: 'Основные', appearance: 'Внешний вид',
    privacy: 'Приватность и диагностика',
    fallback: 'Язык неоднозначного текста',
    theme: 'Тема', light: 'Светлая', dark: 'Тёмная',
    interface: 'Язык интерфейса',
    highlight: 'Подсветка', sentence: 'Предложение', paragraph: 'Абзац',
    off: 'Выключено', color: 'Цвет подсветки', highlightColor: 'Цвет',
    opacity: 'Прозрачность подсветки', scroll: 'Автопрокрутка',
    floating: 'Плавающий плеер',
    shortcutsEnabled: 'Включить назначенные горячие клавиши',
    playerOpacity: 'Прозрачность плеера',
    remote: 'Разрешить удалённые системные голоса (текст может передаваться в сеть)',
    shortcuts: 'Горячие клавиши',
    cache: 'Очистить временный аудиокеш', reset: 'Сбросить настройки',
    diag: 'Скачать диагностику',
    configExport: 'Экспорт настроек', configImport: 'Импорт настроек',
    search: 'Поиск голосов', all: 'Все языки',
    installed: 'Установлена', notInstalled: 'Не установлена',
    bundled: 'В комплекте · офлайн', download: 'Загрузить', remove: 'Удалить',
    preview: 'Прослушать', use: 'Выбрать голос', sample: 'Послушать образец',
    custom: 'Импорт модели Piper', name: 'Название модели',
    onnx: 'Модель ONNX', json: 'Конфигурация Piper JSON',
    add: 'Проверить и установить',
    cancel: 'Отмена', bytes: 'МБ', modelSize: 'Размер модели',
    male: 'Мужской', female: 'Женский', anyGender: 'Все голоса',
    recommended: 'Рекомендуется', selectVoice: 'Выберите голос',
    readyVoices: 'Установлено разных голосов',
    installSet: 'Установить рекомендуемые голоса · все языки',
    installMinimum: 'Доустановить минимум 2 женских + 2 мужских на язык',
    minimumMissing: 'Не во всех языках установлено по 2 голоса каждого пола.',
    minimumReady: 'Для всех трёх языков установлено не менее 2 женских и 2 мужских голосов.',
    minimumUnavailable: 'Доступных моделей недостаточно для выполнения минимума.',
    installSetInfo: 'Загружаются недостающие модели для всех языков, независимо от фильтра списка. Текст и синтез остаются локальными.',
    qualityNote: 'Крупные модели могут быть медленнее. Сравните образцы перед выбором.',
    kokoroRU: 'Русский Kokoro использует локальный eSpeak и нормализацию IPA, без RUAccent. Ударения могут отличаться от оригинального демо.',
    downloadTitle: 'Подтверждение загрузки голосов',
    downloadConsent: 'Будут загружены только перечисленные файлы моделей. Chrome может запросить разрешение на доступ к сети.',
    downloadDenied: 'Доступ к сети не разрешён. Нажмите «Загрузить» ещё раз и разрешите доступ к файлам моделей.',
    downloadCancelled: 'Загрузка отменена. Ранее установленные голоса сохранены.',
    gestureError: 'Chrome отклонил запрос разрешения. Нажмите «Загрузить» ещё раз и подтвердите в окне.',
    online: 'Доступ к сети',
    noText: 'Введите текст или выберите источник страницы.',
    noSystem: 'На устройстве нет подходящего системного голоса.',
    fileSelect: 'TXT, Markdown, HTML, PDF',
    voiceInfo: 'Базовые модели входят в комплект. Дополнительные можно удалить.',
    localInfo: 'Текст обрабатывается локально. Телеметрии нет; интернет используется только для выбранных загрузок.',
    exportInfo: 'Экспорт заново синтезирует весь текст локально. Системные голоса не предоставляют PCM.',
    startExport: 'Создать WAV', downloadWav: 'Сохранить WAV', back: 'Назад',
    first: 'Выберите язык и голос, затем начните чтение.',
    seconds: 'с', confirm: 'Продолжить?', working: 'Обработка…',
    fileError: 'В документе нет читаемого текста.',
    clearHistory: 'Очистить активное чтение', unavailable: 'Недоступно',
    exportDone: 'WAV готов', modelDetails: 'О модели',
    modelWarning: 'Устанавливайте модели только из доверенных источников. Требуется тестовый синтез.',
    privacyPolicy: 'Политика приватности',
    storage: 'Хранилище', storageUsed: 'использовано', storageQuota: 'лимит браузера', singleThread: '1 поток',
  },
  uk: {
    app: 'Читець', tag: 'Локальне нейромережеве озвучення',
    read: 'Читати', article: 'Стаття', page: 'Сторінка', selection: 'Виділення',
    from: 'Звідси', answer: 'Остання відповідь ШІ',
    paste: 'Вставте текст для озвучення', import: 'Імпорт документа',
    play: 'Пауза / продовжити', stop: 'Зупинити',
    prev: 'Попереднє речення', next: 'Наступне речення',
    prevP: 'Попередній абзац', nextP: 'Наступний абзац',
    speed: 'Швидкість', volume: 'Гучність', mute: 'Без звуку',
    language: 'Мова', voice: 'Голос', engine: 'Рушій',
    piper: 'Офлайн', onlineEngine: 'Онлайн', system: 'Системний',
    autoEngineHint: 'Авто: спочатку офлайн, потім локальний системний голос',
    noOnlineVoice: 'Немає онлайн-голосів для цієї мови',
    noLocalVoice: 'Немає локальних системних голосів для цієї мови',
    systemVoice: 'Системний голос', auto: 'Автоматично',
    settings: 'Налаштування', models: 'Голоси й моделі',
    show: 'Показати плеєр', export: 'Експорт WAV',
    ready: 'Готово', idle: 'Готово', loading_model: 'Завантаження моделі',
    slowModel: 'Модель повільніша за реальний час',
    generating: 'Генерація', buffering: 'Буферизація', playing: 'Читання',
    paused: 'Пауза', stopped: 'Зупинено', completed: 'Завершено',
    error: 'Помилка', estimate: 'Залишилося приблизно',
    status: 'Стан', current: 'Поточне речення',
    general: 'Основні', appearance: 'Зовнішній вигляд',
    privacy: 'Приватність і діагностика',
    fallback: 'Мова неоднозначного тексту',
    theme: 'Тема', light: 'Світла', dark: 'Темна',
    interface: 'Мова інтерфейсу',
    highlight: 'Підсвічування', sentence: 'Речення', paragraph: 'Абзац',
    off: 'Вимкнено', color: 'Колір підсвічування', highlightColor: 'Колір',
    opacity: 'Прозорість підсвічування', scroll: 'Автопрокрутка',
    floating: 'Плаваючий плеєр',
    shortcutsEnabled: 'Увімкнути призначені гарячі клавіші',
    playerOpacity: 'Прозорість плеєра',
    remote: 'Дозволити віддалені системні голоси (текст може передаватися в мережу)',
    shortcuts: 'Гарячі клавіші',
    cache: 'Очистити тимчасовий аудіокеш', reset: 'Скинути налаштування',
    diag: 'Завантажити діагностику',
    configExport: 'Експорт налаштувань', configImport: 'Імпорт налаштувань',
    search: 'Пошук голосів', all: 'Усі мови',
    installed: 'Встановлено', notInstalled: 'Не встановлено',
    bundled: 'У комплекті · офлайн', download: 'Завантажити', remove: 'Видалити',
    preview: 'Прослухати', use: 'Обрати голос', sample: 'Прослухати зразок',
    custom: 'Імпорт моделі Piper', name: 'Назва моделі',
    onnx: 'Модель ONNX', json: 'Конфігурація Piper JSON',
    add: 'Перевірити і встановити',
    cancel: 'Скасувати', bytes: 'МБ', modelSize: 'Розмір моделі',
    male: 'Чоловічий', female: 'Жіночий', anyGender: 'Усі голоси',
    recommended: 'Рекомендовано', selectVoice: 'Оберіть голос',
    readyVoices: 'Встановлено різних голосів',
    installSet: 'Встановити рекомендовані голоси · усі мови',
    installMinimum: 'Довстановити мінімум 2 жіночі + 2 чоловічі на мову',
    minimumMissing: 'Не для всіх мов встановлено по 2 голоси кожної статі.',
    minimumReady: 'Для всіх трьох мов встановлено щонайменше 2 жіночі та 2 чоловічі голоси.',
    minimumUnavailable: 'Доступних моделей недостатньо для виконання мінімуму.',
    installSetInfo: 'Завантажуються відсутні моделі для всіх мов, незалежно від фільтра списку. Текст і синтез залишаються локальними.',
    qualityNote: 'Великі моделі можуть працювати повільніше. Порівняйте зразки перед вибором.',
    kokoroRU: 'Російський Kokoro використовує локальний eSpeak та нормалізацію IPA, без RUAccent. Наголоси можуть відрізнятися від оригінального демо.',
    downloadTitle: 'Підтвердження завантаження голосів',
    downloadConsent: 'Буде завантажено лише перелічені файли моделей. Chrome може запитати дозвіл на доступ до мережі.',
    downloadDenied: 'Доступ до мережі не надано. Натисніть «Завантажити» знову та дозвольте доступ до файлів моделей.',
    downloadCancelled: 'Завантаження скасовано. Раніше встановлені голоси збережено.',
    gestureError: 'Chrome відхилив запит дозволу. Натисніть «Завантажити» ще раз і підтвердьте у вікні.',
    online: 'Доступ до мережі',
    noText: 'Введіть текст або оберіть джерело сторінки.',
    noSystem: 'На пристрої немає відповідного системного голосу.',
    fileSelect: 'TXT, Markdown, HTML, PDF',
    voiceInfo: 'Базові моделі є у комплекті. Додаткові можна видалити.',
    localInfo: 'Текст обробляється локально. Телеметрії немає; інтернет потрібен лише для обраних завантажень.',
    exportInfo: 'Експорт повторно синтезує весь текст локально. Системні голоси не надають PCM.',
    startExport: 'Створити WAV', downloadWav: 'Зберегти WAV', back: 'Назад',
    first: 'Оберіть мову й голос, а потім почніть читання.',
    seconds: 'с', confirm: 'Продовжити?', working: 'Обробка…',
    fileError: 'У документі немає читабельного тексту.',
    clearHistory: 'Очистити активне читання', unavailable: 'Недоступно',
    exportDone: 'WAV готовий', modelDetails: 'Про модель',
    modelWarning: 'Встановлюйте моделі лише з надійних джерел. Потрібен тестовий синтез.',
    privacyPolicy: 'Політика приватності',
    storage: 'Сховище', storageUsed: 'використано', storageQuota: 'ліміт браузера', singleThread: '1 потік',
  },
};

export const languages = { uk: 'Українська', ru: 'Русский', en: 'English' };

export const examples = {
  uk: "Добрий день! Це локальний нейромережевий голос. Україна, Київ, ґанок, п'ятнадцять відсотків.",
  ru: 'Здравствуйте! Это локальный нейросетевой голос. Всё работает без интернета.',
  en: 'Hello! This is a local neural voice. It works without an internet connection.',
};

/* ============================================================
   Shared state
   ============================================================ */

export const $ = id => document.getElementById(id);

export let config = settings({});
export let models = [];

let dict = translations.uk;

/** Missing keys fall back to English, then to the key itself. */
export const t = key => dict[key] ?? translations.en[key] ?? key;

export async function reloadModels() {
  models = await installedCatalog();
  return models;
}

export async function init() {
  const stored = await chrome.storage.local.get('config');
  config = settings(stored.config);
  localize();
  await reloadModels();
  return config;
}

export async function save(patch) {
  config = settings({ ...config, ...patch });
  await send('CONFIG', { config });
  localize();
  return config;
}

/* ============================================================
   Messaging and error surface
   ============================================================ */

export async function send(cmd, data = {}) {
  const response = await chrome.runtime.sendMessage(
    message('bg', cmd, data),
  );
  if (!response?.ok) {
    throw Error(readError(response?.error, document.documentElement.lang));
  }
  return response;
}

/**
 * Notices live in two places: the page-level #notice and,
 * on the models tab, #modelNotice next to the list. Show
 * the message in whichever is currently visible.
 */
export function status(text, error = false) {
  const modelsTabOpen = $('models') && !$('models').hidden;
  const target =
    modelsTabOpen && $('modelNotice') ? $('modelNotice') : $('notice');

  for (const el of [$('notice'), $('modelNotice')]) {
    if (!el) continue;
    const active = el === target && Boolean(text);
    el.textContent = active ? text : '';
    el.classList.toggle('error', active && error);
    el.hidden = !active;
  }
}

/** Runs an async action, surfacing failures in the notice. */
export async function act(fn) {
  try {
    status('');
    return await fn();
  } catch (e) {
    status(e?.message || String(e), true);
  }
}

/* ============================================================
   Localization
   ============================================================ */

function interfaceLanguage() {
  if (config.ui !== 'auto') {
    return translations[config.ui] ? config.ui : 'en';
  }
  const browser = navigator.language.toLowerCase();
  if (browser.startsWith('uk')) return 'uk';
  if (browser.startsWith('ru')) return 'ru';
  return 'en';
}

export function localize() {
  const lang = interfaceLanguage();
  dict = translations[lang];
  document.documentElement.lang = lang;
  document.documentElement.dataset.theme = config.theme;

  for (const el of document.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of document.querySelectorAll('[data-title]')) {
    const label = t(el.dataset.title);
    el.title = label;
    el.setAttribute('aria-label', label);
  }
  for (const el of document.querySelectorAll('[data-placeholder]')) {
    el.placeholder = t(el.dataset.placeholder);
  }
}

/* ============================================================
   Select helpers
   ============================================================ */

export function opt(select, value, label) {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = label;
  select.append(option);
  return option;
}

export function fillLang(el, auto = true) {
  el.replaceChildren();
  if (auto) opt(el, 'auto', t('auto'));
  for (const [lang, name] of Object.entries(languages)) {
    opt(el, lang, name);
  }
}

export async function selectEngine(engine) {
  const patch = { engine };
  if (engine === 'online' && !config.systemRemote) {
    if (!confirm(t('remote') + '\n' + t('confirm'))) {
      $('engine').value = config.engine;
      return;
    }
    patch.systemRemote = true;
  }
  await save(patch);
}

// Both entry points must offer the same voices as the offscreen player.
let voiceRequest = 0;
export async function refreshEngine() {
  const token = ++voiceRequest;
  const { engine, lang, systemRemote, systemVoice } = config;
  const online = engine === 'online';
  const native = online || engine === 'system';
  $('engine').value = engine;
  $('autoEngineHint').hidden = engine !== 'auto';
  $('voiceRow').hidden = native;
  $('systemRow').hidden = !native;
  if ($('systemRemote')) $('systemRemote').checked = systemRemote;
  if (!native) {
    fillVoices($('voice'), lang);
    return;
  }
  const select = $('systemVoice');
  select.replaceChildren();
  select.disabled = true;
  if (online && !systemRemote) {
    opt(select, '', t('remote'));
    return;
  }
  opt(select, '', t('auto'));
  const response = await send('SYSTEM_VOICES');
  if (token !== voiceRequest) return;
  for (const voice of response.voices || []) {
    if (voice.local !== (engine === 'system')) continue;
    if (lang !== 'auto' && voice.lang.toLowerCase().split(/[-_]/)[0] !== lang) continue;
    opt(select, voice.id, voice.name + ' · ' + voice.lang);
  }
  if (select.options.length === 1) {
    select.options[0].textContent = t(online ? 'noOnlineVoice' : 'noLocalVoice');
    return;
  }
  select.disabled = false;
  select.value = online ? config.onlineVoice : systemVoice;
  if (select.selectedIndex < 0) select.value = '';
}

export function fillVoices(el, lang) {
  el.replaceChildren();
  const effectiveLang = lang === 'auto' ? config.fallback : lang;

  for (const model of models) {
    if (!model.installed) continue;
    if (lang !== 'auto' && model.lang !== lang) continue;

    for (const [name, speaker] of Object.entries(model.speakers)) {
      const gender = model.genders?.[name];
      const label = [
        lang === 'auto' ? languages[model.lang] : null,
        name,
        gender ? t(gender) : null,
        `${model.engine} ${model.quality}`,
      ]
        .filter(Boolean)
        .join(' · ');

      const option = opt(
        el,
        JSON.stringify([model.lang, model.id, speaker]),
        label,
      );
      option.selected =
        model.lang === effectiveLang &&
        config.voices[model.lang] === model.id &&
        config.speakers[model.lang] === speaker;
    }
  }
}

export async function chooseVoice(value) {
  const [lang, id, speaker] = JSON.parse(value);
  await save({
    voices: { ...config.voices, [lang]: id },
    speakers: { ...config.speakers, [lang]: speaker },
    // Picking a voice while language is automatic also pins
    // the fallback used for ambiguous text.
    ...(config.lang === 'auto' ? { fallback: lang } : {}),
  });
  const fallback = $('fallback');
  if (fallback) fallback.value = config.fallback;
}

/* ============================================================
   Small utilities
   ============================================================ */

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function time(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const minutes = Math.floor(seconds / 60);
  const rest = String(Math.floor(seconds % 60)).padStart(2, '0');
  return `${minutes}:${rest}`;
}

/* ============================================================
   Playback state rendering
   ============================================================ */

export function displayState(state) {
  if (!state) return;

  const statusEl = $('status');
  if (statusEl) {
    // Wire statuses are kebab-case. Accept older camelCase snapshots as well.
    const phase = state.status.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
    statusEl.textContent = t(phase.replaceAll('-', '_'));
    if (state.metrics?.rtf > 1 && state.status !== 'error')
      statusEl.textContent += ' · ⚠ ' + t('slowModel');
    statusEl.dataset.status = phase;
  }

  const modelEl = $('model');
  if (modelEl) {
    modelEl.textContent = state.model
      ? `${state.model} · ${state.provider}`
      : t(config.engine === 'online' ? 'onlineEngine' : config.engine);
  }

  const progress = $('progress');
  if (progress) {
    progress.max = Math.max(0, state.total - 1);
    if (document.activeElement !== progress) {
      progress.value = state.index || 0;
    }
    progress.disabled = !state.total;
  }

  const position = $('position');
  if (position) {
    position.textContent = state.total
      ? `${state.index + 1} / ${state.total} · ${t('estimate')} ${time(state.estimate)}`
      : '—';
  }

  const audio = $('audio');
  if (audio) {
    audio.max = state.duration || 0;
    if (document.activeElement !== audio) {
      audio.value = state.elapsed || 0;
    }
    audio.disabled = !state.duration;
  }

  const elapsed = $('elapsed');
  if (elapsed) {
    elapsed.textContent = `${time(state.elapsed)} / ${time(state.duration)}`;
  }

  const toggle = $('toggle');
  if (toggle) {
    toggle.textContent = state.status === 'playing' ? '⏸' : '▶';
  }

  const exportButton = $('export');
  if (exportButton) {
    exportButton.disabled =
      ['system', 'online'].includes(config.engine) ||
      !state.sessionId ||
      ['stopped', 'idle', 'error'].includes(state.status);
  }

  if (state.error) status(state.error, true);
}

/* ============================================================
   Shared transport controls (popup and floating player)
   ============================================================ */

const TRANSPORT = {
  toggle: ['TOGGLE', {}],
  stop: ['STOP', {}],
  prev: ['STEP', { dir: -1 }],
  next: ['STEP', { dir: 1 }],
  prevP: ['PARAGRAPH', { dir: -1 }],
  nextP: ['PARAGRAPH', { dir: 1 }],
  show: ['SHOW', {}],
  export: ['OPEN_EXPORT', {}],
};

function bindRange(id, format, onSave) {
  const input = $(id);
  const output = $(id + 'Val');
  if (!input) return;

  input.value = config[id];
  const update = () => {
    if (output) output.textContent = format(+input.value);
  };
  update();
  input.oninput = update;
  input.onchange = () => act(() => onSave(+input.value));
}

function onPlaybackEvent(msg) {
  if (msg?.to === 'ui' && msg.v === 1 && msg.cmd === 'EVENT')
    displayState(msg.data.state);
}

export function bindControls() {
  for (const [id, [cmd, data]] of Object.entries(TRANSPORT)) {
    const el = $(id);
    if (!el) continue;
    el.onclick = () =>
      act(async () => displayState((await send(cmd, data)).state));
  }

  if ($('progress')) {
    $('progress').onchange = () =>
      act(() => send('SEEK', { index: +$('progress').value }));
  }
  if ($('audio')) {
    $('audio').onchange = () =>
      act(() => send('SEEK', { seconds: +$('audio').value }));
  }

  bindRange('speed', v => `${v.toFixed(1)}×`, speed => save({ speed }));
  bindRange(
    'volume',
    v => `${Math.round(v * 100)}%`,
    volume => save({ volume, mute: false }),
  );

  const mute = $('mute');
  if (mute) {
    mute.setAttribute('aria-pressed', String(config.mute));
    mute.onclick = () =>
      act(async () => {
        const saved = await save({ mute: !config.mute });
        mute.setAttribute('aria-pressed', String(saved.mute));
      });
  }

  const events = chrome.runtime.onMessage;
  if (!events.hasListener(onPlaybackEvent)) events.addListener(onPlaybackEvent);

  act(async () => displayState((await send('STATE')).state));
}

/* ============================================================
   Document import
   ============================================================ */

async function readPdf(file) {
  const pdf = await import('./pdf/pdf.min.mjs');
  const asset = path => new URL(path, import.meta.url).href;

  pdf.GlobalWorkerOptions.workerSrc = asset('./pdf/pdf.worker.min.mjs');

  const task = pdf.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    useSystemFonts: false,
    cMapUrl: asset('./pdf/cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: asset('./pdf/standard_fonts/'),
    wasmUrl: asset('./pdf/wasm/'),
    enableXfa: false,
  });

  const doc = await task.promise;
  try {
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      pages.push(
        content.items
          .map(item =>
            item.str !== undefined
              ? item.str + (item.hasEOL ? '\n' : ' ')
              : '',
          )
          .join(''),
      );
      page.cleanup();
    }
    return pages.join('\n\n');
  } finally {
    await task.destroy();
  }
}

async function readHtml(file) {
  let html = await file.text();
  html = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(
      /<(script|style|nav|aside|footer|noscript|iframe|object)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      ' ',
    )
    .replace(/<([a-z][\w:-]*)\b[^>]*\bhidden\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');

  const text = html
    .replace(/<br\s*\/?>|<\/(p|h1|h2|h3|h4|li|div|td)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:#(\d+)|#x([\da-f]+)|amp|lt|gt|quot|nbsp);/gi,
      (entity, dec, hex) => {
        if (dec) return String.fromCodePoint(Number(dec));
        if (hex) return String.fromCodePoint(parseInt(hex, 16));
        if (/^&amp;/i.test(entity)) return '&';
        if (/^&lt;/i.test(entity)) return '<';
        if (/^&gt;/i.test(entity)) return '>';
        if (/^&quot;/i.test(entity)) return '"';
        return ' ';
      })
    .replace(/[^\S\r\n]+/g, ' ')
    .replace(/\n[^\S\r\n]+/g, '\n')
    .replace(/[^\S\r\n]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n');

  return text;
}

export async function readDocument(file) {
  if (!file) throw Error(t('fileError'));

  const ext = file.name.split('.').at(-1).toLowerCase();
  let text;

  if (ext === 'pdf') text = await readPdf(file);
  else if (ext === 'html' || ext === 'htm') text = await readHtml(file);
  else if (['txt', 'md', 'markdown'].includes(ext)) text = await file.text();
  else throw Error(`Unsupported file format: ${ext}`);

  if (!text?.trim()) throw Error(t('fileError'));
  return text.trim();
}

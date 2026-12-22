/* ============================================================
   Ukrainian cardinal numbers
   eSpeak expands numbers itself; this is for text-type models.
   ============================================================ */

const ONES = [
  'нуль', 'один', 'два', 'три', 'чотири',
  'п’ять', 'шість', 'сім', 'вісім', 'дев’ять',
];

const TEENS = [
  'десять', 'одинадцять', 'дванадцять', 'тринадцять', 'чотирнадцять',
  'п’ятнадцять', 'шістнадцять', 'сімнадцять', 'вісімнадцять', 'дев’ятнадцять',
];

const TENS = [
  '', '', 'двадцять', 'тридцять', 'сорок',
  'п’ятдесят', 'шістдесят', 'сімдесят', 'вісімдесят', 'дев’яносто',
];

const HUNDREDS = [
  '', 'сто', 'двісті', 'триста', 'чотириста', 'п’ятсот',
  'шістсот', 'сімсот', 'вісімсот', 'дев’ятсот',
];

// [value, [one, few, many], feminine]
const SCALES = [
  [1e9, ['мільярд', 'мільярди', 'мільярдів'], false],
  [1e6, ['мільйон', 'мільйони', 'мільйонів'], false],
  [1e3, ['тисяча', 'тисячі', 'тисяч'], true],
];

const FEMININE_ONES = { 1: 'одна', 2: 'дві' };

/** One three-digit group: 0..999. Empty string for 0. */
function group(n, feminine = false) {
  const parts = [];

  if (n >= 100) parts.push(HUNDREDS[Math.floor(n / 100)]);
  n %= 100;

  if (n >= 10 && n <= 19) {
    parts.push(TEENS[n - 10]);
  } else {
    if (n >= 20) parts.push(TENS[Math.floor(n / 10)]);
    const one = n % 10;
    if (one) parts.push((feminine && FEMININE_ONES[one]) || ONES[one]);
  }

  return parts.join(' ');
}

/** Picks one/few/many form: 1 рік, 3 роки, 5 років, 11 років. */
function form(n, forms) {
  const lastTwo = n % 100;
  const last = n % 10;
  if (lastTwo >= 11 && lastTwo <= 19) return forms[2];
  if (last === 1) return forms[0];
  if (last >= 2 && last <= 4) return forms[1];
  return forms[2];
}

const spellDigits = raw => [...raw].map(d => ONES[+d] ?? d).join(' ');

export function ukrainianNumber(raw, feminine = false) {
  // Long digit strings and leading zeros are read digit by digit:
  // phone numbers, codes, 007.
  if (raw.length > 12 || /^0\d/.test(raw)) return spellDigits(raw);

  let n = Number(raw);
  if (!Number.isSafeInteger(n)) return raw;
  if (n === 0) return ONES[0];

  const parts = [];

  for (const [value, words, scaleFeminine] of SCALES) {
    const g = Math.floor(n / value);
    if (!g) continue;
    parts.push(group(g, scaleFeminine), form(g, words));
    n %= value;
  }

  if (n) parts.push(group(n, feminine));
  return parts.join(' ');
}

/* ============================================================
   Agreement helpers
   Decimals always take the genitive singular: 1,5 гривні.
   The digits themselves are left in place and expanded later
   by the decimal pass.
   ============================================================ */

const isDecimal = raw => /[.,]/.test(raw);

const agree = (raw, forms, decimalForm) =>
  isDecimal(raw) ? decimalForm : form(Number(raw), forms);

const withNoun = (raw, forms, decimalForm, feminine = false) =>
  (isDecimal(raw) ? raw : ukrainianNumber(raw, feminine)) +
  ' ' +
  agree(raw, forms, decimalForm);

const hryvnia = raw =>
  withNoun(raw, ['гривня', 'гривні', 'гривень'], 'гривні', true);

const dollars = raw =>
  withNoun(raw, ['долар', 'долари', 'доларів'], 'долара');

/* ============================================================
   Lookup tables
   ============================================================ */

const MONTHS = [
  'січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
  'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня',
];

const LETTERS = {
  A: 'ей', B: 'бі', C: 'сі', D: 'ді', E: 'і', F: 'еф', G: 'джі',
  H: 'ейч', I: 'ай', J: 'джей', K: 'кей', L: 'ел', M: 'ем', N: 'ен',
  O: 'оу', P: 'пі', Q: 'кью', R: 'ар', S: 'ес', T: 'ті', U: 'ю',
  V: 'ві', W: 'дабл ю', X: 'ікс', Y: 'вай', Z: 'зет',
};

const COMMON_WORDS = {
  chrome: 'хром',
  google: 'гугл',
  windows: 'віндовс',
  piper: 'пайпер',
  chatgpt: 'чат джі пі ті',
  youtube: 'ютуб',
  hello: 'хеллоу',
};

const URL_SEPARATORS = {
  '.': ' крапка ',
  '/': ' слеш ',
  '_': ' підкреслення ',
  '-': ' дефіс ',
  ':': ' двокрапка ',
  '?': ' знак питання ',
  '#': ' решітка ',
  '=': ' дорівнює ',
  '&': ' і ',
  '@': ' собака ',
};

// unit -> { forms, decimal, feminine }
const UNITS = {
  'кг':  { forms: ['кілограм', 'кілограми', 'кілограмів'], decimal: 'кілограма' },
  'км':  { forms: ['кілометр', 'кілометри', 'кілометрів'], decimal: 'кілометра' },
  'тис': { forms: ['тисяча', 'тисячі', 'тисяч'], decimal: 'тисячі', feminine: true },
  'млн': { forms: ['мільйон', 'мільйони', 'мільйонів'], decimal: 'мільйона' },
  'ГБ':  { forms: ['гігабайт', 'гігабайти', 'гігабайтів'], decimal: 'гігабайта' },
  'МБ':  { forms: ['мегабайт', 'мегабайти', 'мегабайтів'], decimal: 'мегабайта' },
};

const UNIT_PATTERN = Object.keys(UNITS).join('|');

/* ============================================================
   Expansion passes
   ============================================================ */

function expandUrls(t) {
  return t.replace(/https?:\/\/[^\s]+/gi, url =>
    url
      .replace(/^https?:\/\//i, '')
      .replace(/[./_:\-?#=&@]/g, c => URL_SEPARATORS[c])
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

function expandDates(t) {
  const date = (d, m, y) => {
    const day = +d;
    const month = +m;
    const year = +y;

    // Reject impossible dates instead of reading them out as dates.
    const probe = new Date(Date.UTC(year, month - 1, day));
    const valid =
      probe.getUTCFullYear() === year &&
      probe.getUTCMonth() === month - 1 &&
      probe.getUTCDate() === day;

    if (!valid) return `${d}.${m}.${y}`;

    return (
      ukrainianNumber(String(day)) +
      ' ' +
      MONTHS[month - 1] +
      ' ' +
      ukrainianNumber(y) +
      ' року'
    );
  };

  return t
    .replace(/\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/g,
      (_, d, m, y) => date(d, m, y))
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g,
      (_, y, m, d) => date(d, m, y));
}

function expandTimes(t) {
  return t.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (_, h, m) => {
    const hours = +h;
    const minutes = +m;

    const hourPart =
      ukrainianNumber(String(hours), true) +
      ' ' +
      form(hours, ['година', 'години', 'годин']);

    if (minutes === 0) return hourPart;

    return (
      hourPart +
      ' ' +
      ukrainianNumber(String(minutes), true) +
      ' ' +
      form(minutes, ['хвилина', 'хвилини', 'хвилин'])
    );
  });
}

/**
 * Percent, money and units. Must run before plain number
 * expansion, while the numeric value is still available
 * for agreement.
 */
function expandQuantities(t) {
  return t
    .replace(/(\d+(?:[.,]\d+)?)\s*%/g, (_, v) =>
      v + ' ' + agree(v, ['відсоток', 'відсотки', 'відсотків'], 'відсотка'))

    .replace(/(\d+(?:[.,]\d+)?)\s*(?:₴|грн(?![\p{L}]))/gu,
      (_, v) => hryvnia(v))
    .replace(/₴\s*(\d+(?:[.,]\d+)?)/g, (_, v) => hryvnia(v))
    .replace(/₴/g, ' гривень ')

    .replace(/(\d+(?:[.,]\d+)?)\s*\$/g, (_, v) => dollars(v))
    .replace(/\$\s*(\d+(?:[.,]\d+)?)/g, (_, v) => dollars(v))
    .replace(/\$/g, ' доларів ')

    .replace(
      new RegExp(
        String.raw`(\d+(?:[.,]\d+)?)\s*(${UNIT_PATTERN})(?![\p{L}])`,
        'gu',
      ),
      (_, v, unit) => {
        const u = UNITS[unit];
        return withNoun(v, u.forms, u.decimal, u.feminine);
      },
    )

    // Standalone units without a number: genitive plural.
    .replace(
      new RegExp(
        String.raw`(?<![\p{L}])(${UNIT_PATTERN}|грн)(?![\p{L}])`,
        'gu',
      ),
      unit => (unit === 'грн' ? 'гривень' : UNITS[unit].forms[2]),
    );
}

function expandNumbers(t) {
  return t
    .replace(/\b(\d+)[.,](\d+)\b/g, (_, whole, fraction) =>
      ukrainianNumber(whole) + ' кома ' + spellDigits(fraction))
    .replace(/\d+/g, n => ukrainianNumber(n));
}

function expandLatin(t) {
  // Known words are pronounced; everything else is spelled out,
  // since the text model does not know Latin letters.
  return t.replace(/[A-Za-z]+/g, word =>
    COMMON_WORDS[word.toLowerCase()] ||
    [...word.toUpperCase()].map(c => LETTERS[c]).join(' '),
  );
}

/* ============================================================
   Entry point
   ============================================================ */

export function normalize(text, cfg) {
  let t = text
    .normalize('NFC')
    .replace(/[’ʼ`]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\u200b/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cfg.phoneme_type === 'text' && cfg.language?.family === 'uk') {
    t = expandUrls(t);
    t = expandDates(t);
    t = expandTimes(t);

    t = t.replace(/№/g, ' номер ').replace(/&/g, ' і ');

    t = expandQuantities(t);
    t = expandNumbers(t);
    t = expandLatin(t);

    t = t.replace(/\s+/g, ' ').trim();
  }

  // Words added above use ’, which the text model does not know.
  return cfg.phoneme_type === 'text' ? t.replace(/’/g, "'") : t;
}

import { phonemize } from './engine.js';
import { normalize } from './normalization.js';

// ============================================================
// Константы модели
// ============================================================
const SAMPLE_RATE = 24000;
const STYLE_DIM = 256;          // один style-вектор на длину входа
const MAX_TOKENS = 510;         // предел контекста voicepack
const CHUNK_CHARS = 120;        // первичная нарезка текста до фонемизации
const GAP_SAMPLES = 1440;       // 60 мс тишины между чанками

// ============================================================
// 1. Валидация конфига и сессии. Кэшируется по объекту:
//    конфиг и сессия за время жизни воркера не меняются.
// ============================================================
const validatedConfigs = new WeakSet();
const validatedSessions = new WeakSet();

export function validateKokoroConfig(c) {
  if (c && validatedConfigs.has(c)) return c;
  const vocab = c?.model?.vocab;
  if (!vocab || typeof vocab !== 'object' || Array.isArray(vocab)
      || vocab['$'] !== 0
      || !Object.hasOwn(vocab, ' ') || vocab[' '] === 0
      || Object.values(vocab).some(x => !Number.isInteger(x) || x < 0 || x > 1000))
    throw Error('KOKORO_CONFIG: invalid vocabulary');
  validatedConfigs.add(c);
  return c;
}

export function validateKokoroSession(s) {
  if (s && validatedSessions.has(s)) return;
  const inputs = s?.inputNames || [];
  if (!['input_ids', 'style', 'speed'].every(x => inputs.includes(x))
      || inputs.length !== 3 || !s.outputNames?.length)
    throw Error('KOKORO_GRAPH: unsupported signature');
  const types = { input_ids: ['int64', 2], style: ['float32', 2], speed: ['float32', 1] };
  for (const meta of s.inputMetadata || []) {
    const e = types[meta.name];
    if (e && meta.isTensor
        && ((meta.type && meta.type !== e[0])
          || (meta.shape && meta.shape.length !== e[1])))
      throw Error('KOKORO_GRAPH: unexpected tensor ' + meta.name);
  }
  validatedSessions.add(s);
}

// ============================================================
// 2. Нормализация IPA под словарь Kokoro.
//    eSpeak отдаёт IPA, модель обучалась на другом G2P,
//    поэтому здесь эмпирические замены, а не фонетика.
// ============================================================
const RU_VOWELS = new Set([...'aɑoeiuyʌəɪɐɛɨ']);
const RU_REDUCIBLE = new Set([...'aɑoʌə']);

// Редукция безударных а/о в русском: после мягких - ɪ,
// в предударном и начальном слоге - ɐ, в остальных - ə.
function reduceRussian(word) {
  const chars = Array.from(word);
  const vowels = chars
    .map((c, i) => RU_VOWELS.has(c) ? i : -1)
    .filter(i => i >= 0);
  if (!vowels.length) return word;

  const primary = chars.indexOf('ˈ');
  const stressed = new Set();
  chars.forEach((c, i) => {
    // Вторичное ударение после главного не считается ударением.
    if (c === 'ˈ' || (c === 'ˌ' && (primary < 0 || i < primary))) {
      const j = vowels.findIndex(x => x > i);
      if (j >= 0) stressed.add(j);
    }
  });
  if (!stressed.size && vowels.length === 1) return word;

  vowels.forEach((i, n) => {
    if (stressed.has(n) || !RU_REDUCIBLE.has(chars[i])) return;
    chars[i] = i > 0 && 'ʲj'.includes(chars[i - 1]) ? 'ɪ'
      : stressed.has(n + 1) || i === 0 ? 'ɐ' : 'ə';
  });
  return chars.filter((c, i) => !(c === 'ˌ' && primary >= 0 && i > primary)).join('');
}

export function normalizeIPA(ipa, lang) {
  // Аффрикаты с tie bar -> лигатуры, которые есть в словаре.
  const t = ipa
    .replace(/t[͜͡]ʃ/g, 'ʧ').replace(/d[͜͡]ʒ/g, 'ʤ')
    .replace(/t[͜͡]s/g, 'ʦ').replace(/d[͜͡]z/g, 'ʣ')
    .replace(/[͜͡]/g, '').replace(/g/g, 'ɡ');

  if (lang === 'ru')
    return t.replace(/u"/g, 'u').replace(/ɭ/g, 'l').replace(/ɵ/g, 'o')
      .replace(/[ʑʐ]/g, 'ʒ').replace(/ʧʲ/g, 'ʧ')
      .replace(/ɕ(?!ː)/g, 'ɕː')
      .split(' ').map(reduceRussian).join(' ');

  return t.replace(/ʲ/g, 'j').replace(/r/g, 'ɹ').replace(/x/g, 'k')
    .replace(/ɬ/g, 'l')
    // ninety: eSpeak даёт t, Kokoro ждёт флэп.
    .replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di');
}

// ============================================================
// 3. Токенизация: IPA -> id словаря, неизвестное - в skipped.
//    BOS/EOS (0) добавляет вызывающий, здесь только содержимое.
// ============================================================
export function tokenizeKokoro(cfg, ipa) {
  const vocab = validateKokoroConfig(cfg).model.vocab;
  const ids = [], skipped = new Set();
  for (const ch of ipa.trim()) {
    if (Object.hasOwn(vocab, ch) && vocab[ch] !== 0) ids.push(vocab[ch]);
    else skipped.add(ch);
  }
  if (!ids.length) throw Error('NO_PHONEMES: text has no supported characters');
  return { ids, skipped: [...skipped] };
}

// ============================================================
// 4. Нарезка: сначала текст по словам, потом, если фонем всё
//    равно много, IPA пополам. Лимит модели - в токенах,
//    а не в символах исходника.
// ============================================================
function chunks(text) {
  const parts = [];
  let rest = text.trim();
  while (rest.length > CHUNK_CHARS) {
    let pos = rest.lastIndexOf(' ', CHUNK_CHARS);
    if (pos < 40) {
      pos = CHUNK_CHARS;
      if (/[\uD800-\uDBFF]/.test(rest[pos - 1])) pos--;
      // Не отрываем combining marks от базовой буквы.
      while (pos < rest.length && /\p{M}/u.test(rest[pos])) pos++;
    }
    parts.push(rest.slice(0, pos).trim());
    rest = rest.slice(pos).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

function splitIPA(ipa) {
  const mid = Math.floor(ipa.length / 2);
  let pos = ipa.lastIndexOf(' ', mid);
  if (pos <= 0) pos = ipa.indexOf(' ', mid);
  if (pos <= 0 || pos >= ipa.length - 1) return null;
  const left = ipa.slice(0, pos).trim();
  const right = ipa.slice(pos).trim();
  return left && right ? [left, right] : null;
}

// ============================================================
// 5. Voicepack: style-векторы, строка выбирается по числу токенов.
// ============================================================
function voiceStyles(buf) {
  let styles;
  if (buf instanceof Float32Array) styles = buf;
  else if (buf instanceof ArrayBuffer) styles = new Float32Array(buf);
  else if (ArrayBuffer.isView(buf))
    styles = new Float32Array(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  else throw Error('KOKORO_VOICE: invalid voicepack');
  if (!styles.length || styles.length % STYLE_DIM)
    throw Error('KOKORO_VOICE: invalid voicepack');
  return styles;
}

function resolveLang(voiceInfo) {
  const lang = voiceInfo?.lang;
  if (lang === 'ru') return 'ru';
  if (!lang || lang === 'en' || lang === 'en-us') return 'en';
  throw Error('KOKORO_CONFIG: unsupported language ' + lang);
}

// ============================================================
// 6. Один прогон модели: токены + style -> PCM.
// ============================================================
async function runChunk(ort, session, ids, style, speed) {
  const nums = [0, ...ids, 0];
  const feed = {
    input_ids: new ort.Tensor('int64', BigInt64Array.from(nums, BigInt), [1, nums.length]),
    style: new ort.Tensor('float32', style, [1, STYLE_DIM]),
    speed: new ort.Tensor('float32', Float32Array.of(speed), [1]),
  };
  let out;
  try {
    out = await session.run(feed);
    const tensor = out.audio || out.waveform || out[session.outputNames[0]];
    if (!tensor || tensor.type !== 'float32')
      throw Error('KOKORO_GRAPH: invalid audio tensor');
    const pcm = new Float32Array(tensor.data);
    if (pcm.length < SAMPLE_RATE * 0.02 || pcm.length > SAMPLE_RATE * 180)
      throw Error('AUDIO_INVALID: empty or oversized output');
    let peak = 0;
    for (const x of pcm) {
      if (!Number.isFinite(x)) throw Error('AUDIO_INVALID: non-finite PCM');
      peak = Math.max(peak, Math.abs(x));
    }
    return { pcm, peak };
  } finally {
    for (const x of Object.values(feed)) x.dispose?.();
    for (const x of Object.values(out || {})) x.dispose?.();
  }
}

function joinPieces(pieces) {
  const total = pieces.reduce((n, p) => n + p.length, 0)
    + Math.max(0, pieces.length - 1) * GAP_SAMPLES;
  const pcm = new Float32Array(total);
  let offset = 0;
  pieces.forEach((p, i) => {
    pcm.set(p, offset);
    offset += p.length + (i + 1 < pieces.length ? GAP_SAMPLES : 0);
  });
  return pcm;
}

// ============================================================
// 7. Синтез целиком: текст -> нормализация -> IPA -> токены -> PCM.
// ============================================================
export async function synthKokoro(ort, session, cfg, voiceInfo, extras, text,
  { speaker = 0, create, opts, speed = 1 } = {}) {
  validateKokoroSession(session);
  validateKokoroConfig(cfg);
  if (!Number.isInteger(speaker) || speaker < 0)
    throw Error('KOKORO_VOICE: invalid speaker ' + speaker);
  if (typeof create !== 'function')
    throw Error('KOKORO_CONFIG: eSpeak factory is required');
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 3)
    throw Error('KOKORO_CONFIG: invalid speed ' + speed);

  const lang = resolveLang(voiceInfo);
  const file = voiceInfo?.voiceFiles?.[speaker];
  const buf = file ? extras?.[file] : undefined;
  if (!file || !buf) throw Error('KOKORO_VOICE: invalid voicepack');
  const styles = voiceStyles(buf);

  const parts = chunks(normalize(text, {}));
  if (!parts.length) throw Error('NO_PHONEMES: text has no supported characters');

  const pieces = [], skipped = new Set();
  let peak = 0;

  for (const part of parts) {
    const ipa = normalizeIPA(
      await phonemize(create, part, lang === 'ru' ? 'ru' : 'en-us', opts), lang);
    // Очередь, а не рекурсия: длинная IPA делится, пока не влезет.
    const queue = [ipa];
    while (queue.length) {
      const current = queue.shift();
      const tokens = tokenizeKokoro(cfg, current);
      tokens.skipped.forEach(x => skipped.add(x));
      if (tokens.ids.length > MAX_TOKENS) {
        const halves = splitIPA(current);
        if (!halves) throw Error('KOKORO_LENGTH: input exceeds voicepack context');
        queue.unshift(...halves);
        continue;
      }
      if ((tokens.ids.length + 1) * STYLE_DIM > styles.length)
        throw Error('KOKORO_LENGTH: input exceeds voicepack context');
      const style = styles.slice(
        tokens.ids.length * STYLE_DIM, (tokens.ids.length + 1) * STYLE_DIM);
      const r = await runChunk(ort, session, tokens.ids, style, speed);
      pieces.push(r.pcm);
      peak = Math.max(peak, r.peak);
    }
  }

  if (peak < 0.00001) throw Error('AUDIO_INVALID: silent output');
  return { pcm: joinPieces(pieces), rate: SAMPLE_RATE, peak, skipped: [...skipped] };
}

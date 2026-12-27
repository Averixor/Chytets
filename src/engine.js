import { normalize } from './normalization.js';

// ============================================================
// Ошибки: префикс - контракт с вызывающим кодом, не менять.
// ============================================================
const fail = (code, detail) => { throw Error(`${code}: ${detail}`); };
const isIntIn = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

// ============================================================
// 1. Валидация конфига модели (.onnx.json от Piper).
//    Результат кэшируется по ссылке на объект: конфиг считается
//    неизменяемым после загрузки. Мутируешь конфиг - получишь
//    старую валидацию, имей в виду.
// ============================================================
const validatedConfigs = new WeakSet();

export function validateConfig(c) {
  if (c && typeof c === 'object' && validatedConfigs.has(c)) return c;

  if (!c || !['text', 'espeak'].includes(c.phoneme_type))
    fail('MODEL_CONFIG', 'unsupported phoneme type');
  if (!isIntIn(c.audio?.sample_rate, 8000, 96000))
    fail('MODEL_CONFIG', 'unsupported sample rate');
  if (c.phoneme_type === 'espeak' &&
      (typeof c.espeak?.voice !== 'string' || !c.espeak.voice.trim()))
    fail('MODEL_CONFIG', 'missing eSpeak language');
  if (!isIntIn(c.num_symbols, 4, 100000))
    fail('MODEL_CONFIG', 'invalid symbol count');
  if (!isIntIn(c.num_speakers, 1, 10000))
    fail('MODEL_CONFIG', 'speaker count');

  const m = c.phoneme_id_map;
  if (!m || typeof m !== 'object')
    fail('MODEL_CONFIG', 'missing phoneme_id_map');
  for (const k of ['_', '^', '$'])
    if (!Array.isArray(m[k]) || !m[k].length)
      fail('MODEL_CONFIG', 'missing special tokens');
  for (const [k, v] of Object.entries(m))
    if (!k || !Array.isArray(v) || !v.length ||
        v.some(x => !isIntIn(x, 0, c.num_symbols - 1)))
      fail('MODEL_CONFIG', 'invalid token ' + k);

  if (c.phoneme_map !== undefined) {
    if (!c.phoneme_map || typeof c.phoneme_map !== 'object')
      fail('MODEL_CONFIG', 'invalid phoneme_map');
    for (const [k, v] of Object.entries(c.phoneme_map)) {
      const ok = typeof v === 'string' ||
        (Array.isArray(v) && v.every(x => typeof x === 'string'));
      if (!ok) fail('MODEL_CONFIG', 'invalid phoneme_map entry ' + k);
    }
  }

  for (const k of ['noise_scale', 'length_scale', 'noise_w']) {
    const v = c.inference?.[k];
    if (!Number.isFinite(v) || v < 0 || v > 10)
      fail('MODEL_CONFIG', 'invalid inference ' + k);
  }

  if (c.speaker_id_map !== undefined &&
      (!c.speaker_id_map || typeof c.speaker_id_map !== 'object'))
    fail('MODEL_CONFIG', 'invalid speaker_id_map');
  for (const id of Object.values(c.speaker_id_map || {}))
    if (!isIntIn(id, 0, c.num_speakers - 1))
      fail('MODEL_CONFIG', 'invalid speaker id');

  validatedConfigs.add(c);
  return c;
}

// ============================================================
// 2. Фонемайзер: eSpeak-ng (WASM) -> IPA.
//// ============================================================
const PUNCT = /([,.;:!?]+)/;
const ONLY_PUNCT = /^[,.;:!?]+$/;
const HAS_ALNUM = /[\p{L}\p{N}]/u;

export async function phonemize(create, text, voice, opts = {}) {
  if (typeof create !== 'function')
    fail('ESPEAK', 'factory is not available');

  const parts = text.split(PUNCT);
  const phrases = parts.filter(part => HAS_ALNUM.test(part)).map(part => part.trim());

  async function readIPA(phrase) {
    let ipa;
    try {
      // '--' завершает парсинг опций CLI: ведущие дефисы в тексте
      // интерпретируются буквально, а не как флаги.
      const m = await create({
        ...opts,
        arguments: ['-q', '--ipa', '-v', voice, '--phonout', 'o.txt', '--', phrase],
      });
      ipa = m.FS.readFile('o.txt', { encoding: 'utf8' });
    } catch (e) {
      fail('ESPEAK', `failed on "${phrase.slice(0, 40)}": ${e?.message || e}`);
    }
    // eSpeak вставляет языковые переключатели вида (en) - вырезаем.
    return ipa.replace(/\([\w-]+\)/g, '').trim();
  }

  // Blank lines end eSpeak clauses. Retry separately if alignment is ambiguous.
  let lines = [];
  if (phrases.length > 1) {
    const batch = await readIPA(phrases.join('\n\n'));
    lines = batch.split('\n');
    if (lines.length !== phrases.length || lines.some(line => !line.trim())) lines = [];
  }
  let out = '';
  let index = 0;
  for (const part of parts) {
    if (ONLY_PUNCT.test(part)) out = out.trimEnd() + part + ' ';
    else if (HAS_ALNUM.test(part)) {
      const ipa = lines.length ? lines[index] : await readIPA(phrases[index]);
      out += ipa.replace(/\s+/g, ' ').trim() + ' ';
      index++;
    }
  }
  return out.trim();
}

// ============================================================
// 3. Токенизация: строка фонем/букв -> id с паддингом '_'.
// ============================================================
export function tokenIds(cfg, src) {
  validateConfig(cfg);
  const map = cfg.phoneme_id_map;
  const pad = map['_'];
  const ids = [...map['^'], ...pad];
  const skipped = new Set();

  // Text-модель обучена на составных украинских буквах (NFC),
  // IPA - на разложенных фонемах с диакритикой (NFD).
  const str = src
    .normalize(cfg.phoneme_type === 'text' ? 'NFC' : 'NFD')
    .replace(/\s+/g, ' ');
  const expanded = Array.from(str)
    .flatMap(ch => cfg.phoneme_map?.[ch] || [ch]);

  for (const ch of expanded) {
    if (map[ch]) ids.push(...map[ch], ...pad);
    else skipped.add(ch);
  }
  if (ids.length <= map['^'].length + pad.length)
    fail('NO_PHONEMES', 'text has no supported characters');

  ids.push(...map['$']);
  return { ids, skipped: [...skipped] };
}

// ============================================================
// 4. Валидация графа ONNX: сигнатура Piper и типы тензоров.
//    Кэш по паре (сессия, конфиг) - граф между вызовами тот же.
// ============================================================
const TENSOR_TYPES = {
  input: ['int64', 2],
  input_lengths: ['int64', 1],
  scales: ['float32', 1],
  sid: ['int64', 1],
};
const validatedSessions = new WeakMap(); // session -> WeakSet<cfg>

export function validateSession(session, cfg) {
  let seen = validatedSessions.get(session);
  if (seen?.has(cfg)) return;

  const expected = ['input', 'input_lengths', 'scales'];
  if (cfg.num_speakers > 1) expected.push('sid');

  const inputs = session.inputNames || [];
  const compatible =
    expected.every(n => inputs.includes(n)) &&
    inputs.every(n => n in TENSOR_TYPES) &&
    session.outputNames?.length === 1;
  if (!compatible)
    fail('MODEL_GRAPH',
      'incompatible Piper signature: ' + inputs.join(', '));

  for (const meta of session.inputMetadata || []) {
    const e = TENSOR_TYPES[meta.name];
    if (!e || !meta.isTensor) continue;
    if ((meta.type && meta.type !== e[0]) ||
        (meta.shape && meta.shape.length !== e[1]))
      fail('MODEL_GRAPH', 'unexpected tensor ' + meta.name);
  }

  if (!seen) validatedSessions.set(session, seen = new WeakSet());
  seen.add(cfg);
}

// ============================================================
// 5. Синтез: текст -> PCM float32.
// ============================================================
function buildFeed(ort, session, cfg, ids, speaker) {
  const i = cfg.inference;
  const feed = {
    input: new ort.Tensor('int64',
      BigInt64Array.from(ids, BigInt), [1, ids.length]),
    input_lengths: new ort.Tensor('int64',
      BigInt64Array.of(BigInt(ids.length)), [1]),
    scales: new ort.Tensor('float32',
      Float32Array.of(i.noise_scale, i.length_scale, i.noise_w), [3]),
  };
  // sid подаём по факту наличия входа в графе, а не по num_speakers:
  // односпикерные модели тоже встречаются с sid.
  if (session.inputNames.includes('sid'))
    feed.sid = new ort.Tensor('int64', BigInt64Array.of(BigInt(speaker)), [1]);
  return feed;
}

function checkPcm(pcm, rate) {
  let peak = 0;
  for (const x of pcm) {
    if (!Number.isFinite(x)) fail('AUDIO_INVALID', 'non-finite PCM');
    if (Math.abs(x) > peak) peak = Math.abs(x);
  }
  if (pcm.length < rate * .02 || pcm.length > rate * 180 || peak < .00001)
    fail('AUDIO_INVALID', 'empty, silent or oversized output');
  return peak;
}

const disposeAll = tensors => {
  for (const v of Object.values(tensors || {}))
    try { v.dispose?.(); } catch {}
};

export async function synth(ort, session, cfg, text,
                            { speaker = 0, create, opts } = {}) {
  validateConfig(cfg);
  validateSession(session, cfg);
  if (!isIntIn(speaker, 0, cfg.num_speakers - 1))
    fail('MODEL_SPEAKER', 'invalid speaker ' + speaker);

  const t = normalize(text, cfg);
  const src = cfg.phoneme_type === 'text'
    ? t.toLowerCase()
    : await phonemize(create, t, cfg.espeak.voice, opts);
  const { ids, skipped } = tokenIds(cfg, src);

  const feed = buildFeed(ort, session, cfg, ids, speaker);
  let out;
  try {
    out = await session.run(feed);
    const tensor = out[session.outputNames[0]];
    if (tensor.type !== 'float32')
      fail('MODEL_GRAPH', 'expected float32 PCM');
    // Копия до dispose: tensor.data принадлежит ORT.
    const pcm = new Float32Array(tensor.data);
    const rate = cfg.audio.sample_rate;
    return { pcm, rate, skipped, peak: checkPcm(pcm, rate) };
  } finally {
    disposeAll(feed);
    disposeAll(out);
  }
}

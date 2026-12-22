import { validateConfig } from './engine.js';
import { validateKokoroConfig } from './kokoro.js';

/* ============================================================
   Constants
   ============================================================ */

const DB_NAME = 'chytets-models-v1';
const DB_VERSION = 3;

const MAX_ONNX_BYTES = 500e6;
const MAX_JSON_BYTES = 2e6;

const ALLOWED_REPOS = new Set([
  'rhasspy/piper-voices',
  'onnx-community/Kokoro-82M-v1.0-ONNX',
  'zaakirio/kokoro-ru',
]);

const catalogURL = new URL('./catalog.json', import.meta.url);

/* ============================================================
   Config validation
   ============================================================ */

const modelConfig = (meta, config) =>
  meta.engine === 'kokoro'
    ? validateKokoroConfig(config)
    : validateConfig(config);

const parseConfig = (meta, text) => {
  try {
    return modelConfig(meta, JSON.parse(text));
  } catch (e) {
    throw Error('MODEL_CONFIG: invalid voice.json: ' + e.message);
  }
};

/* ============================================================
   Hashing / verification
   ============================================================ */

export const sha256 = async buffer =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)),
    x => x.toString(16).padStart(2, '0'),
  ).join('');

export async function checked(buffer, file, label) {
  if (!file?.sha256 || !Number.isSafeInteger(file.size)) {
    throw Error('MODEL_FILE: ' + label + ' missing in catalog');
  }
  if (
    !(buffer instanceof ArrayBuffer) ||
    buffer.byteLength !== file.size ||
    (await sha256(buffer)) !== file.sha256
  ) {
    throw Error('MODEL_HASH: ' + label + ' checksum or size mismatch');
  }
  return buffer;
}

/* ============================================================
   IndexedDB layer
   ============================================================ */

let opening;

function db() {
  return (opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const d = request.result;

      if (!d.objectStoreNames.contains('partials')) {
        d.createObjectStore('partials');
      }
      if (!d.objectStoreNames.contains('models')) {
        d.createObjectStore('models', { keyPath: 'id' });
      }
      if (!d.objectStoreNames.contains('metadata')) {
        const metadata = d.createObjectStore('metadata', { keyPath: 'id' });

        // Migrate metadata out of existing model records.
        const cursorRequest = request.transaction
          .objectStore('models')
          .openCursor();

        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          metadata.put({
            id: cursor.value.id,
            meta: cursor.value.meta,
            pending: cursor.value.pending === true,
          });
          cursor.continue();
        };
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}

async function op(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const request = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = tx.onerror = () => reject(tx.error || request?.error);
  });
}

async function write(fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(['models', 'metadata'], 'readwrite');
    fn(tx.objectStore('models'), tx.objectStore('metadata'));
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

const metadataOf = m => ({
  id: m.id,
  meta: m.meta,
  pending: m.pending === true,
});

export const getModel = id => op('models', 'readonly', s => s.get(id));

export const storeModel = m =>
  write((models, metadata) => {
    models.put(m);
    metadata.put(metadataOf(m));
  });

export const deleteModel = id =>
  write((models, metadata) => {
    models.delete(id);
    metadata.delete(id);
  });

export const clearModels = () =>
  write((models, metadata) => {
    models.clear();
    metadata.clear();
  });

export const modelKeys = () =>
  op('metadata', 'readonly', s => s.getAllKeys());

export const clearPartialDownloads = () =>
  op('partials', 'readwrite', s => s.clear());

const getPartial = key => op('partials', 'readonly', s => s.get(key));
const putPartial = (key, buffer) =>
  op('partials', 'readwrite', s => s.put(buffer, key));
const deletePartial = key =>
  op('partials', 'readwrite', s => s.delete(key));

/* ============================================================
   Catalog
   ============================================================ */

export async function catalog() {
  const r = await fetch(catalogURL);
  if (!r.ok) throw Error('CATALOG: missing catalog');

  const list = await r.json();
  if (!Array.isArray(list)) throw Error('CATALOG: invalid catalog');
  return list;
}

export async function installedCatalog() {
  const [list, stored] = await Promise.all([
    catalog(),
    op('metadata', 'readonly', s => s.getAll()),
  ]);

  const storedById = new Map(stored.map(x => [x.id, x]));
  const catalogIds = new Set(list.map(m => m.id));

  const out = list.map(m => {
    const record = storedById.get(m.id);
    return {
      ...m,
      installed: Boolean(m.bundled || (record && !record.pending)),
    };
  });

  // Models installed locally but no longer present in the catalog.
  for (const record of stored) {
    if (!record.pending && !catalogIds.has(record.id)) {
      out.push({ ...record.meta, installed: true });
    }
  }

  return out;
}

/* ============================================================
   Loading an installed / bundled model
   ============================================================ */

async function loadBundledModel(meta) {
  const read = async name => {
    const r = await fetch(
      new URL('./model/' + meta.id + '/' + name, import.meta.url),
    );
    if (!r.ok) throw Error('MODEL_FILE: ' + name);
    return checked(await r.arrayBuffer(), meta.files?.[name], name);
  };

  const [config, bytes, extraEntries] = await Promise.all([
    read('voice.json'),
    read('voice.onnx'),
    Promise.all(
      (meta.voiceFiles || []).map(async name => [name, await read(name)]),
    ),
  ]);

  return {
    meta,
    cfg: parseConfig(meta, new TextDecoder().decode(config)),
    bytes,
    extras: Object.fromEntries(extraEntries),
  };
}

async function loadStoredModel(id) {
  const m = await getModel(id);
  if (!m) throw Error('MODEL_MISSING: install a voice in Settings');

  const configBytes = new TextEncoder().encode(m.config);

  const [bytes, , extraEntries] = await Promise.all([
    checked(m.bytes, m.meta.files?.['voice.onnx'], 'ONNX'),
    checked(configBytes.buffer, m.meta.files?.['voice.json'], 'JSON'),
    Promise.all(
      (m.meta.voiceFiles || []).map(async name => [
        name,
        await checked(m.extras?.[name], m.meta.files?.[name], name),
      ]),
    ),
  ]);

  return {
    meta: m.meta,
    cfg: parseConfig(m.meta, m.config),
    bytes,
    extras: Object.fromEntries(extraEntries),
  };
}

export async function loadModel(id) {
  const meta = (await catalog()).find(x => x.id === id);
  return meta?.bundled ? loadBundledModel(meta) : loadStoredModel(id);
}

/* ============================================================
   Importing a user-supplied model
   ============================================================ */

export async function importModel(onnx, json, name, lang) {
  if (onnx.size > MAX_ONNX_BYTES || json.size > MAX_JSON_BYTES) {
    throw Error('MODEL_SIZE: maximum individual model 500 MB; JSON 2 MB');
  }

  const [bytes, config] = await Promise.all([
    onnx.arrayBuffer(),
    json.text(),
  ]);

  const cfg = parseConfig({ engine: 'piper' }, config);

  if (cfg.language?.family && cfg.language.family !== lang) {
    throw Error('MODEL_LANGUAGE: selected language does not match config');
  }

  const configBytes = new TextEncoder().encode(config);
  const [hash, configHash] = await Promise.all([
    sha256(bytes),
    sha256(configBytes.buffer),
  ]);

  const id = 'local-' + hash.slice(0, 32);

  const speakerMap = cfg.speaker_id_map || {};
  const speakers = Object.keys(speakerMap).length
    ? speakerMap
    : Object.fromEntries(
        Array.from(
          { length: Math.max(1, cfg.num_speakers | 0) },
          (_, i) => ['Speaker ' + i, i],
        ),
      );

  return {
    id,
    bytes,
    config,
    meta: {
      id,
      modelId: id,
      name: name.trim() || onnx.name,
      lang,
      engine: 'piper',
      quality: cfg.audio.quality || 'custom',
      rate: cfg.audio.sample_rate,
      speakers,
      phonemeType: cfg.phoneme_type,
      size: bytes.byteLength + configBytes.byteLength,
      license: 'User-supplied; verify upstream rights',
      files: {
        'voice.onnx': { sha256: hash, size: bytes.byteLength },
        'voice.json': {
          sha256: configHash,
          size: configBytes.byteLength,
        },
      },
      bundled: false,
    },
  };
}

/* ============================================================
   Downloading a catalog model
   ============================================================ */

function checkedDownloadURL(meta, name) {
  const repo = meta.repo || 'rhasspy/piper-voices';
  const url = new URL(meta.urls[name]);

  const allowed =
    ALLOWED_REPOS.has(repo) &&
    /^[a-f0-9]{40}$/.test(meta.revision) &&
    url.origin === 'https://huggingface.co' &&
    url.pathname.startsWith('/' + repo + '/resolve/' + meta.revision + '/');

  if (!allowed) throw Error('MODEL_URL: not allowlisted');
  return url;
}

export async function downloadModel(meta, { signal, onProgress } = {}) {
  if (meta.bundled || !meta.urls || !meta.revision) {
    throw Error('MODEL_URL: unavailable download');
  }

  let done = 0;
  const report = offset => onProgress?.(done + offset, meta.size);

  async function download(name) {
    const url = checkedDownloadURL(meta, name);
    const file = meta.files?.[name];

    if (!file?.sha256 || !Number.isSafeInteger(file.size)) {
      throw Error('MODEL_FILE: ' + name + ' missing in catalog');
    }

    const key = meta.id + ':' + name + ':' + file.sha256;
    const expected = file.size;
    const data = new Uint8Array(expected);
    let offset = 0;

    // Resume from a previous partial download, if any.
    const existing = await getPartial(key);
    if (existing instanceof ArrayBuffer && existing.byteLength <= expected) {
      data.set(new Uint8Array(existing));
      offset = existing.byteLength;

      if (offset === expected) {
        try {
          const result = await checked(data.buffer, file, name);
          await deletePartial(key);
          done += offset;
          report(0);
          return result;
        } catch {
          offset = 0;
          await deletePartial(key);
        }
      }
    }

    const fetchFile = rangeOffset =>
      fetch(url, {
        signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: rangeOffset ? { Range: 'bytes=' + rangeOffset + '-' } : {},
      });

    try {
      let r = await fetchFile(offset);

      // Server ignored or rejected the range: start over.
      if (
        offset &&
        (r.status !== 206 ||
          !r.headers.get('Content-Range')?.startsWith('bytes ' + offset + '-'))
      ) {
        await r.body?.cancel();
        offset = 0;
        await deletePartial(key);
        r = await fetchFile(0);
      }

      if (!r.ok || !r.body) {
        throw Error('MODEL_DOWNLOAD: HTTP ' + r.status);
      }

      report(offset);
      const reader = r.body.getReader();

      try {
        while (true) {
          const { done: end, value } = await reader.read();
          if (end) break;
          if (offset + value.length > data.length) {
            throw Error('MODEL_SIZE: oversized response');
          }
          data.set(value, offset);
          offset += value.length;
          report(offset);
        }
      } finally {
        reader.releaseLock();
      }

      if (offset !== expected) {
        throw Error('MODEL_SIZE: incomplete download');
      }

      const result = await checked(data.buffer, file, name);
      await deletePartial(key);
      done += offset;
      return result;
    } catch (e) {
      // Keep partials only for interruptions worth resuming:
      // network failures and user aborts. Corrupt or oversized
      // responses are discarded.
      const resumable =
        e?.name === 'AbortError' || e instanceof TypeError;

      if (resumable && offset > 0 && offset < expected) {
        await putPartial(key, data.slice(0, offset).buffer);
      } else {
        await deletePartial(key);
      }
      throw e;
    }
  }

  // Validate the config before downloading hundreds of megabytes.
  const config = new TextDecoder().decode(await download('voice.json'));
  parseConfig(meta, config);

  await download('MODEL_CARD');

  const extras = {};
  const extraNames = Object.keys(meta.files).filter(
    name => !['voice.json', 'MODEL_CARD', 'voice.onnx'].includes(name),
  );

  for (const name of extraNames) {
    const data = await download(name);
    if (meta.voiceFiles?.includes(name)) extras[name] = data;
  }

  const bytes = await download('voice.onnx');

  return { id: meta.id, bytes, config, meta, extras };
}

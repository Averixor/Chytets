import { parentPort } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';

// --- Мережева заглушка ---
const realFetch = globalThis.fetch;

globalThis.fetch = async (url, opts) => {
  const u = new URL(typeof url === 'string' ? url : url.href);

  if (u.protocol === 'file:') {
    return new Response(await readFile(u));
  }

  throw Error('NETWORK BLOCKED: ' + u.origin);
};

// --- Сумісність із Web Worker API ---
globalThis.self = globalThis;

globalThis.postMessage = (m, transfer) =>
  parentPort.postMessage(m, transfer || []);

// --- Завантаження worker.js ---
await import('../dist/worker.js');

// --- Проксі повідомлень ---
parentPort.on('message', data =>
  globalThis.onmessage({ data })
);

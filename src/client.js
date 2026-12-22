const DEFAULT_TIMEOUT_MS = 180_000;

export class SynthClient {
  #worker = null;
  #pending = new Map();      // jobId -> { resolve, reject, timer }
  #tail = Promise.resolve(); // очередь: воркер синтезирует по одному
  #closed = false;           // явный close() - навсегда; сбой воркера - нет
  #timeoutMs;

  constructor({ timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    this.#timeoutMs = timeoutMs;
  }

  // ----------------------------------------------------------
  // Публичный API
  // ----------------------------------------------------------
  synth(id, text, speaker = 0, { signal } = {}) {
    if (this.#closed) return Promise.reject(new Error('Worker closed'));
    if (signal?.aborted) return Promise.reject(signal.reason);

    // В очередь встаём сразу, таймер стартует только когда
    // задача реально уйдёт в воркер (см. #run).
    const task = this.#tail.then(() => this.#run(id, text, speaker, signal));
    // Хвост очереди не должен умирать от ошибки одной задачи.
    this.#tail = task.catch(() => {});
    return task;
  }

  // Явное закрытие: клиент больше не оживёт.
  close(error = new DOMException('Cancelled', 'AbortError')) {
    this.#closed = true;
    this.#killWorker(error);
  }

  // ----------------------------------------------------------
  // Одна задача: отправка, таймер, отмена
  // ----------------------------------------------------------
  #run(id, text, speaker, signal) {
    if (this.#closed) throw new Error('Worker closed');
    if (signal?.aborted) throw signal.reason;

    const worker = this.#ensureWorker();
    const job = crypto.randomUUID();

    return new Promise((resolve, reject) => {
      const settle = fn => value => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.#pending.delete(job);
        fn(value);
      };
      const done = settle(resolve);
      const fail = settle(reject);

      // Отмена одной задачи не трогает воркер и соседей.
      // Но честно: уже запущенный синтез в воркере не прервётся,
      // результат просто будет выброшен. Настоящий interrupt
      // требует поддержки в самом worker.js.
      const onAbort = () => fail(signal.reason);
      signal?.addEventListener('abort', onAbort, { once: true });

      const timer = setTimeout(() => {
        // Зависший воркер не починить - только пересоздать.
        // Следующий synth() поднимет новый.
        this.#killWorker(new Error(
          `WORKER_TIMEOUT: generation exceeded ${this.#timeoutMs / 1000} seconds`));
      }, this.#timeoutMs);

      this.#pending.set(job, { resolve: done, reject: fail, timer });

      try {
        worker.postMessage({ cmd: 'synth', id, text, speaker, job });
      } catch (e) {
        fail(e);
      }
    });
  }

  // ----------------------------------------------------------
  // Жизненный цикл воркера
  // ----------------------------------------------------------
  #ensureWorker() {
    if (this.#worker) return this.#worker;

    const worker = new Worker(
      new URL('./worker.js', import.meta.url), { type: 'module' });

    worker.onmessage = ({ data }) => {
      const job = this.#pending.get(data?.job);
      if (!job) return; // ответ отменённой/уже завершённой задачи
      data.ok ? job.resolve(data) : job.reject(new Error(data.error));
    };
    // Сбой воркера != закрытие клиента: убиваем воркер,
    // следующий synth() создаст новый.
    worker.onerror = e =>
      this.#killWorker(new Error('WORKER: ' + (e.message || 'unknown error')));
    worker.onmessageerror = () =>
      this.#killWorker(new Error('WORKER: invalid response'));

    this.#worker = worker;
    return worker;
  }

  #killWorker(error) {
    this.#worker?.terminate();
    this.#worker = null;
    for (const job of this.#pending.values()) {
      clearTimeout(job.timer);
      job.reject(error);
    }
    this.#pending.clear();
  }
}
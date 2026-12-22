// Chrome's extension APIs may throw synchronously after reloading an unpacked
// extension; a .catch() on the return value alone cannot catch that exception.
//
// createContextGuard(api, onInvalidated)
//   api:           () => chrome  (функция, а не объект: после инвалидации
//                                 сам доступ к chrome.* может бросать)
//   onInvalidated: вызывается ровно один раз, когда контекст признан мёртвым
//
// alive()  - проверка С побочным эффектом: мёртвый контекст инвалидируется
//            прямо здесь. На это завязаны места вида if (!guard.alive()) return;
// peek()   - та же проверка БЕЗ побочного эффекта, просто вопрос.
// call(fn) - fn(chrome) под защитой: синхронный бросок и rejected promise
//            обрабатываются одинаково.
// invalidate(reason) - ручная инвалидация (pagehide и т.п.), идемпотентна.
export function createContextGuard(api, onInvalidated = () => {}) {
  let dead = false;
  let reason = null;

  const isInvalidationError = e =>
    /extension context invalidated|context.*invalidated/i
      .test(String(e?.message ?? e));

  function invalidate(why = 'invalidated') {
    if (dead) return;
    dead = true; // флаг ДО колбэка: dispose может дёрнуть guard обратно
    reason = why;
    try { onInvalidated(why); } catch {}
  }

  // Чистая проверка: жив ли контекст прямо сейчас. Ничего не трогает.
  function peek() {
    if (dead) return false;
    try { return !!api()?.runtime?.id; } catch { return false; }
  }

  function alive() {
    if (peek()) return true;
    invalidate('context lost');
    return false;
  }

  async function call(fn) {
    if (dead) throw new Error('Extension context invalidated');

    let chromeApi;
    try {
      chromeApi = api(); // захватываем один раз, дальше работаем с ним
      if (!chromeApi?.runtime?.id) throw new Error('Extension context invalidated');
    } catch (e) {
      invalidate('context lost');
      throw e;
    }

    try {
      return await fn(chromeApi);
    } catch (e) {
      // Ошибка инвалидации - точно смерть. Любая другая - смерть,
      // только если контекст реально пропал, а не просто API ругнулось.
      if (isInvalidationError(e)) invalidate('context lost');
      else if (!peek()) invalidate('context lost');
      throw e;
    }
  }

  return {
    alive,
    peek,
    call,
    invalidate,
    get dead() { return dead; },
    get reason() { return reason; },
  };
}

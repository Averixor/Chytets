import { message, segmentText, settings } from './core.js';
import { createContextGuard } from './context.js';
import { hiddenSelector, blockSelector, collectBlocks, latestAnswer } from './extraction.js';

if (!globalThis.__chytets) {
  globalThis.__chytets = true;
  // Remove a leftover player DOM node from a previously unloaded isolated world.
  document.querySelectorAll('[data-chytets]').forEach(el => el.remove());

  const guard = createContextGuard(() => globalThis.chrome, dispose);
  const normalize = s => s.replace(/\s+/g, ' ').trim();
  const TERMINAL = ['stopped', 'completed', 'idle', 'error'];

  // ==========================================================
  // 1. DocumentModel: карта "плоский текст <-> DOM-узлы".
  //    refs:     блоки с offset/end в общем тексте
  //    segments: предложения из segmentText()
  // ==========================================================
  const model = {
    refs: [],
    segments: [],
    clear() { this.refs = []; this.segments = []; },

    build(blocks) {
      let text = '';
      this.refs = [];
      for (const b of blocks) {
        if (!b.text) continue;
        if (text) text += '\n\n';
        const offset = text.length;
        this.refs.push({ ...b, offset, end: offset + b.text.length });
        text += b.text;
      }
      this.segments = segmentText(text);
      return text;
    },
  };

  // ==========================================================
  // 2. Extractor: добывает текст по режиму, заполняет model.
  //    Про плеер, сессию и подсветку не знает ничего.
  // ==========================================================
  const visible = el => {
    if (!el || el.closest(hiddenSelector)) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.visibility !== 'collapse' &&
      s.display !== 'none' &&
      (s.display === 'contents' || el.getClientRects().length > 0);
  };
  const collect = scope => collectBlocks(scope, visible);

  function extractSelection() {
    const sel = getSelection();
    if (!sel?.rangeCount || !sel.toString().trim()) return null;
    const range = sel.getRangeAt(0);
    const text = sel.toString();
    const rootNode = range.commonAncestorContainer.nodeType === 3
      ? range.commonAncestorContainer.parentElement
      : range.commonAncestorContainer;
    const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT);

    model.refs = [];
    let node, offset = 0;
    while ((node = walker.nextNode())) {
      if (!range.intersectsNode(node)) continue;
      const v = node.nodeValue;
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : v.length;
      if (end <= start) continue;
      const part = v.slice(start, end);
      const at = text.indexOf(part, offset);
      if (at < 0) continue;
      model.refs.push({
        el: node.parentElement, text: part, start,
        offset: at, end: at + part.length,
        ranges: [{ node, start: 0, end: v.length }],
      });
      offset = at + part.length;
    }
    model.segments = segmentText(text);
    return text;
  }

  // Readability даёт чистый текст без DOM-связей: маппим его
  // абзацы обратно на реальные блоки страницы по порядку.
  function readabilityBlocks() {
    const article = new Readability(document.cloneNode(true), { keepClasses: false }).parse();
    if (!(article?.textContent?.length > 200)) return null;
    const tpl = document.createElement('template');
    tpl.innerHTML = article.content;
    const wanted = [...tpl.content.querySelectorAll(blockSelector)]
      .filter(e => !e.querySelector(blockSelector))
      .map(e => normalize(e.textContent))
      .filter(Boolean);
    const all = collect(document.body);
    const mapped = [];
    let last = -1;
    for (const t of wanted) {
      const i = all.findIndex((b, j) => j > last && normalize(b.text) === t);
      if (i >= 0) { mapped.push(all[i]); last = i; }
      else mapped.push({ el: null, text: t, ranges: [], start: 0 });
    }
    return mapped.length ? mapped : null;
  }

  function indexFromAnchor(anchor, selectedNode) {
    if (!anchor) return 0;
    let ref = model.refs.find(x => x.el?.contains(anchor));
    if (!ref) {
      const r = anchor.getBoundingClientRect?.();
      if (r) ref = model.refs.find(x => x.el?.getBoundingClientRect().bottom >= r.top);
    }
    if (!ref) return 0;
    let offset = ref.offset;
    const node = ref.ranges.find(x => x.node === selectedNode);
    if (node) offset += Math.max(0, node.start + getSelection().anchorOffset - ref.start);
    const at = model.segments.findIndex(s => s.end > offset);
    return at >= 0 ? at : 0;
  }

  function extract(mode) {
    if (mode === 'selection') {
      const text = extractSelection();
      if (!text) throw Error('READ_NO_SELECTION');
      return { text, index: 0 };
    }

    const selected = getSelection()?.anchorNode;
    const anchor = selected?.nodeType === 3 ? selected.parentElement : selected;
    let blocks;

    if (mode === 'answer') {
      const result = latestAnswer(document, location.hostname, visible, location);
      if (result.error) throw Error(result.error);
      blocks = result.blocks;
    } else {
      const scope = (mode === 'article' || mode === 'from')
        ? document.querySelector('article, main, [role=main]') || document.body
        : document.body;
      if (!scope) throw Error('READ_NO_TEXT');
      blocks = collect(scope);
      if (!blocks.length && scope !== document.body && document.body)
        blocks = collect(document.body);
      if (mode === 'article' && globalThis.Readability) {
        try { blocks = readabilityBlocks() ?? blocks; } catch {}
      }
    }

    const text = model.build(blocks);
    if (!text.trim()) throw Error('READ_NO_TEXT');
    return { text, index: mode === 'from' ? indexFromAnchor(anchor, selected) : 0 };
  }

  // ==========================================================
  // 3. Highlighter: CSS Custom Highlight + автоскролл.
  //    Читает model, ничего в ней не меняет.
  // ==========================================================
  const highlighter = {
    styleEl: null,
    lastIndex: -1,
    manualScrollAt: 0,

    noteManualScroll() { this.manualScrollAt = Date.now(); },

    clear() {
      globalThis.CSS?.highlights?.delete('chytets');
      this.styleEl?.remove();
      this.styleEl = null;
      this.lastIndex = -1;
    },

    show(i, config) {
      if (i === this.lastIndex || config.highlight === 'off' || !model.segments[i]) return;
      this.clear();
      this.lastIndex = i;

      const seg = model.segments[i];
      const rangeStart = config.highlight === 'paragraph'
        ? model.segments.find(x => x.paragraph === seg.paragraph).start : seg.start;
      const rangeEnd = config.highlight === 'paragraph'
        ? model.segments.findLast(x => x.paragraph === seg.paragraph).end : seg.end;

      const ranges = [];
      let scrollTarget;
      for (const ref of model.refs) {
        if (ref.end <= rangeStart || ref.offset >= rangeEnd) continue;
        const a = Math.max(rangeStart, ref.offset) - ref.offset + ref.start;
        const b = Math.min(rangeEnd, ref.end) - ref.offset + ref.start;
        for (const x of ref.ranges) {
          if (!x.node.isConnected || x.end <= a || x.start >= b) continue;
          try {
            const r = document.createRange();
            r.setStart(x.node, Math.max(0, a - x.start));
            r.setEnd(x.node, Math.min(x.node.length, b - x.start));
            ranges.push(r);
            scrollTarget ??= x.node.parentElement;
          } catch {}
        }
      }

      if (ranges.length && CSS.highlights && typeof Highlight !== 'undefined') {
        CSS.highlights.set('chytets', new Highlight(...ranges));
        this.styleEl = document.createElement('style');
        const alpha = Math.round(config.opacity * 255).toString(16).padStart(2, '0');
        this.styleEl.textContent =
          `::highlight(chytets){background:${config.color}${alpha};color:inherit}`;
        document.documentElement.append(this.styleEl);
      }

      // Не дёргаем страницу, если юзер только что скроллил сам.
      if (scrollTarget && config.scroll && Date.now() - this.manualScrollAt > 1800) {
        const r = scrollTarget.getBoundingClientRect();
        if (r.top < 80 || r.bottom > innerHeight - 100)
          scrollTarget.scrollIntoView({
            block: 'center',
            behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
              ? 'instant' : 'smooth',
          });
      }
    },
  };

  // ==========================================================
  // 4. Player: shadow DOM и ничего больше.
  //    Команды уходят наружу через onCommand(cmd, data),
  //    конфиг меняется через onConfig(patch).
  // ==========================================================
  const LABELS = {
    uk: ['Читець', 'Грати / пауза', 'Зупинити', 'Попереднє речення', 'Наступне речення', 'Попередній абзац', 'Наступний абзац', 'Згорнути', 'Закрити', 'Швидкість', 'Гучність', 'Налаштування', 'Експорт WAV'],
    ru: ['Читець', 'Играть / пауза', 'Стоп', 'Предыдущее предложение', 'Следующее предложение', 'Предыдущий абзац', 'Следующий абзац', 'Свернуть', 'Закрыть', 'Скорость', 'Громкость', 'Настройки', 'Экспорт WAV'],
    en: ['Chytets', 'Play / pause', 'Stop', 'Previous sentence', 'Next sentence', 'Previous paragraph', 'Next paragraph', 'Minimize', 'Close', 'Speed', 'Volume', 'Settings', 'Export WAV'],
  };
  const uiLang = config => config.ui === 'auto'
    ? (navigator.language.startsWith('ru') ? 'ru'
      : navigator.language.startsWith('uk') ? 'uk' : 'en')
    : config.ui;

  const playerCss = opacity => `
    :host{font:13px system-ui;color-scheme:dark}
    section{width:min(330px,calc(100vw - 30px));box-sizing:border-box;padding:12px;
      background:#183137;color:#f2f5f4;border:1px solid #698279;border-radius:13px;
      box-shadow:0 12px 34px #0005;opacity:${opacity}}
    section.light{background:#f9faf6;color:#19373a;border-color:#adbbb5}
    section.light header strong{color:#195256}
    section.light small{color:#4f6867}
    section.light button:not(.primary),section.light select{
      background:#e1eae4;border-color:#a9bdb5;color:#19373a}
    header{display:flex;align-items:center;gap:6px;cursor:grab;font-weight:700}
    header strong{flex:1;color:#f6c57d}
    button,select,input{font:inherit}
    button{background:#29474b;color:#fff;border:1px solid #658079;border-radius:6px;
      cursor:pointer;padding:5px;min-width:29px}
    button:hover{background:#42615e}
    button:focus-visible,input:focus-visible{outline:2px solid #f6c57d}
    button.primary{background:#eab86c;color:#182e32;font-size:18px;width:50px}
    button[disabled]{opacity:.4;cursor:default}
    nav{display:flex;gap:5px;justify-content:center;margin:8px 0}
    small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#c1d2cf}
    small.error{color:#ffb8a2;white-space:normal}
    input[type=range]{width:100%;accent-color:#eab86c;min-width:0}
    label{display:grid;grid-template-columns:76px 1fr 34px;align-items:center;gap:5px;margin-top:4px}
    select{min-width:0;background:#29474b;border:1px solid #658079;color:#fff;
      border-radius:5px;padding:4px;width:100%}
    .choices{display:grid;grid-template-columns:1fr 1.4fr;gap:6px;margin-top:7px}
    footer{display:flex;justify-content:space-between;gap:6px;margin-top:7px}
    .compact .details{display:none}`;

  const playerHtml = l => `
    <section>
      <header><strong>${l[0]}</strong>
        <button type="button" id="min" title="${l[7]}">−</button>
        <button type="button" id="close" title="${l[8]}">×</button></header>
      <small id="status">…</small>
      <nav>
        <button type="button" id="pp" title="${l[5]}">«</button>
        <button type="button" id="prev" title="${l[3]}">‹</button>
        <button type="button" id="toggle" class="primary" title="${l[1]}">▶</button>
        <button type="button" id="stop" title="${l[2]}">■</button>
        <button type="button" id="next" title="${l[4]}">›</button>
        <button type="button" id="np" title="${l[6]}">»</button>
      </nav>
      <div class="details">
        <input id="progress" aria-label="Sentence" type="range" min="0" max="0" value="0">
        <small id="pos"></small>
        <input id="audio" type="range" min="0" max="0" value="0" step=".1" aria-label="Audio position">
        <label>${l[9]} <input id="speed" type="range" min=".5" max="3" step=".1"><span id="sv"></span></label>
        <label>${l[10]} <input id="volume" type="range" min="0" max="1" step=".05">
          <button type="button" id="mute" title="Mute">♪</button></label>
        <div class="choices">
          <select aria-label="Language" id="lang"></select>
          <select aria-label="Voice" id="voice"></select>
        </div>
        <footer>
          <button type="button" id="settings">${l[11]}</button>
          <button type="button" id="export">${l[12]}</button>
        </footer>
      </div>
    </section>`;

  class Player {
    #host = null;
    #root = null;
    #compact = false;
    #hideTimer = null;
    #position = null;
    #onResize = () => this.#place();

    constructor({ onCommand, onConfig, onClose, isPlaying, getConfig }) {
      this.onCommand = onCommand;
      this.onConfig = onConfig;
      this.onClose = onClose;
      this.isPlaying = isPlaying;
      this.getConfig = getConfig;
    }

    get isOpen() { return !!this.#host?.isConnected && !this.#host.hidden; }
    $(id) { return this.#root?.getElementById(id); }

    mount(config, modelList) {
      this.dispose();
      const host = document.createElement('div');
      host.style.cssText =
        'all:initial;position:fixed;z-index:2147483647;right:20px;bottom:20px;';
      host.dataset.chytets = '';
      this.#host = host;
      this.#root = host.attachShadow({ mode: 'closed' });
      this.#root.innerHTML =
        `<style>${playerCss(config.playerOpacity)}</style>` +
        playerHtml(LABELS[uiLang(config)]);
      document.documentElement.append(host);

      const section = this.#root.querySelector('section');
      section.classList.toggle('light',
        config.theme === 'light' ||
        (config.theme === 'auto' &&
          matchMedia('(prefers-color-scheme: light)').matches));

      this.#wireControls(config, modelList, section);
      this.#wireDrag(section);
      this.#restorePosition();
    }

    hide() { this.dispose(); }

    dispose() {
      clearTimeout(this.#hideTimer);
      window.removeEventListener('resize', this.#onResize);
      this.#host?.remove();
      this.#host = this.#root = null;
      this.#compact = false;
    }

    applyAppearance(config) {
      const section = this.#root?.querySelector('section');
      if (!section) return;
      section.style.opacity = String(config.playerOpacity);
      section.classList.toggle('light',
        config.theme === 'light' ||
        (config.theme === 'auto' &&
          matchMedia('(prefers-color-scheme: light)').matches));
    }

    showError(text) {
      const el = this.$('status');
      if (!el) return;
      el.textContent = text;
      el.className = 'error';
    }

    render(s, config) {
      if (!this.isOpen) return;
      const $ = id => this.$(id);
      const warning = {
        en: 'Model slower than real time',
        ru: 'Модель медленнее реального времени',
        uk: 'Модель повільніша за реальний час',
      };
      $('status').textContent = s.error || `${s.status} · ${s.model || s.provider || 'Piper'}`;
      if (!s.error && s.metrics?.rtf > 1 && !TERMINAL.includes(s.status))
        $('status').textContent += ' · ⚠ ' + warning[uiLang(this.getConfig())];
      $('status').className = s.error ? 'error' : '';
      $('toggle').textContent = s.status === 'playing' ? '⏸' : '▶';
      $('progress').max = Math.max(0, s.total - 1);
      if (this.#root.activeElement !== $('progress')) $('progress').value = s.index;
      $('pos').textContent = s.total
        ? `${s.index + 1} / ${s.total} · ≈ ${Math.ceil((s.estimate || 0) / 60)} min`
        : '—';
      $('audio').max = s.duration || 0;
      if (this.#root.activeElement !== $('audio')) $('audio').value = s.elapsed || 0;
      $('audio').disabled = !s.duration;
      const speed = s.speed ?? config.speed;
      if (this.#root.activeElement !== $('speed')) {
        $('speed').value = speed;
        $('sv').textContent = `${speed}×`;
      }
      if (this.#root.activeElement !== $('volume')) $('volume').value = s.volume ?? config.volume;
      $('mute').textContent = s.mute ? '×' : '♪';
      const nativeVoice = ['system', 'online'].includes(s.engine);
      $('voice').hidden = nativeVoice;
      $('export').disabled = nativeVoice || !s.sessionId;
    }

    // --- внутренности ---
    #wireControls(config, modelList, section) {
      const $ = id => this.$(id);
      const cmd = (c, d) => this.onCommand(c, d);
      const addOption = (el, value, text) => {
        const o = document.createElement('option');
        o.value = value; o.textContent = text; el.append(o);
        return o;
      };

      for (const [v, t] of Object.entries(
        { auto: 'Auto', uk: 'Українська', ru: 'Русский', en: 'English' }))
        addOption($('lang'), v, t);
      $('lang').value = config.lang;

      const fillVoices = () => {
        const cur = this.getConfig();
        const lang = $('lang').value;
        $('voice').replaceChildren();
        for (const m of modelList.filter(m =>
          m.installed && (lang === 'auto' || m.lang === lang)))
          for (const [name, id] of Object.entries(m.speakers)) {
            const o = addOption($('voice'), JSON.stringify([m.lang, m.id, id]), name);
            if (m.lang === (lang === 'auto' ? cur.fallback : lang) &&
                cur.voices[m.lang] === m.id &&
                cur.speakers[m.lang] === id)
              o.selected = true;
          }
      };
      fillVoices();

      $('toggle').onclick = () => cmd('TOGGLE');
      $('stop').onclick = () => cmd('STOP');
      $('prev').onclick = () => cmd('STEP', { dir: -1 });
      $('next').onclick = () => cmd('STEP', { dir: 1 });
      $('pp').onclick = () => cmd('PARAGRAPH', { dir: -1 });
      $('np').onclick = () => cmd('PARAGRAPH', { dir: 1 });
      $('progress').onchange = () => cmd('SEEK', { index: +$('progress').value });
      $('audio').onchange = () => cmd('SEEK', { seconds: +$('audio').value });

      $('speed').oninput = () => { $('sv').textContent = `${$('speed').value}×`; };
      $('speed').onchange = () => this.onConfig({ speed: +$('speed').value });
      $('volume').onchange = () =>
        this.onConfig({ volume: +$('volume').value, mute: false });
      $('mute').onclick = () => this.onConfig({ mute: !this.getConfig().mute });
      $('lang').onchange = () => {
        const lang = $('lang').value;
        this.onConfig({ lang });
        fillVoices();
      };
      $('voice').onchange = () => {
        const cur = this.getConfig();
        const [lang, id, speaker] = JSON.parse($('voice').value);
        this.onConfig({
          voices: { ...cur.voices, [lang]: id },
          speakers: { ...cur.speakers, [lang]: speaker },
          fallback: lang,
        });
      };

      $('min').onclick = () => {
        this.#compact = !this.#compact;
        section.classList.toggle('compact', this.#compact);
        $('min').textContent = this.#compact ? '+' : '−';
      };
      $('close').onclick = () => { this.hide(); this.onClose(); };
      $('settings').onclick = () => cmd('OPEN_OPTIONS');
      $('export').onclick = () => cmd('OPEN_EXPORT');

      // Авто-сворачивание: только пока играет и юзер ушёл мышью.
      this.#host.addEventListener('pointerleave', () => {
        clearTimeout(this.#hideTimer);
        this.#hideTimer = setTimeout(() => {
          if (guard.alive() && !this.#compact && this.isPlaying())
            section.classList.add('compact');
        }, 8000);
      });
      this.#host.addEventListener('pointerenter', () => {
        clearTimeout(this.#hideTimer);
        if (!this.#compact) section.classList.remove('compact');
      });
    }

    #place() {
      if (!this.#position || !this.#host?.isConnected) return;
      const [x, y] = this.#position;
      this.#host.style.right = this.#host.style.bottom = 'auto';
      this.#host.style.left =
        Math.max(4, Math.min(innerWidth - this.#host.offsetWidth - 4, x)) + 'px';
      this.#host.style.top =
        Math.max(4, Math.min(innerHeight - this.#host.offsetHeight - 4, y)) + 'px';
    }

    #restorePosition() {
      void guard.call(api => api.storage.local.get('playerPosition'))
        .then(x => {
          if (guard.alive() && this.#host?.isConnected &&
              x.playerPosition?.length === 2) {
            this.#position = x.playerPosition;
            this.#place();
          }
        }).catch(() => {});
    }

    #wireDrag(section) {
      const header = this.#root.querySelector('header');
      let drag = null;
      header.onpointerdown = e => {
        if (e.target.tagName === 'BUTTON') return;
        const r = this.#host.getBoundingClientRect();
        drag = [e.clientX - r.left, e.clientY - r.top];
        header.setPointerCapture(e.pointerId);
      };
      header.onpointermove = e => {
        if (!drag) return;
        this.#position = [e.clientX - drag[0], e.clientY - drag[1]];
        this.#place();
      };
      header.onpointerup = () => {
        if (drag && this.#position)
          void guard.call(api =>
            api.storage.local.set({ playerPosition: this.#position })).catch(() => {});
        drag = null;
      };
      header.onpointercancel = () => { drag = null; };
      window.addEventListener('resize', this.#onResize);
    }
  }

  // ==========================================================
  // 5. Контроллер: сессия, состояние, роутинг сообщений.
  //    Единственное место, где всё сходится.
  // ==========================================================
  let config = settings({});
  let modelList = [];
  let boundSession = null;
  let state = null;
  let playerClosed = true;

  async function send(cmd, data = {}) {
    const r = await guard.call(api =>
      api.runtime.sendMessage(message('bg', cmd, { ...data, sessionId: boundSession })));
    if (!r?.ok) throw Error(r?.error || 'Command failed');
    return r;
  }

  const player = new Player({
    onCommand: (cmd, data) => void send(cmd, data).catch(e => {
      if (guard.alive()) player.showError(e.message);
    }),
    onConfig: patch => {
      config = { ...config, ...patch };
      void send('CONFIG', { config }).catch(e => {
        if (guard.alive()) player.showError(e.message);
      });
    },
    onClose: () => { playerClosed = true; },
    isPlaying: () => state?.status === 'playing',
    getConfig: () => config,
  });

  function reset() {
    highlighter.clear();
    model.clear();
    boundSession = null;
    state = null;
    playerClosed = true;
    player.hide();
  }

  function onState(s) {
    if (!s || s.sessionId !== boundSession || !guard.alive()) return;
    state = s;
    if (TERMINAL.includes(s.status)) highlighter.clear();
    else highlighter.show(s.index, config);

    if (['stopped', 'idle'].includes(s.status)) {
      player.hide();
      playerClosed = true;
      return;
    }
    // State notifications are passive: only DISPLAY can create a player.
    if (playerClosed || !player.isOpen) return;
    player.render(s, config);
  }

  function onDisplay(m) {
    if (!m.state?.sessionId) return; // No empty unsolicited player.
    if (boundSession !== m.state.sessionId) {
      model.clear();
      highlighter.clear();
      boundSession = m.state.sessionId;
    }
    config = settings(m.config);
    modelList = m.models || modelList;
    playerClosed = false;
    player.mount(config, modelList);
    onState(m.state);
  }

  function onMessage(m, sender, reply) {
    if (!guard.alive()) return;
    try {
      if (sender.id !== chrome.runtime.id || m?.v !== 1) return;
      switch (m.action) {
        case 'EXTRACT':
          reset();
          config = settings(m.config);
          reply(extract(m.mode));
          break;
        case 'BIND':
          boundSession = m.sessionId;
          config = settings(m.config);
          state = null;
          reply({ ok: true });
          break;
        case 'DISPLAY': onDisplay(m); reply({ ok: true }); break;
        case 'STATE':   onState(m.state); reply({ ok: true }); break;
        case 'RESET':   reset(); reply({ ok: true }); break;
      }
    } catch (e) {
      if (guard.alive()) reply({ error: e.message });
    }
  }

  function onStorage(changes, area) {
    if (!guard.alive() || area !== 'local' || !changes.config) return;
    config = settings(changes.config.newValue);
    player.applyAppearance(config);
    highlighter.clear();
    if (boundSession && state && !TERMINAL.includes(state.status))
      highlighter.show(state.index, config);
  }

  // ==========================================================
  // 6. Жизненный цикл
  // ==========================================================
  const onManualScroll = () => highlighter.noteManualScroll();
  const onPageHide = () => guard.invalidate();

  function dispose() {
    highlighter.clear();
    player.dispose();
    model.clear();
    boundSession = null;
    playerClosed = true;
    window.removeEventListener('wheel', onManualScroll);
    window.removeEventListener('touchmove', onManualScroll);
    window.removeEventListener('pagehide', onPageHide);
    try {
      chrome.storage.onChanged.removeListener(onStorage);
      chrome.runtime.onMessage.removeListener(onMessage);
    } catch {}
    // Permit a fresh explicit injection after navigation or bfcache restore.
    delete globalThis.__chytets;
  }

  window.addEventListener('wheel', onManualScroll, { passive: true });
  window.addEventListener('touchmove', onManualScroll, { passive: true });
  window.addEventListener('pagehide', onPageHide, { once: true });

  void guard.call(api => {
    api.storage.onChanged.addListener(onStorage);
    if (location.protocol === 'chrome-extension:') {
      // Extension tabs receive runtime messages, not content-script messages.
      void api.tabs.getCurrent().then(tab => {
        if (!tab || !guard.alive()) return;
        api.runtime.onMessage.addListener((m, sender, reply) => {
          if (m?.readerTab === tab.id && !sender.tab) onMessage(m, sender, reply);
        });
      });
    } else {
      api.runtime.onMessage.addListener(onMessage);
    }
    return api.storage.local.get('config');
  }).then(x => { if (guard.alive()) config = settings(x.config); }).catch(() => {});
}

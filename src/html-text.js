const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'source', 'track', 'wbr',
]);

const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title']);

const SKIP_TAGS = new Set([
  'script', 'style', 'nav', 'aside', 'footer', 'noscript',
  'iframe', 'object', 'head', 'template', 'svg', 'canvas',
]);

const LINE_BREAK_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'li', 'br', 'div', 'td']);

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  iexcl: '\u00a1', cent: '\u00a2', pound: '\u00a3', curren: '\u00a4',
  yen: '\u00a5', brvbar: '\u00a6', sect: '\u00a7', uml: '\u00a8',
  copy: '\u00a9', ordf: '\u00aa', laquo: '\u00ab', not: '\u00ac',
  shy: '\u00ad', reg: '\u00ae', macr: '\u00af', deg: '\u00b0',
  plusmn: '\u00b1', sup2: '\u00b2', sup3: '\u00b3', acute: '\u00b4',
  micro: '\u00b5', para: '\u00b6', middot: '\u00b7', cedil: '\u00b8',
  sup1: '\u00b9', ordm: '\u00ba', raquo: '\u00bb', frac14: '\u00bc',
  frac12: '\u00bd', frac34: '\u00be', iquest: '\u00bf', Agrave: '\u00c0',
  Aacute: '\u00c1', Acirc: '\u00c2', Atilde: '\u00c3', Auml: '\u00c4',
  Aring: '\u00c5', AElig: '\u00c6', Ccedil: '\u00c7', Egrave: '\u00c8',
  Eacute: '\u00c9', Ecirc: '\u00ca', Euml: '\u00cb', Igrave: '\u00cc',
  Iacute: '\u00cd', Icirc: '\u00ce', Iuml: '\u00cf', ETH: '\u00d0',
  Ntilde: '\u00d1', Ograve: '\u00d2', Oacute: '\u00d3', Ocirc: '\u00d4',
  Otilde: '\u00d5', Ouml: '\u00d6', times: '\u00d7', Oslash: '\u00d8',
  Ugrave: '\u00d9', Uacute: '\u00da', Ucirc: '\u00db', Uuml: '\u00dc',
  Yacute: '\u00dd', THORN: '\u00de', szlig: '\u00df', agrave: '\u00e0',
  aacute: '\u00e1', acirc: '\u00e2', atilde: '\u00e3', auml: '\u00e4',
  aring: '\u00e5', aelig: '\u00e6', ccedil: '\u00e7', egrave: '\u00e8',
  eacute: '\u00e9', ecirc: '\u00ea', euml: '\u00eb', igrave: '\u00ec',
  iacute: '\u00ed', icirc: '\u00ee', iuml: '\u00ef', eth: '\u00f0',
  ntilde: '\u00f1', ograve: '\u00f2', oacute: '\u00f3', ocirc: '\u00f4',
  otilde: '\u00f5', ouml: '\u00f6', divide: '\u00f7', oslash: '\u00f8',
  ugrave: '\u00f9', uacute: '\u00fa', ucirc: '\u00fb', uuml: '\u00fc',
  yacute: '\u00fd', thorn: '\u00fe', yuml: '\u00ff',
  OElig: '\u0152', oelig: '\u0153', Scaron: '\u0160', scaron: '\u0161',
  Yuml: '\u0178', fnof: '\u0192', circ: '\u02c6', tilde: '\u02dc',
  ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwnj: '\u200c',
  zwj: '\u200d', lrm: '\u200e', rlm: '\u200f', ndash: '\u2013',
  mdash: '\u2014', lsquo: '\u2018', rsquo: '\u2019', sbquo: '\u201a',
  ldquo: '\u201c', rdquo: '\u201d', bdquo: '\u201e', dagger: '\u2020',
  Dagger: '\u2021', bull: '\u2022', hellip: '\u2026', permil: '\u2030',
  prime: '\u2032', Prime: '\u2033', lsaquo: '\u2039', rsaquo: '\u203a',
  euro: '\u20ac', trade: '\u2122',
};

function isSpace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

function isNameStart(ch) {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z');
}

function isNameChar(ch) {
  return isNameStart(ch) || (ch >= '0' && ch <= '9') || ch === '-' || ch === ':';
}

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]+);/g, (full, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return full;
      if (code >= 0xd800 && code <= 0xdfff) return '\ufffd';
      return String.fromCodePoint(code);
    }

    return NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()] ?? full;
  });
}

function skipUntil(markup, start, token) {
  const end = markup.indexOf(token, start);
  return end < 0 ? markup.length : end + token.length;
}

function skipUntilTagEnd(markup, start) {
  const end = markup.indexOf('>', start);
  return end < 0 ? markup.length : end + 1;
}

function skipRawText(markup, start, name) {
  const lower = markup.toLowerCase();
  const needle = '</' + name;
  let i = start;

  while (i < markup.length) {
    const at = lower.indexOf(needle, i);
    if (at < 0) return markup.length;

    const after = at + needle.length;
    const ch = markup[after];
    if (ch === '>' || ch === '/' || isSpace(ch)) return skipUntilTagEnd(markup, after);

    i = at + 2;
  }

  return markup.length;
}

function readTag(markup, start) {
  let i = start + 1;
  if (i >= markup.length) return null;

  const closing = markup[i] === '/';
  if (closing) i += 1;
  if (!isNameStart(markup[i])) return null;

  const nameStart = i;
  i += 1;
  while (i < markup.length && isNameChar(markup[i])) i += 1;
  const name = markup.slice(nameStart, i).toLowerCase();

  let hidden = false;
  let selfClosing = false;

  while (i < markup.length) {
    while (i < markup.length && isSpace(markup[i])) i += 1;
    if (i >= markup.length) return { name, closing, selfClosing: true, hidden, next: markup.length };

    if (markup[i] === '>') {
      return { name, closing, selfClosing, hidden, next: i + 1 };
    }

    if (markup[i] === '/' && markup[i + 1] === '>') {
      return { name, closing, selfClosing: true, hidden, next: i + 2 };
    }

    const attrStart = i;
    while (i < markup.length && !isSpace(markup[i]) && markup[i] !== '=' && markup[i] !== '>' && markup[i] !== '/') {
      i += 1;
    }
    const attr = markup.slice(attrStart, i).toLowerCase();
    if (attr === 'hidden') hidden = true;

    while (i < markup.length && isSpace(markup[i])) i += 1;
    if (markup[i] !== '=') continue;

    i += 1;
    while (i < markup.length && isSpace(markup[i])) i += 1;
    const quote = markup[i];
    if (quote === '"' || quote === "'") {
      i = skipUntil(markup, i + 1, quote);
      continue;
    }

    while (i < markup.length && !isSpace(markup[i]) && markup[i] !== '>') i += 1;
  }

  return { name, closing, selfClosing: true, hidden, next: markup.length };
}

function walkHtml(markup, handlers) {
  let i = 0;
  const skip = [];

  while (i < markup.length) {
    if (markup.startsWith('<!--', i)) {
      i = skipUntil(markup, i + 4, '-->');
      continue;
    }

    if (markup[i] !== '<') {
      const next = markup.indexOf('<', i);
      const end = next < 0 ? markup.length : next;
      if (!skip.length) handlers.onText(decodeEntities(markup.slice(i, end)));
      i = end;
      continue;
    }

    if (markup[i + 1] === '!' || markup[i + 1] === '?') {
      i = skipUntilTagEnd(markup, i + 2);
      continue;
    }

    const tag = readTag(markup, i);
    if (!tag) {
      if (!skip.length) handlers.onText('<');
      i += 1;
      continue;
    }

    i = tag.next;

    if (tag.closing) {
      if (skip.at(-1) === tag.name) skip.pop();
      else if (!skip.length) handlers.onClose(tag.name);
      continue;
    }

    const skipThis = SKIP_TAGS.has(tag.name) || tag.hidden;
    if (skipThis) {
      handlers.onSkip?.(tag.name);
      if (!VOID_TAGS.has(tag.name) && !tag.selfClosing) {
        if (RAW_TEXT_TAGS.has(tag.name)) i = skipRawText(markup, i, tag.name);
        else skip.push(tag.name);
      }
      continue;
    }

    if (RAW_TEXT_TAGS.has(tag.name) && !tag.selfClosing) {
      const closeAt = skipRawText(markup, i, tag.name);
      const raw = markup.slice(i, closeAt).replace(new RegExp('</' + tag.name + '[^>]*>$', 'i'), '');
      if (!skip.length) {
        handlers.onOpen(tag.name);
        handlers.onText(decodeEntities(raw));
        handlers.onClose(tag.name);
      }
      i = closeAt;
      continue;
    }

    if (!skip.length) handlers.onOpen(tag.name);
    if ((VOID_TAGS.has(tag.name) || tag.selfClosing) && !skip.length) handlers.onClose(tag.name);
  }
}

export function htmlToPlainText(markup) {
  let text = '';

  walkHtml(String(markup ?? ''), {
    onOpen() {},
    onClose(name) {
      if (LINE_BREAK_TAGS.has(name)) text += '\n';
    },
    onText(chunk) {
      text += chunk;
    },
  });

  return text;
}

export function htmlLeafTexts(markup, selector) {
  const blocks = new Set(
    String(selector)
      .split(',')
      .map(part => part.trim().toLowerCase())
      .filter(Boolean),
  );
  const found = [];
  const stack = [];

  walkHtml(String(markup ?? ''), {
    onOpen(name) {
      if (blocks.has(name)) stack.push({ name, text: '', nested: false });
    },
    onClose(name) {
      if (!blocks.has(name)) return;

      while (stack.length) {
        const node = stack.pop();
        if (stack.length) stack.at(-1).nested = true;
        if (!node.nested && node.text.trim()) found.push(node.text);
        if (node.name === name) break;
      }
    },
    onText(chunk) {
      if (stack.length) stack.at(-1).text += chunk;
    },
  });

  return found;
}

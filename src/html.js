// Tiny regex-based HTML helpers. Good enough for reading small-business homepages;
// not a full parser (no dependency needed).

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', ndash: '–',
  mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: '·', bull: '•', commat: '@',
  period: '.', lowbar: '_', hyphen: '-', dash: '-',
};

export function decodeEntities(s) {
  if (!s || !s.includes('&')) return s || '';
  return s.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);?/g, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return String.fromCodePoint(code);
      } catch {
        return m;
      }
    }
    const v = NAMED_ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

export function parseAttrs(str = '') {
  const attrs = {};
  const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m;
  while ((m = re.exec(str))) {
    const name = m[1].toLowerCase();
    if (!(name in attrs)) attrs[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

export function stripComments(html) {
  return html.replace(/<!--[\s\S]*?-->/g, ' ');
}

/** All <a> tags: { href, text, attrs } */
export function findLinks(html) {
  const out = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = parseAttrs(m[1]);
    out.push({ href: (attrs.href || '').trim(), text: tagsToText(m[2]), attrs });
  }
  return out;
}

/** All opening tags with a given name: [{ attrs }] */
export function findTags(html, tagName) {
  const out = [];
  const re = new RegExp(`<${tagName}\\b([^>]*)>`, 'gi');
  let m;
  while ((m = re.exec(html))) out.push({ attrs: parseAttrs(m[1]) });
  return out;
}

export function metaContent(html, name) {
  for (const { attrs } of findTags(html, 'meta')) {
    if ((attrs.name || attrs.property || '').toLowerCase() === name) return attrs.content || '';
  }
  return '';
}

export function titleOf(html) {
  const m = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  return m ? tagsToText(m[1]) : '';
}

/** Parsed JSON-LD blocks (objects flattened out of arrays and @graph). */
export function jsonLd(html) {
  const out = [];
  const re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    try {
      const data = JSON.parse(m[1].trim());
      const stack = [data];
      while (stack.length) {
        const item = stack.pop();
        if (Array.isArray(item)) stack.push(...item);
        else if (item && typeof item === 'object') {
          out.push(item);
          if (Array.isArray(item['@graph'])) stack.push(...item['@graph']);
        }
      }
    } catch {
      // broken JSON-LD is common; ignore
    }
  }
  return out;
}

function tagsToText(fragment) {
  return decodeEntities(fragment.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** Human-visible text: no scripts/styles/comments, block tags become line breaks. */
export function visibleText(html) {
  let s = stripComments(html);
  s = s.replace(/<(script|style|noscript|svg|template|iframe|head)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/?(p|div|section|article|header|footer|li|ul|ol|h[1-6]|tr|td|th|table|nav|main|aside|address|span)\b[^>]*>/gi, (t) =>
    /^<\/?span/i.test(t) ? ' ' : '\n',
  );
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s
    .split('\n')
    .map((l) => l.replace(/[ \t \r\f\v]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** Inner HTML of the last <footer> element (if any). */
export function footerHtml(html) {
  const all = [...html.matchAll(/<footer\b[^>]*>([\s\S]*?)<\/footer\s*>/gi)];
  return all.length ? all.at(-1)[1] : '';
}

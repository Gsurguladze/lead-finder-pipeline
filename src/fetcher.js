// Polite website fetching: clear User-Agent, timeout, size cap, 1 request/second per site,
// robots.txt respected, no retries (one http:// fallback only when https is broken).
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from './config.js';
import { registrableDomain } from './domain.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ robots.txt

/** Parses robots.txt into rules that apply to our bot: [{ allow: bool, path }] */
export function parseRobots(text, agentToken = 'leadfinderdemo') {
  const groups = [];
  let current = null;
  let lastWasAgent = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const field = m[1].toLowerCase();
    const value = m[2].trim();
    if (field === 'user-agent') {
      if (!lastWasAgent || !current) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (!current) continue;
      if (field === 'disallow' || field === 'allow') current.rules.push({ allow: field === 'allow', path: value });
    }
  }
  const specific = groups.filter((g) => g.agents.some((a) => a !== '*' && agentToken.includes(a)));
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes('*'));
  return chosen.flatMap((g) => g.rules).filter((r) => r.path !== '' || !r.allow);
}

export function robotsAllows(rules, urlPath) {
  let best = null;
  for (const r of rules) {
    if (r.path === '') continue; // "Disallow:" (empty) = allow all
    const re = new RegExp(
      '^' +
        r.path
          .replace(/[.+?^${}()|[\]\\]/g, (c) => (c === '$' ? '$' : `\\${c}`))
          .replace(/\*/g, '.*')
          .replace(/\\\$$/, '$'),
    );
    if (re.test(urlPath) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) {
      best = r;
    }
  }
  return best ? best.allow : true;
}

// ------------------------------------------------------------------ live fetcher

function charsetOf(contentType) {
  const m = /charset=([^;]+)/i.exec(contentType || '');
  const cs = (m ? m[1] : 'utf-8').trim().replace(/["']/g, '').toLowerCase();
  try {
    new TextDecoder(cs);
    return cs;
  } catch {
    return 'utf-8';
  }
}

async function readLimited(res, maxBytes) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  reader.cancel().catch(() => {});
  const buf = Buffer.concat(chunks.map((c) => Buffer.from(c))).subarray(0, maxBytes);
  return new TextDecoder(charsetOf(res.headers.get('content-type'))).decode(buf);
}

function errorCode(err) {
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'TIMEOUT';
  return err?.cause?.code || err?.code || err?.cause?.message || err?.message || 'FETCH_ERROR';
}

const TLS_ERROR = /CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|EPROTO|HOSTNAME|ALTNAME/i;

/**
 * Returns { fetchPage(url) } -> { ok, status, finalUrl, contentType, headers, body, error, note }
 */
export function createLiveFetcher(options = {}) {
  const opts = {
    userAgent: CONFIG.userAgent,
    timeoutMs: CONFIG.fetchTimeoutMs,
    maxBytes: CONFIG.maxPageBytes,
    perDomainDelayMs: CONFIG.perDomainDelayMs,
    respectRobots: CONFIG.respectRobotsTxt,
    fetchImpl: fetch,
    ...options,
  };
  const queues = new Map(); // site -> promise of the previous request's start
  const lastStart = new Map();
  const robotsCache = new Map();
  let requestCount = 0;

  // Requests to the same site queue up and start at least perDomainDelayMs apart.
  function waitTurn(host) {
    const key = registrableDomain(host) || host;
    const turn = (queues.get(key) ?? Promise.resolve()).then(async () => {
      const wait = (lastStart.get(key) ?? 0) + opts.perDomainDelayMs - Date.now();
      if (wait > 0) await sleep(wait);
      lastStart.set(key, Date.now());
    });
    queues.set(key, turn);
    return turn;
  }

  async function rawGet(url, accept = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5') {
    const host = new URL(url).hostname;
    await waitTurn(host);
    requestCount++;
    try {
      const res = await opts.fetchImpl(url, {
        headers: { 'User-Agent': opts.userAgent, Accept: accept, 'Accept-Language': 'en-US,en;q=0.8' },
        redirect: 'follow',
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      const contentType = res.headers.get('content-type') || '';
      const headers = Object.fromEntries(
        ['server', 'x-powered-by', 'x-wix-request-id', 'x-generator'].map((h) => [h, res.headers.get(h)]).filter(([, v]) => v),
      );
      const isText = /text|html|xml|json|plain/i.test(contentType) || !contentType;
      const body = isText ? await readLimited(res, opts.maxBytes) : (res.body?.cancel().catch(() => {}), '');
      return { ok: res.ok, status: res.status, finalUrl: res.url || url, contentType, headers, body, error: '' };
    } catch (err) {
      return { ok: false, status: 0, finalUrl: url, contentType: '', headers: {}, body: '', error: errorCode(err) };
    }
  }

  async function robotsRules(origin) {
    if (!opts.respectRobots) return [];
    if (!robotsCache.has(origin)) {
      robotsCache.set(
        origin,
        (async () => {
          const r = await rawGet(`${origin}/robots.txt`, 'text/plain,*/*;q=0.5');
          return r.ok && !/html/i.test(r.contentType) ? parseRobots(r.body) : [];
        })(),
      );
    }
    return robotsCache.get(origin);
  }

  async function fetchPage(url) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return { ok: false, status: 0, finalUrl: url, body: '', headers: {}, error: 'BAD_URL' };
    }
    const rules = await robotsRules(u.origin);
    if (!robotsAllows(rules, u.pathname + u.search)) {
      return { ok: false, status: 0, finalUrl: url, body: '', headers: {}, error: 'ROBOTS_DISALLOWED' };
    }
    const first = await rawGet(url);
    if (first.ok || first.status || u.protocol !== 'https:' || !TLS_ERROR.test(first.error)) return first;
    // https is broken (bad/expired certificate): one fallback to http://
    const httpUrl = url.replace(/^https:/i, 'http:');
    const second = await rawGet(httpUrl);
    return { ...second, note: `https broken (${first.error})` };
  }

  return {
    fetchPage,
    get requestCount() {
      return requestCount;
    },
  };
}

// ------------------------------------------------------------------ fixture fetcher

/**
 * Serves saved HTML from fixtures/sites/<host>/<page>.html. No network.
 * "/" -> index.html, "/contact-us/" -> contact-us.html. Unknown pages -> 404.
 */
export function createFixtureFetcher(sitesDir) {
  let requestCount = 0;
  return {
    get requestCount() {
      return requestCount;
    },
    async fetchPage(url) {
      requestCount++;
      let u;
      try {
        u = new URL(url);
      } catch {
        return { ok: false, status: 0, finalUrl: url, body: '', headers: {}, error: 'BAD_URL' };
      }
      const host = u.hostname.replace(/^www\./, '');
      const name = u.pathname.replace(/^\/+|\/+$/g, '').replace(/\//g, '_') || 'index';
      const file = path.join(sitesDir, host, `${name}.html`);
      const down = path.join(sitesDir, host, 'DOWN');
      if (!fs.existsSync(path.join(sitesDir, host)) || fs.existsSync(down)) {
        return { ok: false, status: 0, finalUrl: url, body: '', headers: {}, error: 'ENOTFOUND' };
      }
      if (!fs.existsSync(file)) return { ok: false, status: 404, finalUrl: url, body: '', headers: {}, error: '' };
      return {
        ok: true,
        status: 200,
        finalUrl: url,
        contentType: 'text/html; charset=utf-8',
        headers: {},
        body: fs.readFileSync(file, 'utf8'),
        error: '',
      };
    },
  };
}

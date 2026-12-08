// PageSpeed Insights API v5 (mobile). Works without a key at low volume; a free key raises the quota.
import { CONFIG } from './config.js';

const ENDPOINT = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';

/** { score: 0–100 | null, lcpSeconds: number | null } from a PSI v5 response. */
export function parsePageSpeed(json) {
  const lh = json?.lighthouseResult;
  const perf = lh?.categories?.performance?.score;
  const lcpMs = lh?.audits?.['largest-contentful-paint']?.numericValue;
  return {
    score: typeof perf === 'number' ? Math.round(perf * 100) : null,
    lcpSeconds: typeof lcpMs === 'number' ? Math.round(lcpMs / 100) / 10 : null,
  };
}

/**
 * Live client. After a quota error (429) it switches itself off for the rest of the run
 * instead of hammering the API.
 */
export function createPageSpeedClient({ apiKey = '', fetchImpl = fetch, timeoutMs = CONFIG.pagespeed.timeoutMs } = {}) {
  let disabledReason = '';
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    get disabledReason() {
      return disabledReason;
    },
    async run(url) {
      if (disabledReason) return { score: null, lcpSeconds: null, error: disabledReason };
      const params = new URLSearchParams({ url, strategy: CONFIG.pagespeed.strategy, category: 'performance' });
      if (apiKey) params.set('key', apiKey);
      calls++;
      try {
        const res = await fetchImpl(`${ENDPOINT}?${params}`, { signal: AbortSignal.timeout(timeoutMs) });
        const json = await res.json().catch(() => ({}));
        if (res.status === 429) {
          disabledReason = apiKey
            ? 'PageSpeed quota reached'
            : 'PageSpeed keyless quota reached (add PAGESPEED_API_KEY to .env)';
          return { score: null, lcpSeconds: null, error: disabledReason };
        }
        if (!res.ok) {
          const msg = (json?.error?.message || res.statusText || '').split('\n')[0].slice(0, 120);
          if (res.status === 400 && /API key|API_KEY/i.test(msg)) disabledReason = `PageSpeed key rejected: ${msg}`;
          return { score: null, lcpSeconds: null, error: `PageSpeed ${res.status}: ${msg}` };
        }
        return { ...parsePageSpeed(json), error: '' };
      } catch (err) {
        const code = err?.name === 'TimeoutError' ? 'timeout' : err?.cause?.code || err?.message;
        return { score: null, lcpSeconds: null, error: `PageSpeed ${code}` };
      }
    },
  };
}

/** Fixture client: { "<host>": { "score": 31, "lcpSeconds": 7.4 } } */
export function createFixturePageSpeedClient(map) {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    disabledReason: '',
    async run(url) {
      calls++;
      const host = new URL(url).hostname.replace(/^www\./, '');
      const hit = map[host];
      return hit ? { score: hit.score, lcpSeconds: hit.lcpSeconds, error: '' } : { score: null, lcpSeconds: null, error: 'no fixture' };
    },
  };
}

/** Used with --no-pagespeed. */
export const DISABLED_PAGESPEED = {
  calls: 0,
  disabledReason: 'PageSpeed skipped (--no-pagespeed)',
  async run() {
    return { score: null, lcpSeconds: null, error: 'skipped' };
  },
};

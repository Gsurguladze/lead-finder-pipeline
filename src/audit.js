// AUDIT: visit the business's homepage once and run Google PageSpeed on it.
// Only technical signals are read (speed, HTTPS, mobile layout, tap-to-call, footer year, builder,
// online booking). No email addresses or personal names are collected.
import { analyzePage } from './extract.js';

const BLOCKED_STATUSES = new Set([401, 403, 406, 429]);

function blankAudit() {
  return {
    website_final: '',
    site_down: false,
    has_https: null,
    has_tap_to_call: null,
    has_viewport_meta: null,
    copyright_year: '',
    platform: '',
    generator: '',
    has_online_booking: null,
    booking_provider: '',
    pagespeed_mobile_score: '',
    mobile_load_seconds: '',
    notes: [],
  };
}

function describeFailure(res) {
  if (res.error === 'ROBOTS_DISALLOWED') return { down: false, note: 'robots.txt asks bots not to visit, site skipped' };
  if (BLOCKED_STATUSES.has(res.status)) return { down: false, note: `site blocked our check (HTTP ${res.status})` };
  if (res.status) return { down: true, note: `homepage returned HTTP ${res.status}` };
  return { down: true, note: `homepage failed (${res.error})` };
}

/**
 * @param biz  normalized place (needs .website)
 * @param deps { fetcher, pagespeed, currentYear }
 */
export async function auditWebsite(biz, { fetcher, pagespeed, currentYear = new Date().getFullYear() }) {
  const out = blankAudit();
  const home = await fetcher.fetchPage(biz.website);
  if (home.note) out.notes.push(home.note);
  if (!home.ok || !home.body) {
    const { down, note } = describeFailure(home);
    out.site_down = down;
    out.notes.push(note);
    if (down) {
      if (/CERT|SSL|TLS/i.test(home.error)) out.has_https = false;
      return out;
    }
    // Blocked (403 / robots): the page can't be read, but the site is up. PageSpeed runs from
    // Google's servers, so it usually still works.
    out.website_final = home.finalUrl || biz.website;
    out.has_https = /^https:/i.test(out.website_final);
    await addPageSpeed(out, pagespeed);
    return out;
  }

  const finalUrl = home.finalUrl || biz.website;
  out.website_final = finalUrl;
  out.has_https = /^https:/i.test(finalUrl);
  const info = analyzePage(home.body, { headers: home.headers, currentYear });
  out.has_tap_to_call = info.hasTapToCall;
  out.has_viewport_meta = info.hasViewport;
  out.copyright_year = info.copyrightYear;
  out.platform = info.platform;
  out.generator = info.generator;
  out.has_online_booking = info.booking.has;
  out.booking_provider = info.booking.provider;

  await addPageSpeed(out, pagespeed);
  return out;
}

async function addPageSpeed(out, pagespeed) {
  const psi = await pagespeed.run(out.website_final);
  if (psi.score !== null) out.pagespeed_mobile_score = psi.score;
  if (psi.lcpSeconds !== null) out.mobile_load_seconds = psi.lcpSeconds;
  if (psi.error && psi.error !== 'skipped') out.notes.push(psi.error);
}

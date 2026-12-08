// SCORE: 0–100 with a readable breakdown. Weights live in config.js (SCORING).
import { CONFIG, PROBLEM_PRIORITY, SCORING } from './config.js';

function tier(value, tiers, key) {
  for (const t of tiers) {
    if (key === 'below' ? value < t.below : value >= t[key]) return t.points;
  }
  return 0;
}

const num = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

/**
 * @param lead object with the export fields (booleans may be null = unknown)
 * @returns {{score, breakdown, parts, problems, weakPoints, healthPoints, weakSite, healthy}}
 */
export function scoreLead(lead, { weights = SCORING, currentYear = new Date().getFullYear() } = {}) {
  const parts = [];
  const problems = [];
  const add = (group, label, points) => {
    if (points) parts.push({ group, label, points });
    return points;
  };

  // ---------------- weak website
  const psi = num(lead.pagespeed_mobile_score);
  const lcp = num(lead.mobile_load_seconds);
  let speedPoints = 0;
  if (psi !== null) speedPoints += add('site', `PageSpeed ${psi}`, tier(psi, weights.pagespeed, 'below'));
  if (lcp !== null) speedPoints += add('site', `loads in ${lcp}s`, tier(lcp, weights.lcpSeconds, 'atLeast'));
  if (speedPoints) {
    const phrase =
      lcp !== null
        ? `takes ${lcp}s to load on phones${psi !== null ? ` (Google PageSpeed ${psi}/100)` : ''}`
        : `Google PageSpeed mobile score ${psi}/100`;
    problems.push({ code: 'slow_mobile', phrase, points: speedPoints });
  }
  if (lead.site_down) {
    const p = add('site', 'site did not load', weights.siteDown ?? 12);
    problems.push({ code: 'site_down', phrase: 'website did not load when we checked', points: p });
  }
  if (lead.has_viewport_meta === false) {
    const p = add('site', 'no mobile viewport', weights.noViewport);
    problems.push({ code: 'not_mobile_friendly', phrase: 'not set up for phones (no mobile layout)', points: p });
  }
  if (lead.has_https === false) {
    const p = add('site', 'no HTTPS', weights.noHttps);
    problems.push({ code: 'no_https', phrase: 'browsers mark it "Not secure" (no HTTPS)', points: p });
  }
  if (lead.has_tap_to_call === false) {
    const p = add('site', 'no tap-to-call', weights.noTapToCall);
    problems.push({ code: 'no_tap_to_call', phrase: "phone number isn't tap-to-call on mobile", points: p });
  }
  const year = num(lead.copyright_year);
  if (year) {
    const p = add('site', `© ${year}`, tier(currentYear - year, weights.copyrightAge, 'yearsOld'));
    if (p) problems.push({ code: 'dated_footer', phrase: `footer still says © ${year}`, points: p });
  }
  if (lead.has_online_booking === false) {
    const p = add('site', 'no online booking', weights.noOnlineBooking);
    problems.push({ code: 'no_online_booking', phrase: 'no way to book online', points: p });
  }
  if (lead.platform && weights.diyBuilder.platforms.includes(lead.platform)) {
    const p = add('site', `built on ${lead.platform}`, weights.diyBuilder.points);
    problems.push({ code: 'diy_builder', phrase: `built on ${lead.platform}`, points: p });
  }
  const weakPoints = parts.filter((p) => p.group === 'site').reduce((s, p) => s + p.points, 0);

  // ---------------- healthy business
  const rating = num(lead.rating);
  const reviews = num(lead.review_count);
  if (rating !== null) add('business', `rating ${rating}`, tier(rating, weights.rating, 'atLeast'));
  if (reviews !== null) add('business', `${reviews} reviews`, tier(reviews, weights.reviews, 'atLeast'));
  if (lead.business_status === 'OPERATIONAL') add('business', 'operational', weights.operational);
  const healthPoints = parts.filter((p) => p.group === 'business').reduce((s, p) => s + p.points, 0);


  const score = Math.max(0, Math.min(100, weakPoints + healthPoints));
  const breakdown = parts.length
    ? `${parts.map((p) => `${p.label} +${p.points}`).join(' | ')} = ${score}`
    : `= ${score}`;

  const order = (c) => {
    const i = PROBLEM_PRIORITY.indexOf(c);
    return i === -1 ? 999 : i;
  };
  problems.sort((a, b) => b.points - a.points || order(a.code) - order(b.code));

  const healthy =
    lead.business_status === 'OPERATIONAL' &&
    rating !== null &&
    rating >= CONFIG.healthy.minRating &&
    (reviews ?? 0) >= CONFIG.healthy.minReviews;

  return {
    score,
    breakdown,
    parts,
    problems,
    weakPoints,
    healthPoints,
    weakSite: weakPoints >= CONFIG.weakSiteThreshold,
    healthy,
  };
}

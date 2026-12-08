import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreLead } from '../src/score.js';

const weakHealthy = {
  pagespeed_mobile_score: 31,
  mobile_load_seconds: 7.4,
  has_tap_to_call: false,
  has_https: false,
  has_viewport_meta: false,
  copyright_year: 2017,
  has_online_booking: false,
  platform: 'Wix',
  rating: 4.8,
  review_count: 132,
  business_status: 'OPERATIONAL',
};

test('weak site + healthy business scores 100', () => {
  const s = scoreLead(weakHealthy, { currentYear: 2026 });
  assert.equal(s.weakPoints, 60);
  assert.equal(s.healthPoints, 40);
  assert.equal(s.score, 100);
  assert.equal(s.weakSite, true);
  assert.equal(s.healthy, true);
  assert.equal(s.problems[0].code, 'slow_mobile');
  assert.equal(s.problems[1].code, 'not_mobile_friendly');
  assert.match(s.problems[0].phrase, /7\.4s/);
  assert.match(s.breakdown, /PageSpeed 31 \+18/);
});

test('a good site scores only its business points, and the breakdown adds up', () => {
  const s = scoreLead(
    {
      pagespeed_mobile_score: 94,
      mobile_load_seconds: 1.8,
      has_tap_to_call: true,
      has_https: true,
      has_viewport_meta: true,
      copyright_year: 2026,
      has_online_booking: true,
      rating: 4.6,
      review_count: 210,
      business_status: 'OPERATIONAL',
    },
    { currentYear: 2026 },
  );
  assert.equal(s.weakPoints, 0);
  assert.equal(s.score, 15 + 15 + 10);
  assert.equal(s.problems.length, 0);
  assert.equal(s.parts.reduce((a, p) => a + p.points, 0), s.score);
});

test('unknown signals (null) earn nothing; weights are configurable', () => {
  const base = { rating: 3.0, review_count: 3, business_status: 'OPERATIONAL' };
  const s = scoreLead({ ...base, has_https: null, has_tap_to_call: null }, { currentYear: 2026 });
  assert.equal(s.score, 10); // only "operational"
  assert.equal(s.healthy, false);
  const custom = scoreLead({ ...base, has_https: false }, {
    currentYear: 2026,
    weights: {
      pagespeed: [], lcpSeconds: [], noTapToCall: 0, noHttps: 40, noViewport: 0, copyrightAge: [],
      diyBuilder: { points: 0, platforms: [] }, noOnlineBooking: 0, siteDown: 0,
      rating: [], reviews: [], operational: 5,
    },
  });
  assert.equal(custom.score, 45);
});

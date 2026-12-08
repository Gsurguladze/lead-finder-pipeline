import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  createFixturePlacesClient,
  createPlacesClient,
  estimatePlacesRequests,
  FIELD_MASK,
  findPlaces,
  normalizePlace,
  parseCity,
} from '../src/places.js';
import { createLiveFetcher, parseRobots, robotsAllows } from '../src/fetcher.js';
import { parsePageSpeed, createPageSpeedClient } from '../src/pagespeed.js';
import { cleanWebsiteUrl, registrableDomain, socialOrDirectory } from '../src/domain.js';
import { parseCsv, toCsv } from '../src/csv.js';
import { parseEnv } from '../src/env.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');

test('request estimate: 20 per request, never above 3 per search', () => {
  assert.equal(estimatePlacesRequests(1), 1);
  assert.equal(estimatePlacesRequests(20), 1);
  assert.equal(estimatePlacesRequests(40), 2);
  assert.equal(estimatePlacesRequests(500), 3);
});

test('field mask is limited to the fields we use', () => {
  assert.equal(FIELD_MASK.split(',').length, 10);
  assert.ok(!FIELD_MASK.includes('*'));
  assert.ok(!FIELD_MASK.includes('reviews'));
});

test('findPlaces pages with the fixture and stops at max', async () => {
  const client = createFixturePlacesClient(path.join(FIX, 'places', 'hvac-charlotte.json'));
  const one = await findPlaces(client, { industry: 'HVAC contractor', metro: 'Charlotte, NC', max: 3 });
  assert.equal(one.places.length, 3);
  assert.equal(one.requests, 1);
  const client2 = createFixturePlacesClient(path.join(FIX, 'places', 'hvac-charlotte.json'));
  const all = await findPlaces(client2, { industry: 'HVAC contractor', metro: 'Charlotte, NC', max: 60 });
  assert.equal(all.places.length, 8);
  assert.equal(all.requests, 2); // no next page token after page 2
});

test('live Places client sends the right request (fake fetch)', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ places: [], nextPageToken: undefined }) };
  };
  const client = createPlacesClient({ apiKey: 'KEY', fetchImpl: fakeFetch });
  await findPlaces(client, { industry: 'Plumber', metro: 'Tampa, FL', max: 60 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://places.googleapis.com/v1/places:searchText');
  assert.equal(calls[0].init.headers['X-Goog-Api-Key'], 'KEY');
  assert.equal(calls[0].init.headers['X-Goog-FieldMask'], FIELD_MASK);
  assert.equal(JSON.parse(calls[0].init.body).textQuery, 'Plumber in Tampa, FL');
  assert.throws(() => createPlacesClient({ apiKey: '' }), /GOOGLE_PLACES_API_KEY/);
});

test('normalizePlace: city, utm cleanup, social pages are not websites', () => {
  const p = normalizePlace(
    {
      id: 'x1',
      displayName: { text: 'Acme' },
      formattedAddress: '1 Main St, Charlotte, NC 28202, USA',
      websiteUri: 'https://acme.com/?utm_source=gmb&ref=1',
      userRatingCount: 5,
    },
    { industry: 'HVAC', metro: 'Charlotte, NC' },
  );
  assert.equal(p.city, 'Charlotte');
  assert.equal(p.website, 'https://acme.com/?ref=1');
  const fb = normalizePlace({ id: 'x2', websiteUri: 'https://www.facebook.com/acme' });
  assert.equal(fb.website, '');
  assert.equal(fb.listed_link, 'https://www.facebook.com/acme');
  assert.equal(parseCity('Somewhere odd', 'Tampa, FL'), 'Tampa');
});

test('domain helpers', () => {
  assert.equal(registrableDomain('www.shop.acme.com'), 'acme.com');
  assert.equal(registrableDomain('acme.co.uk'), 'acme.co.uk');
  assert.equal(socialOrDirectory('https://m.yelp.com/biz/x'), 'yelp.com');
  assert.equal(cleanWebsiteUrl('http://a.com/?gclid=1#top'), 'http://a.com/');
});

test('robots.txt parsing', () => {
  const rules = parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/ok\n\nUser-agent: BadBot\nDisallow: /');
  assert.equal(robotsAllows(rules, '/'), true);
  assert.equal(robotsAllows(rules, '/private/x'), false);
  assert.equal(robotsAllows(rules, '/private/ok/page'), true);
  const all = parseRobots('User-agent: *\nDisallow: /');
  assert.equal(robotsAllows(all, '/contact'), false);
  assert.equal(robotsAllows(parseRobots('User-agent: *\nDisallow:'), '/x'), true);
  assert.equal(robotsAllows(parseRobots('User-agent: leadfinderdemo\nDisallow: /\nUser-agent: *\nAllow: /'), '/'), false);
});

function fakeResponse({ status = 200, body = '', url, type = 'text/html' }) {
  return new Response(body, { status, headers: { 'content-type': type } });
}

test('live fetcher: 1 request/second per site, robots respected, https->http fallback once', async () => {
  const log = [];
  const fakeFetch = async (url) => {
    log.push({ url, t: Date.now() });
    if (url.endsWith('/robots.txt')) return fakeResponse({ body: 'User-agent: *\nDisallow: /secret', type: 'text/plain' });
    if (url.startsWith('https://broken.test')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'CERT_HAS_EXPIRED' } });
    return fakeResponse({ body: `<p>${url}</p>` });
  };
  const f = createLiveFetcher({ fetchImpl: fakeFetch, perDomainDelayMs: 150 });
  const [a, b] = await Promise.all([f.fetchPage('https://acme.test/'), f.fetchPage('https://acme.test/contact')]);
  assert.equal(a.ok && b.ok, true);
  const acme = log.filter((l) => l.url.includes('acme.test'));
  assert.equal(acme.length, 3); // robots + 2 pages
  for (let i = 1; i < acme.length; i++) assert.ok(acme[i].t - acme[i - 1].t >= 140, `spaced out: ${JSON.stringify(acme)}`);

  const blocked = await f.fetchPage('https://acme.test/secret/x');
  assert.equal(blocked.error, 'ROBOTS_DISALLOWED');

  const fb = await f.fetchPage('https://broken.test/');
  assert.equal(fb.ok, true);
  assert.match(fb.note, /https broken \(CERT_HAS_EXPIRED\)/);
  assert.equal(log.filter((l) => l.url.startsWith('https://broken.test/') && !l.url.endsWith('robots.txt')).length, 1);
});

test('PageSpeed: parse response, keyless quota switches itself off', async () => {
  const json = JSON.parse(fs.readFileSync(path.join(FIX, 'pagespeed-response.json'), 'utf8'));
  assert.deepEqual(parsePageSpeed(json), { score: 31, lcpSeconds: 7.4 });
  let calls = 0;
  const client = createPageSpeedClient({
    fetchImpl: async () => (calls++, fakeResponse({ status: 429, body: '{}', type: 'application/json' })),
  });
  const r1 = await client.run('https://a.test/');
  const r2 = await client.run('https://b.test/');
  assert.match(r1.error, /quota/);
  assert.equal(r2.error, r1.error);
  assert.equal(calls, 1);
});

test('CSV round trip with commas, quotes, newlines; formula injection neutralised', () => {
  const rows = [{ a: 'x, "y"', b: 'line1\nline2', c: '=HYPERLINK("x")', d: true, e: -3 }];
  const text = toCsv(rows, ['a', 'b', 'c', 'd', 'e']);
  const parsed = parseCsv(text);
  assert.deepEqual(parsed[1], ['x, "y"', 'line1\nline2', `'=HYPERLINK("x")`, 'yes', '-3']);
});

test('.env parsing', () => {
  const env = parseEnv('# c\nGOOGLE_PLACES_API_KEY="abc"\nPAGESPEED_API_KEY=def # note\nEMPTY=\n');
  assert.deepEqual(env, { GOOGLE_PLACES_API_KEY: 'abc', PAGESPEED_API_KEY: 'def', EMPTY: '' });
});

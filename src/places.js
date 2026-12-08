// FIND: Google Places API (New) Text Search, with a strict request budget.
import fs from 'node:fs';
import { CONFIG } from './config.js';
import { cleanWebsiteUrl, socialOrDirectory } from './domain.js';

// Only the fields we use. Asking for fewer fields keeps the request in the cheapest possible SKU
// (websiteUri/phone/rating/userRatingCount put it in "Text Search Enterprise").
export const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.websiteUri',
  'places.nationalPhoneNumber',
  'places.rating',
  'places.userRatingCount',
  'places.businessStatus',
  'places.primaryType',
  'nextPageToken',
].join(',');

export function estimatePlacesRequests(maxResults) {
  const capped = Math.min(Math.max(1, maxResults), CONFIG.places.maxResultsPerQuery);
  return Math.ceil(capped / CONFIG.places.pageSize);
}

export function describeCost(requests) {
  const { freeRequestsPerMonth, usdPer1000AfterFree } = CONFIG.places;
  const usd = ((requests * usdPer1000AfterFree) / 1000).toFixed(2);
  return `${requests} Places API request(s). Free under Google's ${freeRequestsPerMonth.toLocaleString()} requests/month allowance; ~$${usd} if the allowance is already used up.`;
}

export class PlacesError extends Error {}

/** Live client: one call = one billable request. */
export function createPlacesClient({ apiKey, fetchImpl = fetch }) {
  if (!apiKey) {
    throw new PlacesError(
      'GOOGLE_PLACES_API_KEY is missing. Add it to .env, or use --dry-run / --places-fixture to test without it.',
    );
  }
  let requests = 0;
  return {
    get requests() {
      return requests;
    },
    async searchText({ textQuery, pageToken }) {
      requests++;
      const body = {
        textQuery,
        pageSize: CONFIG.places.pageSize,
        regionCode: CONFIG.places.regionCode,
        languageCode: CONFIG.places.languageCode,
      };
      if (pageToken) body.pageToken = pageToken;
      const res = await fetchImpl(CONFIG.places.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': FIELD_MASK,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json?.error?.message || res.statusText;
        const hint =
          res.status === 403
            ? ' (Check that "Places API (New)" is enabled and the key restriction allows it.)'
            : res.status === 429
              ? ' (Quota reached — check the daily cap in Google Cloud.)'
              : '';
        throw new PlacesError(`Places API error ${res.status}: ${msg}${hint}`);
      }
      return json;
    },
  };
}

/** Fixture client: replays saved API responses ({ pages: [response, response, ...] }). No network, no cost. */
export function createFixturePlacesClient(fixtureFile) {
  const { pages } = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'));
  let requests = 0;
  return {
    get requests() {
      return requests;
    },
    async searchText({ pageToken }) {
      requests++;
      const index = pageToken ? Number(String(pageToken).replace(/\D/g, '')) : 0;
      return pages[index] ?? { places: [] };
    },
  };
}

export function parseCity(formattedAddress, fallbackMetro = '') {
  const parts = String(formattedAddress || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.at(-1) && /^(USA|United States)$/i.test(parts.at(-1))) parts.pop();
  // [... street, City, "NC 28202"]
  if (parts.length >= 2 && /^[A-Z]{2}(\s+\d{5}(-\d{4})?)?$/.test(parts.at(-1))) return parts.at(-2);
  return String(fallbackMetro).split(',')[0].trim();
}

/** Converts one raw API place into our flat business record. */
export function normalizePlace(p, { industry = '', metro = '' } = {}) {
  const rawSite = p.websiteUri || '';
  const social = rawSite ? socialOrDirectory(rawSite) : '';
  return {
    place_id: p.id || '',
    business: p.displayName?.text || '',
    address: p.formattedAddress || '',
    city: parseCity(p.formattedAddress, metro),
    phone: p.nationalPhoneNumber || '',
    rating: p.rating ?? '',
    review_count: p.userRatingCount ?? 0,
    business_status: p.businessStatus || '',
    primary_type: p.primaryType || '',
    website: social ? '' : cleanWebsiteUrl(rawSite),
    listed_link: social ? rawSite : '',
    industry,
    metro,
  };
}

/**
 * Runs the text search with paging, never more than ceil(max/20) requests (and never above 3).
 * @returns {Promise<{ places: object[], requests: number }>}
 */
export async function findPlaces(client, { industry, metro, max }) {
  const textQuery = `${industry} in ${metro}`;
  const maxPages = estimatePlacesRequests(max);
  const seen = new Set();
  const places = [];
  let pageToken;
  let requests = 0;
  for (let page = 0; page < maxPages; page++) {
    const json = await client.searchText({ textQuery, pageToken });
    requests++;
    for (const raw of json.places || []) {
      if (!raw.id || seen.has(raw.id)) continue;
      seen.add(raw.id);
      places.push(normalizePlace(raw, { industry, metro }));
      if (places.length >= max) break;
    }
    pageToken = json.nextPageToken;
    if (!pageToken || places.length >= max) break;
    await new Promise((r) => setTimeout(r, 300)); // tiny pause between pages
  }
  return { places, requests };
}

// Ties the stages together: FIND (Google Places) -> AUDIT (homepage + PageSpeed) -> SCORE -> EXPORT (CSV / Google Sheets).
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG, PATHS } from './config.js';
import { auditWebsite } from './audit.js';
import { writeCsv } from './csv.js';
import { domainOfUrl, slug } from './domain.js';
import { createFixtureFetcher, createLiveFetcher } from './fetcher.js';
import { createFixturePageSpeedClient, createPageSpeedClient, DISABLED_PAGESPEED } from './pagespeed.js';
import { createFixturePlacesClient, createPlacesClient, describeCost, estimatePlacesRequests, findPlaces } from './places.js';
import { scoreLead } from './score.js';

export const LEAD_COLUMNS = [
  'business', 'website', 'city', 'industry', 'score', 'problem_1', 'problem_2', 'pagespeed_mobile_score',
  'mobile_load_seconds', 'has_https', 'has_viewport_meta', 'has_tap_to_call', 'copyright_year', 'platform',
  'has_online_booking', 'booking_provider', 'rating', 'review_count', 'score_breakdown', 'notes', 'place_id',
  'metro', 'business_status', 'primary_type', 'website_final', 'found_at',
];

export const NO_WEBSITE_COLUMNS = [
  'business', 'city', 'industry', 'rating', 'review_count', 'business_status', 'listed_link', 'place_id', 'metro',
  'primary_type', 'notes', 'found_at',
];

// ------------------------------------------------------------------ dependencies

/**
 * Builds the pluggable parts. Modes:
 *  - dryRun: everything from fixtures/ (no network, no API key, no cost)
 *  - placesFixture: saved Places JSON, but real website visits + PageSpeed
 *  - default: fully live (needs GOOGLE_PLACES_API_KEY)
 */
export function createDeps({ env = {}, dryRun = false, placesFixture = '', pagespeed = true, fixturesDir = PATHS.fixturesDir } = {}) {
  if (dryRun) {
    const read = (f) => JSON.parse(fs.readFileSync(path.join(fixturesDir, f), 'utf8'));
    return {
      mode: 'dry-run (fictional example data, no network)',
      places: createFixturePlacesClient(placesFixture || path.join(fixturesDir, 'places', 'hvac-charlotte.json')),
      fetcher: createFixtureFetcher(path.join(fixturesDir, 'sites')),
      pagespeed: pagespeed ? createFixturePageSpeedClient(read('pagespeed.json')) : DISABLED_PAGESPEED,
      filePrefix: 'dryrun-',
    };
  }
  return {
    mode: placesFixture ? `Places from fixture ${path.basename(placesFixture)}, live website checks` : 'live',
    places: placesFixture ? createFixturePlacesClient(placesFixture) : createPlacesClient({ apiKey: env.GOOGLE_PLACES_API_KEY }),
    fetcher: createLiveFetcher(),
    pagespeed: pagespeed ? createPageSpeedClient({ apiKey: env.PAGESPEED_API_KEY }) : DISABLED_PAGESPEED,
    filePrefix: placesFixture ? 'test-' : '',
  };
}

// ------------------------------------------------------------------ helpers

async function pool(items, concurrency, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

const yesNo = (v) => (v === true ? 'yes' : v === false ? 'no' : '');

/** Audit + score one business. Returns the finished row. */
async function processBusiness(biz, deps, { currentYear, foundAt }) {
  const audit = await auditWebsite(biz, { fetcher: deps.fetcher, pagespeed: deps.pagespeed, currentYear });
  const lead = { ...biz, ...audit, found_at: foundAt };
  const s = scoreLead(lead, { currentYear });
  lead.score = s.score;
  lead.score_breakdown = s.breakdown;
  lead.problem_1 = s.problems[0]?.phrase || '';
  lead.problem_2 = s.problems[1]?.phrase || '';
  lead._weakSite = s.weakSite;
  lead._healthy = s.healthy;
  for (const k of ['has_tap_to_call', 'has_https', 'has_viewport_meta', 'has_online_booking']) lead[k] = yesNo(lead[k]);
  lead.notes = [...new Set(audit.notes)].join('; ');
  return lead;
}

// ------------------------------------------------------------------ core: one search

/**
 * Runs one industry + metro search through every stage (no file writing).
 * @param opts { industry, metro, max, concurrency, currentYear, log }
 */
export async function collect(opts, deps) {
  const { industry, metro, max, log = () => {} } = opts;
  const currentYear = opts.currentYear ?? new Date().getFullYear();
  const foundAt = new Date().toISOString().slice(0, 10);
  const skipped = [];
  const noWebsite = [];
  const toAudit = [];
  const seenDomains = new Map();

  const { places, requests } = await findPlaces(deps.places, { industry, metro, max });
  log(`  Found ${places.length} businesses for "${industry}" in ${metro} (${requests} Places request(s)).`);

  for (const biz of places) {
    if (biz.business_status && biz.business_status !== 'OPERATIONAL') {
      skipped.push({ biz, reason: `not operational (${biz.business_status})` });
      continue;
    }
    if (!biz.website) {
      noWebsite.push({
        ...biz,
        notes: biz.listed_link ? `only a ${domainOfUrl(biz.listed_link)} page` : 'no website on Google',
        found_at: foundAt,
      });
      continue;
    }
    const d = domainOfUrl(biz.website);
    if (seenDomains.has(d)) {
      skipped.push({ biz, reason: `same website as ${seenDomains.get(d)}` });
      continue;
    }
    seenDomains.set(d, biz.business);
    toAudit.push(biz);
  }

  log(`  Checking ${toAudit.length} websites (${noWebsite.length} without a website, ${skipped.length} skipped)...`);
  let done = 0;
  const leads = await pool(toAudit, opts.concurrency ?? CONFIG.concurrency, async (biz) => {
    const lead = await processBusiness(biz, deps, { currentYear, foundAt });
    done++;
    const psi = lead.pagespeed_mobile_score === '' ? 'PageSpeed n/a' : `PageSpeed ${lead.pagespeed_mobile_score}`;
    log(`  [${done}/${toAudit.length}] ${biz.business}: score ${lead.score}, ${psi}`);
    return lead;
  });
  leads.sort((a, b) => b.score - a.score);
  return { leads, noWebsite, skipped, found: places.length, requests };
}

// ------------------------------------------------------------------ find command

/**
 * @param opts  { industry, metro, max, dataDir, estimateOnly, concurrency, sheet: { client, spreadsheetId } | null, log }
 */
export async function runFind(opts, deps) {
  const log = opts.log ?? console.log;
  const dataDir = opts.dataDir ?? PATHS.dataDir;
  const max = Number(opts.max ?? 20);
  if (!Number.isInteger(max) || max < 1) throw new Error('--max must be a whole number of 1 or more.');
  if (max > CONFIG.places.maxResultsPerQuery) {
    throw new Error(`--max ${max} is above ${CONFIG.places.maxResultsPerQuery}. Google returns at most 60 per search; run another city instead.`);
  }
  const estimate = estimatePlacesRequests(max);
  if (estimate > CONFIG.places.maxRequestsPerRun) throw new Error('Request estimate exceeds the safety cap.');
  log(`Mode: ${deps.mode}`);
  log(`Estimate: ${describeCost(estimate)}`);
  if (opts.estimateOnly) return { estimate };

  const result = await collect({ ...opts, max, log }, deps);
  const files = writeFindOutputs(result, { ...opts, dataDir, prefix: deps.filePrefix });
  let sheet = null;
  if (opts.sheet) {
    const tab = `${slug(opts.industry, 20)}-${slug(opts.metro, 20)}-${stamp().slice(0, 8)}`;
    sheet = await opts.sheet.client.writeTable(opts.sheet.spreadsheetId, tab, LEAD_COLUMNS, result.leads);
  }
  printFindSummary(result, files, sheet, deps, log);
  return { ...result, files, sheet, estimate };
}

export function writeFindOutputs({ leads, noWebsite }, { industry, metro, dataDir, prefix = '' }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const base = `${slug(industry, 30)}-${slug(metro, 30)}-${stamp()}.csv`;
  const files = {};
  if (leads.length) {
    files.leads = path.join(dataDir, `${prefix}leads-${base}`);
    writeCsv(files.leads, leads, LEAD_COLUMNS);
  }
  if (noWebsite.length) {
    files.noWebsite = path.join(dataDir, `${prefix}no-website-${base}`);
    writeCsv(files.noWebsite, noWebsite, NO_WEBSITE_COLUMNS);
  }
  return files;
}

function printFindSummary({ leads, noWebsite, skipped, requests }, files, sheet, deps, log) {
  log('');
  log(`Done. ${leads.length} websites scored, ${noWebsite.length} businesses without a website, ${skipped.length} skipped.`);
  const reasons = {};
  for (const s of skipped) reasons[s.reason] = (reasons[s.reason] || 0) + 1;
  for (const [r, n] of Object.entries(reasons)) log(`  skipped ${n}: ${r}`);
  log(`Requests: Places ${requests}, website pages ${deps.fetcher.requestCount}, PageSpeed ${deps.pagespeed.calls}.`);
  if (deps.pagespeed.disabledReason && deps.pagespeed.calls) log(`Note: ${deps.pagespeed.disabledReason}`);
  const top = leads.slice(0, 5);
  if (top.length) {
    log('Highest scores (weakest website + healthiest business first):');
    for (const l of top) log(`  ${String(l.score).padStart(3)}  ${l.business}: ${l.problem_1 || 'no big problems found'}`);
  }
  if (files.leads) log(`Saved: ${files.leads}`);
  if (files.noWebsite) log(`Saved: ${files.noWebsite}`);
  if (sheet) log(`Google Sheet: ${sheet.rows} rows written to tab "${sheet.tab}".`);
}

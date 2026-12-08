// All tunable settings live here. Change numbers in this file, not in the code.
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

export const PATHS = {
  srcDir: SRC_DIR,
  leadsDir: path.resolve(SRC_DIR, '..'),
  dataDir: path.resolve(SRC_DIR, '..', 'output'), // output/ (gitignored)
  envFile: path.resolve(SRC_DIR, '..', '.env'),
  fixturesDir: path.resolve(SRC_DIR, '..', 'fixtures'),
};

export const CONFIG = {
  // Sent with every website request so site owners can see who visited and why. It starts like an
  // iPhone browser because Wix and similar builders serve a separate phone version (with its call
  // button and phone layout) only to phones; a desktop identity would judge the wrong page.
  // The bot name and project URL stay in the string, so the visit is clearly identified.
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ' +
    'Version/17.5 Mobile/15E148 Safari/604.1 ' +
    'LeadFinderDemo/0.1 (+https://github.com/Gsurguladze/lead-finder-pipeline; one-time homepage check)',
  fetchTimeoutMs: 12_000, // give up on a slow page after 12 s
  maxPageBytes: 2_000_000, // read at most ~2 MB of HTML per page
  perDomainDelayMs: 1_000, // at most 1 request per second to any one website
  respectRobotsTxt: true,
  concurrency: 3, // businesses processed in parallel (each on a different website)

  pagespeed: {
    timeoutMs: 90_000, // PageSpeed runs a real Lighthouse test; it can take 10–60 s
    strategy: 'mobile',
  },

  places: {
    endpoint: 'https://places.googleapis.com/v1/places:searchText',
    pageSize: 20, // Google's maximum per request
    maxResultsPerQuery: 60, // Google never returns more than 60 results for one search
    maxRequestsPerRun: 30, // hard safety cap on billable Places requests per command
    // Pricing used only for the printed estimate. Check the Google Cloud console for current numbers.
    // websiteUri / phone / rating / userRatingCount make this the "Text Search Enterprise" SKU.
    freeRequestsPerMonth: 1_000,
    usdPer1000AfterFree: 35,
    regionCode: 'US',
    languageCode: 'en',
  },

  // Used by the sample summary (and nothing else).
  healthy: { minRating: 4.0, minReviews: 15 },
  weakSiteThreshold: 25, // weak-site points (out of 60) at or above this = "weak site"
};

// ---------------------------------------------------------------------------
// SCORING WEIGHTS — the lead score is the sum of these points, capped at 0–100.
// Tiers are checked top to bottom; the first match wins.
// Max possible: weak site 60 + healthy business 40 = 100.
// ---------------------------------------------------------------------------
export const SCORING = {
  // --- Weak website (max 60) ---
  pagespeed: [
    // PageSpeed Insights mobile performance score, 0–100 (lower = slower site)
    { below: 50, points: 18 },
    { below: 70, points: 11 },
    { below: 90, points: 4 },
  ],
  lcpSeconds: [
    // Largest Contentful Paint on mobile = "how long until the page looks loaded"
    { atLeast: 4.0, points: 8 },
    { atLeast: 2.5, points: 4 },
  ],
  noTapToCall: 7, // phone number is not a tel: link on the homepage
  noHttps: 8, // site is served over plain http ("Not secure" in the browser)
  noViewport: 9, // no mobile viewport tag = not built for phones
  copyrightAge: [
    // current year minus the latest year in the footer
    { yearsOld: 3, points: 6 },
    { yearsOld: 2, points: 3 },
  ],
  diyBuilder: {
    points: 2,
    platforms: ['Wix', 'GoDaddy Website Builder', 'Weebly', 'Jimdo', 'Site123', 'Yola', 'Duda', 'Hibu'],
  },
  noOnlineBooking: 2,
  siteDown: 12, // homepage failed to load (DNS error, 5xx, broken certificate with no http fallback)

  // --- Healthy business (max 40) ---
  rating: [
    { atLeast: 4.5, points: 15 },
    { atLeast: 4.0, points: 10 },
    { atLeast: 3.5, points: 3 },
  ],
  reviews: [
    { atLeast: 50, points: 15 },
    { atLeast: 15, points: 9 },
    { atLeast: 5, points: 3 },
  ],
  operational: 10, // Google says the business is OPERATIONAL

};

// Order used to break ties when picking problem_1 / problem_2.
export const PROBLEM_PRIORITY = [
  'site_down',
  'slow_mobile',
  'not_mobile_friendly',
  'no_https',
  'no_tap_to_call',
  'dated_footer',
  'no_online_booking',
  'diy_builder',
];

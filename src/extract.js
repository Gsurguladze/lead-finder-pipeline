// Pure functions that read website-quality signals out of a page's HTML. No network here (easy to test).
// This demo reads only technical signals. It does not collect email addresses or personal names.
import { findLinks, footerHtml, metaContent, visibleText } from './html.js';

// ---------------------------------------------------------------- site signals

export function hasTapToCall(html) {
  return findLinks(html).some((l) => /^(tel|callto):/i.test(l.href));
}

export function hasViewportMeta(html) {
  const v = metaContent(html, 'viewport');
  if (/width\s*=\s*device-width/i.test(v) || /initial-scale/i.test(v)) return true;
  // Phone versions served to phones (e.g. Wix: "width=320, user-scalable=yes") use a fixed phone width.
  const fixed = /width\s*=\s*(\d+)/i.exec(v);
  return Boolean(fixed && Number(fixed[1]) <= 480);
}

/** Latest year that appears next to ©/copyright/"all rights reserved"; '' if none. */
export function copyrightYear(html, currentYear = new Date().getFullYear()) {
  const scan = (fragment) => {
    const text = visibleText(fragment);
    let max = 0;
    const markers = /©|\(c\)|copyright|all rights reserved/gi;
    let m;
    while ((m = markers.exec(text))) {
      const start = Math.max(0, m.index - (/all rights/i.test(m[0]) ? 40 : 0));
      const windowText = text.slice(start, m.index + m[0].length + 60);
      for (const y of windowText.matchAll(/\b(19[89]\d|20\d\d)\b/g)) {
        const year = Number(y[1]);
        if (year >= 1995 && year <= currentYear && year > max) max = year;
      }
    }
    return max;
  };
  const footer = footerHtml(html);
  return (footer && scan(footer)) || scan(html) || '';
}

const PLATFORM_SIGNATURES = [
  ['WordPress', /wp-content\/|wp-includes\/|wp-json/i], // first: a wp-content path is decisive
  ['Wix', /static\.wixstatic\.com|wix\.com website builder|x-wix-|_wixCIDX|wix-warmup-data/i],
  ['Squarespace', /static1\.squarespace\.com|squarespace-cdn\.com|<!-- this is squarespace/i],
  ['GoDaddy Website Builder', /img\d?\.wsimg\.com|godaddy website builder|starfield technologies|websites\.godaddy/i],
  ['Weebly', /editmysite\.com|weebly\.com/i],
  ['Duda', /multiscreensite\.com|dudamobile|irp\.cdn-website\.com|lirp\.cdn-website\.com/i],
  ['Webflow', /webflow\.(com|io)|data-wf-page/i],
  ['Shopify', /cdn\.shopify\.com|shopify\.theme/i],
  ['Framer', /framerusercontent\.com|framer\.com\/m\//i],
  ['Jimdo', /jimdo(site)?\.com|jimcdn\.com/i],
  ['Site123', /site123\.(com|me)|cdn-cms\.site123/i],
  ['Yola', /yola(site)?\.com|yolacdn/i],
  ['Hibu', /hibu\.com|hibustudio/i],
  ['HubSpot', /hs-scripts\.com|hubspot\.net|hs-sites\.com/i],
  ['Joomla', /\/media\/jui\/|joomla!/i],
  ['Drupal', /drupal-settings-json|\/sites\/default\/files\//i],
];

/** { platform, generator } — platform is the builder/CMS if recognisable. */
export function detectPlatform(html, headers = {}) {
  const generator = metaContent(html, 'generator');
  const headerBlob = Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
  const blob = `${generator}\n${headerBlob}\n${html}`;
  for (const [name, re] of PLATFORM_SIGNATURES) if (re.test(blob)) return { platform: name, generator };
  return { platform: '', generator };
}

const BOOKING_PROVIDERS = [
  ['Housecall Pro', /housecallpro\.com|book\.housecallpro/i],
  ['ServiceTitan', /servicetitan\.com|scheduler\.servicetitan|st-scheduler/i],
  ['Jobber', /getjobber\.com|clienthub\.getjobber/i],
  ['Calendly', /calendly\.com/i],
  ['Acuity', /acuityscheduling\.com|\bas\.me\//i],
  ['Square Appointments', /squareup\.com\/appointments|square\.site\/book/i],
  ['Setmore', /setmore\.com/i],
  ['Booksy', /booksy\.com/i],
  ['Vagaro', /vagaro\.com/i],
  ['Mindbody', /mindbodyonline\.com|mindbody\.io/i],
  ['Schedulicity', /schedulicity\.com/i],
  ['Zocdoc', /zocdoc\.com/i],
  ['Workiz', /workiz\.com/i],
  ['ServiceM8', /servicem8\.com/i],
  ['Wix Bookings', /wix-bookings|\/book-online/i],
  ['Squarespace Scheduling', /squarespacescheduling|scheduling\.squarespace/i],
  ['Cal.com', /\bcal\.com\//i],
  ['Google Calendar booking', /calendar\.app\.google|calendar\.google\.com\/calendar\/appointments/i],
];

/** { has, provider } — a known booking widget, or a clear "book online" style link. */
export function detectOnlineBooking(html) {
  for (const [name, re] of BOOKING_PROVIDERS) if (re.test(html)) return { has: true, provider: name };
  const links = findLinks(html);
  const bookingText = /\b(book (online|now|an? (appointment|service|visit))|schedule (online|service|now|an? (appointment|service|visit))|request (an )?appointment)\b/i;
  if (links.some((l) => bookingText.test(l.text) && !/^(tel|mailto):/i.test(l.href))) return { has: true, provider: 'link' };
  return { has: false, provider: '' };
}

/** Everything we read from one page. */
export function analyzePage(html, { headers = {}, currentYear } = {}) {
  return {
    hasTapToCall: hasTapToCall(html),
    hasViewport: hasViewportMeta(html),
    copyrightYear: copyrightYear(html, currentYear),
    ...detectPlatform(html, headers),
    booking: detectOnlineBooking(html),
  };
}

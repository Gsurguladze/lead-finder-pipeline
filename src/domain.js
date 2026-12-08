// URL / domain helpers.

const MULTI_PART_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'org.au', 'co.nz', 'com.br', 'co.za', 'com.mx', 'co.jp', 'co.in', 'com.sg',
]);

export function registrableDomain(host) {
  if (!host) return '';
  host = String(host).toLowerCase().trim().replace(/\.$/, '').replace(/^www\d?\./, '');
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const last2 = parts.slice(-2).join('.');
  if (MULTI_PART_SUFFIXES.has(last2)) return parts.slice(-3).join('.');
  // US city/state style domains like ci.charlotte.nc.us — keep last 3+ as-is
  if (parts.at(-1) === 'us' && parts.length >= 4) return parts.slice(-4).join('.');
  return last2;
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function domainOfUrl(url) {
  return registrableDomain(hostOf(url));
}

/** Removes tracking parameters Google Business profiles often add (utm_*, gclid...). */
export function cleanWebsiteUrl(url) {
  if (!url) return '';
  try {
    const u = new URL(url.trim());
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|gclid|fbclid|y_source|mc_|_ga)/i.test(key)) u.searchParams.delete(key);
    }
    u.hash = '';
    return u.toString();
  } catch {
    return '';
  }
}

// Listings that are not a real website the business controls.
const NOT_A_WEBSITE = [
  'facebook.com', 'fb.com', 'fb.me', 'instagram.com', 'yelp.com', 'linktr.ee', 'business.site', 'nextdoor.com',
  'angi.com', 'angieslist.com', 'homeadvisor.com', 'thumbtack.com', 'bbb.org', 'google.com', 'goo.gl', 'g.page',
  'x.com', 'twitter.com', 'linkedin.com', 'tiktok.com', 'youtube.com', 'houzz.com', 'porch.com', 'mapquest.com',
  'yellowpages.com', 'manta.com', 'square.site', 'squareup.com', 'booksy.com', 'vagaro.com', 'wa.me',
];

/** Returns the platform name when the "website" is really a social/directory page, else ''. */
export function socialOrDirectory(url) {
  const d = domainOfUrl(url);
  return NOT_A_WEBSITE.includes(d) ? d : '';
}

export function slug(s, max = 40) {
  return (
    String(s)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, max) || 'x'
  );
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzePage, copyrightYear, detectOnlineBooking, detectPlatform, hasTapToCall, hasViewportMeta } from '../src/extract.js';
import { visibleText, decodeEntities } from '../src/html.js';

test('tap-to-call, viewport, copyright year', () => {
  assert.equal(hasTapToCall('<a href="tel:+17045550101">Call</a>'), true);
  assert.equal(hasTapToCall('<p>Call 704-555-0101</p>'), false);
  assert.equal(hasViewportMeta('<meta name="viewport" content="width=device-width, initial-scale=1">'), true);
  assert.equal(hasViewportMeta('<meta name="description" content="x">'), false);
  // Wix phone version (served to phone user agents) uses a fixed phone width
  assert.equal(hasViewportMeta('<meta name="viewport" content="width=320, user-scalable=yes">'), true);
  assert.equal(hasViewportMeta('<meta name="viewport" content="width=1024">'), false);
  assert.equal(copyrightYear('<footer>&copy; 2015 - 2019 Acme. All rights reserved.</footer>', 2026), 2019);
  assert.equal(copyrightYear('<div>Copyright 2020–2022 Acme</div>', 2026), 2022);
  assert.equal(copyrightYear('<p>Since 1998</p><footer>2018 Acme LLC. All Rights Reserved.</footer>', 2026), 2018);
  assert.equal(copyrightYear('<footer>© <script>document.write(new Date().getFullYear())</script> Acme</footer>', 2026), '');
  assert.equal(copyrightYear('<footer>© 2031 Acme</footer>', 2026), ''); // future years ignored
});

test('platform and booking detection', () => {
  assert.equal(detectPlatform('<meta name="generator" content="Wix.com Website Builder">').platform, 'Wix');
  assert.equal(detectPlatform('<link href="https://img1.wsimg.com/x.css">').platform, 'GoDaddy Website Builder');
  assert.equal(detectPlatform('<link href="/wp-content/themes/x.css">').platform, 'WordPress');
  assert.equal(detectPlatform('<script src="https://static1.squarespace.com/a.js"></script>').platform, 'Squarespace');
  assert.equal(detectPlatform('<p>hand coded</p>').platform, '');
  assert.deepEqual(detectOnlineBooking('<a href="https://book.housecallpro.com/x">Book</a>'), { has: true, provider: 'Housecall Pro' });
  assert.deepEqual(detectOnlineBooking('<a href="/schedule">Schedule Service</a>'), { has: true, provider: 'link' });
  assert.deepEqual(detectOnlineBooking('<a href="tel:1">Call now</a>'), { has: false, provider: '' });
});

test('visibleText drops scripts/styles and decodes entities', () => {
  const t = visibleText('<style>.a{}</style><script>var x="hidden@a.com"</script><p>Tom &amp; Jerry&#39;s</p>');
  assert.equal(t, "Tom & Jerry's");
  assert.equal(decodeEntities('&copy; &#x40; &nbsp;'), '© @  ');
});

test('analyzePage combines the website signals and reads no contact details', () => {
  const r = analyzePage(
    `<meta name="viewport" content="width=device-width"><a href="tel:1">Call</a>
     <p>Owner: Mike Russo</p><a href="mailto:mike@acme.com">x</a><footer>© 2020 Acme</footer>`,
    { currentYear: 2026 },
  );
  assert.equal(r.hasTapToCall, true);
  assert.equal(r.hasViewport, true);
  assert.equal(r.copyrightYear, 2020);
  assert.deepEqual(Object.keys(r).sort(), ['booking', 'copyrightYear', 'generator', 'hasTapToCall', 'hasViewport', 'platform']);
});

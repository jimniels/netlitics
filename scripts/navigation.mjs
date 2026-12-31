import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.addInitScript(() => {
    if (location.origin !== 'http://localhost:4173') return;
    localStorage.setItem('netlitics.auth', JSON.stringify({ token: 'mock', expiresAt: null, sessionId: 'test' }));
  });
  await page.route('https://www.google.com/s2/favicons?*', route => {
    const domain = new URL(route.request().url()).searchParams.get('domain');
    return domain === 'alpha.example.com'
      ? route.fulfill({ path: 'public/favicon-32.png' })
      : route.fulfill({ contentType: 'image/png', body: '' });
  });
  await page.route('https://api.netlify.com/**', route => route.fulfill({
    json: [{ id: 'a', name: 'Alpha', ssl_url: 'https://alpha.example.com/' }, { id: 'b', name: 'Beta' }],
  }));
  let holdReport;
  await page.route('https://analytics.services.netlify.com/**', async route => {
    if (holdReport) await holdReport;
    const url = new URL(route.request().url());
    const days = (url.searchParams.get('to') - url.searchParams.get('from')) / 86400000;
    const resource = url.pathname.includes('/a/') ? '/alpha' : '/beta';
    return route.fulfill({ json: { data: [{ resource, count: days }] } });
  });
  page.setDefaultTimeout(4000);
  await page.goto('http://localhost:4173/');
  await page.locator('#sites .site-icon').filter({ hasText: 'B' }).waitFor();
  await page.waitForFunction(() => document.querySelector('#sites .site-icon img')?.naturalWidth > 0);
  const controls = () => page.locator('.page-current button:visible:not([data-view]), .page-current .navbar a:visible')
    .evaluateAll(items => items.map(item => [item.id, item.getAttribute('aria-label'), item.textContent.trim(), item.disabled]));
  const homeControls = await controls();
  await page.getByText('Alpha', { exact: true }).click();
  await page.locator('#pages').getByText('/alpha').waitFor();
  await page.locator('#analytics.page-current').waitFor();
  const detailControls = await controls();
  const analyticsLink = page.getByRole('link', { name: 'View analytics in Netlify' });
  assert.equal(await analyticsLink.getAttribute('href'), 'https://app.netlify.com/projects/a/analytics-and-metrics/analytics');
  let release;
  holdReport = new Promise(resolve => { release = resolve; });
  await page.getByText('7 days').click();
  assert.equal(await page.locator('#report-updated').innerText(), 'Updating…');
  assert.equal(await page.locator('#report').isVisible(), true);
  release();
  await page.locator('#pages').getByText('7', { exact: true }).waitFor();
  holdReport = new Promise(resolve => { release = resolve; });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#analytics.page-current').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#startup').isVisible(), true);
  assert.equal(await page.locator('#app').evaluate(el => getComputedStyle(el).opacity), '0');
  release();
  await page.locator('#startup').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#report-updated').innerText(), 'Updated just now');
  assert.equal(await page.locator('#timeframe .button-active').innerText(), '7 days');
  await page.locator('#pages').getByText('7', { exact: true }).waitFor();
  await page.locator('.navbar .back').click();
  await page.locator('.page-current #sites').getByText('Beta').click();
  await page.locator('#pages').getByText('/beta').waitFor();
  await page.locator('.page-current#analytics').waitFor();
  await page.goBack();
  const openAbout = async () => {
    await page.getByRole('link', { name: 'About', exact: true }).click();
    await page.locator('#about.page-current').waitFor();
    assert.equal(await page.locator('#about .navbar .title').innerText(), 'About');
  };
  await page.locator('.page-current #sites').waitFor();
  assert.equal(await page.locator('#demo-views').isVisible(), false);
  await page.evaluate(() => {
    const cache = JSON.parse(localStorage.getItem('netlitics.sites'));
    cache.entries.push(
      { id: 'c', name: 'Gamma', teamName: 'Studio', teamId: 'studio', available: false },
      { id: 'd', name: 'Delta', teamName: 'Sites', available: false },
    );
    localStorage.setItem('netlitics.sites', JSON.stringify(cache));
  });
  await page.reload();
  const count = page.locator('#site-count');
  const filter = page.getByRole('button', { name: 'Show only sites with analytics' });
  const titles = page.locator('#sites .item-title');
  await filter.waitFor();
  assert.equal(await count.innerText(), '4 sites');
  assert.equal(await filter.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await titles.allTextContents(), ['Alpha', 'Beta', 'Delta', 'Gamma']);
  assert.equal(await page.locator('#sites .item-after').count(), 2);
  await filter.click();
  await page.reload();
  await filter.waitFor();
  assert.equal(await count.innerText(), '2 sites with analytics data');
  assert.equal(await filter.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await titles.allTextContents(), ['Alpha', 'Beta']);
  assert.deepEqual(await page.locator('#sites h2').allTextContents(), ['Sites']);
  await filter.click();
  await page.getByText('Gamma', { exact: true }).click();
  await page.locator('.page-current #site-status').waitFor();
  const reload = page.locator('#reload');
  assert.equal(await analyticsLink.getAttribute('href'), 'https://app.netlify.com/projects/c/analytics-and-metrics/analytics');
  assert.equal(await reload.isVisible(), true);
  assert.equal(await reload.isDisabled(), true);
  assert.equal(await reload.locator('svg').evaluate(icon => icon.getAnimations().length), 0);
  await page.locator('.navbar .back').click();
  await openAbout();
  await page.reload();
  await page.locator('#about.page-current').waitFor();
  assert.deepEqual(await page.locator('#about button').allTextContents(), ['Sign out']);
  await page.locator('#about .back').click();
  await page.locator('.page-current #sites').waitFor();
  const cachedSites = () => page.evaluate(() => localStorage.getItem('netlitics.sites'));
  const beforeReload = await cachedSites();
  await page.route('https://api.netlify.com/**', route => route.fulfill({ json: {} }), { times: 1 });
  await page.locator('#reload-sites').click();
  await page.locator('#status:not(:empty)').waitFor();
  await page.locator('#reload-sites:enabled').waitFor();
  assert.equal(await cachedSites(), beforeReload);
  assert.equal(await titles.count(), 4);
  await page.locator('#reload-sites').click();
  await page.locator('#reload-sites:enabled').waitFor();
  assert.deepEqual(await titles.allTextContents(), ['Alpha', 'Beta']);
  await page.route('https://api.netlify.com/**', route => route.fulfill({
    json: [{ id: 'new', name: 'New site' }],
  }), { times: 1 });
  await filter.click();
  await page.getByRole('button', { name: 'Reload sites' }).click();
  await page.getByText('New site', { exact: true }).waitFor();
  assert.equal(await filter.getAttribute('aria-pressed'), 'true');
  assert.equal(await count.innerText(), '1 site with analytics data');
  await openAbout();
  await page.locator('#sign-out').click();
  await page.locator('.page-current #sign-in').waitFor();
  assert.equal(await page.locator('#sites').innerText(), '');
  await page.goto('http://localhost:4173/?demo');
  await filter.waitFor();
  assert.deepEqual(await controls(), homeControls);
  const header = page.locator('[data-name="home"] .navbar .title');
  const scroller = page.locator('[data-name="home"] .page-content');
  await page.setViewportSize({ width: 390, height: 540 });
  const top = await header.boundingBox();
  assert.equal(await header.innerText(), 'Netlitics');
  await scroller.evaluate(el => { el.scrollTop = el.scrollHeight; });
  assert.ok(await scroller.evaluate(el => el.scrollTop) > 0);
  assert.deepEqual(await header.boundingBox(), top);
  await scroller.evaluate(el => { el.scrollTop = 0; });
  await page.setViewportSize({ width: 390, height: 844 });
  const preview = async name => page.locator('[data-view="' + name + '"]').click();
  await preview('empty');
  assert.equal(await count.innerText(), '0 sites');
  assert.equal(await page.locator('#reload-sites').isEnabled(), true);
  assert.equal(await titles.count(), 0);
  await preview('one');
  assert.equal(await count.innerText(), '1 site');
  assert.equal(await titles.count(), 1);
  await filter.click();
  assert.equal(await count.innerText(), '1 site with analytics data');
  await preview('unavailable');
  await filter.click();
  assert.equal(await count.innerText(), '0 sites with analytics data');
  await preview('signed-out');
  assert.equal(await count.isVisible(), false);
  await page.reload();
  await page.locator('#sign-in').waitFor();
  assert.equal(await page.locator('#demo-views').isVisible(), false);
  assert.equal(await page.locator('#signed-out h1').innerText(), 'Netlitics');
  const intro = await page.locator('#signed-out p').innerText();
  await page.locator('#sign-in').click();
  await openAbout();
  assert.equal(await page.locator('#about .about p').innerText(), intro);
  await page.reload();
  await page.locator('#about.page-current').waitFor();
  assert.deepEqual(await page.locator('#about button').allTextContents(), ['Sign out']);
  await page.locator('#about .back').click();
  await page.locator('.page-current #sites').waitFor();
  await page.getByText('blog.example.com', { exact: true }).click();
  await page.locator('#analytics.page-current').waitFor();
  await page.reload();
  await page.locator('#analytics.page-current').waitFor();
  assert.deepEqual(await controls(), detailControls);
  await page.locator('.navbar .back').click();
  await openAbout();
  await page.locator('#sign-out').click();
  await page.locator('.page-current #sign-in').waitFor();
  assert.equal(await page.locator('#sites').innerText(), '');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('netlitics.auth')).token), 'mock');
  await page.getByText('Sign in with Netlify').click();
  await filter.waitFor();
  assert.deepEqual(await controls(), homeControls);
  await page.goto('about:blank');
  await page.goto('http://localhost:4173/?demo#!/sites/2/');
  await page.locator('#analytics.page-current').waitFor();
  assert.equal(await page.locator('#site-title').innerText(), 'example.com');
  await page.locator('.navbar .back').click();
  await page.locator('.page-current #sites').waitFor();
  await page.goto('http://localhost:4173/?demo#!/sites/missing/');
  await page.reload();
  await filter.waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await page.goto('about:blank');
  await page.goto('http://localhost:4173/?demo#!/settings/');
  await page.locator('#about.page-current').waitFor();
  assert.equal(new URL(page.url()).hash, '#!/about/');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}

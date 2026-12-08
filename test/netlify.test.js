import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizationUrl, readCallback, discoverSites, rankings } from '../public/netlify.js';

test('OAuth requests a token and accepts only a fresh matching state', () => {
  const callback = 'http://localhost:4173/';
  const url = authorizationUrl('client', callback, 'expected');
  assert.equal(url.origin + url.pathname, 'https://app.netlify.com/authorize');
  assert.equal(url.searchParams.get('redirect_uri'), callback);
  assert.equal(url.searchParams.get('response_type'), 'token');
  assert.equal(url.searchParams.get('state'), 'expected');
  const params = new URLSearchParams('state=expected&access_token=fake&expires_in=60');
  const pending = { state: 'expected', startedAt: 100 };
  assert.deepEqual(readCallback(params, pending, 200), { token: 'fake', expiresAt: 60200 });
  assert.throws(() => readCallback(params, null, 200), /verified/);
  assert.throws(() => readCallback(params, { ...pending, state: 'wrong' }, 200), /verified/);
  assert.throws(() => readCallback(params, pending, 1_000_000), /expired/);
  params.set('error', 'access_denied');
  assert.throws(() => readCallback(params, pending, 200), /did not authorize/);
});

test('site discovery paginates and keeps only sites with accessible analytics', async () => {
  let calls = 0;
  const checked = [];
  const sites = await discoverSites('fake', async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer fake');
    url = new URL(url);
    if (url.hostname === 'analytics.services.netlify.com') {
      assert.equal(url.searchParams.get('limit'), '1');
      checked.push(url.pathname);
      if (url.pathname.includes('/unauthorized/')) return new Response(null, { status: 401 });
      return url.pathname.includes('/disabled/')
        ? new Response(null, { status: 403 })
        : Response.json({ data: [] });
    }
    calls += 1;
    assert.equal(url.searchParams.get('page'), String(calls));
    return calls === 1
      ? Response.json([{ id: 'z', name: 'Z' }], { headers: { Link: '</api/v1/sites?page=2>; rel="next"' } })
      : Response.json([{ id: 'a', name: 'A' }, { id: 'z', name: 'Z' }, { id: 'disabled' }, { id: 'unauthorized' }]);
  });
  assert.equal(calls, 2);
  assert.deepEqual(sites.map(site => site.id), ['a', 'z']);
  assert.deepEqual(checked, ['/v2/a/ranking/pages', '/v2/disabled/ranking/pages', '/v2/unauthorized/ranking/pages', '/v2/z/ranking/pages']);
});

test('analytics rejection is distinct from an invalid Sites API session', async () => {
  await assert.rejects(discoverSites('fake', async input =>
    new URL(input).hostname === 'api.netlify.com'
      ? Response.json([{ id: 'a' }])
      : new Response(null, { status: 401 })), /sign-in worked/);
  await assert.rejects(discoverSites('fake', async () =>
    new Response(null, { status: 401 })), { status: 401 });
});

test('analytics discovery surfaces rate limits instead of reporting no eligible sites', async () => {
  await assert.rejects(discoverSites('fake', async input =>
    new URL(input).hostname === 'api.netlify.com'
      ? Response.json([{ id: 'a' }])
      : new Response(null, { status: 429 })), { status: 429 });
});

test('site discovery rejects pagination off the sites endpoint', async () => {
  await assert.rejects(discoverSites('fake', async () =>
    Response.json([], { headers: { Link: '<https://example.com/>; rel="next"' } })), /unexpected pagination/);
});

test('rankings use the same rolling window and adapt the digest threshold', async () => {
  const to = 200_000_000;
  const report = await rankings('site-id', 'fake', undefined, async (input, options) => {
    const url = new URL(input);
    assert.equal(url.host, 'analytics.services.netlify.com');
    assert.equal(url.searchParams.get('from'), String(to - 86_400_000));
    assert.equal(url.searchParams.get('to'), String(to));
    assert.equal(options.headers.Authorization, 'Bearer fake');
    const sources = url.pathname === '/v2/site-id/ranking/sources';
    assert.equal(url.pathname, '/v2/site-id/ranking/' + (sources ? 'sources' : 'pages'));
    assert.equal(url.searchParams.get('limit'), sources ? '100' : '10');
    return Response.json({ data: [{ resource: 'first', count: 3 }, { resource: 'second', count: 2 }] });
  }, to);
  assert.equal(report.sources.length, 1);
  assert.equal(report.pages.length, 2);
});

test('weekly and monthly windows apply to both ranking requests', async () => {
  const to = Date.UTC(2026, 10, 30);
  for (const days of [7, 30]) {
    const from = to - days * 86_400_000;
    const report = await rankings('site-id', 'fake', undefined, async input => {
      const { searchParams } = new URL(input);
      assert.equal(searchParams.get('from'), String(from));
      assert.equal(searchParams.get('to'), String(to));
      return Response.json({ data: [] });
    }, to, days);
    assert.equal(report.from, from);
    assert.equal(report.to, to);
  }
});

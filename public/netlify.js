const sitesEndpoint = 'https://api.netlify.com/api/v1/sites';
const analyticsEndpoint = 'https://analytics.services.netlify.com/v2';
const day = 86_400_000;

export function authorizationUrl(clientId, redirectUri, state) {
  const url = new URL('https://app.netlify.com/authorize');
  url.search = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'token', state,
  });
  return url;
}

export function readCallback(params, pending, now = Date.now()) {
  if (!pending?.state || !Number.isFinite(pending.startedAt) ||
      params.get('state') !== pending.state || now < pending.startedAt ||
      now - pending.startedAt > 15 * 60_000) {
    throw new Error('Sign-in expired or could not be verified. Start again.');
  }
  if (params.has('error')) throw new Error('Netlify did not authorize this sign-in.');
  const token = params.get('access_token');
  const type = params.get('token_type');
  if (!token || /\s/.test(token) || (type && type.toLowerCase() !== 'bearer')) {
    throw new Error('Netlify did not return a bearer token.');
  }
  const lifetime = params.has('expires_in') ? Number(params.get('expires_in')) : null;
  if (lifetime !== null && (!Number.isFinite(lifetime) || lifetime <= 0)) {
    throw new Error('Netlify returned an expired or invalid token.');
  }
  return { token, expiresAt: lifetime === null ? null : now + lifetime * 1000 };
}

async function get(url, token, fetcher, signal) {
  const timeout = AbortSignal.timeout(15_000);
  let response;
  try {
    response = await fetcher(url, {
      headers: { Authorization: 'Bearer ' + token },
      credentials: 'omit', redirect: 'error', cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Could not reach Netlify. Check your connection or browser CORS console.');
  }
  if (!response.ok) {
    const error = new Error('Netlify returned HTTP ' + response.status + '.');
    error.status = response.status;
    throw error;
  }
  return response;
}

async function listSites(token, fetcher, signal) {
  const sites = new Map();
  const visited = new Set();
  let url = new URL(sitesEndpoint + '?filter=all&per_page=100&page=1');
  while (url) {
    if (visited.has(url.href)) throw new Error('Netlify returned a pagination loop.');
    visited.add(url.href);
    const response = await get(url, token, fetcher, signal);
    const page = await response.json();
    if (!Array.isArray(page)) throw new Error('Unexpected Netlify site response.');
    for (const site of page) {
      if (typeof site?.id === 'string' && site.id) sites.set(site.id, site);
    }
    const next = response.headers.get('Link')?.split(',')
      .find(link => /;\s*rel="?next"?(?:\s*;|\s*$)/i.test(link))
      ?.match(/<([^>]+)>/)?.[1];
    url = next ? new URL(next, url) : null;
    if (url && (url.origin + url.pathname !== sitesEndpoint || url.username || url.password)) {
      throw new Error('Netlify returned an unexpected pagination URL.');
    }
  }
  return [...sites.values()].sort((a, b) => siteLabel(a).localeCompare(siteLabel(b)));
}

export async function discoverSites(token, fetcher = fetch, signal) {
  const sites = await listSites(token, fetcher, signal);
  const available = [];
  let analyticsDenied = false;
  const to = Date.now();
  for (let start = 0; start < sites.length; start += 4) {
    signal?.throwIfAborted();
    const batch = await Promise.all(sites.slice(start, start + 4).map(async site => {
      try {
        await getRanking(site.id, 'pages', 1, token, signal, fetcher, to);
        return site;
      } catch (error) {
        if (error.status === 401) {
          analyticsDenied = true;
          return null;
        }
        if ([402, 403, 404].includes(error.status)) return null;
        throw error;
      }
    }));
    available.push(...batch.filter(Boolean));
  }
  if (!available.length && analyticsDenied) {
    throw new Error('Netlify sign-in worked, but Web Analytics rejected access. Check that your account can view Web Analytics for an enabled site.');
  }
  return available;
}

export function siteLabel(site) {
  return site.custom_domain || site.name || site.id;
}

async function getRanking(siteId, resource, limit, token, signal, fetcher, to, from = to - day) {
  const query = new URLSearchParams({ from, to, limit, timezone: '+0000', resolution: 'hour' });
  const response = await get(
    analyticsEndpoint + '/' + encodeURIComponent(siteId) + '/ranking/' + resource + '?' + query,
    token, fetcher, signal,
  );
  const result = await response.json();
  if (!Array.isArray(result?.data) || !result.data.every(row =>
    typeof row?.resource === 'string' && Number.isFinite(row.count))) {
    throw new Error('Unexpected Netlify Analytics response.');
  }
  return result.data;
}

export async function rankings(siteId, token, signal, fetcher = fetch, to = Date.now(), days = 1) {
  const from = to - days * day;
  const [sources, pages] = await Promise.all([
    getRanking(siteId, 'sources', 100, token, signal, fetcher, to, from),
    getRanking(siteId, 'pages', 10, token, signal, fetcher, to, from),
  ]);
  return { from, to, sources: sources.filter(row => row.resource && row.count >= 5), pages };
}

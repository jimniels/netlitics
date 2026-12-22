import {
  authorizationUrl, readCallback, discoverSites, groupSites, rankings, siteLabel, analyticsUnavailable,
} from './netlify.js';

const byId = id => document.getElementById(id);
const footerAccount = byId('footer-account');
const accountLabel = byId('account-label');
const reload = byId('reload');
const reloadIcon = reload.firstElementChild;
const mainContent = byId('main-content');
const status = byId('status');
const picker = byId('picker');
const siteStatus = byId('site-status');
const select = byId('sites');
const timeframe = byId('timeframe');
const report = byId('report');
const reportRange = byId('report-range');
const reportUpdated = byId('report-updated');
const authKey = 'netlitics.auth';
const stateKey = 'netlitics.pending';
const siteCacheKey = 'netlitics.sites';
const siteCacheVersion = 2;
const updateOption = 'action:update-sites';
const minute = 60_000;
const hour = 60 * minute;
const redirectUri = location.origin + '/';
let auth;
let sites = new Map();
let request;
let siteRequest;
let selectedSite = '';
let starting = true;
let clientId;
let reportClock;
let reloadSettle;

function showReportWindow(from, to) {
  clearInterval(reportClock);
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  reportRange.textContent = date.formatRange(new Date(from), new Date(to));
  const updatedAt = Date.now();
  reportUpdated.dateTime = new Date(updatedAt).toISOString();
  function updateAge() {
    const minutes = Math.max(0, Math.floor((Date.now() - updatedAt) / minute));
    let age = 'just now';
    if (minutes >= 1440) age = Math.floor(minutes / 1440) + 'd ago';
    else if (minutes >= 60) age = Math.floor(minutes / 60) + 'h ago';
    else if (minutes > 0) age = minutes + 'm ago';
    reportUpdated.textContent = age;
  }
  updateAge();
  reportClock = setInterval(updateAge, minute);
}

function updateAccountAction() {
  if (starting) return;
  accountLabel.textContent = auth ? 'Sign out' : 'Sign in with Netlify';
  footerAccount.classList.toggle('sign-out', Boolean(auth));
  footerAccount.disabled = !auth && !clientId;
}

function handleAccountAction() {
  if (auth) {
    reset();
  } else if (clientId) {
    const state = crypto.randomUUID();
    sessionStorage.setItem(stateKey, JSON.stringify({ state, startedAt: Date.now() }));
    starting = true;
    updateActivity();
    location.assign(authorizationUrl(clientId, redirectUri, state));
  }
}

footerAccount.addEventListener('click', handleAccountAction);

function updateActivity() {
  const loading = starting || Boolean(request && !request.signal.aborted) ||
    Boolean(siteRequest && !siteRequest.signal.aborted);
  if (loading === reload.disabled) return;

  const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!loading && motion) {
    const { transform, opacity } = getComputedStyle(reloadIcon);
    const matrix = new DOMMatrixReadOnly(transform === 'none' ? undefined : transform);
    const angle = (Math.atan2(matrix.b, matrix.a) * 180 / Math.PI + 360) % 360;
    const turnDuration = (1 - angle / 360) * 850;
    const duration = turnDuration + 140;
    reloadSettle = reloadIcon.animate([
      { transform: `rotate(${angle}deg)`, opacity },
      { transform: 'rotate(360deg)', opacity, offset: turnDuration / duration },
      { transform: 'rotate(360deg)', opacity: 1 },
    ], { duration });
  } else if (loading) {
    reloadSettle?.cancel();
  }
  reload.setAttribute('aria-label', loading ? 'Loading' : 'Refresh analytics');
  reload.setAttribute('aria-disabled', String(loading));
  reload.disabled = loading;
}

reload.addEventListener('click', () => {
  if (!auth) void initialize();
  else if (sites.get(select.value)?.available) void loadReport({ keepReport: true });
  else void refreshSites({ manual: true });
});

function stored(storage, key) {
  try {
    return JSON.parse(storage.getItem(key));
  } catch {
    return null;
  }
}

function reset(message = '') {
  clearReport();
  request?.abort();
  siteRequest?.abort();
  updateActivity();
  localStorage.removeItem(authKey);
  localStorage.removeItem(siteCacheKey);
  sessionStorage.removeItem(stateKey);
  auth = null;
  siteStatus.textContent = '';
  picker.hidden = true;
  sites.clear();
  selectedSite = '';
  select.replaceChildren();
  updateAccountAction();
  status.textContent = message;
}

function signedIn() {
  if (auth?.token && (auth.expiresAt === null || auth.expiresAt > Date.now())) return true;
  reset(auth ? 'Your Netlify session expired. Sign in again.' : undefined);
  return false;
}

function handleError(error, signal) {
  if (signal.aborted) return;
  if (error.status === 401) {
    reset('Netlify rejected this session. Sign in again.');
    return;
  }
  status.textContent = error.message;
}

function webUrl(value) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url;
  } catch {
    return null;
  }
}

function icon(className) {
  const element = document.createElement('span');
  element.className = className;
  element.setAttribute('aria-hidden', 'true');
  return element;
}

function renderRows(id, rows, site, referrals = false) {
  const list = byId(id);
  const website = webUrl(site.custom_domain && 'https://' + site.custom_domain)
    || webUrl(site.ssl_url) || webUrl(site.url);
  list.replaceChildren();
  if (!rows.length) {
    list.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: 'No results' }));
  }
  for (const { resource, count } of rows) {
    const url = referrals
      ? webUrl(/^https?:\/\//i.test(resource) ? resource : 'https://' + resource)
      : website && webUrl(website.origin + '/' + resource.replace(/^\/+/, ''));
    const canLink = url && (referrals || url.origin === website.origin);
    const label = referrals && canLink ? url.hostname : resource;
    const row = document.createElement('li');
    const primary = document.createElement(canLink ? 'a' : 'div');
    primary.className = 'row-main';
    if (canLink) {
      primary.href = referrals ? url.origin : url.href;
      primary.target = '_blank';
      primary.rel = 'noopener noreferrer';
    }
    primary.append(
      Object.assign(document.createElement('span'), { className: 'row-label', textContent: label, title: label }),
      Object.assign(document.createElement('span'), { className: 'row-count', textContent: count.toLocaleString() }),
    );
    if (canLink) primary.append(icon('chevron'));
    if (referrals && canLink && website) {
      // Revisit Marginalia's backlink search with the query
      // `site:${url.hostname} links:${website.hostname}`.
      const searchUrl = new URL('https://www.google.com/search');
      searchUrl.search = new URLSearchParams({ q: website.hostname, as_sitesearch: url.hostname });
      const search = document.createElement('a');
      search.className = 'search-action';
      search.href = searchUrl.href;
      search.target = '_blank';
      search.rel = 'noopener noreferrer';
      search.setAttribute('aria-label', 'Search ' + url.hostname + ' for mentions of ' + website.hostname);
      search.append(icon('search-icon'));
      row.append(search);
    }
    row.append(primary);
    list.append(row);
  }
}

function clearReport() {
  clearInterval(reportClock);
  report.hidden = true;
  reportRange.textContent = reportUpdated.textContent = '';
  reportUpdated.removeAttribute('datetime');
  byId('pages').replaceChildren();
  byId('sources').replaceChildren();
}

function showUnavailable() {
  clearReport();
  timeframe.disabled = true;
  siteStatus.textContent = 'Check that Web Analytics is enabled for this site in Netlify and that you have permission to view it.';
}

async function loadReport({ keepReport = false } = {}) {
  request?.abort();
  if (!signedIn()) return;
  status.textContent = '';
  siteStatus.textContent = '';
  const site = sites.get(select.value);
  if (!site?.available) {
    showUnavailable();
    updateActivity();
    return;
  }
  timeframe.disabled = false;
  if (!keepReport) clearReport();
  request = new AbortController();
  const { signal } = request;
  updateActivity();
  try {
    const { from, to, pages, sources } = await rankings(
      site.id, auth.token, signal, fetch, Date.now(), Number(timeframe.value),
    );
    if (signal.aborted) return;
    renderRows('pages', pages, site);
    renderRows('sources', sources, site, true);
    showReportWindow(from, to);
    picker.hidden = report.hidden = false;
    status.textContent = '';
  } catch (error) {
    if (signal.aborted) return;
    if (analyticsUnavailable(error)) {
      // Access may have changed since the last site check.
      site.available = false;
      localStorage.removeItem(siteCacheKey);
      renderSiteOptions(groupSites(sites.values()));
      showUnavailable();
      return;
    }
    clearReport();
    handleError(error, signal);
  } finally {
    if (request?.signal === signal) request = undefined;
    updateActivity();
  }
}

function renderSiteOptions(teams) {
  const groups = teams.map(team => {
    const group = document.createElement('optgroup');
    group.label = team.label;
    for (const site of team.sites) {
      const label = site.available ? '🟢 ' + siteLabel(site) : '🟥 ' + siteLabel(site) + ' [Unavailable]';
      group.append(new Option(label, site.id));
    }
    return group;
  });
  if (!groups.length) groups.push(new Option('No sites found', ''));
  const reloadGroup = document.createElement('optgroup');
  reloadGroup.label = 'Missing site?';
  reloadGroup.append(new Option('Reload', updateOption));
  select.replaceChildren(...groups, reloadGroup);
  select.value = selectedSite;
}

async function showSites(entries) {
  const previous = selectedSite;
  const teams = groupSites(entries);
  sites = new Map(entries.map(site => [site.id, site]));
  const current = sites.get(previous);
  if (!current?.available) {
    const ordered = teams.flatMap(team => team.sites);
    selectedSite = (ordered.find(site => site.available) || current || ordered[0])?.id ?? '';
  }
  renderSiteOptions(teams);
  picker.hidden = false;
  if (!selectedSite) {
    clearReport();
    request?.abort();
    updateActivity();
    timeframe.disabled = true;
    siteStatus.textContent = 'No sites found in your Netlify account.';
  } else if (!current?.available || report.hidden) {
    await loadReport();
  }
}

async function refreshSites({ manual = false, background = false } = {}) {
  if (!signedIn()) return;
  if (manual) localStorage.removeItem(siteCacheKey);
  siteRequest?.abort();
  siteRequest = new AbortController();
  const { signal } = siteRequest;
  updateActivity();
  const token = auth.token;
  const reloadSites = select.querySelector('option[value="' + updateOption + '"]');
  if (reloadSites) reloadSites.disabled = true;
  siteStatus.textContent = '';
  try {
    const entries = await discoverSites(token, fetch, signal);
    if (signal.aborted || stored(localStorage, authKey)?.token !== token) return;
    localStorage.setItem(siteCacheKey, JSON.stringify({
      version: siteCacheVersion, entries, checkedAt: Date.now(), sessionId: auth.sessionId,
    }));
    await showSites(entries);
    return true;
  } catch (error) {
    if (signal.aborted || stored(localStorage, authKey)?.token !== token) return;
    if (error.status === 401) reset('Netlify rejected this session. Sign in again.');
    else if (!background) siteStatus.textContent = error.message;
  } finally {
    if (reloadSites) reloadSites.disabled = false;
    if (siteRequest?.signal === signal) siteRequest = undefined;
    updateActivity();
  }
}

async function loadSites() {
  status.textContent = '';
  const cache = stored(localStorage, siteCacheKey);
  const hasCache = cache?.version === siteCacheVersion && cache.sessionId === auth.sessionId &&
    Array.isArray(cache?.entries) && Number.isFinite(cache.checkedAt);
  const ttl = hasCache && cache.entries.some(site => site.available) ? 7 * 24 * hour : hour;
  if (hasCache && Date.now() - cache.checkedAt < ttl) {
    await showSites(cache.entries);
    return;
  }
  const refreshed = await refreshSites({ background: hasCache });
  if (!refreshed && hasCache && auth?.sessionId === cache.sessionId) {
    await showSites(cache.entries);
  }
}

async function start() {
  const fragment = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  const callback = location.hash ? fragment : query;
  let callbackError;
  if (['access_token', 'error', 'state'].some(key => callback.has(key))) {
    history.replaceState(null, '', '/');
    const pending = stored(sessionStorage, stateKey);
    sessionStorage.removeItem(stateKey);
    try {
      if (callback === query && callback.has('access_token')) throw new Error('Unexpected OAuth token location.');
      const session = { ...readCallback(callback, pending), sessionId: crypto.randomUUID() };
      localStorage.removeItem(siteCacheKey);
      localStorage.setItem(authKey, JSON.stringify(session));
    } catch (error) {
      callbackError = error.message;
    }
  }

  const response = await fetch('/config.json');
  if (!response.ok) throw new Error('Unable to load the local configuration.');
  ({ clientId } = await response.json());
  auth = stored(localStorage, authKey);
  if (callbackError) {
    status.textContent = callbackError;
  } else if (signedIn()) {
    if (!auth.sessionId) {
      auth.sessionId = crypto.randomUUID();
      localStorage.setItem(authKey, JSON.stringify(auth));
    }
    await loadSites();
  } else if (!clientId) {
    status.textContent = 'Set NETLIFY_CLIENT_ID in .env and restart Netlitics.';
  }
}

select.addEventListener('change', () => {
  if (select.value === updateOption) {
    select.value = selectedSite;
    void refreshSites({ manual: true });
    return;
  }
  selectedSite = select.value;
  void loadReport();
});
timeframe.addEventListener('change', () => void loadReport());
window.addEventListener('storage', event => {
  if (event.key === authKey) location.reload();
});

async function initialize() {
  starting = true;
  updateActivity();
  try {
    await start();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    starting = false;
    updateAccountAction();
    mainContent.hidden = false;
    updateActivity();
  }
}

void initialize();

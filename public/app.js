import {
  authorizationUrl, readCallback, discoverSites, groupSites, rankings, siteLabel, analyticsUnavailable,
} from './netlify.js';

const byId = id => document.getElementById(id);
const signedOut = byId('signed-out');
const signIn = byId('sign-in');
const retry = byId('retry');
const about = byId('about');
const aboutActions = byId('about-actions');
const signOut = byId('sign-out');
const demoViews = byId('demo-views');
const reload = byId('reload');
const reloadSites = byId('reload-sites');
reloadSites.append(reload.firstElementChild.cloneNode(true));
const status = byId('status');
const siteCount = byId('site-count');
const detail = byId('analytics');
const dashboard = byId('dashboard').querySelector('a');
const filterSites = byId('filter-sites');
const siteTitle = byId('site-title');
const siteStatus = byId('site-status');
const list = byId('sites');
const timeframe = byId('timeframe');
const report = byId('report');
const pagesList = byId('pages');
const sourcesList = byId('sources');
const reportUpdated = byId('report-updated');
const authKey = 'netlitics.auth';
const stateKey = 'netlitics.pending';
const siteCacheKey = 'netlitics.sites';
const siteCacheVersion = 2;
const demo = new URLSearchParams(location.search).has('demo');
const preferencesKey = demo ? 'netlitics.demoView' : 'netlitics.view';
const navigation = performance.getEntriesByType('navigation')[0]?.type;
const saved = demo
  ? navigation === 'reload' && stored(sessionStorage, preferencesKey)
  : stored(localStorage, preferencesKey);
const standaloneLaunch = !demo && location.href === location.origin + '/' &&
  navigation !== 'back_forward' && !history.state?.view_main &&
  (navigator.standalone || matchMedia('(display-mode: standalone)').matches);
let days = 1;
let view;
let demoView = 'default';
const aboutCard = about.querySelector('.about');
signedOut.prepend(...aboutCard.cloneNode(true).children);
for (const page of [detail, about]) {
  page.remove();
  page.hidden = false;
}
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

function showUpdateTime() {
  clearInterval(reportClock);
  const updatedAt = Date.now();
  function updateAge() {
    const minutes = Math.max(0, Math.floor((Date.now() - updatedAt) / minute));
    let age = 'just now';
    if (minutes >= 1440) age = Math.floor(minutes / 1440) + 'd ago';
    else if (minutes >= 60) age = Math.floor(minutes / 60) + 'h ago';
    else if (minutes > 0) age = minutes + 'm ago';
    reportUpdated.textContent = 'Updated ' + age;
  }
  updateAge();
  reportClock = setInterval(updateAge, minute);
}

function updateAccountAction() {
  if (starting) return;
  signedOut.hidden = Boolean(auth);
  demoViews.hidden = !demo || !auth;
  aboutActions.hidden = !auth;
  signIn.hidden = !clientId && !demo;
  retry.hidden = !signIn.hidden;
}

signIn.addEventListener('click', () => {
  if (demo) {
    showDemo('default');
  } else if (clientId) {
    const state = crypto.randomUUID();
    sessionStorage.setItem(stateKey, JSON.stringify({ state, startedAt: Date.now() }));
    starting = true;
    updateActivity();
    location.assign(authorizationUrl(clientId, redirectUri, state));
  }
});

retry.addEventListener('click', initialize);
signOut.addEventListener('click', () => {
  if (demo) showDemo('signed-out');
  else reset();
});

function updateActivity() {
  const checkingSites = Boolean(siteRequest && !siteRequest.signal.aborted);
  const updatingReport = Boolean(request && !request.signal.aborted);
  retry.disabled = starting;
  list.inert = starting || checkingSites;
  updateReload(reloadSites, checkingSites, starting || !auth);
  updateReload(reload, updatingReport, !sites.get(selectedSite)?.available);
}

function updateReload(button, loading, unavailable) {
  button.disabled = loading || unavailable;
  if (loading === (button.getAttribute('aria-busy') === 'true') && !unavailable) return;
  const reloadIcon = button.firstElementChild;
  const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!loading && motion && !unavailable) {
    const { transform, opacity } = getComputedStyle(reloadIcon);
    const matrix = new DOMMatrixReadOnly(transform === 'none' ? undefined : transform);
    const angle = (Math.atan2(matrix.b, matrix.a) * 180 / Math.PI + 360) % 360;
    const turnDuration = (1 - angle / 360) * 850;
    const duration = turnDuration + 140;
    reloadIcon.animate([
      { transform: `rotate(${angle}deg)`, opacity },
      { transform: 'rotate(360deg)', opacity, offset: turnDuration / duration },
      { transform: 'rotate(360deg)', opacity: 1 },
    ], { duration });
  } else {
    for (const animation of reloadIcon.getAnimations()) animation.cancel();
  }
  button.setAttribute('aria-busy', String(loading));
}

reloadSites.addEventListener('click', () => {
  if (demo) updateReload(reloadSites, true, false);
  void refreshSites();
});
reload.addEventListener('click', () => loadReport({ keepReport: true }));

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
  if (!demo) {
    localStorage.removeItem(authKey);
    localStorage.removeItem(preferencesKey);
    selectTimeframe(1);
    localStorage.removeItem(siteCacheKey);
    sessionStorage.removeItem(stateKey);
  }
  auth = null;
  siteStatus.textContent = '';
  if (selectedSite || view?.router.currentRoute.path === '/about/') view.router.back();
  sites.clear();
  selectedSite = '';
  filterSites.setAttribute('aria-pressed', 'false');
  renderSites();
  updateActivity();
  updateAccountAction();
  status.textContent = message;
}

function signedIn() {
  if (demo) return Boolean(auth);
  if (auth?.token && (auth.expiresAt === null || auth.expiresAt > Date.now())) return true;
  reset(auth ? 'Your Netlify session expired. Sign in again.' : undefined);
  return false;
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

function siteUrl(site) {
  return webUrl(site.custom_domain && 'https://' + site.custom_domain)
    || webUrl(site.ssl_url) || webUrl(site.url);
}

function renderRows(id, rows, site, referrals = false) {
  const list = byId(id);
  const website = siteUrl(site);
  list.replaceChildren();
  if (!rows.length) {
    list.append(Object.assign(document.createElement('li'), { className: 'item-content text-color-gray', textContent: 'No results' }));
  }
  for (const { resource, count } of rows) {
    const url = referrals
      ? webUrl(/^https?:\/\//i.test(resource) ? resource : 'https://' + resource)
      : website && webUrl(website.origin + '/' + resource.replace(/^\/+/, ''));
    const canLink = url && (referrals || url.origin === website.origin);
    const label = referrals && canLink ? url.hostname : resource;
    const row = document.createElement('li');
    const primary = document.createElement(canLink ? 'a' : 'div');
    primary.className = canLink ? 'item-link item-content external' : 'item-content';
    if (canLink) {
      primary.href = referrals ? url.origin : url.href;
      primary.target = '_blank';
      primary.rel = 'noopener noreferrer';
    }
    const inner = document.createElement('div');
    inner.className = 'item-inner';
    inner.append(
      Object.assign(document.createElement('span'), { className: 'item-title', textContent: label, title: label }),
      Object.assign(document.createElement('span'), { className: 'item-after', textContent: count.toLocaleString() }),
    );
    primary.append(inner);
    if (referrals && canLink && website) {
      // Revisit Marginalia's backlink search with the query
      // `site:${url.hostname} links:${website.hostname}`.
      const searchUrl = new URL('https://www.google.com/search');
      searchUrl.search = new URLSearchParams({ q: website.hostname, as_sitesearch: url.hostname });
      const search = document.createElement('a');
      search.className = 'search-action external';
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
  report.removeAttribute('aria-busy');
  pagesList.replaceChildren();
  sourcesList.replaceChildren();
}

function showUnavailable() {
  clearReport();
  reportUpdated.textContent = 'Analytics unavailable';
  timeframe.hidden = true;
  siteStatus.textContent = 'Check that Web Analytics is enabled for this site in Netlify and that you have permission to view it.';
}

async function loadReport({ keepReport = false } = {}) {
  request?.abort();
  if (!signedIn()) return;
  siteStatus.textContent = '';
  const site = sites.get(selectedSite);
  if (!site?.available) {
    showUnavailable();
    updateActivity();
    return;
  }
  timeframe.hidden = false;
  if (!keepReport) clearReport();
  clearInterval(reportClock);
  reportUpdated.textContent = 'Updating…';
  report.setAttribute('aria-busy', 'true');
  request = new AbortController();
  const { signal } = request;
  updateActivity();
  try {
    const { pages, sources } = demo ? sampleReport(site) : await rankings(
      site.id, auth.token, signal, fetch, Date.now(), days,
    );
    if (signal.aborted) return;
    renderRows('pages', pages, site);
    renderRows('sources', sources, site, true);
    showUpdateTime();
    report.hidden = false;
  } catch (error) {
    if (signal.aborted) return;
    if (analyticsUnavailable(error)) {
      // Access may have changed since the last site check.
      site.available = false;
      localStorage.removeItem(siteCacheKey);
      renderSites();
      showUnavailable();
      return;
    }
    clearReport();
    reportUpdated.textContent = 'Update failed';
    siteStatus.textContent = error.message;
  } finally {
    if (request?.signal === signal) {
      request = undefined;
      report.removeAttribute('aria-busy');
    }
    updateActivity();
    finishStartup();
  }
}

function favicon(site) {
  const badge = icon('site-icon');
  const fallback = () => { badge.textContent = siteLabel(site).slice(0, 1).toUpperCase(); };
  const hostname = siteUrl(site)?.hostname || (site.name && site.name + '.netlify.app');
  if (!hostname) {
    fallback();
    return badge;
  }
  const image = new Image(24, 24);
  image.alt = '';
  image.loading = 'lazy';
  image.referrerPolicy = 'no-referrer';
  image.addEventListener('error', fallback, { once: true });
  image.src = 'https://www.google.com/s2/favicons?domain=' + encodeURIComponent(hostname) + '&sz=64';
  badge.append(image);
  return badge;
}

function siteRow(site) {
  const row = document.createElement('li');
  const content = document.createElement('a');
  content.className = 'item-link item-content';
  content.href = '/sites/' + encodeURIComponent(site.id) + '/';
  content.append(favicon(site));
  const inner = document.createElement('div');
  inner.className = 'item-inner';
  const title = document.createElement('div');
  title.className = 'item-title';
  title.textContent = siteLabel(site);
  inner.append(title);
  if (!site.available) {
    const note = document.createElement('span');
    note.className = 'item-after';
    note.textContent = 'Unavailable';
    inner.append(note);
  }
  content.append(inner);
  row.append(content);
  return row;
}

function renderSites() {
  const filtered = filterSites.getAttribute('aria-pressed') === 'true';
  filterSites.hidden = !sites.size;
  list.replaceChildren();
  const entries = [...sites.values()].filter(site => !filtered || site.available);
  const count = entries.length;
  const noun = count === 1 ? 'site' : 'sites';
  const label = filtered ? `${noun} with analytics data` : noun;
  siteCount.textContent = auth ? `${count.toLocaleString()} ${label}` : '';
  for (const team of groupSites(entries)) {
    const heading = document.createElement('h2');
    heading.className = 'block-title';
    heading.textContent = team.label;
    const group = document.createElement('div');
    group.className = 'list list-strong list-dividers inset';
    const ul = document.createElement('ul');
    ul.append(...team.sites.map(siteRow));
    group.append(ul);
    list.append(heading, group);
  }
  if (sites.size && !entries.length) {
    const empty = document.createElement('p');
    empty.className = 'block';
    empty.textContent = 'Turn off the filter to see all sites.';
    list.append(empty);
  }
}

filterSites.addEventListener('click', () => {
  const active = filterSites.getAttribute('aria-pressed') === 'true';
  filterSites.setAttribute('aria-pressed', String(!active));
  savePreferences();
  renderSites();
});

function showSites(entries) {
  sites = new Map(entries.map(site => [site.id, site]));
  renderSites();
  status.textContent = '';
}

function showDemo(name) {
  demoView = name;
  for (const button of demoViews.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === name));
  }
  filterSites.setAttribute('aria-pressed', 'false');
  if (name === 'signed-out') {
    reset();
  } else {
    auth = {}; // In-memory demo session with no Netlify credentials.
    void refreshSites();
    updateAccountAction();
  }
  demoViews.closest('.page-content').scrollTop = 0;
}

if (demo) {
  demoViews.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button) showDemo(button.dataset.view);
  });
}

async function refreshSites({ background = false } = {}) {
  if (!signedIn()) return;
  if (demo) {
    const samples = ['blog.example.com', 'example.com', 'shop.example.com', 'docs.example.org'].map((name, i) => ({
      id: String(i + 1), custom_domain: name, teamId: i < 3 ? '1' : '2',
      teamName: i < 3 ? 'Personal' : 'Studio', available: i !== 2,
    }));
    if (demoView === 'empty') showSites([]);
    else if (demoView === 'one') showSites(samples.slice(0, 1));
    else if (demoView === 'unavailable') showSites(samples.filter(site => !site.available));
    else showSites(samples);
    updateActivity();
    return true;
  }
  siteRequest?.abort();
  siteRequest = new AbortController();
  const { signal } = siteRequest;
  updateActivity();
  const token = auth.token;
  status.textContent = sites.size ? '' : 'Loading sites…';
  try {
    const entries = await discoverSites(token, fetch, signal);
    if (signal.aborted || stored(localStorage, authKey)?.token !== token) return;
    localStorage.setItem(siteCacheKey, JSON.stringify({
      version: siteCacheVersion, entries, checkedAt: Date.now(), sessionId: auth.sessionId,
    }));
    showSites(entries);
    return true;
  } catch (error) {
    if (signal.aborted || stored(localStorage, authKey)?.token !== token) return;
    if (error.status === 401) reset('Netlify rejected this session. Sign in again.');
    else if (!background) status.textContent = error.message;
  } finally {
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
    showSites(cache.entries);
    return;
  }
  const refreshed = await refreshSites({ background: hasCache });
  if (!refreshed && hasCache && auth?.sessionId === cache.sessionId) {
    showSites(cache.entries);
  }
}

function sampleReport(site) {
  const rows = (resources, count) => resources.map((resource, index) => ({
    resource, count: Math.round(count * days * Number(site.id) / (index + 1)),
  }));
  return {
    pages: rows(['/', '/about/', '/archive/', '/feed.xml', '/notes/', '/projects/', '/photos/', '/links/', '/contact/', '/now/'], 312),
    sources: rows(['google.com', 'news.ycombinator.com', 'github.com'], 94),
  };
}

async function start() {
  if (demo) {
    showDemo(saved?.demoView || 'default');
    return;
  }
  status.textContent = '';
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

  const response = await fetch('/config.json', { signal: AbortSignal.timeout(15000) });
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

timeframe.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || days === Number(button.value)) return;
  selectTimeframe(Number(button.value));
  savePreferences();
  void loadReport({ keepReport: true });
});

function selectTimeframe(value) {
  days = value;
  for (const item of timeframe.querySelectorAll('button')) {
    const active = Number(item.value) === days;
    item.classList.toggle('button-active', active);
    item.setAttribute('aria-pressed', String(active));
  }
}

function savePreferences(site = selectedSite) {
  if (demo || !auth) return;
  localStorage.setItem(preferencesKey, JSON.stringify({
    site, days, filtered: filterSites.getAttribute('aria-pressed') === 'true',
  }));
}

if (demo) window.addEventListener('pagehide', () => {
  sessionStorage.setItem(preferencesKey, JSON.stringify({
    demoView, days, filtered: filterSites.getAttribute('aria-pressed') === 'true',
  }));
});

detail.addEventListener('page:beforein', () => {
  selectedSite = view.router.currentRoute.params.id;
  savePreferences();
  const site = sites.get(selectedSite);
  siteTitle.textContent = siteLabel(site);
  dashboard.href = demo ? 'https://app.netlify.com/'
    : 'https://app.netlify.com/projects/' + encodeURIComponent(site.id) + '/analytics-and-metrics/analytics';
  detail.querySelector('.page-content').scrollTop = 0;
  void loadReport();
});
detail.addEventListener('page:afterout', () => {
  request?.abort();
  clearReport();
  selectedSite = '';
  updateActivity();
});

window.addEventListener('storage', event => {
  if (!demo && event.key === authKey) location.reload();
});

function initializeView() {
  if (view) return;
  const root = location.pathname + location.search;
  if (location.hash === '#!/settings/') history.replaceState(null, '', root + '#!/about/');
  const route = location.hash.slice(2);
  const valid = auth && location.hash.startsWith('#!') && (route === '/about/' ||
    [...sites.keys()].some(id => route === '/sites/' + encodeURIComponent(id) + '/'));
  // A shared deep link needs a home entry so the Back button stays inside the app.
  const direct = valid && !history.state?.view_main;
  if (location.hash && (!valid || direct)) history.replaceState(null, '', root);
  const app = new Framework7({
    el: '#app', theme: 'ios', darkMode: 'auto',
    routes: [
      { path: '/', pageName: 'home' },
      {
        path: '/about/', el: about, keepAlive: true,
        beforeEnter({ resolve, reject }) {
          if (auth) resolve();
          else reject();
        },
      },
      {
        path: '/sites/:id/', el: detail, keepAlive: true,
        beforeEnter({ to, resolve, reject }) {
          if (sites.has(to.params.id) && signedIn()) resolve();
          else reject();
        },
      },
    ],
  });
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  view = app.views.create('.view-main', {
    init: false, url: '/', browserHistory: true, browserHistoryStoreHistory: false,
    browserHistoryRoot: root,
    transition: 'subtle',
    iosSwipeBackAnimateShadow: false,
    iosSwipeBackAnimateOpacity: false,
    animate: motion.matches,
    browserHistoryAnimate: motion.matches,
  });
  view.init();
  list.closest('.page').addEventListener('page:beforein', () => savePreferences(''));
  if (direct) view.router.navigate(route, { animate: false });
  else if (standaloneLaunch && auth && sites.has(saved?.site)) {
    view.router.navigate('/sites/' + encodeURIComponent(saved.site) + '/', { animate: false });
  }
  motion.addEventListener('change', ({ matches }) => {
    view.params.animate = matches;
    view.params.browserHistoryAnimate = matches;
  });
}

function finishStartup() {
  if (byId('startup').hidden) return;
  byId('startup').hidden = true;
  byId('app').inert = false;
}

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
    if (auth && saved) {
      if ([1, 7, 30].includes(saved.days)) selectTimeframe(saved.days);
      if (saved.filtered && sites.size) {
        filterSites.setAttribute('aria-pressed', 'true');
        renderSites();
      }
    }
    initializeView();
    updateActivity();
    if (!request) finishStartup();
  }
}

void initialize();

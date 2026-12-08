# Netlitics development

A dependency-free local Netlify Web Analytics prototype. The site picker checks every page of sites available to the signed-in user and only shows sites with accessible Web Analytics. The report adapts the existing analytics-blog-digest rankings for the last 24 hours, 7 days, or 30 days, including ten top pages and sources with at least three hits.

## Run locally

1. Use Node.js 22 or newer.
2. In [Netlify user settings → OAuth applications](https://app.netlify.com/user/applications), register an application with the exact redirect URI `http://localhost:4173/`. The hostname and trailing slash must match. See [Netlify's OAuth example](https://developers.netlify.com/guides/generating-personal-access-tokens-with-netlify-oauth/).
3. Copy `.env.example` to `.env` and set `NETLIFY_CLIENT_ID` to the application's client ID. The browser's implicit flow only needs this public ID.
4. Run `npm start`, open [Netlitics](http://localhost:4173/), and choose **Sign in to Netlify**. Run `npm test` for mocked callback and API tests.

## Deploy to Netlify

1. Register a production OAuth app with the exact redirect URI for your deployed site, such as `https://netlitics.netlify.app/`.
2. Set `NETLIFY_CLIENT_ID` in the Netlify project's build environment to that app's public client ID. The build publishes this value in `config.json`.
3. Deploy the repo. Netlify runs `npm run build` and publishes `dist` as a static site.

## Prototype limits

- The site picker caches verified sites in the browser for seven days, or one hour for an empty list. On the first load after expiry, it checks again before showing the dashboard and falls back to the previous list if the check fails and the session is still valid. **Reload sites** clears the saved list and checks immediately. Analytics reports are fetched fresh, and signing out clears the site cache.

- A random, single-use OAuth state lives in session storage for up to 15 minutes. The callback clears the URL fragment and stores the bearer token in local storage. Sign-out clears the local session. Revoke the application's grant from Netlify if you also want to invalidate access there.
- Local storage makes the token accessible to scripts on this origin. Serve this prototype from a dedicated local origin. For a shared deployment, consider an authorization-code flow with server-side token storage.
- The [public Sites API schema](https://open-api.netlify.com/) has no documented analytics-enabled field. Discovery checks the Web Analytics page ranking for each site in batches of four. A valid response qualifies even if there is no traffic. HTTP 401, 402, 403, and 404 omit the site because analytics is unavailable to this session. If no site qualifies and any analytics request returns HTTP 401, the app reports that analytics rejected access while keeping the Sites API session. Other failures surface as errors.
- The digest's `analytics.services.netlify.com/v2` rankings are undocumented. Whether those routes accept an OAuth application token for your selected site still needs a live signed-in check. The two upstream endpoints passed unauthenticated CORS preflights for `http://localhost:4173` with the Authorization header. Full OAuth consent and authenticated browser responses require a registered client ID and account access.

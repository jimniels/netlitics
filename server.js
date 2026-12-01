import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/netlify.js', ['netlify.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
  ['/favicon.ico', ['favicon.ico', 'image/x-icon']],
  ['/favicon-32.png', ['favicon-32.png', 'image/png']],
  ['/apple-touch-icon.png', ['apple-touch-icon.png', 'image/png']],
  ['/icon-192.png', ['icon-192.png', 'image/png']],
  ['/icon-512.png', ['icon-512.png', 'image/png']],
  ['/site.webmanifest', ['site.webmanifest', 'application/manifest+json']],
]);

createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; manifest-src 'self'; connect-src 'self' https://api.netlify.com https://analytics.services.netlify.com; base-uri 'none'; frame-ancestors 'none'");
  const path = request.url.split('?')[0];
  if (request.method !== 'GET') {
    response.writeHead(405, { Allow: 'GET' }).end();
  } else if (path === '/config.json') {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ clientId: process.env.NETLIFY_CLIENT_ID?.trim() || '' }));
  } else if (assets.has(path)) {
    const [file, type] = assets.get(path);
    try {
      const body = await readFile(new URL('public/' + file, import.meta.url));
      response.writeHead(200, { 'Content-Type': type }).end(body);
    } catch {
      response.writeHead(500).end('Unable to load asset');
    }
  } else {
    response.writeHead(404).end();
  }
}).listen(4173, 'localhost', () => console.log('Netlitics running at http://localhost:4173/'));

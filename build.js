import { cp, writeFile } from 'node:fs/promises';

const clientId = process.env.NETLIFY_CLIENT_ID?.trim();
if (!clientId) {
  throw new Error('Set NETLIFY_CLIENT_ID in the build environment.');
}

await cp('public', 'dist', { recursive: true });
await writeFile('dist/config.json', JSON.stringify({ clientId }) + '\n');

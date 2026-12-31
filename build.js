import { cp, writeFile } from 'node:fs/promises';

const clientId = process.env.NETLIFY_CLIENT_ID?.trim();
if (!clientId) {
  throw new Error('Set NETLIFY_CLIENT_ID in the build environment.');
}

await cp('public', 'dist', { recursive: true });
await writeFile('dist/config.json', JSON.stringify({ clientId }) + '\n');
for (const ext of ['js', 'css']) {
  const file = 'framework7-bundle.min.' + ext;
  await cp('node_modules/framework7/' + file, 'dist/' + file);
}

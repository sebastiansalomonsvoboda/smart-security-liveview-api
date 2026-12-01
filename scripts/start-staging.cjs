const path = require('node:path');
const { Miniflare } = require('miniflare');

const key = process.env.WINDY_STAGING_API_KEY;
if (!key) {
  console.error('Set WINDY_STAGING_API_KEY through the local environment.');
  process.exit(1);
}

const worker = new Miniflare({
  modules: true,
  scriptPath: path.join(__dirname, '..', 'worker.mjs'),
  compatibilityDate: process.env.STAGING_COMPATIBILITY_DATE || '2026-08-06',
  host: '127.0.0.1',
  port: 8789,
  bindings: { WINDY_API_KEY: key }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { void worker.dispose(); });
}
worker.ready.then(url => console.log('Private staging:', url.origin)).catch(async () => {
  console.error('The local Workers runtime could not start.');
  await worker.dispose();
  process.exitCode = 1;
});

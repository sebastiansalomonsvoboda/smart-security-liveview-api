import assert from 'node:assert/strict';

const origin = new URL(process.argv[2] || 'https://v134-windy-staging-liveview.smart-security.workers.dev');
assert.ok(origin.protocol === 'https:' && !origin.username && !origin.password &&
  /^(?:v134-windy-staging-liveview|liveview-v134-staging)\.[a-z0-9-]+\.workers\.dev$/.test(origin.host),
'Use the HTTPS workers.dev URL of the V134 branch preview or the separate staging Worker.');

const lat = 47.5;
const lon = 8.73;
const knownCameraId = process.argv[3];
const matched = new Map();
let failed = false;

function distance(camera) {
  const { latitude, longitude } = camera.location ?? {};
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return Infinity;
  const radians = Math.PI / 180;
  const a = Math.sin((latitude - lat) * radians / 2) ** 2 +
    Math.cos(lat * radians) * Math.cos(latitude * radians) *
    Math.sin((longitude - lon) * radians / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, a)));
}

for (const radius of [1, 5, 10, 25]) {
  try {
    let offset = 0;
    let pages = 0;
    const ids = new Set();
    while (offset !== null) {
      const url = new URL('/cameras', origin);
      url.search = new URLSearchParams({ lat, lon, radius, offset, providers: 'windy' });
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) });
      const body = await response.json();
      const windy = body.providerResults?.find(provider => provider.id === 'windy');
      const upstreamStatus = Number.isInteger(windy?.upstreamStatus) ? ' / Windy HTTP ' + windy.upstreamStatus : '';
      assert.ok(response.ok && windy?.status === 'ok', 'Worker HTTP ' + response.status + upstreamStatus);
      assert.equal(body.version, 'v134.1');
      assert.equal(body.diagnostics?.radius, radius);
      assert.equal(body.diagnostics?.upstreamRadius, Math.max(radius, 10));
      assert.equal(body.diagnostics?.offset, offset);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('access-control-allow-origin'), 'https://app.smart-security.workers.dev');
      assert.ok(Array.isArray(body.webcams), 'Legacy webcams field missing.');
      assert.ok(Object.hasOwn(body, 'total'), 'Legacy total field missing.');
      for (const camera of body.webcams) {
        assert.ok(Number.isSafeInteger(camera.id) && camera.provider === 'windy' && camera.status === 'active',
          'Invalid Windy camera record.');
        if (radius < 10) assert.ok(distance(camera) <= radius, 'Camera outside the selected radius.');
        ids.add(camera.id);
        const titleMatches = /\broter turm\b|\bred tower\b/iu.test(camera.title ?? '');
        if (knownCameraId ? String(camera.id) === knownCameraId : titleMatches) {
          const entry = matched.get(camera.id) ?? { radii: [], distance: distance(camera) };
          if (!entry.radii.includes(radius)) entry.radii.push(radius);
          matched.set(camera.id, entry);
        }
      }
      pages++;
      const next = body.nextOffset;
      assert.ok(next === null || Number.isInteger(next) && next > offset && next <= 1000,
        'Invalid legacy pagination offset.');
      offset = next;
    }
    if (radius >= 10) assert.ok(ids.size > 0, 'Expected an active Windy feed in the Winterthur area.');
    console.log(`${radius} km: PASS · ${ids.size} active cameras · ${pages} page(s)`);
  } catch (error) {
    failed = true;
    const reason = error?.code === 'ERR_ASSERTION' ? error.message : 'Request failed or response was invalid.';
    console.error(`${radius} km: FAIL · ${reason}`);
  }
}

if (matched.size) {
  for (const [id, entry] of matched) {
    const location = Number.isFinite(entry.distance) ? `${entry.distance.toFixed(2)} km from search centre` : 'distance unknown';
    console.log(`Roter Turm candidate: Windy ID ${id} · ${entry.radii.join(', ')} km searches · ${location}`);
  }
} else {
  console.error('Roter Turm: no confirmed ID or matching camera title in Windy results. Check the Roundshot source separately.');
  failed = true;
}

if (failed) process.exitCode = 1;

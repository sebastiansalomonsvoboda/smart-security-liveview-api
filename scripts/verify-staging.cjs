const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { Miniflare, createFetchMock } = require('miniflare');

const project = path.join(__dirname, '..');
const origin = 'https://api.windy.com';
const upstreamPath = '/webcams/api/v3/webcams';

function createStaging(t, scriptPath = path.join(project, 'worker.mjs'), outboundService) {
  const fetchMock = createFetchMock();
  fetchMock.disableNetConnect();
  const worker = new Miniflare({
    ...(outboundService ? { outboundService } : { fetchMock }),
    modules: true,
    modulesRoot: path.dirname(scriptPath),
    scriptPath,
    compatibilityDate: process.env.STAGING_COMPATIBILITY_DATE || '2026-08-06',
    host: '127.0.0.1',
    port: 0,
    bindings: { WINDY_API_KEY: 'local-fixture-only' }
  });
  t.after(() => worker.dispose());
  return { worker, fetchMock };
}

function upstreamQuery(radius, offset = 0) {
  return '?' + new URLSearchParams({
    nearby: '47.5,8.73,' + radius, limit: '50', offset: String(offset),
    include: 'images,location,player,urls,categories'
  });
}

function search(worker, radius, offset = 0) {
  return worker.dispatchFetch('http://localhost/cameras?' + new URLSearchParams({
    lat: 47.5, lon: 8.73, radius, offset
  }));
}

const fixture = (webcamId, latitude) => ({
  webcamId, title: 'Test fixture', status: 'active', location: { latitude, longitude: 8.73 }
});

test('isolated Workers runtime serves 1, 5, 10 and 25 km and preserves legacy offset fields', async t => {
  const { worker, fetchMock } = createStaging(t);
  const upstream = fetchMock.get(origin);
  for (const [radius, expectedIds] of [[1, [1]], [5, [1, 2]], [10, [1, 2, 3]], [25, [1, 2, 3]]]) {
    upstream.intercept({
      path: upstreamPath + upstreamQuery(Math.max(radius, 10)),
      headers: { 'x-windy-api-key': 'local-fixture-only' }
    }).reply(200, { total: 4, webcams: [fixture(1, 47.5), fixture(2, 47.52), fixture(3, 47.56)] });
    const response = await search(worker, radius);
    assert.equal(response.status, 200, radius + ' km');
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://app.smart-security.workers.dev');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(body.diagnostics.radius, radius);
    assert.equal(body.nextOffset, 3);
    assert.equal(body.total, radius < 10 ? null : 4);
    assert.deepEqual(body.webcams.map(camera => camera.id), expectedIds);
  }
  upstream.intercept({ path: upstreamPath + upstreamQuery(25, 3) })
    .reply(200, { total: 4, webcams: [fixture(4, 47.55)] });
  const page = await (await search(worker, 25, 3)).json();
  assert.equal(page.nextOffset, null);
  assert.equal(page.diagnostics.offset, 3);
  assert.deepEqual(page.webcams.map(camera => camera.id), [4]);
  fetchMock.assertNoPendingInterceptors();
});

test('historical V134 fails before an ordinary Windy response can be fetched', {
  skip: !process.env.DIAGNOSTIC_WORKER || !process.env.V134_WORKER
}, async t => {
  for (const [scriptPath, broken] of [
    [process.env.DIAGNOSTIC_WORKER, false],
    [process.env.V134_WORKER, true],
    [path.join(project, 'worker.mjs'), false]
  ]) {
    const { worker, fetchMock } = createStaging(t, scriptPath);
    const upstream = fetchMock.get(origin);
    upstream.intercept({ path: upstreamPath + upstreamQuery(10) })
      .reply(200, { total: 1, webcams: [fixture(1, 47.5)] });
    const response = await search(worker, 10);
    const body = await response.json();
    assert.equal(response.status, broken ? 502 : 200, scriptPath);
    if (broken) {
      assert.equal(body.error, 'API nicht erreichbar');
      assert.equal(body.providerResults[0].status, 'unavailable');
      assert.equal(fetchMock.pendingInterceptors().length, 1);
    } else {
      assert.deepEqual(body.webcams.map(camera => camera.id), [1]);
      fetchMock.assertNoPendingInterceptors();
    }
  }
});

test('uses a Workers-compatible redirect mode and keeps redirects on the Windy origin', async t => {
  let location = upstreamPath + '/';
  const requests = [];
  const { worker } = createStaging(t, undefined, async request => {
    const url = new URL(request.url);
    requests.push(url.pathname);
    assert.equal(url.origin, origin);
    assert.equal(url.searchParams.get('nearby'), '47.5,8.73,10');
    assert.equal(request.headers.get('x-windy-api-key'), 'local-fixture-only');
    if (url.pathname === upstreamPath) return new Response(null, {
      status: 307, headers: { location }
    });
    return Response.json({ total: 1, webcams: [fixture(1, 47.5)] });
  });
  const redirected = await search(worker, 10);
  assert.equal(redirected.status, 200, JSON.stringify((await redirected.json()).providerResults));
  assert.deepEqual(requests, [upstreamPath, upstreamPath + '/']);
  location = 'https://example.test/';
  const rejected = await search(worker, 10);
  assert.equal(rejected.status, 502);
  assert.equal((await rejected.json()).providerResults[0].code, 'invalid_redirect');
  assert.deepEqual(requests, [upstreamPath, upstreamPath + '/', upstreamPath]);
});

test('the Workers runtime itself rejects the redirect mode used by V134', async t => {
  const worker = new Miniflare({
    modules: true, host: '127.0.0.1', port: 0,
    compatibilityDate: process.env.STAGING_COMPATIBILITY_DATE || '2026-08-06',
    script: `export default {
      async fetch() {
        try { new Request('https://api.windy.com/', { redirect: 'error' }); }
        catch (error) { return new Response(error.name + ': ' + error.message); }
        return new Response('Accepted');
      }
    }`
  });
  t.after(() => worker.dispose());
  const response = await worker.dispatchFetch('http://localhost/');
  assert.match(await response.text(), /TypeError: Invalid redirect value/);
});

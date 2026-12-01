import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorker } from '../worker.mjs';
import { providers } from '../providers/index.mjs';

const env = { WINDY_API_KEY: 'unit-test-placeholder' };
const search = (worker, params = {}, bindings = env) => worker.fetch(new Request(
  'https://worker.test/cameras?' + new URLSearchParams({ lat: 47.5, lon: 8.73, radius: 25, ...params })
), bindings);
const fixture = id => ({ webcamId: id, status: 'active', title: 'Test fixture' });

for (const [name, lat, lon] of [
  ['Winterthur', 47.50, 8.73], ['Dubai', 25.2048, 55.2708], ['New York', 40.7128, -74.006]
]) {
  test(`Windy search, deduplication and pagination from ${name}`, async () => {
    const worker = createWorker(providers, async (url, options) => {
      assert.equal(url.origin + url.pathname, 'https://api.windy.com/webcams/api/v3/webcams');
      assert.equal(url.searchParams.get('nearby'), `${lat},${lon},25`);
      assert.equal(options.headers['x-windy-api-key'], env.WINDY_API_KEY);
      assert.equal(options.redirect, 'manual');
      assert.deepEqual(url.searchParams.get('include').split(','), ['images', 'location', 'player', 'urls', 'categories']);
      const offset = url.searchParams.get('offset');
      if (offset === '0') return Response.json({
        total: 5, webcams: [fixture(1), fixture(1), null, { webcamId: 2, status: 'inactive' }]
      });
      assert.equal(offset, '4');
      return Response.json({ total: 5, webcams: [fixture(3)] });
    });

    const response = await search(worker, { lat, lon, providers: 'windy' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const first = await response.json();
    assert.equal(first.total, 5);
    assert.equal(first.nextOffset, 4);
    assert.equal(first.webcams.length, 1);
    assert.equal(first.webcams[0].providerName, 'Windy');
    assert.equal(first.webcams[0].sourceId, 'windy:1');
    assert.equal(first.diagnostics.statuses.missing, 1);
    const last = await (await search(worker, { lat, lon, providers: 'windy', cursor: first.nextCursor })).json();
    assert.equal(last.nextCursor, null);
    assert.deepEqual(last.webcams.map(camera => camera.id), [3]);
  });
}

test('registry reports all pending integrations without making upstream requests', async () => {
  const unexpectedRequest = () => assert.fail('unexpected provider request');
  const worker = createWorker(providers, unexpectedRequest);
  const response = await worker.fetch(new Request('https://worker.test/providers'), {});
  const catalog = (await response.json()).providers;
  assert.deepEqual(catalog.map(provider => provider.id),
    ['windy', 'feratel', 'skylinewebcams', 'earthcam', 'roundshot', 'panomax']);
  assert.equal(catalog[0].status, 'not_configured');
  assert.ok(catalog.slice(1).every(provider => provider.status === 'pending_integration'));
  assert.equal((await search(worker, {}, {})).status, 503);
  const pending = await (await search(worker, { providers: 'feratel' })).json();
  assert.equal(pending.providerResults[0].status, 'pending_integration');
  assert.deepEqual(pending.webcams, []);
});

test('validates region, filter, offsets and cursor', async () => {
  const worker = createWorker();
  for (const invalid of [{ lat: '' }, { lon: 181 }, { radius: 2 }, { offset: -1 },
    { providers: 'unknown' }, { cursor: '{"windy":-1}' }, { cursor: 'null' },
    { offset: 0, cursor: '{"windy":4}' }]) {
    assert.equal((await search(worker, invalid)).status, 400);
  }
});

test('keeps successful provider results and retries the failing provider independently', async () => {
  const calls = [];
  const first = {
    id: 'first', name: 'First fixture', configured: () => true,
    async search() {
      calls.push('first');
      return { webcams: [{ id: 1 }], nextOffset: null };
    }
  };
  const second = {
    id: 'second', name: 'Second fixture', configured: () => true,
    async search() {
      calls.push('second');
      if (calls.length === 2) throw new Error('fixture failure');
      return { webcams: [{ id: 1 }], nextOffset: null };
    }
  };
  const worker = createWorker([first, second]);
  const response = await search(worker);
  assert.equal(response.status, 200);
  const partial = await response.json();
  assert.deepEqual(partial.providerResults.map(result => result.status), ['ok', 'unavailable']);
  assert.deepEqual(partial.webcams.map(camera => camera.sourceId), ['first:1']);
  const retry = await (await search(worker, { cursor: partial.nextCursor })).json();
  assert.deepEqual(retry.webcams.map(camera => camera.sourceId), ['second:1']);
  assert.deepEqual(calls, ['first', 'second', 'second']);
});

test('merges camera-specific detail URLs and retains distinct camera IDs at the same location', async () => {
  const registry = ['a', 'b'].map(id => ({
    id, name: id, configured: () => true,
    async search() {
      return { nextOffset: null, webcams: [
        { id: 1, title: 'Same', urls: { detail: 'https://camera.test/detail?camera=1#' + id } },
        { id: 2, title: 'Same', location: { latitude: 0, longitude: 0 } }
      ] };
    }
  }));
  const data = await (await search(createWorker(registry))).json();
  assert.equal(data.webcams.length, 3);
  assert.deepEqual(data.webcams[0].sources.map(source => source.id), ['a:1', 'b:1']);
});

test('maps Windy HTTP and response failures to 502', async () => {
  for (const response of [new Response('', { status: 429 }), Response.json({ webcams: null }),
    new Response('not JSON')]) {
    const result = await search(createWorker(providers, async () => response));
    assert.equal(result.status, 502);
    assert.equal((await result.json()).providerResults[0].status, 'unavailable');
  }
});

test('keeps the existing upstream radii', async () => {
  for (const radius of [10, 25, 50, 100, 250]) {
    const worker = createWorker(providers, async url => {
      assert.equal(url.searchParams.get('nearby'), '47.5,8.73,' + radius);
      return Response.json({ total: 0, webcams: [] });
    });
    assert.equal((await search(worker, { radius })).status, 200);
  }
});

test('filters 1 km and 5 km searches using coordinates and paginates upstream candidates', async () => {
  const camera = (id, latitude, longitude = 179.998) => ({ ...fixture(id), location: { latitude, longitude } });
  const worker = createWorker(providers, async url => {
    assert.equal(url.searchParams.get('nearby'), '0,179.998,10');
    const webcams = url.searchParams.get('offset') === '0'
      ? [camera(1, 0.009), camera(2, 0.05), fixture(3), camera(4, 91)]
      : [camera(5, 0, -179.998), camera(6, 0.044)];
    return Response.json({ total: 6, webcams });
  });
  for (const [radius, ids] of [[1, [5]], [5, [1, 5, 6]]]) {
    const params = { lat: 0, lon: 179.998, radius };
    const first = await (await search(worker, params)).json();
    assert.equal(first.total, null);
    assert.equal(first.diagnostics.radius, radius);
    assert.equal(first.diagnostics.upstreamRadius, 10);
    assert.equal(first.nextOffset, 4);
    const last = await (await search(worker, { ...params, cursor: first.nextCursor })).json();
    assert.equal(last.nextCursor, null);
    assert.deepEqual([...first.webcams, ...last.webcams].map(camera => camera.id), ids);
  }
});

test('follows same-origin Windy redirects and retains each requested search radius', async () => {
  for (const radius of [1, 5, 10, 25]) {
    let calls = 0;
    const worker = createWorker(providers, async (url, options) => {
      calls++;
      assert.equal(options.headers['x-windy-api-key'], env.WINDY_API_KEY);
      assert.equal(options.redirect, 'manual');
      assert.equal(url.searchParams.get('nearby'), '47.5,8.73,' + Math.max(10, radius));
      if (calls === 1) return new Response(null, {
        status: 307, headers: { location: url.pathname + '/' }
      });
      assert.ok(url.pathname.endsWith('/'));
      return Response.json({ total: 1, webcams: [
        { ...fixture(1), location: { latitude: 47.5, longitude: 8.73 } }
      ] });
    });
    const response = await search(worker, { radius });
    assert.equal(response.status, 200);
    assert.equal(calls, 2);
    assert.equal((await response.json()).webcams.length, 1);
  }
});

test('never forwards the Windy credential across origins or to an invalid redirect', async () => {
  for (const location of ['https://example.test/', 'http://api.windy.com/',
    'https://user@api.windy.com/', 'https://[invalid', null]) {
    let calls = 0;
    const worker = createWorker(providers, async () => {
      calls++;
      return new Response(null, { status: 302, headers: location ? { location } : {} });
    });
    const response = await search(worker);
    assert.equal(response.status, 502);
    assert.equal(calls, 1);
    const body = await response.json();
    assert.equal(body.providerResults[0].code, 'invalid_redirect');
    assert.equal(body.providerResults[0].upstreamStatus, 302);
  }
});

test('caps redirect loops and reports failure without exposing remote content', async () => {
  let calls = 0;
  const worker = createWorker(providers, async url => {
    calls++;
    return new Response(env.WINDY_API_KEY, { status: 301, headers: { location: url.href } });
  });
  const response = await search(worker);
  assert.equal(response.status, 502);
  assert.equal(calls, 4);
  const body = await response.text();
  assert.match(body, /redirect_limit/);
  assert.ok(!body.includes(env.WINDY_API_KEY));
});

test('distinguishes upstream HTTP errors, invalid JSON and transport failures safely', async () => {
  for (const [request, code, upstreamStatus] of [
    [async () => new Response(env.WINDY_API_KEY, { status: 401 }), 'upstream_http', 401],
    [async () => new Response(env.WINDY_API_KEY, { status: 429 }), 'upstream_http', 429],
    [async () => new Response(env.WINDY_API_KEY), 'invalid_response', undefined],
    [async () => { throw new Error(env.WINDY_API_KEY); }, 'upstream_request_failed', undefined]
  ]) {
    const response = await search(createWorker(providers, request));
    assert.equal(response.status, 502);
    const body = await response.text();
    assert.ok(!body.includes(env.WINDY_API_KEY));
    const [windy] = JSON.parse(body).providerResults;
    assert.equal(windy.code, code);
    assert.equal(windy.upstreamStatus, upstreamStatus);
  }
});

test('reports an expired upstream request and preserves its retry cursor', async t => {
  t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort());
  const worker = createWorker(providers, async (_url, { signal }) => signal.throwIfAborted());
  const response = await search(worker, { offset: 4 });
  assert.equal(response.status, 502);
  const data = await response.json();
  assert.equal(data.providerResults[0].status, 'timeout');
  assert.equal(data.providerResults[0].code, 'upstream_timeout');
  assert.equal(data.nextCursor, '{"windy":4}');
});

test('keeps the diagnostic-1 HTTP error message for a Windy-only request', async () => {
  const response = await search(createWorker(providers, async () => new Response(null, { status: 429 })));
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.equal(body.error, 'Windy API: 429');
  assert.equal(body.providerResults[0].upstreamStatus, 429);
});

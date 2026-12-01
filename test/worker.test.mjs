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
      assert.equal(options.redirect, 'error');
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
  for (const invalid of [{ lat: '' }, { lon: 181 }, { radius: 5 }, { offset: -1 },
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

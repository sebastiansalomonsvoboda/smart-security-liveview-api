import assert from 'node:assert/strict';
import worker from '../worker.mjs';

if (!process.env.WINDY_API_KEY) {
  process.stderr.write('WINDY_API_KEY is required for a live smoke test.\n');
  process.exit(1);
}

for (const [name, lat, lon] of [
  ['Winterthur', 47.50, 8.73], ['Dubai', 25.2048, 55.2708], ['New York', 40.7128, -74.006]
]) {
  const query = new URLSearchParams({ lat, lon, radius: 25, providers: 'windy' });
  const response = await worker.fetch(new Request('https://localhost/cameras?' + query), process.env);
  assert.equal(response.status, 200, name + ' Windy response');
  const data = await response.json();
  assert.equal(data.providerResults[0].status, 'ok');
  assert.ok(data.webcams.every(camera => camera.provider === 'windy' && camera.status === 'active'));
  console.log(`${name}: ${data.webcams.length} active cameras on the first page`);
}

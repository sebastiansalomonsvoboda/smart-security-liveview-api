const endpoint = 'https://liveview.smart-security.workers.dev/cameras';
const latitude = 47.5;
const longitude = 8.73;

for (const radius of [1, 5, 10, 25]) {
  try {
    const query = new URLSearchParams({ lat: latitude, lon: longitude, radius, providers: 'windy' });
    const response = await fetch(endpoint + '?' + query, {
      signal: AbortSignal.timeout(20000), redirect: 'error'
    });
    const data = await response.json();
    const result = data.providerResults?.find(provider => provider.id === 'windy');
    const inRange = camera => {
      const { latitude: lat, longitude: lon } = camera.location ?? {};
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
      const radians = Math.PI / 180;
      const a = Math.sin((lat - latitude) * radians / 2) ** 2 +
        Math.cos(lat * radians) * Math.cos(latitude * radians) *
        Math.sin((lon - longitude) * radians / 2) ** 2;
      return 12742 * Math.asin(Math.sqrt(Math.min(1, a))) <= radius;
    };
    const ok = response.ok && result?.status === 'ok' && result.diagnostics?.radius === radius &&
      result.diagnostics?.upstreamRadius === Math.max(10, radius) && Array.isArray(data.webcams) &&
      data.webcams.every(camera => camera.provider === 'windy' && camera.status === 'active' &&
        (radius >= 10 || inRange(camera)));
    const status = result?.status === 'ok' ? 'ok' : 'not ok';
    const upstream = Number.isInteger(result?.upstreamStatus) ? ` · Upstream HTTP ${result.upstreamStatus}` : '';
    console.log(`${radius} km · HTTP ${response.status}${upstream} · Windy ${status} · ${ok ? 'PASS' : 'FAIL'}`);
    if (!ok) process.exitCode = 1;
  } catch {
    console.error(`${radius} km · production endpoint unavailable or invalid JSON`);
    process.exitCode = 1;
  }
}

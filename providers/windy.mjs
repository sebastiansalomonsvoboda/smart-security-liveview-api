import { ProviderFailure } from './failure.mjs';

const ENDPOINT = 'https://api.windy.com/webcams/api/v3/webcams';
const LIMIT = 50;
const BASE_RADIUS_KM = 10;
const RADIANS = Math.PI / 180;

function withinRadius(location, lat, lon, radius) {
  const { latitude, longitude } = location ?? {};
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return false;

  const a = Math.sin((latitude - lat) * RADIANS / 2) ** 2 +
    Math.cos(lat * RADIANS) * Math.cos(latitude * RADIANS) *
    Math.sin((longitude - lon) * RADIANS / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, a))) <= radius;
}

async function fetchWindy(url, key, request, signal) {
  const origin = url.origin;
  const redirects = [301, 302, 303, 307, 308];
  for (let hop = 0; hop <= 3; hop++) {
    const response = await request(url, {
      headers: { 'x-windy-api-key': key },
      redirect: 'manual',
      signal
    });
    if (!redirects.includes(response.status)) return response;

    const location = response.headers.get('location');
    await response.body?.cancel();
    let target;
    try {
      if (location) target = new URL(location, url);
    } catch {
      throw new ProviderFailure('invalid_redirect', response.status);
    }
    if (!target || target.username || target.password || target.origin !== origin) {
      throw new ProviderFailure('invalid_redirect', response.status);
    }
    if (hop === 3) throw new ProviderFailure('redirect_limit', response.status);
    // Preserve search parameters when Windy redirects to a canonical path.
    for (const [name, value] of url.searchParams) target.searchParams.set(name, value);
    url = target;
  }
}

export const windy = {
  id: 'windy',
  name: 'Windy',
  configured: env => Boolean(env.WINDY_API_KEY),
  async search({ lat, lon, radius, offset }, env, request, signal) {
    // Use the existing upstream radius for small searches and enforce the exact radius locally.
    const upstreamRadius = Math.max(BASE_RADIUS_KM, radius);
    const needsDistanceFilter = upstreamRadius !== radius;
    const url = new URL(ENDPOINT);
    url.search = new URLSearchParams({
      nearby: `${lat},${lon},${upstreamRadius}`,
      limit: String(LIMIT),
      offset: String(offset),
      include: 'images,location,player,urls,categories'
    });
    const response = await fetchWindy(url, env.WINDY_API_KEY, request, signal);
    if (!response.ok) {
      await response.body?.cancel();
      throw new ProviderFailure('upstream_http', response.status);
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw new ProviderFailure('invalid_response');
    }
    if (!Array.isArray(data?.webcams)) throw new ProviderFailure('invalid_response');

    const statuses = Object.create(null);
    const webcams = [];
    for (const camera of data.webcams) {
      const status = typeof camera?.status === 'string' ? camera.status : 'missing';
      statuses[status] = (statuses[status] || 0) + 1;
      if (status !== 'active' || !Number.isSafeInteger(camera.webcamId)) continue;
      if (needsDistanceFilter && !withinRadius(camera.location, lat, lon, radius)) continue;
      webcams.push({
        id: camera.webcamId,
        title: camera.title,
        images: camera.images,
        urls: { detail: camera.urls?.detail },
        lastUpdatedOn: camera.lastUpdatedOn,
        player: camera.player,
        status,
        location: camera.location,
        categories: camera.categories
      });
    }

    const received = data.webcams.length;
    const upstreamTotal = Number.isSafeInteger(data.total) && data.total >= 0 ? data.total : null;
    const next = offset + received;
    return {
      webcams, total: needsDistanceFilter ? null : upstreamTotal,
      nextOffset: received && next <= 1000 && (upstreamTotal === null ? received === LIMIT : next < upstreamTotal)
        ? next : null,
      diagnostics: { radius, upstreamRadius, offset, received, active: webcams.length, statuses }
    };
  }
};

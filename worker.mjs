import { searchCameras } from './engine.mjs';
import { providers, providerStatus } from './providers/index.mjs';

const VERSION = 'v134.1';
const RADII = [1, 5, 10, 25, 50, 100, 250];
const validOffset = value => Number.isInteger(value) && value >= 0 && value <= 1000;

function readOffsets(params, selected) {
  if (!params.has('cursor')) {
    const offset = Number(params.get('offset') || 0);
    if (!validOffset(offset)) return null;
    return Object.fromEntries(selected.map(provider => [provider.id, offset]));
  }
  const cursor = params.get('cursor');
  if (params.has('offset') || cursor.length > 512) return null;
  try {
    const offsets = JSON.parse(cursor);
    if (Object.keys(offsets).length === selected.length && selected.every(({ id }) =>
      Object.hasOwn(offsets, id) && (offsets[id] === null || validOffset(offsets[id]))
    )) return offsets;
  } catch {
    return null;
  }
  return null;
}

export function createWorker(registry = providers, request = (...args) => fetch(...args)) {
  return {
    async fetch(req, env) {
      const headers = {
        'Access-Control-Allow-Origin': env.LIVEVIEW_WEB_ORIGIN || 'https://app.smart-security.workers.dev',
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      };
      const out = (data, status = 200) => Response.json(data, { status, headers });
      const { pathname, searchParams } = new URL(req.url);
      if (req.method !== 'GET') return out({ error: 'GET required' }, 405);

      const catalog = () => registry.map(provider => ({
        id: provider.id, name: provider.name, status: providerStatus(provider, env)
      }));
      if (pathname === '/providers') return out({ version: VERSION, providers: catalog() });
      if (pathname !== '/cameras') return out({ error: 'Not found' }, 404);

      const values = ['lat', 'lon', 'radius'].map(key => searchParams.get(key));
      const [lat, lon, radius] = values.map(Number);
      if (values.some(value => !value?.trim()) || !Number.isFinite(lat) || !Number.isFinite(lon) ||
          Math.abs(lat) > 90 || Math.abs(lon) > 180 || !RADII.includes(radius)) {
        return out({ error: 'Invalid region or offset' }, 400);
      }

      const filter = searchParams.get('providers');
      const ids = filter && filter !== 'all' ? new Set(filter.split(',')) : null;
      const selected = registry.filter(provider => ids ? ids.has(provider.id) : provider.search);
      if (ids && selected.length !== ids.size) return out({ error: 'Unknown provider' }, 400);
      const offsets = readOffsets(searchParams, selected);
      if (!offsets) return out({ error: 'Invalid region or offset' }, 400);

      const data = await searchCameras(selected, { lat, lon, radius }, offsets, env, request);
      const statuses = data.providerResults.map(provider => provider.status);
      const successes = statuses.includes('ok') || statuses.includes('complete');
      const unavailable = statuses.some(status => ['unavailable', 'timeout'].includes(status));
      const missingKey = statuses.includes('not_configured');
      const status = successes ? 200 : unavailable ? 502 : missingKey ? 503 : 200;
      const windyFailure = data.providerResults.length === 1 && data.providerResults[0].id === 'windy'
        ? data.providerResults[0] : null;
      let error;
      if (status === 503) error = 'API nicht konfiguriert';
      if (status === 502) {
        error = windyFailure?.code === 'upstream_http'
          ? 'Windy API: ' + windyFailure.upstreamStatus : 'API nicht erreichbar';
      }
      return out({ version: VERSION, providers: catalog(), ...data, error }, status);
    }
  };
}

export default createWorker();

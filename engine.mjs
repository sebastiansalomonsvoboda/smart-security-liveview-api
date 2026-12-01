import { ProviderFailure } from './providers/failure.mjs';
import { providerStatus } from './providers/index.mjs';

function canonicalUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    url.hash = '';
    url.searchParams.sort();
    return url.href;
  } catch {
    return null;
  }
}

// A provider ID or camera-specific detail URL is stronger evidence than proximity or a title.
function deduplicate(pages) {
  const groups = new Map();
  for (const { provider, page } of pages) {
    for (const camera of page.webcams) {
      const sourceId = `${provider.id}:${camera.id}`;
      const source = { id: sourceId, provider: provider.id, name: provider.name, url: camera.urls?.detail };
      const keys = [sourceId, canonicalUrl(camera.urls?.detail)].filter(Boolean);
      const matches = new Set(keys.map(key => groups.get(key)).filter(Boolean));
      const group = matches.values().next().value || {
        camera: { ...camera, sourceId, provider: provider.id, providerName: provider.name },
        keys: new Set(),
        sources: new Map()
      };
      for (const match of matches) {
        for (const key of match.keys) group.keys.add(key);
        for (const [id, entry] of match.sources) group.sources.set(id, entry);
      }
      for (const key of keys) group.keys.add(key);
      group.sources.set(sourceId, source);
      for (const key of group.keys) groups.set(key, group);
    }
  }
  return [...new Set(groups.values())].map(({ camera, keys, sources }) => ({
    ...camera, deduplicationKeys: [...keys], sources: [...sources.values()]
  }));
}

export async function searchCameras(selected, region, offsets, env, request) {
  const results = await Promise.all(selected.map(async provider => {
    const offset = offsets[provider.id];
    if (offset === null) return { provider, offset, status: 'complete' };
    const signal = AbortSignal.timeout(15000);
    try {
      const status = providerStatus(provider, env);
      if (status !== 'configured') return { provider, offset, status };
      const page = await provider.search({ ...region, offset }, env, request, signal);
      if (!Array.isArray(page?.webcams) || page.webcams.some(camera => camera?.id == null) ||
          !(page.nextOffset === null ||
            (Number.isInteger(page.nextOffset) && page.nextOffset > offset && page.nextOffset <= 1000))) {
        throw new ProviderFailure('invalid_adapter_result');
      }
      return { provider, offset, status: 'ok', page };
    } catch (failure) {
      if (signal.aborted) return { provider, offset, status: 'timeout', code: 'upstream_timeout' };
      const known = failure instanceof ProviderFailure;
      return {
        provider, offset, status: 'unavailable',
        code: known ? failure.code : 'upstream_request_failed',
        upstreamStatus: known ? failure.upstreamStatus : undefined
      };
    }
  }));
  const pages = results.filter(result => result.status === 'ok');
  const next = Object.fromEntries(results.map(({ provider, page, offset, status }) => [
    provider.id, page ? page.nextOffset : ['unavailable', 'timeout'].includes(status) ? offset : null
  ]));
  const single = results.length === 1 ? pages[0]?.page : undefined;
  return {
    total: single ? single.total : null,
    nextOffset: single?.nextOffset ?? null,
    nextCursor: Object.values(next).some(offset => offset !== null) ? JSON.stringify(next) : null,
    diagnostics: single?.diagnostics,
    providerResults: results.map(({ provider, status, page, code, upstreamStatus }) => ({
      id: provider.id, name: provider.name, status, code, upstreamStatus, total: page?.total, diagnostics: page?.diagnostics
    })),
    webcams: deduplicate(pages)
  };
}

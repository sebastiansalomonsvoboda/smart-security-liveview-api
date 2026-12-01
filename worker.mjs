// V134 provider foundation. Only Windy is authorized and implemented.
const PROVIDERS = Object.freeze([
  { id: 'windy', name: 'Windy', implemented: true },
  { id: 'feratel', name: 'Feratel', implemented: false },
  { id: 'skylinewebcams', name: 'SkylineWebcams', implemented: false },
  { id: 'earthcam', name: 'EarthCam', implemented: false },
  { id: 'roundshot', name: 'Roundshot', implemented: false },
  { id: 'panomax', name: 'PANOMAX', implemented: false }
]);
function providerStatus(env) {
  return PROVIDERS.map(p => ({
    id: p.id, name: p.name,
    status: p.implemented ? (env.WINDY_API_KEY ? 'configured' : 'not_configured') : 'pending_integration'
  }));
}

export default {
  async fetch(req, env) {
    const headers = {
      'Access-Control-Allow-Origin': 'https://app.smart-security.workers.dev',
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    };

    const out = (v, status = 200) =>
      new Response(JSON.stringify(v), { status, headers });

    const u = new URL(req.url);

    if (req.method !== 'GET')
      return out({ error: 'GET required' }, 405);

    if (u.pathname === '/providers') return out({ version: 'v134-foundation', providers: providerStatus(env) });

    if (u.pathname !== '/cameras')
      return out({ error: 'Not found' }, 404);

    const vals = ['lat', 'lon', 'radius'].map(
      k => u.searchParams.get(k)
    );

    const [lat, lon, radius] = vals.map(Number);
    const offset = Number(u.searchParams.get('offset') || 0);

    if (
      vals.some(v => !v?.trim()) ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180 ||
      ![10, 25, 50, 100, 250].includes(radius) ||
      !Number.isInteger(offset) ||
      offset < 0 || offset > 1000
    ) return out({ error: 'Invalid region or offset' }, 400);

    if (!env.WINDY_API_KEY)
      return out({ error: 'API nicht konfiguriert' }, 503);

    const api = new URL(
      'https://api.windy.com/webcams/api/v3/webcams'
    );

    api.search = new URLSearchParams({
      nearby: `${lat},${lon},${radius}`,
      limit: '50',
      offset: String(offset),
      include: 'images,location,player,urls,categories'
    });

    try {
      const r = await fetch(api, {
        headers: {
          'x-windy-api-key': env.WINDY_API_KEY
        }
      });

      if (!r.ok)
        return out({ error: 'Windy API: ' + r.status }, 502);

      const j = await r.json();

      if (!Array.isArray(j.webcams))
        return out({ error: 'Invalid provider response' }, 502);

      const next = offset + j.webcams.length;
      const active = j.webcams.filter(c => c.status === 'active');
      const statuses = Object.create(null);

      for (const c of j.webcams) {
        const s = String(c.status ?? 'missing');
        statuses[s] = (statuses[s] || 0) + 1;
      }

      return out({
        version: 'v134-foundation',
        providers: providerStatus(env),
        total: j.total,
        nextOffset:
          j.webcams.length && next <= 1000 &&
          (Number.isFinite(j.total)
            ? next < j.total
            : j.webcams.length === 50)
            ? next : null,
        diagnostics: {
          radius,
          offset,
          received: j.webcams.length,
          active: active.length,
          statuses
        },
        webcams: active.map(c => ({
          id: c.webcamId,
          provider: 'windy',
          providerName: 'Windy',
          sourceId: 'windy:' + c.webcamId,
          title: c.title,
          images: c.images,
          urls: { detail: c.urls?.detail },
          lastUpdatedOn: c.lastUpdatedOn,
          player: c.player,
          status: c.status,
          location: c.location
        }))
      });
    } catch {
      return out({ error: 'API nicht erreichbar' }, 502);
    }
  }
};

const origin = 'https://sebastiansalomonsvoboda.github.io';

export default {
  async fetch(req, env) {
    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    };

    const out = (v, status = 200) =>
      new Response(JSON.stringify(v), { status, headers });

    if (req.method !== 'GET')
      return out({ error: 'GET required' }, 405);

    const u = new URL(req.url);

    if (u.pathname !== '/cameras')
      return out({ error: 'Not found' }, 404);

    const vals = ['lat', 'lon', 'radius']
      .map(k => u.searchParams.get(k));

    const [lat, lon, radius] = vals.map(Number);

    if (vals.some(v => v === null || v === '') ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        Math.abs(lat) > 90 ||
        Math.abs(lon) > 180 ||
        ![10, 25, 50].includes(radius))
      return out({ error: 'Invalid region' }, 400);

    if (!env.WINDY_API_KEY)
      return out({ error: 'API nicht konfiguriert' }, 503);

    const api = new URL(
      'https://api.windy.com/webcams/api/v3/webcams'
    );

    api.search = new URLSearchParams({
      nearby: `${lat},${lon},${radius}`,
      limit: '20',
      include: 'images,location,player,urls,categories',
      categories: 'landscape,meteo,mountain,coast,lake',
      categoryOperation: 'or'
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

      return out({
        webcams: (j.webcams || [])
          .filter(c => c.status === 'active')
          .map(c => ({
            title: c.title,
            images: c.images,
            urls: c.urls,
            lastUpdatedOn: c.lastUpdatedOn,
            player: c.player
          }))
      });
    } catch {
      return out({ error: 'API nicht erreichbar' }, 502);
    }
  }
};

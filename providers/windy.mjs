const ENDPOINT = 'https://api.windy.com/webcams/api/v3/webcams';
const LIMIT = 50;

export const windy = {
  id: 'windy',
  name: 'Windy',
  configured: env => Boolean(env.WINDY_API_KEY),
  async search({ lat, lon, radius, offset }, env, request, signal) {
    const url = new URL(ENDPOINT);
    url.search = new URLSearchParams({
      nearby: `${lat},${lon},${radius}`,
      limit: String(LIMIT),
      offset: String(offset),
      include: 'images,location,player,urls,categories'
    });
    const response = await request(url, {
      headers: { 'x-windy-api-key': env.WINDY_API_KEY },
      redirect: 'error',
      signal
    });
    if (!response.ok) throw new Error('upstream_http');

    const data = await response.json();
    if (!Array.isArray(data?.webcams)) throw new Error('invalid_response');

    const statuses = Object.create(null);
    const webcams = [];
    for (const camera of data.webcams) {
      const status = typeof camera?.status === 'string' ? camera.status : 'missing';
      statuses[status] = (statuses[status] || 0) + 1;
      if (status !== 'active' || !Number.isSafeInteger(camera.webcamId)) continue;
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
    const total = Number.isSafeInteger(data.total) && data.total >= 0 ? data.total : null;
    const next = offset + received;
    return {
      webcams, total,
      nextOffset: received && next <= 1000 && (total === null ? received === LIMIT : next < total)
        ? next : null,
      diagnostics: { radius, offset, received, active: webcams.length, statuses }
    };
  }
};

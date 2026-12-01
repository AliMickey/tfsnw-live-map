import { decodeFeed, toVehicleList } from '../shared/gtfs-rt.js';

const FEEDS = [
  'https://api.transport.nsw.gov.au/v2/gtfs/vehiclepos/sydneytrains',
  'https://api.transport.nsw.gov.au/v2/gtfs/vehiclepos/metro',
];
const CACHE_SECONDS = 10;

let memo = null;

function json(body, status, maxAge = 0) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
    },
  });
}

export async function vehicles(request, env, ctx) {
  if (!env.TFNSW_API_KEY) return json({ error: 'TFNSW_API_KEY is not configured' }, 500);
  if (memo && memo.expires > Date.now()) return json(memo.body, 200, CACHE_SECONDS);

  const cache = globalThis.caches?.default;
  const cacheKey = new Request(new URL('/api/vehicles', request.url).toString());
  const cached = cache && (await cache.match(cacheKey));
  if (cached) return cached;

  const results = await Promise.all(
    FEEDS.map(async (url) => {
      try {
        const res = await fetch(url, { headers: { Authorization: `apikey ${env.TFNSW_API_KEY}` } });
        if (!res.ok) return { error: `${url.split('/').pop()} returned ${res.status}` };
        return toVehicleList(decodeFeed(new Uint8Array(await res.arrayBuffer())));
      } catch (err) {
        return { error: `${url.split('/').pop()} request failed: ${err.message}` };
      }
    }),
  );
  const ok = results.filter((r) => !r.error);
  const errors = results.filter((r) => r.error).map((r) => r.error);
  if (!ok.length) return json({ error: errors.join('; ') }, 502);

  const merged = { ts: Math.max(...ok.map((r) => r.ts)), vehicles: ok.flatMap((r) => r.vehicles) };
  if (errors.length) merged.errors = errors;
  const body = JSON.stringify(merged);
  memo = { body, expires: Date.now() + CACHE_SECONDS * 1000 };
  const response = json(body, 200, CACHE_SECONDS);
  if (cache) ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/vehicles') return vehicles(request, env, ctx);
    return new Response('Not found', { status: 404 });
  },
};

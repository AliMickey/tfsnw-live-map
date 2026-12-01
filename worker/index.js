import { decodeFeed, toVehicleList } from '../shared/gtfs-rt.js';

const FEED_URL = 'https://api.transport.nsw.gov.au/v2/gtfs/vehiclepos/sydneytrains';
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

  let upstream;
  try {
    upstream = await fetch(FEED_URL, { headers: { Authorization: `apikey ${env.TFNSW_API_KEY}` } });
  } catch (err) {
    return json({ error: `Upstream request failed: ${err.message}` }, 502);
  }
  if (!upstream.ok) return json({ error: `Upstream returned ${upstream.status}` }, 502);

  const body = JSON.stringify(toVehicleList(decodeFeed(new Uint8Array(await upstream.arrayBuffer()))));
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

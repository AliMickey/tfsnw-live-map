import { decodeFeed, toVehicleList } from '../../shared/gtfs-rt.js';

const FEED_URL = 'https://api.transport.nsw.gov.au/v2/gtfs/vehiclepos/sydneytrains';
const CACHE_SECONDS = 10;

function json(body, status, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
    },
  });
}

export async function onRequestGet({ request, env, waitUntil }) {
  if (!env.TFNSW_API_KEY) return json({ error: 'TFNSW_API_KEY is not configured' }, 500);

  const cache = caches.default;
  const cacheKey = new Request(new URL('/api/vehicles', request.url).toString());
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  let upstream;
  try {
    upstream = await fetch(FEED_URL, { headers: { Authorization: `apikey ${env.TFNSW_API_KEY}` } });
  } catch (err) {
    return json({ error: `Upstream request failed: ${err.message}` }, 502);
  }
  if (!upstream.ok) return json({ error: `Upstream returned ${upstream.status}` }, 502);

  const feed = decodeFeed(new Uint8Array(await upstream.arrayBuffer()));
  const response = json(toVehicleList(feed), 200, CACHE_SECONDS);
  waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

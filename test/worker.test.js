import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import worker from '../worker/index.js';

const require = createRequire(import.meta.url);
const { transit_realtime: rt } = require('gtfs-realtime-bindings');

const feed = rt.FeedMessage.encode({
  header: { gtfsRealtimeVersion: '2.0', timestamp: 1700000010 },
  entity: [{
    id: '1',
    vehicle: {
      trip: { tripId: '159B.1697.101.32.A.8.68334035', routeId: 'NSN_1a' },
      position: { latitude: -33.8, longitude: 151.18 },
      timestamp: 1700000000,
      vehicle: { id: '1.2.3.4.5.6.7.8', label: '08:00 Central Station to Hornsby Station' },
    },
  }],
}).finish();

const calls = [];
let failing = new Set();
globalThis.fetch = async (url, init) => {
  calls.push({ url, auth: init.headers.Authorization });
  return failing.has(url.split('/').pop()) ? new Response('nope', { status: 503 }) : new Response(feed);
};

const env = { TFNSW_API_KEY: 'secret' };
const ctx = { waitUntil() {} };
const get = (path, e = env) => worker.fetch(new Request(`https://example.workers.dev${path}`), e, ctx);

test('requires the API key', async () => {
  const res = await get('/api/vehicles', {});
  assert.equal(res.status, 500);
});

test('reports upstream failures without caching them', async () => {
  failing = new Set(['sydneytrains', 'metro']);
  const res = await get('/api/vehicles');
  assert.equal(res.status, 502);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match((await res.json()).error, /sydneytrains returned 503; metro returned 503/);
  failing = new Set();
});

test('returns decoded vehicles and reuses them for 10 seconds', async () => {
  calls.length = 0;
  const res = await get('/api/vehicles');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control'), /max-age=10/);
  const body = await res.json();
  assert.equal(body.ts, 1700000010);
  assert.equal(body.vehicles.length, 2);
  assert.equal(body.vehicles[0].route, 'NSN_1a');
  assert.equal(body.errors, undefined);
  assert.deepEqual(calls, [
    { url: 'https://api.transport.nsw.gov.au/v2/gtfs/vehiclepos/sydneytrains', auth: 'apikey secret' },
    { url: 'https://api.transport.nsw.gov.au/v2/gtfs/vehiclepos/metro', auth: 'apikey secret' },
  ]);
  const again = await get('/api/vehicles');
  assert.equal((await again.json()).ts, 1700000010);
  assert.equal(calls.length, 2);
});

test('returns one feed when the other fails', async () => {
  const { vehicles } = await import('../worker/index.js?partial');
  failing = new Set(['metro']);
  const res = await vehicles(new Request('https://example.workers.dev/api/vehicles'), env, ctx);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.vehicles.length, 1);
  assert.deepEqual(body.errors, ['metro returned 503']);
  failing = new Set();
});

test('other paths are not found', async () => {
  const res = await get('/nope');
  assert.equal(res.status, 404);
});

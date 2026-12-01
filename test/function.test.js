import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { onRequestGet } from '../functions/api/vehicles.js';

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

function setup(upstreamStatus = 200) {
  const store = new Map();
  const calls = [];
  globalThis.caches = {
    default: {
      match: async (req) => store.get(req.url)?.clone(),
      put: async (req, res) => { store.set(req.url, res); },
    },
  };
  globalThis.fetch = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization });
    return new Response(upstreamStatus === 200 ? feed : 'nope', { status: upstreamStatus });
  };
  const pending = [];
  const context = {
    request: new Request('https://example.pages.dev/api/vehicles?x=1'),
    env: { TFNSW_API_KEY: 'secret' },
    waitUntil: (p) => pending.push(p),
  };
  return { calls, context, flush: () => Promise.all(pending) };
}

test('returns decoded vehicles and caches the response', async () => {
  const { calls, context, flush } = setup();
  const res = await onRequestGet(context);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control'), /max-age=10/);
  const body = await res.json();
  assert.equal(body.ts, 1700000010);
  assert.equal(body.vehicles[0].route, 'NSN_1a');
  assert.deepEqual(calls, [{ url: 'https://api.transport.nsw.gov.au/v2/gtfs/vehiclepos/sydneytrains', auth: 'apikey secret' }]);
  await flush();
  const again = await onRequestGet(context);
  assert.equal((await again.json()).ts, 1700000010);
  assert.equal(calls.length, 1);
});

test('reports upstream failures without caching them', async () => {
  const { context, flush } = setup(503);
  const res = await onRequestGet(context);
  assert.equal(res.status, 502);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  await flush();
});

test('requires the API key', async () => {
  const { context } = setup();
  const res = await onRequestGet({ ...context, env: {} });
  assert.equal(res.status, 500);
});

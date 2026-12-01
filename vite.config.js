import { defineConfig } from 'vite';
import { decodeFeed, toVehicleList } from './shared/gtfs-rt.js';

const FEED_URL = 'https://api.transport.nsw.gov.au/v2/gtfs/vehiclepos/sydneytrains';

function devApi() {
  return {
    name: 'dev-api',
    configureServer(server) {
      server.middlewares.use('/api/vehicles', async (_req, res) => {
        res.setHeader('content-type', 'application/json');
        const key = process.env.TFNSW_API_KEY;
        if (!key) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: 'Set TFNSW_API_KEY before running npm run dev' }));
          return;
        }
        try {
          const upstream = await fetch(FEED_URL, { headers: { Authorization: `apikey ${key}` } });
          if (!upstream.ok) throw new Error(`Upstream returned ${upstream.status}`);
          const feed = decodeFeed(new Uint8Array(await upstream.arrayBuffer()));
          res.end(JSON.stringify(toVehicleList(feed)));
        } catch (err) {
          res.statusCode = 502;
          res.end(JSON.stringify({ error: err.message }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [devApi()],
  build: { chunkSizeWarningLimit: 2000 },
});

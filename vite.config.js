import { defineConfig } from 'vite';
import { vehicles } from './worker/index.js';

function devApi() {
  return {
    name: 'dev-api',
    configureServer(server) {
      server.middlewares.use('/api/vehicles', async (req, res) => {
        const response = await vehicles(
          new Request(`http://localhost${req.originalUrl}`),
          { TFNSW_API_KEY: process.env.TFNSW_API_KEY },
          { waitUntil() {} },
        );
        res.statusCode = response.status;
        res.setHeader('content-type', 'application/json');
        res.end(await response.text());
      });
    },
  };
}

export default defineConfig({
  plugins: [devApi()],
  build: { chunkSizeWarningLimit: 2000 },
});

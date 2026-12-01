# Sydney Trains Live

Live 3D map of Sydney Trains and NSW TrainLink services, built on Transport for NSW open data.

![Trains around Central and the CBD](docs/screenshot.jpg)

## Deploy (Cloudflare Pages)

1. Get a free API key from the [TfNSW Open Data Hub](https://opendata.transport.nsw.gov.au/).
2. Create a Cloudflare Pages project connected to this repository:
   - Build command: `npm run build`
   - Build output directory: `dist`
3. Add `TFNSW_API_KEY` as a secret under **Settings → Variables and Secrets**, then redeploy.

Optional daily refresh of track data: create a deploy hook under **Settings → Build** and save its URL as the GitHub secret `CF_PAGES_DEPLOY_HOOK`.

## Local development

```bash
npm install
```

```bash
TFNSW_API_KEY=your-key npm run network
```

```bash
TFNSW_API_KEY=your-key npm run dev
```

Tests: `npm test`

## Notes

- Positions are shown about 30 seconds behind the live feed so trains can move smoothly between GPS updates.
- Sydney Metro and light rail are not included.

## Data

Train data © Transport for NSW. Basemap © OpenFreeMap, OpenMapTiles, OpenStreetMap contributors.

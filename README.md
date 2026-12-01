# Sydney Trains Live

Live 3D map of Sydney Trains and NSW TrainLink services, built on Transport for NSW open data.

![Trains around Central and the CBD](docs/screenshot.jpg)

## Deploy (Cloudflare Workers)

1. Get a free API key from the [TfNSW Open Data Hub](https://opendata.transport.nsw.gov.au/).
2. Connect this repository to a Cloudflare Worker named `tfsnw-live-map`. Under **Settings → Build**:
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy`
3. Add `TFNSW_API_KEY` in both places:
   - **Settings → Build → Build variables and secrets** (the build downloads the timetable bundle)
   - **Settings → Variables and Secrets** (the Worker reads live positions)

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

To run the built site with the real Worker, put `TFNSW_API_KEY=your-key` in `.dev.vars`, then run `npm run build && npm run preview`.

Tests: `npm test`

## Notes

- Positions are shown about 30 seconds behind the live feed so trains can move smoothly between GPS updates.
- Sydney Metro and light rail are not included.

## Data

Train data © Transport for NSW. Basemap © OpenFreeMap, OpenMapTiles, OpenStreetMap contributors.

# Sydney Trains Live

Live 3D map of Sydney Trains, NSW TrainLink and Sydney Metro M1 services, built on Transport for NSW open data.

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
- Train models use published car dimensions, door counts and liveries (sources are listed in `src/fleets.js`). Details that aren't published, such as most nose shapes, are generic.
- Trains pull into their timetabled platform at each stop, and the card shows the next stop and platform. Platform positions come from the timetable; live platform changes aren't shown yet. TfNSW publishes no track-level geometry, so the curves from each line into its platforms are approximations. Where a line bends through a station, or a platform is far from the line, trains stay on the line.
- Light rail is not included.

## Data

Train data © Transport for NSW. Basemap © OpenFreeMap, OpenMapTiles, OpenStreetMap contributors.

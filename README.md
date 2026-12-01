# Sydney Trains Live

A live 3D map of every Sydney Trains and NSW TrainLink service, with trains moving along the track in real time, built on Transport for NSW open data.

![Trains around Central and the CBD](docs/screenshot.jpg)

## How it works

- **Track and stations.** At build time, `scripts/build-network.mjs` downloads the Sydney Trains GTFS bundle. It writes `public/data/network.json`, which holds routes, track shapes, stations and vehicle category names. In this bundle, every trip's `shape_id` equals its `route_id`, so a live train's `route_id` points straight at its track. The build also drops stray points, such as one shape that starts in Perth.
- **Live positions.** `functions/api/vehicles.js` is a Cloudflare Pages Function. It fetches the GTFS-realtime vehicle positions with your API key and decodes the protobuf, including TfNSW's per-carriage `consist` extension. It returns compact JSON, cached for 10 seconds, so all visitors share one upstream request.
- **Rendering.** MapLibre GL draws the map. A three.js custom layer draws trains as procedural double-deck, single-deck or locomotive cars. Set type and car count come from the trip ID (for example `…A.8…` is an 8-car Waratah), and each car carries a stripe in its line colour. When zoomed out, trains are enlarged and tinted with their line colour so they stay visible.
- **Motion.** Each GPS fix is snapped onto the train's route shape, and the train glides between fixes. The feed updates each train every 15–40 seconds, and fixes are already about 15 seconds old when published. So the map plays positions about 30 seconds behind the feed, which lets it interpolate between real fixes rather than guess.

## Deploy (Cloudflare Pages)

GitHub Pages can't host this on its own. The TfNSW API needs a key and doesn't send CORS headers, so browsers can't call it directly. The Pages Function acts as the server-side proxy that keeps the key secret.

1. Get a free API key from the [TfNSW Open Data Hub](https://opendata.transport.nsw.gov.au/).
2. In the Cloudflare dashboard, create a Pages project connected to this GitHub repository, with:
   - Build command: `npm run build`
   - Build output directory: `dist`
3. Under **Settings → Variables and Secrets**, add `TFNSW_API_KEY` as a secret. The build uses it to download the timetable bundle, and the function uses it to read live positions.
4. Trigger a new deployment.

### Keeping track data fresh

The network is baked in at build time. To rebuild daily, go to **Settings → Build → Add deploy hook** in Cloudflare, then save the hook URL as a GitHub Actions secret named `CF_PAGES_DEPLOY_HOOK`. `.github/workflows/refresh-network.yml` posts to it every day at 16:17 UTC, which is about 3 am in Sydney. If a live train's route is missing from the baked data, it's snapped to the nearest track instead.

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

The Vite dev server answers `/api/vehicles` itself, using the same decoder. To run the real Pages Function locally, put `TFNSW_API_KEY=your-key` in `.dev.vars`, then:

```bash
npm run build && npm run preview
```

Run the tests with `npm test`.

## Limits

- Positions are shown about 30 seconds behind real time.
- Track geometry comes from GTFS shapes (smoothed), not surveyed track. Trains sit on their route's shape, so trains on parallel tracks can overlap.
- Fixes older than 10 minutes are hidden, because the feed includes some stale vehicles.
- Per-carriage occupancy is only in the feed for some sets. TfNSW documents it for Waratahs.
- Train models are generic shapes, not accurate liveries.
- Empty and out-of-service trains (`RTTA_REV`, `RTTA_DEF`) and non-timetabled movements are hidden by default. The panel has toggles to show them.
- Sydney Metro and light rail aren't included.

## Data

Train data © Transport for NSW, via the Open Data Hub. Basemap © OpenFreeMap, OpenMapTiles and OpenStreetMap contributors.

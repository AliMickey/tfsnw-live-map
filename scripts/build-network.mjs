import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'public/data/network.json');
const FEEDS = [
  { id: 'sydneytrains', url: 'https://api.transport.nsw.gov.au/v1/gtfs/schedule/sydneytrains' },
  { id: 'metro', url: 'https://api.transport.nsw.gov.au/v2/gtfs/schedule/metro', headsigns: true },
];
const WANTED = ['routes.txt', 'shapes.txt', 'stops.txt', 'trips.txt', 'vehicle_categories.txt'];
const MAX_JUMP_M = 50_000;
const SIMPLIFY_M = 1;
const SAME_STATION_M = 600;

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift().map((h) => h.replace(/^﻿/, '').trim());
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

function distance(a, b) {
  const rad = Math.PI / 180;
  const x = (b[0] - a[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad);
  const y = (b[1] - a[1]) * rad;
  return Math.hypot(x, y) * 6371008.8;
}

// Some shapes contain stray points hundreds of km away; keep the longest
// continuous run.
export function cleanShape(points) {
  const parts = [[points[0]]];
  for (let i = 1; i < points.length; i++) {
    if (distance(points[i - 1], points[i]) > MAX_JUMP_M) parts.push([]);
    parts[parts.length - 1].push(points[i]);
  }
  const length = (p) => p.reduce((s, pt, i) => (i ? s + distance(p[i - 1], pt) : 0), 0);
  const best = parts.reduce((a, b) => (length(b) > length(a) ? b : a));
  return best.filter((p, i) => i === 0 || p[0] !== best[i - 1][0] || p[1] !== best[i - 1][1]);
}

// Douglas-Peucker in local metres.
export function simplify(points, tolerance = SIMPLIFY_M) {
  if (points.length < 3) return points;
  const rad = Math.PI / 180;
  const k = Math.cos(points[0][1] * rad) * 6371008.8 * rad;
  const xy = points.map(([lon, lat]) => [lon * k, lat * 6371008.8 * rad]);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = xy[a];
    const dx = xy[b][0] - ax;
    const dy = xy[b][1] - ay;
    const len = Math.hypot(dx, dy) || 1;
    let worst = -1;
    let worstDist = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((xy[i][0] - ax) * dy - (xy[i][1] - ay) * dx) / len;
      if (d > worstDist) { worst = i; worstDist = d; }
    }
    if (worst !== -1) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

// Flat delta-encoded integers at 1e-5 degree precision.
function encode(points) {
  const out = [];
  let px = 0;
  let py = 0;
  for (const [lon, lat] of points) {
    const x = Math.round(lon * 1e5);
    const y = Math.round(lat * 1e5);
    out.push(x - px, y - py);
    px = x;
    py = y;
  }
  return out;
}

function mostCommon(counts) {
  let best = null;
  for (const [key, n] of counts) if (!best || n > best[1]) best = [key, n];
  return best?.[0];
}

export function buildNetwork(feeds) {
  const network = { generated: new Date().toISOString(), routes: {}, shapes: [], stations: [], categories: {}, tripHeadsigns: {} };
  const byGeometry = new Map();

  for (const { files, headsigns } of feeds) {
    const raw = new Map();
    for (const r of parseCsv(files['shapes.txt'])) {
      if (!raw.has(r.shape_id)) raw.set(r.shape_id, []);
      raw.get(r.shape_id).push([+r.shape_pt_sequence, +r.shape_pt_lon, +r.shape_pt_lat]);
    }
    const shapeCache = new Map();
    const shapeIndex = (shapeId) => {
      if (shapeCache.has(shapeId)) return shapeCache.get(shapeId);
      let index = null;
      const pts = raw.get(shapeId);
      if (pts) {
        pts.sort((a, b) => a[0] - b[0]);
        const cleaned = simplify(cleanShape(pts.map((p) => [p[1], p[2]])));
        if (cleaned.length >= 2) {
          const encoded = encode(cleaned);
          const key = encoded.join(',');
          if (!byGeometry.has(key)) {
            byGeometry.set(key, network.shapes.length);
            network.shapes.push(encoded);
          }
          index = byGeometry.get(key);
        }
      }
      shapeCache.set(shapeId, index);
      return index;
    };

    const usage = new Map();
    const headsignCounts = new Map();
    const trips = files['trips.txt'] ? parseCsv(files['trips.txt']) : [];
    for (const t of trips) {
      const key = `${t.route_id}|${t.direction_id || '0'}`;
      if (!usage.has(key)) usage.set(key, new Map());
      usage.get(key).set(t.shape_id, (usage.get(key).get(t.shape_id) || 0) + 1);
      if (headsigns) {
        if (!headsignCounts.has(key)) headsignCounts.set(key, new Map());
        headsignCounts.get(key).set(t.trip_headsign, (headsignCounts.get(key).get(t.trip_headsign) || 0) + 1);
      }
    }

    for (const r of parseCsv(files['routes.txt'])) {
      const dirShapes = {};
      const dirHeadsigns = {};
      for (const dir of ['0', '1']) {
        const key = `${r.route_id}|${dir}`;
        const shapeId = usage.has(key) ? mostCommon(usage.get(key)) : null;
        const index = shapeId != null ? shapeIndex(shapeId) : null;
        if (index != null) dirShapes[dir] = index;
        if (headsignCounts.has(key)) dirHeadsigns[dir] = mostCommon(headsignCounts.get(key));
      }
      const shapes = [...new Set(Object.values(dirShapes))];
      const route = {
        short: r.route_short_name,
        name: r.route_long_name.trim(),
        line: r.route_desc.trim(),
        color: `#${(r.route_color || '888888').toUpperCase()}`,
        agency: r.agency_id,
        type: +r.route_type,
        shape: shapes.length ? shapes[0] : shapeIndex(r.route_id),
      };
      if (shapes.length > 1) route.dirShapes = dirShapes;
      if (Object.keys(dirHeadsigns).length) route.headsigns = dirHeadsigns;
      network.routes[r.route_id] = route;
    }

    if (headsigns) {
      for (const t of trips) {
        const route = network.routes[t.route_id];
        if (t.trip_headsign && route?.headsigns?.[t.direction_id || '0'] !== t.trip_headsign) {
          network.tripHeadsigns[t.trip_id] = t.trip_headsign;
        }
      }
    }

    for (const s of parseCsv(files['stops.txt'])) {
      if (s.location_type !== '1') continue;
      const station = [s.stop_name.replace(/ Station$/, ''), +(+s.stop_lon).toFixed(5), +(+s.stop_lat).toFixed(5)];
      const duplicate = network.stations.some(
        ([name, lon, lat]) => name === station[0] && distance([lon, lat], [station[1], station[2]]) < SAME_STATION_M,
      );
      if (!duplicate) network.stations.push(station);
    }

    if (files['vehicle_categories.txt']) {
      for (const c of parseCsv(files['vehicle_categories.txt'])) network.categories[c.vehicle_category_id] = c.vehicle_category_name;
    }
  }
  return network;
}

async function loadZip(feed) {
  const flag = process.argv.indexOf(`--${feed.id}`);
  if (flag !== -1) return new Uint8Array(await readFile(process.argv[flag + 1]));
  const key = process.env.TFNSW_API_KEY;
  if (!key) throw new Error(`TFNSW_API_KEY is not set (or pass --${feed.id} path/to/bundle.zip)`);
  const res = await fetch(feed.url, { headers: { Authorization: `apikey ${key}` } });
  if (!res.ok) throw new Error(`${feed.id} GTFS download failed: ${res.status} ${res.statusText}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function main() {
  const feeds = [];
  for (const feed of FEEDS) {
    const unzipped = unzipSync(await loadZip(feed), { filter: (f) => WANTED.includes(f.name.split('/').pop()) });
    const files = {};
    for (const [name, data] of Object.entries(unzipped)) files[name.split('/').pop()] = strFromU8(data);
    for (const f of WANTED.slice(0, 3)) if (!files[f]) throw new Error(`${f} missing from ${feed.id} bundle`);
    feeds.push({ files, headsigns: feed.headsigns });
  }

  const network = buildNetwork(feeds);
  await mkdir(dirname(OUT), { recursive: true });
  const json = JSON.stringify(network);
  await writeFile(OUT, json);
  console.log(
    `network.json: ${Object.keys(network.routes).length} routes, ${network.shapes.length} shapes, ` +
      `${network.stations.length} stations, ${(json.length / 1024).toFixed(0)} KiB`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

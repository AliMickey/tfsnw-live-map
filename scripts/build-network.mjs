import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'public/data/network.json');
const GTFS_URL = 'https://api.transport.nsw.gov.au/v1/gtfs/schedule/sydneytrains';
const WANTED = ['routes.txt', 'shapes.txt', 'stops.txt', 'vehicle_categories.txt'];
const MAX_JUMP_M = 50_000;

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

export function buildNetwork(files) {
  const routesCsv = parseCsv(files['routes.txt']);
  const shapesCsv = parseCsv(files['shapes.txt']);
  const stopsCsv = parseCsv(files['stops.txt']);
  const categoriesCsv = files['vehicle_categories.txt'] ? parseCsv(files['vehicle_categories.txt']) : [];

  const raw = new Map();
  for (const r of shapesCsv) {
    if (!raw.has(r.shape_id)) raw.set(r.shape_id, []);
    raw.get(r.shape_id).push([+r.shape_pt_sequence, +r.shape_pt_lon, +r.shape_pt_lat]);
  }

  const shapes = [];
  const shapeIndex = new Map();
  const byGeometry = new Map();
  for (const [id, pts] of raw) {
    pts.sort((a, b) => a[0] - b[0]);
    const cleaned = cleanShape(pts.map((p) => [p[1], p[2]]));
    if (cleaned.length < 2) continue;
    const encoded = encode(cleaned);
    const key = encoded.join(',');
    if (byGeometry.has(key)) {
      shapeIndex.set(id, byGeometry.get(key));
      continue;
    }
    byGeometry.set(key, shapes.length);
    shapeIndex.set(id, shapes.length);
    shapes.push(encoded);
  }

  const routes = {};
  for (const r of routesCsv) {
    routes[r.route_id] = {
      short: r.route_short_name,
      name: r.route_long_name.trim(),
      line: r.route_desc.trim(),
      color: `#${(r.route_color || '888888').toUpperCase()}`,
      agency: r.agency_id,
      shape: shapeIndex.has(r.route_id) ? shapeIndex.get(r.route_id) : null,
    };
  }

  const stations = stopsCsv
    .filter((s) => s.location_type === '1')
    .map((s) => [s.stop_name.replace(/ Station$/, ''), +(+s.stop_lon).toFixed(5), +(+s.stop_lat).toFixed(5)]);

  const categories = Object.fromEntries(categoriesCsv.map((c) => [c.vehicle_category_id, c.vehicle_category_name]));

  return { generated: new Date().toISOString(), routes, shapes, stations, categories };
}

async function loadZip() {
  const localIndex = process.argv.indexOf('--zip');
  if (localIndex !== -1) return new Uint8Array(await readFile(process.argv[localIndex + 1]));
  const key = process.env.TFNSW_API_KEY;
  if (!key) throw new Error('TFNSW_API_KEY is not set (or pass --zip path/to/sydneytrains.zip)');
  const res = await fetch(GTFS_URL, { headers: { Authorization: `apikey ${key}` } });
  if (!res.ok) throw new Error(`GTFS download failed: ${res.status} ${res.statusText}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function main() {
  const zip = await loadZip();
  const unzipped = unzipSync(zip, { filter: (f) => WANTED.includes(f.name.split('/').pop()) });
  const files = {};
  for (const [name, data] of Object.entries(unzipped)) files[name.split('/').pop()] = strFromU8(data);
  for (const f of WANTED.slice(0, 3)) if (!files[f]) throw new Error(`${f} missing from GTFS bundle`);

  const network = buildNetwork(files);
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

import { Map as MapLibreMap, NavigationControl, GeolocateControl, MercatorCoordinate, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { Network } from './network.js';
import { TrainModel } from './trains.js';
import { TrainLayer } from './train-layer.js';
import { Platforms, PLATFORM_ZONE, weight } from './platforms.js';

const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';
const POLL_MS = 10_000;
const OCCUPANCY = [
  ['Empty', '#3FBF6A'],
  ['Spaces available', '#3FBF6A'],
  ['Few seats available', '#C8C83C'],
  ['Limited space', '#F0A030'],
  ['Service has reached capacity', '#E8483C'],
  ['Full', '#E8483C'],
  ['Not accepting passengers', '#E8483C'],
];

setWorkerUrl(workerUrl);

const $ = (id) => document.getElementById(id);

const settings = { nonrevenue: false, other: false, occupancy: false, buildings: true, selected: null };
try {
  Object.assign(settings, JSON.parse(localStorage.getItem('settings') || '{}'), { selected: null });
} catch {}
const saveSettings = () => {
  try {
    const { selected, ...rest } = settings;
    localStorage.setItem('settings', JSON.stringify(rest));
  } catch {}
};

let following = false;

const map = new MapLibreMap({
  container: 'map',
  style: STYLE_URL,
  center: [151.2065, -33.8735],
  zoom: 14.2,
  pitch: 58,
  bearing: -20,
  maxPitch: 75,
  hash: true,
  rotateSpeed: 0.35,
  pitchSpeed: -0.3,
  dragRotate: { around: 'center', movement: 'linear' },
  attributionControl: { compact: true, customAttribution: 'Train data © Transport for NSW' },
});
map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right');
map.addControl(new GeolocateControl({ positionOptions: { enableHighAccuracy: false } }), 'top-right');

const networkReady = fetch('/data/network.json').then((r) => {
  if (!r.ok) throw new Error(`network.json ${r.status}`);
  return r.json();
});

function setError(message) {
  $('error').hidden = !message;
  $('error').textContent = message || '';
}

const platformsReady = fetch('/data/platforms.json').then((r) => {
  if (!r.ok) throw new Error(`platforms.json ${r.status}`);
  return r.json();
});

function lngLat([x, y]) {
  const ll = new MercatorCoordinate(x, y, 0).toLngLat();
  return [ll.lng, ll.lat];
}

function shapeColours(network) {
  const colours = new Map();
  for (const r of Object.values(network.routes)) {
    for (const index of [r.shape, ...Object.values(r.dirShapes || {})]) {
      if (index != null && !colours.has(index)) colours.set(index, r.color);
    }
  }
  return colours;
}

// Tracks curving from the route line into each scheduled platform, platform
// outlines and platform numbers.
function addPlatformLayers(network, platforms) {
  const { HALF } = PLATFORM_ZONE;
  const colours = shapeColours(network);
  const tracks = [];
  for (const { shape, s, offset, ramp } of platforms.approaches()) {
    if (Math.abs(offset) < 3) continue;
    const coords = [];
    for (let d = -(HALF + ramp); d <= HALF + ramp; d += 15) {
      coords.push(lngLat(shape.pointAtOffset(s + d, offset * weight(d, ramp))));
    }
    tracks.push({ type: 'Feature', properties: { color: colours.get(shape.index) || '#888' }, geometry: { type: 'LineString', coordinates: coords } });
  }

  const outlines = [];
  const labels = [];
  const done = new Set();
  platforms.patterns.forEach((pattern, index) => {
    const stops = platforms.cache.get(index) || [];
    const shape = network.shapes[pattern[0]];
    for (const stop of stops) {
      const p = stop.platform;
      if (done.has(p) || !stop.offset) continue;
      done.add(p);
      const coords = [];
      for (let d = -80; d <= 80; d += 20) coords.push(lngLat(shape.pointAtOffset(stop.s + d, stop.offset)));
      outlines.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
      labels.push({ type: 'Feature', properties: { label: p.label }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });
    }
  });

  map.addSource('platform-tracks', { type: 'geojson', data: { type: 'FeatureCollection', features: tracks } });
  map.addSource('platforms', { type: 'geojson', data: { type: 'FeatureCollection', features: outlines } });
  map.addSource('platform-labels', { type: 'geojson', data: { type: 'FeatureCollection', features: labels } });
  map.addLayer({
    id: 'platform-tracks',
    type: 'line',
    source: 'platform-tracks',
    minzoom: 13,
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': ['get', 'color'],
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, 0.55],
      'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 13, 0.8, 16, 2, 19, 4],
    },
  }, 'stations');
  map.addLayer({
    id: 'platforms',
    type: 'line',
    source: 'platforms',
    minzoom: 15,
    layout: { 'line-cap': 'butt' },
    paint: {
      'line-color': '#58606b',
      'line-opacity': 0.85,
      'line-width': ['interpolate', ['exponential', 2], ['zoom'], 15, 1.5, 20, 48],
    },
  }, 'platform-tracks');
  map.addLayer({
    id: 'platform-labels',
    type: 'symbol',
    source: 'platform-labels',
    minzoom: 16.5,
    layout: {
      'text-field': ['get', 'label'],
      'text-font': ['Noto Sans Regular'],
      'text-size': 12,
      'text-allow-overlap': false,
    },
    paint: { 'text-color': '#ffffff', 'text-halo-color': '#2a2f37', 'text-halo-width': 2 },
  });
}

function addBaseLayers(network) {
  map.addLayer({
    id: 'buildings-3d',
    type: 'fill-extrusion',
    source: 'openmaptiles',
    'source-layer': 'building',
    minzoom: 14,
    filter: ['!', ['has', 'hide_3d']],
    layout: { visibility: settings.buildings ? 'visible' : 'none' },
    paint: {
      'fill-extrusion-color': '#2a2f37',
      'fill-extrusion-height': ['get', 'render_height'],
      'fill-extrusion-base': ['get', 'render_min_height'],
      'fill-extrusion-opacity': 0.85,
    },
  });

  map.addSource('rail', { type: 'geojson', data: network.geojson() });
  map.addLayer({
    id: 'rail-casing',
    type: 'line',
    source: 'rail',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': '#000',
      'line-opacity': 0.7,
      'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 7, 1.6, 12, 4, 16, 10],
    },
  });
  map.addLayer({
    id: 'rail-line',
    type: 'line',
    source: 'rail',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': ['get', 'color'],
      'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 7, 0.8, 12, 2.2, 16, 5],
    },
  });

  map.addSource('stations', { type: 'geojson', data: network.stationsGeojson() });
  map.addLayer({
    id: 'stations',
    type: 'circle',
    source: 'stations',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 1.5, 12, 3.5, 16, 6],
      'circle-color': '#f4f6f8',
      'circle-stroke-color': '#111',
      'circle-stroke-width': 1.2,
    },
  });
  map.addLayer({
    id: 'station-labels',
    type: 'symbol',
    source: 'stations',
    minzoom: 11.5,
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Regular'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 10, 16, 14],
      'text-offset': [0, 1.1],
      'text-anchor': 'top',
      'text-optional': true,
    },
    paint: { 'text-color': '#e8ebef', 'text-halo-color': '#0c0c0c', 'text-halo-width': 1.4 },
  });
}

function renderLegend(network) {
  const seen = new Map();
  for (const r of Object.values(network.routes)) {
    if (!r.short || seen.has(r.short)) continue;
    seen.set(r.short, r);
  }
  const rank = (r) => (r.short.startsWith('T') ? 0 : r.type === 401 ? 1 : r.agency === 'SydneyTrains' ? 2 : 3);
  const items = [...seen.values()].sort(
    (a, b) => rank(a) - rank(b) || a.short.localeCompare(b.short, 'en', { numeric: true }),
  );
  $('legend').replaceChildren(
    ...items.map((r) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'chip';
      el.style.background = r.color;
      el.textContent = r.short;
      el.title = `${r.line}: show on map`;
      el.addEventListener('click', () => {
        const bounds = network.lineBounds(r.short);
        if (!bounds) return;
        const wide = window.innerWidth > 640;
        map.fitBounds(bounds, {
          padding: { top: 60, bottom: 60, left: wide ? 340 : 30, right: 70 },
          bearing: map.getBearing(),
          pitch: 40,
          maxZoom: 14,
          linear: true,
          duration: 1200,
        });
      });
      return el;
    }),
  );
}

function formatAge(seconds) {
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))} s ago`;
  return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s ago`;
}

function start(network) {
  const model = new TrainModel(network);
  const layer = new TrainLayer(model, settings);
  let lastPoll = null;

  addBaseLayers(network);
  map.addLayer(layer);
  renderLegend(network);
  platformsReady
    .then((data) => {
      const platforms = new Platforms(data, network, (lon, lat) => {
        const m = MercatorCoordinate.fromLngLat([lon, lat]);
        return [m.x, m.y];
      });
      model.setPlatforms(platforms);
      addPlatformLayers(network, platforms);
    })
    .catch((err) => console.warn('Platforms unavailable:', err.message));

  const visibleCount = () => [...model.trains.values()].filter((t) => layer.isVisible(t) && (t.shape || t.free)).length;

  const updateCard = () => {
    const t = settings.selected && model.trains.get(settings.selected);
    if (!t) {
      $('card').hidden = true;
      following = false;
      return;
    }
    $('card').hidden = false;
    $('card-chip').textContent = t.routeShort || '—';
    $('card-chip').style.background = t.color;
    $('card-linename').textContent = t.line;
    $('card-title').textContent = t.label || (t.service === 'other' ? t.id : 'Not in passenger service');
    $('card-set').textContent = t.category;
    $('card-run-label').textContent = t.runLabel || 'Run';
    $('card-run').textContent = t.run;
    const hasSpeed = t.gpsSpeed != null;
    $('card-speed-label').hidden = !hasSpeed;
    $('card-speed').hidden = !hasSpeed;
    if (hasSpeed) $('card-speed').textContent = `${Math.round(t.gpsSpeed * 3.6)} km/h`;
    $('card-age').textContent = formatAge(model.serverNow() - t.lastTs);
    const stop = t.stops && t.display != null ? model.platforms.nextStop(t.stops, t.display, t.dir) : null;
    $('card-stop-label').hidden = !stop;
    $('card-stop').hidden = !stop;
    if (stop) {
      $('card-stop-label').textContent = stop.at ? 'At' : 'Next stop';
      $('card-stop').textContent = `${stop.platform.station}, platform ${stop.platform.label} (timetabled)`;
    }
    const occ = t.occupancy && t.occupancy.some((o) => o >= 0) ? t.occupancy : [];
    $('card-occupancy').replaceChildren(
      ...occ.map((o, i) => {
        const el = document.createElement('span');
        const [label, color] = OCCUPANCY[o] || ['No data', '#555'];
        el.style.background = color;
        el.textContent = i + 1;
        el.title = `Car ${i + 1}: ${label}`;
        return el;
      }),
    );
    $('card-follow').classList.toggle('active', following);
    $('card-follow').textContent = following ? 'Following — drag the map to stop' : 'Follow this train';
  };

  const updateStats = () => {
    $('count').textContent = visibleCount();
    if (lastPoll) $('updated').textContent = `feed ${formatAge(Date.now() / 1000 - lastPoll)}`;
  };

  async function poll() {
    try {
      const res = await fetch('/api/vehicles', { cache: 'no-store' });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.vehicles) throw new Error(body?.error || `HTTP ${res.status}`);
      model.ingest(body);
      lastPoll = Date.now() / 1000;
      setError(body.errors ? `Some live data is unavailable: ${body.errors.join('; ')}` : null);
    } catch (err) {
      setError(`Live feed unavailable: ${err.message}`);
    }
    updateStats();
    updateCard();
  }

  poll();
  setInterval(poll, POLL_MS);
  setInterval(() => {
    updateStats();
    updateCard();
  }, 1000);

  const select = (key) => {
    settings.selected = key;
    if (!key) following = false;
    updateCard();
  };

  map.on('click', (e) => select(layer.pick(e.point)));
  let hoverPoint = null;
  map.on('mousemove', (e) => {
    hoverPoint = e.originalEvent.buttons ? null : e.point;
  });
  map.on('movestart', () => {
    map.getCanvas().style.cursor = '';
  });
  map.on('dragstart', () => {
    if (following) {
      following = false;
      updateCard();
    }
  });

  $('card-close').addEventListener('click', () => select(null));
  $('card-follow').addEventListener('click', () => {
    following = !following;
    if (following) {
      const head = layer.headPosition(settings.selected);
      if (head) map.easeTo({ center: head, zoom: Math.max(map.getZoom(), 15.5), duration: 800 });
    }
    updateCard();
  });

  if (import.meta.env.DEV) window.__app = { map, model, layer };

  const frame = () => {
    model.update();
    if (hoverPoint && !map.isMoving()) {
      map.getCanvas().style.cursor = layer.pick(hoverPoint) ? 'pointer' : '';
      hoverPoint = null;
    }
    if (following && settings.selected && !map.isMoving()) {
      const head = layer.headPosition(settings.selected);
      if (head) map.jumpTo({ center: head });
    }
    map.triggerRepaint();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  for (const key of ['nonrevenue', 'other', 'occupancy', 'buildings']) {
    const input = $(`opt-${key}`);
    input.checked = settings[key];
    input.addEventListener('change', () => {
      settings[key] = input.checked;
      saveSettings();
      if (key === 'buildings') map.setLayoutProperty('buildings-3d', 'visibility', input.checked ? 'visible' : 'none');
      updateStats();
    });
  }
}

$('collapse').addEventListener('click', () => {
  const collapsed = $('panel').classList.toggle('collapsed');
  $('collapse').textContent = collapsed ? '+' : '–';
  $('collapse').setAttribute('aria-expanded', String(!collapsed));
});
if (window.matchMedia('(max-width: 640px)').matches) $('collapse').click();

map.on('load', async () => {
  document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  try {
    start(new Network(await networkReady));
  } catch (err) {
    setError(`Could not load the rail network: ${err.message}`);
  }
});

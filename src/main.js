import { Map as MapLibreMap, NavigationControl, GeolocateControl, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { Network } from './network.js';
import { TrainModel } from './trains.js';
import { TrainLayer } from './train-layer.js';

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

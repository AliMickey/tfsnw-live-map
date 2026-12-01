import { MercatorCoordinate } from 'maplibre-gl';

const EARTH_CIRCUMFERENCE = 2 * Math.PI * 6371008.8;
const SMOOTH_MIN_TURN = (1.5 * Math.PI) / 180;
const SMOOTH_MAX_TURN = (45 * Math.PI) / 180;
const SMOOTH_STEP_M = 30;
const GRID_CELL = 6e-5;

function metresPerUnit(my) {
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * my)));
  return EARTH_CIRCUMFERENCE * Math.cos(lat);
}

function decodeDeltas(deltas) {
  const pts = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i < deltas.length; i += 2) {
    x += deltas[i];
    y += deltas[i + 1];
    const m = MercatorCoordinate.fromLngLat([x / 1e5, y / 1e5]);
    pts.push([m.x, m.y]);
  }
  return pts;
}

function turnAngles(p) {
  const out = new Float64Array(p.length);
  for (let i = 1; i < p.length - 1; i++) {
    const a = Math.atan2(p[i][1] - p[i - 1][1], p[i][0] - p[i - 1][0]);
    const b = Math.atan2(p[i + 1][1] - p[i][1], p[i + 1][0] - p[i][0]);
    let d = Math.abs(b - a);
    if (d > Math.PI) d = 2 * Math.PI - d;
    out[i] = d;
  }
  return out;
}

// Centripetal Catmull-Rom (Barry-Goldman form), evaluated at u in [0, 1]
// between p1 and p2.
function catmullRom(p0, p1, p2, p3, u) {
  const knot = (a, b) => Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]) ** 0.5, 1e-12);
  const t1 = knot(p0, p1);
  const t2 = t1 + knot(p1, p2);
  const t3 = t2 + knot(p2, p3);
  const t = t1 + (t2 - t1) * u;
  const lerp = (a, b, ta, tb) => {
    const w = (t - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
  };
  const a1 = lerp(p0, p1, 0, t1);
  const a2 = lerp(p1, p2, t1, t2);
  const a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, 0, t2);
  const b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

function smooth(p) {
  if (p.length < 3) return p;
  const turn = turnAngles(p);
  const curved = (i) => turn[i] > SMOOTH_MIN_TURN && turn[i] < SMOOTH_MAX_TURN;
  const reflect = (a, b) => [2 * a[0] - b[0], 2 * a[1] - b[1]];
  const out = [p[0]];
  for (let i = 0; i < p.length - 1; i++) {
    const p1 = p[i];
    const p2 = p[i + 1];
    const lengthM = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) * metresPerUnit(p1[1]);
    if ((curved(i) || curved(i + 1)) && lengthM > SMOOTH_STEP_M) {
      const p0 = i > 0 && turn[i] < SMOOTH_MAX_TURN ? p[i - 1] : reflect(p1, p2);
      const p3 = i + 2 < p.length && turn[i + 1] < SMOOTH_MAX_TURN ? p[i + 2] : reflect(p2, p1);
      const steps = Math.min(48, Math.ceil(lengthM / SMOOTH_STEP_M));
      for (let k = 1; k < steps; k++) out.push(catmullRom(p0, p1, p2, p3, k / steps));
    }
    out.push(p2);
  }
  return out;
}

export class Shape {
  constructor(index, points) {
    this.index = index;
    const n = points.length;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.cum = new Float64Array(n);
    this.scale = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.x[i] = points[i][0];
      this.y[i] = points[i][1];
      this.scale[i] = metresPerUnit(points[i][1]);
      if (i) {
        const d = Math.hypot(this.x[i] - this.x[i - 1], this.y[i] - this.y[i - 1]);
        this.cum[i] = this.cum[i - 1] + d * this.scale[i];
      }
    }
    this.length = this.cum[n - 1];
  }

  // Beyond either end the shape is extended along its end segment.
  pointAt(s) {
    const { x, y, cum } = this;
    const n = cum.length;
    if (s <= 0 || s >= this.length) {
      const [a, b] = s <= 0 ? [0, 1] : [n - 2, n - 1];
      const span = cum[b] - cum[a] || 1;
      const t = s <= 0 ? s / span : 1 + (s - this.length) / span;
      return [x[a] + (x[b] - x[a]) * t, y[a] + (y[b] - y[a]) * t];
    }
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const span = cum[hi] - cum[lo];
    const t = span > 0 ? (s - cum[lo]) / span : 0;
    return [x[lo] + (x[hi] - x[lo]) * t, y[lo] + (y[hi] - y[lo]) * t];
  }

  heading(s) {
    const { x, y, cum } = this;
    let lo = 0;
    if (s >= this.length) lo = cum.length - 2;
    else if (s > 0) {
      let hi = cum.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= s) lo = mid;
        else hi = mid;
      }
    }
    return Math.atan2(y[lo + 1] - y[lo], x[lo + 1] - x[lo]);
  }

  // Point at distance s, moved offsetM metres sideways; the sign matches the
  // offsetM returned by project().
  pointAtOffset(s, offsetM) {
    const { x, y, cum } = this;
    const n = cum.length;
    let lo = 0;
    if (s >= this.length) lo = n - 2;
    else if (s > 0) {
      let hi = n - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= s) lo = mid;
        else hi = mid;
      }
    }
    const [px, py] = this.pointAt(s);
    if (!offsetM) return [px, py];
    const dx = x[lo + 1] - x[lo];
    const dy = y[lo + 1] - y[lo];
    const len = Math.hypot(dx, dy) || 1;
    const k = offsetM / this.scale[lo] / len;
    return [px - dy * k, py + dx * k];
  }

  // Nearest point on the shape. With a hint (previous distance along), prefer
  // candidates at or ahead of it so shapes that pass a place twice resolve.
  project(px, py, hint = null, segments = null) {
    const { x, y, cum, scale } = this;
    let best = null;
    const visit = (i) => {
      const ax = x[i];
      const ay = y[i];
      const dx = x[i + 1] - ax;
      const dy = y[i + 1] - ay;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = ax + dx * t;
      const qy = ay + dy * t;
      const distM = Math.hypot(px - qx, py - qy) * scale[i];
      const s = cum[i] + (cum[i + 1] - cum[i]) * t;
      let score = distM;
      if (hint != null) score += s >= hint - 150 ? 0.01 * Math.abs(s - hint) : 500 + 0.01 * (hint - s);
      if (!best || score < best.score) {
        const side = dx * (py - ay) - dy * (px - ax) >= 0 ? 1 : -1;
        best = { s, distM, score, offsetM: side * distM };
      }
    };
    if (segments) for (const i of segments) visit(i);
    else for (let i = 0; i < x.length - 1; i++) visit(i);
    return best;
  }
}

export class Network {
  constructor(data) {
    this.routes = data.routes;
    this.categories = data.categories || {};
    this.tripHeadsigns = data.tripHeadsigns || {};
    this.stations = data.stations;
    this.generated = data.generated;
    this.shapes = data.shapes.map((deltas, i) => new Shape(i, smooth(decodeDeltas(deltas))));
    this.metroShapes = new Set();
    for (const r of Object.values(this.routes)) {
      if (r.type !== 1 && r.type !== 401) continue;
      for (const i of [r.shape, ...Object.values(r.dirShapes || {})]) if (i != null) this.metroShapes.add(i);
    }
    this.grid = new Map();
    for (const shape of this.shapes) {
      for (let i = 0; i < shape.x.length - 1; i++) {
        const x0 = Math.floor(Math.min(shape.x[i], shape.x[i + 1]) / GRID_CELL);
        const x1 = Math.floor(Math.max(shape.x[i], shape.x[i + 1]) / GRID_CELL);
        const y0 = Math.floor(Math.min(shape.y[i], shape.y[i + 1]) / GRID_CELL);
        const y1 = Math.floor(Math.max(shape.y[i], shape.y[i + 1]) / GRID_CELL);
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) continue;
        for (let gx = x0; gx <= x1; gx++) {
          for (let gy = y0; gy <= y1; gy++) {
            const key = `${gx},${gy}`;
            if (!this.grid.has(key)) this.grid.set(key, []);
            this.grid.get(key).push(shape.index, i);
          }
        }
      }
    }
  }

  routeShape(routeId, direction) {
    const r = routeId && this.routes[routeId];
    if (!r) return null;
    const index = r.dirShapes?.[direction] ?? r.shape;
    return index != null ? this.shapes[index] : null;
  }

  lineBounds(short) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of Object.values(this.routes)) {
      if (r.short !== short || r.shape == null) continue;
      const shape = this.shapes[r.shape];
      for (let i = 0; i < shape.x.length; i++) {
        minX = Math.min(minX, shape.x[i]);
        maxX = Math.max(maxX, shape.x[i]);
        minY = Math.min(minY, shape.y[i]);
        maxY = Math.max(maxY, shape.y[i]);
      }
    }
    if (minX === Infinity) return null;
    const sw = new MercatorCoordinate(minX, maxY, 0).toLngLat();
    const ne = new MercatorCoordinate(maxX, minY, 0).toLngLat();
    return [[sw.lng, sw.lat], [ne.lng, ne.lat]];
  }

  // Segment indices of one shape in the grid cells around a point.
  segmentsNear(shapeIndex, px, py) {
    const gx = Math.floor(px / GRID_CELL);
    const gy = Math.floor(py / GRID_CELL);
    const out = new Set();
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const cell = this.grid.get(`${gx + dx},${gy + dy}`);
        if (!cell) continue;
        for (let k = 0; k < cell.length; k += 2) if (cell[k] === shapeIndex) out.add(cell[k + 1]);
      }
    }
    return out;
  }

  // Nearest track to a point across every shape, using the grid.
  isMetro(routeId) {
    const r = routeId && this.routes[routeId];
    return !!r && (r.type === 1 || r.type === 401);
  }

  nearest(px, py, preferShape = null, hint = null, metro = false) {
    const gx = Math.floor(px / GRID_CELL);
    const gy = Math.floor(py / GRID_CELL);
    const bySegment = new Map();
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const cell = this.grid.get(`${gx + dx},${gy + dy}`);
        if (!cell) continue;
        for (let k = 0; k < cell.length; k += 2) {
          if (!bySegment.has(cell[k])) bySegment.set(cell[k], new Set());
          bySegment.get(cell[k]).add(cell[k + 1]);
        }
      }
    }
    let best = null;
    for (const [shapeIndex, segments] of bySegment) {
      if (this.metroShapes.has(shapeIndex) !== metro) continue;
      const shape = this.shapes[shapeIndex];
      const r = shape.project(px, py, shape === preferShape ? hint : null, segments);
      if (!r) continue;
      const score = r.distM - (shape === preferShape ? 25 : 0);
      if (!best || score < best.score) best = { shape, s: r.s, distM: r.distM, score };
    }
    return best;
  }

  geojson() {
    const features = [];
    const seen = new Set();
    const ordered = Object.values(this.routes).sort(
      (a, b) => (b.agency === 'NSWTrains') - (a.agency === 'NSWTrains'),
    );
    for (const route of ordered) {
      if (route.shape == null || seen.has(route.shape)) continue;
      seen.add(route.shape);
      const shape = this.shapes[route.shape];
      const coords = [];
      for (let i = 0; i < shape.x.length; i++) {
        const ll = new MercatorCoordinate(shape.x[i], shape.y[i], 0).toLngLat();
        coords.push([ll.lng, ll.lat]);
      }
      features.push({
        type: 'Feature',
        properties: { color: route.color, line: route.line, short: route.short },
        geometry: { type: 'LineString', coordinates: coords },
      });
    }
    return { type: 'FeatureCollection', features };
  }

  stationsGeojson() {
    return {
      type: 'FeatureCollection',
      features: this.stations.map(([name, lon, lat]) => ({
        type: 'Feature',
        properties: { name },
        geometry: { type: 'Point', coordinates: [lon, lat] },
      })),
    };
  }
}

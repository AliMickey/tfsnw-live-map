import { MercatorCoordinate } from 'maplibre-gl';

// Set type codes from the TfNSW Real Time Train technical document (v3.5).
export const SET_TYPES = {
  A: 'Waratah', B: 'Waratah Series 2', C: 'C Set', D: 'Mariyung', H: 'Oscar', J: 'Hunter', K: 'K Set',
  M: 'Millennium', N: 'Endeavour', P: 'Xplorer', S: 'S Set', T: 'Tangara', V: 'V Set', X: 'XPT',
  Z: 'Heritage / private', G: 'Freight', I: 'Track inspection', L: 'Light locomotive', O: 'Other',
  Q: 'Track machine', U: 'Bus', W: 'Fast freight', Y: 'Other',
};
const DOUBLE_DECK = new Set(['A', 'B', 'C', 'D', 'H', 'K', 'M', 'S', 'T', 'V']);
const SINGLE_DECK = new Set(['J', 'N', 'P', 'X', 'Z']);

export const LAG_SECONDS = 30;
const MAX_EXTRAPOLATE_SECONDS = 30;
const STALE_SECONDS = 600;
const OFF_TRACK_METRES = 400;
const MAX_SPEED = 45;
const CATCH_UP = 12;

function parseTripId(tripId) {
  if (!tripId || tripId.startsWith('NonTimetabled')) return null;
  const parts = tripId.split('.');
  if (parts.length < 6) return null;
  return { run: parts[0], set: parts[4], cars: parseInt(parts[5], 10) || 0 };
}

function describe(v, network) {
  const trip = parseTripId(v.trip);
  const route = v.route ? network.routes[v.route] : null;
  const set = trip?.set || null;
  const idCars = /^\d+(\.\d+)+$/.test(v.id) ? v.id.split('.').length : 0;
  let carCount = v.cars?.length || idCars || trip?.cars || 0;
  let kind = DOUBLE_DECK.has(set) ? 'dd' : SINGLE_DECK.has(set) ? 'sd' : 'loco';
  if (kind === 'loco') carCount = Math.max(1, Math.min(carCount || 1, 4));
  else if (!carCount) carCount = 4;
  const category = set
    ? network.categories[`${set}${carCount}`] || `${carCount} car ${SET_TYPES[set] || set}`
    : 'Non-timetabled movement';
  let service = 'revenue';
  if (!v.route) service = 'other';
  else if (v.route.startsWith('RTTA_')) service = 'nonrevenue';
  return {
    run: trip?.run || v.trip?.replace(/^NonTimetabled\./, '') || v.id,
    set, kind, carCount, category, service,
    color: service === 'revenue' && route ? route.color : service === 'nonrevenue' ? '#9AA3AD' : '#C9A227',
    routeShort: route?.short || '',
    line: route?.line || (service === 'other' ? 'Non-timetabled' : 'Not in service'),
  };
}

export class TrainModel {
  constructor(network) {
    this.network = network;
    this.trains = new Map();
    this.clockOffset = null;
    this.offsets = [];
    this.feedTs = 0;
    this.lastFrame = null;
  }

  serverNow() {
    return Date.now() / 1000 + (this.clockOffset ?? 0);
  }

  ingest(feed, receivedAtMs = Date.now()) {
    this.feedTs = feed.ts;
    this.offsets.push(feed.ts - receivedAtMs / 1000);
    if (this.offsets.length > 8) this.offsets.shift();
    this.clockOffset = Math.max(...this.offsets);

    const seen = new Set();
    for (const v of feed.vehicles) {
      if (feed.ts - v.ts > STALE_SECONDS) continue;
      const key = v.trip || v.id;
      seen.add(key);
      let t = this.trains.get(key);
      if (!t) {
        t = { key, samples: [], shape: null, dir: 1, display: null, lastTs: 0 };
        this.trains.set(key, t);
      }
      Object.assign(t, describe(v, this.network), {
        id: v.id, trip: v.trip, route: v.route, label: v.label, occupancy: v.cars || null,
        occ: v.occ, lat: v.lat, lon: v.lon, lastTs: v.ts,
      });
      if (t.samples.length && t.samples[t.samples.length - 1].t >= v.ts) continue;
      this.addSample(t, v);
    }
    for (const key of this.trains.keys()) if (!seen.has(key)) this.trains.delete(key);
  }

  addSample(t, v) {
    const m = MercatorCoordinate.fromLngLat([v.lon, v.lat]);
    const last = t.samples[t.samples.length - 1];
    let shape = this.network.routeShape(v.route);
    let snap = shape ? shape.project(m.x, m.y, last && t.shape === shape ? last.s : null) : null;
    let fixedDirection = !!snap;
    if (!snap || snap.distM > OFF_TRACK_METRES) {
      const near = this.network.nearest(m.x, m.y, t.shape, last ? last.s : null);
      fixedDirection = false;
      if (!near || near.distM > OFF_TRACK_METRES) {
        t.shape = null;
        t.samples = [];
        t.display = null;
        t.free = [m.x, m.y];
        return;
      }
      shape = near.shape;
      snap = near;
    }
    t.free = null;
    if (t.shape !== shape) {
      t.shape = shape;
      t.samples = [];
      t.display = null;
      t.dir = 1;
    }
    t.fixedDirection = fixedDirection;
    if (last && t.samples.length) {
      const moved = snap.s - last.s;
      if (!fixedDirection && Math.abs(moved) > 30) t.dir = Math.sign(moved);
    }
    t.samples.push({ t: v.ts, s: snap.s });
    if (t.samples.length > 8) t.samples.shift();
  }

  targetAt(t, time) {
    const S = t.samples;
    if (!S.length) return null;
    if (time <= S[0].t) return S[0].s;
    for (let i = 1; i < S.length; i++) {
      if (time <= S[i].t) {
        const a = S[i - 1];
        const b = S[i];
        return a.s + ((b.s - a.s) * (time - a.t)) / (b.t - a.t);
      }
    }
    const last = S[S.length - 1];
    if (S.length < 2) return last.s;
    const prev = S[S.length - 2];
    let v = (last.s - prev.s) / Math.max(1, last.t - prev.t);
    if (v * t.dir < 0) v = 0;
    v = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, v));
    return last.s + v * Math.min(time - last.t, MAX_EXTRAPOLATE_SECONDS);
  }

  // Advance each train's displayed distance along its shape, never backwards
  // and catching up at most CATCH_UP m/s faster than the target is moving.
  update(nowMs = Date.now()) {
    const dt = this.lastFrame == null ? 0 : Math.min(1, (nowMs - this.lastFrame) / 1000);
    this.lastFrame = nowMs;
    const renderTime = this.serverNow() - LAG_SECONDS;
    for (const t of this.trains.values()) {
      if (!t.shape) continue;
      const target = this.targetAt(t, renderTime);
      if (target == null) continue;
      if (t.display == null) {
        t.display = target;
        continue;
      }
      const ahead = (target - t.display) * t.dir;
      if (ahead > 2000 || ahead < -1500) t.display = target;
      else if (ahead > 0) {
        const speed = Math.abs(target - this.targetAt(t, renderTime - 1));
        t.display += t.dir * Math.min(ahead, Math.min(speed + CATCH_UP, MAX_SPEED) * dt);
      }
    }
  }
}

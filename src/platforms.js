const HALF = 100;
const MIN_RAMP = 250;
const MAX_RAMP = 600;
const RAMP_PER_METRE = 6;
const MAX_OFFSET_M = 150;
const MAX_ROUTED_OFFSET_M = 90;
const MAX_BEND = (20 * Math.PI) / 180;

const MAX_KINK = (30 * Math.PI) / 180;

function turn(a, b) {
  const d = Math.abs(a - b);
  return d > Math.PI ? 2 * Math.PI - d : d;
}

function bend(shape, s) {
  return turn(shape.heading(s + HALF), shape.heading(s - HALF));
}

// A sharp corner in the route line flips the sideways direction, so an
// offset path would jump across the tracks there.
function kinked(shape, from, to) {
  let prev = shape.heading(from);
  for (let s = from + 10; s <= to; s += 10) {
    const h = shape.heading(s);
    if (turn(h, prev) > MAX_KINK) return true;
    prev = h;
  }
  return false;
}

// Sydney Trains trip ids are run.timetable.version.dop.set.cars.instance and
// TfNSW reissues them with a new version when the bundle is republished; the
// run, dop and instance stay the same.
export function tripKey(tripId) {
  const parts = tripId.split('.');
  return parts.length === 7 ? `${parts[0]}.${parts[3]}.${parts[6]}` : tripId;
}

export function decodeTrips(group) {
  const ids = [];
  let prev = '';
  for (const token of group.split(' ')) {
    const id = prev.slice(0, token.charCodeAt(0) - 65) + token.slice(1);
    ids.push(id);
    prev = id;
  }
  return ids;
}

export function weight(distance, ramp) {
  const d = Math.abs(distance);
  if (d <= HALF) return 1;
  if (d >= HALF + ramp) return 0;
  return 0.5 * (1 + Math.cos((Math.PI * (d - HALF)) / ramp));
}

// Sideways offset (metres) at distance s: full at each platform, easing back
// to the route line over the stop's ramp either side.
export function offsetAt(stops, s) {
  if (!stops || !stops.length) return 0;
  let lo = 0;
  let hi = stops.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (stops[mid].s <= s) lo = mid;
    else hi = mid;
  }
  let sum = 0;
  let total = 0;
  for (let i = Math.max(0, lo - 1); i <= Math.min(stops.length - 1, hi + 1); i++) {
    const w = weight(s - stops[i].s, stops[i].ramp);
    sum += w * stops[i].offset;
    total += w;
  }
  return total > 1 ? sum / total : sum;
}

export class Platforms {
  constructor(data, network, toMercator) {
    this.network = network;
    this.shapes = network.shapes;
    this.platforms = data.platforms.map(([station, label, lon, lat]) => ({ station, label, lon, lat, m: toMercator(lon, lat) }));
    this.patterns = data.patterns;
    this.tripPattern = new Map();
    data.trips.forEach((group, i) => {
      for (const id of decodeTrips(group)) this.tripPattern.set(id, i);
    });
    this.cache = new Map();
  }

  // Platform stops along the shape the trip is scheduled on, or null.
  stopsFor(tripId, shape) {
    const index = tripId && this.tripPattern.get(tripKey(tripId));
    if (index == null || !shape || this.patterns[index][0] !== shape.index) return null;
    if (!this.cache.has(index)) this.cache.set(index, this.project(this.patterns[index], shape));
    return this.cache.get(index);
  }

  project(pattern, shape) {
    const stops = [];
    let hint = null;
    for (const i of pattern.slice(1)) {
      const p = this.platforms[i];
      const near = this.network.segmentsNear(shape.index, p.m[0], p.m[1]);
      if (!near.size) continue;
      const r = shape.project(p.m[0], p.m[1], hint, near);
      if (!r || r.distM > MAX_OFFSET_M) continue;
      hint = r.s;
      // Where the route line bends through the station, or the platform is far
      // off it (a different path through the station throat), a sideways
      // offset would cut across other tracks, so the train stays on the line.
      let ramp = Math.min(MAX_RAMP, Math.max(MIN_RAMP, Math.abs(r.offsetM) * RAMP_PER_METRE));
      const routed =
        bend(shape, r.s) <= MAX_BEND &&
        Math.abs(r.offsetM) <= MAX_ROUTED_OFFSET_M &&
        !kinked(shape, r.s - HALF - ramp, r.s + HALF + ramp);
      const offset = routed ? r.offsetM : 0;
      if (!routed) ramp = MIN_RAMP;
      stops.push({ s: r.s, offset, ramp, platform: p });
    }
    return stops.sort((a, b) => a.s - b.s);
  }

  // The stop the train is at (within the platform zone) or heading to next.
  nextStop(stops, s, dir) {
    if (!stops) return null;
    let best = null;
    for (const stop of stops) {
      const ahead = (stop.s - s) * dir;
      if (ahead < -HALF) continue;
      if (!best || ahead < (best.s - s) * dir) best = stop;
    }
    if (!best) return null;
    return { platform: best.platform, at: Math.abs(best.s - s) <= HALF };
  }

  // Unique platform approaches for drawing: [shapeIndex, s, offset] per pattern stop.
  approaches() {
    const seen = new Set();
    const out = [];
    this.patterns.forEach((pattern, index) => {
      const shape = this.shapes[pattern[0]];
      if (!shape) return;
      const stops = this.cache.get(index) || this.project(pattern, shape);
      this.cache.set(index, stops);
      for (const stop of stops) {
        if (!stop.offset) continue;
        const key = `${shape.index}:${Math.round(stop.s / 10)}:${Math.round(stop.offset)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ shape, s: stop.s, offset: stop.offset, ramp: stop.ramp });
      }
    });
    return out;
  }
}

export const PLATFORM_ZONE = { HALF };

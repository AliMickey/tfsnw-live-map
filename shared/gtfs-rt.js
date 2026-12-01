// Minimal GTFS-realtime VehiclePosition decoder, including the TfNSW
// CarriageDescriptor extension (VehiclePosition field 1007, "consist").

class Reader {
  constructor(buf) {
    this.buf = buf;
    this.pos = 0;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  varint() {
    let result = 0;
    let shift = 0;
    let byte;
    do {
      byte = this.buf[this.pos++];
      if (shift < 28) result |= (byte & 0x7f) << shift;
      else result += (byte & 0x7f) * 2 ** shift;
      shift += 7;
    } while (byte & 0x80);
    return result;
  }

  bytes() {
    const len = this.varint();
    const out = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }

  string() {
    return decoder.decode(this.bytes());
  }

  float() {
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }

  double() {
    const v = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }

  skip(wireType) {
    switch (wireType) {
      case 0: this.varint(); break;
      case 1: this.pos += 8; break;
      case 2: { const len = this.varint(); this.pos += len; break; }
      case 5: this.pos += 4; break;
      default: throw new Error(`Unsupported wire type ${wireType}`);
    }
  }

  each(end, fn) {
    while (this.pos < end) {
      const tag = this.varint();
      const field = Math.floor(tag / 8);
      const wireType = tag & 7;
      if (!fn(field, wireType)) this.skip(wireType);
    }
  }
}

const decoder = new TextDecoder();

function sub(r, fn) {
  const len = r.varint();
  const end = r.pos + len;
  const out = fn(end);
  r.pos = end;
  return out;
}

function readTrip(r) {
  return sub(r, (end) => {
    const t = {};
    r.each(end, (f, w) => {
      if (f === 1 && w === 2) t.tripId = r.string();
      else if (f === 2 && w === 2) t.startTime = r.string();
      else if (f === 3 && w === 2) t.startDate = r.string();
      else if (f === 4 && w === 0) t.scheduleRelationship = r.varint();
      else if (f === 5 && w === 2) t.routeId = r.string();
      else if (f === 6 && w === 0) t.directionId = r.varint();
      else return false;
      return true;
    });
    return t;
  });
}

function readPosition(r) {
  return sub(r, (end) => {
    const p = {};
    r.each(end, (f, w) => {
      if (f === 1 && w === 5) p.latitude = r.float();
      else if (f === 2 && w === 5) p.longitude = r.float();
      else if (f === 3 && w === 5) p.bearing = r.float();
      else if (f === 4 && w === 1) p.odometer = r.double();
      else if (f === 5 && w === 5) p.speed = r.float();
      else return false;
      return true;
    });
    return p;
  });
}

function readVehicleDescriptor(r) {
  return sub(r, (end) => {
    const v = {};
    r.each(end, (f, w) => {
      if (f === 1 && w === 2) v.id = r.string();
      else if (f === 2 && w === 2) v.label = r.string();
      else if (f === 3 && w === 2) v.licensePlate = r.string();
      else return false;
      return true;
    });
    return v;
  });
}

function readCarriage(r) {
  return sub(r, (end) => {
    const c = {};
    r.each(end, (f, w) => {
      if (f === 1 && w === 2) c.name = r.string();
      else if (f === 2 && w === 0) c.position = r.varint();
      else if (f === 3 && w === 0) c.occupancy = r.varint();
      else if (f === 4 && w === 0) c.quiet = r.varint() === 1;
      else if (f === 5 && w === 0) c.toilet = r.varint();
      else if (f === 6 && w === 0) c.luggageRack = r.varint() === 1;
      else return false;
      return true;
    });
    return c;
  });
}

function readVehiclePosition(r) {
  return sub(r, (end) => {
    const v = { consist: [] };
    r.each(end, (f, w) => {
      if (f === 1 && w === 2) v.trip = readTrip(r);
      else if (f === 2 && w === 2) v.position = readPosition(r);
      else if (f === 3 && w === 0) v.currentStopSequence = r.varint();
      else if (f === 4 && w === 0) v.currentStatus = r.varint();
      else if (f === 5 && w === 0) v.timestamp = r.varint();
      else if (f === 6 && w === 0) v.congestionLevel = r.varint();
      else if (f === 7 && w === 2) v.stopId = r.string();
      else if (f === 8 && w === 2) v.vehicle = readVehicleDescriptor(r);
      else if (f === 9 && w === 0) v.occupancyStatus = r.varint();
      else if (f === 1007 && w === 2) v.consist.push(readCarriage(r));
      else return false;
      return true;
    });
    return v;
  });
}

function readEntity(r) {
  return sub(r, (end) => {
    const e = {};
    r.each(end, (f, w) => {
      if (f === 1 && w === 2) e.id = r.string();
      else if (f === 2 && w === 0) e.isDeleted = r.varint() === 1;
      else if (f === 4 && w === 2) e.vehicle = readVehiclePosition(r);
      else return false;
      return true;
    });
    return e;
  });
}

function readHeader(r) {
  return sub(r, (end) => {
    const h = {};
    r.each(end, (f, w) => {
      if (f === 1 && w === 2) h.version = r.string();
      else if (f === 2 && w === 0) h.incrementality = r.varint();
      else if (f === 3 && w === 0) h.timestamp = r.varint();
      else return false;
      return true;
    });
    return h;
  });
}

export function decodeFeed(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const r = new Reader(bytes);
  const feed = { header: {}, entities: [] };
  r.each(bytes.length, (f, w) => {
    if (f === 1 && w === 2) feed.header = readHeader(r);
    else if (f === 2 && w === 2) feed.entities.push(readEntity(r));
    else return false;
    return true;
  });
  return feed;
}

// Compact JSON shape sent to the browser.
export function toVehicleList(feed) {
  const vehicles = [];
  for (const e of feed.entities) {
    const v = e.vehicle;
    if (!v || !v.position || e.isDeleted) continue;
    const { latitude: lat, longitude: lon } = v.position;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
    const out = {
      id: v.vehicle?.id || e.id,
      trip: v.trip?.tripId || null,
      route: v.trip?.routeId || null,
      rel: v.trip?.scheduleRelationship ?? 0,
      dir: v.trip?.directionId ?? null,
      lat: Math.round(lat * 1e6) / 1e6,
      lon: Math.round(lon * 1e6) / 1e6,
      ts: v.timestamp || feed.header.timestamp || 0,
      label: v.vehicle?.label?.trim() || null,
    };
    if (v.position.bearing != null) out.bearing = Math.round(v.position.bearing);
    if (v.position.speed != null) out.speed = Math.round(v.position.speed * 10) / 10;
    if (v.stopId) out.stop = v.stopId;
    if (v.currentStatus != null) out.status = v.currentStatus;
    if (v.occupancyStatus != null) out.occ = v.occupancyStatus;
    if (v.consist.length) {
      out.cars = v.consist
        .slice()
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
        .map((c) => (c.occupancy ?? -1));
    }
    vehicles.push(out);
  }
  return { ts: feed.header.timestamp || 0, vehicles };
}

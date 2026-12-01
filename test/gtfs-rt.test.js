import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { decodeFeed, toVehicleList } from '../shared/gtfs-rt.js';

const require = createRequire(import.meta.url);
const { transit_realtime: rt } = require('gtfs-realtime-bindings');

function varint(n) {
  const out = [];
  while (n > 127) {
    out.push((n & 127) | 128);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
}

function field(num, bytes) {
  return [...varint(num * 8 + 2), ...varint(bytes.length), ...bytes];
}

// TfNSW CarriageDescriptor: position_in_consist = 2, occupancy_status = 3.
function carriage(position, occupancy) {
  return field(1007, [0x10, ...varint(position), 0x18, ...varint(occupancy)]);
}

function encodeFeed() {
  const vehicle = rt.VehiclePosition.encode({
    trip: { tripId: '105P.1697.101.32.A.8.68334670', routeId: 'WST_2c', scheduleRelationship: 0 },
    position: { latitude: -33.7664, longitude: 150.89584 },
    timestamp: 1632981081,
    stopId: 'Blacktown.BN96 Loc',
    vehicle: { id: '5009.5374.7561.7216', label: '15:30 Penrith Station to Central Station ' },
    occupancyStatus: 1,
  }).finish();
  const vehicleWithExtensions = Uint8Array.from([...vehicle, ...carriage(2, 3), ...carriage(1, 1)]);
  const entity = [...field(1, [...Buffer.from('19')]), ...field(4, [...vehicleWithExtensions])];
  const header = rt.FeedHeader.encode({ gtfsRealtimeVersion: '2.0', timestamp: 1632981090 }).finish();
  const freight = rt.FeedEntity.encode({
    id: '20',
    vehicle: {
      trip: { tripId: 'NonTimetabled.T253', scheduleRelationship: 2 },
      position: { latitude: -33.885658, longitude: 151.03746 },
      timestamp: 1632981000,
      vehicle: { id: 'EW407BT Loc' },
    },
  }).finish();
  return Uint8Array.from([...field(1, [...header]), ...field(2, entity), ...field(2, [...freight])]);
}

test('decodes vehicle positions and TfNSW carriage extension', () => {
  const buf = encodeFeed();
  const feed = decodeFeed(buf);
  const reference = rt.FeedMessage.decode(buf);
  assert.equal(feed.entities.length, reference.entity.length);
  assert.equal(feed.header.timestamp, 1632981090);

  const v = feed.entities[0].vehicle;
  assert.equal(v.trip.tripId, '105P.1697.101.32.A.8.68334670');
  assert.equal(v.trip.routeId, 'WST_2c');
  assert.equal(v.position.latitude, reference.entity[0].vehicle.position.latitude);
  assert.equal(v.timestamp, 1632981081);
  assert.equal(v.vehicle.label, '15:30 Penrith Station to Central Station ');
  assert.deepEqual(v.consist.map((c) => [c.position, c.occupancy]), [[2, 3], [1, 1]]);
});

test('toVehicleList produces the compact browser format', () => {
  const list = toVehicleList(decodeFeed(encodeFeed()));
  assert.equal(list.ts, 1632981090);
  assert.equal(list.vehicles.length, 2);
  const [train, freight] = list.vehicles;
  assert.equal(train.route, 'WST_2c');
  assert.equal(train.label, '15:30 Penrith Station to Central Station');
  assert.deepEqual(train.cars, [1, 3]);
  assert.equal(train.occ, 1);
  assert.equal(freight.route, null);
  assert.equal(freight.rel, 2);
  assert.equal(freight.id, 'EW407BT Loc');
});

test('skips unknown fields of every wire type', () => {
  const unknown = [0x50, 0x05, 0x59, 1, 2, 3, 4, 5, 6, 7, 8, 0x65, 1, 2, 3, 4, ...field(11, [1, 2, 3])];
  const header = [...field(1, [0x18, ...varint(1700000000), ...unknown])];
  const feed = decodeFeed(Uint8Array.from(header));
  assert.equal(feed.header.timestamp, 1700000000);
});

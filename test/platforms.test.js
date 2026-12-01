import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tripKey, decodeTrips, offsetAt, Platforms } from '../src/platforms.js';
import { frontCode, buildPlatforms } from '../scripts/build-network.mjs';

test('tripKey keeps run, day of operation and instance across timetable versions', () => {
  assert.equal(tripKey('705Z.956.172.12.B.8.92847862'), tripKey('705Z.956.174.12.B.8.92847862'));
  assert.equal(tripKey('705Z.956.172.12.B.8.92847862'), '705Z.12.92847862');
  assert.equal(tripKey('0261-004-114-014:1000'), '0261-004-114-014:1000');
});

test('front-coded trip groups decode back to the sorted ids', () => {
  const ids = ['705Z.12.92847862', '705Z.12.92847863', '1--A.8.1', '0261-004-114-014:1000'];
  assert.deepEqual(decodeTrips(frontCode([...ids])), [...ids].sort());
});

test('offsetAt is full at a platform, eases out and is continuous', () => {
  const stops = [{ s: 1000, offset: 30, ramp: 300 }];
  assert.equal(offsetAt(null, 1000), 0);
  assert.equal(offsetAt(stops, 1000), 30);
  assert.equal(offsetAt(stops, 1100), 30);
  assert.equal(offsetAt(stops, 1000 + 100 + 300), 0);
  assert.equal(offsetAt(stops, 0), 0);
  let prev = offsetAt(stops, 500);
  for (let s = 501; s <= 1500; s++) {
    const o = offsetAt(stops, s);
    assert.ok(Math.abs(o - prev) < 0.2, `jump at ${s}`);
    prev = o;
  }
});

test('overlapping platform zones blend between their offsets', () => {
  const stops = [{ s: 0, offset: 10, ramp: 250 }, { s: 400, offset: -10, ramp: 250 }];
  for (let s = 0; s <= 400; s += 5) {
    const o = offsetAt(stops, s);
    assert.ok(o <= 10 && o >= -10);
  }
  assert.equal(offsetAt(stops, 0), 10);
  assert.equal(offsetAt(stops, 400), -10);
});

test('buildPlatforms groups trips by platform sequence and skips non-revenue trips', () => {
  const files = {
    'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,platform_code\n'
      + 'C,Central Station,-33.88,151.20,1,,\nC1,Central Station Platform 1,-33.881,151.201,0,C,\n'
      + 'R,Redfern Station,-33.89,151.19,1,,\nR5,"Redfern Station, Platform 5",-33.891,151.191,0,R,5\n',
    'trips.txt': 'route_id,service_id,trip_id,direction_id\n'
      + 'A_1,s,1A.956.172.8.A.8.111,0\nA_1,s,1A.956.172.8.A.8.222,0\nA_1,s,1A.956.173.8.A.8.111,0\nRTTA_REV,s,9X.956.172.8.A.8.333,0\n',
    'stop_times.txt': 'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n'
      + '1A.956.172.8.A.8.111,,,R5,2\n1A.956.172.8.A.8.111,,,C1,1\n'
      + '1A.956.172.8.A.8.222,,,C1,1\n1A.956.172.8.A.8.222,,,R5,2\n'
      + '1A.956.173.8.A.8.111,,,C1,1\n9X.956.172.8.A.8.333,,,C1,1\n',
  };
  const network = { routes: { A_1: { shape: 4 }, RTTA_REV: { shape: null } } };
  const out = buildPlatforms([{ files }], network);
  const index = (name) => out.platforms.findIndex((p) => p[0] === name);
  assert.deepEqual(out.platforms[index('Central')], ['Central', '1', 151.201, -33.881]);
  assert.deepEqual(out.platforms[index('Redfern')], ['Redfern', '5', 151.191, -33.891]);
  assert.deepEqual(out.patterns, [[4, index('Central'), index('Redfern')]]);
  assert.deepEqual(decodeTrips(out.trips[0]), ['1A.8.111', '1A.8.222']);
});

function straightShape(index) {
  return {
    index,
    heading: () => 0,
    project: (x, y) => ({ s: x, distM: Math.abs(y), offsetM: y }),
  };
}

test('Platforms projects stops onto the scheduled shape and reports the next stop', () => {
  const shape = straightShape(0);
  const network = { shapes: [shape], segmentsNear: () => new Set([0]) };
  const data = {
    platforms: [['A', '1', 1000, 12], ['B', '2', 3000, 120], ['C', '3', 5000, -8]],
    patterns: [[0, 0, 1, 2]],
    trips: [frontCode(['T.1.1'])],
  };
  const platforms = new Platforms(data, network, (lon, lat) => [lon, lat]);
  assert.equal(platforms.stopsFor('T.9.9.1.X.8.1', straightShape(5)), null);
  const stops = platforms.stopsFor('T.9.9.1.X.8.1', shape);
  assert.deepEqual(stops.map((s) => [s.s, s.offset]), [[1000, 12], [3000, 0], [5000, -8]]);
  assert.equal(platforms.nextStop(stops, 990, 1).platform.station, 'A');
  assert.equal(platforms.nextStop(stops, 990, 1).at, true);
  assert.equal(platforms.nextStop(stops, 1200, 1).platform.station, 'B');
  assert.equal(platforms.nextStop(stops, 1200, 1).at, false);
  assert.equal(platforms.nextStop(stops, 6000, 1), null);
});

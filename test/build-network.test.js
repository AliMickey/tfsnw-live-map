import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, cleanShape, simplify, removeSpurs, buildNetwork } from '../scripts/build-network.mjs';

test('parseCsv handles quotes, commas, CRLF and a BOM', () => {
  const rows = parseCsv('﻿"a","b"\r\n"x, y","say ""hi"""\r\n1,2\r\n');
  assert.deepEqual(rows, [{ a: 'x, y', b: 'say "hi"' }, { a: '1', b: '2' }]);
});

test('cleanShape drops a stray far-away point', () => {
  const pts = [[115.877, -31.943], [141.466, -31.96], [141.47, -31.96], [141.48, -31.961]];
  assert.deepEqual(cleanShape(pts), pts.slice(1));
});

const M = 1 / 111000;
const line = (n, step = 10) => Array.from({ length: n }, (_, i) => [151 + i * step * M, -33.8]);

test('removeSpurs drops a detour out to a stop and back', () => {
  const pts = line(10);
  const spur = [...pts.slice(0, 5), [pts[4][0] + 3 * M, -33.8 + 4 * M], pts[4], ...pts.slice(5)];
  assert.deepEqual(removeSpurs(spur), pts);
});

test('removeSpurs drops a spur that leaves at a sharp angle', () => {
  const pts = line(10);
  const spur = [...pts.slice(0, 5), [pts[4][0] - 4 * M, -33.8 - 4 * M], pts[4], ...pts.slice(5)];
  assert.deepEqual(removeSpurs(spur), pts);
});

test('removeSpurs fixes points listed out of order', () => {
  const pts = line(12, 50);
  const swapped = [...pts.slice(0, 5), pts[6], pts[5], ...pts.slice(7)];
  const fixed = removeSpurs(swapped);
  for (let i = 1; i < fixed.length; i++) assert.ok(fixed[i][0] > fixed[i - 1][0]);
});

test('removeSpurs trims hooks at either end and keeps real curves', () => {
  const pts = line(20);
  const hooked = [[pts[0][0] + 2 * M, -33.8 - 6 * M], ...pts, [pts[19][0] + 3 * M, -33.8 + 7 * M]];
  assert.deepEqual(removeSpurs(hooked), pts);
  const curve = Array.from({ length: 40 }, (_, i) => {
    const a = (i / 39) * (Math.PI / 2);
    return [151 + 500 * Math.sin(a) * M, -33.8 + 500 * (1 - Math.cos(a)) * M];
  });
  assert.equal(removeSpurs(curve).length, curve.length);
});

test('simplify removes points on a straight line and keeps corners', () => {
  const line = Array.from({ length: 11 }, (_, i) => [151 + i * 1e-4, -33.8]);
  const corner = [...line, [151.001, -33.799]];
  assert.equal(simplify(line).length, 2);
  assert.equal(simplify(corner).length, 3);
});

const trains = {
  'routes.txt': 'route_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_color\n'
    + 'A_1,SydneyTrains,T1,City to X,T1 Line,2,F99D1C\nA_2,SydneyTrains,T1,City to X,T1 Line,2,F99D1C\n'
    + 'RTTA_REV,SydneyTrains,,Non Revenue,Non Revenue trips,2,888888\n',
  'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n'
    + 'A_1,-33.88,151.20,1\nA_1,-33.87,151.21,2\nA_2,-33.87,151.21,2\nA_2,-33.88,151.20,1\nRTTA_REV,-33.88,151.2,1\n',
  'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\n'
    + '1,Central Station,-33.88,151.20,1,\n2,Central Station Platform 1,-33.88,151.20,0,1\n',
  'trips.txt': 'route_id,service_id,trip_id,trip_headsign,direction_id,shape_id\n'
    + 'A_1,s,t1,X,0,A_1\nRTTA_REV,s,t2,Empty Train,0,RTTA_REV\n',
  'vehicle_categories.txt': 'vehicle_category_id,vehicle_category_name\nA8,8 car Waratah\n',
};

const metro = {
  'routes.txt': '﻿route_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_color\n'
    + '"M_1","SM","M1","Metro Line","Sydney Metro Network","401","168388"\n',
  'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n'
    + '10,-33.70,150.90,0\n10,-33.80,151.10,1\n11,-33.80,151.10,0\n11,-33.70,150.90,1\n12,-33.75,151.00,0\n12,-33.70,150.90,1\n',
  'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\n'
    + '9,Central Station,-33.8835,151.2045,1,\n8,Tallawong Station,-33.70,150.90,1,\n',
  'trips.txt': 'route_id,service_id,trip_id,shape_id,trip_headsign,direction_id\n'
    + 'M_1,s,m1,10,Bankstown,1\nM_1,s,m2,10,Bankstown,1\nM_1,s,m3,11,Tallawong,0\nM_1,s,m4,12,Epping,0\nM_1,s,m5,11,Tallawong,0\n',
};

test('buildNetwork maps Sydney Trains routes to deduplicated shapes', () => {
  const n = buildNetwork([{ files: trains }]);
  assert.equal(n.shapes.length, 1);
  assert.equal(n.routes.A_1.shape, 0);
  assert.equal(n.routes.A_2.shape, 0);
  assert.equal(n.routes.RTTA_REV.shape, null);
  assert.equal(n.routes.A_1.color, '#F99D1C');
  assert.equal(n.routes.A_1.type, 2);
  assert.deepEqual(n.stations, [['Central', 151.2, -33.88]]);
  assert.equal(n.categories.A8, '8 car Waratah');
  assert.deepEqual(n.shapes[0], [15120000, -3388000, 1000, 1000]);
  assert.deepEqual(n.tripHeadsigns, {});
});

test('buildNetwork picks metro shapes and headsigns per direction', () => {
  const n = buildNetwork([{ files: trains }, { files: metro, headsigns: true }]);
  const m = n.routes.M_1;
  assert.equal(m.type, 401);
  assert.deepEqual(Object.keys(m.dirShapes), ['0', '1']);
  assert.notEqual(m.dirShapes['0'], m.dirShapes['1']);
  assert.deepEqual(m.headsigns, { 0: 'Tallawong', 1: 'Bankstown' });
  assert.deepEqual(n.tripHeadsigns, { m4: 'Epping' });
  assert.deepEqual(n.stations.map((s) => s[0]), ['Central', 'Tallawong']);
});

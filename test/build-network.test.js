import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, cleanShape, buildNetwork } from '../scripts/build-network.mjs';

test('parseCsv handles quotes, commas and CRLF', () => {
  const rows = parseCsv('"a","b"\r\n"x, y","say ""hi"""\r\n1,2\r\n');
  assert.deepEqual(rows, [{ a: 'x, y', b: 'say "hi"' }, { a: '1', b: '2' }]);
});

test('cleanShape drops a stray far-away point', () => {
  const pts = [[115.877, -31.943], [141.466, -31.96], [141.47, -31.96], [141.48, -31.961]];
  assert.deepEqual(cleanShape(pts), pts.slice(1));
});

test('buildNetwork maps routes to deduplicated shapes', () => {
  const files = {
    'routes.txt': 'route_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_color\n'
      + 'A_1,SydneyTrains,T1,City to X,T1 Line,2,F99D1C\nA_2,SydneyTrains,T1,City to X,T1 Line,2,F99D1C\n'
      + 'RTTA_REV,SydneyTrains,,Non Revenue,Non Revenue trips,2,888888\n',
    'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n'
      + 'A_1,-33.88,151.20,1\nA_1,-33.87,151.21,2\nA_2,-33.87,151.21,2\nA_2,-33.88,151.20,1\nRTTA_REV,-33.88,151.2,1\n',
    'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\n'
      + '1,Central Station,-33.88,151.20,1,\n2,Central Station Platform 1,-33.88,151.20,0,1\n',
    'vehicle_categories.txt': 'vehicle_category_id,vehicle_category_name\nA8,8 car Waratah\n',
  };
  const n = buildNetwork(files);
  assert.equal(n.shapes.length, 1);
  assert.equal(n.routes.A_1.shape, 0);
  assert.equal(n.routes.A_2.shape, 0);
  assert.equal(n.routes.RTTA_REV.shape, null);
  assert.equal(n.routes.A_1.color, '#F99D1C');
  assert.deepEqual(n.stations, [['Central', 151.2, -33.88]]);
  assert.equal(n.categories.A8, '8 car Waratah');
  assert.deepEqual(n.shapes[0], [15120000, -3388000, 1000, 1000]);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLEETS } from '../src/fleets.js';
import { buildCar } from '../src/train-models.js';

for (const [name, fleet] of Object.entries(FLEETS)) {
  for (const part of ['cab', 'mid']) {
    test(`${name} ${part} car geometry matches its spec`, () => {
      const spec = fleet[part];
      const g = buildCar(spec, part === 'cab');
      for (const v of g.attributes.position.array) assert.ok(Number.isFinite(v));
      g.computeBoundingBox();
      const { min, max } = g.boundingBox;
      assert.ok(Math.abs(max.z - spec.height) < 0.01, `height ${max.z} vs ${spec.height}`);
      assert.ok(Math.abs(max.y - min.y - spec.width) < 0.15, `width ${max.y - min.y} vs ${spec.width}`);
      assert.ok(Math.abs(max.x - min.x - spec.length) < 1, `length ${max.x - min.x} vs ${spec.length}`);
      assert.equal(g.attributes.color.count, g.attributes.position.count);
    });
  }
}

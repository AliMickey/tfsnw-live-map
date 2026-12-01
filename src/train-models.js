import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const GLASS = '#151c24';
const UNDERFRAME = '#26292d';
const BOGIE = '#1b1d20';
const GANGWAY = '#202326';
const HEADLIGHT = '#fff6d8';

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Right half of the body cross-section, bottom to top, as [y, z]: vertical
// side, an inward lean above the shoulder, then a rounded roof edge.
function profile(spec) {
  const w = spec.width / 2;
  const h = spec.height;
  const r = spec.roofRadius;
  const pts = [[w, spec.floor], [w, spec.shoulder], [w - spec.lean, h - r]];
  for (let i = 1; i <= 5; i++) {
    const a = (i / 5) * (Math.PI / 2);
    pts.push([w - spec.lean - r + r * Math.cos(a), h - r + r * Math.sin(a)]);
  }
  pts.push([0, h]);
  return pts;
}

function profileShape(half) {
  const shape = new THREE.Shape();
  shape.moveTo(-half[0][0], half[0][1]);
  for (const [y, z] of half) shape.lineTo(y, z);
  for (let i = half.length - 2; i >= 0; i--) shape.lineTo(-half[i][0], half[i][1]);
  shape.closePath();
  return shape;
}

function sideAt(half, z) {
  for (let i = 1; i < half.length; i++) {
    const [y0, z0] = half[i - 1];
    const [y1, z1] = half[i];
    if (z <= z1) return y0 + ((y1 - y0) * (z - z0)) / ((z1 - z0) || 1);
  }
  return half[half.length - 1][0];
}

function paint(geometry, colorAt) {
  geometry.deleteAttribute('uv');
  const pos = geometry.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    c.set(colorAt(pos.getX(i), pos.getY(i), pos.getZ(i)));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

const solid = (color) => () => color;

// Extruded along +Z by three.js; remap to X along the car, Y across, Z up.
function extrude(shape, x0, x1, steps = 1) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: x1 - x0, steps, bevelEnabled: false, curveSegments: 1 });
  g.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, x0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1));
  return g;
}

function box(lx, ly, lz, x, y, z) {
  return new THREE.BoxGeometry(lx, ly, lz).translate(x, y, z);
}

// Thin strips that follow the body side between two heights, on both sides.
function sideStrip(half, zMin, zMax, x0, x1, offset) {
  const pts = [];
  const zs = [zMin, ...half.map((p) => p[1]).filter((z) => z > zMin && z < zMax), zMax];
  for (const z of zs) pts.push([sideAt(half, z), z]);
  const positions = [];
  const push = (a, b, c) => positions.push(...a, ...b, ...c);
  for (const sign of [1, -1]) {
    for (let i = 1; i < pts.length; i++) {
      const [ya, za] = pts[i - 1];
      const [yb, zb] = pts[i];
      const ny = zb - za;
      const nz = -(yb - ya);
      const len = Math.hypot(ny, nz) || 1;
      const oy = (ny / len) * offset;
      const oz = (nz / len) * offset;
      const a0 = [x0, sign * (ya + oy), za + oz];
      const a1 = [x1, sign * (ya + oy), za + oz];
      const b0 = [x0, sign * (yb + oy), zb + oz];
      const b1 = [x1, sign * (yb + oy), zb + oz];
      if (sign > 0) { push(a0, b1, a1); push(a0, b0, b1); }
      else { push(a0, a1, b1); push(a0, b1, b0); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

function setback(nose, z, height) {
  return nose.rake * smoothstep(nose.rakeFrom, height, z) + nose.chin * (1 - smoothstep(0.4, nose.rakeFrom, z));
}

function noseSection(spec, half, xEnd) {
  const { nose } = spec;
  const start = xEnd - nose.length;
  const g = extrude(profileShape(half), start, xEnd, 8);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const u = Math.min(1, Math.max(0, (x - start) / nose.length));
    const edge = Math.abs(y) / (spec.width / 2);
    pos.setX(i, x - setback(nose, z, spec.height) * u ** 1.6 - nose.round * u ** 2 * edge ** 3);
    pos.setY(i, y * (1 - nose.taper * u ** 2));
  }
  g.computeVertexNormals();
  return paint(g, (x, y, z) => {
    const u = (x - start) / nose.length;
    if (z > spec.height - 0.15) return spec.livery.roof;
    if (u > nose.frontFrom) return spec.livery.front;
    return spec.cabSideLength ? spec.livery.cabSide : spec.livery.body;
  });
}

function windscreen(spec, xEnd) {
  const { nose } = spec;
  const rows = 5;
  const z0 = nose.screen[0];
  const z1 = nose.screen[1];
  const halfW = (spec.width / 2) * (1 - nose.taper) - 0.25;
  const positions = [];
  const at = (z, y) => [xEnd - setback(nose, z, spec.height) - nose.round * Math.abs(y / (spec.width / 2)) ** 3 + 0.03, y, z];
  for (let r = 0; r < rows; r++) {
    const za = z0 + ((z1 - z0) * r) / rows;
    const zb = z0 + ((z1 - z0) * (r + 1)) / rows;
    for (let c = 0; c < 4; c++) {
      const ya = -halfW + (2 * halfW * c) / 4;
      const yb = -halfW + (2 * halfW * (c + 1)) / 4;
      positions.push(...at(za, ya), ...at(za, yb), ...at(zb, yb), ...at(za, ya), ...at(zb, yb), ...at(zb, ya));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

function doorCentres(spec, x0, x1) {
  const n = spec.doorsPerSide;
  const length = x1 - x0;
  return Array.from({ length: n }, (_, i) => x0 + (length * (i + 0.5)) / n);
}

export function buildCar(spec, cab) {
  const half = profile(spec);
  const L = spec.length;
  const front = L / 2;
  const bodyEnd = cab ? front - spec.nose.length : front;
  const sideStart = cab && spec.cabSideLength ? bodyEnd - spec.cabSideLength : bodyEnd;
  const shell = (colour) => (x, y, z) => (z > spec.height - 0.15 ? spec.livery.roof : colour);
  const parts = [];

  parts.push(paint(extrude(profileShape(half), -L / 2, sideStart), shell(spec.livery.body)));
  if (sideStart < bodyEnd) parts.push(paint(extrude(profileShape(half), sideStart, bodyEnd), shell(spec.livery.cabSide)));
  if (cab) {
    parts.push(noseSection(spec, half, front));
    parts.push(paint(windscreen(spec, front), solid(GLASS)));
    for (const s of [-1, 1]) {
      const y = s * (spec.width / 2 - 0.45) * (1 - spec.nose.taper);
      const z = spec.nose.lights;
      parts.push(paint(box(0.06, 0.32, 0.16, front - setback(spec.nose, z, spec.height) - spec.nose.round * 0.4 + 0.04, y, z), solid(HEADLIGHT)));
    }
  } else {
    parts.push(paint(box(0.45, 1.3, 2.3, front + 0.22, 0, spec.floor + 1.3), solid(GANGWAY)));
  }
  parts.push(paint(box(0.45, 1.3, 2.3, -L / 2 - 0.22, 0, spec.floor + 1.3), solid(GANGWAY)));

  const winX0 = -L / 2 + 0.8;
  const winX1 = bodyEnd - 0.6;
  for (const [z0, z1] of spec.windows) parts.push(paint(sideStrip(half, z0, z1, winX0, winX1, 0.02), solid(GLASS)));
  if (spec.stripe) parts.push(paint(sideStrip(half, spec.stripe[0], spec.stripe[1], -L / 2 + 0.2, bodyEnd, 0.025), solid(spec.livery.stripe)));

  const doorHeight = Math.min(2.05, spec.height - spec.doorFloor - 0.35);
  for (const xc of doorCentres(spec, -L / 2, cab ? sideStart - 1.5 : front)) {
    parts.push(paint(sideStrip(half, spec.doorFloor, spec.doorFloor + doorHeight, xc - spec.doorWidth / 2, xc + spec.doorWidth / 2, 0.04), solid(spec.livery.doors)));
  }

  const bogieX = L / 2 - 3.2;
  parts.push(paint(box(L - 8.5, spec.width - 0.6, 0.5, 0, 0, spec.floor - 0.05), solid(UNDERFRAME)));
  for (const s of [-1, 1]) parts.push(paint(box(2.8, spec.width - 0.5, 0.75, s * bogieX, 0, 0.42), solid(BOGIE)));

  const merged = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  merged.computeBoundingSphere();
  return merged;
}

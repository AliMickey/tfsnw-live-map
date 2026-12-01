import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MercatorCoordinate } from 'maplibre-gl';

const CAR_LENGTH = 20;
const CAR_GAP = 0.8;
const CAPACITY = 4000;

const BODY_COLOR = new THREE.Color('#D5DAE0');
const LOCO_COLOR = new THREE.Color('#3B4148');
const SELECTED_COLOR = new THREE.Color('#FFE36E');
const OCCUPANCY_COLORS = [
  new THREE.Color('#3FBF6A'),
  new THREE.Color('#3FBF6A'),
  new THREE.Color('#C8C83C'),
  new THREE.Color('#F0A030'),
  new THREE.Color('#E8483C'),
  new THREE.Color('#E8483C'),
  new THREE.Color('#E8483C'),
];

function hash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h;
}

const lengthScale = (zoom) => Math.min(8, Math.max(1, 2 ** (14 - zoom)));
const widthScale = (zoom) => Math.min(100, Math.max(1, 2 ** (17.4 - zoom)));

function bodyGeometry(sideTop, roof) {
  const s = new THREE.Shape();
  s.moveTo(-1.5, 0.45);
  s.lineTo(1.5, 0.45);
  s.lineTo(1.5, sideTop);
  s.quadraticCurveTo(1.47, roof - 0.05, 1.0, roof);
  s.lineTo(-1.0, roof);
  s.quadraticCurveTo(-1.47, roof - 0.05, -1.5, sideTop);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: CAR_LENGTH, bevelEnabled: false, curveSegments: 4 });
  // Extrusion runs along +Z; map it to +X (along track), shape X to Y, shape Y to Z (up).
  g.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, -CAR_LENGTH / 2, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1));
  return g;
}

function box(lx, ly, lz, x, z) {
  return new THREE.BoxGeometry(lx, ly, lz).translate(x, 0, z);
}

function buildGeometries() {
  return {
    bodyDD: bodyGeometry(3.3, 4.3),
    bodySD: bodyGeometry(2.9, 3.8),
    windowsDD: mergeGeometries([
      box(CAR_LENGTH - 1.8, 3.08, 0.75, 0, 1.45),
      box(CAR_LENGTH - 1.8, 3.08, 0.7, 0, 2.85),
    ]),
    windowsSD: box(CAR_LENGTH - 1.8, 3.08, 0.8, 0, 2.05),
    stripe: box(CAR_LENGTH - 0.2, 3.06, 0.3, 0, 0.75),
    under: box(CAR_LENGTH - 2, 2.4, 0.5, 0, 0.25),
    cabDD: box(0.08, 2.3, 0.9, CAR_LENGTH / 2 + 0.05, 3.0),
    cabSD: box(0.08, 2.3, 0.85, CAR_LENGTH / 2 + 0.05, 2.35),
  };
}

export class TrainLayer {
  constructor(model, options) {
    this.id = 'trains';
    this.type = 'custom';
    this.renderingMode = '3d';
    this.model = model;
    this.options = options;
    this.layout = new Map();
  }

  onAdd(map, gl) {
    this.map = map;
    this.camera = new THREE.Camera();
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(0.3, 0.7, 1);
    this.scene.add(sun);

    const g = buildGeometries();
    const solid = (color) => new THREE.MeshLambertMaterial({ color });
    const make = (geometry, material, colored) => {
      const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (colored) {
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3);
        mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      }
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.scene.add(mesh);
      return mesh;
    };
    const glass = solid(0x18212b);
    this.meshes = {
      bodyDD: make(g.bodyDD, solid(0xffffff), true),
      bodySD: make(g.bodySD, solid(0xffffff), true),
      windowsDD: make(g.windowsDD, glass, false),
      windowsSD: make(g.windowsSD, glass, false),
      stripe: make(g.stripe, solid(0xffffff), true),
      under: make(g.under, solid(0x24272b), false),
      cabDD: make(g.cabDD, glass, false),
      cabSD: make(g.cabSD, glass, false),
    };

    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
  }

  onRemove() {
    this.renderer?.dispose();
  }

  isVisible(t) {
    if (t.service === 'nonrevenue') return this.options.nonrevenue;
    if (t.service === 'other') return this.options.other;
    return true;
  }

  render(gl, options) {
    const map = this.map;
    const zoom = map.getZoom();
    const sl = lengthScale(zoom);
    const sw = widthScale(zoom);
    const origin = MercatorCoordinate.fromLngLat(map.getCenter());
    const unit = origin.meterInMercatorCoordinateUnits();
    const ox = origin.x;
    const oy = origin.y;

    const counts = Object.fromEntries(Object.keys(this.meshes).map((k) => [k, 0]));
    const color = new THREE.Color();
    const lineColor = new THREE.Color();
    const lineTint = Math.min(1, Math.max(0, (14 - zoom) / 1.5));
    let lift = 0;
    const put = (name, x, y, heading, flip = false) => {
      const mesh = this.meshes[name];
      const i = counts[name]++;
      if (i >= CAPACITY) return -1;
      const a = heading + (flip ? Math.PI : 0);
      const c = Math.cos(a);
      const s = Math.sin(a);
      const e = mesh.instanceMatrix.array;
      const o = i * 16;
      e[o] = c * sl; e[o + 1] = s * sl; e[o + 2] = 0; e[o + 3] = 0;
      e[o + 4] = -s * sw; e[o + 5] = c * sw; e[o + 6] = 0; e[o + 7] = 0;
      e[o + 8] = 0; e[o + 9] = 0; e[o + 10] = sw; e[o + 11] = 0;
      e[o + 12] = x; e[o + 13] = y; e[o + 14] = lift; e[o + 15] = 1;
      return i;
    };

    this.layout.clear();
    for (const t of this.model.trains.values()) {
      if (!this.isVisible(t)) continue;
      // Exaggerated trains on parallel tracks overlap; stagger heights to avoid z-fighting.
      lift = sw > 1.5 ? (hash(t.key) % 10) * 0.08 * sw : 0;
      const cars = [];
      if (t.shape && t.display != null) {
        const step = sl * (CAR_LENGTH + CAR_GAP);
        for (let k = 0; k < t.carCount; k++) {
          const front = t.display - t.dir * step * k;
          const back = front - t.dir * sl * CAR_LENGTH;
          const pf = t.shape.pointAt(front);
          const pb = t.shape.pointAt(back);
          cars.push([(pf[0] + pb[0]) / 2, (pf[1] + pb[1]) / 2, Math.atan2(-(pf[1] - pb[1]), pf[0] - pb[0])]);
        }
      } else if (t.free) {
        cars.push([t.free[0], t.free[1], 0]);
      } else continue;
      this.layout.set(t.key, cars);

      const selected = this.options.selected === t.key;
      const deck = t.kind === 'dd' ? 'DD' : 'SD';
      cars.forEach(([mx, my, heading], k) => {
        const x = (mx - ox) / unit;
        const y = -(my - oy) / unit;
        if (selected) color.copy(SELECTED_COLOR);
        else if (this.options.occupancy && t.occupancy && t.occupancy[k] != null && t.occupancy[k] >= 0) {
          color.copy(OCCUPANCY_COLORS[Math.min(t.occupancy[k], 6)]);
        } else {
          color.copy(t.kind === 'loco' ? LOCO_COLOR : BODY_COLOR);
          if (lineTint > 0) color.lerp(lineColor.set(t.color), lineTint);
        }
        const bi = put(`body${deck}`, x, y, heading);
        if (bi >= 0) this.meshes[`body${deck}`].setColorAt(bi, color);
        const si = put('stripe', x, y, heading);
        if (si >= 0) this.meshes.stripe.setColorAt(si, color.set(t.color));
        put(`windows${deck}`, x, y, heading);
        put('under', x, y, heading);
        if (k === 0) put(`cab${deck}`, x, y, heading);
        if (k === cars.length - 1) put(`cab${deck}`, x, y, heading, true);
      });
    }

    for (const [name, mesh] of Object.entries(this.meshes)) {
      mesh.count = Math.min(counts[name], CAPACITY);
      for (const [attr, size] of [[mesh.instanceMatrix, 16], [mesh.instanceColor, 3]]) {
        if (!attr) continue;
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, Math.max(1, mesh.count) * size);
        attr.needsUpdate = true;
      }
    }

    const m = new THREE.Matrix4().fromArray(options.defaultProjectionData.mainMatrix);
    const local = new THREE.Matrix4().makeTranslation(ox, oy, 0).scale(new THREE.Vector3(unit, -unit, unit));
    this.camera.projectionMatrix = m.multiply(local);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }

  pick(point, radius = 18) {
    let best = null;
    for (const [key, cars] of this.layout) {
      for (const [mx, my] of cars) {
        const p = this.map.project(new MercatorCoordinate(mx, my, 0).toLngLat());
        const d = Math.hypot(p.x - point.x, p.y - point.y);
        if (d < radius && (!best || d < best.d)) best = { key, d };
      }
    }
    return best?.key ?? null;
  }

  headPosition(key) {
    const cars = this.layout.get(key);
    if (!cars) return null;
    return new MercatorCoordinate(cars[0][0], cars[0][1], 0).toLngLat();
  }
}

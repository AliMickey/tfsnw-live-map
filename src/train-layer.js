import * as THREE from 'three';
import { MercatorCoordinate } from 'maplibre-gl';
import { FLEETS } from './fleets.js';
import { buildCar } from './train-models.js';
import { offsetAt } from './platforms.js';

const CAR_GAP = 0.8;
const CAPACITY = 1500;

const WHITE = new THREE.Color('#ffffff');
const SELECTED_COLOR = new THREE.Color('#ffe36e');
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
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3a3a, 2.4));
    const sun = new THREE.DirectionalLight(0xffffff, 2.0);
    sun.position.set(0.3, 0.7, 1);
    this.scene.add(sun);

    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.meshes = new Map();
    for (const [name, f] of Object.entries(FLEETS)) {
      for (const part of ['cab', 'mid']) {
        const mesh = new THREE.InstancedMesh(buildCar(f[part], part === 'cab'), material, CAPACITY);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3);
        mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.count = 0;
        this.scene.add(mesh);
        this.meshes.set(`${name}:${part}`, mesh);
      }
    }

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
    const lineTint = Math.min(1, Math.max(0, (14 - zoom) / 1.5));

    const counts = new Map([...this.meshes.keys()].map((k) => [k, 0]));
    const color = new THREE.Color();
    const lineColor = new THREE.Color();
    let lift = 0;
    const put = (key, x, y, heading, tint) => {
      const mesh = this.meshes.get(key);
      const i = counts.get(key);
      if (i >= CAPACITY) return;
      counts.set(key, i + 1);
      const c = Math.cos(heading);
      const s = Math.sin(heading);
      const e = mesh.instanceMatrix.array;
      const o = i * 16;
      e[o] = c * sl; e[o + 1] = s * sl; e[o + 2] = 0; e[o + 3] = 0;
      e[o + 4] = -s * sw; e[o + 5] = c * sw; e[o + 6] = 0; e[o + 7] = 0;
      e[o + 8] = 0; e[o + 9] = 0; e[o + 10] = sw; e[o + 11] = 0;
      e[o + 12] = x; e[o + 13] = y; e[o + 14] = lift; e[o + 15] = 1;
      mesh.setColorAt(i, tint);
    };

    this.layout.clear();
    for (const t of this.model.trains.values()) {
      if (!this.isVisible(t)) continue;
      // Exaggerated trains on parallel tracks overlap; stagger heights to avoid z-fighting.
      lift = sw > 1.5 ? (hash(t.key) % 10) * 0.08 * sw : 0;
      const fleet = FLEETS[t.fleet] || FLEETS.dd;
      const n = t.carCount;
      const cars = [];
      if (t.shape && t.display != null) {
        let offset = 0;
        for (let k = 0; k < n; k++) {
          const cab = k === 0 || k === n - 1;
          const length = (cab ? fleet.cab : fleet.mid).length;
          const front = t.display - t.dir * sl * offset;
          const back = front - t.dir * sl * length;
          const pf = t.shape.pointAtOffset(front, offsetAt(t.stops, front));
          const pb = t.shape.pointAtOffset(back, offsetAt(t.stops, back));
          cars.push([(pf[0] + pb[0]) / 2, (pf[1] + pb[1]) / 2, Math.atan2(-(pf[1] - pb[1]), pf[0] - pb[0]), cab]);
          offset += length + CAR_GAP;
        }
      } else if (t.free) {
        cars.push([t.free[0], t.free[1], 0, true]);
      } else continue;
      this.layout.set(t.key, cars);

      const selected = this.options.selected === t.key;
      if (lineTint > 0) lineColor.set(t.color);
      cars.forEach(([mx, my, heading, cab], k) => {
        if (selected) color.copy(WHITE).lerp(SELECTED_COLOR, 0.75);
        else if (this.options.occupancy && t.occupancy && t.occupancy[k] >= 0) {
          color.copy(OCCUPANCY_COLORS[Math.min(t.occupancy[k], 6)]);
        } else {
          color.copy(WHITE);
          if (lineTint > 0) color.lerp(lineColor, lineTint);
        }
        const tail = cab && k === cars.length - 1 && k > 0;
        put(`${t.fleet in FLEETS ? t.fleet : 'dd'}:${cab ? 'cab' : 'mid'}`, (mx - ox) / unit, -(my - oy) / unit, heading + (tail ? Math.PI : 0), color);
      });
    }

    for (const [key, mesh] of this.meshes) {
      mesh.count = counts.get(key);
      for (const [attr, size] of [[mesh.instanceMatrix, 16], [mesh.instanceColor, 3]]) {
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

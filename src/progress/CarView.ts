import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SUN_DIR } from '../render/Environment';
import { CarModel, HAZARDS } from './CarModel';
import type { Solid, SolidSource } from '../physics/Solids';
import type { CarStop } from './CarRun';
import { LOT_DEPTH, ROAD_HALF, type PassRoads } from './Roads';

/** World lookups the view needs (all in world space; the view subtracts the floating origin). */
export interface CarWorld {
  /** Is the ground at (s, l) there to read? If not it is on its way. */
  ask?: (s: number, l: number) => boolean;
  /** World (x, z) of local (s, l). */
  toWorld(s: number, l: number, out: Float64Array): Float64Array;
  /** Snow surface height at local (s, l). */
  height(s: number, l: number): number;
  /** Fall-line heading at s (0 = downhill along -Z). */
  heading(s: number, l: number): number;
}

const SMOKE = 240;
const SMOKE_LIFE = 50;
const POLES = 96;
const POLE_SPACING = 24;
const POLE_REACH = 420;

function colored(g: THREE.BufferGeometry, c: THREE.ColorRepresentation): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const col = new THREE.Color(c);
  const n = geo.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = col.r; a[i * 3 + 1] = col.g; a[i * 3 + 2] = col.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  geo.deleteAttribute('uv');
  return geo;
}

function smokeTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  // Billowy: a few soft lumps knocked out of the disc.
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2, r = 18 + (i % 3) * 4;
    const h = g.createRadialGradient(32 + Math.cos(a) * r, 32 + Math.sin(a) * r, 0, 32 + Math.cos(a) * r, 32 + Math.sin(a) * r, 9);
    h.addColorStop(0, 'rgba(0,0,0,0.35)');
    h.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = h;
    g.fillRect(0, 0, 64, 64);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Metres at which the flare's stick, the poles and (in the headset) the car itself are thinner than a pixel or lost behind their own beacons. */
const FLARE_FAR = 250, POLES_FAR = 900, CAR_FAR = 1500;
/** From the middle of the car to its wheels (m). */
const WHEEL_X = 0.75, WHEEL_Z = 1.4;

/**
 * Everything that leads the rider to the car without a word on screen:
 *  - a red signal flare by the pull-out, its smoke column rising 60 m and leaning in the wind,
 *    seen from the top of the run (drawn through the haze at half the fog, so it reads from afar);
 *  - the car's hazard lights flashing amber, as beacons that keep their size on screen far away;
 *  - orange-tipped road marker poles along the pass road's outer edge near the rider, so the road
 *    (and its gap kickers) can be read before it arrives.
 */
export class CarView implements SolidSource {
  /** The car itself: body and bonnet, and the cabin with what is on its roof (CarModel). */
  readonly solids: Solid[] = [];
  boundX = 0;
  boundZ = 1e9;
  readonly boundR = 4;
  readonly group = new THREE.Group();
  private readonly car = new THREE.Group();
  private readonly model: CarModel;
  private readonly beacons: THREE.Points;
  private readonly beaconMat: THREE.ShaderMaterial;
  private readonly smoke: THREE.Points;
  private readonly smokePos: Float32Array;
  private readonly smokeAge: Float32Array;
  private readonly smokeSeed: Float32Array;
  private readonly flare: THREE.Mesh;
  private readonly poles: THREE.InstancedMesh;
  private readonly smokeUniforms = { uFog: { value: 0.00085 * 0.5 }, uSun: { value: SUN_DIR }, uPx: { value: 1 } };
  private time = 0;
  /** World position of the car (valid while a stop has a lot). */
  readonly carWorld = new THREE.Vector3();
  private readonly flareWorld = new THREE.Vector3();
  private readonly w = new Float64Array(2);
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly sc = new THREE.Vector3(1, 1, 1);
  private lastLot = '';
  /** How the snow under the wheels tilts the car, and how far it lies above the snow under its middle. */
  private pitch = 0;
  private roll = 0;
  private lift = 0;
  private poleKey = NaN;
  private poleJob: Generator<void> | null = null;
  private readonly poleMats = new Float32Array(POLES * 16);
  private readonly poleOrigin = new THREE.Vector3();
  private readonly poleNext = new THREE.Vector3();

  constructor(private readonly roads: PassRoads, private readonly world: CarWorld, private readonly detail = true) {
    this.model = new CarModel(detail);
    this.car.add(this.model.root);
    this.group.add(this.car);
    // Beacons: one point per hazard lamp, a fixed size on screen however far away.
    const bp = new Float32Array(HAZARDS.length * 3);
    HAZARDS.forEach((p, i) => p.toArray(bp, i * 3));
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(bp, 3));
    this.beaconMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
      uniforms: { uOn: { value: 1 }, uPx: { value: 1 } },
      vertexShader: /* glsl */ `
        uniform float uOn, uPx;
        varying float vA;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float d = -mv.z;
          gl_Position = projectionMatrix * mv;
          // Close up a real lamp glow; far away a steady few pixels, so the car reads from the top.
          gl_PointSize = uPx * clamp(1400.0 / max(d, 1.0), 5.0, 60.0);
          vA = uOn;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float a = exp(-r * r * 5.0) * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vec3(1.0, 0.55, 0.08) * a * 1.6, a);
        }`,
    });
    this.beacons = new THREE.Points(bg, this.beaconMat);
    this.beacons.frustumCulled = false;
    this.car.add(this.beacons);
    // The flare: a stick in the snowbank, burning red.
    this.flare = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.35, 6), new THREE.MeshBasicMaterial({ color: 0xff2a1a, toneMapped: false }));
    this.group.add(this.flare);
    // Smoke column.
    this.smokePos = new Float32Array(SMOKE * 3);
    this.smokeAge = new Float32Array(SMOKE);
    this.smokeSeed = new Float32Array(SMOKE);
    for (let i = 0; i < SMOKE; i++) { this.smokeAge[i] = (i / SMOKE) * SMOKE_LIFE; this.smokeSeed[i] = (i * 0.618034) % 1; }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(this.smokePos, 3));
    sg.setAttribute('age', new THREE.BufferAttribute(this.smokeAge, 1));
    sg.setAttribute('seed', new THREE.BufferAttribute(this.smokeSeed, 1));
    const tex = smokeTexture();
    const smokeMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { ...this.smokeUniforms, uMap: { value: tex }, uLife: { value: SMOKE_LIFE } },
      vertexShader: /* glsl */ `
        attribute float age;
        attribute float seed;
        uniform float uLife, uPx;
        varying float vT, vSeed, vDist;
        varying vec3 vWorld;
        void main() {
          vT = age / uLife;
          vSeed = seed;
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          vec4 mv = viewMatrix * world;
          vDist = -mv.z;
          gl_Position = projectionMatrix * mv;
          // Puffs grow from a tight plume at the flare to 14 m billows high up.
          float size = mix(1.6, 24.0, sqrt(vT)) * (0.55 + 0.9 * fract(seed * 5.13));
          gl_PointSize = uPx * size * projectionMatrix[1][1] * 300.0 / max(vDist, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform float uFog;
        uniform vec3 uSun;
        varying float vT, vSeed, vDist;
        varying vec3 vWorld;
        void main() {
          vec2 pc = gl_PointCoord - 0.5;
          float a0 = vSeed * 6.283;
          pc = mat2(cos(a0), -sin(a0), sin(a0), cos(a0)) * pc + 0.5;
          float tex = texture2D(uMap, pc).a;
          // Dense red at the flare, thinning to a pale rose haze as it rises and spreads.
          float alpha = tex * (1.0 - smoothstep(0.5, 1.0, vT)) * smoothstep(0.0, 0.02, vT) * mix(0.7, 0.2, sqrt(vT));
          vec3 red = vec3(0.95, 0.16, 0.12);
          vec3 rose = vec3(0.98, 0.62, 0.58);
          vec3 col = mix(red, rose, smoothstep(0.0, 0.7, vT));
          // Low golden sun from behind lights the top of each puff; the shaded side goes violet.
          vec3 v = normalize(vWorld - cameraPosition);
          float back = pow(max(dot(v, uSun), 0.0), 4.0);
          col *= mix(vec3(0.72, 0.62, 0.78), vec3(1.35, 1.12, 0.92), 0.35 + 0.65 * (gl_PointCoord.y < 0.5 ? 1.0 : 0.6)) + back * 0.6;
          // Half the scene's fog, so the column still shows from the top of a long run.
          float f = 1.0 - exp(-pow(uFog * vDist, 2.0));
          col = mix(col, vec3(0.62, 0.70, 0.86), f);
          alpha *= 1.0 - f * 0.6;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col, alpha);
        }`,
    });
    this.smoke = new THREE.Points(sg, smokeMat);
    this.smoke.frustumCulled = false;
    this.group.add(this.smoke);
    // Marker poles: black, with an orange top and a reflector. One instanced draw call.
    const pole = mergeGeometries([
      colored(new THREE.CylinderGeometry(0.03, 0.035, 1.5, 5).translate(0, 0.75, 0), 0x16181b),
      colored(new THREE.CylinderGeometry(0.032, 0.032, 0.5, 5).translate(0, 1.75, 0), 0xff6a10),
      colored(new THREE.BoxGeometry(0.07, 0.12, 0.02).translate(0, 1.35, 0.035), 0xfff4e0),
    ])!;
    this.poles = new THREE.InstancedMesh(pole, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), POLES);
    this.poles.count = 0;
    this.poles.visible = false; // (an empty instanced mesh is still drawn: three.js has no instances to cull it by)
    this.poles.castShadow = detail;
    this.poles.frustumCulled = false;
    this.group.add(this.poles);
    this.group.visible = false;
  }

  /** Point size scale (pixel ratio and render height), so sizes match across screens and the headset. */
  setPixelScale(px: number): void {
    this.beaconMat.uniforms.uPx!.value = px;
    this.smokeUniforms.uPx.value = px;
  }

  /**
   * Per frame. `stop` is where the car waits (null: no car this run, or all stops behind);
   * (riderS, riderL) for the marker poles; `origin` is the floating origin.
   */
  update(dt: number, stop: CarStop | null, riderS: number, riderL: number, origin: THREE.Vector3, saved: boolean): void {
    this.time += dt;
    this.world.toWorld(riderS, riderL, this.w);
    const x = this.w[0]!, z = this.w[1]!;
    const lot = stop?.lot ?? null;
    this.group.visible = true;
    this.car.visible = this.smoke.visible = this.flare.visible = !!lot;
    this.boundZ = 1e9; // (solid only where it stands)
    if (lot) {
      const key = `${lot.road}:${lot.index}`;
      const carL = lot.l + 4;
      const fs = this.roads.roadS(lot.road, lot.l - 12) + ROAD_HALF + 1, fl = lot.l - 12;
      // (a lot can lie far ahead, where no snow is made yet: wait for it rather than make it on the spot)
      const there = !this.world.ask || (this.world.ask(lot.carS, carL) && this.world.ask(fs, fl));
      if (key !== this.lastLot && !there) {
        this.car.visible = this.smoke.visible = this.flare.visible = false;
        this.updatePoles(riderS, riderL, origin);
        return;
      }
      if (key !== this.lastLot) {
        this.lastLot = key;
        // The car stands in the pull-out, nose along the road; the flare burns at the lot's uphill corner.
        this.world.toWorld(lot.carS, carL, this.w);
        this.carWorld.set(this.w[0]!, this.world.height(lot.carS, carL), this.w[1]!);
        // (nose toward +l, its left side uphill)
        const nose = this.world.height(lot.carS, carL + WHEEL_Z), tail = this.world.height(lot.carS, carL - WHEEL_Z);
        const down = this.world.height(lot.carS + WHEEL_X, carL), up = this.world.height(lot.carS - WHEEL_X, carL);
        this.pitch = -Math.atan2(nose - tail, 2 * WHEEL_Z);
        this.roll = Math.atan2(down - up, 2 * WHEEL_X);
        this.lift = (nose + tail + down + up) / 4 - this.carWorld.y;
        this.setSolid(Math.PI / 2 - this.world.heading(lot.carS, carL) + 0.06);
        this.world.toWorld(fs, fl, this.w);
        this.flareWorld.set(this.w[0]!, this.world.height(fs, fl), this.w[1]!);
        // Seed the column so it is already standing when it first comes into view.
        for (let i = 0; i < SMOKE; i++) this.smokeAge[i] = ((i / SMOKE) * SMOKE_LIFE) % SMOKE_LIFE;
      }
      // Too far off to be a pixel wide, they cost the headset a draw call each: the beacons and the smoke show the way.
      this.flare.visible = Math.hypot(this.flareWorld.x - x, this.flareWorld.z - z) < FLARE_FAR;
      this.boundX = this.carWorld.x; this.boundZ = this.carWorld.z;
      const off = Math.hypot(this.carWorld.x - x, this.carWorld.z - z);
      this.model.root.visible = this.detail || off < CAR_FAR;
      const h = this.world.heading(lot.carS, carL);
      this.car.position.copy(this.carWorld).sub(origin);
      this.car.position.y += this.lift - 0.12; // wheels sunk into the fresh snow
      this.car.rotation.set(this.pitch, Math.PI / 2 - h + 0.06, this.roll, 'YXZ'); // nose along the road (+lateral)
      this.flare.position.copy(this.flareWorld).sub(origin);
      this.flare.position.y += 0.1;
      this.flare.rotation.set(0.3, 0, 0.2);
      // Hazards: on 0.45 s, off 0.35 s (stay lit once saved, as the engine idles).
      const on = saved || (this.time % 0.8) < 0.45 ? 1 : 0.08;
      this.beaconMat.uniforms.uOn!.value = on;
      this.model.update(on, !saved, off);
      this.updateSmoke(dt);
    }
    this.updatePoles(riderS, riderL, origin);
    this.poles.visible = this.poles.count > 0 && Math.hypot(this.poleOrigin.x - x, this.poleOrigin.z - z) < POLES_FAR;
  }

  private updateSmoke(dt: number): void {
    const base = this.flare.position;
    this.smoke.position.copy(base);
    // Wind leans the column toward +X (the way the snowfall drifts) and it wanders as it rises.
    for (let i = 0; i < SMOKE; i++) {
      let a = this.smokeAge[i]! + dt;
      if (a > SMOKE_LIFE) a -= SMOKE_LIFE;
      this.smokeAge[i] = a;
      const sd = this.smokeSeed[i]!;
      // Each puff leaves the flare on its own heading and drifts outward as the column spreads;
      // a slow swirl turns the whole column, and the wind leans it toward +X as it rises.
      const rise = 2.6 * a - 0.012 * a * a; // ~100 m tall: it has to read from 2 km up the face
      const lean = 0.006 * a * a + 0.12 * a;
      const ang = sd * 40 + a * 0.12;
      const spread = 0.25 + a * (0.16 + 0.14 * ((sd * 7.31) % 1));
      this.smokePos[i * 3] = lean + Math.cos(ang) * spread + Math.sin(a * 0.3 + sd * 12) * 0.6;
      this.smokePos[i * 3 + 1] = 0.3 + rise + Math.sin(sd * 23 + a * 0.2) * a * 0.05;
      this.smokePos[i * 3 + 2] = Math.sin(ang) * spread - a * 0.05;
    }
    const g = this.smoke.geometry;
    g.getAttribute('position').needsUpdate = true;
    g.getAttribute('age').needsUpdate = true;
  }

  /** Poles along the outer edge of the next road (and the one after) for a stretch either side of the rider. */
  private setSolid(yaw: number): void {
    const { x, y, z } = this.carWorld, base = y + this.lift - 0.12, nose = -Math.tan(this.pitch), side = Math.tan(this.roll), c = Math.cos(yaw), s = Math.sin(yaw);
    this.solids.length = 0;
    for (const [mid, hw, hd, high] of [[0, 0.95, 2.35, 1.25], [-0.85, 0.85, 1.5, 2.1]] as const) {
      this.solids.push({ x: x + s * mid, z: z + c * mid, yaw, hw, hd, y0: base - 1, y1: base + high, shape: (u, v) => (v + mid) * nose + u * side, stand: true });
    }
  }

  private updatePoles(riderS: number, riderL: number, origin: THREE.Vector3): void {
    const n0 = Math.max(1, this.roads.nearestRoad(riderS + 300));
    const lc = Math.round(riderL / POLE_SPACING);
    this.poles.position.copy(this.poleOrigin).sub(origin);
    const key = n0 * 65536 + lc;
    if (key !== this.poleKey) {
      this.poleKey = key;
      this.poleJob = this.placePoles(n0, lc, riderS, riderL);
    }
    // A road can lie 1.6 km ahead, where no snow has been built yet: a pole per frame.
    if (this.poleJob?.next().done) this.poleJob = null;
  }

  private *placePoles(n0: number, lc: number, riderS: number, riderL: number): Generator<void> {
    // Laid out around the first pole; the old ones stand until the new set is complete.
    let k = 0;
    const o = this.poleNext, at = this.poleMats;
    for (let n = n0; n <= n0 + 1 && k < POLES; n++) {
      if (Math.abs(this.roads.roadS(n, riderL) - riderS) > 1600) continue;
      for (let i = lc - Math.floor(POLE_REACH / POLE_SPACING); i <= lc + Math.floor(POLE_REACH / POLE_SPACING) && k < POLES; i++) {
        const l = i * POLE_SPACING;
        const s = this.roads.roadS(n, l) + ROAD_HALF + LOT_DEPTH * this.roads.lotWidth(n, l) + 0.6;
        yield;
        while (this.world.ask && !this.world.ask(s, l)) yield;
        this.world.toWorld(s, l, this.w);
        if (k === 0) o.set(Math.round(this.w[0]!), Math.round(this.world.height(s, l)), Math.round(this.w[1]!));
        // Buried to the knees in the new snow: a little over a metre still shows.
        this.v.set(this.w[0]! - o.x, this.world.height(s, l) - o.y - 0.55, this.w[1]! - o.z);
        this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, -this.world.heading(s, l) + (i % 2) * 0.4);
        this.m.compose(this.v, this.q, this.sc);
        this.m.toArray(at, 16 * k++);
      }
    }
    (this.poles.instanceMatrix.array as Float32Array).set(at);
    this.poleOrigin.copy(o);
    this.poles.count = k;
    this.poles.visible = k > 0;
    this.poles.instanceMatrix.needsUpdate = true;
  }
}

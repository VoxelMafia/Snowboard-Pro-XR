import * as THREE from 'three';
import type { WaterWake } from './WaterWake';
import { BOARD_CUT_GLSL, BOARD_NEAR_GLSL, TRAIL_Y0, boardCut, skidSweep, type BoardCut, type TrailWindow } from './TrailMap';

/** Stretches of track remembered (shared by all riders, oldest overwritten) and how long each is, metres. */
const PAST = 1536, STEP = 0.4;
/** Half the length of a cut along the board, metres. */
const HALF_LENGTH = 0.45;
/** A rider further than this from where they were a frame ago was moved, not ridden. */
const LEAP = 6;
/** A track's snow height not known (a mark): cut into the open surface only (see TrailMap). */
const NO_Y = -1e9;

/** One track per instance: from, to (world XZ) | direction (its length = half the cut's length over HALF_LENGTH), half width, depth | bank, sluff, when it was cut (-1 = now), world height of the snow it lies on (NO_Y: not known). */
function strokes(count: number, material: THREE.Material, order: number): THREE.Mesh<THREE.InstancedBufferGeometry> {
  const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(2, 2);
  g.setAttribute('position', quad.getAttribute('position')).setIndex(quad.index);
  for (const [name, size] of [['aSeg', 4], ['aCut', 4], ['aMore', 4]] as const) {
    g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(count * size), size).setUsage(THREE.DynamicDrawUsage));
  }
  g.instanceCount = 0;
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = order;
  return mesh;
}

/**
 * The tracks of everyone else on the mountain (ghosts, friends), cut into the rider's own TrailMap,
 * so they are the same trench, lips and thrown snow. Each frame one draw cuts what was just ridden.
 * The map only covers the snow around the rider: the last stretches are remembered, and cut into new
 * ground as the map moves over it. Nothing is allocated while riding.
 *
 * Per frame and rider, before TrailMap.update: `ride` while their board is on the snow, else `lift`.
 */
export class RiderTracks {
  readonly group = new THREE.Group();
  /** Ripples on open water: everyone riding here also feeds it (in slot k + 1; slot 0 is you). */
  wake: WaterWake | null = null;
  private readonly now: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private readonly past: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private readonly uniforms = {
    uCenter: { value: new THREE.Vector2() },
    uShift: { value: new THREE.Vector2() },
    uSize: { value: 64 },
    uTime: { value: 0 },
    /** World height the map's stored heights count from. */
    uLevel: { value: 0 },
  };
  /** Next stretch to write, and how many there are. */
  private head = 0;
  private count = 0;
  private time = 0;
  /** Marks were put down since the last frame. */
  private marked = false;
  private readonly on: Uint8Array;
  /** Whose each remembered stretch is (255 = a mark, nobody's). */
  private readonly owner = new Uint8Array(PAST).fill(255);
  private readonly moved: Uint8Array;
  /** Per rider: world height of the snow under their board (NO_Y: not known). */
  private readonly ys: Float64Array;
  /** Per rider: start of the open stretch (x, z), where they are (x, z), direction (x, z), time at its start. */
  private readonly at: Float64Array;
  private readonly cuts: BoardCut[];
  private readonly next: BoardCut = { depth: 0, halfWidth: 0, bank: 0, sluff: 0 };

  /**
   * `looseAt` = how deep and loose the snow is at world (x, z), 0..1; `origin` = the floating origin
   * (read every frame); `riders` = how many slots there are for `ride`.
   */
  constructor(private readonly looseAt: (x: number, z: number) => number, private readonly origin: { readonly x: number; readonly y?: number; readonly z: number }, private readonly riders: number) {
    this.on = new Uint8Array(riders);
    this.moved = new Uint8Array(riders);
    this.ys = new Float64Array(riders).fill(NO_Y);
    this.at = new Float64Array(riders * 7);
    this.cuts = Array.from({ length: riders }, () => ({ depth: 0, halfWidth: 0.18, bank: 0, sluff: 0 }));
    const material = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide,
      // The deeper cut wins, whoever made it.
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        attribute vec4 aSeg, aCut;
        attribute vec4 aMore;
        uniform vec2 uCenter, uShift;
        uniform float uSize, uTime;
        varying vec2 vP, vA, vB, vDir;
        varying vec4 vCut;
        varying float vPast, vHalf, vY;
        uniform float uLevel;
        void main() {
          vY = aMore.w < -1e8 ? 0.0 : clamp(aMore.w - uLevel + ${TRAIL_Y0}.0, 1.0, 1000.0);
          vA = aSeg.xy - uCenter;
          vB = aSeg.zw - uCenter;
          float stretch = max(length(aCut.xy), 1e-4);
          vDir = aCut.xy / stretch;
          vHalf = ${HALF_LENGTH} * stretch;
          vPast = step(0.0, aMore.z);
          // Old tracks have settled a little, as they do in the map.
          vCut = vec4(aCut.z, aCut.w * mix(1.0, exp(-0.03 * (uTime - aMore.z)), vPast), aMore.xy);
          vec2 mid = (vA + vB) * 0.5;
          vec2 reach = abs(vB - vA) * 0.5 + vHalf + max(aCut.z * 2.3 + 0.5, aMore.y > 0.01 ? 2.6 : 0.0);
          vP = mid + position.xy * reach;
          gl_Position = vec4(vP / uSize * 2.0, 0.0, 1.0);
          // A remembered one that lies wholly on ground the map already had is in it already.
          if (vPast > 0.5 && all(lessThan(abs(mid / uSize + uShift) + reach / uSize, vec2(0.5)))) gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec2 uShift;
        uniform float uSize;
        varying vec2 vP, vA, vB, vDir;
        varying vec4 vCut;
        varying float vPast, vHalf, vY;
        ${BOARD_CUT_GLSL}
        ${BOARD_NEAR_GLSL}
        void main() {
          if (vPast > 0.5 && all(lessThan(abs(vP / uSize + uShift), vec2(0.5)))) discard;
          // A: the height of the snow under the track (TrailMap), 0 where not known: the max blend then keeps the map's own.
          vec3 c = boardCut(vP, vA, vB, vDir, vCut.x, vHalf, vCut.y, vCut.z, vCut.w);
          gl_FragColor = vec4(c, max(max(c.x, c.y), c.z) > 0.002 || (vCut.y > 0.0 && boardNear(vP, vA, vB, vDir, vCut.x, vHalf)) ? vY : 0.0);
        }`,
    });
    this.now = strokes(riders, material, 1);
    this.past = strokes(PAST, material, 1);
    this.group.add(this.now, this.past);
  }

  /** Rider k's board lies on the snow at world (x, z), nose toward (fwdX, fwdZ), on `edge` (radians, as physics has it). */
  ride(k: number, x: number, z: number, fwdX: number, fwdZ: number, edge: number, y = NO_Y): void {
    this.ys[k] = Number.isFinite(y) ? y : NO_Y;
    this.wake?.feed(k + 1, x, z, fwdX, fwdZ);
    const { at } = this, o = k * 7, cut = this.cuts[k]!, l = Math.hypot(fwdX, fwdZ) || 1;
    if (this.on[k] && Math.hypot(x - at[o + 2]!, z - at[o + 3]!) > LEAP) this.lift(k);
    if (!this.on[k]) {
      this.on[k] = 1;
      at[o] = at[o + 2] = x;
      at[o + 1] = at[o + 3] = z;
      at[o + 4] = fwdX / l;
      at[o + 5] = fwdZ / l;
      at[o + 6] = this.time;
      boardCut(cut, edge, 0, 8, this.looseAt(x, z), false);
    } else if (x === at[o + 2] && z === at[o + 3]) return;
    at[o + 2] = x;
    at[o + 3] = z;
    this.moved[k] = 1;
    const dx = x - at[o]!, dz = z - at[o + 1]!, d = Math.hypot(dx, dz);
    // Laid along the way ridden, pointing as the nose does: a board held across it makes a wider
    // track (skidSweep), and the walls stay straight however far apart the stretches are cut.
    if (d > 0.1) {
      const way = dx * fwdX + dz * fwdZ < 0 ? -1 / d : 1 / d;
      at[o + 4] = dx * way;
      at[o + 5] = dz * way;
    }
    if (d < STEP) return;
    // A stretch is full: how it was ridden shapes it and the start of the next.
    const slip = Math.min(1, Math.abs(dx * fwdZ - dz * fwdX) / (d * l));
    const to = boardCut(this.next, edge, slip, d / Math.max(1e-3, this.time - at[o + 6]!), this.looseAt(x, z), false);
    // Eased from stretch to stretch, so the walls have no steps.
    cut.depth += (to.depth - cut.depth) * 0.3;
    cut.halfWidth += (to.halfWidth + skidSweep(slip, HALF_LENGTH) - cut.halfWidth) * 0.3;
    cut.bank += (to.bank - cut.bank) * 0.3;
    cut.sluff += (to.sluff - cut.sluff) * 0.3;
    this.write(this.past.geometry, this.head, k, this.time);
    this.owner[this.head] = k;
    this.head = (this.head + 1) % PAST;
    this.count = Math.min(PAST, this.count + 1);
    // Cut now, up to here; the next one starts where this ends.
    this.write(this.now.geometry, k, k, -1);
    at[o] = x;
    at[o + 1] = z;
    at[o + 6] = this.time;
    this.moved[k] = 2;
  }

  /** A mark that is there already (a boot, an old track), from world (x0, z0) to (x1, z1). `half` = half its length beyond the ends. */
  mark(x0: number, z0: number, x1: number, z1: number, halfWidth: number, depth: number, half = HALF_LENGTH): void {
    const g = this.past.geometry, i = this.head, f = half / HALF_LENGTH / (Math.hypot(x1 - x0, z1 - z0) || 1);
    g.getAttribute('aSeg').setXYZW(i, x0, z0, x1, z1);
    g.getAttribute('aCut').setXYZW(i, (x1 - x0) * f, (z1 - z0) * f, halfWidth, depth);
    g.getAttribute('aMore').setXYZW(i, 0, 0, this.time, NO_Y);
    this.owner[i] = 255;
    this.marked = true;
    this.head = (i + 1) % PAST;
    this.count = Math.min(PAST, this.count + 1);
  }

  /** Rider k starts over (a ghost at a new drop): what they rode before is not laid into the snow again. */
  forget(k: number): void {
    const cut = this.past.geometry.getAttribute('aCut');
    for (let i = 0; i < this.count; i++) if (this.owner[i] === k) { cut.setW(i, 0); this.owner[i] = 255; }
    this.on[k] = 0;
  }

  /** Rider k's board left the snow, or they are gone. */
  lift(k: number): void {
    this.wake?.lift(k + 1);
    this.on[k] = 0;
  }

  /** TrailMap, before it draws: the window it covers now and how far that moved (in window sizes). */
  prepare(map: TrailWindow, dt: number): void {
    const u = this.uniforms, g = this.now.geometry;
    this.time += dt;
    u.uTime.value = this.time;
    u.uSize.value = map.size;
    u.uShift.value.copy(map.step);
    // New marks: all of the map's ground counts as new once, so they are cut wherever they lie.
    if (this.marked) u.uShift.value.set(9, 9);
    u.uCenter.value.set(map.center.x + this.origin.x, map.center.y + this.origin.z);
    u.uLevel.value = map.level + (this.origin.y ?? 0);
    let any = false;
    for (let k = 0; k < this.riders; k++) {
      const m = this.moved[k]!;
      if (m === 1) this.write(g, k, k, -1);
      else if (m === 0) g.getAttribute('aCut').setW(k, 0);
      any ||= m > 0;
      this.moved[k] = 0;
    }
    this.now.visible = any;
    g.instanceCount = this.riders;
    if (any) upload(g);
    this.past.visible = this.count > 0 && (this.marked || map.step.x !== 0 || map.step.y !== 0);
    this.marked = false;
    this.past.geometry.instanceCount = this.count;
    if (this.past.visible) upload(this.past.geometry);
  }

  private write(g: THREE.BufferGeometry, i: number, k: number, born: number): void {
    const { at } = this, o = k * 7, c = this.cuts[k]!;
    g.getAttribute('aSeg').setXYZW(i, at[o]!, at[o + 1]!, at[o + 2]!, at[o + 3]!);
    g.getAttribute('aCut').setXYZW(i, at[o + 4]!, at[o + 5]!, c.halfWidth, c.depth);
    g.getAttribute('aMore').setXYZW(i, c.bank, c.sluff, born, this.ys[k]!);
  }
}

function upload(g: THREE.BufferGeometry): void {
  g.getAttribute('aSeg').needsUpdate = true;
  g.getAttribute('aCut').needsUpdate = true;
  g.getAttribute('aMore').needsUpdate = true;
}

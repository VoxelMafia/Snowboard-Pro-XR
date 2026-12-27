import * as THREE from 'three';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import { TUBE_W, type Tunnel } from '../terrain/Tunnels';
import type { WayKind } from './Line';
import type { LinePlan } from './LinePlan';
import { lineAt } from './Lines';
import type { WayPlan } from './WayPlan';

/** A split's light begins this far above it where it says nothing (8 s at the 21 m/s its snow gives; also the most) and runs this far into its ways, m. */
export const LIGHT_BEFORE = 175, LIGHT_AFTER = 70;
/** A row of points every STEP metres. */
const STEP = 1.25, ROWS = (LIGHT_BEFORE + LIGHT_AFTER) / STEP + 1;
/** Strands side by side: one for the calm way, two for the big one, three for the wild one. */
const STRANDS: Record<WayKind, number> = { calm: 1, big: 2, wild: 3 }, MOST = 6;
/** Their width, the middles of neighbours apart, and how far apart the ways' lights lie before they part (in a hall's mouth closer, off its curved sides), m. */
const WIDE: Record<WayKind, number> = { calm: 1.1, big: 0.55, wild: 0.36 }, APART = 1.1, LANE = 4.2, IN_HALL = 2.7;
const COLOUR: Record<WayKind, readonly [number, number, number]> = { calm: [0.02, 0.5, 0.95], big: [1, 0.42, 0.02], wild: [0.92, 0.05, 0.55] };
/** Points put on the snow in one frame, and how far before its light a split's is begun, m. */
const A_FRAME = 30, EARLY = 450;
/** Light lies this high over the snow, m. */
const OVER = 0.06, BRIDGE = 0.2;

export interface LightWorld {
  spline: { toWorldXZ(s: number, l: number, out: Float64Array): unknown };
  terrain: { heightLocal(s: number, l: number): number };
  features: Pick<FeaturePlacer, 'sectionReady' | 'bandOf' | 'sectionLength' | 'tunnels'>;
}

/** How far above split `part` its light begins, m. */
export function lightOf(plan: LinePlan, part: number): number {
  const p = plan.def.parts[part]!;
  return Math.min(LIGHT_BEFORE, (p.part === 'split' ? p.light : undefined) ?? LIGHT_BEFORE);
}

/** The line it follows, before its corners are rounded: the middle of the part before it down to the split, then its own way. */
function rough(plan: LinePlan, way: WayPlan, lane: number, s: number): number {
  const at = way.from;
  let mid = way.off(s);
  if (s < at) for (let i = 0; i < plan.ways.length; i++) { const w = plan.ways[i]!; if (w.from <= s && w.to > s && (w.def.kind === 'calm' || w.part !== way.part)) { mid = w.off(s); break; } }
  const t = Math.max(0, Math.min(1, (s - at) / 45));
  const part = plan.def.parts[way.part]!, apart = part.part === 'split' && part.hall ? IN_HALL : LANE;
  return mid + lane * apart * (1 - t * t * (3 - 2 * t));
}

/** Does way `way`, or at s above it the part everybody comes by, run under the snow at s? */
function under(plan: LinePlan, way: WayPlan, s: number): boolean {
  if (s > way.from) return way.def.level === 'under';
  for (let i = 0; i < plan.ways.length; i++) { const w = plan.ways[i]!; if (w.from < s && w.to >= s && w.def.level === 'under') return plan.def.parts[w.part]!.part === 'leg'; }
  return false;
}

/** Corners are rounded over this much to either side, m, read this many times (once a row: read further apart, a corner comes out as a stair): no bend is tighter than a turn a rider makes. */
const ROUND = 20, READS = ROUND / STEP;
/**
 * Where a way's light lies at s, m right of the side's middle: beside the other ways' on the way to the split, on its own
 * way after it. One smooth curve all along, also where one part ends a few metres beside the next one's beginning.
 */
export function lightOff(plan: LinePlan, way: WayPlan, lane: number, s: number): number {
  let sum = 0, all = 0;
  for (let i = -READS; i <= READS; i++) {
    const near = 1 - (i / (READS + 1)) ** 2, w = near * near;
    sum += w * rough(plan, way, lane, s + (i / READS) * ROUND); all += w;
  }
  return sum / all;
}

/**
 * Light in the snow that shows a split 8 seconds before it: a strand for every way runs along with the
 * rider, one line for the calm way, two for the big, three for the wild one, in the order the ways lie
 * in, and each bends off into its own. No sign stands in the way, and nobody can run into it.
 *
 * One mesh for the next split, one draw call; its memory is made at load. Its points are put on the
 * snow a few a frame, long before anybody sees them.
 */
export class SplitLights {
  readonly mesh: THREE.Mesh;
  private readonly pos: THREE.BufferAttribute;
  private readonly at = new Float64Array(3);
  private readonly loc = new Float64Array(2);
  private readonly time = { value: 0 };
  /** The rider's place along the light, m: it goes out under the board. */
  private readonly on = { value: 0 };
  private readonly strand = Array.from({ length: MOST }, () => ({ way: null as WayPlan | null, lane: 0, side: 0, half: 0 }));
  private readonly tubes: Tunnel[] = [];
  private readonly snow = new Float64Array(ROWS);
  private readonly height = (s: number, l: number): number => this.w.terrain.heightLocal(s, l);
  private plan: LinePlan | null = null;
  /** The part of the line that is shown or being made (-1: none), its points done so far, and where it begins, m. */
  private part = -1;
  private made = 0;
  private from = 0;
  /** How long it is, m. */
  private readonly long = { value: LIGHT_BEFORE + LIGHT_AFTER };

  constructor(private readonly w: LightWorld) {
    const verts = MOST * ROWS * 2, geo = new THREE.BufferGeometry(), idx: number[] = [];
    this.pos = new THREE.BufferAttribute(new Float32Array(verts * 3), 3);
    geo.setAttribute('position', this.pos);
    geo.setAttribute('hue', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
    const along = new Float32Array(verts * 2);
    for (let q = 0; q < MOST; q++) for (let r = 0; r < ROWS; r++) for (let e = 0; e < 2; e++) {
      const v = (q * ROWS + r) * 2 + e;
      along[2 * v] = r * STEP; along[2 * v + 1] = e * 2 - 1;
      if (r + 1 < ROWS && e === 0) idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
    geo.setAttribute('along', new THREE.BufferAttribute(along, 2));
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: { uTime: this.time, uOn: this.on, uLong: this.long }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute vec3 hue; attribute vec2 along; varying vec3 vHue; varying vec2 vAlong;
        void main() {
          vHue = hue; vAlong = along;
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          // (a little nearer to the eye along its own ray: far snow is drawn coarser than it is)
          p.xyz *= 1.0 - min(0.03, 0.004 + 0.0002 * -p.z);
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: /* glsl */`
        uniform float uTime; uniform float uOn; uniform float uLong; varying vec3 vHue; varying vec2 vAlong;
        void main() {
          float ends = smoothstep(0.0, 30.0, vAlong.x) * (1.0 - smoothstep(uLong - 40.0, uLong, vAlong.x));
          float edge = 1.0 - smoothstep(0.35, 1.0, abs(vAlong.y));
          float run = 0.72 + 0.28 * smoothstep(0.2, 0.9, 0.5 + 0.5 * sin(vAlong.x * 0.42 - uTime * 7.0));
          float near = smoothstep(uOn + 2.0, uOn + 10.0, vAlong.x);
          gl_FragColor = vec4(vHue * (0.8 + 0.7 * run), 0.85 * ends * edge * run * near);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 2;
  }

  /** Every frame: the rider's place, and where the drawn world's middle lies. */
  update(dt: number, s: number, l: number, origin: { x: number; y: number; z: number }): void {
    this.time.value = (this.time.value + dt) % 897.6; // (a whole number of its waves)
    const plan = lineAt(l);
    if (plan !== this.plan) { this.plan = plan; this.part = -1; }
    const part = plan && Math.abs(l - plan.centre) < 170 ? this.next(plan, s) : -1;
    if (part !== this.part) this.begin(plan, part);
    if (this.part < 0) { this.mesh.visible = false; return; }
    if (this.made < MOST * ROWS) this.lay();
    this.mesh.visible = this.made >= MOST * ROWS;
    this.on.value = s - this.from;
    this.mesh.position.set(this.at[0]! - origin.x, this.at[1]! - origin.y, this.at[2]! - origin.z);
  }

  /** The part of the split whose light is ridden at s, or comes next. */
  private next(plan: LinePlan, s: number): number {
    for (let i = 0; i < plan.ways.length; i++) {
      const w = plan.ways[i]!;
      if (plan.def.parts[w.part]!.part === 'split' && s < w.from + LIGHT_AFTER && s > w.from - LIGHT_BEFORE - EARLY) return w.part;
    }
    return -1;
  }

  private begin(plan: LinePlan | null, part: number): void {
    this.part = part; this.made = 0; this.mesh.visible = false;
    if (!plan || part < 0) return;
    let n = 0, ways = 0;
    for (const g of this.strand) g.way = null;
    for (const way of plan.ways) if (way.part === part) { ways++; this.from = Math.max(plan.from, way.from - lightOf(plan, part)); this.long.value = way.from + LIGHT_AFTER - this.from; }
    const hue = this.mesh.geometry.getAttribute('hue') as THREE.BufferAttribute;
    for (const way of plan.ways) {
      if (way.part !== part) continue;
      // Its place among the ways, from the left: counted a little way in, where they have parted.
      let left = 0;
      for (const o of plan.ways) if (o.part === part && (o.off(way.from + 45) < way.off(way.from + 45) || (o.off(way.from + 45) === way.off(way.from + 45) && o.index < way.index))) left++;
      const many = STRANDS[way.def.kind], c = COLOUR[way.def.kind];
      for (let j = 0; j < many; j++) {
        const g = this.strand[n]!;
        g.way = way; g.lane = left - (ways - 1) / 2; g.side = (j - (many - 1) / 2) * APART; g.half = WIDE[way.def.kind] / 2;
        for (let v = n * ROWS * 2; v < (n + 1) * ROWS * 2; v++) hue.setXYZ(v, c[0], c[1], c[2]);
        n++;
      }
    }
    hue.needsUpdate = true;
    this.place(this.from, plan.centre, this.at);
  }

  private place(s: number, l: number, out: Float64Array): void {
    this.w.spline.toWorldXZ(s, l, this.loc);
    out[0] = this.loc[0]!; out[1] = this.w.terrain.heightLocal(s, l); out[2] = this.loc[1]!;
  }

  /** The floor of the tunnel or hall at (s, l), for a way that runs through it; NaN where there is none. */
  private floor(s: number, l: number): number {
    const T = this.w.features.tunnels, t = T.around(s, l, this.tubes)[0];
    if (!t || s < t.sa || s > t.sb) return NaN;
    if (t.cave) return T.floorAt(t, s, this.height, l);
    const r = t.routes[0]!;
    return Math.abs(T.at(t, r, s).c - l) < TUBE_W ? T.floorAt(t, s, this.height, l, r) : NaN;
  }

  /** Every strand lies on the snow like a ribbon: over a small dent it runs on, never deeper than the snow nor more than BRIDGE over it. */
  private settle(p: Float32Array): void {
    for (let q = 0; q < MOST; q++) for (let e = 0; e < 2; e++) {
      const first = q * ROWS * 6 + e * 3 + 1;
      for (let r = 0; r < ROWS; r++) this.snow[r] = p[first + r * 6]!;
      for (let r = 2; r + 2 < ROWS; r++) {
        const h = this.snow, y = h[r]!, even = (h[r - 2]! + 2 * h[r - 1]! + 3 * y + 2 * h[r + 1]! + h[r + 2]!) / 9;
        p[first + r * 6] = Math.max(y, Math.min(y + BRIDGE, even));
      }
    }
  }

  /** The next few points, once the snow they lie on is laid out. */
  private lay(): void {
    const { features, terrain, spline } = this.w, plan = this.plan!, p = this.pos.array as Float32Array;
    for (let n = 0; n < A_FRAME && this.made < MOST * ROWS; n++, this.made++) {
      const q = Math.floor(this.made / ROWS), r = this.made - q * ROWS, g = this.strand[q]!, s = this.from + r * STEP;
      if (!g.way) { p.fill(0, this.made * 6, this.made * 6 + 6); continue; }
      // (as wide as it is measured across its own direction, and its strands as far apart)
      const mid = lightOff(plan, g.way, g.lane, s), lean = (lightOff(plan, g.way, g.lane, s + STEP) - mid) / STEP, c = 1 / Math.sqrt(1 + lean * lean);
      if (!features.sectionReady(Math.floor(s / features.sectionLength), features.bandOf(plan.centre + mid))) return;
      for (let e = 0; e < 2; e++) {
        const x = (g.side + (e * 2 - 1) * g.half) * c, u = s - lean * x, at = plan.centre + mid + x, i = this.made * 6 + e * 3;
        const floor = under(plan, g.way, u) ? this.floor(u, at) : NaN;
        spline.toWorldXZ(u, at, this.loc);
        p[i] = this.loc[0]! - this.at[0]!; p[i + 1] = (floor === floor ? floor : terrain.heightLocal(u, at)) + OVER - this.at[1]!; p[i + 2] = this.loc[1]! - this.at[2]!;
      }
    }
    if (this.made >= MOST * ROWS) this.settle(p);
    if (this.made >= MOST * ROWS) this.pos.needsUpdate = true;
  }
}

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { STEP, smoothAt, turn, type RunLine } from '../progress/BestRun';
import type { GroundSample } from '../terrain/Ground';

const COUNT = 3;
/** Best, second, third: gold, ice blue, copper. Deep enough to read against sunlit snow. */
const TINTS = [0xd98a00, 0x1f6fd0, 0xa8431c];

/** Where each ghost waits at the start, metres (down the hill, across it) from the rider. */
const WAIT: readonly (readonly [number, number])[] = [[3.5, -4.2], [3.2, 4.4], [6.5, 7.2]];
/**
 * How each one drops in: seconds after the rider, the length and height of the hop off the start
 * edge, full turns spun in it, and how far the knees come up. One after another, each their own way.
 */
const ENTRY = [
  { wait: 0.6, hop: 0.85, height: 0.9, spin: 1, tuck: 1 },
  { wait: 0.3, hop: 0.55, height: 0.4, spin: 0, tuck: 0.5 },
  { wait: 0, hop: 0.4, height: 0.12, spin: 0, tuck: 0.25 },
];
/** Seconds over which a ghost rides from its waiting place onto its line. */
const JOIN = 4;
/** Standing across the hill, toes down it. */
const ACROSS = -Math.PI / 2;

type V3 = readonly [number, number, number];
/** Board frame as in RiderModel: x toe side, y up, z tail. Pairs are [nose side, tail side]. */
interface Figure { hip: V3; chest: V3; head: V3; knees: [V3, V3]; elbows: [V3, V3]; hands: [V3, V3] }
const RIDE: Figure = {
  hip: [-0.12, 0.66, 0.03], chest: [0.02, 1.1, -0.03], head: [0.06, 1.38, -0.07],
  knees: [[0.13, 0.43, -0.28], [0.13, 0.43, 0.27]],
  elbows: [[0.06, 0.93, -0.42], [-0.02, 0.92, 0.36]], hands: [[0.16, 0.86, -0.66], [0.12, 0.8, 0.56]],
};
/** Knees up, trailing hand on the board: every jump is grabbed. */
const TUCK: Figure = {
  hip: [-0.16, 0.46, 0.04], chest: [0.08, 0.83, 0.0], head: [0.16, 1.1, -0.06],
  knees: [[0.2, 0.46, -0.31], [0.2, 0.46, 0.3]],
  elbows: [[0.1, 0.86, -0.42], [0.22, 0.5, 0.2]], hands: [[0.08, 1.05, -0.64], [0.17, 0.12, 0.1]],
};

function build(f: Figure): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion();
  /** A limb from p to r, tapering from r0 to r1. */
  const limb = (p: V3, r: V3, r0: number, r1: number, flat = 1): void => {
    a.set(...p); b.set(...r).sub(a);
    const len = b.length(), g = new THREE.CapsuleGeometry(1, 1, 3, 8), at = g.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const y = at.getY(i), k = Math.max(0, Math.min(1, y + 0.5)), rad = r0 + (r1 - r0) * k;
      at.setXYZ(i, at.getX(i) * rad * flat, k * len + (y - (k - 0.5)) * rad, at.getZ(i) * rad);
    }
    g.computeVertexNormals();
    parts.push(g.applyQuaternion(q.setFromUnitVectors(up, b.normalize())).translate(a.x, a.y, a.z));
  };
  limb(f.hip, f.chest, 0.16, 0.19, 0.78);
  limb(f.chest, f.head, 0.09, 0.07);
  parts.push(new THREE.SphereGeometry(0.135, 12, 8).translate(...f.head));
  for (let k = 0; k < 2; k++) {
    const z = k ? 1 : -1;
    limb([f.hip[0], f.hip[1], f.hip[2] + z * 0.09], f.knees[k]!, 0.115, 0.085);
    limb(f.knees[k]!, [-0.02, 0.13, z * 0.28], 0.085, 0.07);
    limb([-0.08, 0.08, z * 0.28], [0.12, 0.07, z * 0.29], 0.065, 0.055);
    limb([f.chest[0], f.chest[1] + 0.06, f.chest[2] + z * 0.18], f.elbows[k]!, 0.075, 0.058);
    limb(f.elbows[k]!, f.hands[k]!, 0.055, 0.06);
  }
  // The board: a flat plank with rounded, lifted ends.
  const board = new THREE.BoxGeometry(0.29, 0.02, 1.6, 2, 1, 14), at = board.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const z = at.getZ(i), e = Math.max(0, Math.abs(z) - 0.6) / 0.2;
    at.setXYZ(i, at.getX(i) * Math.sqrt(Math.max(0.04, 1 - e * e * 0.92)), at.getY(i) + 0.02 + e * e * 0.07, z);
  }
  board.computeVertexNormals();
  parts.push(board);
  const g = mergeGeometries(parts)!;
  g.deleteAttribute('uv');
  return g;
}

/**
 * Ghosts of the best runs, riding their lines again beside the player. One instanced mesh of three
 * small figures for all of them, drawn twice (depth first, so that no limb shows through another), no shadows, nothing allocated per
 * frame. The height of the ride is stored with the line, so only the first seconds ask the terrain.
 *
 * At the start they are the rider's crew: they wait beside them on the edge, bounce on their legs,
 * bend down to the bindings in turn, and drop in one after another as the rider goes.
 *
 * Every ghost replays its run in its own time, but stays where it can be seen: it waits rather than
 * vanish down the hill, and hurries until it is a little ahead of the rider again.
 */
export class GhostRiders {
  readonly mesh: THREE.InstancedMesh;
  /** rgb and opacity, one per ghost. */
  private readonly tint: THREE.InstancedBufferAttribute;
  private readonly tuck: THREE.InstancedBufferAttribute;
  private readonly runs: (RunLine | null)[] = [null, null, null];
  /** Each ghost's own clock (s into its run) and the point it has reached. */
  private readonly clock = new Float64Array(COUNT);
  private readonly point = new Int32Array(COUNT);
  private readonly xz = new Float64Array(2);
  private readonly m = new THREE.Matrix4();
  private readonly pos = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly toe = new THREE.Vector3();
  /** Which way each one's board pointed leaving the snow. */
  private readonly leftYaw = new Float32Array(COUNT);
  private readonly back = new THREE.Vector3();

  /** Seconds since the rider dropped in, and since the ghosts took their places. */
  private ride = 0;
  private idle = 0;
  private startS = 0;
  private startL = 0;
  private readonly gs: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };
  /** Eased slope normal of each ghost. */
  private readonly ups = new Float64Array(COUNT * 3);

  constructor(
    private readonly spline: { toWorldXZ(s: number, l: number, out: Float64Array): Float64Array; y(s: number): number },
    private readonly ground: { sample(x: number, z: number, out: GroundSample): unknown },
  ) {
    const g = build(RIDE), t = build(TUCK);
    g.setAttribute('aTuckPos', t.getAttribute('position'));
    g.setAttribute('aTuckNormal', t.getAttribute('normal'));
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.tuck = new THREE.InstancedBufferAttribute(new Float32Array(COUNT), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aTint', this.tint);
    g.setAttribute('aTuck', this.tuck);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      vertexShader: /* glsl */ `
        attribute vec3 aTuckPos, aTuckNormal;
        attribute vec4 aTint;
        attribute float aTuck;
        varying vec4 vTint;
        varying vec3 vN, vV;
        void main() {
          vTint = aTint;
          vec4 mv = modelViewMatrix * instanceMatrix * vec4(mix(position, aTuckPos, aTuck), 1.0);
          vN = normalMatrix * mat3(instanceMatrix) * mix(normal, aTuckNormal, aTuck);
          vV = -mv.xyz;
          // Never in the rider's face: a ghost right in front of the eye melts away.
          vTint.a *= smoothstep(1.2, 2.8, length(mv.xyz));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vTint;
        varying vec3 vN, vV;
        void main() {
          if (vTint.a < 0.02) discard;
          float rim = 1.0 - abs(dot(normalize(vN), normalize(vV)));
          gl_FragColor = vec4(vTint.rgb * (0.32 + 0.25 * normalize(vN).y + 1.3 * rim * rim), vTint.a * (0.74 + 0.22 * rim));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.InstancedMesh(g, mat, COUNT);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 1;
    const depthMat = mat.clone();
    depthMat.colorWrite = false;
    const depth = new THREE.InstancedMesh(g, depthMat, COUNT);
    depth.instanceMatrix = this.mesh.instanceMatrix;
    depth.frustumCulled = false;
    this.mesh.add(depth); // drawn just before it
    const c = new THREE.Color();
    TINTS.forEach((hex, k) => { c.set(hex); this.tint.setXYZW(k, c.r, c.g, c.b, 0); });
  }

  /** A new drop at (s, l): these runs (best first) wait there and ride along. */
  show(runs: readonly RunLine[], s: number, l: number): void {
    this.ride = 0;
    this.idle = 0;
    this.startS = s;
    this.startL = l;
    for (let k = 0; k < COUNT; k++) {
      const r = runs[k];
      this.runs[k] = r?.timed ? r : null;
      this.clock[k] = 0;
      this.point[k] = 0;
      this.tint.setW(k, 0);
    }
    this.mesh.visible = false;
  }

  /** Fall-line position of ghost k, metres (for tests and tools). */
  at(k: number): number {
    const r = this.runs[k];
    return r ? r.s0 + this.point[k]! * STEP : NaN;
  }

  /**
   * Once per frame. `frame` is real time, `dt` ride time (0 while standing or paused), `on` = they
   * are on the mountain (waiting at the start or riding), `dropped` = the rider has dropped in.
   */
  update(frame: number, dt: number, riderS: number, origin: THREE.Vector3, on: boolean, dropped: boolean): void {
    let any = false;
    this.idle += frame;
    if (dropped) this.ride += dt;
    for (let k = 0; k < COUNT; k++) {
      const run = this.runs[k];
      if (!run || !on) continue;
      const { t, n } = run;
      let i = this.point[k]!;
      const lead = run.s0 + i * STEP - riderS;
      // Own time from 6 to 50 m ahead of the rider; waiting from 130 m, up to 2.5 times as fast when behind.
      const rate = lead > 50 ? Math.max(0, 1 - (lead - 50) / 80) : lead < 6 ? Math.min(2.5, 1 + (6 - lead) / 30) : 1;
      const riding = this.ride - ENTRY[k]!.wait;
      let T = this.clock[k]! + (riding > 0 ? Math.min(dt, riding) * rate : 0);
      // Far behind: pick the line up again a little up the hill from the rider.
      if (lead < -150) {
        i = Math.min(n - 2, Math.max(0, Math.floor((riderS - 60 - run.s0) / STEP)));
        T = t[i]!;
        this.tint.setW(k, 0);
      }
      while (i < n - 2 && t[i + 1]! <= T) i++;
      this.clock[k] = T;
      this.point[k] = i;
      const f = Math.min(1, Math.max(0, (T - t[i]!) / Math.max(1e-3, t[i + 1]! - t[i]!)));
      // It fades in at the drop and fades out where its run ended.
      const want = i >= n - 2 && f >= 1 ? 0 : 1;
      const alpha = this.tint.getW(k) + (want - this.tint.getW(k)) * Math.min(1, frame * 2.5);
      this.place(k, run, i, f, frame, riding);
      this.tint.setW(k, alpha);
      any ||= alpha > 0.01;
    }
    this.mesh.visible = any;
    if (!any) return;
    this.mesh.position.set(-origin.x, -origin.y, -origin.z);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.tint.needsUpdate = true;
    this.tuck.needsUpdate = true;
  }

  private place(k: number, r: RunLine, i: number, f: number, dt: number, riding: number): void {
    const { pos, fwd, up, toe, back, xz } = this, n = r.n;
    const mixAt = (v: Float32Array): number => v[i]! + (v[i + 1]! - v[i]!) * f;
    // Still `away` (1) at its waiting place, then riding over onto its line (0).
    const j = Math.min(1, Math.max(0, riding / JOIN)), away = 1 - j * j * (3 - 2 * j);
    let s = r.s0 + (i + f) * STEP, l = smoothAt(r.l, n, i, f);
    const lineY = this.spline.y(s) + smoothAt(r.y, n, i, f);
    s += away * (this.startS + WAIT[k]![0] - r.s0);
    l += away * (this.startL + WAIT[k]![1] - r.l[0]!);
    this.spline.toWorldXZ(s, l, xz);
    pos.set(xz[0]!, lineY, xz[1]!);
    if (away > 0) {
      this.ground.sample(pos.x, pos.z, this.gs);
      pos.y += (this.gs.height - lineY) * away;
    }
    // Which way it travels, from this point to the next: the snow under it is square to that.
    const s0 = r.s0 + i * STEP;
    this.spline.toWorldXZ(s0, r.l[i]!, xz);
    const x0 = xz[0]!, z0 = xz[1]!;
    this.spline.toWorldXZ(s0 + STEP, r.l[i + 1]!, xz);
    const dx = xz[0]! - x0, dz = xz[1]! - z0, run = Math.hypot(dx, dz) || 1;
    const dy = this.spline.y(s0 + STEP) + r.y[i + 1]! - this.spline.y(s0) - r.y[i]!;
    const air = away === 0 && r.down[i]! < 0.5 && r.down[i + 1]! < 0.5;
    const ease = Math.min(1, dt * (air ? 4 : 12));
    // Eased, so that take-offs, landings and steps between points never snap.
    const slope = air ? 0.35 : 1;
    let ux = (-dy * dx / run) * slope, uy = run, uz = (-dy * dz / run) * slope;
    const ul = Math.hypot(ux, uy, uz);
    ux /= ul; uy /= ul; uz /= ul;
    if (away > 0) { ux += (this.gs.normal.x - ux) * away; uy += (this.gs.normal.y - uy) * away; uz += (this.gs.normal.z - uz) * away; }
    const e = k * 3;
    if (this.tint.getW(k) < 0.05) { this.ups[e] = ux; this.ups[e + 1] = uy; this.ups[e + 2] = uz; }
    this.ups[e]! += (ux - this.ups[e]!) * ease;
    this.ups[e + 1]! += (uy - this.ups[e + 1]!) * ease;
    this.ups[e + 2]! += (uz - this.ups[e + 2]!) * ease;
    up.set(this.ups[e]!, this.ups[e + 1]!, this.ups[e + 2]!).normalize();
    let yaw = mixAt(r.yaw), edge = mixAt(r.edge), tuck = air ? 1 : 0;
    const en = ENTRY[k]!, h = riding / en.hop;
    if (h < 1) {
      if (h < 0) {
        // Waiting: a loose bounce, a look round, and every few seconds down to the bindings.
        const t = this.idle + k * 2.1, c = (t % 6.3) / 6.3;
        const bend = c < 0.3 ? Math.sin((c / 0.3) * Math.PI) : 0;
        tuck = 0.07 + 0.05 * Math.sin(t * 2.3) + 0.85 * Math.sqrt(Math.max(0, bend));
        // The last beat before the drop: down into the legs.
        if (this.ride > 0 && riding > -0.35) tuck = Math.max(tuck, 0.6 * (1 + riding / 0.35));
        yaw = ACROSS + 0.07 * Math.sin(t * 0.8);
      } else {
        // The hop off the edge, turning the nose down the hill (and round once more).
        const turnIn = h * h * (3 - 2 * h);
        yaw = ACROSS + (turn(ACROSS, yaw) + en.spin * TAU) * turnIn;
        pos.y += en.height * 4 * h * (1 - h);
        tuck = en.tuck * Math.sin(h * Math.PI);
      }
      // Standing on the heel edge.
      edge = -0.25 * (1 - Math.max(0, h));
    }
    fwd.set(Math.sin(yaw), 0, -Math.cos(yaw));
    fwd.addScaledVector(up, -fwd.dot(up)).normalize();
    // On edge the whole rider leans into the turn: + puts the toe side down.
    up.applyAxisAngle(fwd, edge * 0.8);
    toe.crossVectors(fwd, up);
    this.m.makeBasis(toe, up, back.copy(fwd).negate()).setPosition(pos);
    // The flip turns about the line across the take-off, however far the spin has gone.
    const flip = mixAt(r.flip);
    if (!air || this.tint.getW(k) < 0.05) this.leftYaw[k] = yaw;
    const a = this.leftYaw[k]!;
    FLIP_AXIS.set(Math.sin(a), 0, -Math.cos(a)).cross(up).normalize();
    if (Math.abs(flip % TAU) > 1e-3) {
      const hx = pos.x + up.x * 0.9, hy = pos.y + up.y * 0.9, hz = pos.z + up.z * 0.9;
      this.m.premultiply(FLIP.makeTranslation(-hx, -hy, -hz)).premultiply(FLIP.makeRotationAxis(FLIP_AXIS, flip)).premultiply(FLIP.makeTranslation(hx, hy, hz));
    }
    this.mesh.setMatrixAt(k, this.m);
    const tucked = this.tuck.getX(k);
    this.tuck.setX(k, tucked + (tuck - tucked) * Math.min(1, dt * 8));
  }
}
const TAU = Math.PI * 2;
const FLIP = new THREE.Matrix4(), FLIP_AXIS = new THREE.Vector3();

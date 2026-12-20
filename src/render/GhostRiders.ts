import * as THREE from 'three';
import { STEP, smoothAt, turn, type RunLine } from '../progress/BestRun';
import { POSE_COUNT, bakeCrew, blendPoses, wrapForSpin, crewMaterial, crewGroundGlow, crewShadowMaterial, crewUniforms, drawOutfits, poseIndex } from './CrewModel';
import type { RiderTracks } from './RiderTracks';
import type { GroundSample } from '../terrain/Ground';

const COUNT = 3;
const STAND = poseIndex('stand'), LOOK = poseIndex('look'), STRAP = poseIndex('strap'), CROUCH = poseIndex('crouch');
const RIDE = poseIndex('ride'), TOE = poseIndex('toe'), HEEL = poseIndex('heel'), AIR = poseIndex('air');
/** The grab each one holds through its jumps. */
const GRAB = [poseIndex('method'), poseIndex('indy'), poseIndex('nose')];

/** Where each ghost waits at the start, metres (down the hill, across it) from the rider: side by side, everyone on a spot of their own. */
const WAIT: readonly (readonly [number, number])[] = [[0.3, -3], [0.2, 3], [0.4, 6]];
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

/**
 * Ghosts of the best runs, riding their lines again beside the player. The main rider's own
 * body, board and poses in outfits drawn fresh for every drop (CrewModel), one draw for all three,
 * nothing allocated per frame. The height of the ride is stored with the line, so only the first seconds ask the terrain.
 *
 * At the start they are the rider's crew: they wait beside them on the edge, bounce on their legs,
 * bend down to the bindings in turn, and drop in one after another as the rider goes.
 *
 * Every ghost replays its run in its own time, but stays where it can be seen: it waits rather than
 * vanish down the hill, and hurries until it is a little ahead of the rider again.
 */
export class GhostRiders {
  readonly mesh: THREE.InstancedMesh;
  /** Where they leave their tracks: ghost k rides in slot k. */
  tracks: Pick<RiderTracks, 'ride' | 'lift' | 'forget'> | null = null;
  /** Their clothes and the baked body (FriendRiders borrows the body once `dressed`). */
  readonly look = crewUniforms(COUNT);
  dressed = false;
  /** How far each one has faded in, 0..1. */
  private readonly fade: THREE.InstancedBufferAttribute;
  /** The four strongest poses of each and their shares: what the shader blends. */
  private readonly pose: THREE.InstancedBufferAttribute;
  private readonly weight: THREE.InstancedBufferAttribute;
  /** Share of every pose for every ghost, eased, and where it is heading (one ghost at a time). */
  private readonly share = new Float32Array(COUNT * POSE_COUNT);
  private readonly want = new Float32Array(POSE_COUNT);
  /** Of the one just placed: its board lies on the snow, on this edge. */
  private cuts = false;
  private edge = 0;
  /** Seconds since each one left the snow. */
  private readonly flown = new Float32Array(COUNT);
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
  /** The way each one faced a frame ago, and how fast they are turning (rad/s, + counter-clockwise from above). */
  private readonly lastYaw = new Float32Array(COUNT);
  private readonly spin = new Float32Array(COUNT);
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
    shadows = true,
  ) {
    const dyn = (size: number): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(COUNT * size), size).setUsage(THREE.DynamicDrawUsage);
    this.fade = dyn(1);
    this.pose = dyn(4);
    this.weight = dyn(4);
    this.mesh = new THREE.InstancedMesh(this.attach(new THREE.BufferGeometry()), crewMaterial(this.look), COUNT);
    this.mesh.add(crewGroundGlow(this.look, this.mesh)); // neon pool under each board at night
    this.mesh.add(crewGroundGlow(this.look, this.mesh, true)); // and the underglow riding with it
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.castShadow = shadows;
    this.mesh.customDepthMaterial = crewShadowMaterial(this.look);
  }

  private attach(g: THREE.BufferGeometry): THREE.BufferGeometry {
    return g.setAttribute('aFade', this.fade).setAttribute('aPose', this.pose).setAttribute('aWeight', this.weight);
  }

  /** Build their bodies from the main rider's own model (detail as for RiderModel, welds see bakeCrew). Until then they stay out of sight. */
  async dress(detail = 1, weld = 0.004, clothWeld = 0): Promise<void> {
    this.mesh.geometry = this.attach(await bakeCrew(this.look, detail, weld, clothWeld));
    this.dressed = true;
  }

  /** A new drop at (s, l): these runs (best first) wait there and ride along. */
  show(runs: readonly RunLine[], s: number, l: number): void {
    drawOutfits(this.look);
    this.ride = 0;
    this.idle = 0;
    this.startS = s;
    this.startL = l;
    for (let k = 0; k < COUNT; k++) {
      const r = runs[k];
      this.runs[k] = r?.timed ? r : null;
      this.clock[k] = 0;
      this.point[k] = 0;
      this.fade.setX(k, 0);
      this.tracks?.forget(k);
    }
    this.share.fill(0);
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
      if (!run || !on) { this.tracks?.lift(k); continue; }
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
        this.fade.setX(k, 0);
      }
      while (i < n - 2 && t[i + 1]! <= T) i++;
      this.clock[k] = T;
      this.point[k] = i;
      const f = Math.min(1, Math.max(0, (T - t[i]!) / Math.max(1e-3, t[i + 1]! - t[i]!)));
      // It fades in at the drop and fades out where its run ended.
      const want = i >= n - 2 && f >= 1 ? 0 : 1;
      const was = this.fade.getX(k), near = was + (want - was) * Math.min(1, frame * 2.5);
      const alpha = Math.abs(want - near) < 0.02 ? want : near;
      this.place(k, run, i, f, frame, riding);
      this.fade.setX(k, alpha);
      if (this.cuts && alpha > 0.5 && this.dressed) this.tracks?.ride(k, this.pos.x, this.pos.z, this.fwd.x, this.fwd.z, this.edge);
      else this.tracks?.lift(k);
      any ||= alpha > 0.01;
    }
    this.mesh.visible = any &&= this.dressed;
    if (!any) return;
    this.mesh.position.set(-origin.x, -origin.y, -origin.z);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.fade.needsUpdate = true;
    this.pose.needsUpdate = true;
    this.weight.needsUpdate = true;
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
    if (this.fade.getX(k) < 0.05) { this.ups[e] = ux; this.ups[e + 1] = uy; this.ups[e + 2] = uz; }
    this.ups[e]! += (ux - this.ups[e]!) * ease;
    this.ups[e + 1]! += (uy - this.ups[e + 1]!) * ease;
    this.ups[e + 2]! += (uz - this.ups[e + 2]!) * ease;
    up.set(this.ups[e]!, this.ups[e + 1]!, this.ups[e + 2]!).normalize();
    let yaw = mixAt(r.yaw), edge = mixAt(r.edge);
    const pose = this.want.fill(0);
    const en = ENTRY[k]!, h = riding / en.hop;
    let spun = false;
    if (h < 1) {
      if (h < 0) {
        // Waiting: a loose bounce, a look round, and every few seconds down to the bindings.
        const t = this.idle + k * 2.1, c = (t % 6.3) / 6.3;
        const bend = c < 0.3 ? Math.sin((c / 0.3) * Math.PI) : 0;
        const down = Math.sqrt(Math.max(0, bend)), bounce = 0.08 + 0.07 * Math.sin(t * 2.3), side = 0.5 + 0.5 * Math.sin(t * 0.55);
        pose[STRAP] = down;
        pose[CROUCH] = (1 - down) * bounce;
        pose[LOOK] = (1 - down) * (1 - bounce) * side;
        pose[STAND] = (1 - down) * (1 - bounce) * (1 - side);
        // The last beat before the drop: down into the legs.
        if (this.ride > 0 && riding > -0.35) pose[CROUCH]! += 3 * (1 + riding / 0.35);
        yaw = ACROSS + 0.07 * Math.sin(t * 0.8);
      } else {
        // The hop off the edge, turning the nose down the hill (and round once more).
        const turnIn = h * h * (3 - 2 * h);
        yaw = ACROSS + (turn(ACROSS, yaw) + en.spin * TAU) * turnIn;
        pos.y += en.height * 4 * h * (1 - h);
        const tuck = en.tuck * Math.sin(h * Math.PI);
        pose[CROUCH] = tuck * 0.5;
        pose[AIR] = tuck * 0.5;
        pose[RIDE] = 1 - tuck;
        spun = true;
      }
      // Standing on the heel edge.
      edge = -0.25 * (1 - Math.max(0, h));
      this.flown[k] = 0;
    } else if (air) {
      // Off the lip, then the grab once there is time for one, and the hand off the board before the landing.
      const up = (this.flown[k]! += dt), landing = r.down[Math.min(n - 1, i + 4)]! > 0.5;
      const g = up > 0.2 && !landing ? 1 : 0;
      pose[GRAB[k]!] = g;
      pose[AIR] = 1 - g;
      spun = true;
    } else {
      // Landed: down into the legs for a moment. Else into the turn with the edge.
      const soak = this.flown[k]! > 0.3 ? 0.8 : 0, turned = Math.min(1, Math.abs(edge) / 0.6);
      this.flown[k] = Math.max(0, Math.min(0.6, this.flown[k]!) - dt);
      pose[CROUCH] = soak;
      pose[edge > 0 ? TOE : HEEL] = (1 - soak) * turned;
      pose[RIDE] = (1 - soak) * (1 - turned);
    }
    // Turning in the air they pull in tight, as the rider does: no stiff figure on a turntable.
    const fresh = this.fade.getX(k) < 0.05, turned = fresh || dt <= 0 ? 0 : -turn(this.lastYaw[k]!, yaw) / dt;
    this.lastYaw[k] = yaw;
    this.spin[k] = fresh ? 0 : this.spin[k]! + (turned - this.spin[k]!) * Math.min(1, dt * 10);
    if (spun) wrapForSpin(pose, this.spin[k]!);
    blendPoses(this.share, k, pose, this.fade.getX(k) < 0.05 ? 1 : Math.min(1, dt * 8), this.pose, this.weight);
    fwd.set(Math.sin(yaw), 0, -Math.cos(yaw));
    fwd.addScaledVector(up, -fwd.dot(up)).normalize();
    this.cuts = h >= 1 && !air;
    this.edge = edge;
    // On edge the whole rider leans into the turn: + puts the toe side down.
    up.applyAxisAngle(fwd, edge * 0.8);
    toe.crossVectors(fwd, up);
    this.m.makeBasis(toe, up, back.copy(fwd).negate()).setPosition(pos);
    // The flip turns about the line across the take-off, however far the spin has gone.
    const flip = mixAt(r.flip);
    if (!air || this.fade.getX(k) < 0.05) this.leftYaw[k] = yaw;
    const a = this.leftYaw[k]!;
    FLIP_AXIS.set(Math.sin(a), 0, -Math.cos(a)).cross(up).normalize();
    if (Math.abs(flip % TAU) > 1e-3) {
      const hx = pos.x + up.x * 0.9, hy = pos.y + up.y * 0.9, hz = pos.z + up.z * 0.9;
      this.m.premultiply(FLIP.makeTranslation(-hx, -hy, -hz)).premultiply(FLIP.makeRotationAxis(FLIP_AXIS, flip)).premultiply(FLIP.makeTranslation(hx, hy, hz));
    }
    this.mesh.setMatrixAt(k, this.m);
  }
}
const TAU = Math.PI * 2;
const FLIP = new THREE.Matrix4(), FLIP_AXIS = new THREE.Vector3();

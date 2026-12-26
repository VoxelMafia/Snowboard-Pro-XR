import { OUTFIT } from './OutfitColors';
import * as THREE from 'three';
import type { SuperKind } from '../physics/Bindings';
import type { Stunt } from '../physics/Stunts';
import { StuntPose } from './StuntPose';
import type { RiderInputState } from '../physics/Biomechanics';
import { fabric } from './Fabric';
import type { Jacket } from '../progress/Ladder';
import { Loft, profile, superellipse } from './Loft';
import { mergeByMaterial } from './MergeStatic';
import { MeshBatch } from './MeshBatch';
import { shadeByRider, type RiderShadow } from './RiderShadow';
import type { RiderSkin } from './RiderSkin';
import type { RiderShell } from './RiderShell';

/** What dresses the rider: the shell built like the first-person body, or the glb outfit. */
type ClothesSkin = RiderSkin | RiderShell;
import { LOCK } from '../sled/SledDrive';
import { gripOnSeat } from '../sled/SledSeat';
import { easeLean } from './RidingLean';

/** Pose drivers, all source-agnostic: the same numbers come from keyboard, autopilot or tracked body. */
export interface RiderPose {
  /** -1 heelside .. +1 toeside lean intent. */
  edge: number;
  /** -1 weight back .. +1 weight forward. */
  foreAft: number;
  /** 0 tall .. 1 fully compressed. */
  compression: number;
  /** -1..1 shoulders vs hips. */
  windup: number;
  /** 0..1 reach for the board. */
  grab: number;
  /** True while airborne: knees come up, arms spread. */
  air: boolean;
  /** Ground speed, m/s (drives wind flutter in the cloth). */
  speed?: number;
  /** 0..1 how close the rider is to catching an edge: arms flail, hips and chest rock. */
  wobble?: number;
  /** Named grab while grabbing (sets which hand goes where on the board). */
  grabKind?: string;
  /** Waiting on the start edge before the drop-in. */
  holding?: boolean;
  /** Riding switch: the rider looks over the other shoulder, toward the tail. */
  switchStance?: boolean;
  /** 0..1 board depth in powder: weight shifts back, knees come up. */
  sink?: number;
  /** Board edge angle (rad, + toe edge down): deep fast carves drag the trailing hand in the snow. */
  edgeAngle?: number;
  /** Air spin rate (rad/s, + counter-clockwise from above): shoulders, arms and eyes lead the spin. */
  spinRate?: number;
  /** How the air is styled, -1 laid out (long body, hips forward, back arched, arms wide) to +1 pulled in tight; 0 leaves it to the trick. */
  airStyle?: number;
  /** Seconds until the board meets the snow again, and where the landing lies seen from the nose (rad, + counter-clockwise from above): the head finds it, the body opens. */
  landIn?: number;
  landYaw?: number;
  /** Flip rotation so far this air (rad): tuck or layout shape, cork shoulder drop, spotting. */
  flipAngle?: number;
  /** On a rail or box: the slide style, else null. */
  rail?: 'fiftyFifty' | 'boardslide' | null;
  /** Rail balance lean (rad). */
  railLean?: number;
  /** Boardslide travel along the toe axis: +1 toe side leading (open), -1 heel side leading (blind). */
  railDir?: number;
  /** Physics body (centre of mass on spring legs): weight shift along the board (m, + nose), height above the board (m, 1 = tall), off-balance tip (rad, + toe), lean of the centre of mass from the slope normal (rad, + toe). */
  body?: { fore: number; height: number; tip: number; lean?: number } | null;
  /** A fall playing out: thrown toward toe (+) / heel and nose (+) / tail, tumbling, sliding, then lying in the snow. */
  crash?: { time: number; strength: number; throwToe: number; throwNose: number; tumble: number; settled: boolean } | null;
  /** The fall as a simulated body, in the board frame: pelvis, pelvis and chest orientation, [nose-side, tail-side] hand. Replaces the canned fall pose. */
  rag?: { hip: THREE.Vector3; pelvisQ: THREE.Quaternion; chestQ: THREE.Quaternion; hands: [THREE.Vector3, THREE.Vector3] } | null;
  /** 0..1 edge chatter on ice or at the limit of grip: the hands buzz and come out for balance. */
  chatter?: number;
  /** VR: the player's tracked body in board space; when present the avatar mirrors it. */
  track?: RiderTrack | null;
  /** Super moves: 0..1 how far each foot is out of its binding [leading, trailing], and 0..1 the board up in the hands. */
  feetOut?: readonly [number, number];
  boardOff?: number;
  /** Off the board, walking (src/foot): the body faces its toe side (+x) and steps that way. */
  walk?: WalkPose | null;
  /** 0..1 sitting on a lift's seat, board on, legs hanging in front (the seat's edge under the knees). */
  sit?: number;
  /** At the bar of a snowmobile (src/sled), standing on its running boards: the body faces its toe side (+x), which is ahead. */
  drive?: DrivePose | null;
  /** Which super move shape the body is in or easing out of (Bindings.look). */
  superLook?: SuperKind;
  /** The big ones, on rails and in the air (Bindings.stunt): laid over everything else (StuntPose). */
  stunt?: Stunt | null;
}

/** Driving a snowmobile: the bar turned -1 (right) .. 1 (left), the body laid into the turn (rad, + left), and on the gas (1) or the brake (-1). */
export interface DrivePose { steer: number; lean: number; push: number }

/** A walking gait, in the board frame (x = where the walker goes, y up). */
export interface WalkPose {
  /** Through the stride, rad: the leading (nose-side) foot is furthest forward at pi/2. */
  phase: number;
  /** 0 standing .. 1 a full walking stride; above 1 running. */
  amount: number;
  /** Snow under each foot [nose side, tail side] against under the body, m (the slope). */
  footY: [number, number];
  /** How deep the boots go into loose snow, m. */
  sink: number;
  /** A snowball wound up, 0..1 (-1: none in the hand), seconds since the last one left the hand, and the aim above level (rad). */
  windup: number;
  release: number;
  pitch: number;
}

/**
 * The throwing arm (the right one; the nose side in the walking frame) at a moment of the throw, as an offset from its shoulder
 * in the walking frame (x where the walker faces, y up, z to the right), and how much it holds the arm.
 * Wind-up: the hand goes back and up behind the head, elbow high; release in front of the face; then
 * the follow-through carries it down across the body to the left hip, and it eases back to the stride.
 */
export function throwArm(windup: number, release: number, pitch: number, out: THREE.Vector3): number {
  if (windup >= 0) {
    const k = smooth01(Math.min(1, 0.35 + windup));
    out.set(-0.22 - 0.2 * k, 0.12 + 0.14 * k + pitch * 0.1, 0.2 + 0.04 * k);
    return smooth01(Math.min(1, 0.6 + windup * 2));
  }
  if (release > 0.75) return 0;
  // Whipped through in a tenth of a second, then down and across, then let go.
  const u1 = smooth01(release / 0.08), u2 = smooth01((release - 0.08) / 0.22);
  out.set(-0.42 + 0.95 * u1 - 0.2 * u2, 0.26 - 0.1 * u1 + pitch * 0.35 * u1 * (1 - u2) - 0.62 * u2, 0.24 - 0.1 * u1 - 0.5 * u2);
  return 1 - smooth01((release - 0.4) / 0.35);
}

/** The chest turning with a throw (rad, + to the left): wound back right, then through past square. */
export function walkTwist(walk: WalkPose): number {
  if (walk.windup >= 0) return -0.55 * smooth01(Math.min(1, 0.35 + walk.windup));
  if (walk.release > 0.8) return 0;
  const u1 = smooth01(walk.release / 0.1);
  return (-0.55 + 0.95 * u1) * (1 - smooth01((walk.release - 0.3) / 0.5));
}

/** The other arm: points at the target while winding up (it aims), and pulls in to the chest as the throw goes. */
export function aimArm(windup: number, release: number, pitch: number, out: THREE.Vector3): number {
  if (windup >= 0) {
    out.set(0.52, 0.06 + pitch * 0.45, 0.1);
    return smooth01(Math.min(1, 0.4 + windup * 2.5));
  }
  if (release > 0.7) return 0;
  const u = smooth01(release / 0.16);
  out.set(0.52 - 0.4 * u, 0.06 - 0.3 * u, 0.1 + 0.08 * u);
  return 1 - smooth01((release - 0.3) / 0.4);
}

/** Tracked body parts in the board frame (x toe, y up, z tail). Null parts fall back to the procedural pose. */
export interface RiderTrack {
  hip: THREE.Vector3 | null;
  /** [nose-side hand, tail-side hand]. */
  hands: [THREE.Vector3 | null, THREE.Vector3 | null];
  hasHead: boolean;
  headDir: THREE.Vector3;
  // Storage reused by the mapper.
  hipV: THREE.Vector3;
  handV: [THREE.Vector3, THREE.Vector3];
}

export function createRiderTrack(): RiderTrack {
  return {
    hip: null, hands: [null, null], hasHead: false, headDir: new THREE.Vector3(0, 0, -1),
    hipV: new THREE.Vector3(), handV: [new THREE.Vector3(), new THREE.Vector3()],
  };
}

export function poseFromInput(i: RiderInputState, air: boolean, out: RiderPose, speed = 0, wobble = 0): RiderPose {
  out.edge = i.edge;
  out.foreAft = i.foreAft;
  out.compression = i.compression;
  out.windup = i.windup;
  out.grab = i.grab;
  out.air = air;
  out.speed = speed;
  out.wobble = wobble;
  out.grabKind = '';
  out.holding = false;
  out.switchStance = false;
  out.sink = 0;
  out.edgeAngle = i.edge * 0.9;
  out.spinRate = 0;
  out.airStyle = 0;
  out.landIn = 1;
  out.landYaw = 0;
  out.flipAngle = 0;
  out.rail = null;
  out.railLean = 0;
  out.railDir = 0;
  out.body = null;
  out.chatter = 0;
  out.crash = null;
  return out;
}

/** Proportions: a short-legged, big-torsoed snowboarder. tools/build_rider_outfit.py builds the skinned clothes to the same factors. */
const LEG_S = 0.88;
const TORSO_S = 1.1;
const ARM_S = 0.9;
/** Neck base above the hips: the gaiter sits down on the outfit's collar. */
const NECK_Y = 0.52;
const THIGH = 0.46 * LEG_S;
const SHIN = 0.45 * LEG_S;
const UPPER_ARM = 0.3 * ARM_S;
const FOREARM = 0.27 * ARM_S;
const ANKLE_X = -0.03;
const SHOULDER_Y = 0.44 * TORSO_S;
const SHOULDER_Z = 0.185 * TORSO_S;
const ANKLE_Y = 0.15;
const FOOT_Z = 0.27;
/** The strapped-in ankle of foot i (0 = the nose side's), fixed on the board, in board space. */
export function strappedAnkle(i: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(ANKLE_X, ANKLE_Y, (i === 0 ? -1 : 1) * FOOT_Z);
}
const bootTurn = new THREE.Quaternion(), bootAnkle = new THREE.Vector3();
/**
 * A boot of the board model (bootsOf) on its foot, in board space: ankle where the foot is, shin the unit way from
 * there to the knee; out 0..1: how far out of the binding it is and turns with the shin.
 */
export function placeBoot(boot: THREE.Object3D, i: number, ankle: THREE.Vector3, shin: THREE.Vector3, out: number): void {
  const rest = boot.userData.rest as THREE.Vector3 | undefined, restQ = boot.userData.restQ as THREE.Quaternion | undefined;
  if (!rest) return;
  bootTurn.setFromUnitVectors(Y_UP, shin).slerp(Q_ID, 1 - out); // (slerpQuaternions into one of its own two lost the turn: the boots stayed level)
  if (restQ) boot.quaternion.copy(restQ).premultiply(bootTurn);
  // Ankle stays on the foot: position = foot - turn * (rest ankle - rest origin).
  boot.position.copy(strappedAnkle(i, bootAnkle)).sub(rest).applyQuaternion(bootTurn).negate().add(ankle);
}
const TAU = Math.PI * 2;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const smooth01 = (x: number) => { const t = clamp01(x); return t * t * (3 - 2 * t); };
/**
 * Super-move leg lines, from the hip, in the board frame (x toe side = in front of the rider, y up,
 * z toward the tail), [leading leg, trailing leg]. A leg still strapped in ignores its entry.
 */
const SUPER_LEGS: Record<'one' | 'oneBone' | 'canCan' | 'split' | 'superman' | 'boardOff', readonly [readonly [number, number, number], readonly [number, number, number]]> = {
  // One foot off: the leading leg kicked out long past the nose, the trailing one back past the tail.
  one: [[0.5, -0.3, -0.8], [0.45, -0.3, 0.84]],
  // One foot off with a grab: the trailing leg boned out long and nearly level in front of the body.
  oneBone: [[0.5, -0.3, -0.8], [0.97, 0.04, -0.22]],
  // Can-can: the leading leg kicked high across over the board to the heel side.
  canCan: [[-0.62, 0.05, 0.62], [0.45, -0.3, 0.84]],
  // Both off with a hand on the board: a wide scissor split, the leading leg out in front, the trailing one back behind.
  split: [[0.7, -0.18, -0.66], [-0.58, -0.2, 0.76]],
  // Superman: legs straight on down the body (which lies flat behind the board), a little apart.
  superman: [[-0.04, -1, -0.12], [-0.04, -1, 0.12]],
  // The board up overhead: legs long under the body, a little apart, toes trailing.
  boardOff: [[-0.05, -1, -0.28], [-0.12, -1, 0.3]],
};
/** Superman: how the body lies over the board (body up = toward the nose, chest = down), and where its hips go, board frame. */
const SUPERMAN_Q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0)));
const SUPERMAN_HIP = new THREE.Vector3(0, 0.5, 0.38);
/** Board-off: where the drawn board goes (board frame, from its own place) and the hands that hold it up there. */
const BOARD_UP = new THREE.Vector3(0.2, 1.65, 0);
/** Damped spring toward (a, b, c): angular frequency w rad/s, damping ratio z. Snap jumps straight there. */
function spring3(x: Float32Array, v: Float32Array, a: number, b: number, c: number, w: number, z: number, dt: number, snap: boolean): void {
  const t = [a, b, c];
  for (let i = 0; i < 3; i++) {
    if (snap) { x[i] = t[i]!; v[i] = 0; continue; }
    const vi = v[i]! + (w * w * (t[i]! - x[i]!) - 2 * z * w * v[i]!) * dt;
    v[i] = vi;
    x[i] = x[i]! + vi * dt;
  }
}

/**
 * Two-bone IK: from root `a` to target `t`, bones l1/l2, knee/elbow bending toward `hint`.
 * Writes the middle joint into `out`.
 */
/**
 * Inertialization (as in Unreal's and Unity's inertial blends): when a target jumps between two frames
 * faster than a limb can move, the jump is kept as an offset that dies away, so the limb travels there
 * instead of popping. Smooth motion passes untouched, with no lag. `st` holds prev raw (0-2), offset (3-5)
 * and its velocity (6-8); st[9] is 1 once primed. Allocates nothing.
 */
function inertialize(v: THREE.Vector3, st: Float32Array, dt: number, vmax: number, settle: number): void {
  if (st[9] === 0 || dt <= 0) {
    if (dt <= 0) st.fill(0, 3, 9);
    st[0] = v.x; st[1] = v.y; st[2] = v.z; st[9] = 1;
    v.x += st[3]!; v.y += st[4]!; v.z += st[5]!;
    return;
  }
  const dx = v.x - st[0]!, dy = v.y - st[1]!, dz = v.z - st[2]!;
  const d = Math.hypot(dx, dy, dz), lim = vmax * dt;
  if (d > lim) {
    // Keep only a plausible step of the jump; the rest becomes offset.
    const k = 1 - lim / d;
    st[3] = st[3]! - dx * k; st[4] = st[4]! - dy * k; st[5] = st[5]! - dz * k;
  }
  st[0] = v.x; st[1] = v.y; st[2] = v.z;
  // Critically damped decay of the offset, solved exactly (stable at any frame time and settle rate:
  // a plain Euler step blew up when settle * dt passed 1, stretching an arm without end).
  const w = settle, h = Math.min(dt, 0.1), e = Math.exp(-w * h);
  for (let a = 0; a < 3; a++) {
    const o = st[3 + a]!, ov = st[6 + a]!, j = ov + w * o;
    st[3 + a] = (o + j * h) * e; st[6 + a] = (ov - j * w * h) * e;
  }
  // Never more than a body length of left-over jump, and never anything not finite.
  const om = Math.hypot(st[3]!, st[4]!, st[5]!);
  if (!(om < 1e3)) st.fill(0, 3, 9);
  else if (om > 1.5) { const k = 1.5 / om; st[3] = st[3]! * k; st[4] = st[4]! * k; st[5] = st[5]! * k; }
  v.x += st[3]!; v.y += st[4]!; v.z += st[5]!;
}

/** Under a pose laid over it, a leftover jump dies away and the next one starts from where the limb then is. */
function settleOut(st: Float32Array, dt: number): void {
  const k = Math.exp(-12 * dt);
  for (let i = 3; i < 9; i++) st[i] = st[i]! * k;
  st[9] = 0;
}

export function solveTwoBone(a: THREE.Vector3, t: THREE.Vector3, l1: number, l2: number, hint: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const dx = t.x - a.x, dy = t.y - a.y, dz = t.z - a.z;
  const dist = Math.min(l1 + l2 - 1e-4, Math.max(Math.abs(l1 - l2) + 1e-4, Math.hypot(dx, dy, dz)));
  const inv = 1 / Math.max(1e-6, Math.hypot(dx, dy, dz));
  const ux = dx * inv, uy = dy * inv, uz = dz * inv;
  const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const hd = hint.x * ux + hint.y * uy + hint.z * uz;
  let bx = hint.x - hd * ux, by = hint.y - hd * uy, bz = hint.z - hd * uz;
  const bl = Math.hypot(bx, by, bz) || 1;
  bx /= bl; by /= bl; bz /= bl;
  return out.set(a.x + ux * along + bx * h, a.y + uy * along + by * h, a.z + uz * along + bz * h);
}

/**
 * How each named grab is styled, the way it is ridden for a photo: where the hand holds the board,
 * how the board is tweaked against the body, and what the rest of the body does meanwhile.
 * Lengths in metres, angles in radians, board frame (x toe, y up, z tail; nose = -z).
 */
interface GrabStyle {
  /** Grabbing arm: 0 = nose-side (front) hand, 1 = back hand. */
  arm: 0 | 1;
  /** The point of the board's rim the glove closes round: x (+toe / -heel edge), y, z. */
  spot: readonly [number, number, number];
  /** Board against the body: pitch (+ nose up), roll (+ toe edge up, board swung out in front; - board up behind the back), yaw (+ nose toward the heel side). */
  tweak: readonly [number, number, number];
  /** Where the hips hang over the tweaked board. Out past one foot, that knee folds and the other leg is boned straight; out over the toes, the board is kicked up behind. */
  hip: readonly [number, number, number];
  /** Chest: fold over the toes (- arches back), extra turn toward the nose, roll (+ back shoulder down). It folds further by itself as far as the hand needs to reach. */
  lean: number; yaw: number; roll: number;
  /** The free hand, from its shoulder: forward, up, out to its side. */
  free: readonly [number, number, number];
}
const TOE = 0.136, HEEL = -0.136;
// Set against photos of each grab: the board comes up to the hand, and the free arm is thrown high or stretched out, never idle.
/** Which hand takes a named grab (0 nose-side, 1 back) and where on the board (+x toe, y, -z nose); first person reads it. */
export function grabHold(kind: string): { arm: 0 | 1; spot: readonly [number, number, number] } | undefined { return GRABS[kind]; }
const GRABS: Record<string, GrabStyle> = {
  // Back hand on the toe edge just inside the back foot, knees to the chest, front arm thrown up and ahead.
  Indy: { arm: 1, spot: [TOE, 0.01, 0.17], tweak: [-0.1, 0.15, 0.1], hip: [-0.12, 0.42, 0.2], lean: 0.35, yaw: 0.4, roll: 0.25, free: [0.1, 0.5, 0.2] },
  // Front hand on the toe edge just inside the front foot, the deepest tuck of all, back arm trailing.
  Mute: { arm: 0, spot: [TOE, 0.01, -0.17], tweak: [-0.08, 0.12, -0.1], hip: [-0.16, 0.4, 0.1], lean: 0.5, yaw: 0, roll: -0.2, free: [-0.32, -0.28, 0.28] },
  // Front hand on the heel edge by the front foot, hips pushed through, shins and board kicked up flat behind the back, back arm to the sky.
  Method: { arm: 0, spot: [HEEL, 0.01, -0.15], tweak: [0.1, -1.4, -0.4], hip: [-0.3, 0.58, 0], lean: -0.25, yaw: 0.25, roll: -0.2, free: [-0.12, 0.52, 0.18] },
  // Front hand on the heel edge by the front foot, medium tuck over a level board, back arm stretched out behind.
  Melon: { arm: 0, spot: [HEEL, 0.01, -0.14], tweak: [0, -0.15, -0.15], hip: [-0.1, 0.46, 0.3], lean: 0.35, yaw: 0.3, roll: -0.3, free: [-0.05, -0.18, 0.52] },
  // Back hand on the heel edge behind the back knee, sitting back over a level board, front arm raised ahead.
  Stalefish: { arm: 1, spot: [HEEL, 0.01, 0.15], tweak: [0.05, -0.12, 0.2], hip: [-0.2, 0.42, -0.1], lean: 0.2, yaw: -0.1, roll: 0.4, free: [0.35, 0.32, 0.2] },
  // Front hand on the toe edge by the front foot, kneeling in the air with the board near upright behind, back arm out level.
  Japan: { arm: 0, spot: [TOE, 0.01, -0.17], tweak: [0.95, -1.2, -0.2], hip: [-0.3, 0.58, 0.1], lean: -0.15, yaw: 0.2, roll: -0.2, free: [-0.12, 0.05, 0.54] },
  // Back hand across the body to the toe edge at the nose, nose pulled up, back leg straight, front arm thrown up and back.
  Crail: { arm: 1, spot: [0.13, 0.03, -0.66], tweak: [1.05, 0.15, -0.3], hip: [0.02, 0.68, -0.45], lean: 0.05, yaw: 0.6, roll: -0.15, free: [-0.2, 0.5, 0.15] },
  // Back hand down between the legs to the heel edge, folded low over the knees, front arm straight up.
  'Roast beef': { arm: 1, spot: [HEEL, 0.01, 0.03], tweak: [0.06, 0.1, 0], hip: [-0.28, 0.44, -0.1], lean: 0.6, yaw: 0, roll: 0.45, free: [-0.3, 0.42, 0.2] },
  // Front hand on the nose, board near upright, front knee at the chest, back leg long, back arm level behind.
  'Nose grab': { arm: 0, spot: [0, 0.06, -0.8], tweak: [1.1, 0.1, 0], hip: [-0.05, 0.66, -0.48], lean: 0.15, yaw: 0.2, roll: -0.1, free: [-0.05, 0.02, 0.55] },
  // Back hand on the tail, board near upright, back knee folded, front leg long, front arm reaching ahead and down.
  'Tail grab': { arm: 1, spot: [0, 0.06, 0.8], tweak: [-1.1, 0.1, 0], hip: [-0.05, 0.66, 0.48], lean: 0.5, yaw: -0.5, roll: 0.2, free: [0.35, -0.25, 0.3] },
};
/** Seconds for the hand to travel to the board, and to let go of it. */
const REACH = 0.3, LET_GO = 0.24;
/** The body pivots about this height (roughly the hips in a grab) when the board is tweaked. */
const TWEAK_PIVOT = 0.55;

/** Smooth bump of half-width w centred on c. */
const bump = (x: number, c: number, w: number) => { const d = (x - c) / w; return d * d < 1 ? (1 - d * d) * (1 - d * d) : 0; };
/** Angular bump around angle c (wraps), half-width w rad. */
const abump = (a: number, c: number, w: number) => { let d = Math.abs(a - c) % TAU; if (d > Math.PI) d = TAU - d; return bump(d, 0, w); };

// Cross-section profiles, keyed on the loft parameter (control points sit at t = 0, .25, .5, .75, 1).
// Legs: baggy pants over a real leg (thigh, knee, calf), stacking onto the boot.
const LEG_R = [[0, 0.11], [0.25, 0.124], [0.4, 0.116], [0.5, 0.108], [0.62, 0.106], [0.75, 0.11], [0.9, 0.118], [1, 0.112]] as const;
// Sleeves: roomy at the dropped shoulder, tapering down the forearm to a gathered cuff.
const SLEEVE_R = [[0, 0.07], [0.25, 0.08], [0.4, 0.076], [0.5, 0.07], [0.72, 0.063], [0.9, 0.06], [1, 0.05]] as const;
// Jacket control points at t = 0 (hem, near the knees), 1/7 (mid thigh), 2/7 (hips), 3/7 (waist), 4/7 (chest), 5/7 (shoulders), 6/7 (shoulder top), 1 (collar).
const TORSO_D = [[0, 0.2], [0.143, 0.19], [0.286, 0.168], [0.429, 0.152], [0.571, 0.152], [0.714, 0.125], [0.786, 0.11], [0.857, 0.086], [1, 0.078]] as const;
const TORSO_W = [[0, 0.3], [0.143, 0.275], [0.286, 0.23], [0.429, 0.214], [0.571, 0.224], [0.714, 0.218], [0.786, 0.196], [0.857, 0.118], [1, 0.074]] as const;
// Jacket styling, baked into vertex colours: bright red body under a charcoal shoulder yoke and hood,
// cream piping where they meet, a dark two-way zip, angled welt pockets, ribbed hem and cuffs. No logos.
const J_RED = new THREE.Color(OUTFIT.jacket), J_YOKE = new THREE.Color(OUTFIT.yoke), J_PIPE = new THREE.Color(OUTFIT.piping);
const J_RIB = new THREE.Color(OUTFIT.jacketDark), J_ZIP = new THREE.Color(OUTFIT.zip);
const YOKE_T = 0.615, PIPE_W = 0.022;
/** Signed angle from the front of the jacket, -pi..pi. */
const fromFront = (a: number) => (a > Math.PI ? a - TAU : a);
function paintTorso(t: number, a: number, out: number[]): void {
  const f = fromFront(a), af = Math.abs(f);
  let c = J_RED;
  if (t > YOKE_T) c = J_YOKE;
  else if (t > YOKE_T - PIPE_W) c = J_PIPE;
  else if (t < 0.03) c = J_RIB;
  // Angled hand pockets on the front of the hips, and the zip running the full length.
  if (t > 0.27 && t < 0.4 && Math.abs(af - (0.5 + (t - 0.27) * 1.6)) < 0.055) c = J_ZIP;
  if (af < 0.07 && t < 0.93) c = J_ZIP;
  const ao = 1 - 0.38 * bump(t, 0.57, 0.19) * Math.sin(a) ** 4 - 0.3 * bump(t, 0, 0.05) - 0.1 * bump(t, 0.4, 0.1) - 0.35 * bump(t, 1, 0.08);
  out[0] = c.r * ao; out[1] = c.g * ao; out[2] = c.b * ao;
}
function paintSleeve(t: number, _a: number, out: number[]): void {
  let c = J_RED;
  if (t < 0.36) c = J_YOKE;
  else if (t < 0.385) c = J_PIPE;
  else if (t > 0.93) c = J_RIB;
  const ao = 1 - 0.12 * bump(t, 0.3, 0.2) - 0.3 * bump(t, 1, 0.05);
  out[0] = c.r * ao; out[1] = c.g * ao; out[2] = c.b * ao;
}
/** Soft irregular crease field (roughly -1..1): cloth folds that do not repeat like ribs. */
const crease = (a: number, t: number, s: number) =>
  Math.sin(a * 2 + t * 5.3 + s + 1.6 * Math.sin(t * 7.1 + a + s * 2)) * 0.6 + Math.sin(a * 5 - t * 9.7 + s * 3 + Math.sin(a * 3 + s)) * 0.4;

/** Mitt: padded shell with a separate thumb and a gauntlet cuff, pointing along +z. */
function makeMitt(side: 1 | -1, mat: THREE.Material, palm: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.06, 20, 14), mat);
  body.scale.set(1.0, 0.62, 1.45);
  body.position.z = 0.06;
  const pad = new THREE.Mesh(new THREE.SphereGeometry(0.058, 16, 10, 0, TAU, Math.PI * 0.55, Math.PI * 0.45), palm);
  pad.scale.set(0.98, 0.62, 1.42);
  pad.position.z = 0.06;
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.045, 6, 12), mat);
  thumb.position.set(side * 0.05, -0.008, 0.035);
  thumb.rotation.set(Math.PI / 2, 0, side * -0.7);
  // Closed gauntlet: capped, so no view into a hollow tube past the sleeve, with a rolled lip where the
  // sleeve tucks in, and a little longer so it still covers the wrist when the arm reaches.
  const gauntlet = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.074, 0.1, 20, 1, false), mat);
  gauntlet.rotation.x = Math.PI / 2;
  gauntlet.position.z = -0.02;
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.071, 0.008, 6, 20), mat);
  lip.position.z = -0.07;
  for (const m of [body, pad, thumb, gauntlet, lip]) g.add(m);
  return mergeByMaterial(g);
}

const Y_UP = new THREE.Vector3(0, 1, 0), Q_ID = new THREE.Quaternion();

/** Head kit, facing +z: matte helmet, mirrored amber goggles with the strap over the shell, gaiter. */
function makeHead(mats: { helmet: THREE.Material; gaiter: THREE.Material; skin: THREE.Material; strap: THREE.Material }): THREE.Group {
  const head = new THREE.Group();
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.1, 28, 20), mats.skin);
  skull.scale.set(0.9, 1.08, 1.0);
  // Helmet: a smooth matte shell sized to the head, tipped back so it covers the nape, with the
  // back half coming down over the ears.
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.119, 32, 16, 0, TAU, 0, Math.PI * 0.56), mats.helmet);
  shell.scale.set(0.97, 1.0, 1.1);
  shell.position.set(0, 0.014, -0.004);
  shell.rotation.x = -0.2;
  const nape = new THREE.Mesh(new THREE.SphereGeometry(0.119, 24, 8, Math.PI * 0.94, Math.PI * 1.12, Math.PI * 0.54, Math.PI * 0.2), mats.helmet);
  nape.scale.copy(shell.scale);
  nape.position.copy(shell.position);
  nape.rotation.x = -0.2;
  // Low centre ridge, front to back.
  const ridge = new THREE.Mesh(new THREE.TorusGeometry(0.117, 0.007, 6, 28, Math.PI * 0.95), mats.helmet);
  ridge.rotation.set(-0.2 - 0.1, Math.PI / 2, 0, 'XYZ');
  ridge.scale.set(1.1, 1, 1);
  ridge.position.copy(shell.position);
  // Goggles: a curved frame band and a mirrored lens wrapped around the front of the head.
  const frame = new THREE.Mesh(new THREE.CylinderGeometry(0.108, 0.108, 0.062, 32, 1, true, -1.15, 2.3), mats.strap);
  frame.scale.set(1, 1, 1.12);
  const lensMat = new THREE.MeshPhysicalMaterial({
    // No env map in the scene, so a fully metallic mirror would read black: fake the reflection.
    color: OUTFIT.lens, metalness: 0.55, roughness: 0.06, emissive: OUTFIT.lensGlow, emissiveIntensity: 1.1,
    iridescence: 1, iridescenceIOR: 1.8, clearcoat: 1, clearcoatRoughness: 0.03,
  });
  lensMat.name = 'lens';
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.114, 0.114, 0.056, 32, 1, true, -1.1, 2.2), lensMat);
  lens.scale.set(1, 1, 1.12);
  const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.119, 0.119, 0.034, 32, 1, true, 1.1, TAU - 2.2), mats.strap);
  strap.position.y = 0.004;
  strap.scale.set(1, 1, 1.08);
  // Neck gaiter pulled up over the nose, flaring onto the jacket collar.
  const gPts: THREE.Vector2[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    // From well down inside the collar (so no neck shows however the head turns) up under the goggles.
    gPts.push(new THREE.Vector2(0.092 + 0.02 * (1 - t) + 0.003 * Math.sin(t * 14), -0.16 + t * 0.148));
  }
  const gaiter = new THREE.Mesh(new THREE.LatheGeometry(gPts, 28), mats.gaiter);
  gaiter.scale.set(1, 1, 1.08);
  for (const m of [skull, shell, nape, ridge, frame, lens, strap, gaiter]) head.add(m);
  return mergeByMaterial(head);
}

const lookM = new THREE.Matrix4();
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const X_AXIS = new THREE.Vector3(1, 0, 0);
/** Point an object's +z at a target given in its parent's space (Object3D.lookAt wants world space). */
function faceToward(o: THREE.Object3D, target: THREE.Vector3, up = WORLD_UP): void {
  lookM.lookAt(target, o.position, up);
  o.quaternion.setFromRotationMatrix(lookM);
}

/** 0 for a straight limb, 1 for fully folded, from the angle at the middle joint. */
function limbBend(a: THREE.Vector3, m: THREE.Vector3, b: THREE.Vector3): number {
  const ax = a.x - m.x, ay = a.y - m.y, az = a.z - m.z;
  const bx = b.x - m.x, by = b.y - m.y, bz = b.z - m.z;
  const c = (ax * bx + ay * by + az * bz) / (Math.hypot(ax, ay, az) * Math.hypot(bx, by, bz) || 1);
  return Math.min(1, Math.max(0, (c + 1) / 1.4)); // straight (cos -1) -> 0, ~65 degrees -> 1
}

/**
 * Visible third-person rider: a smooth cloth body swept along a procedural skeleton every frame.
 * Lives in the board's local frame: nose = -z, toe edge = +x, up = +y. The rider stands sideways
 * facing the toe edge (+x), head turned toward the nose. Feet stay locked in the bindings; hips are
 * placed from the pose and legs/arms are solved with two-bone IK, so a future full-body retarget
 * only has to supply hip, chest, head and hand targets.
 *
 * Outfit: XXL tall baggy red shell reaching almost to the knees, square dropped shoulders, the hood
 * bunched on the upper back; dark slate pants stacking onto the boots; matte helmet,
 * mirrored goggles, gaiter and dark gloves. Proportions follow a real 1.75 m body. All cloth is physically based matte nylon with
 * sheen, a fold normal map and snow dusting.
 */
export class RiderModel {
  readonly root = new THREE.Group();
  private readonly legs: Loft[] = [];
  private readonly sleeves: Loft[] = [];
  private readonly torso: Loft;
  private readonly hood: THREE.Mesh;
  private readonly cords: THREE.Mesh[] = [];
  private readonly seat: THREE.Mesh;
  private readonly head: THREE.Group;
  private readonly mitts: THREE.Group[] = [];
  private batch: MeshBatch;
  private povBatch: MeshBatch;
  /** Clothes on a real skeleton (models/rider.glb); until it loads, and if it is missing, the built-in lofted body is drawn. */
  private skin: ClothesSkin | null = null;
  /** Settles once the clothes are on (or the built-in body stays). */
  readonly ready: Promise<void> = Promise.resolve();
  private readonly feet = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly elbows = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly hands = [new THREE.Vector3(), new THREE.Vector3()];
  private firstPersonPartsOnly = false;
  private readonly sm: RiderPose = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false };
  private airBlend = 0;
  private wobble = 0;
  private holdBlend = 0;
  private sinkS = 0;
  private lookSwitch = 0;
  private kickC = 0;
  private grabKind = '';
  private grabHint = 0;
  /** Grab tweak: the board's pose against the body (board frame = body frame * tweak). */
  private readonly twX = new Float32Array(3); private readonly twV = new Float32Array(3);
  private readonly boneX = new Float32Array(3); private readonly boneV = new Float32Array(3);
  private reachS = 0;
  private popC = 0;
  private styleS = 0;
  /** The spin of this air at its fastest (rad/s, signed), how far the rider has opened up for the landing, and the turn still in the body once the board is down. */
  private spinPeak = 0; private spotS = 0; private unwindC = 0;
  /** How far the board has turned ahead of the upper body (rad), and its heading last frame. */
  private yawLag = 0;
  private lastYaw: number | null = null;
  private headLag = 0;
  private wasAir = false;
  private readonly sky = new THREE.Vector3();
  private heldT = 0;
  private readonly grip = new THREE.Vector3();
  private readonly wrist = new THREE.Vector3();
  private readonly foldQ = new THREE.Quaternion();
  private readonly tweakQ = new THREE.Quaternion();
  private readonly tweakInv = new THREE.Quaternion();
  private readonly halfInv = new THREE.Quaternion();
  private readonly boardQ = new THREE.Quaternion();
  private readonly boardO = new THREE.Vector3();
  private readonly unrollQ = new THREE.Quaternion();
  private tweaked = false;
  private unrollS = 0;
  private crashToe = 0;
  /** Board pitch for presses (rad, + = nose press with the tail lifted); the rig applies it to the board. */
  press = 0;
  private readonly hipX = new Float32Array(3); private readonly hipV = new Float32Array(3);
  private readonly chX = new Float32Array(3); private readonly chV = new Float32Array(3);
  private landC = 0;
  private twAir = 0;
  private reachLen = 1;
  private stLean = 0;
  private stYaw = 0;
  private stRoll = 0;
  /** Inertial blend state per hand and per foot target (see inertialize). */
  private readonly handIn = [new Float32Array(10), new Float32Array(10)];
  private readonly kneeIn = [new Float32Array(10), new Float32Array(10)];
  private readonly elbowIn = [new Float32Array(10), new Float32Array(10)];
  private readonly footIn = [new Float32Array(10), new Float32Array(10)];
  /** Legs as suspension: the body's centre rides a soft spring behind the board's height, so a bump or a landing folds the knees and hips instead of lifting the whole rider. */
  private comY = 0;
  private comV = 0;
  private boardVS = 0;
  private boardY = NaN;
  private absorbY = 0;
  // Driving a snowmobile: how far the body has taken up the pose, and the smoothed bar, lean and gas.
  private driven: DrivePose | null = null;
  private driveS = 0;
  private driveTurn = 0;
  private driveLean = 0;
  private drivePush = 0;
  private readonly boardW = new THREE.Vector3();
  private flipPrev = 0; private flipRate = 0;
  private spinS = 0; private dragS = 0; private pressS = 0;
  private railS = 0; private slideS = 0; private railLeanS = 0; private idleS = 0;
  private readonly knees = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly hipJs = [new THREE.Vector3(), new THREE.Vector3()];
  /** 0..1 how far each foot is out of its binding this frame (its boot then turns with the shin). */
  private readonly outs = [0, 0];
  private readonly bootQ = new THREE.Quaternion();
  private readonly bootUp = new THREE.Vector3();
  private readonly seatC = new THREE.Vector3();
  private readonly wq = new THREE.Quaternion();
  private readonly down = new THREE.Vector3();
  private speed = 0;
  private time = 0;
  private swayX = 0; private swayVX = 0;
  private swayZ = 0; private swayVZ = 0;
  private crashS = 0; private stumbleC = 0; private bodyC = 0;
  private prevEdge = 0; private prevFA = 0;
  // Scratch joints.
  private readonly hip = new THREE.Vector3();
  private readonly hipJ = new THREE.Vector3();
  private readonly foot = new THREE.Vector3();
  private readonly knee = new THREE.Vector3();
  private readonly neck = new THREE.Vector3();
  private readonly sh = new THREE.Vector3();
  private readonly hand = new THREE.Vector3();
  private readonly elbow = new THREE.Vector3();
  private readonly hint = new THREE.Vector3();
  private readonly front = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly pelvisQ = new THREE.Quaternion();
  private readonly chestQ = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly skinJoints = { hip: this.hip, pelvisQ: this.pelvisQ, chestQ: this.chestQ, knees: this.knees, feet: this.feet, elbows: this.elbows, hands: this.hands, neck: this.neck, hipJs: this.hipJs };

  /** detail: 1 = full mesh (desktop), lower = fewer rings and segments (Quest). */
  constructor(detail = 1) {
    const jacket = fabric({ color: 0xffffff, sheenColor: OUTFIT.sheen, repeat: [3, 5], snow: 0.4, flow: true, side: THREE.DoubleSide }); // colours are painted per vertex
    const yoke = fabric({ color: OUTFIT.yoke, sheenColor: 0x9aa4b0, repeat: [3, 3], snow: 0.4 });
    const cord = fabric({ color: OUTFIT.piping, sheenColor: 0xffffff, repeat: [1, 1], snow: 0 });
    const pants = fabric({ color: OUTFIT.pants, sheenColor: 0xd7e2ee, repeat: [3, 6], snow: 0.3, side: THREE.DoubleSide });
    const sleeve = fabric({ color: 0xffffff, sheenColor: OUTFIT.sheen, repeat: [2, 4], snow: 0.3, flow: true, side: THREE.DoubleSide });
    const helmet = new THREE.MeshStandardMaterial({ color: 0x51555b, roughness: 0.55 });
    const glove = fabric({ color: 0x16171a, sheenColor: 0x4a5058, repeat: [3, 3], snow: 0 });
    const palm = fabric({ color: 0x3a3028, roughness: 0.65, sheen: 0.2, repeat: [2, 2], snow: 0 });
    const gaiter = fabric({ color: 0x2c5a5e, sheenColor: 0x9fd0cc, repeat: [6, 3], snow: 0.15 });
    const strap = new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.55 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xc08a6a, roughness: 0.7 });

    // Named so that the crew can wear the same kit in other colours (CrewModel).
    for (const [name, m] of Object.entries({ helmet, gaiter, glove, cord, hood: yoke })) m.name = name;

    for (let i = 0; i < 2; i++) {
      const sgn = i === 0 ? -1 : 1;
      // Baked shade: dark inner thigh and under the hem, dark inside the cuffs and armpits.
      const leg = new Loft(5, Math.round(40 * detail), Math.round(18 * detail), pants, 3).shade((t, a) =>
        1 - 0.4 * bump(t, 0.12, 0.3) * Math.max(0, -sgn * Math.sin(a)) ** 2 - 0.3 * bump(t, 0, 0.3) - 0.25 * bump(t, 1, 0.06));
      const arm = new Loft(5, Math.round(30 * detail), Math.round(16 * detail), sleeve, 2).paint(paintSleeve);
      this.legs.push(leg);
      this.sleeves.push(arm);
      const mitt = makeMitt(i === 0 ? -1 : 1, glove, palm);
      mitt.scale.setScalar(0.82);
      this.mitts.push(mitt);
      this.root.add(leg.mesh, arm.mesh, mitt);
    }
    this.torso = new Loft(8, Math.round(64 * detail), Math.round(44 * detail), jacket, 4).paint(paintTorso);
    this.seat = new THREE.Mesh(new THREE.SphereGeometry(0.15, 20, 14), pants);
    this.seat.scale.set(0.74, 0.8, 1.22);
    this.seat.castShadow = true;
    // Bunched hood resting on the upper back.
    // Local frame: x = chest front, y = up, z = across the shoulders. A soft roll that wraps the nape
    // from shoulder to shoulder and sags into a point between the shoulder blades.
    const hoodGeo = new THREE.SphereGeometry(1, 28, 18);
    const hp = hoodGeo.getAttribute('position');
    const hc = new Float32Array(hp.count * 3);
    for (let i = 0; i < hp.count; i++) {
      const x = hp.getX(i), y = hp.getY(i), z = hp.getZ(i);
      const f = 1 + 0.07 * Math.sin(z * 9 + y * 4) * Math.sin(y * 6 + x * 3); // soft gathers
      const sag = Math.max(0, -y) * (1 - z * z) * Math.max(0, 0.4 - x); // lower back droops
      // The ends wrap forward around the neck onto the collarbones.
      hp.setXYZ(i, x * f * 0.085 + z * z * 0.075, y * f * 0.07 - sag * 0.09 - z * z * 0.02, z * f * 0.185);
      hc.fill(0.72 + 0.28 * clamp01(y * 0.8 + 0.6), i * 3, i * 3 + 3);
    }
    hoodGeo.setAttribute('color', new THREE.BufferAttribute(hc, 3));
    hoodGeo.computeVertexNormals();
    this.hood = new THREE.Mesh(hoodGeo, yoke);
    this.hood.castShadow = true;
    this.head = makeHead({ helmet, gaiter, skin, strap });
    this.head.scale.setScalar(0.94);
    // Hood drawcords hanging down the chest.
    for (let i = 0; i < 2; i++) {
      const c = new THREE.Mesh(new THREE.CapsuleGeometry(0.0045, 0.13, 2, 6), cord);
      this.cords.push(c);
      this.root.add(c);
    }
    this.root.add(this.torso.mesh, this.seat, this.hood, this.head);
    // One draw (and one shadow draw) for the whole rider: every part is baked into a vertex-coloured
    // batch each frame; the parts themselves are only used for posing.
    const parts: THREE.Mesh[] = [];
    this.root.traverse((o) => { if (o instanceof THREE.Mesh) parts.push(o); });
    const cloth = fabric({ color: 0xffffff, vertexColors: true, sheen: 0.15, sheenColor: OUTFIT.sheen, repeat: [2, 3], normalScale: 0.5, snow: 0.3, flow: true, side: THREE.DoubleSide });
    this.batch = new MeshBatch(this.root, parts, cloth);
    this.batch.mesh.receiveShadow = false; // casts only: low-sun self-shadow streaks read as dirt on cloth
    // Let the driver's shell enter the bottom of the POV just like a chest-mounted action camera,
    // without drawing the helmet/head that would sit directly in front of the virtual lens.
    const povParts = [this.torso.mesh, ...this.legs.map((leg) => leg.mesh), ...this.sleeves.map((arm) => arm.mesh)];
    for (const mitt of this.mitts) mitt.traverse((part) => { if (part instanceof THREE.Mesh) povParts.push(part); });
    this.povBatch = new MeshBatch(this.root, povParts, cloth);
    this.povBatch.mesh.visible = false;
    this.update(0, this.sm); // valid before the first frame
    if (typeof document !== 'undefined' && !new URLSearchParams(location.search).has('classicRider')) {
      // The clothes are built the way the first-person body is (RiderShell); ?glbRider wears models/rider.glb.
      this.ready = (new URLSearchParams(location.search).has('glbRider')
        ? import('./RiderSkin').then((m) => m.loadRiderSkin())
        : import('./RiderShell').then(async (m) => { const s = new m.RiderShell(); await s.ready; return s; })).then((skin) => this.attachSkin(skin))
        .catch((e) => console.warn('Rider model not loaded, using the built-in body:', e));
    }
  }

  /** Outfit panel and baked shade of every vertex of the clothes, once they are on. */
  get skinPanels(): Pick<ClothesSkin, 'panel' | 'shade'> | null {
    return this.skin;
  }

  /** Swap the lofted jacket, sleeves and pants for the skinned clothes (which bring their own hood); head kit and mitts stay. */
  attachSkin(skin: ClothesSkin): void {
    // The hard kit left (helmet, mitts, gaiter) is dark: without the jacket's warm sheen on it, mitts read black, not grey.
    // (A material of its own, not a clone: that one lost the light the snow throws back at the cloth beside it.)
    const cloth = shadeByRider(fabric({ color: 0xffffff, vertexColors: true, sheen: 0.5, sheenColor: 0x3a3d42, repeat: [2, 3], normalScale: 0.5, snow: 0, flow: true, side: THREE.DoubleSide }));
    for (const b of [this.batch, this.povBatch]) {
      this.root.remove(b.mesh);
      b.mesh.geometry.dispose();
    }
    const body = new Set<THREE.Object3D>([this.torso.mesh, this.seat, this.hood, ...this.cords, ...this.legs.map((l) => l.mesh), ...this.sleeves.map((a) => a.mesh)]);
    const parts: THREE.Mesh[] = [], povParts: THREE.Mesh[] = [];
    this.root.traverse((o) => { if (o instanceof THREE.Mesh && !body.has(o)) parts.push(o); });
    for (const mitt of this.mitts) mitt.traverse((part) => { if (part instanceof THREE.Mesh) povParts.push(part); });
    // What is left is hard kit that only moves as whole pieces.
    this.batch = new MeshBatch(this.root, parts, cloth, true);
    this.povBatch = new MeshBatch(this.root, povParts, cloth, true);
    this.skin = skin;
    if (this.dyed && 'shell' in skin) skin.shell.dye(this.dyed);
    this.root.add(skin.object);
    this.setFirstPersonPartsOnly(this.firstPersonPartsOnly);
    this.update(0, this.sm);
  }

  private dyed: Jacket | null = null;

  /** Another jacket; put on as soon as the clothes are there. */
  dye(jacket: Jacket): void {
    this.dyed = jacket;
    if (this.skin && 'shell' in this.skin) this.skin.shell.dye(jacket);
  }

  /** Let `shadow` draw the rider: the clothes whole, the hard kit with fewer triangles. Once the clothes are on (`ready`). */
  castInto(shadow: RiderShadow): void {
    this.skin?.object.traverse((o) => { if (o instanceof THREE.Mesh) shadow.cast(o); });
    shadow.cast(this.batch.mesh, 0.012);
    shadow.cast(this.povBatch.mesh, 0.012);
  }

  /** Middle of the hips, world. */
  centre(out: THREE.Vector3): THREE.Vector3 { return this.root.localToWorld(out.copy(this.hip)); }

  /** Show the driver's headless jacket, articulated pants, sleeves and mitts in the camera. */
  setFirstPersonPartsOnly(on: boolean): void {
    this.firstPersonPartsOnly = on;
    this.batch.mesh.visible = !on;
    this.povBatch.mesh.visible = on;
  }

  /**
   * Boots go with the feet: a foot out of its binding (super moves) carries its boot off the board;
   * strapped in, each boot sits exactly in its binding. Board space, no allocation.
   */
  placeBoots(board: THREE.Object3D, boots: readonly THREE.Object3D[]): void {
    this.root.updateMatrixWorld(true);
    board.updateMatrixWorld(true);
    for (let i = 0; i < boots.length && i < 2; i++) {
      const boot = boots[i]!;
      board.worldToLocal(this.root.localToWorld(this.v.copy(this.feet[i]!)));
      // Out of the binding the boot turns with the shin, about the ankle: its shaft runs up toward the knee.
      board.worldToLocal(this.root.localToWorld(this.bootUp.copy(this.knees[i]!))).sub(this.v).normalize();
      placeBoot(boot, i, this.v, this.bootUp, this.outs[i]!);
    }
  }

  /** Head pose relative to the snowboard, shared by the body and first-person camera. */
  getEyePose(position: THREE.Vector3, quaternion: THREE.Quaternion): void {
    this.root.updateMatrixWorld(true);
    this.head.getWorldPosition(position);
    this.head.getWorldQuaternion(quaternion);
    position.add(this.v.set(0, 0, 0.07).applyQuaternion(quaternion));
  }

  /**
   * Keeps the jacket outside the body in every pose: any shell vertex below the chest that falls
   * inside a thigh (a capsule from hip joint to just past the knee) or the seat is pushed back out
   * to the cloth's standoff distance, so pants can never show through.
   */
  private readonly clearLegs = (pos: Float32Array, k: number, u: number): void => {
    if (u > 0.5) return;
    let px = pos[k]!, py = pos[k + 1]!, pz = pos[k + 2]!;
    for (let i = 0; i < 3; i++) {
      let cx: number, cy: number, cz: number, R: number;
      if (i < 2) {
        const a = this.hipJs[i]!, b = this.knees[i]!;
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        const s = Math.max(0, Math.min(1.12, ((px - a.x) * dx + (py - a.y) * dy + (pz - a.z) * dz) / (dx * dx + dy * dy + dz * dz || 1)));
        cx = a.x + dx * s; cy = a.y + dy * s; cz = a.z + dz * s;
        R = 0.15;
      } else {
        cx = this.seatC.x; cy = this.seatC.y; cz = this.seatC.z;
        R = 0.2;
      }
      const ex = px - cx, ey = py - cy, ez = pz - cz;
      const d = Math.hypot(ex, ey, ez);
      if (d < R && d > 1e-5) {
        const f = R / d;
        px = cx + ex * f; py = cy + ey * f; pz = cz + ez * f;
      }
    }
    pos[k] = px; pos[k + 1] = py; pos[k + 2] = pz;
  };

  /**
   * Grab tweak: turn and shift the drawn board against the rider (boned legs, a method kicked up
   * behind the back). The body stays where the physics has it; only the board moves under it.
   * Call after the board has been placed for the frame.
   */
  tweakBoard(board: THREE.Object3D): void {
    if (this.tweaked) {
      board.position.add(this.v.copy(this.boardO).applyQuaternion(board.quaternion));
      board.quaternion.multiply(this.boardQ);
    }
    // Board-off: the board comes up off the feet into the hands, held high overhead, tipped a little
    // toward the camera so its base shows.
    const up = this.boardUp;
    if (up > 0) {
      board.position.add(this.v.copy(BOARD_UP).multiplyScalar(up).applyQuaternion(board.quaternion));
      board.quaternion.multiply(this.boardUpQ.setFromAxisAngle(Z_AXIS, 0.35 * up));
    }
  }
  /** Stunts: the whole body in the frame the board has before `stuntBoard` moves it. */
  private readonly stunt = new StuntPose();
  private stuntRoot = false;

  /** The drawn board of a stunt, in the hands or on its way there. Call after `update`: hands and board are then of the same frame. */
  stuntBoard(board: THREE.Object3D): void {
    if (this.stunt.w <= 0) return;
    board.position.add(this.v.copy(this.stunt.boardP).applyQuaternion(board.quaternion));
    board.quaternion.multiply(this.stunt.boardQ);
  }

  /** 0..1 board up in the hands (board-off), as last posed. */
  private boardUp = 0;
  /** Superman: 0..1 laid out flat, whether the root is still turned, and its inverse turn. */
  private fly = 0;
  private flown = false;
  /** Superman: seconds laid out, for the pull-out and the floating legs. */
  private flyT = 0;
  private readonly archQ = new THREE.Quaternion();
  private readonly flyPivot = new THREE.Vector3();
  private lifted = false;
  private readonly rootInv = new THREE.Quaternion();
  private readonly boardUpQ = new THREE.Quaternion();
  /** Super-move stages, 0..1 along one timeline: hands down to the bindings (0-0.3), unstrap and grab
   *  (0.3-0.45), extend (0.45-1). Played back the same way, reeled in before the snow. */
  private supS = 0;
  private readonly supFeet: [number, number] = [0, 0];
  private supBoard = 0;
  /** Staged values the body reads in place of the raw input (set each update). */
  private readonly feetS: [number, number] = [0, 0];
  private boardS = 0;
  private reachB = 0;

  /** The input only starts or stops a super move; the body plays it as staged key poses timed to the air:
   *  reach to the bindings, unstrap and take hold, extend; then pull in, feet back, strap, hands off. */
  private stageSuper(dt: number, pose: RiderPose): void {
    const f0 = pose.feetOut?.[0] ?? 0, f1 = pose.feetOut?.[1] ?? 0, bo = pose.boardOff ?? 0;
    const want = Math.max(f0, f1, bo);
    if (want > 0.02) { this.supFeet[0] = Math.max(this.supFeet[0], f0); this.supFeet[1] = Math.max(this.supFeet[1], f1); this.supBoard = Math.max(this.supBoard, bo); }
    const left = pose.air ? pose.landIn ?? 1 : 0;
    // Each half of the move takes a share of the air, so a short hop plays the same stages compressed.
    const half = Math.max(0.12, Math.min(0.45, left * 0.38));
    const reelIn = this.supS * half * 1.05 + 0.06; // time needed to get back strapped in
    const goOut = want > 0.02 && left > reelIn && !pose.crash;
    if (dt === 0) this.supS = goOut ? 1 : 0;
    else if (goOut) this.supS = Math.min(1, this.supS + dt / Math.max(0.12, Math.min(0.45, left * 0.42)));
    else this.supS = Math.max(0, this.supS - dt / (pose.air ? Math.min(half, Math.max(0.08, left - 0.04)) : 0.12));
    if (this.supS <= 0) { this.supFeet[0] = this.supFeet[1] = 0; this.supBoard = 0; }
    const k = smooth01((this.supS - 0.38) / 0.62);
    this.feetS[0] = this.supFeet[0] * k; this.feetS[1] = this.supFeet[1] * k; this.boardS = this.supBoard * k;
    // Hands down at the bindings: in for the first stage, handed over to the move's own hold after.
    this.reachB = smooth01(this.supS / 0.3) * (1 - smooth01((this.supS - 0.42) / 0.3));
  }

  /** A quick compression bob (drop-in, edge save). */
  kick(strength = 0.6): void {
    this.kickC = Math.max(this.kickC, strength);
  }

  /** Knocked off balance without falling: arms fly out and the body rocks while it recovers. */
  stumble(strength: number): void {
    this.stumbleC = Math.max(this.stumbleC, Math.min(1, strength));
  }

  /** Touchdown: the knees soak the impact (springing back with a little rebound), arms come up to balance. */
  land(impactSpeed: number): void {
    this.landC = Math.max(this.landC, Math.min(1, 0.25 + impactSpeed / 9));
  }

  /** Pose the rider. dt in seconds; pose is the raw intent, smoothed here so the body has weight. */
  update(dt: number, pose: RiderPose): void {
    // (the stunt puts the body's own frame back at the end; everything before it is worked out on the board)
    if (this.stuntRoot) { this.root.position.set(0, 0, 0); this.root.quaternion.identity(); this.stuntRoot = false; }
    this.stageSuper(dt, pose);
    // Eased here as well, so the board travels up into the hands however the input steps.
    this.boardUp = dt === 0 ? this.boardS : this.boardUp + Math.max(-dt * 2, Math.min(dt * 2, this.boardS - this.boardUp));
    // Superman: the whole body lies out flat behind the board, hands on its nose, eased in and out.
    const fly = pose.superLook === 'Superman' ? smooth01(Math.min(this.feetS[0], this.feetS[1])) : 0;
    this.fly = fly;
    if (fly > 0 || this.flown) {
      this.root.quaternion.identity().slerp(SUPERMAN_Q, fly);
      // (hips from where they stand to over the tail half of the board)
      this.v.set(0, 0.9, 0).applyQuaternion(this.root.quaternion);
      this.root.position.set(0, 0.9, 0).lerp(SUPERMAN_HIP, fly).sub(this.v);
      // Not a plank: the body pulls out long with a whip past flat, then floats. The legs ride up
      // behind the board and the body rocks slowly about the hands, the way a motocross rider
      // hangs off the bars.
      this.flyT = fly > 0 ? this.flyT + dt : 0;
      const t = this.flyT;
      const arch = fly * (0.07 + 0.08 * Math.sin(Math.min(t / 0.55, 1) * Math.PI) + 0.04 * Math.sin(t * 2.3));
      this.archQ.setFromAxisAngle(X_AXIS, -arch);
      this.flyPivot.set(0, 0.1, -0.5); // about the hands on the nose
      this.root.position.sub(this.flyPivot).applyQuaternion(this.archQ).add(this.flyPivot);
      this.root.quaternion.premultiply(this.archQ);
      this.archQ.setFromAxisAngle(Z_AXIS, fly * 0.08 * Math.sin(t * 1.6 + 0.8));
      this.root.position.applyQuaternion(this.archQ);
      this.root.quaternion.premultiply(this.archQ);
      this.rootInv.copy(this.root.quaternion).invert();
      this.flown = fly > 0;
    } else if (this.boardUp > 0 || this.lifted) {
      // Board-off: tweakBoard lifts the drawn board (and the body hanging from it) overhead; the
      // body is set back down where it was, so only the board goes up into the hands.
      const up = this.boardUp;
      this.root.quaternion.setFromAxisAngle(Z_AXIS, -0.35 * up);
      this.root.position.copy(BOARD_UP).multiplyScalar(-up).applyQuaternion(this.root.quaternion);
      this.lifted = up > 0;
    }
    const k = Math.min(1, dt * 10);
    const sm = this.sm;
    sm.edge += (pose.edge - sm.edge) * k;
    sm.foreAft += (pose.foreAft - sm.foreAft) * k;
    sm.compression += (pose.compression - sm.compression) * k;
    sm.windup += (pose.windup - sm.windup) * k;
    // The knees come up first and the hand follows; on the way out the hand lets go before the body opens.
    // A steady ramp shaped by smooth01 below: the body eases into the grab and out of it, it never
    // starts at full speed the way an exponential chase does (that first frame was a pop).
    sm.grab = dt === 0 ? pose.grab : sm.grab + Math.max(-dt / 0.26, Math.min(dt / 0.24, pose.grab - sm.grab));
    const snapNow = dt === 0;
    // A far reach (a crail across the body, a nose grab) takes the hand a little longer than an indy at the toes.
    const sp = (GRABS[this.grabKind] ?? GRABS.Mute!).spot;
    this.reachLen = 0.85 + 0.6 * Math.hypot(sp[0], sp[2]);
    const swapping = !!pose.grabKind && pose.grabKind !== this.grabKind && this.grabKind !== '';
    this.reachS = clamp01(this.reachS + (snapNow ? pose.grab * 2 - 1 : pose.grab > 0.5 && !swapping ? dt / (REACH * this.reachLen) : -dt / LET_GO));
    this.heldT = this.reachS === 1 ? this.heldT + dt : 0;
    this.airBlend += ((pose.air ? 1 : 0) - this.airBlend) * Math.min(1, dt * 6);
    this.speed += ((pose.speed ?? 0) - this.speed) * Math.min(1, dt * 3);
    // Wobble rises fast (the save is a reflex) and settles slowly.
    const wTarget = pose.wobble ?? 0;
    this.wobble += (wTarget - this.wobble) * Math.min(1, dt * (wTarget > this.wobble ? 14 : 3));
    this.stumbleC = Math.max(0, this.stumbleC - dt * 1.4);
    // Crash: flail hard while tumbling, then go limp and stay down.
    const cr = pose.crash ?? null;
    this.crashS += ((cr ? 1 : 0) - this.crashS) * Math.min(1, dt * (cr ? 5 : 3));
    const crash = this.crashS;
    const flail = cr ? cr.strength * Math.exp(-cr.time * 1.6) * (cr.settled ? 0.3 : 1) : 0;
    const body = cr ? null : pose.body ?? null;
    this.bodyC += ((body ? clamp01((1 - body.height) / 0.35) : 0) - this.bodyC) * Math.min(1, dt * 18);
    this.time += dt;

    // Cloth inertia: damped springs kicked by changes in lean so the long hem lags, swings, settles.
    const idt = dt > 1e-4 ? 1 / dt : 0;
    const dEdge = (sm.edge - this.prevEdge) * idt, dFA = (sm.foreAft - this.prevFA) * idt;
    this.prevEdge = sm.edge; this.prevFA = sm.foreAft;
    const K = 70, D = 7;
    this.swayVX += (-K * this.swayX - D * this.swayVX - dEdge * 5) * dt;
    this.swayVZ += (-K * this.swayZ - D * this.swayVZ + dFA * 5) * dt;
    this.swayX = Math.max(-0.6, Math.min(0.6, this.swayX + this.swayVX * dt));
    this.swayZ = Math.max(-0.6, Math.min(0.6, this.swayZ + this.swayVZ * dt));

    this.holdBlend += ((pose.holding ? 1 : 0) - this.holdBlend) * Math.min(1, dt * 4);
    this.sinkS += ((pose.sink ?? 0) - this.sinkS) * Math.min(1, dt * 4);
    this.lookSwitch += ((pose.switchStance ? 1 : 0) - this.lookSwitch) * Math.min(1, dt * 5);
    this.kickC = Math.max(0, this.kickC - dt * 2.5);
    this.landC = Math.max(0, this.landC - dt * 2.4);
    // Off the lip the legs shoot straight and the arms fly up, then the knees come up for the flight.
    if (pose.air && !this.wasAir && dt > 0) { this.popC = 1; this.spinPeak = 0; }
    // Down again: the board has stopped turning, the shoulders and arms have not quite.
    if (!pose.air && this.wasAir && dt > 0) this.unwindC = Math.max(-1, Math.min(1, this.spinPeak / 6));
    this.unwindC *= Math.exp(-dt * 3.5);
    if (pose.air && Math.abs(pose.spinRate ?? 0) > Math.abs(this.spinPeak)) this.spinPeak = pose.spinRate ?? 0;
    // With the snow coming up a spinning rider finds the landing with the eyes and opens up: arms out, legs reaching.
    const spotT = pose.air && Math.abs(this.spinPeak) > 2 ? smooth01((0.55 - (pose.landIn ?? 1)) / 0.35) : 0;
    this.spotS += (spotT - this.spotS) * (dt === 0 ? 1 : Math.min(1, dt * (pose.air ? 9 : 5)));
    this.wasAir = pose.air;
    this.popC = pose.air ? Math.max(0, this.popC - dt * 2) : 0;
    // Changing grab mid-air: the hand lets go of the old spot and reaches for the new one, never jumps there.
    if (pose.grabKind && pose.grabKind !== this.grabKind && (this.reachS < 0.08 || snapNow || this.grabKind === '')) this.grabKind = pose.grabKind;

    // Style layers, each eased so the body flows from one shape into the next instead of snapping.
    const sk = Math.min(1, dt * 6);
    const air = this.airBlend, ground = 1 - air, g = smooth01(sm.grab);
    const fa = pose.flipAngle ?? 0;
    const fr = dt > 1e-4 && pose.air ? (fa - this.flipPrev) / dt : 0;
    this.flipPrev = fa;
    this.flipRate += (fr - this.flipRate) * sk;
    this.spinS += ((pose.air ? pose.spinRate ?? 0 : 0) - this.spinS) * sk;
    const edgeA = pose.edgeAngle ?? sm.edge * 0.9;
    const onRail = !!pose.rail;
    // Deep, fast carve: the trailing hand drags on the snow.
    const dragT = pose.air || onRail ? 0 : smooth01((Math.abs(edgeA) - 0.55) / 0.3) * smooth01((this.speed - 5) / 5) * (1 - g) * (edgeA < 0 ? 0.4 : 1); // heelside the hand only trails low behind the hip
    // Signed by the edge: the hand comes up off one side before it goes down on the other.
    this.dragS += (dragT * Math.sign(edgeA) - this.dragS) * Math.min(1, dt * 4);
    // Hard fore-aft lean on a flat base presses the board: nose or tail stays down, the other end lifts.
    const pressT = pose.air || pose.rail === 'boardslide' || pose.holding ? 0
      : Math.sign(pose.foreAft) * smooth01((Math.abs(pose.foreAft) - 0.55) / 0.35) * (1 - smooth01(Math.abs(pose.edge) / 0.45)) * (1 - 0.5 * this.sinkS);
    this.pressS += (pressT - this.pressS) * sk;
    this.press = this.pressS * 0.26;
    this.railS += ((onRail ? 1 : 0) - this.railS) * Math.min(1, dt * 10);
    this.slideS += ((pose.rail === 'boardslide' ? pose.railDir || 1 : 0) - this.slideS) * Math.min(1, dt * 10);
    this.railLeanS += ((pose.railLean ?? 0) - this.railLeanS) * Math.min(1, dt * 12);
    // Standing around (start hold, or barely moving): relaxed, weight on the back leg, breathing, looking about.
    const idleT = pose.air || onRail ? 0 : Math.max(pose.holding ? 1 : 0, 1 - smooth01((this.speed - 0.4) / 2.5));
    this.idleS += (idleT - this.idleS) * Math.min(1, dt * 3);
    const idle = this.idleS, drag = Math.abs(this.dragS), dragSide = Math.sign(this.dragS), press = this.pressS, railW = this.railS, slide = this.slideS, hold = this.holdBlend;
    const opened = this.spotS * (1 - g) * (1 - crash), unwind = this.unwindC * ground * (1 - crash);
    // Shoulders and eyes lead the spin, thrown hardest off the lip; opening for the landing they hold back and let the board come round.
    const lead = Math.max(-1, Math.min(1, this.spinS / 6)) * air * (1 + 0.5 * smooth01(this.popC) - 1.7 * opened);
    // A real spin is pulled in tight: arms wrapped to the body, knees up. Spread wide it turns like a statue on a turntable.
    // The rider styles it: laid out long with the arms wide, or pulled in tight. Eased, so the body opens and folds, never snaps.
    this.styleS += (Math.max(-1, Math.min(1, pose.air ? pose.airStyle ?? 0 : 0)) - this.styleS) * (dt === 0 ? 1 : Math.min(1, Math.min(dt, 1 / 30) * 7));
    const free = air * (1 - g) * (1 - crash), long = Math.max(0, -this.styleS) * free, tight = Math.max(0, this.styleS) * free;
    const spinD = Math.sign(this.spinS) || 1;
    const spinF = Math.max(smooth01((Math.abs(this.spinS) - 2) / 4) * free * (1 - long), tight) * (1 - opened);
    const flipping = smooth01((Math.abs(this.flipRate) - 1) / 2) * air;
    const tuck = flipping * smooth01((sm.compression - 0.2) / 0.5); // knees to chest
    const layout = Math.max((flipping - tuck) * (1 - tight), long); // stretched out, arms wide
    const cork = flipping * smooth01((Math.abs(this.spinS) - 1.5) / 2.5); // off axis: lead shoulder drops
    const shifty = sm.windup * air * (1 - g * 0.5); // hips and board twisted against the shoulders
    const style = GRABS[this.grabKind] ?? GRABS.Mute!;
    const spot = style.spot;
    // The chest shape of a grab eases from one grab's to the next instead of switching with the name.
    const ck = dt === 0 ? 1 : Math.min(1, dt * 7);
    this.stLean += (style.lean - this.stLean) * ck; this.stYaw += (style.yaw - this.stYaw) * ck; this.stRoll += (style.roll - this.stRoll) * ck;
    const heelGrab = spot[0] < -0.05 ? 1 : 0;
    // The tweak comes on once the hand has the board: reach, grab, then bone it out, and deeper the
    // longer it is held. A light spring lets it snap out and settle. Wind-up twists the board further.
    const sdt = Math.min(dt, 1 / 30), snap = dt === 0;
    const reach = smooth01(this.reachS);
    // Touching down with a grab still on, the tweak goes out over a few frames as the board slaps flat,
    // not in one: base meets snow, then the body follows.
    this.twAir = pose.air ? air : Math.max(0, this.twAir - dt * 8);
    const tw = smooth01((this.reachS - 0.6) / 0.4) * this.twAir * (1 - crash) * (1 - this.fly) * (1 - smooth01(this.boardUp)) * (0.84 + 0.16 * smooth01(this.heldT / 0.8));
    const whip = pose.air ? 9 : 16; // touching down, the board is back under the feet at once
    const sway = 0.025 * Math.sin(this.time * 3.3) * tw;
    spring3(this.twX, this.twV, style.tweak[0] * tw + sway, style.tweak[1] * tw, (style.tweak[2] + sm.windup * 0.3) * tw - sway, whip, 0.62, sdt, snap);
    // Leaning picks the grab, and the lean rolls the board in the air. Holding the grab, the body
    // comes most of the way back upright over it, so a method is laid out, not lying down.
    const unroll = (pose.edgeAngle ?? 0) * 0.75 * tw;
    this.unrollS += (unroll - this.unrollS) * (snap ? 1 : Math.min(1, dt * 8));

    // Powder: sit back on the tail with knees up. Holding: sunk into the heels, chest up.
    sm.foreAft -= this.sinkS * 0.5 * k;
    // Riding like a pro, set against photos: knees never locked, lower the faster it goes, sinking deep into
    // each carve and coming up through the edge change. Heelside sits back as if onto a chair; toeside drives the
    // knees down at the snow. The legs do the work, the upper body stays quiet.
    const moving = ground * (1 - idle) * (1 - railW) * (1 - crash);
    const carve = smooth01(Math.abs(edgeA) / 0.85) * moving;
    const heelC = edgeA < 0 ? carve : 0, toeC = carve - heelC;
    const pop = smooth01(this.popC * 1.6) * (1 - g) * (1 - crash);
    // Legs loaded for a pop, or soaking up a landing: folded over the knees, hands low in front.
    const load = Math.max(sm.compression, this.landC) * ground * (1 - idle) * (1 - crash);
    const powder = this.sinkS * moving;
    const crouch = clamp01(0.14 - idle * 0.02 + moving * smooth01(this.speed / 11) * 0.14 * (1 - carve * 0.55) + heelC * 0.2 + toeC * 0.3 + air * 0.08 + spinF * 0.2 + tight * 0.14 - opened * 0.08 - pop * 0.4 + smooth01(this.speed / 22) * 0.05 * ground + Math.max(sm.compression, this.bodyC * 0.6) * 0.5 + this.stumbleC * 0.2 + air * 0.2 + g * 0.75 + this.sinkS * 0.3 + hold * 0.22
      + this.kickC * 0.5 + this.landC * 0.4 + drag * 0.1 + Math.abs(press) * 0.2 + railW * 0.3
      - layout * 0.4);
    const hipY = ANKLE_Y + (THIGH + SHIN) * (0.96 - crouch * 0.5);
    // Suspension (drawn only, physics untouched): the centre of mass follows the board's height through a
    // soft, well-damped spring. Rising into a bump or stopping hard on a landing, the board comes up under
    // the body and the legs fold; dropping off a roller they reach. Big hits fold deep, small ones barely.
    const par = this.root.parent;
    if (par && dt > 0) {
      const by = par.getWorldPosition(this.boardW).y;
      if (!(Math.abs(by - this.boardY) < 1) || crash > 0.5 || pose.walk) { this.comY = by; this.comV = 0; this.boardVS = 0; }
      // In the air the body flies with the board; touching down it carries that fall speed into the legs.
      else if (pose.air) { this.comV = Math.max(-12, Math.min(12, (by - this.boardY) / dt)); this.comY = by; this.boardVS = this.comV; }
      else {
        const wn = 2 * Math.PI * 1.8, zeta = 0.8;
        // Damped against the board's own vertical speed, so riding down a steady slope there is no lag at all:
        // only changes in the board's height (bumps, landings, rollers) reach the legs.
        const bv = (by - this.boardY) / dt;
        // (the board's speed averaged over a quarter second: a slope's steady fall, not a bump's kick)
        this.boardVS += (bv - this.boardVS) * Math.min(1, sdt * 4);
        this.comY += this.comV * sdt;
        this.comV += (wn * wn * (by - this.comY) + 2 * zeta * wn * (this.boardVS - this.comV)) * sdt;
      }
      this.boardY = by;
    }
    const absorbT = (this.boardY === this.boardY ? Math.max(-0.26, Math.min(0.06, this.comY - this.boardY)) : 0) * ground * (1 - crash) * (1 - idle * 0.5);
    this.absorbY += (absorbT - this.absorbY) * (snap ? 1 : Math.min(1, dt * 25));
    const soak = Math.max(0, -this.absorbY) / 0.26; // 0..1, how deep the legs are folded by the terrain
    const w = Math.min(1, this.wobble * (1 - crash) + this.stumbleC * 0.8 + flail), wt = this.time;
    const tip = body ? Math.max(-0.6, Math.min(0.6, body.tip)) : 0;
    const rock = w * (Math.sin(wt * 9.5) * 0.7 + Math.sin(wt * 15.3) * 0.3);
    const breathe = Math.sin(wt * 1.6) * idle;
    // Hips: lower with crouch, over the working edge, back over the heels in the hold, toward a pressed end.
    let hx = -soak * 0.04 + long * 0.07 + sm.edge * 0.14 + tip * 0.3 - crouch * 0.07 + rock * 0.05 + drag * dragSide * 0.07 + toeC * 0.07
      - hold * 0.06 + this.railLeanS * 0.3 * railW * (1 - Math.abs(slide));
    let hy = Math.max(ANKLE_Y + (THIGH + SHIN) * 0.5, hipY + this.absorbY) - w * 0.04 - g * air * 0.08 + breathe * 0.006;
    let hz = -(body ? body.fore * 0.5 : sm.foreAft * 0.12) * (1 - g) - press * 0.08 + idle * 0.045 + powder * 0.1 + this.railLeanS * 0.3 * railW * Math.abs(slide);
    // The core sits where the centre of mass really is. Physics gives its lean from the slope normal;
    // the board (and this frame) is tilted by the edge angle, so relative to the board the hips sit at
    // the difference. The spine then counter-leans over the edge (angulation) instead of tipping in.
    // Straight up, seen from the board.
    this.sky.set(0, 1, 0).applyQuaternion(this.root.getWorldQuaternion(this.wq).invert());
    const slope = Math.max(-0.8, Math.min(0.8, Math.atan2(this.sky.x, Math.max(0.2, this.sky.y)) + edgeA)); // the hill's own tilt, + = toes uphill
    const coreLean = body && body.lean !== undefined && !pose.air && !onRail ? easeLean(body.lean, -slope) : null;
    let angulate = 0;
    if (coreLean !== null) {
      const rel = Math.max(-0.65, Math.min(0.65, coreLean - edgeA));
      hx += Math.sin(rel) * hipY - sm.edge * 0.14 - drag * dragSide * 0.07;
      hy -= hipY * (1 - Math.cos(rel));
      // On a steep face the legs lean far out with the board; the spine keeps coming back toward
      // upright over them, chest up, instead of lying flat over the drop.
      angulate = Math.max(-0.6, Math.min(0.6, coreLean * 0.55 - edgeA + slope * (edgeA < 0 ? 0.6 : 0.6 - 0.5 * toeC) * moving)) - drag * dragSide * 0.3;
    }
    // Down in the snow: thrown toe-side the rider ends on knees and forearms, heel-side sitting back on the hands.
    const toeFall = cr ? (cr.throwToe >= 0 ? 1 : 0) : this.crashToe;
    this.crashToe = toeFall;
    const tumbleR = cr && !cr.settled ? Math.sin(cr.tumble) : 0;
    if (crash > 0.001) {
      const nz = cr ? -cr.throwNose * 0.12 : 0;
      hx += ((toeFall ? 0.3 : -0.42) - hx) * crash;
      hy += ((toeFall ? 0.44 : 0.21) + Math.abs(tumbleR) * 0.08 - hy) * crash;
      hz += (nz - hz) * crash;
    }
    // Second-order springs give the body weight: it dips into a landing and rebounds, swings into a carve.
    spring3(this.hipX, this.hipV, hx, hy, hz, 13, 0.7, sdt, snap);
    this.hip.set(this.hipX[0]!, this.hipX[1]!, this.hipX[2]!);
    const rag = cr ? pose.rag ?? null : null;
    if (rag) this.hip.lerp(rag.hip, crash);
    const walk = pose.walk;
    if (walk) {
      // Walking: hips over the feet, a little forward and lower the faster it goes, bobbing twice a stride,
      // down into the snow with the boots, and a sprint leans the body into it.
      const a = Math.min(1, walk.amount), run = clamp01(walk.amount - 1);
      const low = Math.min(walk.footY[0], walk.footY[1]);
      this.hip.set(0.03 + 0.06 * a + 0.12 * run, ANKLE_Y + (THIGH + SHIN) * (0.95 - 0.04 * a - 0.06 * run) - walk.sink + low * 0.8 - Math.abs(Math.cos(walk.phase)) * (0.025 + 0.03 * run) * a, 0);
    }
    const sit = pose.sit ?? 0;
    if (sit > 0) this.hip.lerp(this.v.set(-0.4, ANKLE_Y + SHIN * 1.02, 0), sit);
    if (pose.drive) this.driven = pose.drive;
    const drives = (this.driveS += ((pose.drive ? 1 : 0) - this.driveS) * (snap ? 1 : Math.min(1, dt * 14))), drive = drives > 0.01 ? this.driven : null; // (got off: eased back out of it)
    if (drive) {
      // Half standing over the seat, knees soft: they take the bumps, the hips go into the turn, back under the gas and against the brake.
      this.driveTurn += (drive.steer - this.driveTurn) * (snap ? 1 : Math.min(1, dt * 12));
      this.driveLean += (drive.lean - this.driveLean) * (snap ? 1 : Math.min(1, dt * 7));
      this.drivePush += (drive.push - this.drivePush) * (snap ? 1 : Math.min(1, dt * 4));
      this.hip.lerp(this.v.set(-0.13 - 0.05 * this.drivePush, 0.74 + this.absorbY * 0.8 - 0.05 * Math.abs(this.driveLean), -0.34 * this.driveLean), drives);
    }
    const track = pose.track;
    if (track?.hip) {
      // Mirror the tracked hips (clamped so the IK legs can still reach the bindings).
      this.hip.x += (Math.max(-0.3, Math.min(0.3, track.hip.x)) - this.hip.x) * 0.8;
      this.hip.y += (Math.max(0.55, Math.min(1.08, track.hip.y)) - this.hip.y) * 0.8;
      this.hip.z += (Math.max(-0.25, Math.min(0.25, track.hip.z)) - this.hip.z) * 0.8;
    }
    // The hips steer: they turn into the carve ahead of the board (the intent leads the edge).
    const steer = sm.edge * moving;
    // The board can whip round in an instant; a body has weight. Hips, chest and head take up the
    // turn one after the other instead of swinging round with the board as one stiff piece.
    this.v.set(0, 0, -1).applyQuaternion(this.wq.invert()); // wq held the inverse: back to the world heading
    const yawNow = Math.atan2(-this.v.x, -this.v.z);
    let dYaw = this.lastYaw === null || snap ? 0 : yawNow - this.lastYaw;
    dYaw -= Math.round(dYaw / (Math.PI * 2)) * Math.PI * 2;
    this.lastYaw = yawNow;
    if (Math.abs(dYaw) > 0.6 || snap) { dYaw = 0; this.yawLag = 0; this.headLag = 0; } // set down somewhere else
    this.yawLag = Math.max(-0.6, Math.min(0.6, (this.yawLag + dYaw * ground * (1 - crash)) * Math.exp(-sdt * 5)));
    // The head is the quietest part: the eyes hold the line while the board comes round under them.
    this.headLag = Math.max(-0.8, Math.min(0.8, (this.headLag + dYaw * ground * (1 - crash)) * Math.exp(-sdt * 3)));
    const lag = this.yawLag * (1 - g) * (1 - railW);
    const pelvisYaw = 0.3 - sm.windup * 0.25 - shifty * 0.35 - steer * 0.1 - lag * 0.35 + lead * 0.2; // the turn runs up the body: hips, then chest, then head
    this.e.set(sm.edge * 0.2, pelvisYaw, -0.06 - crouch * 0.2, 'YXZ');
    if (sit > 0) this.e.set(0, 0.12 * sit, 0.12 * sit, 'YXZ');
    this.pelvisQ.setFromEuler(this.e);
    if (rag) this.pelvisQ.slerp(rag.pelvisQ, crash);
    if (drive) { this.e.set(-this.driveLean * 0.5, this.driveTurn * 0.08, -0.35, 'YXZ'); this.pelvisQ.slerp(this.foldQ.setFromEuler(this.e), drives); }
    // Everything above was worked out against the untweaked board; the drawn board has moved under
    // the body, so carry the hips into its frame. The pelvis goes halfway with the legs.
    this.e.set(this.twX[0]!, this.twX[2]!, this.twX[1]!, 'YXZ');
    this.tweakQ.setFromEuler(this.e);
    this.tweakInv.copy(this.tweakQ).invert();
    this.seatC.copy(this.hip); // where the body is; from here on this.hip is in the board's frame
    this.seatC.y -= TWEAK_PIVOT;
    this.v.copy(this.seatC).applyQuaternion(this.tweakInv);
    this.v.y += TWEAK_PIVOT;
    const hp = style.hip;
    spring3(this.boneX, this.boneV, (hp[0] - this.v.x) * tw, (ANKLE_Y + (hp[1] - ANKLE_Y) * LEG_S - this.v.y) * tw, (hp[2] - this.v.z) * tw, whip, 0.75, sdt, snap);
    this.tweaked = Math.abs(this.twX[0]!) + Math.abs(this.twX[1]!) + Math.abs(this.twX[2]!) + Math.abs(this.boneX[0]!) + Math.abs(this.boneX[1]!) + Math.abs(this.boneX[2]!) + Math.abs(this.unrollS) > 1e-4;
    if (this.tweaked) {
      this.v.x += this.boneX[0]!; this.v.y += this.boneX[1]!; this.v.z += this.boneX[2]!;
      // The board hangs from the hips: it goes where the hips end up at their place over it.
      this.boardO.copy(this.v).applyQuaternion(this.tweakQ).negate().add(this.seatC);
      this.hip.copy(this.v);
      this.halfInv.identity().slerp(this.tweakInv, 0.5);
      this.pelvisQ.premultiply(this.halfInv);
      // What the rig does to the board: stand the body up about the pivot, then the tweak.
      this.unrollQ.setFromAxisAngle(Z_AXIS, this.unrollS);
      this.boardQ.multiplyQuaternions(this.unrollQ, this.tweakQ);
      this.boardO.applyQuaternion(this.unrollQ);
      this.boardO.y += TWEAK_PIVOT;
    }
    const stunt = this.stunt;
    stunt.update(dt, pose.crash ? null : pose.stunt, this.sky, pose.railLean ?? 0, pose.air);
    const sw3 = stunt.w;
    if (sw3 > 0) {
      this.hip.lerp(stunt.hip, sw3);
      this.pelvisQ.slerp(stunt.pelvisQ, sw3);
      if (stunt.thump) this.landC = 1;
      // What the ordinary body had left over of a jump fades out underneath instead of coming back later.
      for (let i = 0; i < 2; i++) { settleOut(this.handIn[i]!, dt); settleOut(this.kneeIn[i]!, dt); settleOut(this.elbowIn[i]!, dt); settleOut(this.footIn[i]!, dt); }
    }
    this.seat.position.set(0.015, -0.02, 0).applyQuaternion(this.pelvisQ).add(this.hip);
    this.seat.quaternion.copy(this.pelvisQ);
    this.seatC.copy(this.seat.position);

    // Legs: baggy tubes from inside the seat through hip, knee and ankle to a cuff stacked on the boot.
    for (let i = 0; i < 2; i++) {
      const sgn = i === 0 ? -1 : 1; // 0 = front (nose) leg
      // Knees track out over the toes, a little apart, and the front knee drives into the turn.
      this.hint.set(1, 0.25, sgn * (0.22 + carve * 0.1) - steer * 0.12);
      if (this.tweaked) this.hint.applyQuaternion(this.tweakInv);
      this.hipJ.set(0, 0, sgn * 0.1).applyQuaternion(this.pelvisQ).add(this.hip);
      this.foot.set(ANKLE_X, ANKLE_Y, sgn * FOOT_Z);
      if (walk) {
        // A step: the foot swings forward lifted and comes down on the slope under it, then pushes back flat.
        const a = Math.min(1, walk.amount), run = clamp01(walk.amount - 1), ph = walk.phase + i * Math.PI;
        this.foot.set(ANKLE_X + Math.sin(ph) * (0.26 + 0.2 * run) * a, ANKLE_Y + walk.footY[i]! - walk.sink + Math.max(0, Math.cos(ph)) * (0.1 + 0.12 * run + walk.sink * 0.5) * a, sgn * 0.12);
      }
      if (drive) {
        // On the running boards, the inner knee out into the turn.
        this.foot.lerp(this.v.set(ANKLE_X, ANKLE_Y, sgn * 0.335), drives);
        this.hint.lerp(this.v.set(1, 0.1, sgn * 0.42 - this.driveLean * 0.8), drives);
      }
      // Super moves: a foot out of its binding is a shape, not a dangle. The free leg is boned out
      // nearly straight along a styled line from the hip (SUPER_LEGS), eased in and out, so it reads
      // from the chase camera: back foot off = that leg stretched long out in front; front foot off =
      // kicked out past the nose; both off = a wide split over the board; board-off = both legs long
      // under the body. The knee then points up, not out.
      const out = Math.max(this.feetS[i]!, this.boardS);
      this.outs[i] = out;
      const kick = smooth01(out);
      if (kick > 0) {
        const look = pose.superLook ?? '';
        const set = look === 'Board-off' || this.supBoard > 0.5 ? SUPER_LEGS.boardOff
          : look === 'Superman' ? SUPER_LEGS.superman
          : look === 'No-foot' ? SUPER_LEGS.split
          : look === 'Can-can' ? SUPER_LEGS.canCan
          : pose.grab > 0.5 ? SUPER_LEGS.oneBone : SUPER_LEGS.one;
        const d = set[i]!;
        this.v.set(d[0], d[1], d[2]).normalize();
        let reachL = 0.97;
        if (this.fly > 0.01) {
          // Superman: the legs float up off the board line and flutter out of step, one knee giving
          // a little while the other stretches, toes pointed back.
          const ph = this.time * 3.1 + i * Math.PI;
          this.v.set(-0.07 + 0.14 * Math.sin(ph), -1, sgn * (0.13 + 0.05 * Math.sin(this.time * 1.3)));
          this.v.normalize();
          reachL = 0.9 - 0.08 * Math.max(0, Math.sin(ph + 1.2));
        } else {
          this.v.set(d[0], d[1], d[2]).normalize();
          if (this.tweaked) this.v.applyQuaternion(this.tweakInv);
          // (a little life in it: the boned leg is held, not frozen)
          this.v.y += 0.025 * Math.sin(this.time * 2.3 + i);
        }
        this.foot.lerp(this.v.multiplyScalar((THIGH + SHIN) * reachL).add(this.hipJ), kick);
        if (this.fly > 0.01) this.hint.lerp(this.v.set(1, 0.15, 0), kick).normalize(); // knees bend toward the board
        else this.hint.lerp(this.v.set(0.35, 1, 0), kick).normalize();
      }
      inertialize(this.foot, this.footIn[i]!, dt, 3, 12);
      if (sw3 > 0) {
        this.foot.lerp(stunt.feet[i]!, sw3);
        const o = stunt.outs[i]! * sw3;
        this.outs[i] = Math.max(this.outs[i]!, o);
        // (a free leg bends the way its own hips face)
        this.hint.lerp(this.v.set(1, 0.2, sgn * 0.25).applyQuaternion(this.pelvisQ), o).normalize();
      }
      this.feet[i]!.copy(this.foot);
      solveTwoBone(this.hipJ, this.foot, THIGH, SHIN, this.hint, this.knee);
      inertialize(this.knee, this.kneeIn[i]!, dt, 2.5, 12);
      this.knees[i]!.copy(this.knee);
      this.hipJs[i]!.copy(this.hipJ);
      const bend = limbBend(this.hipJ, this.knee, this.foot);
      const p = this.legs[i]!.points;
      p[0]!.set(0, 0.14, sgn * 0.06).applyQuaternion(this.pelvisQ).add(this.hip);
      p[1]!.copy(this.hipJ);
      p[2]!.copy(this.knee);
      p[3]!.copy(this.foot);
      p[4]!.set(this.foot.x - 0.005, 0.095, this.foot.z);
      if (!this.skin) this.legs[i]!.update(this.v.set(1, 0, 0), (t, a) => {
        let r = profile(LEG_R, t);
        // Stacked folds where the hem piles onto the boot.
        r += 0.009 * Math.sin((t - 0.7) * 46 + Math.sin(a * 2 + i) * 1.5) * bump(t, 0.9, 0.14);
        // Compression folds behind the knee (a = pi is the back of the leg); the knee front pokes out.
        r += (0.3 + bend) * 0.01 * Math.sin(t * 44 + Math.sin(a + i) * 2) * bump(t, 0.5, 0.13) * abump(a, Math.PI, 1.6);
        r += 0.01 * (0.4 + bend) * bump(t, 0.49, 0.07) * abump(a, 0, 1.0);
        // Thigh fullness at the front, calf at the back, then loose irregular drape.
        r += 0.01 * bump(t, 0.34, 0.12) * abump(a, 0, 1.2);
        r += 0.012 * bump(t, 0.66, 0.12) * abump(a, Math.PI, 1.3);
        r += 0.006 * crease(a, t * 2, i * 2.3) * (0.4 + 0.6 * bump(t, 0.32, 0.25));
        return r;
      });
    }

    // Chest: upright and relaxed by default, folding forward with crouch, into the turn with edge,
    // twisted by wind-up and leading spins. Grabs fold it over the board (heel-side and tail grabs
    // reach back, so they lean less and twist the reaching shoulder toward the spot).
    let lean = 0.08 + tip * 0.7 + crouch * 0.32 * (1 - g) + load * 0.35 + g * this.stLean
      - layout * 0.45 + tuck * 0.3 - hold * 0.08 + drag * dragSide * 0.3 + breathe * 0.02;
    let chestYaw = pelvisYaw + lag * 0.35 - steer * 0.14 - sm.windup * 0.75 * (1 - g * 0.6) + g * this.stYaw + lead * 0.45 + unwind * 0.3 - shifty * 0.4;
    if (walk) chestYaw += walkTwist(walk);
    // Boardslide: square to the rail when the toe side leads; twist to look back over the shoulder when blind.
    chestYaw += ((slide > 0 ? 0 : 0.9) - chestYaw) * Math.abs(slide) * railW;
    const roll = sm.edge * 0.3 * (1 - heelC * 0.65) + // heelside the shoulders stay level, toeside the back one drops toward the snow
       rock * 0.25 + g * this.stRoll - press * 0.3
      + cork * Math.sign(this.spinS) * 0.45 + this.railLeanS * railW * slide * 0.8;
    lean += angulate + spinF * 0.14 + tight * 0.12;
    if (crash > 0.001) lean += ((toeFall ? 1.2 : -0.7) - lean) * crash;
    if (sit > 0) lean += (-0.06 - lean) * sit;
    spring3(this.chX, this.chV, roll + tumbleR * 0.6 * crash, chestYaw + tumbleR * 0.5 * crash, -lean - w * 0.1, 11, 0.9, sdt, snap);
    this.e.set(this.chX[0]!, this.chX[1]! - lag * 0.8, this.chX[2]!, 'YXZ'); // past the spring: the lag is already the body's own weight
    this.chestQ.setFromEuler(this.e);
    if (rag) this.chestQ.slerp(rag.chestQ, crash);
    if (sw3 > 0) this.chestQ.slerp(stunt.chestQ, sw3);
    if (drive) { this.e.set(-this.driveLean * 0.35, this.driveTurn * 0.22, -0.62 - 0.1 * this.drivePush, 'YXZ'); this.chestQ.slerp(this.foldQ.setFromEuler(this.e), drives); }
    if (this.tweaked) this.chestQ.premultiply(this.tweakInv);
    // Where the wrist goes: just outside the rim, the glove closing round it from above.
    if (reach > 0) {
      const end = Math.abs(spot[0]) < 0.05;
      this.grip.set(spot[0], spot[1], spot[2]);
      this.wrist.set(end ? 0 : Math.sign(spot[0]) * 0.05, 0.075, end ? Math.sign(spot[2]) * 0.05 : 0).add(this.grip);
      // Fold the upper body about the hips exactly as far as the arm is short of it.
      const sgn = style.arm === 0 ? -1 : 1;
      this.sh.set(0, SHOULDER_Y, sgn * SHOULDER_Z).applyQuaternion(this.chestQ);
      this.v.subVectors(this.wrist, this.hip);
      const R = this.sh.length(), D = this.v.length(), L = (UPPER_ARM + FOREARM) * 0.97;
      const short = this.sh.angleTo(this.v) - Math.acos(Math.max(-1, Math.min(1, (R * R + D * D - L * L) / (2 * R * D))));
      if (short > 0) this.chestQ.premultiply(this.foldQ.setFromAxisAngle(this.v.crossVectors(this.sh, this.v).normalize(), short * reach * (1 - crash)));
    }
    this.front.set(1, 0, 0).applyQuaternion(this.chestQ);
    this.up.set(0, 1, 0).applyQuaternion(this.chestQ);
    this.side.set(0, 0, 1).applyQuaternion(this.chestQ);

    // Jacket body: hem hangs below the seat and swings; the shell is cut wide and boxy.
    const tp = this.torso.points;
    // XXL tall cut: the long body drapes down the thighs almost to the knees. Its lower half follows
    // the thighs (toward the midpoint of the knees), so it lies over them in a crouch, grab or tuck
    // instead of cutting through, and it lags and swings behind changes of lean.
    this.v.addVectors(this.knees[0]!, this.knees[1]!).multiplyScalar(0.5).sub(this.hip).normalize();
    tp[0]!.copy(this.hip).addScaledVector(this.v, 0.39 * LEG_S);
    tp[0]!.addScaledVector(this.front, -0.015 - this.swayZ * 0.2).addScaledVector(this.side, this.swayX * 0.2);
    tp[0]!.y += air * 0.03;
    tp[1]!.copy(this.hip).addScaledVector(this.v, 0.2 * LEG_S);
    tp[1]!.addScaledVector(this.front, -0.01 - this.swayZ * 0.08).addScaledVector(this.side, this.swayX * 0.08);
    tp[2]!.copy(this.hip).add(this.v.set(-0.01 + crouch * 0.03, 0, 0).applyQuaternion(this.pelvisQ));
    tp[3]!.copy(this.hip).addScaledVector(this.up, 0.15 * TORSO_S).addScaledVector(this.front, -0.005);
    tp[4]!.copy(this.hip).addScaledVector(this.up, 0.33 * TORSO_S);
    tp[5]!.copy(this.hip).addScaledVector(this.up, 0.47 * TORSO_S).addScaledVector(this.front, -0.01);
    tp[6]!.copy(this.hip).addScaledVector(this.up, 0.535 * TORSO_S).addScaledVector(this.front, -0.005);
    tp[7]!.copy(this.hip).addScaledVector(this.up, NECK_Y * TORSO_S).addScaledVector(this.front, 0.012);
    this.neck.copy(tp[7]!);
    const flutter = Math.min(1, this.speed / 18) * (0.6 + air);
    const time = this.time;
    if (!this.skin) this.torso.update(this.front, (t, a) => {
      // Boxy shell: squared off through the body, rounding into the collar.
      let r = superellipse(profile(TORSO_D, t), profile(TORSO_W, t), a, 2 + 0.9 * bump(t, 0.47, 0.42) + 1.2 * bump(t, 0, 0.3));
      // The back is flatter than the chest (a = pi is the back).
      r -= 0.014 * bump(t, 0.53, 0.26) * abump(a, Math.PI, 0.9);
      // Long loose drape below the chest: irregular folds running down to the hem.
      const lower = bump(t, 0.12, 0.42);
      r += 0.013 * lower * crease(a, t * 3, 0.7);
      // Raised zip placket, piping seam under the yoke and pocket welts.
      r += 0.006 * abump(a, 0, 0.16) * (t < 0.93 ? 1 : 0) + 0.004 * bump(t, YOKE_T - PIPE_W / 2, 0.02);
      // The open hem ripples in the wind.
      r += 0.016 * flutter * bump(t, 0, 0.28) * Math.sin(a * 4 - time * 11 + Math.sin(a * 2) * 2);
      // Folds pulled from the armpits toward the spine and belly, crumpling at the waist when crouched.
      r += 0.007 * bump(t, 0.57, 0.12) * Math.sin(a * 2) * Math.sin(t * 44 + Math.cos(a) * 3);
      r += 0.012 * crouch * bump(t, 0.4, 0.09) * Math.sin(t * 70 + Math.sin(a) * 2) * abump(a, 0, 1.6);
      return r;
    }, this.clearLegs);
    const fit = this.skin ? 1 : 0; // the skinned shell sits higher and deeper at the shoulders than the lofted one
    this.hood.position.copy(this.hip).addScaledVector(this.up, 0.545 + 0.04 * fit).addScaledVector(this.front, -0.1 - 0.055 * fit);
    this.hood.quaternion.copy(this.chestQ);
    for (let i = 0; i < 2; i++) {
      const c = this.cords[i]!, sgn = i === 0 ? -1 : 1;
      c.position.copy(this.hip).addScaledVector(this.up, 0.5 - i * 0.012).addScaledVector(this.front, 0.118 + 0.055 * fit).addScaledVector(this.side, sgn * 0.04 + this.swayX * 0.03);
      c.quaternion.copy(this.chestQ);
    }

    // Head: on a real neck above the collar, looking down the line over the lead shoulder.
    this.head.position.copy(this.neck).addScaledVector(this.up, 0.115).addScaledVector(this.front, 0.015);
    if (track?.hasHead) this.v.copy(track.headDir).add(this.head.position);
    else {
      // Over the lead shoulder, or the other one when riding switch.
      const lz = -1 + 2 * this.lookSwitch;
      this.v.set(0.45 + 0.35 * (1 - Math.abs(lz)), -0.25 - crouch * 0.1 + idle * 0.12, lz).normalize();
      // Standing: glance around. Spinning: the eyes lead the rotation. Carving: they look through the turn.
      this.v.applyAxisAngle(WORLD_UP, Math.sin(wt * 0.37) * 0.45 * idle + lead * 0.9 - steer * 0.3 - this.headLag * (1 - g) * (1 - railW));
      // Spotting: the eyes go to where the board will come down and stay there while the body comes round.
      if (opened > 0.01) {
        const a = pose.landYaw ?? 0;
        this.v.lerp(this.down.set(-Math.sin(a), -0.5, -Math.cos(a)).normalize(), opened).normalize();
      }
      // Boardslide: look down the rail.
      if (railW * Math.abs(slide) > 0.01) this.v.lerp(this.down.set(Math.sign(slide), -0.35, 0).normalize(), Math.abs(slide) * railW).normalize();
      // Flips: once the board goes past vertical, the eyes find the ground to spot the landing.
      if (flipping > 0.01) {
        this.down.copy(this.sky).negate();
        this.v.lerp(this.down, clamp01(1 + this.down.y) * flipping).normalize();
      }
      // Superman: chin up, eyes out past the nose of the board, not down at the snow.
      if (sw3 > 0) this.v.lerp(stunt.look, sw3).normalize();
      if (this.fly > 0.01) this.v.lerp(this.down.set(-0.35, 1, -0.1 * (1 - 2 * this.lookSwitch)).normalize(), this.fly).normalize();
      // Driving: ahead over the bar, and through the turn.
      if (drive) this.v.lerp(this.down.set(1, 0.16, -0.5 * this.driveTurn).normalize(), drives).normalize();
      // The neck only turns so far: keep the gaze in front of the chest.
      if (this.tweaked) this.v.applyQuaternion(this.tweakInv);
      const d = this.v.dot(this.front);
      if (d < -0.15) this.v.addScaledVector(this.front, -0.15 - d).normalize();
      this.v.add(this.head.position);
    }
    // The eyes stay near level with the horizon however far the body leans, as far as the neck bends.
    // In the air "level" goes with the body, so it turns over in a flip.
    this.foot.copy(WORLD_UP).lerp(this.sky, ground);
    if (this.tweaked) this.foot.applyQuaternion(this.tweakInv);
    this.foot.lerp(this.up, 1 - 0.65 * smooth01(this.foot.dot(this.up))).normalize();
    faceToward(this.head, this.v, this.foot);

    // Arms: loose and low when standing, out for balance when riding (wide in the air and on rails),
    // leading spins, hugging the shins in a tuck, trailing in the snow on a deep carve, or grabbing.
    // Off the lip into a spin the arms are thrown round the body, not flung up and out.
    const thrown = Math.max(spinF, smooth01((Math.abs(pose.spinRate ?? 0) - 1) / 3) * air, Math.min(1, Math.abs(sm.windup)));
    // Wound back against the spin before the lip, thrown round with it, and carried on a little after the landing.
    const sweep = lead * 0.9 - sm.windup * 0.7 * ground + unwind * 0.45;
    for (let i = 0; i < 2; i++) {
      const sgn = i === 0 ? -1 : 1; // 0 = nose side
      this.sh.copy(this.hip).addScaledVector(this.up, SHOULDER_Y).addScaledVector(this.side, sgn * SHOULDER_Z);
      const spread = 0.2 + moving * 0.18 + load * 0.08 + pop * 0.12 * (1 - thrown) + opened * 0.14 + air * 0.25 + layout * 0.2 + railW * 0.3 - idle * 0.1;
      this.hand.copy(this.sh)
        .addScaledVector(this.front, 0.22 + heelC * 0.04 + load * 0.16 + sm.edge * 0.08 + (i === 0 ? 0.08 : 0) * (1 - idle) - idle * 0.19)
        .addScaledVector(this.up, -0.46 + moving * 0.12 + powder * (i === 0 ? 0.42 : 0.1) + pop * 0.22 * (1 - thrown) - opened * 0.1 - toeC * (i === 1 ? 0.12 : 0) + air * 0.2 + layout * 0.35 - idle * 0.06)
        .addScaledVector(this.side, sgn * spread);
      this.hand.z += sgn * sm.windup * 0.15;
      // Walking: the arms swing against the legs, bent and pumping when running.
      if (walk) {
        const a = Math.min(1, walk.amount), run = clamp01(walk.amount - 1), sw = -Math.sin(walk.phase + i * Math.PI);
        this.hand.x += sw * (0.16 + 0.14 * run) * a + 0.05 * run;
        this.hand.y += (0.05 + 0.1 * run) * a * Math.max(0, sw) + 0.08 * run;
        this.hand.z = this.hand.z * 0.6;
        // A snowball: the right arm throws, the left one aims.
        const held = i === 0 ? throwArm(walk.windup, walk.release, walk.pitch, this.v) : aimArm(walk.windup, walk.release, walk.pitch, this.v);
        if (held > 0) {
          // (offsets are given to the right, which is the nose side, -z, here)
          this.v.z = -this.v.z;
          this.hand.lerp(this.v.add(this.sh), held);
        }
      }
      // Riding style (no tracked arms): the lead arm points down the line, the back arm trails loose;
      // the arms counter-swing through each edge change and settle, tilt with the turn like a
      // tightrope walker, breathe with a lazy swing when cruising, and buzz on chatter.
      const ride = ground * (1 - idle) * (1 - railW) * (1 - crash) * (1 - g);
      if (ride > 0.01) {
        const cruise = ride * smooth01(this.speed / 6);
        this.hand.z += ((i === 0 ? -0.09 : 0.04) - (i === 0 ? powder * 0.14 : 0)) * cruise;
        this.hand.addScaledVector(this.up, (i === 0 ? 0.04 : -0.01) * cruise + sgn * sm.edge * -0.04 * cruise);
        this.hand.addScaledVector(this.front, -this.swayX * 0.14 * ride + (i === 1 ? sm.edge * 0.1 : -sm.edge * 0.04) * cruise);
        this.hand.addScaledVector(this.up, sgn * this.swayX * 0.12 * ride);
        this.hand.addScaledVector(this.side, sgn * Math.abs(this.swayX) * 0.06 * ride);
        this.hand.addScaledVector(this.up, 0.022 * cruise * Math.sin(wt * 2.3 + i * 1.9));
        this.hand.addScaledVector(this.side, 0.018 * cruise * Math.sin(wt * 1.4 + i * 2.6));
        const ch = clamp01(pose.chatter ?? 0) * ride;
        this.hand.addScaledVector(this.up, ch * (0.1 + 0.03 * Math.sin(wt * 41 + i * 2))).addScaledVector(this.side, sgn * ch * 0.1);
      }
      // In the air with free hands: lead hand up and reaching, back hand out and low, both drifting slowly.
      const fly = air * (1 - g) * (1 - tuck) * (1 - crash);
      if (fly > 0.01) {
        this.hand.addScaledVector(this.up, fly * ((i === 0 ? 0.14 : -0.06) + 0.05 * Math.sin(wt * 3.1 + i * Math.PI)));
        this.hand.addScaledVector(this.front, fly * (i === 0 ? 0.08 : -0.1));
      }
      if (Math.abs(sweep) > 1e-3) {
        // Wind up against a spin on the ground, lead it in the air: arms swing around the body's axis.
        this.v.subVectors(this.hand, this.hip).applyAxisAngle(WORLD_UP, sweep);
        this.hand.copy(this.hip).add(this.v);
      }
      this.hand.y += railW * sgn * this.railLeanS * 1.2; // rail balance: one arm up, the other down
      if (w > 0.01) {
        // Flailing for balance: arms fly up and out, windmilling out of phase.
        const ph = wt * 11 + i * 2.4;
        this.hand.addScaledVector(this.up, w * (0.45 + 0.15 * Math.sin(ph)));
        this.hand.addScaledVector(this.side, sgn * w * 0.18);
        this.hand.addScaledVector(this.front, w * 0.15 * Math.cos(ph));
      }
      if (spinF > 0.01) {
        // The arm swinging forward wraps across the chest, the other tucks in behind the hip.
        const across = sgn * spinD > 0;
        this.foot.copy(this.hip).addScaledVector(this.up, across ? 0.3 : 0.1).addScaledVector(this.front, across ? 0.27 : -0.17).addScaledVector(this.side, sgn * (across ? 0.03 : 0.2));
        this.hand.lerp(this.foot, spinF * 0.8);
      }
      if (tuck > 0.01) this.hand.lerp(this.foot.copy(this.knees[i]!).addScaledVector(this.front, 0.1), tuck * 0.85);
      if (drag > 0.01) {
        if (i === 1) {
          // Trailing hand on the snow: the surface rises toward the dug-in edge by tan(edge angle).
          const s = dragSide;
          this.foot.set(s * 0.62, 0.49 * Math.tan(Math.min(1.15, Math.abs(edgeA))) + 0.03, 0.25);
          this.hand.lerp(this.foot, drag);
        } else this.hand.addScaledVector(this.up, drag * 0.08).addScaledVector(this.front, drag * 0.1);
      }
      if (crash > 0.001) {
        // Hands go out to break the fall and end planted on the snow.
        this.foot.set(toeFall ? 0.78 : -0.8, 0.07 + flail * 0.5 * (0.6 + 0.4 * Math.sin(wt * 13 + i * 2)), sgn * (toeFall ? 0.24 : 0.33) + this.hipX[2]!);
        this.hand.lerp(rag ? rag.hands[i]! : this.foot, crash);
      }
      // Seated: hands resting on the thighs.
      if (sit > 0) this.hand.lerp(this.foot.copy(this.knees[i]!).lerp(this.hipJs[i]!, 0.3).addScaledVector(this.up, 0.13), sit);
      // Super moves: Superman's hands on the nose of the board, board-off's holding it overhead; in a
      // one-foot, can-can or split the free arm is thrown high and wide against the kicked leg.
      const look = pose.superLook ?? '';
      if (look && !track) {
        if (this.fly > 0.01) {
          this.foot.set(0.06, 0.07, -0.52 + i * 0.12).sub(this.root.position).applyQuaternion(this.rootInv);
          this.hand.lerp(this.foot, this.fly);
        } else if (this.boardUp > 0.01) {
          this.foot.set(0.2, 1.65 + 0.03, i === 0 ? -0.36 : 0.36);
          this.hand.lerp(this.foot, smooth01(this.boardUp));
        } else if (!(reach > 0 && style.arm === i)) {
          const kick = smooth01(Math.max(this.feetS[0], this.feetS[1]));
          this.foot.copy(this.sh).addScaledVector(this.up, 0.48).addScaledVector(this.side, sgn * 0.42).addScaledVector(this.front, -0.12);
          this.hand.lerp(this.foot, kick * air);
        }
      }
      // Stage one of a super move: both hands down to the bindings to undo the straps (and back to do them up).
      if (this.reachB > 0.001 && !track) {
        this.rootInv.copy(this.root.quaternion).invert();
        this.foot.set(0.04, 0.16, (i === 0 ? -0.24 : 0.24)).sub(this.root.position).applyQuaternion(this.rootInv);
        this.hand.lerp(this.foot, this.reachB * (1 - crash));
      }
      // On the grips, the wrist just behind and over them.
      if (drive) { gripOnSeat(drive.steer * LOCK, i, this.foot); this.foot.x -= 0.075; this.foot.y += 0.035; this.hand.lerp(this.foot, drives); }
      const tracked = track?.hands[i];
      if (tracked) this.hand.copy(tracked);
      // One continuous blend per arm, never a switch: the grabbing arm is a free arm for the part of the
      // reach it has not made yet, so letting go hands it smoothly to the style pose instead of popping there.
      const grabArm = style.arm === i;
      if (!tracked && g > 0.01 && air > 0.01) {
        // The free arm is the style: thrown out and up, drifting a little while the grab is held.
        const f = style.free, life = 0.03 * Math.sin(wt * 2.7 + i);
        this.foot.copy(this.sh).addScaledVector(this.front, f[0]).addScaledVector(this.up, f[1] + life).addScaledVector(this.side, sgn * f[2]);
        this.hand.lerp(this.foot, g * air * (1 - crash) * (grabArm ? 1 - reach : 1));
      }
      if (reach > 0 && grabArm) { // in VR too: once the grab counts, the glove is on the board
        this.hand.lerp(this.wrist, reach);
        // Heel-side grabs reach down behind the legs: elbow goes back, not forward.
        if (heelGrab) this.grabHint = reach;
      }
      this.hint.copy(this.front).multiplyScalar(-0.6 - this.grabHint * 0.6).addScaledVector(this.up, -0.5 + this.grabHint * 0.4).addScaledVector(this.side, sgn * 0.4).normalize();
      this.grabHint = 0;
      // (elbows up and out at the bar)
      if (drive) this.hint.lerp(this.v.copy(this.side).multiplyScalar(sgn).addScaledVector(this.up, 0.15).addScaledVector(this.front, -0.35), drives).normalize();
      solveTwoBone(this.sh, this.hand, UPPER_ARM, FOREARM, this.hint, this.elbow);
      inertialize(this.elbow, this.elbowIn[i]!, dt, 2, 11);
      this.hand.sub(this.sh);
      this.hand.setLength(Math.min(this.hand.length(), UPPER_ARM + FOREARM - 1e-3)).add(this.sh);
      // After the reach clamp, so a shoulder that moves fast cannot drag the glove into a pop either.
      if (tracked) this.handIn[i]![9] = 0; // a real hand is never smoothed: it re-primes from where it is
      // Once the glove holds the board it must stay on the rim: any left-over offset clears fast.
      else inertialize(this.hand, this.handIn[i]!, dt, 3.4 + 1.6 * opened, 9 + (style.arm === i ? 30 * smooth01(this.heldT / 0.15) : 0));
      // The blend may move the glove, never stretch the arm: back inside its reach from the shoulder.
      this.hand.sub(this.sh); this.hand.setLength(Math.min(this.hand.length(), UPPER_ARM + FOREARM - 1e-3)).add(this.sh);
      if (sw3 > 0 && !tracked) {
        this.hand.lerp(stunt.hands[i]!, sw3).sub(this.sh); this.hand.setLength(Math.min(this.hand.length(), UPPER_ARM + FOREARM - 1e-3)).add(this.sh);
        this.hint.copy(this.front).multiplyScalar(-0.5).addScaledVector(this.up, -0.35).addScaledVector(this.side, sgn * 0.8).normalize();
        this.elbow.lerp(solveTwoBone(this.sh, this.hand, UPPER_ARM, FOREARM, this.hint, this.v), sw3);
      }
      const bend = limbBend(this.sh, this.elbow, this.hand);
      this.elbows[i]!.copy(this.elbow);
      this.hands[i]!.copy(this.hand);
      const ap = this.sleeves[i]!.points;
      ap[0]!.copy(this.sh).addScaledVector(this.side, -sgn * 0.07).addScaledVector(this.up, 0.025);
      ap[1]!.copy(this.sh);
      ap[2]!.copy(this.elbow);
      ap[3]!.copy(this.hand);
      this.v.subVectors(this.hand, this.elbow).normalize();
      ap[4]!.copy(this.hand).addScaledVector(this.v, 0.035);
      if (!this.skin) this.sleeves[i]!.update(this.up, (t, a) => {
        let r = profile(SLEEVE_R, t);
        r += (0.25 + bend) * 0.009 * Math.sin(t * 45 + Math.sin(a + i) * 2) * bump(t, 0.5, 0.15);
        r += 0.006 * Math.sin(t * 60 + Math.sin(a * 2) * 1.5) * bump(t, 0.86, 0.12); // sleeve stacking at the cuff
        r += 0.005 * crease(a, t * 2, i * 1.9 + 4);
        return r;
      });
      const mitt = this.mitts[i]!;
      mitt.position.copy(this.hand).addScaledVector(this.v, -0.005);
      if (reach > 0 && style.arm === i) this.v.lerp(this.foot.subVectors(this.grip, this.wrist).normalize(), reach);
      faceToward(mitt, this.v.add(mitt.position));
      mitt.rotateZ(sgn * -1.2);
    }
    if (sw3 > 0) {
      // The body hangs from the drawn board, which goes its own way: it stays where it was worked out.
      this.root.quaternion.copy(stunt.boardQ).invert();
      this.root.position.copy(stunt.boardP).applyQuaternion(this.root.quaternion).negate();
      this.stuntRoot = true;
    }
    this.skin?.pose(this.skinJoints);
    if (this.firstPersonPartsOnly) this.povBatch.update();
    else this.batch.update();
  }
}

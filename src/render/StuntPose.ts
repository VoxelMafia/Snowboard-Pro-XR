import * as THREE from 'three';
import { SLAM_AT, type Stunt, type StuntKind } from '../physics/Stunts';

/**
 * The body in a stunt (src/physics/Stunts.ts): handstands on the board, the one-arm stand on the bare rail, the
 * board as a guitar, and the ways into, between and out of them.
 *
 * Every shape is a row of numbers (channels), every move a short run of such rows with a smooth curve through
 * them that never overshoots, so a move swings through its shapes instead of stopping at each. What is worked
 * out here is a whole body in the board's own frame (nose -z, toe side +x, up +y, the board where the physics
 * has it), which RiderModel lays over the ridden one by `w`, plus where the drawn board goes when it is in the
 * hands. Angles only ever run on (over the hands and round, not back again), hands on the board or the rail
 * stay there: the hips give way when an arm is too short. Allocates nothing per frame.
 */

/** Sizes of the drawn rider (RiderModel). */
const SHOULDER_Y = 0.484, SHOULDER_Z = 0.2035, ARM = 0.503, LEG = 0.8;
const ANKLE_X = -0.03, ANKLE_Y = 0.15, FOOT_Z = 0.27, HIP_Z = 0.1;
/** The ankle of a boot standing on the bare rail, m above it. */
const STAND_Y = 0.105;

const NAMES = [
  'w', // how much of the body the stunt has
  'phi', 'pp', 'psi', 'the', // chest: over forward, the pelvis against it, turned about the vertical (+ left), tipped to the tail side
  'hx', 'hy', 'hz', // hips, turned with psi
  'f0', 'u0', 's0', 'p0', 'b0', 'gx0', 'gz0', // a hand: from its shoulder ahead, up, out; planted; on the board at (gx, gz)
  'f1', 'u1', 's1', 'p1', 'b1', 'gx1', 'gz1',
  'py', 'pz', // where hands are planted: height, half the distance between them
  'l0', 'a0', 'r0', 'o0', // a leg from its hip: swung ahead, out to its side, how long; out of its binding
  'l1', 'a1', 'r1', 'o1',
  'st', 'sz', // boots standing on the bare rail, half the distance between them
  'kb', 'bx', 'by', 'bz', 'ro', 'ta', // the board in the hands: from the hips; rolled about its length (- = topsheet out ahead), nose up
  'lx', 'ly', 'lz', // where the eyes go
] as const;
type Channel = (typeof NAMES)[number];
type Shape = Partial<Record<Channel, number>>;
const N = NAMES.length;
const C = Object.fromEntries(NAMES.map((n, i) => [n, i])) as Record<Channel, number>;
type Row = Float64Array;

const row = (base: Row | null, s: Shape): Row => {
  const r = base ? Float64Array.from(base) : new Float64Array(N);
  for (const k of Object.keys(s) as Channel[]) r[C[k]] = s[k]!;
  return r;
};

/** Hips of a body turned over by phi and tipped by the, with the shoulders (both, or one: side +-1) `reach` above hands planted at height py. */
function over(phi: number, the: number, side: number, py: number, reach: number): Shape {
  const cy = Math.cos(phi), sy = Math.sin(phi), z = side * SHOULDER_Z;
  // Q = Rx(the) * Rz(-phi): up and side of the body.
  const uy = cy * Math.cos(the), uz = cy * Math.sin(the);
  return { hx: -SHOULDER_Y * sy, hy: py + reach - SHOULDER_Y * uy + z * Math.sin(the), hz: -SHOULDER_Y * uz - z * Math.cos(the) };
}

const PI = Math.PI, TAU = 2 * PI;
const RIDE = row(null, {
  w: 0, phi: 0.35, pp: -0.15, hx: -0.05, hy: 0.72, f0: 0.25, u0: -0.3, s0: 0.22, f1: 0.2, u1: -0.3, s1: 0.22, py: 0.08, pz: 0.16,
  l0: 0.2, a0: 0.35, r0: 0.75, l1: 0.2, a1: 0.35, r1: 0.75, sz: 0.24, bx: 0.3, by: 0.1, gx0: 0.13, gx1: 0.13, gz0: -0.3, gz1: 0.3, lx: 0.5, ly: -0.25, lz: -1,
});
const SKY = row(RIDE, { w: 1, phi: PI, pp: 0, ...over(PI, 0, 0, 0.08, 0.49), p0: 1, p1: 1, l0: -0.08, a0: 0.05, r0: 0.97, o0: 1, l1: -0.08, a1: 0.05, r1: 0.97, o1: 1, lx: -0.5, ly: -0.45, lz: -0.8 });
const WHIRL = row(SKY, { l0: 0.12, a0: 1.02, l1: 0.12, a1: 1.02 });
const LIGHT = row(SKY, {
  psi: -1.35, the: 0.4, ...over(PI, 0.4, 1, 0.035, 0.49), py: 0.035, pz: 0, p0: 0, b0: 1, gx0: -0.125, gz0: 0,
  l0: 0.75, a0: 0.4, r0: 0.72, l1: -0.4, a1: 0.45, r1: 0.95, kb: 1, bx: 0.05, by: -0.26, bz: -0.93, ro: -PI / 2, ta: 1.25, lx: -0.3, ly: -0.35, lz: -1,
});
const HEAD = row(RIDE, {
  w: 1, phi: -0.14, pp: 0.05, psi: -0.85, hx: 0.05, hy: 0.8, b0: 1, gx0: 0.13, gz0: -0.5, b1: 1, gx1: 0, gz1: 0.08,
  st: 1, l0: 1.0, a0: 0.3, r0: 0.62, l1: -0.75, a1: 0.25, r1: 0.72, kb: 1, bx: 0.23, by: 0.17, bz: -0.05, ro: -PI / 2, ta: 0.55, lx: 0.5, ly: -0.1, lz: 0.8,
});
/** One foot (the leading one here; mirrored for the other): deep on the standing leg, the free one long and level ahead. */
const FLAMINGO = row(RIDE, { w: 1, phi: 0.5, pp: -0.3, psi: 0.25, hx: -0.1, hy: 0.5, hz: 0.17, f0: 0.2, u0: 0.12, s0: 0.42, f1: -0.1, u1: 0.2, s1: 0.44, l0: 1.42, a0: 0.55, r0: 0.95, o0: 1, lx: 0.4, ly: -0.1, lz: -1 });

/** A move: the shapes it swings through, and when (0..1). */
interface Track { t: number[]; k: Row[] }
const track = (...ks: [number, Row][]): Track => ({ t: ks.map((k) => k[0]), k: ks.map((k) => k[1]) });

/** Back in the bindings with a bang (SLAM_AT), sunk deep into the knees with the arms thrown out, and up to riding. */
const landing = (phi: number, psi = 0): [number, Row][] => [
  [SLAM_AT, row(RIDE, { w: 1, phi: phi + 0.6, pp: -0.4, psi, hx: -0.12, hy: 0.76, f0: 0.3, u0: -0.05, s0: 0.3, f1: 0.3, u1: -0.05, s1: 0.3 })],
  [0.9, row(RIDE, { w: 0.9, phi: phi + 0.72, pp: -0.55, psi, hx: -0.2, hy: 0.54, f0: 0.12, u0: 0.2, s0: 0.42, f1: 0.05, u1: 0.22, s1: 0.42 })],
  [1, row(RIDE, { phi: phi + 0.35, psi })],
];
/** Handstand sunk into bent arms, loaded like a spring. */
const LOADED = row(SKY, { ...over(PI, 0, 0, 0.08, 0.34), l0: 1.0, a0: 0.2, r0: 0.6, l1: 1.0, a1: 0.2, r1: 0.6 });
const TUCK: Shape = { l0: 1.5, a0: 0.22, r0: 0.5, o0: 1, l1: 1.5, a1: 0.22, r1: 0.5, o1: 1 };
/** Both hands on the rim of the board, wide. */
const RIM: Shape = { b0: 1, gx0: 0.13, gz0: -0.34, b1: 1, gx1: 0.13, gz1: 0.34, p0: 0, p1: 0 };

const IN_SKY = track(
  [0, RIDE],
  // Down: hands flat on the topsheet between the feet.
  [0.24, row(RIDE, { w: 1, phi: 2.0, pp: -0.75, hx: -0.27, hy: 0.7, p0: 1, p1: 1, lx: 0.1, ly: -1, lz: -0.3 })],
  // The feet burst out to both sides.
  [0.44, row(SKY, { phi: 2.6, pp: -0.4, ...over(2.6, 0, 0, 0.08, 0.47), l0: 1.35, a0: 0.8, r0: 0.75, l1: 1.35, a1: 0.8, r1: 0.75 })],
  // Whipped up past upright, legs wide.
  [0.72, row(SKY, { phi: PI + 0.12, pp: 0.1, ...over(PI + 0.12, 0, 0, 0.08, 0.5), l0: -0.35, a0: 0.75, l1: -0.35, a1: 0.75 })],
  [1, SKY]);
const OUT_SKY = track(
  [0, SKY],
  [0.17, LOADED],
  [0.27, row(SKY, { phi: PI + 0.25, ...over(PI + 0.25, 0, 0, 0.08, 0.5), l0: 0.4, r0: 0.85, l1: 0.4, r1: 0.85 })],
  // Off the hands, over and through in a tuck.
  [0.4, row(SKY, { phi: 4.1, hx: 0.06, hy: 1.42, p0: 0, p1: 0, f0: 0.3, u0: 0.3, s0: 0.05, f1: 0.3, u1: 0.3, s1: 0.05, ...TUCK })],
  [0.6, row(SKY, { phi: 5.6, hx: 0.03, hy: 1.42, p0: 0, p1: 0, f0: 0.36, u0: -0.25, s0: 0.02, f1: 0.36, u1: -0.25, s1: 0.02, ...TUCK, lx: 0.6, ly: -1, lz: -0.5 })],
  [0.72, row(RIDE, { w: 1, phi: TAU + 0.1, hx: 0, hy: 1.14, ...TUCK, l0: 0.7, a0: 0.38, r0: 0.72, l1: 0.7, a1: 0.38, r1: 0.72, u0: 0.1, u1: 0.1, s0: 0.35, s1: 0.35, ly: -0.8 })],
  ...landing(TAU));
const DIP = row(SKY, { ...over(PI, 0, 0, 0.08, 0.42), l0: 0.35, a0: 0.45, r0: 0.8, l1: 0.35, a1: 0.45, r1: 0.8 });
const TO_WHIRL = track([0, SKY], [0.35, DIP], [1, WHIRL]);
const FROM_WHIRL = track([0, WHIRL], [0.4, DIP], [1, SKY]);
const TO_LIGHT = (from: Row): Track => track(
  [0, from],
  [0.22, LOADED],
  // A hop off both hands; the board is whipped out from under it.
  [0.44, row(LIGHT, { psi: -0.75, the: 0.1, hx: 0, hy: 1.36, hz: 0, p1: 0, f1: 0, u1: 0.4, s1: 0.02, kb: 0.75, bx: 0.15, by: -0.75, bz: -0.6, ro: -0.9, ta: 0.7, l0: 0.9, r0: 0.6, l1: 0.9, r1: 0.6 })],
  [0.68, row(LIGHT, { psi: -1.5, the: 0.5, ...over(PI, 0.5, 1, 0.035, 0.42), l0: 0.3, a0: 0.9, l1: -0.1, a1: 0.9, ta: 1.6 })],
  [1, LIGHT]);
const FROM_LIGHT = track(
  [0, LIGHT],
  [0.24, row(LIGHT, { ...over(PI, 0.4, 1, 0.035, 0.36), l0: 1.1, r0: 0.6, l1: 0.6, r1: 0.6 })],
  [0.46, row(LIGHT, { psi: -0.6, the: 0.1, hx: 0, hy: 1.36, hz: 0, p1: 0, f1: 0, u1: 0.4, s1: 0.02, kb: 0.7, bx: 0.15, by: -0.8, bz: -0.5, ro: -0.8, ta: 0.6, l0: 0.9, r0: 0.6, l1: 0.9, r1: 0.6 })],
  [0.66, row(SKY, { ...over(PI, 0, 0, 0.08, 0.4), l0: 0.3, a0: 0.8, l1: 0.3, a1: 0.8 })],
  [1, SKY]);
const OUT_LIGHT = track(
  [0, LIGHT],
  [0.17, row(LIGHT, { ...over(PI, 0.4, 1, 0.035, 0.34), l0: 1.1, r0: 0.6, l1: 1.0, r1: 0.6 })],
  [0.27, row(LIGHT, { phi: PI + 0.3, psi: -1.1, the: 0.2, hx: 0.05, hy: 1.12, hz: 0, l0: 0.5, l1: 0.4 })],
  [0.44, row(LIGHT, { phi: 4.5, psi: -0.4, the: 0, hx: 0.04, hy: 1.46, hz: 0, ...RIM, bx: 0.48, by: 0.05, bz: 0, ro: -1.35, ta: 0.1, ...TUCK })],
  [0.62, row(LIGHT, { phi: 5.9, psi: 0, the: 0, hx: 0.02, hy: 1.4, hz: 0, ...RIM, bx: 0.42, by: -0.45, bz: 0, ro: -0.75, ta: 0, ...TUCK, lx: 0.6, ly: -1, lz: -0.3 })],
  ...landing(TAU).map(([t, r], i): [number, Row] => (i === 0 ? [t, row(r, { b0: 1, b1: 1, gz0: -0.34, gz1: 0.34 })] : [t, r])));
/** The strumming arm wound right up, before the first chord. */
const WOUND: Shape = { b1: 0, f1: -0.1, u1: 0.47, s1: 0.12 };
const IN_HEAD = track(
  [0, RIDE],
  // Down for the board, both hands on its rim.
  [0.27, row(RIDE, { w: 1, phi: 1.45, pp: -0.8, hx: -0.27, hy: 0.52, ...RIM, lx: 0.4, ly: -1, lz: 0 })],
  // Up in one jump, the board ripped off the feet and swung up in front.
  [0.55, row(HEAD, { phi: 0.1, psi: -0.3, hy: 1.2, ...RIM, ...TUCK, l0: 1.1, l1: 1.1, st: 0, bx: 0.42, by: -0.02, bz: 0, ro: -1.1, ta: 0.1 })],
  [0.8, row(HEAD, { phi: 0.05, psi: -0.95, hy: 0.86, ...WOUND, ta: 0.75 })],
  [1, HEAD]);
const SKY_HEAD = (from: Row, inHand: boolean): Track => track(
  [0, from],
  [0.15, inHand ? row(LIGHT, { ...over(PI, 0.4, 1, 0.035, 0.34), l0: 1.1, r0: 0.6, l1: 1.0, r1: 0.6 }) : LOADED],
  [0.26, row(from, { phi: PI + 0.35, hx: 0.05, hy: 1.12, hz: 0, l0: 0.5, l1: 0.5 })],
  [0.44, row(HEAD, { phi: 4.6, psi: -0.2, hx: 0.04, hy: 1.5, ...RIM, st: 0, bx: 0.46, by: 0, bz: 0, ro: -1.3, ta: 0.05, ...TUCK })],
  [0.64, row(HEAD, { phi: TAU, psi: -0.6, hy: 1.2, ...RIM, st: 0, bx: 0.34, ta: 0.3, ...TUCK, l0: 0.5, r0: 0.8, l1: 0.5, r1: 0.8 })],
  // Boots down on the bare rail, the arm wound up for the first chord.
  [0.8, row(HEAD, { phi: TAU + 0.25, psi: -1.0, hy: 0.62, ...WOUND, ta: 0.75 })],
  [1, row(HEAD, { phi: TAU - 0.14 })]);
const HEAD_SKY = track(
  [0, HEAD],
  [0.16, row(HEAD, { phi: 0.4, hy: 0.6, psi: -0.6, ...RIM, ta: 0.2 })],
  // Up, and the board thrown down flat again under it, the hands riding it down.
  [0.36, row(HEAD, { phi: 1.0, psi: -0.1, hx: -0.1, hy: 1.22, ...RIM, st: 0, ...TUCK, bx: 0.42, by: -0.45, bz: 0, ro: -0.7, ta: 0 })],
  [0.52, row(SKY, { phi: 2.35, pp: -0.4, ...over(2.35, 0, 0, 0.08, 0.4), l0: 1.35, a0: 0.6, r0: 0.6, l1: 1.35, a1: 0.6, r1: 0.6 })],
  [0.76, row(SKY, { phi: PI + 0.12, pp: 0.1, ...over(PI + 0.12, 0, 0, 0.08, 0.5), l0: -0.35, a0: 0.75, l1: -0.35, a1: 0.75 })],
  [1, SKY]);
const OUT_HEAD = track(
  [0, HEAD],
  // Wound up against the turn.
  [0.13, row(HEAD, { phi: 0.35, psi: -1.35, hy: 0.6, ...RIM, ta: 0.15, ro: -1.7 })],
  // Off the rail, round the body's own axis, the board on its way overhead.
  [0.34, row(HEAD, { phi: -0.05, psi: 1.6, hx: 0, hy: 1.28, ...RIM, st: 0, o0: 1, o1: 1, l0: -0.1, a0: 0.12, r0: 0.95, l1: 0.25, a1: 0.12, r1: 0.9, bx: 0.36, by: 0.72, bz: 0, ro: -2.35, ta: 0 })],
  [0.54, row(HEAD, { phi: -0.28, psi: 5.2, hx: 0, hy: 1.5, ...RIM, st: 0, ...TUCK, l0: 0.7, l1: 0.7, bx: 0.02, by: 0.98, bz: 0, ro: -PI, ta: 0, lx: 0.6, ly: 0.3, lz: -0.4 })],
  // Hammered down in front of it and in under the pulled-up feet.
  [0.68, row(HEAD, { phi: 0.45, psi: TAU, hx: -0.05, hy: 1.36, ...RIM, st: 0, ...TUCK, r0: 0.45, r1: 0.45, bx: 0.52, by: 0.12, bz: 0, ro: -4.7, ta: 0, lx: 0.8, ly: -0.8, lz: 0 })],
  ...landing(0, TAU).map(([t, r], i): [number, Row] => [t, row(r, i === 0 ? { b0: 1, b1: 1, gz0: -0.34, gz1: 0.34, phi: 0.95, ro: -TAU } : { ro: -TAU })]));
const IN_FLAMINGO = track([0, RIDE], [0.6, row(FLAMINGO, { hy: 0.46, l0: 1.6, u0: 0.24, u1: 0.3 })], [1, FLAMINGO]);
const OUT_FLAMINGO = track([0, FLAMINGO], [0.7, row(RIDE, { w: 1, hy: 0.7, hz: 0.04, l0: 0.7 })], [1, RIDE]);
const SKY_LIGHT = TO_LIGHT(SKY), WHIRL_LIGHT = TO_LIGHT(WHIRL);
const HEAD_FROM: Record<string, Track> = { Skyscraper: SKY_HEAD(SKY, false), Whirlybird: SKY_HEAD(WHIRL, false), Lighthouse: SKY_HEAD(LIGHT, true) };
const STILL = track([0, RIDE], [1, RIDE]);

function trackOf(from: StuntKind, to: StuntKind): Track {
  switch (to) {
    case 'Flamingo': return IN_FLAMINGO;
    case 'Skyscraper': return from === 'Whirlybird' ? FROM_WHIRL : from === 'Lighthouse' ? FROM_LIGHT : from === 'Headliner' ? HEAD_SKY : IN_SKY;
    case 'Whirlybird': return TO_WHIRL;
    case 'Lighthouse': return from === 'Whirlybird' ? WHIRL_LIGHT : SKY_LIGHT;
    case 'Headliner': return HEAD_FROM[from] ?? IN_HEAD;
    default: return from === 'Flamingo' ? OUT_FLAMINGO : from === 'Lighthouse' ? OUT_LIGHT : from === 'Headliner' ? OUT_HEAD : from === '' ? STILL : OUT_SKY;
  }
}

/** One channel of a track at time u: a cubic through its keys whose slopes never let it overshoot (Fritsch-Carlson). */
function at(tr: Track, c: number, u: number): number {
  const { t, k } = tr, n = t.length;
  let i = 0;
  while (i < n - 2 && u > t[i + 1]!) i++;
  const h = t[i + 1]! - t[i]!, x = Math.max(0, Math.min(1, (u - t[i]!) / h));
  const a = k[i]![c]!, b = k[i + 1]![c]!;
  const slope = (j: number): number => {
    if (j === 0 || j === n - 1) return 0;
    const l = (k[j]![c]! - k[j - 1]![c]!) / (t[j]! - t[j - 1]!), r = (k[j + 1]![c]! - k[j]![c]!) / (t[j + 1]! - t[j]!);
    return l * r <= 0 ? 0 : (2 * l * r) / (l + r);
  };
  const m0 = slope(i), m1 = slope(i + 1), x2 = x * x, x3 = x2 * x;
  return a * (2 * x3 - 3 * x2 + 1) + b * (3 * x2 - 2 * x3) + h * (m0 * (x3 - 2 * x2 + x) + m1 * (x3 - x2));
}

const smooth = (x: number): number => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);

/** Seconds from one swing of the strumming arm all the way round to the next, and how long one takes. */
const WINDMILL_EVERY = 1.7, WINDMILL = 0.5;

export class StuntPose {
  /** 0..1 how much of the body is the stunt's. 0 = nothing here is used. */
  w = 0;
  readonly hip = new THREE.Vector3();
  readonly pelvisQ = new THREE.Quaternion();
  readonly chestQ = new THREE.Quaternion();
  readonly feet = [new THREE.Vector3(), new THREE.Vector3()] as const;
  readonly hands = [new THREE.Vector3(), new THREE.Vector3()] as const;
  /** 0..1 each foot out of its binding. */
  readonly outs: [number, number] = [0, 0];
  readonly look = new THREE.Vector3();
  /** The drawn board against where the physics has it, and 0..1 how far it is off the rail. */
  readonly boardP = new THREE.Vector3();
  readonly boardQ = new THREE.Quaternion();
  boardUp = 0;
  /** The boots have just hit the bindings, or landed on the rail (one frame): the knees take it. */
  thump = 0;

  private readonly now: Row = Float64Array.from(RIDE);
  private readonly off: Row = new Float64Array(N);
  private offT = 1;
  private from: StuntKind = '';
  private to: StuntKind = '';
  private u = 1;
  private mirror = 1;
  private still = 0;
  private air = 0;
  private time = 0;
  private readonly q = new THREE.Quaternion();
  private readonly yaw = new THREE.Quaternion();
  private readonly plumb = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly sh = new THREE.Vector3();

  /** `sky`: straight up as the board has it. `lean`: the balance on the rail, rad. `air`: off the snow and off the rail. */
  update(dt: number, st: Stunt | null | undefined, sky: THREE.Vector3, lean: number, air: boolean): void {
    this.thump = 0;
    const on = !!st && st.active;
    if (!on && this.w <= 0) return;
    this.time += dt;
    const c = this.now;
    if (on && (st.from !== this.from || st.to !== this.to || st.u < this.u - 0.3)) {
      // A new move sets off from where the body is, not from where the last one should have left it.
      const fresh = this.w <= 0;
      if (st.from === '' || st.to === 'Lighthouse' || st.to === 'Headliner') this.mirror = st.tail || (st.to === 'Flamingo' && st.foot === 1) ? -1 : 1;
      if (fresh) c.set(RIDE);
      const tr = trackOf(st.from, st.to);
      for (let i = 0; i < N; i++) this.off[i] = c[i]! - at(tr, i, st.u);
      this.off[C.phi] = wrap(this.off[C.phi]!); this.off[C.psi] = wrap(this.off[C.psi]!); this.off[C.ro] = wrap(this.off[C.ro]!);
      if (fresh && st.u === 1) this.off.fill(0);
      this.offT = 0;
      this.from = st.from; this.to = st.to;
    }
    if (on) {
      if (this.u < SLAM_AT && st.u >= SLAM_AT && (st.to === '' || (st.to === 'Headliner' && st.from !== ''))) this.thump = 1;
      this.u = st.u;
      this.offT = Math.min(1, this.offT + dt / 0.22);
      const tr = trackOf(st.from, st.to), k = 1 - smooth(this.offT);
      for (let i = 0; i < N; i++) c[i] = at(tr, i, st.u) + this.off[i]! * k;
    } else {
      // The snow came first, or the rider fell: what is left of the shape goes quickly.
      c[C.w] = Math.max(0, c[C.w]! - dt / 0.15);
      if (c[C.w] === 0) { this.from = this.to = ''; this.u = 1; this.still = 0; }
    }
    this.w = c[C.w]!;
    const ease = dt === 0 ? 1 : Math.min(1, dt * 6);
    this.still += ((on && st.u === 1 ? 1 : 0) - this.still) * ease;
    this.air += ((air ? 1 : 0) - this.air) * ease;
    this.build(on ? st.held : 0, sky, lean, on ? 1 : this.w);
  }

  private build(held: number, sky: THREE.Vector3, lean: number, keep: number): void {
    const c = this.now, m = this.mirror, s = this.still, t = this.time, to = this.to;
    let the = c[C.the]!, psi = c[C.psi]!, hy = c[C.hy]!, ta = c[C.ta]!, by = c[C.by]!, ly = c[C.ly]!;
    let l0 = c[C.l0]!, l1 = c[C.l1]!, r0 = c[C.r0]!, r1 = c[C.r1]!, a0 = c[C.a0]!, a1 = c[C.a1]!;
    // Held is not frozen: the shape lives.
    if (to === 'Skyscraper') {
      const sw = Math.sin(t * 2.1);
      l0 += s * 0.5 * sw; l1 -= s * 0.5 * sw;
      r0 -= s * 0.16 * Math.max(0, sw); r1 -= s * 0.16 * Math.max(0, -sw);
      hy -= s * 0.012 * (1 + Math.sin(t * 3.3));
    } else if (to === 'Whirlybird') {
      l0 += s * 0.22; l1 -= s * 0.22;
      a0 += s * 0.08 * Math.sin(t * 5); a1 += s * 0.08 * Math.sin(t * 5);
    } else if (to === 'Lighthouse') {
      psi += s * 0.12 * Math.sin(t * 1.7); ta += s * 0.16 * Math.sin(t * 2.4);
      l0 += s * 0.2 * Math.sin(t * 2.4 + 1); l1 -= s * 0.2 * Math.sin(t * 2.4 + 1);
    } else if (to === 'Headliner') {
      const beat = Math.abs(Math.sin(t * 5.2));
      hy -= s * 0.07 * beat; by += s * 0.02 * beat; ly -= s * 0.55 * beat;
      psi += s * 0.2 * Math.sin(t * 2.6); ta += s * 0.14 * Math.sin(t * 2.6 + 0.6);
      l0 += s * 0.25 * Math.sin(t * 5.2); l1 += s * 0.2 * Math.sin(t * 5.2 + 1);
    } else if (to === 'Flamingo') { l0 += s * 0.06 * Math.sin(t * 2.7); hy += s * 0.015 * Math.sin(t * 3.4); }
    // On the rail true upright counts, however steep it runs; in the air the body goes with the board.
    this.plumb.setFromUnitVectors(Y, sky);
    this.q.identity();
    this.plumb.slerp(this.q, 1 - (1 - this.air) * 0.85);
    // Off balance the whole body tips over its hands or feet, and the legs go the other way.
    the += lean * 0.7 * (Math.cos(c[C.phi]!) < 0 ? -1 : 1) * m;
    const yaw = this.yaw.setFromAxisAngle(Y, psi * m).premultiply(this.plumb);
    this.chestQ.copy(yaw).multiply(this.q.setFromAxisAngle(X, the * m)).multiply(this.q.setFromAxisAngle(Z, -c[C.phi]!));
    this.pelvisQ.copy(yaw).multiply(this.q.setFromAxisAngle(X, the * m)).multiply(this.q.setFromAxisAngle(Z, -(c[C.phi]! + c[C.pp]!)));
    this.hip.set(c[C.hx]!, hy, c[C.hz]! * m).applyQuaternion(yaw);
    // Planted hands stay planted: what an arm is short of, the hips give.
    for (let n = 0; n < 2; n++) for (let i = 0; i < 2; i++) {
      const o = this.limb(i), p = c[C.p0 + o]!;
      if (p < 0.3) continue;
      this.plant(i, this.v).sub(this.shoulder(i));
      const d = this.v.length();
      if (d > ARM) this.hip.addScaledVector(this.v, (1 - ARM / d) * smooth((p - 0.3) / 0.5));
    }
    // The board.
    const kb = c[C.kb]!;
    this.boardUp = kb;
    const turns = Math.round(psi / TAU) * TAU;
    this.q.identity().slerp(this.plumb, kb);
    this.boardQ.copy(this.q)
      .multiply(this.q.setFromAxisAngle(Y, (turns + (psi - turns) * kb) * m))
      .multiply(this.q.setFromAxisAngle(Z, c[C.ro]!))
      .multiply(this.q.setFromAxisAngle(Y, ta * m));
    this.boardP.set(c[C.bx]!, by, c[C.bz]! * m).applyQuaternion(yaw).add(this.hip).multiplyScalar(kb * keep);
    if (keep < 1) this.boardQ.slerp(this.q.identity(), 1 - keep);
    // Hands.
    let mill = 0, turn = 0, strum = 0;
    if (to === 'Headliner' && s > 0.01) {
      const p = held % WINDMILL_EVERY;
      strum = s * 0.15 * Math.sin(t * 20.8);
      if (held > WINDMILL_EVERY && p < WINDMILL) { turn = (p / WINDMILL) * TAU; mill = s * smooth(Math.min(p, WINDMILL - p) / 0.1); }
    }
    for (let i = 0; i < 2; i++) {
      const o = this.limb(i), sg = i === 0 ? -1 : 1, h = this.hands[i]!;
      this.shoulder(i);
      this.v.set(c[C.f0 + o]!, c[C.u0 + o]!, sg * c[C.s0 + o]!);
      let b = c[C.b0 + o]!;
      // The big one: the whole arm round from the strings, down behind, over the top and through them again.
      if (o === 7 && mill > 0) { this.v.set(0.42 * Math.cos(turn + 0.6), -0.45 * Math.sin(turn + 0.6), sg * 0.12); b *= 1 - mill; }
      h.copy(this.v).applyQuaternion(this.chestQ).add(this.sh);
      if (b > 0) {
        this.v.set(c[C.gx0 + o]! + (o === 7 ? strum : 0), 0.05, c[C.gz0 + o]! * m).applyQuaternion(this.boardQ).add(this.boardP);
        h.lerp(this.v, b);
      }
      if (c[C.p0 + o]! > 0) h.lerp(this.plant(i, this.v), smooth(c[C.p0 + o]!));
    }
    // Feet.
    for (let i = 0; i < 2; i++) {
      const o = this.limb(i) === 0 ? 0 : 4, sg = i === 0 ? -1 : 1, f = this.feet[i]!;
      const st = c[C.st]!, own = c[C.o0 + o]!, out = own + (1 - own) * this.air * st;
      f.set(ANKLE_X, ANKLE_Y, sg * FOOT_Z);
      // (boots on the bare rail keep in line with it, one ahead of the other)
      if (st > 0) f.lerp(this.v.set(0, STAND_Y, sg * c[C.sz]!), st);
      const l = o === 0 ? l0 : l1, a = o === 0 ? a0 : a1, r = o === 0 ? r0 : r1;
      this.v.set(Math.sin(l) * Math.cos(a), -Math.cos(l) * Math.cos(a), sg * Math.sin(a)).multiplyScalar(LEG * r);
      this.v.z += sg * HIP_Z;
      f.lerp(this.v.applyQuaternion(this.pelvisQ).add(this.hip), smooth(out));
      this.outs[i] = Math.max(smooth(out), st);
    }
    this.look.set(c[C.lx]!, ly, c[C.lz]! * m).normalize();
  }

  /** Channels of the limb at board end i: the shapes are written nose leading, and mirrored when the tail does. */
  private limb(i: number): 0 | 7 { return (this.mirror > 0) === (i === 0) ? 0 : 7; }
  private shoulder(i: number): THREE.Vector3 {
    return this.sh.set(0, SHOULDER_Y, i === 0 ? -SHOULDER_Z : SHOULDER_Z).applyQuaternion(this.chestQ).add(this.hip);
  }
  private plant(i: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(0, this.now[C.py]!, (i === 0 ? -1 : 1) * this.now[C.pz]!);
  }
}

const wrap = (a: number): number => a - Math.round(a / TAU) * TAU;

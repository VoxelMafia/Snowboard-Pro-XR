import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import { characterOf } from '../terrain/FaceCharacter';
import { FACE_0_L, FACE_STRIP, type MountainShape } from '../terrain/MountainShape';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { HeliPads } from '../progress/HeliPads';

/**
 * The mountain as it stands on the menu's map: the game's own ground, asked for point by point, so the picture
 * is always the mountain that is ridden. As the painters of trail maps do it, the far end is drawn up closer
 * than it is: the slope never ends and the last peak stands 12 km down it. Each metre counts less the further
 * down it lies, along, across and in height alike, so every slope keeps its steepness.
 *
 * Side coordinates on the map: X to the rider's right of the side's middle, Y down it from the summit.
 */

/** Down to here the mountain is on the map, horizontal metres from the summit. */
const END = 16500;
/** This far down a metre counts half. */
const BEND = 5200;
/** The peaks the helicopter drops on stand out this much more than they are, as landmarks do on every painted map. */
const LANDMARK = 1.6;
/** The rows lie closer together at the top. */
const DENSE = 1.3;
/** The sun of the picture: so far left of who looks at a side, and so high, radians. */
const SUN_LEFT = 1.15, SUN_UP = 0.42;

export const drawn = (f: number): number => (f <= 0 ? f : BEND * Math.log(1 + f / BEND));
const real = (y: number): number => (y <= 0 ? y : BEND * (Math.exp(y / BEND) - 1));
const counts = (f: number): number => 1 / (1 + Math.max(0, f) / BEND);
/** Length of the map from the summit to its end. */
export const MAP_LONG = drawn(END);

/** One side of the mountain on the map: a wedge of rows x cols points from the summit out, plain arrays so a thread can send it. */
export interface SideMap {
  side: number;
  rows: number;
  cols: number;
  /** X / Y at the wedge's left and right edge. */
  left: number;
  right: number;
  /** World axes of the map: x, height, z of every point. */
  at: Float32Array;
  normal: Float32Array;
  /** Rock, how hollow (0.5 = level), sunlight, 0..255 each, and one to spare. */
  look: Uint8Array;
  /** x, height, z, size of every tree. */
  trees: Float32Array;
}

/** Fall-line metres to horizontal metres and heights of the map (every side falls alike). */
export class MapProfile {
  private readonly high = new Float64Array(END + 2);
  private readonly slope = new Float64Array(END + 2);

  constructor(private readonly spline: Pick<SlopeSpline, 'y' | 'z'>) {
    let s = 0, y0 = spline.y(0), h = 0;
    for (let f = 0; f < END + 2; f++) {
      while (-spline.z(s) < f) s += 0.5;
      this.slope[f] = s;
      const y = spline.y(s);
      h += (y - y0) * counts(f);
      y0 = y;
      this.high[f] = h;
    }
  }

  /** Metres down the slope, f horizontal metres from the summit. */
  s(f: number): number { return this.slope[Math.max(0, Math.min(END, Math.round(f)))]!; }
  height(f: number): number { return this.high[Math.max(0, Math.min(END, Math.round(f)))]!; }

  /** Where the game's address (s, l) lies on its side: out = [X, Y]. */
  place(s: number, l: number, out: number[]): number[] {
    const f = Math.min(END, -this.spline.z(Math.max(0, s))), y = drawn(f), side = Math.max(0, Math.round((l - FACE_0_L) / FACE_STRIP));
    out[0] = (l - FACE_0_L - side * FACE_STRIP) * (f > 1 ? y / f : 1);
    out[1] = y;
    return out;
  }
}

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** Even numbers 0..1 without a pattern. */
const chance = (n: number): number => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

const rowAt = (y: number, rows: number): number => (rows - 1) * Math.pow(Math.max(0, Math.min(1, y / MAP_LONG)), 1 / DENSE);

/** Height of the map at (X, Y) of a side. */
export function heightOn(m: SideMap, x: number, y: number): number {
  const r = Math.min(m.rows - 1.001, rowAt(y, m.rows)), c = Math.max(0, Math.min(m.cols - 1.001, y < 1 ? (m.cols - 1) / 2 : ((x / y - m.left) / (m.right - m.left)) * (m.cols - 1)));
  const i = Math.floor(r), j = Math.floor(c), u = r - i, v = c - j, h = (a: number, b: number): number => m.at[(a * m.cols + b) * 3 + 1]!;
  return (h(i, j) * (1 - v) + h(i, j + 1) * v) * (1 - u) + (h(i + 1, j) * (1 - v) + h(i + 1, j + 1) * v) * u;
}

/** Side coordinates turned into the map's world: x and z. */
export function turned(heading: number, x: number, y: number, out: { x: number; z: number }): void {
  const sin = Math.sin(heading), cos = Math.cos(heading);
  out.x = y * sin + x * cos;
  out.z = -y * cos + x * sin;
}

/** Toward the sun of a side: x, height, z. */
export function sunOf(heading: number): [number, number, number] {
  // (who looks at the side stands down the hill and looks up: their left is the rider's right)
  const a = heading + SUN_LEFT;
  return [Math.sin(a) * Math.cos(SUN_UP), Math.sin(SUN_UP), -Math.cos(a) * Math.cos(SUN_UP)];
}

export interface MapWorld { spline: SlopeSpline; features: FeaturePlacer; shape: MountainShape | null }

/** Lay one side out, in a world made for the map alone. Takes a while: for a thread. */
export function buildSide({ features, shape }: MapWorld, profile: MapProfile, side: number, rows: number, cols: number): SideMap {
  const face = shape!.faces[side]!, left = -face.halfSin[0] / face.halfCos[0], right = face.halfSin[1] / face.halfCos[1];
  shape!.sparse();
  const pads = new HeliPads(features.peaks), glacier = characterOf(side) === 'glacier', n = rows * cols;
  const at = new Float32Array(n * 3), normal = new Float32Array(n * 3), look = new Uint8Array(n * 4), high = new Float32Array(n), local = new Float32Array(n * 2);
  const p = { x: 0, z: 0 }, m: SideMap = { side, rows, cols, left, right, at, normal, look, trees: new Float32Array(0) };
  for (let i = 0; i < rows; i++) {
    const y = MAP_LONG * Math.pow(i / (rows - 1), DENSE), f = real(y), s = profile.s(f), base = profile.height(f), k = counts(f);
    for (let j = 0; j < cols; j++) {
      const q = i * cols + j, t = left + ((right - left) * j) / (cols - 1), l = face.centre + t * f;
      let h = features.mountainRelief(s, l);
      const own = shape!.own(s, l);
      if (own < 1) { const bare = shape!.bareOffset(s, l); h = bare + own * (h - bare); }
      h += LANDMARK * pads.bump(s, l);
      turned(face.heading, t * y, y, p);
      at[q * 3] = p.x; at[q * 3 + 1] = high[q] = base + h * k; at[q * 3 + 2] = p.z;
      local[q * 2] = t * y; local[q * 2 + 1] = y;
    }
  }
  const sun = sunOf(face.heading), sin = Math.sin(face.heading), cos = Math.cos(face.heading);
  // The sun in side coordinates, to walk toward it over the snow.
  const sx = sun[0] * cos + sun[2] * sin, sy = sun[0] * sin - sun[2] * cos, flat = Math.hypot(sx, sy);
  const point = (i: number, j: number): number => (Math.max(0, Math.min(rows - 1, i)) * cols + Math.max(0, Math.min(cols - 1, j))) * 3;
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const q = i * cols + j, a = point(i - 1, j), b = point(i + 1, j), c = point(i, j - 1), d = point(i, j + 1);
    const ux = at[b]! - at[a]!, uy = at[b + 1]! - at[a + 1]!, uz = at[b + 2]! - at[a + 2]!, vx = at[d]! - at[c]!, vy = at[d + 1]! - at[c + 1]!, vz = at[d + 2]! - at[c + 2]!;
    let nx = vy * uz - vz * uy, ny = vz * ux - vx * uz, nz = vx * uy - vy * ux;
    const len = Math.hypot(nx, ny, nz) * (ny < 0 ? -1 : 1);
    // (all of the first row is the one point the sides start from)
    if (i === 0 || Math.abs(len) < 1e-6) { nx = 0; ny = 1; nz = 0; } else { nx /= len; ny /= len; nz /= len; }
    normal[q * 3] = nx; normal[q * 3 + 1] = ny; normal[q * 3 + 2] = nz;

    const x = local[q * 2]!, y = local[q * 2 + 1]!, f = real(y), s = profile.s(f), l = face.centre + (y > 0 ? x / y : 0) * f;
    // (the points stand far apart, so slopes come out flatter than they are)
    look[q * 4] = 255 * Math.min(1, shape!.rock(s, l, Math.max(0, ny - 0.07)) * (glacier ? 0.75 : 1));
    let round = 0;
    for (const [e, g] of [[-3, 0], [3, 0], [0, -3], [0, 3], [-2, -2], [2, 2], [-2, 2], [2, -2]] as const) round += at[point(i + e, j + g) + 1]!;
    const wide = 1.5 * (MAP_LONG / rows + (y * (right - left)) / cols) + 20;
    look[q * 4 + 1] = 255 * Math.max(0, Math.min(1, 0.5 + (round / 8 - high[q]!) / wide));
    let light = 1;
    for (let g = 70; g < 1500 && light > 0; g *= 1.22) {
      const px = x + (sx / flat) * g, py = y + (sy / flat) * g;
      if (py <= 1 || px / py < left || px / py > right) break;
      light = Math.min(light, 0.5 + (high[q]! + (g * sun[1]) / flat + 12 - heightOn(m, px, py)) / (g * 0.12 + 20));
    }
    look[q * 4 + 2] = 255 * smooth(light);
  }

  // Trees where the mountain has its woods. (Drawn far bigger than they are: a real one would be a dot.)
  const trees: number[] = [], L = features.sectionLength, wood = new Map<number, boolean>();
  const woods = (s: number, l: number): boolean => {
    const k = Math.floor(s / L), b = features.bandOf(l), key = k * 4096 + b;
    let is = wood.get(key);
    if (is === undefined) { const z = features.freeZone(k, b); wood.set(key, (is = z === 'glades' || z === 'japan')); }
    return is;
  };
  for (let c = 0; c < 16000 && trees.length < 2200 * 4; c++) {
    if (glacier) break; // (nothing grows on the ice)
    // (in groves: a dozen round each spot)
    const g = Math.floor(c / 12) * 5 + side * 7919, stray = 0.02 * (chance(c * 3 + 1) + chance(c * 3 + 5) - 1);
    const y = MAP_LONG * (0.1 + 0.8 * Math.sqrt(chance(g)) + 0.7 * stray), t = left + (right - left) * (0.08 + 0.84 * chance(g + 1) + 0.02 * (chance(c * 3 + 3) + chance(c * 3 + 4) - 1)), f = real(y), s = profile.s(f), l = face.centre + t * f;
    if (!woods(s + 420 * (chance(g + 2) - 0.5), l)) continue; // (frayed at the edges: the woods are laid out in blocks)
    const q = Math.round(rowAt(y, rows)) * cols + Math.round(((t - left) / (right - left)) * (cols - 1));
    if (normal[q * 3 + 1]! < 0.7 || look[q * 4]! > 40) continue;
    turned(face.heading, t * y, y, p);
    trees.push(p.x, heightOn(m, t * y, y) - 4, p.z, 0.7 + 0.6 * chance(c * 3 + 2));
  }
  m.trees = new Float32Array(trees);
  return m;
}

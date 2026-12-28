import type { GroundSample } from '../Ground';

/**
 * A hall under the snow: a way in, a room, and several ways out, all one air space.
 *
 * The bored tunnels (Tunnels.ts) are tubes along one line. A cave is a set of volumes that run down
 * the hill side by side and into each other, each with its own middle line, floor, width and height
 * in tables of one entry a metre. In the room the floor is one snowfield laid through the floors of
 * the ways, so the lanes lead into their mouths without a step, and whoever falls off a high lane
 * slides down onto the lower one beside it.
 *
 * Heights are over the bare run (FeaturePlacer.runY), never over the snow: the snow above may be
 * shaped by any hit, the floor below does not feel it. Only in its open cuts, the first and last
 * metres, does the floor go over into the snow outside.
 *
 * Everything here is a pure function of the tables: the game, its threads and the tests agree.
 */
export type WayName = 'calm' | 'big' | 'wild';

/** A volume's tables, one entry a metre from the cave's start. */
export interface Lane {
  /** Where the volume begins and ends, m from the cave's start. */
  from: number; to: number;
  /**
   * Middle line, m right of the cave's own line; floor, m over the run; its half-width to where it has
   * curled up into a bank, and the vault's height, m. The vault stands SIDE wider than the floor, so a
   * rider who comes in crooked runs up the bank and back, and never meets a wall.
   */
  c: Float64Array; f: Float64Array; w: Float64Array; ht: Float64Array;
}

/** A room: its air, the lanes its floor is laid through (left to right), and the stretch over which that floor goes over into the banked floors of the mouths it leads into: crests grow there and part the riders long before the ice between the mouths does. */
export interface Room { lane: Lane; lanes: readonly Lane[]; part: readonly [number, number] }

/**
 * A gallery: a tube high in a room's wall. It starts out of the room's own bank, has windows back into
 * it, and ends in the air of the hall behind, whose floor lies a jump below. No way out of its own.
 */
export interface Gallery { lane: Lane; windows: readonly Lane[]; hall: Room }

export interface CaveDef {
  sa: number;
  /** The line all across-distances are measured from, m lateral. */
  l: number;
  len: number;
  /** Furthest any air reaches to the left and right of `l`, m. */
  left: number; right: number;
  /** The ways, from the one ridden by doing nothing to the hardest. The first begins at the way in, the others in the room. */
  ways: readonly { name: WayName; lane: Lane }[];
  room: Room;
  gallery?: Gallery;
  /** Half-width of the level floor of each way in the room, m. */
  flat: number;
  /** The stretch whose floor is soft powder (it holds everybody at one speed); the rest is firm. */
  soft: readonly [number, number];
  /** Snow blown in deep where the ways come out: whoever rides over the hall and off the edge of the open cut lands in it. */
  drift?: readonly [number, number];
  /** Kickers' lips on its floor: how far in, the middle of each across, m, and the lane each lies on. */
  lips?: readonly { u: number; x: number; lane: number }[];
  /** No tree or boulder stands so far before the way in and after the way out, m (none asked: only the cuts are kept free). */
  clearing?: readonly [number, number];
  /** The stretch under a whole roof: outside of it the open cuts, meshed with the snow around them. */
  roofed: readonly [number, number];
}

/** One volume of a cave's air, and what its floor is. */
export interface Air { a: Lane; room: Room | null; window: boolean }
export interface Cave extends CaveDef {
  /** All its air: rooms, tubes, windows. */
  airs: readonly Air[];
  /** Every lane with a middle line of its own to ride along: the ways, then the gallery. */
  lanes: readonly Lane[];
}

export function cave(d: CaveDef): Cave {
  const g = d.gallery, tube = (a: Lane): Air => ({ a, room: null, window: false }), hall = (room: Room): Air => ({ a: room.lane, room, window: false });
  return {
    ...d,
    airs: [hall(d.room), ...d.ways.map((w) => tube(w.lane)), ...(g ? [hall(g.hall), tube(g.lane), ...g.windows.map((a) => ({ a, room: null, window: true }))] : [])],
    lanes: [...d.ways.map((w) => w.lane), ...(g ? [g.lane] : [])],
  };
}

/** A floor that breaks off by this much within a metre has a sharp lip, m. */
const LIP_FROM = 0.5;
/** How far the open cuts' floors take to go over into the snow outside, m. */
const EASE_IN = 26, EASE_OUT = 26;
/** How softly the vault blends into the snow at the mouths, how round its rim is there, and the floor's curve up into the walls, m. */
const BLEND = 2.2, ROUND = 2.4, PIPE = 3.2;
/** The floor of a tube curves up its walls: level for this part of its half-width, then up by this much at its full, m, and on. */
const CUP_FLAT = 0.35, CUP = 3.2;
/** The room's floor curves up its outer walls over this many metres, so much at its full half-width, m. */
const BANK = 9, BANK_UP = 4;
/** How round the ice between a gallery and its windows ends, m. */
const BLUNT = 5;
/** A window's sill falls so much toward the room, m. */
const SILL_FALL = 2.5;
/** The vault is this much wider than the floor to either side; in the open cuts more, so their sides are slopes and no walls, m. */
const SIDE = 2, CUT_SIDE = 9;

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
function smin(a: number, b: number, k: number): number { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; }
function smax(a: number, b: number, k: number): number { return k <= 1e-6 ? Math.max(a, b) : -smin(-a, -b, k); }

/** Table a at u. */
export function read(a: Float64Array, u: number): number {
  const i = Math.max(0, Math.min(a.length - 2, Math.floor(u))), f = Math.max(0, Math.min(1, u - i));
  return a[i]! + (a[i + 1]! - a[i]!) * f;
}

/** A table through points [u, value], its corners rounded over `r` metres to either side. */
export function through(len: number, r: number, ...at: readonly (readonly [number, number])[]): Float64Array {
  const line = (u: number): number => {
    let i = 0;
    while (i < at.length - 2 && u > at[i + 1]![0]) i++;
    if (at.length === 1) return at[0]![1];
    const a = at[i]!, b = at[i + 1]!, t = (u - a[0]) / (b[0] - a[0]);
    return a[1] + (b[1] - a[1]) * (u < at[0]![0] || u > at[at.length - 1]![0] ? Math.max(0, Math.min(1, t)) : t);
  };
  const n = len + 1 + 4 * r;
  let v = Float64Array.from({ length: n }, (_, i) => line(i - 2 * r));
  for (let pass = 0; pass < 2; pass++) {
    const b = new Float64Array(n);
    for (let i = 0; i < n; i++) { let sum = 0, m = 0; for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) { sum += v[k]!; m++; } b[i] = sum / m; }
    v = b;
  }
  // (the ends stay where they were asked to be: the rounding would sink or lift them)
  const e0 = line(0) - v[2 * r]!, e1 = line(len) - v[2 * r + len]!;
  return Float64Array.from({ length: len + 1 }, (_, i) => v[2 * r + i]! + e0 * (1 - smooth(i / (2 * r + 1))) + e1 * (1 - smooth((len - i) / (2 * r + 1))));
}

/** How much of the floor at u is the cave's own (0: the snow outside, at the mouths). */
function own(c: Cave, u: number): number { return smooth((u - 1) / EASE_IN) * smooth((c.len - 1 - u) / EASE_OUT); }

function cup(e: number): number { const q = Math.max(0, (e - CUP_FLAT) / (1 - CUP_FLAT)); return CUP * q * q; }

/** Half-width of a volume's vault. */
export function wide(c: Cave, a: Lane, u: number): number { return read(a.w, u) + SIDE + (CUT_SIDE - SIDE) * (1 - smooth((u - 36) / 64) * smooth((c.len - 14 - u) / 30)); }

/** A tube's floor at x, m over the run. */
function tubeFloor(a: Lane, u: number, x: number): number { return read(a.f, u) + cup(Math.abs(x - read(a.c, u)) / read(a.w, u)); }

/** The room's floor at x, m over the run: level round each lane's middle, going over from one lane to the next between them, curling up the outer walls; at its end the ways' own floors. */
function roomFloor(c: Cave, r: Room, u: number, x: number): number {
  const parted = smooth((u - r.part[0]) / (r.part[1] - r.part[0]));
  let y = 0, at = 0, f = 0, banks = Infinity;
  for (let i = 0; i < r.lanes.length; i++) {
    const a = r.lanes[i]!, m = read(a.c, u), g = read(a.f, u);
    if (i === 0) y = g; else { const free = Math.max(4, m - at - 2 * c.flat); y += (g - f) * smooth((x - (at + m) / 2) / free + 0.5); }
    if (parted > 0) banks = Math.min(banks, tubeFloor(a, u, x));
    at = m; f = g;
  }
  const mid = read(r.lane.c, u), w = read(r.lane.w, u), e = Math.abs(x - mid) - (w - BANK);
  if (e > 0) y += BANK_UP * (e / BANK) ** 2;
  return parted > 0 ? y + (banks - y) * parted : y;
}

/** A window's sill: level with its gallery on the far side, then down toward the room. */
function sill(c: Cave, a: Lane, u: number, x: number): number {
  const m = read(a.c, u), w = read(a.w, u), toward = Math.sign(read(c.room.lane.c, u) - m);
  return read(a.f, u) - SILL_FALL * smooth(((x - m) * toward) / w + 0.7);
}

function floorOf(c: Cave, v: Air, u: number, x: number): number { return v.room ? roomFloor(c, v.room, u, x) : v.window ? sill(c, v.a, u, x) : tubeFloor(v.a, u, x); }

/** The vault's height across it: the room's is a dome, a tube's is boxier, so its corners have room for a head up on the bank. */
function roof(room: boolean, e: number): number { return room ? Math.sqrt(1 - e * e) : Math.cbrt(1 - e * e * e); }

/** Signed distance to a volume's vault, about: negative in its air. */
function vault(c: Cave, a: Lane, room: boolean, u: number, x: number, over: number): number {
  const q = u < a.from ? a.from : u > a.to ? a.to : u, w = wide(c, a, q), ht = read(a.ht, q);
  const dl = (x - read(a.c, q)) / w, dy = Math.max(0, over - read(a.f, q)) / ht;
  return smax(((room ? Math.sqrt(dl * dl + dy * dy) : Math.cbrt(Math.abs(dl) ** 3 + dy ** 3)) - 1) * Math.min(w, ht), Math.max(a.from - u, u - a.to), ROUND);
}

/**
 * The snow and ice with the cave in it at (s, l, y): positive inside the snow. `h`: the snow outside
 * at (s, l), `run`: the bare run's height at s.
 */
export function caveField(c: Cave, s: number, l: number, y: number, h: number, run: number): number {
  const u = s - c.sa, x = l - c.l, open = h - y, over = y - run, k = own(c, u);
  let d = open, tube = Infinity, window = Infinity, wall = 0;
  for (let i = 0; i < c.airs.length; i++) {
    const o = c.airs[i]!, a = o.a, room = o.room !== null;
    if (u < a.from - 6 || u > a.to + 6) continue;
    const v = vault(c, a, room, u, x, over);
    if (v > BLEND + PIPE) continue;
    let floor = run + floorOf(c, o, u, x);
    floor = h + (floor - h) * k;
    const g = smax(smin(open, v, BLEND), Math.min(floor, h) - y, PIPE * smooth((h - floor) / 4) * (room || o.window ? 0 : 1) * (1 - smooth((v - 1) / 3)));
    if (g < d) d = g;
    if (o.window) { if (g < window) { window = g; wall = smooth((v - floor + y) / 2); } } else if (c.gallery && a === c.gallery.lane) tube = g;
  }
  // (the ice left between a gallery and its window ends round: a sharp corner comes out of the mesh as steps. Not at the foot, there the floors are ridden.)
  const near = Math.max(0, 1 - Math.abs(tube - window) / BLUNT);
  return near > 0 && wall > 0 ? Math.min(d, Math.min(tube, window) - near * near * BLUNT * 0.25 * wall) : d;
}

/**
 * Which side of the rim round an opening (s, l, y) lies on, where the snow outside and a vault under it meet in one edge:
 * below 0 on the snow's, above on the vault's, 0 on the edge itself, m. NaN where a floor is nearer, or no vault.
 */
export function caveRim(c: Cave, s: number, l: number, y: number, h: number, run: number): number {
  const u = s - c.sa, x = l - c.l, open = h - y, over = y - run, k = own(c, u);
  let d = Infinity, rim = NaN;
  for (let i = 0; i < c.airs.length; i++) {
    const o = c.airs[i]!, a = o.a;
    if (u < a.from - 6 || u > a.to + 6) continue;
    const v = vault(c, a, o.room !== null, u, x, over);
    if (v >= d) continue;
    const floor = h + (run + floorOf(c, o, u, x) - h) * k;
    d = v; rim = Math.min(floor, h) - y > smin(open, v, BLEND) ? NaN : open - v;
  }
  return rim;
}

/**
 * Which side of the nearest sharp line of the floor (s, l, y) lies on, 0 on it, m: the crease along the foot of the walls, where floor
 * and vault meet (above 0 the vault's side), the crest between two ways that part, where one's bank meets the other's, or a kicker's lip.
 */
export function caveCrease(c: Cave, s: number, l: number, y: number, run: number): number {
  const u = s - c.sa, x = l - c.l, over = y - run;
  let d = Infinity, crease = NaN;
  for (let i = 0; i < c.airs.length; i++) {
    const o = c.airs[i]!, a = o.a;
    if (u < a.from - 6 || u > a.to + 6) continue;
    const v = vault(c, a, o.room !== null, u, x, over), down = floorOf(c, o, u, x) - over, g = Math.max(v, down);
    if (g < d) { d = g; crease = v - down; }
  }
  if (u <= c.room.part[0]) return crease;
  let low = Infinity, next = Infinity, turn = 1;
  for (let i = 0; i < c.room.lanes.length; i++) {
    const f = tubeFloor(c.room.lanes[i]!, u, x);
    if (f < low) { next = low; low = f; turn = 1; } else if (f < next) { next = f; turn = -1; }
  }
  const crest = (low - next) * turn;
  if (Math.abs(crest) < Math.abs(crease)) crease = crest;
  for (const p of c.lips ?? []) {
    // (only as wide as the floor breaks off behind it: a table falls to its next metre)
    if (Math.abs(u - p.u) < Math.abs(crease) && roomFloor(c, c.room, p.u, x) - roomFloor(c, c.room, p.u + 1, x) > LIP_FROM) crease = u - p.u;
  }
  return crease;
}

/** The floor under a rider at (s, l, y), m, or NaN where no part of the cave is round them. */
export function caveFloor(c: Cave, s: number, l: number, y: number, h: number, run: number): number {
  const u = s - c.sa, x = l - c.l;
  if (u < -BLEND || u > c.len + BLEND) return NaN;
  const q = Math.max(0, Math.min(c.len, u)), k = own(c, q);
  let best = NaN, near = Infinity;
  for (let i = 0; i < c.airs.length; i++) {
    const o = c.airs[i]!, a = o.a;
    if (q < a.from - 0.5 || q > a.to + 0.5) continue;
    // (in the snow of a wall for a moment: the floor at its foot)
    const m = read(a.c, q), w = wide(c, a, q), f0 = run + read(a.f, q), ht = read(a.ht, q), way = Math.sign(x - m);
    let e = Math.min(w, Math.abs(x - m));
    if (Math.abs(x - m) - w > BLEND + 1) continue;
    let f = h + (run + floorOf(c, o, q, m + way * e) - h) * k, top = f0 + ht * roof(o.room !== null, e / w);
    if (f > top) {
      // (out here the bank has met the vault: no air between them, and the floor there is, is that at the wall's foot. The bank
      // itself climbs on through the ice, up to the snow over the hall: whoever rode there sank into it.)
      let lo = 0, hi = e;
      for (let n = 0; n < 7; n++) {
        e = (lo + hi) / 2;
        if (run + floorOf(c, o, q, m + way * e) > f0 + ht * roof(o.room !== null, e / w)) hi = e; else lo = e;
      }
      e = lo;
      f = h + (run + floorOf(c, o, q, m + way * e) - h) * k; top = f0 + ht * roof(o.room !== null, e / w);
    }
    const side = Math.abs(x - m) - e;
    if (side > BLEND + 1 || y > Math.max(top, f + 2) + 1) continue;
    // (where two volumes share the air the lower floor is the one that is there)
    const cost = side * 10 + (y < f - 1.5 ? f - y : 0);
    if (cost < near - 0.01 || (cost < near + 0.01 && f < best)) { near = Math.min(near, cost); best = f; }
  }
  return best;
}

/** The lane (Cave.lanes) that (s, l) is in or nearest to (0 in the way in). */
export function wayAt(c: Cave, s: number, l: number): number {
  const u = s - c.sa, x = l - c.l;
  let best = 0, near = Infinity;
  for (let i = 0; i < c.lanes.length; i++) {
    const a = c.lanes[i]!;
    if (i > 0 && (u < a.from || u > a.to + 6)) continue;
    const d = Math.abs(x - read(a.c, u));
    if (d < near) { near = d; best = i; }
  }
  return best;
}

/** Does lane i of the cave run through the open air of a room at u, without walls of its own? */
export function inRoom(c: Cave, i: number, u: number): boolean {
  const rooms = c.gallery ? [c.room, c.gallery.hall] : [c.room];
  return rooms.some((r) => r.lanes.includes(c.lanes[i]!) && u > r.lane.from && u < r.lane.to);
}

/** The snow on the cave's floor. */
export function caveSnow(c: Cave, s: number): GroundSample['surface'] {
  const u = s - c.sa;
  return (u > c.soft[0] && u < c.soft[1]) || (c.drift && u > c.drift[0] && u < c.drift[1]) ? 'powder' : 'groomer';
}

/** Is (s, l), give or take r, on the cleared snow before the way in or after a way out? */
export function onClearing(c: Cave, s: number, l: number, r: number): boolean {
  const u = s - c.sa, x = l - c.l, [before, after] = c.clearing!;
  if (u < -before - r || u > c.len + after + r || (u > c.roofed[0] && u < c.roofed[1])) return false;
  const q = Math.max(0, Math.min(c.len, u));
  for (const { lane } of c.ways) if (q >= lane.from && q <= lane.to && Math.abs(x - read(lane.c, q)) < 8 + r) return true;
  return false;
}

/** Is (s, l) over an open cut or just before a mouth, with a margin r? */
export function overCut(c: Cave, s: number, l: number, r: number): boolean {
  const u = s - c.sa, x = l - c.l;
  if (u < -4 - r || u > c.len + 4 + r || (u > c.roofed[0] + r && u < c.roofed[1] - r)) return false;
  const q = Math.max(0, Math.min(c.len, u));
  for (const { lane } of c.ways) if (q >= lane.from && q <= lane.to && Math.abs(x - read(lane.c, q)) < read(lane.w, q) + 4 + r) return true;
  return false;
}

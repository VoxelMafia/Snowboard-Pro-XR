/** Something ahead the rider wants to see: a kicker with its landing, a rail (down the slope from s0 to s1, l0 to l1 across). */
export interface Hit { s0: number; s1: number; l0: number; l1: number }

/** The mountain as the placing asks for it, world metres. */
export interface PlaceWorld {
  /** Height of the snow. */
  ground(x: number, z: number): number;
  /** Is this point in a tree's crown? In a trunk or a rock? */
  crown(x: number, y: number, z: number): boolean;
  solid(x: number, y: number, z: number): boolean;
  /** World (x, z) to (metres down the slope, metres across it). */
  slope(x: number, z: number, out: Float64Array): void;
  /** What is to be ridden between s0 and s1: fills `out`, returns how many. */
  hits(s0: number, s1: number, l0: number, l1: number, out: Hit[]): number;
}

/** What the rider does, and the block to be placed. */
export interface PlaceAsk {
  x: number; y: number; z: number;
  /** Where they are heading, level, length 1. */
  dx: number; dz: number;
  speed: number;
  /** Seconds until they should reach it. */
  lead: number;
  width: number; height: number;
  /** How far to the side it may stand at first sight: tangent of the half picture's width. */
  view: number;
  /** The side to rather not take again (the last word's), 0 for none. */
  notSide: number;
}

export interface Place {
  x: number; y: number; z: number;
  /** Turn about the vertical: its face to the rider. */
  yaw: number;
  /** Leant back, to look up at a rider who comes from higher on the slope. */
  pitch: number;
  /** The side of the line it stands on: 1 right, -1 left, 0 over the line. */
  side: number;
  /** Metres down the line. */
  ahead: number;
  /** How far its foot is over the snow. */
  over: number;
  /** What is wrong with the place, 0 = nothing. */
  cost: number;
}

/** Clear snow kept between the line and the nearest letter, m: a turn's swing goes past, never through. */
export const BESIDE = 4.2;
/** Nearest and farthest a word is put, m. */
export const NEAR = 25, FAR = 70;
/** How high over the snow a word hangs over the line: the rider and the camera pass under it. */
const GATE = 5.5;
/** From this cost on, over the line is better than beside it. */
const TOO_BAD = 5.5;
/** The eye over the board. */
const EYE = 2.3;

const hits: Hit[] = Array.from({ length: 48 }, () => ({ s0: 0, s1: 0, l0: 0, l1: 0 }));
const at = new Float64Array(2);
/** The distances tried, against the one wished for. */
const REACH = [1, 0.82, 1.2, 0.66], TRIES = 32;

/**
 * Where a word goes: down the line the rider will have ridden in `lead` seconds, beside it, turned to
 * face them. Both sides, four distances and three widths are tried and the best is taken: the word must be seen
 * (no crest, tree or rock before it) and must hide nothing (not on a kicker, a landing or a rail, nor
 * between the rider and one farther down). Where neither side has room it hangs over the line as a gate.
 */
export class Placer {
  /** The best place so far, or the one found. */
  readonly best: Place = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, side: 0, ahead: 0, over: 0, cost: 0 };
  private next = TRIES;
  private base = 0;
  private rs = 0; private rl = 0; private ds = 1; private dl = 0;
  private n = 0;

  constructor(private readonly w: PlaceWorld) {}

  /** Starts looking (`a` must stay as it is until it is found). */
  begin(a: PlaceAsk): void {
    const w = this.w;
    this.base = Math.max(NEAR, Math.min(FAR, a.speed * a.lead));
    w.slope(a.x, a.z, at);
    this.rs = at[0]!; this.rl = at[1]!;
    w.slope(a.x + a.dx * 10, a.z + a.dz * 10, at);
    this.ds = (at[0]! - this.rs) / 10; this.dl = (at[1]! - this.rl) / 10;
    this.n = w.hits(this.rs + 4, this.rs + FAR * 2 + 40, this.rl - 70, this.rl + 70, hits);
    this.best.cost = Infinity;
    this.next = 0;
  }

  /** Tries `count` more places: true when all are tried and `best` is the one. (A few a frame: a landing has enough to do.) */
  look(a: PlaceAsk, count: number): boolean {
    const out = this.best;
    for (const end = Math.min(TRIES, this.next + count); this.next < end; this.next++) {
      const d = this.next >> 3, side = this.next & 1 ? -1 : 1, gap = (this.next >> 1) & 3;
      if (gap === 3) continue;
      const ahead = Math.max(NEAR, this.base * REACH[d]!), off = side * (BESIDE + gap * 4.5 + a.width * 0.46);
      // (the outer edge must be in the picture when it comes up)
      let cost = d * 0.35 + gap * 0.5 + (side === a.notSide ? 0.45 : 0) + Math.max(0, (Math.abs(off) + a.width * 0.46) / ahead - a.view * 0.85) * 12;
      if (cost >= out.cost) continue;
      cost += judge(this.w, a, ahead, off, this.rs, this.rl, this.ds, this.dl, this.n);
      if (cost < out.cost) set(this.w, a, ahead, off, side, cost, out);
    }
    if (this.next < TRIES) return false;
    if (out.cost >= TOO_BAD) out.side = 0;
    return true;
  }
}

/** Over the line, for a word with no room beside it: rider and camera pass under. */
export function gate(w: PlaceWorld, a: PlaceAsk, out: Place): Place {
  const ahead = Math.max(NEAR, a.speed * a.lead);
  out.x = a.x + a.dx * ahead; out.z = a.z + a.dz * ahead;
  out.y = -Infinity;
  for (let d = -4; d <= 4; d += 4) out.y = Math.max(out.y, w.ground(out.x + a.dx * d, out.z + a.dz * d) + GATE);
  // (no higher than that on a slope that falls away, or it is out of the picture at once; but seen over a roll before it)
  const eye = a.y + EYE;
  for (let i = 2; i <= 6; i++) { const t = i / 6.4; out.y = Math.max(out.y, eye + (w.ground(a.x + (out.x - a.x) * t, a.z + (out.z - a.z) * t) - eye) / t + 0.4); }
  out.over = GATE;
  out.yaw = Math.atan2(-a.dx, -a.dz);
  out.pitch = 0;
  out.side = 0;
  out.ahead = ahead;
  return out;
}

/** A roll of the ground before a word may lift it this far, m. */
const LIFT = 2.6;
/** How far the place judged last is lifted. */
let lifted = 0;

/** The place taken, looked at once more and closer: seen over its whole width, down to the points at its foot, all the way there. Answers what it still lacks in height, m: a wall beside the line hides it. */
export function raise(w: PlaceWorld, a: PlaceAsk, out: Place): number {
  const half = a.width * 0.46, rx = Math.cos(out.yaw), rz = -Math.sin(out.yaw), from = out.y;
  for (let e = 0; e < 3; e++) {
    const f = e * 0.27 * out.ahead, ex = a.x + a.dx * f, ez = a.z + a.dz * f, ey = (e === 0 ? a.y : w.ground(ex, ez)) + EYE;
    for (let k = -1; k <= 1; k++) {
      const cx = out.x + rx * half * k, cz = out.z + rz * half * k;
      for (let i = 1; i <= 7; i++) {
        const t = i / 7.2;
        out.y = Math.max(out.y, ey + (w.ground(ex + (cx - ex) * t, ez + (cz - ez) * t) - ey) / t + 0.25);
      }
    }
  }
  const lacks = Math.max(0, out.y - from - LIFT);
  out.y -= lacks;
  out.over += out.y - from;
  return lacks;
}

/** What speaks against a word `ahead` m down the line and `off` m beside it. */
function judge(w: PlaceWorld, a: PlaceAsk, ahead: number, off: number, rs: number, rl: number, ds: number, dl: number, n: number): number {
  const rx = -a.dz, rz = a.dx, cx = a.x + a.dx * ahead + rx * off, cz = a.z + a.dz * ahead + rz * off, half = a.width * 0.46;
  const mid = w.ground(cx, cz), left = w.ground(cx - rx * half, cz - rz * half), right = w.ground(cx + rx * half, cz + rz * half);
  const flat = footOf(left, mid, right);
  let cost = Math.max(0, Math.abs(right - left) - 3) * 0.4;
  // Seen down to its foot, from here and from half way? A roll in between lifts it, up to a point.
  let foot = flat;
  for (let e = 0; e < 2; e++) {
    const f = e * 0.45 * ahead, ex = a.x + a.dx * f, ez = a.z + a.dz * f, ey = (e === 0 ? a.y : w.ground(ex, ez)) + EYE;
    for (let i = 1; i <= 6; i++) {
      const t = i / 6.4;
      foot = Math.max(foot, ey + (w.ground(ex + (cx - ex) * t, ez + (cz - ez) * t) - ey) / t + 0.2);
    }
  }
  if (foot - flat > LIFT) { cost += Math.min(6, 1.5 + (foot - flat - LIFT)); foot = flat + LIFT; }
  lifted = foot - flat;
  cost += lifted * 0.3;
  for (let e = 0; e < 2; e++) {
    const f = e * 0.45 * ahead, ex = a.x + a.dx * f, ez = a.z + a.dz * f, ey = (e === 0 ? a.y : w.ground(ex, ez)) + EYE;
    for (let i = 1; i <= 7; i++) {
      const t = i / 7.5, x = ex + (cx - ex) * t, z = ez + (cz - ez) * t;
      if (w.crown(x, ey + (foot + a.height * 0.5 - ey) * t, z)) cost += 1.2;
    }
  }
  for (let i = -1; i <= 1; i++) {
    const x = cx + rx * half * i, z = cz + rz * half * i;
    if (w.crown(x, foot + a.height * 0.4, z) || w.solid(x, foot + a.height * 0.4, z)) cost += 1.2;
  }
  // In the slope's own measure: what does it stand on, what does it hide?
  const ws = rs + ds * ahead - dl * off, wl = rl + dl * ahead + ds * off;
  for (let i = 0; i < n; i++) {
    const h = hits[i]!;
    if (ws > h.s0 - 12 && ws < h.s1 + 4 && wl + half + 1 > h.l0 && wl - half - 1 < h.l1) { cost += 5; continue; }
    if (h.s1 < ws) continue; // (in front of it: not hidden)
    for (let e = 0; e < 2; e++) {
      const f = e * 0.5 * ahead, es = rs + ds * f, el = rl + dl * f, hs = Math.max(h.s0, ws + 1);
      if (hs - es > 130) continue;
      const lo = (wl - half - el) / (ws - es), hi = (wl + half - el) / (ws - es), k0 = (h.l0 - el) / (hs - es), k1 = (h.l1 - el) / (hs - es);
      if (hi > k0 && lo < k1) cost += 1.6 * Math.min(1, (Math.min(hi, k1) - Math.max(lo, k0)) / Math.max(0.02, k1 - k0) + 0.3);
    }
  }
  return cost;
}

/** The foot of a level block on ground that falls away to a side: over the middle, and no letter more than half buried. */
function footOf(left: number, mid: number, right: number): number {
  return Math.max(mid, (Math.max(left, right) + mid) / 2) + 0.5;
}

function set(w: PlaceWorld, a: PlaceAsk, ahead: number, off: number, side: number, cost: number, out: Place): void {
  const rx = -a.dz, rz = a.dx, half = a.width * 0.46;
  out.x = a.x + a.dx * ahead + rx * off;
  out.z = a.z + a.dz * ahead + rz * off;
  const mid = w.ground(out.x, out.z);
  out.y = footOf(w.ground(out.x - rx * half, out.z - rz * half), mid, w.ground(out.x + rx * half, out.z + rz * half)) + lifted;
  out.over = out.y - mid;
  // It looks at the spot of the line the rider reads it from, half way there.
  const lx = a.x + a.dx * ahead * 0.45 - out.x, lz = a.z + a.dz * ahead * 0.45 - out.z;
  out.yaw = Math.atan2(lx, lz);
  const eye = w.ground(out.x + lx, out.z + lz) + EYE;
  out.pitch = -Math.max(-0.12, Math.min(0.6, Math.atan2(eye - (out.y + a.height / 2), Math.hypot(lx, lz)) * 0.85));
  out.side = side;
  out.ahead = ahead;
  out.cost = cost;
}

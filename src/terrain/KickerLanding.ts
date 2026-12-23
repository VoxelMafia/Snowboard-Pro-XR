/**
 * A kicker's built landing: snow heaped up below the lip and shaped steeper than the hill, so that a
 * longer flight comes down no harder than a short one on the bare slope.
 *
 * Every take-off speed comes down at one spot of its own, so the slope of the snow there sets how
 * hard that rider lands (Hubbard, McNeil, Petrone: the landing of constant equivalent fall height).
 * The surface is worked out uphill, from where the fastest rider meets the bare hill back to the
 * lip: that way every error dies out, downhill it would grow.
 */
export interface Landing {
  /** The wedge: height at the lip, m, and its curve h = height (r / ramp)^pow. */
  height: number;
  pow: number;
  /** Snow heaped on the hill every metre of s past the lip, m; it ends at 0. (Empty: no room for a landing.) Across it the hill is evened out, see landingLevel. */
  land: Float32Array;
  /** Its highest spot, m. */
  top: number;
}

/**
 * The wedges tried, biggest first: height over the packed track and curve (on a 14 m ramp the lips point 26 to 10
 * degrees out of the run-in). The track is packed down to the ground and a metre of powder lies behind the lip: the
 * first metre of a wedge only brings the rider level with it, a lower one throws nobody.
 */
const BUILDS: readonly (readonly [number, number])[] = [[3.4, 2], [3.1, 2], [2.8, 2], [2.5, 2], [2.2, 2], [1.9, 2], [1.6, 2], [1.4, 2], [1.2, 2]];
/** Shares of the hardest allowed hit the landing is shaped for: the steepest, softest one first. */
const SHARES: readonly number[] = [0.29, 0.36, 0.43, 0.5, 0.57];
/** Steepest snow, radians (55 degrees); how far a landing's end eases into the hill, m; how much of the lip still stands over the snow behind it, and how fast the heap may rise from there. */
const STEEP = 0.96, OUT = 7, FACE = 0.6, RISE = 0.2;
const G = 9.81;
/**
 * How riders fly off a lip, measured on the ridden physics (angle: how much steeper than the lip points they leave,
 * radians, the board follows the ramp's last bend late; heavy: near the snow they fall twice as fast, see
 * airHold; hard: how hard they may come down, times `into`; fast: up to which speed it is
 * fitted, m/s, beyond it it only has to be survived). Rolled off without a jump, with the automatic
 * jump, and with a jump of their own, which flies furthest.
 */
interface Leave { angle: number; heavy: boolean; hard: number; fast: number }
const LEAVES: readonly Leave[] = [{ angle: -0.06, heavy: true, hard: 1.54, fast: 99 }, { angle: 0.07, heavy: true, hard: 1.75, fast: 99 }, { angle: 0.09, heavy: false, hard: 1.61, fast: 28 }];
/** Gravity of a heavy flight as the landing is shaped for it (half of it is flown near the snow); a hit nobody falls from, m/s; and the hardest one of today's that may stay as it is. */
const HEAVY = 1.6 * G, SAFE = 13, TODAY = 9, FURTHEST = LEAVES[2]!;

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** How far a landing `length` metres long is dug and filled level across, v metres past the lip, 0..1. */
export const landingLevel = (v: number, length: number): number => smooth(v / 3) * smooth((length - v) / 12);

const mix = (x: readonly number[], y: readonly number[], v: number): number => {
  if (v <= x[0]!) return y[0]!;
  for (let i = 1; i < x.length; i++) if (v <= x[i]!) return y[i - 1]! + ((y[i]! - y[i - 1]!) * (v - x[i - 1]!)) / (x[i]! - x[i - 1]!);
  return y[y.length - 1]!;
};

/**
 * The biggest wedge over `least` metres that lands every one of `speeds` (m/s) within `into` (m/s into
 * the snow) on the snow y(s), where a metre of s is cp metres of map. Its landing ends within `room`
 * metres of s below the lip and is heaped no higher than `most`; a rider at `clearAt` m/s or slower
 * comes down within `within` metres of s. `beside`: the snow down two lines to either side, flown
 * over too, and may be hit a little harder. Null where none does.
 */
export function shapeLanding(y: (s: number) => number, beside: readonly ((s: number) => number)[], cp: number, lip: number, ramp: number, least: number, room: number, most: number, speeds: readonly number[], into: readonly number[], clearAt: number, within: number): Landing | null {
  const n = Math.floor(room), y0 = y(lip), run = (y0 - y(lip - 1.5)) / (1.5 * cp); // (the last metres before the lip aim the flight)
  const hill = new Float64Array(n + 1), heap = new Float64Array(n + 1), last = speeds[speeds.length - 1]!;
  for (let i = 0; i <= n; i++) hill[i] = y(lip + i);
  let len = 0;
  const on = (ground: (s: number) => number) => (s: number): number => {
    const v = s - lip, i = Math.floor(v), g = ground(s);
    if (v <= 0 || v >= len) return g;
    return (ground === y ? g : g + (y(s) - g) * landingLevel(v, len)) + heap[i]! + (heap[i + 1]! - heap[i]!) * (v - i);
  };
  const snow = on(y), lines = [snow, ...beside.map(on)];
  const aim = (height: number, pow: number): number => Math.atan(run + (height * (1 - (1 - 1.5 / ramp) ** pow)) / (1.5 * cp));
  // How hard each rider may come down: `into`, or as hard as the wedge that stands here today lands them.
  const may = LEAVES.map((q) => lines.map((line, side) => speeds.map((v, i) => {
    fly(line, cp, lip, y0 + least, aim(least, 2) + q.angle, v, q.heavy);
    return v > q.fast ? Math.max(SAFE, Math.min(TODAY, flown.hit)) : Math.max(into[i]! * q.hard * (side > 0 ? 1.15 : 1), Math.min(TODAY, flown.hit));
  })));
  for (const [height, pow] of BUILDS) {
    if (height < least + 0.1) return null;
    const at = aim(height, pow), a = at + FURTHEST.angle, up = Math.tan(a), ca = Math.cos(a), top0 = y0 + height;
    // Where the fastest rider meets the bare hill: the landing starts from there.
    let end = 0; // (no room: the bare hill)
    for (let i = 4; i <= n - OUT; i++) {
      const x = i * cp;
      end = i;
      if (top0 + x * up - (G * x * x) / (2 * last * last * ca * ca) <= hill[i]!) break;
    }
    len = end === 0 ? 0 : end + OUT;
    for (const share of SHARES) {
      heap.fill(0);
      let h = hill[end]!, top = 0;
      for (let i = end; i > 0; i--) {
        // (of each way off the lip the one speed whose flight comes down here, and the slope that takes them all at their share of the hardest hit)
        const x = i * cp;
        let slope = 9;
        for (const q of LEAVES) {
          const g = q.heavy ? HEAVY : G, b = at + q.angle, c = Math.cos(b), v = Math.max(4, x * Math.sqrt(g / (2 * Math.max(0.02, top0 + x * Math.tan(b) - h))) / c), vx = v * c, vy = v * Math.sin(b) - (g * x) / vx;
          if (v <= last + 2 || q === FURTHEST) slope = Math.min(slope, Math.tan(Math.max(-STEEP, Math.atan2(vy, vx) + Math.asin(Math.min(0.95, (share * q.hard * mix(speeds, into, v)) / Math.hypot(vx, vy))))));
        }
        const g = hill[i - 1]!;
        h = Math.max(g, Math.min(h - slope * cp, g + most, g + Math.max(0, height - 1) * (1 - FACE) + RISE * x));
        heap[i - 1] = h - g;
        top = Math.max(top, h - g);
      }
      // (eased into the hill at its end, and no crease along it)
      for (let r = 0; r < 3; r++) for (let i = 1, was = heap[0]!; i < n; i++) { const here = heap[i]!; heap[i] = 0.25 * was + 0.5 * here + 0.25 * heap[i + 1]!; was = here; }
      if (LEAVES.every((q, w) => lines.every((line, side) => speeds.every((v, i) => {
        fly(line, cp, lip, top0, at + q.angle, v, q.heavy);
        return flown.hit <= may[w]![side]![i]! && (v > Math.min(clearAt, q.fast) || flown.far <= within);
      })))) {
        const land = len ? Float32Array.from(heap.subarray(0, len + 1)) : new Float32Array(0);
        if (len) land[len] = 0;
        return { height, pow, land, top };
      }
    }
  }
  return null;
}

/** Where the last fly() came down, metres of s past the lip, and how hard, m/s into the snow. */
export const flown = { far: 0, hit: 0 };

/** Flies a rider off (s0, h0) at v m/s, `a` radians over level, onto the snow y (see LEAVES). */
export function fly(y: (s: number) => number, cp: number, s0: number, h0: number, a: number, v: number, heavy: boolean): void {
  const dt = 0.05, vx = v * Math.cos(a);
  let vy = v * Math.sin(a), h = h0, s = s0;
  for (let t = dt; t < 5; t += dt) {
    const g = heavy ? G * (1 + Math.max(0, Math.min(1, (5 - (h - y(s))) / 3))) : G, was = h - y(s);
    h += vy * dt - 0.5 * g * dt * dt; vy -= g * dt; s += (vx * dt) / cp;
    const over = h - y(s);
    if (over > 0 || t < 0.09) continue;
    // (between the two steps)
    s -= ((vx * dt) / cp) * Math.min(1, -over / Math.max(1e-6, Math.max(0, was) - over));
    const slope = (y(s + 2) - y(Math.max(s0 + 1, s - 2))) / ((s + 2 - Math.max(s0 + 1, s - 2)) * cp);
    flown.far = s - s0; flown.hit = Math.abs(slope * vx - vy) / Math.hypot(slope, 1);
    return;
  }
  flown.far = flown.hit = Infinity;
}

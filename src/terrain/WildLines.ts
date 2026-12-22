import type { Feature, FeatureKind, FeaturePlacer, LineLook } from './FeaturePlacer';

/**
 * The wild layer: what turns a freeride face into a Natural Selection course. A course like that
 * holds a feature every 1,300 m2 or so (about 40 in a 260 m section of a face), spread over the
 * whole slope, so the rider links a line of their own from top to bottom instead of riding one
 * prepared lane. The four designed lines of a world carry about half of that; this layer fills
 * the open ground left between them with what the mountain and the crews add:
 *
 * - tree trails: a narrow trail winding down through close timber, straight runs joined by
 *   bends, a hit on every straight (a roller, a gap between the trunks, a popper, a log, a gate
 *   of stumps), the trees standing right at its edges;
 * - gap lines: down the open gaps between the lines, a chain of jibs and jumps chosen by the
 *   world: fallen logs, short deadfall, burn stumps and old fence lines where trees or pastures
 *   grow; wind lips on the lee side of the cross-slope, natural hips, poppers and snow tables
 *   everywhere the snow lies.
 *
 * Laid last, on ground nothing else uses: every lane, landform, kicker and line laid before stays
 * exactly where it was (nothing is taken away, only added). The central fall line stays open.
 * Every take-off is flown at 10, 15 and 20 m/s before it is laid. Reads only the seed and the
 * seed-made landforms, so the picture thread lays the very same layer.
 */

/** A winding trail through the trees (carried by its glade, FeaturePlacer plants around it). */
export interface Trail {
  /** Lateral centre the trail swings about. */
  l0: number;
  /** How far it swings to either side, metres. */
  a: number;
  /** Where the trail's pattern starts along its glade (metres before the glade's start). */
  phase: number;
}

/** Straight runs (one hit each) and the bends between them, metres along the run. */
export const TRAIL_STRAIGHT = 28, TRAIL_BEND = 26;
const TRAIL_PERIOD = 2 * (TRAIL_STRAIGHT + TRAIL_BEND);
/** Half-width cut through the trees, and how far out the close timber lines it. */
export const TRAIL_CLEAR = 4, TRAIL_LINING = 11;
/** How likely a lining cell holds a trunk (a glade is 0.22 to 0.32: the trail runs through close timber). */
export const TRAIL_LINING_P = 0.85;

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** The trail's centre at distance u along its glade. */
export function trailAt(t: Trail, u: number): number {
  let q = (u + t.phase) % TRAIL_PERIOD;
  if (q < 0) q += TRAIL_PERIOD;
  const S = TRAIL_STRAIGHT, T = TRAIL_BEND;
  if (q < S) return t.l0 + t.a;
  if (q < S + T) return t.l0 + t.a - 2 * t.a * smooth((q - S) / T);
  if (q < 2 * S + T) return t.l0 - t.a;
  return t.l0 - t.a + 2 * t.a * smooth((q - 2 * S - T) / T);
}

/** Landforms whose snow reaches out past their width. */
const REACHES = new Set(['spine', 'couloir', 'halfpipe', 'windLip', 'quarter', 'rockBand', 'crevasse', 'cliff']);
/** Worlds whose timber can carry a trail. */
const FOREST = new Set(['japan', 'glades', 'pillows', 'course', 'cliffs', 'gully']);
/**
 * Left as they are: the two parks, and the steep spine and couloir faces, which are a course of
 * their own walls and drops already (a hit dropped onto a 40 degree face only throws a fast
 * rider into a long air: "I always fly down").
 */
const SKIP = new Set(['shredverse', 'railyard', 'spines', 'couloirs']);

/** What a gap line may be built of: a hit's maker and how often it is picked. */
type Item = 'log' | 'deadfall' | 'stumps' | 'fence' | 'popper' | 'table' | 'hip' | 'roller' | 'lip';
const PALETTE: Record<'forest' | 'timber' | 'open' | 'ice', readonly (readonly [Item, number])[]> = {
  timber: [['log', 0.06], ['stumps', 0.08], ['popper', 0.2], ['table', 0.22], ['hip', 0.14], ['roller', 0.18], ['lip', 0.12]],
  forest: [['log', 0.2], ['deadfall', 0.1], ['stumps', 0.1], ['popper', 0.15], ['table', 0.15], ['hip', 0.1], ['roller', 0.1], ['lip', 0.1]],
  open: [['lip', 0.26], ['hip', 0.18], ['popper', 0.14], ['table', 0.14], ['fence', 0.16], ['roller', 0.12]],
  ice: [['lip', 0.3], ['popper', 0.3], ['hip', 0.2], ['table', 0.2]],
};
/** Gap columns across a face, from its centre (the four lines sit near ±28 and ±74). */
const COLUMNS: readonly number[] = [-51, 51, -87, 87, 0];
/** Lateral shifts tried around a gap column, metres. */
const SHIFTS: readonly number[] = [0, -6, 6, -12, 12];
/** A footprint keeps this far inside its own face (the seams carry the neighbours' kickers). */
const FACE_HALF = 92;
/** Along a section: the first and last metres stay clear for the sections around it. */
const TOP = 10, END = 252;
/** Worlds with benches and clearings where a little tarn may lie, how often a section gets one, the steepest grade it lies on and its shore bank, metres. */
const TARNS = new Set(['bowl', 'pillows', 'japan', 'glades', 'course', 'gully', 'cliffs', 'ridge']);
const TARN_P = 0.75, TARN_GRADE = 0.42, TARN_SHORE = 2;
/** Most link hits a section gets, and what a link may be (small: it carries the flow on). */
const MAX_LINKS = 8, LINK_ITEMS: readonly Item[] = ['popper', 'roller', 'table', 'log'];
/** Most snow-capped stumps the layer adds to a section (they share the boulder budget of a row). */
const MAX_STUMPS = 6;

/** Room kept open either side of a face's open fall line for the turns of a cruising rider, metres. */
const CRUISE_ROOM = 12;

/** The least a table's or a hip's lip must point up out of the horizon over a board's length, radians. */
const LIP_UP = 0.18;
/** Flight check: the snow must take a straight take-off at each speed within these limits (m/s into the slope). */
const SPEEDS: readonly number[] = [10, 15, 20], INTO: readonly number[] = [12, 12, 16.5];

/**
 * Lays section k of face b its wild layer. `free` answers whether a footprint is clear of all
 * that is laid so far (and of the open fall line); what passes is handed to `take`.
 */
export function designWild(fp: FeaturePlacer, k: number, b: number, laid: readonly Feature[], free: (f: Feature) => boolean, take: (f: Feature) => void): void {
  const zone = fp.freeZone(k, b);
  if (!zone || SKIP.has(zone) || k < 1) return;
  const L = fp.sectionLength, s0 = k * L, bc = fp.bandCenter(b);
  const rnd = (i: number): number => (fp.bandRand(b, 0x5e1000 + k * 4096 + i) >>> 8) / 16777216;
  let n = 0, stumps = 0;
  // (the birch wood lies over rock-free ground: no burn there, so no stumps)
  const maxStumps = zone === 'japan' ? 0 : MAX_STUMPS;
  const mk = (kind: FeatureKind, s: number, l: number): Feature => ({
    kind, id: 2 ** 45 + (k * 256 + n++) * 65536 + (b + 32768), s, lateral: l, length: 0, width: 0, height: 0, inRun: 0, deck: 0,
    landing: 0, knuckleHeight: 0, count: 0, side: 1, topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false, natural: true, wild: true,
  });
  const inside = (f: Feature): boolean => f.s >= s0 + TOP && f.s + f.length <= s0 + END && Math.abs(f.lateral - bc) + f.width / 2 <= FACE_HALF;
  /**
   * The open fall line down the middle of the face stays open, with room either side for the turns
   * of a rider cruising it (one swinging a few metres out of it is not thrown off a hip).
   */
  const offCorridor = (f: Feature): boolean => {
    for (let u = 0; u <= f.length; u += 6) {
      const s = f.s + Math.min(u, f.length);
      if (Math.abs(f.lateral - fp.corridorCenter(s, b)) < fp.corridorHalf(s) + f.width / 2 + CRUISE_ROOM) return false;
    }
    return true;
  };
  /**
   * Flies a take-off at 10, 15 and 20 m/s over the ground it would make (seed landforms plus
   * itself); returns how far along the run the fastest one came down, or NaN if any lands too hard.
   */
  const near: Feature[] = [];
  const lands = (f: Feature): number => {
    const l = f.lateral, lipS = f.s + f.inRun - 0.05, cp = Math.cos(fp.pitchAt(lipS));
    // (the snow the flight crosses: the landforms, itself, and whatever was laid in its way)
    near.length = 0;
    for (const g of laid) if (g.kind !== 'glade' && g.s < f.s + 90 && g.s + g.length > f.s && Math.abs(g.lateral - l) < g.width / 2 + 40 + (g.kind === 'couloir' ? g.deck + 16 : 0)) near.push(g); // (a gorge's rims reach far past its floor)
    const at = (s: number): number => {
      let y = fp.runY(s) + fp.groundOffset(s, l) + fp.heightAt(f, s - f.s, l);
      for (let i = 0; i < near.length; i++) y += fp.heightAt(near[i]!, s - near[i]!.s, l);
      return y;
    };
    // (read the way the terrain mesh carries it: a vertex every metre, straight between)
    const h = (s: number): number => { const i = Math.floor(s), w = s - i; return at(i) * (1 - w) + at(i + 1) * w; };
    const slope = (s: number): number => (h(s + 0.5) - h(s - 0.5)) / cp;
    const a = Math.atan(slope(lipS - 0.5));
    // A snow table or a hip only throws a rider where its lip points up into the sky: on a steep
    // face it is a bump that powder rolls over (cliffs and poppers do the work there).
    // (over a board's length: a kink in its last metre is soaked up by the legs, nobody leaves the snow)
    if (f.kind !== 'cliff' && Math.atan((h(lipS) - h(lipS - 1.6)) / 1.6 / cp) < LIP_UP) return NaN;
    let far = lipS;
    for (let i = 0; i < SPEEDS.length; i++) {
      const v = SPEEDS[i]!, vx = v * Math.cos(a);
      let vy = v * Math.sin(a), x = 0, y = h(lipS), s = lipS, t = 0;
      for (; t < 6; t += 0.02) { vy -= 9.81 * 0.02; x += vx * 0.02; y += vy * 0.02; s = lipS + x / cp; if (t > 0.1 && y <= h(s)) break; }
      if (t >= 6) return NaN;
      const gs = slope(s);
      if (Math.abs((-gs * vx + vy) / Math.hypot(gs, 1)) > INTO[i]!) return NaN;
      far = Math.max(far, s);
    }
    // (it comes down in its own section: the next one's hits are not laid yet)
    return far < s0 + L - 4 ? far : NaN;
  };
  /** Where the layer's take-offs throw their riders (to the farthest touchdown and a run-out): nothing of its own goes there. */
  const flights: number[] = [];
  const inFlight = (f: Feature): boolean => {
    for (let i = 0; i < flights.length; i += 4) {
      if (f.s < flights[i + 1]! && f.s + f.length > flights[i]! && Math.abs(f.lateral - flights[i + 2]!) < flights[i + 3]! + f.width / 2) return true;
    }
    return false;
  };
  /** The snow on a steep stage is too steep for a rail (nobody fenced it, no board holds it). */
  const steepAt = (s: number, l: number): boolean => fp.stageAt(s, l) === 'steep';
  const ok = (f: Feature): boolean => inside(f) && offCorridor(f) && free(f);

  // --- Makers (each returns the features of one hit, not yet laid) ---------------------------
  const popper = (s: number, l: number, D: number, w = 10): Feature[] => {
    const f = mk('cliff', s, l);
    f.height = D; f.width = w;
    f.inRun = 6 + D * 2; f.landing = 10 + D * 5.5; f.deck = 6 + D * 2;
    f.length = f.inRun + 0.8 + f.landing + f.deck;
    if (zone === 'glacier') f.ice = true; // (a small serac step: blue ice, snow to land in)
    return [f];
  };
  /**
   * Ramp length per metre of height that still throws the rider up into the sky on this pitch
   * (rise per metre down the run): on a steep face the crew builds a short, steep ramp.
   */
  const ramp = (s: number, l: number): number => {
    const grade = Math.tan(fp.pitchAt(s)) + (fp.groundOffset(s - 8, l) - fp.groundOffset(s, l)) / 8;
    return Math.max(2.2, Math.min(4.2, 2 / (grade + 0.3)));
  };
  const table = (s: number, l: number, H: number, w = 8): Feature[] => {
    const f = mk('tabletop', s, l);
    f.height = H; f.width = w;
    f.inRun = H * ramp(s + H * 3, l); f.deck = 4 + H * 2.6; f.landing = H * 6;
    f.length = f.inRun + f.deck + f.landing;
    return [f];
  };
  const hip = (s: number, l: number, H: number): Feature[] => {
    const f = mk('hip', s, l);
    f.height = H; f.width = 12;
    f.inRun = H * ramp(s + H * 3, l); f.landing = H * 7;
    f.length = f.inRun + f.landing;
    return [f];
  };
  const roller = (s: number, l: number, H: number, w = 7): Feature[] => {
    const f = mk('roller', s, l);
    f.height = H; f.width = w; f.length = 9 + H * 3;
    return [f];
  };
  /** A wind lip on the lee of the cross-slope: it faces the side the ground falls away to. */
  const lip = (s: number, l: number, H: number): Feature[] => {
    const f = mk('windLip', s, l);
    const across = fp.groundOffset(s + 15, l - 8) - fp.groundOffset(s + 15, l + 8);
    f.side = across >= 0 ? 1 : -1;
    f.height = H; f.length = 30; f.width = 10;
    return [f];
  };
  /** A fallen trunk down the fall line, drifted in at its root end. */
  const log = (s: number, l: number, len: number, top: number, end: number): Feature[] => {
    const f = mk('rail', s, l);
    f.length = len; f.width = 1.2; f.topStart = top; f.topEnd = end;
    return [f];
  };
  /** Pieces joined end to end into one line (one id, ridden as one grind). */
  const strung = (look: LineLook | undefined, s: number, l: number, count: number, len: number, skew: (j: number) => number, tops: (j: number) => number): Feature[] => {
    const out: Feature[] = [];
    let at = s, lat = l, top = 0.15, line = 0;
    for (let j = 0; j < count; j++) {
      const sk = skew(j);
      const f = mk('rail', at, lat + sk / 2);
      if (j === 0) line = f.id;
      f.length = len; f.width = 1.2 + Math.abs(sk); f.skew = sk;
      f.topStart = top; f.topEnd = tops(j);
      f.line = line; f.piece = j; f.pieces = count;
      if (look) f.look = look;
      at += len; lat += sk; top = f.topEnd;
      out.push(f);
    }
    return out;
  };
  /** Snow-capped burn stumps in a zigzag down the fall line: ollie from cap to cap. */
  const stumpRow = (s: number, l: number, count: number, i: number): Feature[] => {
    const out: Feature[] = [];
    for (let j = 0; j < count; j++) {
      const f = mk('rail', s + j * 6, l + (j % 2 === 0 ? -1.6 : 1.6));
      const H = 0.9 + rnd(i * 8 + j) * 0.7; // (as the course stumps: a trunk at least knee high under its cap)
      f.length = 1.6; f.width = 1.8; f.topStart = f.topEnd = H; f.stump = H;
      out.push(f);
    }
    return out;
  };

  /** One gap-line hit of kind `item` starting at s, or null where the world or the ground has no room for it. */
  const build = (item: Item, s: number, l: number, i: number): Feature[] | null => {
    const r = (j: number): number => rnd(i * 32 + j);
    switch (item) {
      case 'log': return steepAt(s, l) ? null : log(s, l, 8 + r(1) * 5, 0.45 + r(2) * 0.2, 0.4 + r(3) * 0.35);
      case 'deadfall': return steepAt(s, l) ? null : strung(undefined, s, l, 2 + Math.floor(r(1) * 2), 9 + r(2) * 2, (j) => (j === 0 ? 0 : (r(3 + j) - 0.5) * 1.8), (j) => 0.45 + r(6 + j) * 0.2);
      case 'stumps': return stumps + 3 > maxStumps ? null : stumpRow(s, l, 3, i);
      case 'fence': {
        if (steepAt(s, l)) return null;
        // An old avalanche fence slants across a bowl; a pasture fence wanders down a ridge.
        if (r(1) < 0.5) { const sd = r(2) < 0.5 ? -1 : 1, bays = 3 + Math.floor(r(3) * 2); return strung('avyFence', s, l, bays, 8, () => sd * 2.4, (j) => (j === bays - 1 ? 0.55 : 0.9)); }
        const bays = 3 + Math.floor(r(3) * 3);
        return strung('pasture', s, l, bays, 10, (j) => (r(4 + j) - 0.5) * 1.4, (j) => (j === bays - 1 ? 0.6 : 1));
      }
      case 'popper': return popper(s, l, 1.3 + r(1) * 0.9);
      case 'table': return table(s, l, 1.2 + r(1) * 0.8);
      case 'hip': return hip(s, l, 1.1 + r(1) * 0.6);
      case 'roller': return roller(s, l, 0.8 + r(1) * 0.6);
      // (a wind lip forms on the lee of a crest: out at the edges of the face, not in its middle)
      case 'lip': return Math.abs(l - bc) < 80 ? null : lip(s, l, 1 + r(1) * 0.4);
    }
  };
  /** Lays a hit if every piece of it fits (and every take-off lands); true if it did. */
  const lay = (fs: Feature[] | null): number => {
    if (!fs) return NaN;
    for (const f of fs) if (inFlight(f) || !ok(f)) return NaN;
    let reach = fs.reduce((e, f) => Math.max(e, f.s + f.length), 0);
    for (const f of fs) {
      if (f.kind !== 'cliff' && f.kind !== 'tabletop' && f.kind !== 'hip') continue;
      const far = lands(f);
      if (Number.isNaN(far)) return NaN;
      // (its flight and run-out are kept clear of the layer's own later hits)
      flights.push(f.s, far + 8, f.lateral, f.width / 2 + 3);
      reach = Math.max(reach, far + 8);
    }
    // (a line is checked as one: its pieces must not be laid half)
    for (const f of fs) { take(f); if (f.stump) stumps++; }
    return reach;
  };

  // --- A tree trail ---------------------------------------------------------------------------
  let trailL = NaN;
  if (FOREST.has(zone)) trailL = layTrail();

  // --- Gap lines ------------------------------------------------------------------------------
  // (the birch wood and the glades already lie full of fallen trunks: their gaps get the jumps)
  const pal = zone === 'glacier' ? PALETTE.ice : zone === 'japan' || zone === 'glades' ? PALETTE.timber : FOREST.has(zone) ? PALETTE.forest : PALETTE.open;
  const total = pal.reduce((a, [, w]) => a + w, 0);
  const pick = (x: number): Item => {
    let acc = 0;
    for (const [it, w] of pal) { acc += w / total; if (x < acc) return it; }
    return pal[pal.length - 1]![0];
  };
  for (let c = 0; c < COLUMNS.length; c++) {
    const col = bc + COLUMNS[c]!;
    if (Math.abs(col - trailL) < 22) continue; // (the trail has this gap)
    let s = s0 + TOP + rnd(100 + c) * 18, tries = 0, last: Item | null = null;
    while (s < s0 + END - 8 && tries < 60) {
      const i = c * 64 + tries++;
      let item = pick(rnd(200 + i));
      if (item === last) item = pick((rnd(200 + i) + 0.37) % 1); // (a line varies: never the same hit twice running)
      // (the gap is searched a little to either side for the open ground between the lines' hits)
      const l0 = col + (rnd(300 + i) - 0.5) * 6;
      let end = NaN;
      for (let j = 0; j < SHIFTS.length && Number.isNaN(end); j++) {
        const l = l0 + SHIFTS[j]!;
        if (Math.abs(l - bc) < FACE_HALF - 3) end = lay(build(item, s, l, i));
      }
      if (!Number.isNaN(end)) {
        s = end + 4 + rnd(400 + i) * 8;
        last = item;
      } else s += 7;
    }
  }

  // --- Links: a hit that runs out onto nothing gets the next one -------------------------------
  // A line of the world's own (a trunk line, a fence, a drop, a kicker's landing, a pillow stack)
  // that ends with open snow below it gets a small hit 6 to 14 m past its end, on its own line, so
  // the rider flows from one into the next: grind off the rail, pop the lip, land, pop again.
  {
    const ends = new Map<number, { e: number; l: number }>();
    for (const f of laid) {
      // (the world's rail lines and drops; a monster's shaped snow is left as it is built)
      if (f.wild || f.stump || !(f.line !== undefined || f.kind === 'cliff')) continue;
      const key = f.line ?? f.id, o = ends.get(key);
      if (!o || f.s + f.length > o.e) ends.set(key, { e: f.s + f.length, l: f.lateral + (f.skew ?? 0) / 2 });
    }
    let links = 0;
    for (const [key, { e, l }] of ends) {
      if (links >= MAX_LINKS) break;
      let next = false;
      for (const g of laid) {
        if ((g.line ?? g.id) === key || g.kind === 'glade' || g.kind === 'couloir') continue;
        if (g.s >= e - 5 && g.s <= e + 30 && Math.abs(g.lateral - l) < Math.max(10, g.width / 2 + 4)) { next = true; break; }
      }
      if (next) continue;
      for (const g of laid) if (g.sculpt && g.s < e + 80 && g.s + g.length > e - 20 && Math.abs(g.lateral - l) < g.width / 2 + 30) { next = true; break; }
      if (next) continue;
      const i = 0x4000 + links * 16 + (key % 997);
      linking: for (const gap of [6, 10, 14]) for (const item of LINK_ITEMS) {
        if (!Number.isNaN(lay(build(item, e + gap, l, i)))) { links++; break linking; }
      }
    }
  }

  // --- A little tarn: laid last, in the room every hit and its flight left free -----------------
  if (TARNS.has(zone) && rnd(0x6ff0) < TARN_P) layTarn();

  /**
   * A little tarn on the gentlest bench of the face that has room: open water lying in a snow basin
   * below its shore (FeaturePlacer sinks and shapes it), the kind of quiet pool a cirque or a forest
   * clearing holds: a little lake where the room is, a pool where only a pool fits. Returns it, or
   * null where no bench is gentle and free enough.
   */
  function layTarn(): Feature | null {
    for (let size = 0; size < 2; size++) {
      const t = size === 0
        ? tryTarn(11 + rnd(6) * 7, 9 + rnd(7) * 7, 7)
        : tryTarn(8 + rnd(6) * 5, 7 + rnd(7) * 4, 6);
      if (t) return t;
    }
    return null;
  }
  function tryTarn(len: number, width: number, bank: number): Feature | null {
    const H = (s: number, l: number): number => fp.runY(s) + fp.groundOffset(s, l);
    // (one footprint tried at every spot, its shore bank counted in: the tarn itself is made once)
    const cand = mk('pond', 0, 0);
    n--;
    cand.length = bank * 2 + len; cand.width = width + TARN_SHORE * 2;
    let bestS = NaN, bestL = NaN, bestGrade = TARN_GRADE;
    for (let c = -84; c <= 84; c += 6) {
      for (let u = TOP + 12; u + cand.length <= END - 12; u += 9) {
        const s = s0 + u, l = bc + c + (rnd(0x7000 + (c + 84) * 256 + u) - 0.5) * 4;
        // (water lies only on a bench: gentle down the fall line and across it)
        const mid = s + bank + len / 2;
        const down = (H(s, l) - H(s + cand.length, l)) / cand.length;
        if (down >= bestGrade) continue;
        const grade = Math.max(down, Math.abs(H(mid, l - width / 2 - 6) - H(mid, l + width / 2 + 6)) / (width + 12));
        if (grade >= bestGrade) continue;
        cand.s = s; cand.lateral = l;
        if (!inFlight(cand) && ok(cand)) { bestS = s; bestL = l; bestGrade = grade; }
      }
    }
    if (Number.isNaN(bestS)) return null;
    const t = mk('pond', bestS, bestL);
    t.inRun = bank; t.deck = len; t.landing = bank; t.width = width; t.length = bank * 2 + len;
    take(t);
    return t;
  }

  /**
   * Finds the longest stretch of a gap where a trail fits (nothing laid in its cut, timber on
   * either side), lays its glade and a hit on every straight; returns its lateral centre or NaN.
   */
  function layTrail(): number {
    let best: { t: Trail; from: number; to: number } | null = null;
    const order = [0, 1, 2, 3].sort((x, y) => rnd(10 + x) - rnd(10 + y));
    const cols = order.map((i) => [-51, 51, -84, 84][i]!);
    search: for (const c of cols) for (const a of [5, 3.5]) {
      const t: Trail = { l0: bc + c + (rnd(20 + c) - 0.5) * 4, a, phase: rnd(30 + c) * TRAIL_PERIOD };
      let runFrom = -1;
      for (let u = TOP; u <= END; u += 3) {
        const s = s0 + u, l = trailAt(t, u - TOP);
        let clear = Math.abs(l - fp.corridorCenter(s, b)) > fp.corridorHalf(s) + TRAIL_CLEAR + 8;
        for (let i = 0; clear && i < laid.length; i++) {
          const g = laid[i]!;
          if (g.kind === 'glade' || s < g.s - 3 || s > g.s + g.length + 3) continue;
          if (Math.abs(l - g.lateral) < g.width / 2 + TRAIL_CLEAR + 1.5) clear = false;
          // (a landform reaches past its width: a gully rim, a spine flank, a couloir wall)
          else if (REACHES.has(g.kind) && Math.abs(l - g.lateral) < g.width / 2 + 40 && (Math.abs(fp.heightAt(g, s - g.s, l - TRAIL_CLEAR)) > 0.5 || Math.abs(fp.heightAt(g, s - g.s, l + TRAIL_CLEAR)) > 0.5)) clear = false;
        }
        if (clear && runFrom < 0) runFrom = u;
        if ((!clear || u + 3 > END) && runFrom >= 0) {
          const to = clear ? u : u - 3;
          if (to - runFrom > (best ? best.to - best.from : 99)) best = { t, from: runFrom, to };
          runFrom = -1;
        }
      }
      if (best && best.to - best.from > 200) break search; // (near the whole section: good enough)
    }
    if (!best) return NaN;
    const { t, from, to } = best;
    // (the trail's pattern is laid from the glade's start: shift its phase so the same bends stay put)
    const trail: Trail = { l0: t.l0, a: t.a, phase: t.phase + (from - TOP) };
    const g = mk('glade', s0 + from, t.l0);
    g.length = to - from; g.width = 2 * (t.a + TRAIL_LINING); g.count = 1; g.trail = trail;
    take(g);
    // A hit on each straight: its middle is where the trail runs dead straight down the fall line.
    const recipe: Item[] = ['roller', 'table', 'log', 'popper', 'stumps', 'roller', 'log', 'table'];
    const rot = Math.floor(rnd(40) * recipe.length);
    let h = 0;
    for (let u = 0; u < g.length; u += 1) {
      const q = (((u + trail.phase) % TRAIL_PERIOD) + TRAIL_PERIOD) % TRAIL_PERIOD;
      if (Math.abs(q - TRAIL_STRAIGHT / 2) > 0.5 && Math.abs(q - (1.5 * TRAIL_STRAIGHT + TRAIL_BEND)) > 0.5) continue;
      const mid = g.s + u, l = trailAt(trail, u);
      const item = recipe[(rot + h) % recipe.length]!;
      const i = 900 + h++;
      const r = (j: number): number => rnd(i * 32 + j);
      // (trail hits are small: the timber is close and the next bend comes soon)
      const make = (it: Item, m: number): Feature[] | null =>
        it === 'roller' ? roller(m - 6, l, 0.8 + r(1) * 0.5, 6)
        : it === 'table' ? table(m - 8, l, 1.1 + r(1) * 0.4, 7)
        : it === 'log' ? (steepAt(m, l) ? null : log(m - 6, l, 9 + r(1) * 3, 0.4, 0.45 + r(2) * 0.25))
        : it === 'popper' ? popper(m - 8, l, 1.1 + r(1) * 0.4, 8)
        : stumps + 2 > maxStumps ? null : stumpGate(m, l, i);
      // (where the slope or the snow has no room for it, the straight gets a log, a roller or a popper
      // instead: a straight is never left empty)
      // (and where another hit already stands there, it moves a few metres along the straight)
      fit: for (const m of [mid, mid - 7, mid + 7]) for (const it of [item, item === 'roller' ? 'log' : 'roller', 'log', 'popper'] as const) {
        const fs = make(it, m);
        if (fs && fs.every((f) => f.s >= g.s && f.s + Math.min(f.length, 20) <= g.s + g.length) && !Number.isNaN(lay(fs))) break fit;
      }
      u += TRAIL_STRAIGHT; // (the next straight is a bend away)
    }
    return t.l0;
  }
  /** Two stumps either side of the trail: a gate to slip through or to ollie onto. */
  function stumpGate(mid: number, l: number, i: number): Feature[] {
    return [-1, 1].map((sd, j) => {
      const f = mk('rail', mid - 0.8, l + sd * (TRAIL_CLEAR - 0.6));
      const H = 0.9 + rnd(i * 32 + 5 + j) * 0.4;
      f.length = 1.6; f.width = 1.8; f.topStart = f.topEnd = H; f.stump = H;
      return f;
    });
  }
}

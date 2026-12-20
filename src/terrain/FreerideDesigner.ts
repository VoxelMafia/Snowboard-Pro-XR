import { designLineKicker } from './BackcountryKickers';
import type { Feature, FeatureKind, FeaturePlacer, LineLook } from './FeaturePlacer';

/**
 * Freeride faces cycle through the kinds of terrain the big backcountry films and events are
 * shot on. Each 260 m of a face is one zone, laid out as four lines side by side so the rider
 * picks a way down and every hit leads into the next:
 *
 * - spines:  an Alaska-style fluted wall, knife ridges running down a steep face, drops at its foot.
 * - course:  a backcountry-freestyle face, densely packed: pillow line, drop line, spine and
 *            transfer line, tree line with stepped drops.
 * - cliffs:  a cliff band across the face with ways through, then drops in three sizes.
 * - pillows: a pillow field, stack after stack with small steps between.
 * - gully:   twin natural halfpipes with wind-lip rims.
 * - glades:  deep-snow trees spaced to flow through, with pillows and poppers (also the breather).
 * - couloirs: alpine chutes between granite walls, a drop-in at the top, a powder apron below.
 * - japan:   tree powder: the deepest snow, evenly spaced trees right across the face, small
 *            pillows and poppers everywhere, no rock.
 * - bowl:    a wide treeless amphitheatre, wind lips along both rims, one long open pitch.
 * - ridge:   a crest to ride with corniced edges, dropping off either side onto steep flanks.
 * - glacier: a glacier tongue: the bergschrund to jump at the top, a crevasse field with snow
 *            bridges, blue serac drops; no trees, no rock.
 * - shredverse: the dream booter zone of the big snowboard films: a line of big backcountry
 *            booters, a kicker line, a corridor of snow walls to wall-ride, hips and a spine
 *            transfer, all shaped from snow (no dye, no rails) in the deepest, whitest powder.
 * - gorge:   a ravine cut down the fall line between granite walls: ride its floor (a snow
 *            bridge over a slot, the creek's drifts) or its rims (wind lips to transfer across),
 *            and pass under or grind the log and rope bridges slung from rim to rim.
 * - railyard: crazy rails: four long combo lanes of orange and purple steel tubes down the face,
 *            each a chain of S-curves, rainbows, down-flat-downs and kinks with short gaps to
 *            transfer across, one rail after another from the top of the section to the bottom.
 *
 * Tree worlds carry fallen trunks to ride like rails and snag kickers (a dead tree leaning out of
 * a powder kicker); the glacier has a meltwater pool, the
 * glades a tarn and the shredverse a pond skim: open water to plane across at speed, wherever
 * the ground there is gentle enough to hold it.
 */
export type FreeZone = 'spines' | 'course' | 'cliffs' | 'pillows' | 'gully' | 'glades' | 'couloirs' | 'japan' | 'bowl' | 'ridge' | 'glacier' | 'shredverse' | 'railyard' | 'gorge';

/** The resort layout's faces keep the original rotation. */
const RESORT_CYCLE: readonly FreeZone[] = ['spines', 'course', 'cliffs', 'pillows', 'course', 'gully', 'glades'];
/** Backcountry: the twelve worlds. */
const WORLDS: readonly FreeZone[] = ['spines', 'course', 'cliffs', 'japan', 'couloirs', 'pillows', 'bowl', 'shredverse', 'ridge', 'glacier', 'gully', 'glades', 'railyard', 'gorge'];
/** The first 1.3 km from the summit, above the stages: a fixed opening order (rotated per face). */
const OPENING: readonly FreeZone[] = ['spines', 'course', 'cliffs', 'japan', 'couloirs', 'pillows', 'bowl', 'shredverse', 'ridge', 'glacier', 'gully', 'glades', 'course'];

export function freeZoneOf(fp: FeaturePlacer, k: number, b: number): FreeZone | null {
  if (k < 1 || !fp.isFreeride(b)) return null;
  // (Only the resort layout paces itself with a forced tree breather every fourth section.)
  if (fp.resortMode && fp.isBreather(k)) return 'glades';
  const CYCLE = fp.resortMode ? RESORT_CYCLE : OPENING;
  const off = b === -1 ? 0 : fp.bandRand(b, 0xf2e) % CYCLE.length;
  // Each lap of the cycle starts somewhere else in it, so the order never settles into a
  // pattern the rider can learn; the first lap from the summit is always the same.
  const at = (j: number): FreeZone => {
    const lap = Math.floor((j - 1) / CYCLE.length);
    const shift = fp.resortMode || lap === 0 ? 0 : fp.bandRand(b, 0x1a9 + lap) % CYCLE.length;
    return CYCLE[(j - 1 + off + shift) % CYCLE.length]!;
  };
  if (fp.resortMode) return at(k);
  // Backcountry: the opening order from the summit, then the mountain decides and every world
  // comes round as soon as its terrain does.
  return stagedZone(fp, b, k, (j) => {
    const z = at(j);
    // (never the same world twice running: a reshuffled lap can start where the last one ended)
    return j > 1 && at(j - 1) === z ? CYCLE[(CYCLE.indexOf(z) + 2) % CYCLE.length]! : z;
  });
}

/**
 * Which worlds each stage of the mountain can carry, the way a real mountain does: spines,
 * couloirs and cliffs on headwalls, bowls, ridges and gullies on the rollovers, pillows and tree
 * powder on the shelves. Most worlds fit more than one stage, so none waits long for its terrain.
 */
const STAGE_WORLDS: Record<'steep' | 'mid' | 'mellow', readonly FreeZone[]> = {
  steep: ['spines', 'couloirs', 'cliffs', 'course', 'ridge', 'gorge'],
  mid: ['bowl', 'shredverse', 'ridge', 'glacier', 'gully', 'course', 'pillows', 'railyard', 'gorge'],
  mellow: ['pillows', 'japan', 'glades', 'bowl', 'gully', 'railyard'],
};

/**
 * What each world asks of the rider, for pacing the run the way the big lines are paced: what
 * kind of riding it is (drops, air, rails, transitions, flowing powder) and how hard it hits
 * (1 a breather, 3 a set piece). Two worlds of one kind never follow each other if the stage has
 * another, and after two hard worlds comes a breather, after a breather a set piece: tension and
 * release, so the ride keeps its flow and keeps surprising.
 */
const CHARACTER: Record<FreeZone, { kind: 'drop' | 'air' | 'rail' | 'hip' | 'powder' | 'canyon'; hit: 1 | 2 | 3 }> = {
  spines: { kind: 'drop', hit: 3 }, couloirs: { kind: 'drop', hit: 3 }, cliffs: { kind: 'drop', hit: 3 },
  glacier: { kind: 'drop', hit: 2 }, ridge: { kind: 'drop', hit: 2 },
  course: { kind: 'air', hit: 3 }, shredverse: { kind: 'air', hit: 3 },
  railyard: { kind: 'rail', hit: 2 },
  gully: { kind: 'hip', hit: 2 }, bowl: { kind: 'hip', hit: 1 },
  pillows: { kind: 'powder', hit: 2 }, japan: { kind: 'powder', hit: 1 }, glades: { kind: 'powder', hit: 1 },
  gorge: { kind: 'canyon', hit: 3 },
};

/**
 * How well world c follows the last sections at section j, in sections of waiting: the longest
 * wait still counts most (every world keeps coming round), the rhythm decides between close ones.
 */
function flowScore(c: FreeZone, j: number, seq: StageSeq): number {
  const ch = CHARACTER[c], p1 = seq.zones[j - 1], p2 = seq.zones[j - 2];
  const wait = j - seq.last.get(c)!;
  // (a world left waiting long comes back whatever the rhythm; one met within 2 km waits its turn)
  let v = wait + 3 * Math.max(0, wait - 14) - (wait < 9 ? 10 : 0);
  v -= 3 * ((seq.count.get(c) ?? 0) - j / 13); // (each world its fair share: one that fits two stages is not ridden twice as often)
  if (p1) {
    const a = CHARACTER[p1];
    if (a.kind !== ch.kind) v += 6; // contrast with the world just ridden
    if (p2 && CHARACTER[p2].kind !== ch.kind) v += 1.5;
    const load = a.hit + (p2 ? CHARACTER[p2].hit : 2);
    if (load >= 5) v += (3 - ch.hit) * 3.5; // two hard worlds: breathe
    else if (a.hit === 1) v += (ch.hit - 1) * 2; // after a breather: the next set piece
  }
  return v;
}

interface StageSeq { zones: (FreeZone | null)[]; last: Map<FreeZone, number>; count: Map<FreeZone, number> }
const stageCache = new WeakMap<FeaturePlacer, Map<number, StageSeq>>();

/**
 * World of section k on band b, built in order and cached per face. Each section takes, of the
 * worlds its stage can carry, the one the face has gone longest without (never the one just
 * ridden), so all twelve come round within the first few kilometres and keep coming round. The
 * first 1.3 km, above the stages, keeps its opening order. Each face queues unseen worlds in its own order.
 */
function stagedZone(fp: FeaturePlacer, b: number, k: number, opening: (j: number) => FreeZone): FreeZone {
  let faces = stageCache.get(fp);
  if (!faces) { faces = new Map(); stageCache.set(fp, faces); }
  let seq = faces.get(b);
  if (!seq) {
    // Never-ridden worlds queue in a face-specific shuffle (all before any ridden one).
    const order = WORLDS.map((z, i) => ({ z, r: fp.bandRand(b, 0x700 + i) }));
    order.sort((a, c) => a.r - c.r);
    seq = { zones: [null], last: new Map(order.map((o, i) => [o.z, -1000 + i])), count: new Map() };
    faces.set(b, seq);
  }
  while (seq.zones.length <= k) {
    const j = seq.zones.length;
    const st = fp.stageAt(j * fp.sectionLength + 130, fp.bandCenter(b));
    let z: FreeZone | null = null;
    if (st) {
      let best = -Infinity;
      for (const c of STAGE_WORLDS[st]) {
        if (c === seq.zones[j - 1]) continue;
        const v = flowScore(c, j, seq);
        if (v > best) { best = v; z = c; }
      }
    } else {
      // (the opening order, but never a world met in the last three sections: the cycle's
      // two course sections could meet across a face's rotation)
      z = opening(j);
      for (let i = 1; i < 4 && j - seq.last.get(z)! < 4; i++) z = opening(j + i);
    }
    seq.last.set(z!, j);
    seq.count.set(z!, (seq.count.get(z!) ?? 0) + 1);
    seq.zones.push(z);
  }
  return seq.zones[k]!;
}

/** Lateral offsets of the four lines from the face's centre. */
export const FREE_LINES: readonly number[] = [-74, -28, 28, 74];

export function designFreeride(fp: FeaturePlacer, k: number, b: number): Feature[] {
  const out: Feature[] = [];
  const zone = freeZoneOf(fp, k, b);
  if (!zone) return out;
  const L = fp.sectionLength, s0 = k * L, bc = fp.bandCenter(b);
  const d = fp.difficulty(k);
  // Stages: stretches of about 1.5 km run bigger or smaller than the last.
  const stage = 0.85 + 0.3 * ((fp.bandRand(b, 0x51 + Math.floor(k / 6)) >>> 8) / 16777216);
  const big = (1 + 0.5 * d) * (fp.resortMode ? 1 : stage);
  /** Kickers and hips grow more gently than drops, so a line's hits never run into each other. */
  const pop = 1.05; // (their lengths are fixed by the line's spacing; drops carry the escalation)
  let n = 0;
  const rnd = (i: number): number => (fp.bandRand(b, k * 257 + i) >>> 8) / 16777216;
  const lat = (line: number): number => bc + FREE_LINES[line]! + (rnd(line) - 0.5) * 10;
  // (512 ids a section: a railyard alone places some 250 tube pieces; at 64 they ran into the next section's ids)
  const mk = (kind: FeatureKind, u: number, l: number): Feature => {
    const f: Feature = {
      kind, id: 2 ** 41 + (k * 512 + n++) * 65536 + (b + 32768), s: s0 + u, lateral: l, length: 0, width: 0, height: 0, inRun: 0, deck: 0,
      landing: 0, knuckleHeight: 0, count: 0, side: 1, topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false, natural: true,
    };
    out.push(f);
    return f;
  };
  /** A drop with a clean powder landing: short approach, long steep landing. */
  const cliff = (u: number, l: number, D: number, width = 16): Feature => {
    const f = mk('cliff', u, l);
    // Bigger drops where the mountain can land them: up to 9 m on steep headwalls, 6.5 m on
    // rollovers, 5.5 m on flatter shelves. The packed course lines grow less, so one drop's
    // landing never runs into the next hit (every drop is flown at 10, 15 and 20 m/s in tests).
    const st = fp.stageAt(s0 + u, l);
    const grow = zone === 'course' ? 0.6 : 1;
    D *= 1 + grow * (st === 'steep' ? 0.4 : st === 'mid' ? 0.15 : 0);
    D = Math.min(D, st === 'steep' ? 9 : st === 'mid' ? 6.5 : 5.5);
    f.height = D; f.width = width;
    f.inRun = 6 + D * 2; f.landing = 10 + D * 5.5; f.deck = 6 + D * 2;
    f.length = f.inRun + 0.8 + f.landing + f.deck;
    return f;
  };
  const pillows = (u: number, l: number, count: number, h: number, width = 18): Feature => {
    const f = mk('pillows', u, l);
    f.count = count; f.height = h; f.width = width; f.length = 20 + count * 2;
    return f;
  };
  const spine = (u: number, l: number, h: number, len: number): Feature => {
    const f = mk('spine', u, l);
    f.height = h; f.length = len; f.width = h * 3.5;
    return f;
  };
  /** A popper: a snow-loaded rock step, to drop or to pop off. */
  const kicker = (u: number, l: number, h: number): Feature => cliff(u, l, h * 0.9, 10);
  /** A gap: a rock step with a trough under it. */
  const gap = (u: number, l: number, h: number): Feature => cliff(u, l, h * 1.3, 12);
  /** A transfer: a short spine to cross from one flank to the other. */
  const hip = (u: number, l: number, h: number): Feature => spine(u, l, h * 1.8, 34);
  const glade = (u: number, l: number, len: number, width: number): Feature => {
    const f = mk('glade', u, l);
    f.length = len; f.width = width; f.count = 1;
    return f;
  };
  /**
   * A crevasse across the line: a built-up upper lip, an open slot to clear, and the far lip D
   * lower onto a steep landing. The bergschrund (where the glacier tears from the wall) is a big one.
   */
  const crevasse = (u: number, l: number, D: number, slot: number, width: number): Feature => {
    const f = mk('crevasse', u, l);
    // (The far lip sits at least 1.8 m under the near one, so a rider at any speed clears the slot.)
    D = Math.min(Math.max(D, 2), 6);
    f.height = D; f.width = width; f.slot = slot;
    // (Its landing runs longer than a cliff's: slots open on rollovers, where riders fly further.)
    f.inRun = 6 + D * 2; f.landing = 12 + D * 7; f.deck = 6 + D * 2;
    f.length = f.inRun + slot + f.landing + f.deck;
    return f;
  };
  /** A serac: an ice cliff where the glacier breaks over a step, its face blue. */
  const serac = (u: number, l: number, D: number): Feature => {
    const f = cliff(u, l, D, 22);
    f.ice = true;
    return f;
  };
  /** A backcountry booter: a snow kicker lip H high over a gap onto a steep powder landing. */
  const booter = (u: number, l: number, H: number): Feature => {
    const f = mk('stepDown', u, l);
    f.height = H; f.width = 9;
    f.inRun = H * 4.5; f.deck = 8 + H * 2.5; f.knuckleHeight = H * 0.5; f.landing = H * 9;
    f.length = f.inRun + f.deck + 2 + f.landing;
    return f;
  };
  /** A snow kicker: a rounded table of powder to boost off and land on its far side. */
  const snowKicker = (u: number, l: number, H: number): Feature => {
    const f = mk('tabletop', u, l);
    f.height = H; f.width = 8;
    f.inRun = H * 4.2; f.deck = 4 + H * 2.6; f.landing = H * 6;
    f.length = f.inRun + f.deck + f.landing;
    return f;
  };
  /**
   * A snag kicker: powder drifted up against a dead tree into a kicker, the bleached snag leaning
   * out beside it (side: which side it stands), to boost past it the way the tree-run films do.
   */
  const snagKicker = (u: number, l: number, H: number, side: number): Feature => {
    const f = snowKicker(u, l, H);
    f.snag = side;
    // (tree runs are mellow: a long powder landing catches the rider who hits it fast)
    f.landing = 26;
    f.length = f.inRun + f.deck + f.landing;
    return f;
  };
  /**
   * A cut stump under a mushroom of snow, H metres to the top of its cap: a short rail along the
   * fall line across the cap, so an ollie onto it stalls there; its trunk is solid below.
   */
  const stump = (u: number, l: number, H: number): Feature => {
    const f = mk('rail', u, l);
    f.length = 1.6; f.width = 1.8; f.topStart = f.topEnd = H; f.stump = H;
    return f;
  };
  /** A wind-built snow wall beside the line, steep enough to wall-ride (side: which way it rises). */
  const wall = (u: number, l: number, side: number, H: number): Feature => {
    const f = mk('quarter', u, l + side * 8);
    f.side = side; f.length = 34; f.width = 10; f.height = H;
    f.inRun = 3.5; // a short transition: a wall to ride, not a ramp
    return f;
  };
  /** A natural hip: a kicker whose landing falls away to both sides. */
  const snowHip = (u: number, l: number, H: number): Feature => {
    const f = mk('hip', u, l);
    f.height = H; f.width = 12;
    f.inRun = H * 4; f.landing = H * 7;
    f.length = f.inRun + f.landing;
    return f;
  };
  /**
   * A fallen tree lying down the fall line, its trunk top `top` metres above the snow at the
   * root end and `end` at the tip: ride it like a rail, or bonk it.
   */
  const log = (u: number, l: number, len: number, top: number, end = top): Feature => {
    const f = mk('rail', u, l);
    f.length = len; f.width = 1.2; f.topStart = top; f.topEnd = end;
    return f;
  };
  /**
   * A deadfall line: three to six storm-felled trunks lying end to end down the fall line from
   * (u, l), 30 to 80 m in all, ridden as one line. The first lies drifted in, to ride straight
   * onto. Where trunks meet, the line bends a little or kinks up over a boulder; twice at most
   * the next trunk lies a short hop further on. `i` picks this line's own random numbers.
   */
  const deadfall = (u: number, l: number, i: number): void => {
    const count = 3 + Math.floor(rnd(40 + i) * 4);
    let at = u, lat = l, top = 0.12, line = 0, propped = false;
    for (let j = 0; j < count; j++) {
      const len = 10 + rnd(48 + i * 8 + j) * 2.5;
      // What follows this trunk: the end, a kink, a gap or a bend (every line has one kink and one gap).
      const joint = j === count - 1 ? 'end' : count === 3 ? (j === 0 ? 'kink' : 'gap') : j === 1 ? 'kink' : j % 2 === 0 && j > 0 ? 'gap' : 'bend';
      const skew = j === 0 ? 0 : (rnd(56 + i * 8 + j) - 0.5) * 2.4;
      const f = mk('rail', at, lat + skew / 2);
      if (j === 0) line = f.id;
      f.length = len; f.width = 1.2 + Math.abs(skew); f.skew = skew;
      f.topStart = top; f.topEnd = joint === 'kink' ? 1.35 : joint === 'gap' ? 0.55 : joint === 'end' ? 0.45 : 0.5;
      f.line = line; f.piece = j; f.pieces = count;
      if (propped) f.prop = 0.85;
      propped = joint === 'kink';
      at += len; lat += skew; top = f.topEnd;
      // Over a gap the next trunk starts low, so the board drops onto it.
      if (joint === 'gap') { at += 1.4 + rnd(64 + i * 8 + j) * 0.6; top = 0.15; }
    }
  };
  /**
   * A line of `count` straight pieces of `len` m from (u, l), each drifting `skew` m to the side
   * along its length, and `tops(j)` m above the snow at the end of piece j. The first piece starts
   * drifted in (0.15 m) so it is ridden straight onto from the snow. One line id, joined end to end.
   */
  const strung = (look: LineLook, u: number, l: number, count: number, len: number, skew: (j: number) => number, tops: (j: number) => number): void => {
    let at = u, lat = l, top = 0.15, line = 0;
    for (let j = 0; j < count; j++) {
      const sk = skew(j);
      const f = mk('rail', at, lat + sk / 2);
      if (j === 0) line = f.id;
      f.length = len; f.width = 1.2 + Math.abs(sk); f.skew = sk;
      f.topStart = top; f.topEnd = tops(j);
      f.line = line; f.piece = j; f.pieces = count; f.look = look;
      at += len; lat += sk; top = f.topEnd;
    }
  };
  /**
   * A row of old wooden avalanche fences: 3 to 5 bays of 8 m set slanting across an open face
   * (about 20 degrees off the fall line, toward `side`), boards 0.9 m above the snow, the top bay
   * drifted in. Rows lie staggered, so the end of one throws the rider at the start of the next.
   */
  const avyFence = (u: number, l: number, side: number, i: number): void => {
    const bays = 3 + Math.floor(rnd(90 + i) * 3);
    strung('avyFence', u, l, bays, 8, () => side * 2.9, (j) => (j === bays - 1 ? 0.55 : 0.9));
  };
  /** An old pasture fence down a ridge back: 7 to 12 bays of 10 m, its top rail 1 m up, wandering a little. */
  const pasture = (u: number, l: number, i: number): void => {
    const bays = 7 + Math.floor(rnd(100 + i) * 6);
    strung('pasture', u, l, bays, 10, (j) => (rnd(110 + i * 16 + j) - 0.5) * 1.6, (j) => (j === bays - 1 ? 0.6 : j === 0 ? 0.55 : 1)); // (the top bay drifted in: ridden on from the snow)
  };
  /**
   * The cable of an abandoned material ropeway, 192 m down the face: anchored low at the ruins of
   * its top station, then hung from wooden pylons every 32 m (6 m up), sagging to 4.5 m between,
   * and let down to 2.5 m over deep powder at its foot, where the rider drops off into the snow.
   */
  const cable = (u: number, l: number): void => {
    const spans = 12;
    strung('cable', u, l, spans, 16, () => 0, (j) => (j === 0 ? 2.5 : j === spans - 1 ? 2.5 : j % 2 === 1 ? 6 : 4.5));
  };
  /**
   * A crazy-rail lane: steel tube segments one after another down the face from (u, l), each a
   * shape sampled every `step` m (lateral offset, height above the snow), with a short gap between
   * segments to hop across. One line: ride it all for the line bonus. The first piece starts
   * low (0.3 m) so the lane is ollied onto from the snow.
   */
  const tubeLane = (look: LineLook, u: number, l: number, shapes: readonly (readonly (readonly [number, number])[])[], step: number): void => {
    let at = u, line = 0, j = 0, carry = 0.3, off = 0;
    const total = shapes.reduce((n, sh) => n + sh.length - 1, 0);
    for (let g = 0; g < shapes.length; g++) {
      const sh = shapes[g]!;
      // (each segment starts no higher than the last one ended, so the hop across is down onto it)
      const shift = Math.min(0, carry - sh[0]![1]);
      for (let i = 0; i + 1 < sh.length; i++) {
        const [l0, t0] = sh[i]!, [l1, t1] = sh[i + 1]!;
        const f = mk('rail', at, l + off + (l0 + l1) / 2);
        if (j === 0) line = f.id;
        f.length = step; f.skew = l1 - l0; f.width = 1.2 + Math.abs(f.skew);
        f.topStart = Math.max(0.25, t0 + shift); f.topEnd = Math.max(0.25, t1 + shift);
        f.line = line; f.piece = j++; f.pieces = total; f.look = look;
        at += step;
        carry = f.topEnd;
      }
      // (the next segment carries on from where this one ended across the face)
      off += sh[sh.length - 1]![0] - sh[0]![0];
      at += 1.8 + rnd(300 + g) * 0.6;
    }
  };
  /** Crazy-rail shapes, sampled every 3 m: [lateral offset, height above the snow]. */
  const S = 3;
  // (an S that leaves the way it came in: straight on at both ends, so a transfer off it flies true)
  const sCurve = (n: number, amp: number, h: number): [number, number][] => Array.from({ length: n + 1 }, (_, i) => [1.25 * amp * Math.sin((2 * Math.PI * i) / n) * Math.sin((Math.PI * i) / n), h]);
  const rainbow = (n: number, h: number, rise: number): [number, number][] => Array.from({ length: n + 1 }, (_, i) => [0, h + rise * Math.sin((Math.PI * i) / n)]);
  // Down, flat, down: the flat holds its height while the snow falls away under it.
  const downFlatDown = (h: number): [number, number][] => [[0, h], [0, h - 0.2], [0, h - 0.35], [0, h - 0.2], [0, h + 0.05], [0, h + 0.3], [0, h + 0.5], [0, h + 0.35], [0, h + 0.1], [0, h - 0.15]];
  // Up, flat on top, down: the tube climbs off the snow to some 3 m and drops back. On a mellow
  // stretch it truly climbs; on a steep one it runs out level over the falling snow.
  const upFlatDown = (top: number): [number, number][] => [[0, 0.5], [0, 0.5 + 0.3 * top], [0, 0.5 + 0.6 * top], [0, 0.5 + 0.85 * top], [0, 0.5 + top], [0, 0.5 + top], [0, 0.5 + top], [0, 0.3 + 0.75 * top], [0, 0.3 + 0.45 * top], [0, 0.4 + 0.15 * top]];
  // A roller coaster high off the snow: down into a dip near the snow and back up over 3 m.
  const coaster = (h: number): [number, number][] => [[0, h], [0, h + 0.4], [0, h + 0.5], [0, h + 0.1], [0, h - 0.7], [0, h - 1.3], [0, h - 1.5], [0, h - 1.1], [0, h - 0.3], [0, h + 0.4], [0, h + 0.7], [0, h + 0.3], [0, h - 0.4]];
  const kink = (side: number, h: number): [number, number][] => [[0, h], [0, h], [0, h], [side * 0.7, h], [side * 1.6, h], [side * 2.1, h], [side * 2.1, h]];
  /**
   * Open water to skim: a flat sheet `len` long and `width` wide, the ground levelled under it
   * with banks easing in above (bank metres) and out below.
   */
  const pond = (u: number, l: number, len: number, width: number, bank = 12): Feature => {
    const f = mk('pond', u, l);
    f.inRun = bank; f.deck = len; f.landing = bank; f.width = width;
    f.length = bank + len + bank;
    return f;
  };
  const lip = (u: number, l: number, h: number, side: number): Feature => {
    const f = mk('windLip', u, l);
    f.height = h; f.length = 36; f.width = 10; f.side = side;
    return f;
  };

  switch (zone) {
    case 'spines': {
      // The wall itself is fluted relief (FeaturePlacer.fluting); here: two great spines to ride
      // the crest of or slash the flanks of, and drops where the wall lets out.
      spine(20, lat(1), 4.5 * big, 110);
      spine(60, lat(2), 5.5 * big, 120);
      cliff(150, lat(0), 3 * big);
      cliff(165, lat(3), 4 * big);
      pillows(205, lat(1), 10, 1.8, 20);
      pillows(212, lat(2), 10, 1.8, 20);
      break;
    }
    case 'course': {
      for (let line = 0; line < 4; line++) {
        const l = lat(line);
        switch ((line + k) % 4) {
          case 0: // pillow line: stack, drop, stack, bigger drop, popper out
            pillows(12, l, 10, 1.7 * big);
            cliff(60, l, 2.5 * big);
            pillows(112, l, 10, 1.9 * big);
            cliff(160, l, 3.5 * big);
            kicker(222, l, 1.5);
            break;
          case 1: // drop line: two rock steps building, a transfer spine, a gap, a send
            kicker(12, l, 1.8 * pop);
            kicker(54, l, 2.2 * pop);
            hip(100, l, 1.4 * pop);
            gap(138, l, 2 * pop);
            kicker(200, l, 2.4 * pop);
            break;
          case 2: // spine and transfer line
            spine(12, l, 3.5 * big, 70);
            hip(88, l, 1.4 * pop);
            spine(132, l, 4 * big, 60);
            cliff(200, l, 2.5 * big);
            break;
          default: // tree line: stepped drops and stacks between the trunks
            glade(8, l, 240, 36);
            pillows(24, l, 8, 1.6 * big, 14);
            cliff(76, l, 2.2 * big, 12);
            pillows(132, l, 9, 1.8 * big, 14);
            kicker(190, l, 1.8 * pop);
            break;
        }
      }
      // Between the outer lines an old burn's stumps stand capped in snow: ollie, stall and drop
      // off them (the central fall line stays open). Laid after the lines, so those keep their ids.
      for (const m of [-51, 51]) {
        for (let i = 0; i < 7; i++) {
          const j = (m + 60) * 7 + i;
          const u = 22 + i * 33 + (rnd(j) - 0.5) * 14, l = bc + m + (rnd(j + 40) - 0.5) * 12;
          if (Math.abs(l - fp.corridorCenter(s0 + u, b)) < fp.corridorHalf(s0 + u) + 6) continue;
          stump(u, l, 0.9 + rnd(j + 80) * 0.9);
        }
      }
      break;
    }
    case 'cliffs': {
      // A band right across the face, broken by two chutes; below it, drops in three sizes.
      const band = mk('rockBand', 30, bc);
      band.height = 3 + 3 * d; band.width = 170;
      band.inRun = 8 + band.height * 2; band.landing = 10 + band.height * 4.5; band.deck = 8 + band.height * 2;
      band.length = band.inRun + 0.8 + band.landing + band.deck;
      band.gapA = lat(k & 1 ? 0 : 3); band.gapB = fp.corridorCenter(band.s + band.inRun, b);
      const u = 30 + band.length + 34;
      // An old pasture fence runs down the deck to the very lip of the band, on the side away
      // from the chute: grind it to the edge and fly off its end over the drop.
      const edge = band.s - s0 + band.inRun - 1, fl = Math.abs(lat(1) - band.gapB) > Math.abs(lat(2) - band.gapB) ? lat(1) : lat(2);
      strung('pasture', 4, fl, 4, (edge - 4) / 4, (j) => (rnd(120 + j) - 0.5) * 1.2, (j) => (j === 0 ? 0.55 : 1));
      cliff(u, lat(0), 2.5 * big, 20);
      cliff(u + 6, lat(1) + 8, 4 * big, 22);
      cliff(u, lat(3), Math.min(7.5, 6 * big), 24);
      pillows(Math.min(222, u + 70), lat(2), 10, 1.8 * big);
      break;
    }
    case 'pillows': {
      // Old-growth timber down both edges (the pillows stack up between the trunks), an open
      // slope between them dotted with young firs.
      glade(8, bc - 50, 240, 70);
      glade(8, bc + 70, 240, 44);
      for (let line = 0; line < 4; line++) {
        const l = lat(line), o = (line & 1) * 14;
        pillows(10 + o, l, 12, 1.8 * big, 22);
        pillows(66 + o, l, 12, 2.2 * big, 22);
        cliff(122 + o, l, 2 * big, 14);
        pillows(190 + o, l, 12, 2.4 * big, 22);
      }
      break;
    }
    case 'gully': {
      // Twin natural halfpipes: slash wall to wall, air off the wind-lip rims.
      for (const sd of [-1, 1]) {
        const g = mk('halfpipe', 16, bc + sd * 46);
        g.length = 226; g.height = 4 + 1.2 * d; g.width = 44;
        lip(40, bc + sd * 78, 1.4 * big, sd);
        lip(150, bc + sd * 80, 1.6 * big, sd);
      }
      kicker(40, bc, 2 * pop);
      hip(120, bc, 1.4 * pop);
      // A storm-felled line down each gully's floor: grind it between the wall rides.
      deadfall(158 + rnd(70) * 10, bc - 46, 5);
      deadfall(162 + rnd(71) * 10, bc + 46, 6);
      // Above them, a tube lane down each gully's floor, high over it in the middle (ride it or cruise under it).
      for (const sd of [-1, 1]) tubeLane(sd < 0 ? 'tubePurple' : 'tubeOrange', 10 + rnd(72 + sd) * 4, bc + sd * 46,
        [upFlatDown(2.5), coaster(2.7), rainbow(6, 0.8, 1.2)], S);
      break;
    }
    case 'couloirs': {
      // Three chutes side by side, each tighter and deeper-walled than the last, entered over a
      // small drop and let out onto a pillowed apron.
      for (let i = 0; i < 3; i++) {
        const l = bc + (i - 1) * 64 + (rnd(20 + i) - 0.5) * 8;
        cliff(4, l, 1.6 + 0.6 * i, 10);
        const c = mk('couloir', 44, l);
        c.height = (8 + 3 * i) * big; c.width = 13 - 2.5 * i; c.length = 150;
        pillows(204, l, 10, 1.6 * big, 22);
      }
      break;
    }
    case 'japan': {
      // One wood right across the face; between the trunks, small soft hits everywhere.
      glade(4, bc, 252, 192);
      for (let line = 0; line < 4; line++) {
        const l = lat(line), o = (line & 1) * 26;
        pillows(10 + o, l, 7, 1.2, 12);
        cliff(66 + o, l, 1.3, 10);
        pillows(120 + o, l, 8, 1.4, 12);
        // The middle lines finish over a snag kicker; the outer ones over a stump-high drop.
        if (line === 1 || line === 2) snagKicker(180 + o, l, 1.5, -1);
        else cliff(180 + o, l, 1.6, 10);
        log(40 + o, l + 11, 9, 0.55, 0.45); // fallen trunks between the lines
        log(150 + o, l + 11, 11, 0.5, 0.8);
        // Two deadfall lines on the floor of the wood, beside the outer left and inner right lines' hits (never in a landing).
        if (line % 2 === 0) deadfall(30 + rnd(30 + line) * 20, l - 14, line);
      }
      break;
    }
    case 'bowl': {
      // Nothing in the middle but snow and the old ropeway's cable: the rims carry the hits.
      for (const sd of [-1, 1]) {
        lip(20, bc + sd * 84, 1.6 * big, sd);
        lip(100, bc + sd * 80, 2 * big, sd);
        lip(180, bc + sd * 86, 1.8 * big, sd);
      }
      cable(14, bc + (rnd(80) - 0.5) * 8);
      // Avalanche fences across the open slopes either side of it, three staggered rows a side.
      for (const sd of [-1, 1]) for (let r = 0; r < 3; r++) avyFence(30 + r * 52, bc + sd * (34 + (r % 2) * 8), -sd, r + (sd > 0 ? 3 : 0));
      // Below the fences a wind-scoured slot opens either side of the cable: a transfer over a hole
      // between the middle and the rim lines, staggered so the two never line up.
      for (const sd of [-1, 1]) crevasse(sd < 0 ? 160 : 172, bc + sd * 48, 2.2 * big, 3.5, 24);
      // A crazy tube lane down each side between the fences and the rim hits: high enough in
      // places to cruise under.
      for (const sd of [-1, 1]) tubeLane(sd < 0 ? 'tubeOrange' : 'tubePurple', 8 + rnd(81 + sd) * 6, bc + sd * 60,
        [sCurve(12, 1.5 * sd, 0.8), upFlatDown(2.4 + rnd(83 + sd) * 0.6), coaster(2.6), downFlatDown(1.2), rainbow(8, 0.8, 1.4)], S);
      break;
    }
    case 'gorge': {
      // A ravine down the middle of the face, two roads through it: the floor between granite
      // walls, the rims along their tops. Bridges span it from rim to rim, low enough to grind,
      // high enough to ride under; a slot in the floor is crossed on its snow bridges or jumped.
      const H = Math.min(13, 9 * big), W = 20, rim = W / 2 + 8;
      const g = mk('couloir', 18, bc);
      g.height = H; g.width = W; g.length = 224; g.deck = 40;
      // A log fallen across it, then the old rope bridge sagging over the slot further down.
      strung('trunk', 64, bc - rim, 1, 6, () => 2 * rim, () => 0.3);
      strung('cable', 150, bc - rim, 2, 4, () => rim, (j) => (j === 0 ? H - 1.4 : 0.3));
      crevasse(112, bc, 3.2, 2.5, W);
      // Wind lips on the rims, kicking across the ravine to the far rim.
      lip(36, bc - rim - 4, 1.6 * big, 1);
      lip(176, bc + rim + 4, 1.8 * big, -1);
      // Outside the walls the face runs on: a drop and a pillow line either side.
      for (const line of [0, 3]) {
        cliff(50 + line * 10, lat(line), 3 * big, 16);
        pillows(150 + line * 8, lat(line), 9, 1.6 * big, 18);
      }
      break;
    }
    case 'ridge': {
      // A crest down the middle of the face, corniced on both edges, with drops off its flanks.
      spine(10, bc, 8 * big, 236).width = 44;
      // An old pasture fence along the back of the crest, beside its very top (not where the
      // crest falls as steep as a headwall: nobody fenced that, and no board would hold it).
      if (fp.stageAt(s0 + 130, bc) !== 'steep') pasture(16, bc + 9, 0);
      for (const sd of [-1, 1]) {
        lip(40, bc + sd * 30, 1.5 * big, sd);
        lip(140, bc + sd * 30, 1.8 * big, sd);
        cliff(70, bc + sd * 66, 3 * big, 20);
        cliff(156, bc + sd * 70, 3.2 * big, 20);
      }
      break;
    }
    case 'glacier': {
      // The bergschrund across the top in two long tears with a snow bridge between, then each
      // line through the crevasse field and over a serac step, staggered so no two hits line up
      // across the face and a bridge always leads round a slot.
      crevasse(12, bc - 52, 3 * big, 4, 80);
      crevasse(22, bc + 60, 2.5 * big, 3.5, 64);
      pond(40, bc + 8, 14, 14, 10); // a meltwater pool on the snow bridge between the tears
      for (let line = 0; line < 4; line++) {
        const l = lat(line), gap = 2.5 + rnd(line + 8) * 2;
        if (line % 2 === 0) {
          // (the serac's approach starts clear of the crevasse's landing and run-out)
          crevasse(100, l, 2 + rnd(line + 12), gap, 30);
          serac(170, l, Math.min(5, 3.5 * big)); // (the lower step: its landing runs out near the section's end)
        } else {
          serac(100, l, 3 * big);
          crevasse(196, l, 2 + rnd(line + 12), gap, 30);
        }
      }
      break;
    }
    case 'shredverse': {
      // Four lines of snow-shaped hits: kickers into a pond skim on the left, big booters, a
      // wall-ride corridor, and a spine transfer into a hip on the right. Sizes grow with the run, capped where the
      // landings still work at every speed.
      const H = Math.min(3.4, 2.4 * big);
      snowKicker(10, lat(0), Math.min(2.8, 1.3 * big));
      snowKicker(70, lat(0), Math.min(2.8, 1.6 * big));
      snowKicker(130, lat(0), Math.min(2.8, 1.9 * big));
      pond(192, lat(0) + 6, 18, 24, 10); // the pond skim at the bottom of the kicker line
      booter(12, lat(1), H * 0.85);
      booter(95, lat(1), H);
      booter(178, lat(1), H * 0.9);
      const wl = lat(2), wh = Math.min(5, 3.4 * big);
      for (let i = 0; i < 4; i++) wall(8 + i * 44, wl, i % 2 === 0 ? 1 : -1, wh);
      snowKicker(190, wl, Math.min(2.8, 1.7 * big));
      spine(10, lat(3), Math.min(6, 4 * big), 70);
      snowHip(100, lat(3), Math.min(2.2, 1.8 * big));
      wall(140, lat(3), 1, wh);
      pillows(200, lat(3), 10, 1.8, 20);
      // A crazy tube lane between the kicker line and the booters.
      tubeLane('tubeOrange', 8 + rnd(91) * 4, bc - 51, [sCurve(12, 1.2, 0.8), upFlatDown(2.3), coaster(2.5), kink(1, 0.9)], S);
      break;
    }
    case 'railyard': {
      // Four long lanes of crazy rails from the top of the section to the bottom, each its own
      // order of shapes, orange and purple turn about. A lane is ollied onto at its top.
      for (let line = 0; line < 4; line++) {
        const r = (i: number): number => rnd(400 + line * 16 + i);
        const sd = r(0) < 0.5 ? -1 : 1;
        // (every other lane rides higher off the snow all along)
        const hi = line % 2 === 1 ? 0.7 : 0;
        const kit = [
          sCurve(16, 2 + r(1), 0.7 + hi),
          upFlatDown(2.2 + r(2) * 0.8),
          downFlatDown(1.1 + hi),
          kink(sd, 0.8 + hi),
          coaster(2.2 + hi * 0.5),
          rainbow(8, 0.6 + hi, 1.2 + r(3) * 0.8),
        ];
        // (a lane's own order: rotate the kit by its line)
        const order = kit.map((_, i) => kit[(i + line * 2) % kit.length]!);
        tubeLane(line % 2 === 0 ? 'tubeOrange' : 'tubePurple', 12 + r(4) * 8, lat(line), order, S);
      }
      break;
    }
    case 'glades': {
      glade(6, bc - 52, 246, 84);
      glade(6, bc + 52, 246, 84);
      for (let line = 0; line < 4; line++) {
        const l = lat(line), o = (line & 1) * 40;
        pillows(20 + o, l, 8, 1.4, 14);
        // A stump-high drop between the trunks (the middle lines skirt the tarn instead).
        if (line === 0 || line === 3) cliff(92 + o, l, 1.5, 12);
        pillows(176 + o, l, 8, 1.5, 14);
        log(60, l + 11, 10, 0.55, 0.5);
        log(200, l + 11, 9, 0.5, 0.7);
        // A deadfall line through each wood: high in the left one, below the stash clearing in the right one.
        if (line === 0) deadfall(30 + rnd(30) * 20, l - 14, 0);
        if (line === 3) deadfall(162 + rnd(33) * 6, l - 14, 3);
      }
      pond(100, bc, 26, 50, 14); // a tarn in the clearing between the two woods
      break;
    }
  }
  if (HEADED.has(zone) && !fp.resortMode) for (let line = 0; line < 4; line++) headLine(fp, k, b, lat(line), line, out);
  return out;
}

/** The worlds whose lines open with a big kicker (the others are built round a landform or a park of their own). */
const HEADED: ReadonlySet<FreeZone> = new Set<FreeZone>(['course', 'pillows', 'japan', 'glades', 'glacier', 'ridge', 'gully', 'cliffs']);
/** Where a line's head kicker starts its run-in, and where the line has to end, metres into the section; the gap left between two hits. */
const HEAD_TOP = 4, LINE_END = 248, HEAD_GAP = 2, HEAD_SEEK = 60;

/**
 * Opens the line down lateral l with a big kicker, the way a film crew's line map starts every
 * line: the line's own hits (and a fallen trunk or a fence lying beside it, whole) move down only
 * as far as they must to make room, in their order, and none leaves the section; nothing is taken
 * away. Where even a small kicker leaves no room, or a hit of another line stands in the way, the
 * line stays as it was.
 */
function headLine(fp: FeaturePlacer, k: number, b: number, l: number, line: number, out: Feature[]): void {
  const s0 = k * fp.sectionLength;
  const near = (f: Feature): boolean => f.kind !== 'glade' && Math.abs(f.lateral - l) < f.width / 2 + 18;
  // (a rail line moves as one: every piece of it, if any piece lies on this line)
  const lines = new Set<number>();
  for (const f of out) if (near(f) && f.line !== undefined) lines.add(f.line);
  const mine = out.filter((f) => (f.line !== undefined ? lines.has(f.line) : near(f)));
  // (too wide to move with one line: a tarn, a band across the face)
  if (mine.some((f) => f.width > 30)) return;
  const blocks = new Map<number, Feature[]>();
  for (const f of mine) {
    const key = f.line ?? f.id, g = blocks.get(key);
    if (g) g.push(f); else blocks.set(key, [f]);
  }
  // (a drop's flat run-out below its landing is where the next hit's approach may begin: a line packed tight runs drop into hit)
  const tail = (f: Feature): number => (f.kind === 'cliff' ? f.deck : 0);
  const order = [...blocks.values()].map((ps) => {
    const last = ps.reduce((a, f) => (f.s + f.length > a.s + a.length ? f : a));
    return { ps, s: Math.min(...ps.map((f) => f.s)), e: last.s + last.length, t: tail(last) };
  }).sort((a, c) => a.s - c.s);
  const used = order.reduce((n, o) => n + o.e - o.s - o.t + HEAD_GAP, 0);
  // (the first spot from the top where the snow below lands it: a knoll the line rolls over)
  let kick: Feature | null = null;
  // (or a step to the side of the line, where the fall line rolls over better)
  for (let top = HEAD_TOP; !kick && top <= HEAD_TOP + HEAD_SEEK; top += 10) {
    const room = LINE_END - top - HEAD_GAP - used;
    if (room < 40) break;
    for (const dl of [0, 6, -6]) if (!kick) kick = designLineKicker(fp, k, b, top, l + dl, room);
  }
  if (!kick) return;
  // Pack: each hit where it was, or just below the one above it.
  const shift = new Map<Feature[], number>();
  let cursor = kick.s + kick.length + HEAD_GAP;
  for (const o of order) {
    const d = Math.max(0, cursor - o.s);
    shift.set(o.ps, d);
    cursor = o.e + d - o.t + HEAD_GAP;
  }
  const last = order.at(-1);
  if (last && last.e + shift.get(last.ps)! > s0 + LINE_END) return;
  // Nothing of another line may stand where the kicker or a moved hit now lies.
  const moved = new Set(mine);
  const clash = (a: { s: number; length: number; lateral: number; width: number }, by: number): boolean => out.some((g) => !moved.has(g) && g.kind !== 'glade'
    && Math.abs(g.lateral - a.lateral) < (g.width + a.width) / 2 + 3 && g.s < a.s + by + a.length + 3 && a.s + by < g.s + g.length + 3);
  if (clash(kick, 0)) return;
  for (const [ps, d] of shift) if (d > 0 && ps.some((f) => clash(f, d))) return;
  for (const [ps, d] of shift) for (const f of ps) f.s += d;
  kick.id = 2 ** 42 + (k * 8 + line) * 65536 + (b + 32768);
  out.push(kick);
}

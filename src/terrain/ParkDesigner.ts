import type { Feature, FeatureKind, FeaturePlacer } from './FeaturePlacer';

/**
 * The resort's terrain park. Every band has a straight park lane beside its wandering piste (on
 * the side away from the lift), and each 260 m section of it is one themed zone, the way a real
 * park strings a boardercross, a jump line, a jib line, a banked slalom and a pipe down one run.
 * Zones are hand-laid sequences (not scattered one-offs), so every hit has a clear approach and
 * a landing, and the next one sits where the last one lets you out.
 */
export type ZoneKind = 'bx' | 'jumps' | 'jib' | 'slalom' | 'pipe' | 'flow';

/** First section with a park zone: below the summit face, where the pitch has eased. */
export const PARK_START_K = 3;
/** Half-width of the groomed park lane, metres. */
export const PARK_HALF = 13;

const CYCLE: readonly ZoneKind[] = ['bx', 'jumps', 'jib', 'slalom', 'pipe', 'flow'];
/** Jump sizes S, M, L, XL: lip height in metres. A piste grade gets two neighbouring sizes. */
export const JUMP_SIZES: readonly number[] = [1.3, 2.1, 3.0, 4.2];

/** Zone of section k in band b: the cycle skips breather sections, which are always flow. */
export function zoneOf(fp: FeaturePlacer, k: number, b: number): ZoneKind | null {
  if (k < PARK_START_K || fp.isFreeride(b)) return null;
  if (fp.isBreather(k)) return 'flow';
  const n = k - PARK_START_K - Math.floor((k - PARK_START_K) / 4);
  const off = b === 0 ? 0 : fp.bandRand(b, 0x20e) % CYCLE.length;
  return CYCLE[(n + off) % CYCLE.length]!;
}

/** True if section k of band b has a cat track crossing it (with a gap jump over it in the park). */
export function hasCatTrack(fp: FeaturePlacer, k: number, b: number): boolean {
  if (k < PARK_START_K || fp.isBreather(k)) return false;
  return (k + (b === 0 ? 0 : fp.bandRand(b, 0xca7) % 3)) % 3 === 1;
}

const gradeIndex = (g: 'blue' | 'red' | 'black'): number => (g === 'blue' ? 0 : g === 'red' ? 1 : 2);

export interface ParkPlan {
  /** Cat track and its gap jump: placed first, everything else works around them. */
  fixed: Feature[];
  /** The zone's sequence down the park lane. */
  zone: Feature[];
  /** Side hits along the piste edges: placed last, wherever nothing else is in the way. */
  hits: Feature[];
}

export function designSection(fp: FeaturePlacer, k: number, b: number): ParkPlan {
  const plan: ParkPlan = { fixed: [], zone: [], hits: [] };
  if (k < 2) return plan;
  const L = fp.sectionLength, s0 = k * L;
  const d = fp.difficulty(k);
  const g = gradeIndex(fp.grade(b));
  const breather = fp.isBreather(k);
  let n = 0;
  const mk = (kind: FeatureKind, s: number, lateral: number): Feature => ({
    kind, id: 2 ** 40 + (k * 64 + n++) * 65536 + (b + 32768), s, lateral, length: 0, width: 0, height: 0, inRun: 0, deck: 0,
    landing: 0, knuckleHeight: 0, count: 0, side: 1, topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false, set: true,
  });
  const rnd = (i: number): number => (fp.bandRand(b, k * 131 + i) >>> 8) / 16777216;

  const piste = !fp.isFreeride(b);
  // Side hits: a lip on alternating edges of the piste every ~65 m, to pop off into the soft snow.
  for (let i = 0, s = s0 + 28; piste && s < s0 + L - 24; i++, s += 65) {
    const sd = (i + k) & 1 ? 1 : -1;
    const f = mk('sideHit', s + rnd(40 + i) * 14, 0);
    f.side = sd;
    f.height = (1.1 + 0.6 * rnd(50 + i)) * (1 + 0.3 * g + 0.5 * d) * (breather ? 0.7 : 1);
    f.length = 16;
    f.width = 7;
    f.lateral = fp.corridorCenter(f.s + 8, b) + sd * (fp.corridorHalf(f.s + 8) + 3);
    plan.hits.push(f);
    // Across the piste from every other hit, a jib just inside the edge: a box on blues and in
    // breathers, a rail on reds and blacks.
    if (i % 2 === 0) {
      const isRail = g > 0 && !breather && k >= 3;
      const j = mk(isRail ? 'rail' : 'box', f.s + 26, 0);
      j.length = isRail ? 8 + 3 * g + 4 * d : 8 + 4 * rnd(60 + i);
      j.width = 1.2;
      j.topStart = isRail ? 0.4 : 0.3;
      j.topEnd = isRail ? 0.4 + 0.4 * rnd(70 + i) * g : 0.3;
      j.lateral = fp.corridorCenter(j.s + j.length / 2, b) - sd * (fp.corridorHalf(j.s) - 1.5);
      plan.hits.push(j);
    }
  }
  // Natural kickers: snow-covered bumps down both freeride lines, to pop off into the powder.
  for (const lane of [-1, 1]) {
    for (let i = 0; i < 2; i++) {
      const s = s0 + 50 + i * 115 + rnd(80 + lane + i * 3) * 30;
      if (fp.laneMerge(s, lane, b) > 0.5) continue; // the line has rejoined the piste here
      const f = mk('roller', s, fp.laneCenter(s + 6, lane, b));
      f.height = (1.2 + 0.8 * rnd(90 + lane + i * 3)) * (1 + 0.6 * d) * (breather ? 0.7 : 1);
      f.length = 12;
      f.width = 6;
      plan.hits.push(f);
    }
  }

  const zone = piste ? zoneOf(fp, k, b) : null;
  if (!zone) return plan;
  const P = fp.parkLateral(b);
  const size = 1 + 0.3 * g + 0.4 * d;
  let end = L - 22;

  // Cat track: a flat road cut across the whole band, with a gap jump over it on one half of the
  // park lane (the other half rides across the road).
  if (hasCatTrack(fp, k, b)) {
    const cat = mk('catTrack', s0 + 195, fp.bandCenter(b));
    cat.length = 17;
    cat.width = 170;
    cat.height = Math.min(2.2, Math.sin(fp.pitchAt(cat.s)) * 3.5);
    const gap = mk('stepDown', 0, P - 6);
    gap.height = (1.6 + 0.5 * g) * (1 + 0.3 * d);
    gap.inRun = gap.height * 4;
    gap.s = cat.s + 3 - gap.inRun;
    gap.deck = 15;
    gap.knuckleHeight = gap.height * 0.5;
    gap.landing = Math.min(24, gap.height * 8);
    gap.length = gap.inRun + gap.deck + 2 + gap.landing;
    gap.width = 9;
    plan.fixed.push(cat, gap);
    end = gap.s - s0 - 32; // the gap is blind from above: keep its approach clear
  }

  const out = plan.zone;
  const roller = (u: number, h: number, len: number): number => {
    const f = mk('roller', s0 + u, P);
    f.height = h; f.length = len; f.width = 10;
    out.push(f);
    return u + len + 2;
  };
  const berm = (u: number, side: number, len: number, h: number): number => {
    const f = mk('berm', s0 + u, P);
    f.side = side; f.length = len; f.height = h; f.inRun = 5; f.width = 28;
    out.push(f);
    return u + len + 2;
  };
  const table = (u: number, lat: number, h: number): Feature => {
    const f = mk('tabletop', s0 + u, lat);
    f.height = h; f.width = 7;
    f.inRun = h * 4.2; f.deck = 4 + h * 2.6; f.landing = h * 6;
    f.length = f.inRun + f.deck + f.landing;
    return f;
  };
  const stepUp = (u: number, lat: number, h: number): Feature => {
    const f = mk('stepUp', s0 + u, lat);
    f.height = h; f.width = 8;
    f.inRun = h * 2.4; f.deck = 6; f.landing = h * 5;
    f.length = f.inRun + 4 + f.deck + f.landing;
    return f;
  };
  const hip = (u: number, lat: number, h: number): Feature => {
    const f = mk('hip', s0 + u, lat);
    f.height = h; f.width = 12;
    f.inRun = h * 4; f.landing = h * 7;
    f.length = f.inRun + f.landing;
    return f;
  };
  /** Push f if it ends before the zone does; returns where the next one may start (or -1). */
  const fit = (f: Feature, gapAfter: number): number => {
    const u1 = f.s - s0 + f.length;
    if (u1 > end) { n--; return -1; }
    out.push(f);
    return u1 + gapAfter;
  };

  switch (zone) {
    case 'bx': {
      // Boardercross: start ramp out of the gate, a roller set, then banked turns alternating
      // with rollers, a step-up and a table. The track snakes through the berms.
      let u = roller(14, 1.2 + 0.2 * g, 13);
      for (let i = 0; i < 3; i++) u = roller(u, 0.7 * size, 11);
      let side = 1;
      for (let i = 0; u + 24 < end; i++) {
        u = berm(u, side, 24, 1.5 + 0.4 * g + 0.6 * d);
        side = -side;
        const next = i % 3 === 0 ? fit(stepUp(u, P, 1.2 * size), 4) : i % 3 === 1 ? fit(table(u, P, 1.1 * size), 4) : -1;
        if (next > 0) u = next;
        else if (u + 37 < end) u = roller(u, 0.7 * size, 11);
      }
      break;
    }
    case 'slalom': {
      // Banked slalom: tight berms left-right-left all the way down.
      let side = (k & 1) ? 1 : -1;
      for (let u = 14; u + 25 < end; side = -side) u = berm(u, side, 25, 1.3 + 0.3 * g + 0.5 * d) - 2;
      break;
    }
    case 'jumps': {
      // Two jump lines side by side, one size apart; the grade sets which two sizes.
      for (let line = 0; line < 2; line++) {
        const h = JUMP_SIZES[g + line]! * (1 + 0.3 * d);
        const lat = P + (line ? 7 : -7);
        for (let u = 16, i = 0; u > 0; i++) {
          const f = line === 1 && i === 2 ? hip(u, lat, h * 0.9) : line === 0 && i === 1 ? stepUp(u, lat, h) : table(u, lat, h);
          f.count = g + line; // size class, for signs
          u = fit(f, 12 + h * 2);
        }
      }
      break;
    }
    case 'jib': {
      // Jib garden: a box line and a rail line, pieces getting longer down the zone.
      for (let line = 0; line < 2; line++) {
        const lat = P + (line ? 6 : -6);
        for (let u = 16, i = 0; u > 0; i++) {
          const isRail = line === 1 && (g > 0 || i % 2 === 1);
          const f = mk(isRail ? 'rail' : 'box', s0 + u, lat);
          f.length = isRail ? (8 + 3 * g + (i % 2) * 4) * (1 + 0.5 * d) : 8 + 2 * g + (i % 3) * 2;
          f.width = 1.2;
          f.topStart = isRail ? 0.4 : 0.3;
          f.topEnd = isRail ? (i % 3 === 2 ? 0.9 : 0.4) : 0.3;
          u = fit(f, 18 + 2 * g);
        }
      }
      break;
    }
    case 'pipe': {
      const f = mk('halfpipe', s0 + 18, P);
      f.length = end - 18;
      f.height = 3 + 0.6 * g + 0.8 * d;
      f.width = 28;
      if (f.length > 60) out.push(f);
      break;
    }
    case 'flow': {
      if (breather) {
        // Breather: nothing but rollers and two lazy banks.
        let u = roller(18, 0.8, 14);
        u = berm(u + 20, 1, 30, 1.1);
        u = roller(u + 16, 0.9, 14);
        u = berm(u + 20, -1, 30, 1.1);
        if (u + 40 < end) roller(u + 16, 0.8, 14);
        break;
      }
      // Transition garden: quarterpipe walls on both sides, a hip, a spine and a whoop set.
      let u = roller(16, 0.9 * size, 13) + 6;
      const quarter = (side: number, steep: boolean): void => {
        const f = mk('quarter', s0 + u, P + side * 8);
        f.side = side; f.length = 30; f.width = 10;
        f.height = (steep ? 3.4 : 2.4) + 0.4 * g + 0.6 * d;
        f.inRun = steep ? 3.5 : 5; // transition radius: a short one is a wall ride
        if (fit(f, 6) > 0) u += 36;
      };
      quarter(1, false);
      let next = fit(hip(u, P - 3, 1.8 * size), 10);
      if (next > 0) u = next;
      const sp = mk('spine', s0 + u, P);
      sp.height = 1.5 * size; sp.length = 34; sp.width = sp.height * 3.5;
      next = fit(sp, 8);
      if (next > 0) u = next;
      quarter(-1, true);
      const wh = mk('whoops', s0 + u, P);
      wh.count = 4; wh.height = 0.5 * size; wh.length = 34; wh.width = 12;
      fit(wh, 0);
      break;
    }
  }
  return plan;
}

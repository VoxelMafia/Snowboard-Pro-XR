import type { Feature, FeatureKind, FeaturePlacer } from './FeaturePlacer';

/**
 * Freeride faces cycle through the kinds of terrain the big backcountry films and events are
 * shot on. Each 260 m of a face is one zone, laid out as four lines side by side so the rider
 * picks a way down and every hit leads into the next:
 *
 * - spines:  an Alaska-style fluted wall, knife ridges running down a steep face, drops at its foot.
 * - course:  a backcountry-freestyle face, densely packed: pillow line, booter line, spine and
 *            transfer line, tree line with stepped drops.
 * - cliffs:  a cliff band across the face with ways through, then drops in three sizes.
 * - pillows: a pillow field, stack after stack with small steps between.
 * - gully:   twin natural halfpipes with wind-lip rims.
 * - glades:  deep-snow trees spaced to flow through, with pillows and poppers (also the breather).
 */
export type FreeZone = 'spines' | 'course' | 'cliffs' | 'pillows' | 'gully' | 'glades';

const CYCLE: readonly FreeZone[] = ['spines', 'course', 'cliffs', 'pillows', 'course', 'gully', 'glades'];

export function freeZoneOf(fp: FeaturePlacer, k: number, b: number): FreeZone | null {
  if (k < 1 || !fp.isFreeride(b)) return null;
  if (fp.isBreather(k)) return 'glades';
  const off = b === -1 ? 0 : fp.bandRand(b, 0xf2e) % CYCLE.length;
  return CYCLE[(k - 1 + off) % CYCLE.length]!;
}

/** Lateral offsets of the four lines from the face's centre. */
export const FREE_LINES: readonly number[] = [-74, -28, 28, 74];

export function designFreeride(fp: FeaturePlacer, k: number, b: number): Feature[] {
  const out: Feature[] = [];
  const zone = freeZoneOf(fp, k, b);
  if (!zone) return out;
  const L = fp.sectionLength, s0 = k * L, bc = fp.bandCenter(b);
  const d = fp.difficulty(k);
  const big = 1 + 0.5 * d;
  /** Kickers and hips grow more gently than drops, so a line's hits never run into each other. */
  const pop = 1.05; // (their lengths are fixed by the line's spacing; drops carry the escalation)
  let n = 0;
  const rnd = (i: number): number => (fp.bandRand(b, k * 257 + i) >>> 8) / 16777216;
  const lat = (line: number): number => bc + FREE_LINES[line]! + (rnd(line) - 0.5) * 10;
  const mk = (kind: FeatureKind, u: number, l: number): Feature => {
    const f: Feature = {
      kind, id: 2 ** 41 + (k * 64 + n++) * 65536 + (b + 32768), s: s0 + u, lateral: l, length: 0, width: 0, height: 0, inRun: 0, deck: 0,
      landing: 0, knuckleHeight: 0, count: 0, side: 1, topStart: 0, topEnd: 0, gapA: 0, gapB: 0, huge: false, natural: true,
    };
    out.push(f);
    return f;
  };
  /** A drop with a clean powder landing: short approach, long steep landing. */
  const cliff = (u: number, l: number, D: number, width = 16): Feature => {
    const f = mk('cliff', u, l);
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
  /** A natural booter: a wind-built takeoff with a short deck and a long landing. */
  const kicker = (u: number, l: number, h: number): Feature => {
    const f = mk('tabletop', u, l);
    // A mellow 20 degree lip and a landing long enough for a fast approach (checked by flying
    // every takeoff at 10, 15 and 20 m/s in tests): steep faces mean speed.
    f.height = h; f.width = 7;
    f.inRun = h * 5.5; f.deck = 2 + h; f.landing = h * 10;
    f.length = f.inRun + f.deck + f.landing;
    return f;
  };
  /** A gap: takeoff, a trough to clear, then a landing bank. */
  const gap = (u: number, l: number, h: number): Feature => {
    const f = mk('stepDown', u, l);
    f.height = h; f.width = 9;
    f.inRun = h * 4; f.deck = 5 + h * 2; f.knuckleHeight = h * 0.55; f.landing = h * 8;
    f.length = f.inRun + f.deck + 2 + f.landing;
    return f;
  };
  /** A transfer: a takeoff onto a ridge that falls away to both sides, to land on either flank. */
  const hip = (u: number, l: number, h: number): Feature => {
    const f = mk('hip', u, l);
    f.height = h; f.width = 12; f.inRun = h * 7; f.landing = h * 16; f.length = f.inRun + f.landing;
    return f;
  };
  const spine = (u: number, l: number, h: number, len: number): Feature => {
    const f = mk('spine', u, l);
    f.height = h; f.length = len; f.width = h * 3.5;
    return f;
  };
  const glade = (u: number, l: number, len: number, width: number): Feature => {
    const f = mk('glade', u, l);
    f.length = len; f.width = width; f.count = 1;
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
            kicker(226, l, 1.5);
            break;
          case 1: // booter line: two kickers building, a transfer, a gap, a send
            kicker(12, l, 1.8 * pop);
            kicker(48, l, 2.2 * pop);
            hip(96, l, 1.4 * pop);
            gap(136, l, 2 * pop);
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
      cliff(u, lat(0), 2.5 * big, 20);
      cliff(u + 6, lat(1) + 8, 4 * big, 22);
      cliff(u, lat(3), Math.min(7.5, 6 * big), 24);
      pillows(Math.min(222, u + 70), lat(2), 10, 1.8 * big);
      break;
    }
    case 'pillows': {
      glade(8, bc - 50, 240, 70);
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
      break;
    }
    case 'glades': {
      glade(6, bc - 52, 246, 84);
      glade(6, bc + 52, 246, 84);
      for (let line = 0; line < 4; line++) {
        const l = lat(line), o = (line & 1) * 40;
        pillows(20 + o, l, 8, 1.4, 14);
        cliff(92 + o, l, 1.5, 12); // a stump-high drop between the trunks
        pillows(176 + o, l, 8, 1.5, 14);
      }
      break;
    }
  }
  return out;
}

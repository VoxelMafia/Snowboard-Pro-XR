import type { TrackBuilder, TrackDef, TunnelOptions } from '../TrackBuilder';

const G = 9.81;
const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** The way a turn of the builder's goes over from one side to the other, 0..1. */
const bend = (x: number): number => { const q = Math.max(0, Math.min(1, x)); return q * q * q * (10 + q * (6 * q - 15)); };
/** Evens a table out over 2r + 1 entries, twice, as the builder does with its own. */
const even = (a: readonly number[], r: number): number[] => {
  let b = [...a];
  for (let pass = 0; pass < 2; pass++) b = b.map((_, i) => { let sum = 0; for (let k = i - r; k <= i + r; k++) sum += b[Math.max(0, Math.min(b.length - 1, k))]!; return sum / (2 * r + 1); });
  return b;
};
/** How the floor leans in the bends of a line (metres across, one entry a metre) at the speed v (or each metre's own), evened out over r metres. */
const lean = (line: readonly number[], v: number | readonly number[], r: number): number[] => even(line.map((_, i) => {
  const c2 = i > 2 && i < line.length - 3 ? (line[i + 3]! - 2 * line[i]! + line[i - 3]!) / 9 : 0, w = typeof v === 'number' ? v : v[i]!;
  return Math.max(-0.55, Math.min(0.55, (-1.1 * w * w * c2) / G));
}), r);
/** Table a at x, between its entries. */
const at2 = (a: readonly number[], x: number): number => {
  const i = Math.max(0, Math.min(a.length - 2, Math.floor(x))), f = Math.max(0, Math.min(1, x - i));
  return a[i]! + (a[i + 1]! - a[i]!) * f;
};
const clamp = (x: number, most: number): number => Math.max(-most, Math.min(most, x));

/**
 * Turns in the open on a floor `half` wide, [metres across, metres long]. Leaning all over, the floor's edges
 * rise and fall ten metres within a few where a turn ends, and throw whoever rides there: here only the middle leans.
 */
const turns = (t: TrackBuilder, half: number, ...of: readonly (readonly [number, number])[]): TrackBuilder => {
  const PAD = 20, LEAN = 5, line: number[] = Array<number>(PAD).fill(0), v: number[] = Array<number>(PAD).fill(t.speed);
  for (const [dl, len] of of) {
    const from = line[line.length - 1]!;
    t.swing(dl, len);
    for (let i = 1; i <= len; i++) { line.push(from + dl * bend(i / len)); v.push(t.speed); t.run(1); }
  }
  for (let i = 0; i < PAD; i++) { line.push(line[line.length - 1]!); v.push(t.speed); }
  const tilt = lean(line, v, 6), long = line.length - 1;
  return t.shape(long, (u, d) => at2(tilt, u) * (clamp(d, LEAN) - clamp(d, half)), PAD - long);
};

/** Side of a valley as the mountain lays it, e metres out from the floor, h metres high (CampaignPlacer.valleyWall). */
const side = (e: number, h: number): number => {
  if (e <= 0) return 0;
  const run = 1.7 * h, x = Math.min(1, e / run), past = Math.max(0, e - run);
  return h * 0.5 * x * x * (3 - x) + (1.5 / 1.7 - 0.16) * 30 * (1 - Math.exp(-past / 30)) * Math.min(1, h / 4);
};

/** In front of a tunnel the snow curls up to both sides, more and more: whoever comes in wide slides down to the middle and into the tube, never up on its roof.
 * (Nobody on the track rides further out than 28 metres: there it levels off and runs out into the mountain. It went on
 * rising for as far as the track's snow reaches, a wall 180 metres high across the face.)
 */
const gully = (t: TrackBuilder): TrackBuilder =>
  t.shape(90, (u, d) => {
    const w = Math.max(0, Math.abs(d) - 4), e = w < 24 ? w : 24 + 12 * (1 - Math.exp((24 - w) / 12));
    return 0.11 * e * Math.min(e, 9) * (1 - smooth((w - 50) / 100)) * smooth(u / 40) * smooth((90 - u) / 28);
  }, -60);

/**
 * On a slope this steep the landings the builder lays pile up high: here the snow below the lip laid last gives
 * way by up to `deep` metres, most of all `full` metres out, and is back where it was `len` metres out. Flights get longer and softer.
 */
const sink = (t: TrackBuilder, deep: number, full: number, len: number): TrackBuilder =>
  t.shape(len, (u) => -deep * smooth(u / full) * smooth((len - u) / (len - full)), t.lip - t.s);

/**
 * The last 8 metres before an edge rise a touch. The snow is drawn from a grid, so every edge is a little rounded: a
 * board that left the snow just before it touches down on that round and is tipped straight down the wall, without a flight.
 */
const brink = (t: TrackBuilder, h = 0.3): TrackBuilder => t.shape(9, (u) => h * (Math.min(u, 8) / 8) ** 2, -8);

/**
 * Turn into turn, [metres across, metres long, metres straight behind it]. The builder's floor flips over within a few
 * metres from one bank to the other and throws whoever rides high on it: here it rolls over slowly.
 */
const weave = (t: TrackBuilder, of: readonly (readonly [number, number, number])[]): TrackBuilder => {
  const PAD = 24, line: number[] = Array<number>(PAD).fill(0);
  for (const [dl, len, on] of of) {
    const from = line[line.length - 1]!;
    for (let i = 1; i <= len + on; i++) line.push(from + dl * bend(i / len));
  }
  const end = line[line.length - 1]!;
  for (let i = 0; i < PAD; i++) line.push(end);
  const hard = lean(line, 34, 6), soft = lean(line, 34, 13);
  t.shape(line.length - 1, (u, d) => {
    const i = Math.min(line.length - 2, Math.floor(u)), f = u - i, a = soft[i]! - hard[i]!, b = soft[i + 1]! - hard[i + 1]!;
    return (a + (b - a) * f) * Math.max(-12, Math.min(12, d));
  }, -PAD);
  for (const [dl, len, on] of of) t.turn(dl, len).run(on);
  return t;
};

/** One way through the mountain: where it runs, metres off the middle line, and how high its floor lies over the common ground, both for x 0..1. */
interface Way { at(x: number): number; up(x: number): number }

/**
 * Several ways side by side over len metres, each with a mouth and a way out of its own. The builder narrows
 * the snow in front of a tunnel to one mouth: here the bowl stays `bowl` metres wide to either side and runs into all of them.
 */
const mouths = (t: TrackBuilder, len: number, was: { floor: number; wall: number }, bowl: number, ways: readonly Way[], o: TunnelOptions & { w: number }, ride: (t: TrackBuilder) => void): void => {
  const PAD = 80, IN = 36, WALL = 3, FROM = IN + 20, TO = 20, w = o.w, v = Math.min(34, t.speed + 5);
  let half: number[] = [], wall: number[] = [];
  for (let u = -PAD; u <= PAD; u++) {
    const f = u > 0 || u < -IN ? 0 : 1 - smooth((1 - u) / IN);
    half.push(u > 0 ? bowl : was.floor + (w + 2.5 - was.floor) * f);
    wall.push(u > 0 ? WALL : was.wall + (Math.max(8, was.wall) - was.wall) * f);
  }
  half = even(half, 9); wall = even(wall, 9);
  t.shape(FROM + TO, (q, d) => {
    const u = q - FROM, i = Math.max(0, Math.min(2 * PAD - 1, Math.floor(u + PAD))), g = u + PAD - i, ad = Math.abs(d), a = smooth(q / 40);
    const h = half[i]! + (half[i + 1]! - half[i]!) * g, hw = wall[i]! + (wall[i + 1]! - wall[i]!) * g;
    // (the bowl's own sides: they lead whoever comes in wide to the outer mouths)
    return a * smooth((FROM + TO - q) / 12) * (side(ad - (was.floor + (bowl - was.floor) * a), 8) - side(ad - h, hw));
  }, -FROM);
  // Each way's floor has its own height and leans into its own bends; between them the snow goes over from one to the other.
  const laid = ways.map((way) => { const line = Array.from({ length: len + 1 }, (_, i) => way.at(i / len)); return { line, tilt: lean(line, v, 9), up: line.map((_, i) => way.up(i / len)) }; });
  // (one metre on, over the edge behind it: else the edge would stand at the common height)
  t.shape(len + 1, (u, d) => {
    const i = Math.min(len - 1, Math.floor(u)), f = Math.min(1, u - i);
    let sum = 0, all = 0;
    for (const { line, tilt, up } of laid) {
      const e = d - (line[i]! + (line[i + 1]! - line[i]!) * f), k = 1 / (1 + (Math.max(0, Math.abs(e) - w - 1) / 2) ** 4);
      sum += k * (up[i]! + (up[i + 1]! - up[i]!) * f + (tilt[i]! + (tilt[i + 1]! - tilt[i]!) * f) * Math.max(-w - 3, Math.min(w + 3, e))); all += k;
    }
    return sum / all;
  });
  t.tunnel((q) => { q.floor(bowl).walls(WALL); ride(q); }, { ...o, lanes: ways.map((way) => way.at) });
};

/** Level 5: through the mountain. Tubes of old ice and open snow by turns. */
export const TUNNELS: readonly TrackDef[] = [
  {
    id: 'skylight', level: 5, name: 'Skylight', highlight: 'Out of the dark into the sun', scoring: 'both',
    points: [4200, 13000, 25000], times: [67.5, 59.5, 55.5], hue: 190, day: 0.3, face: 3, off: 400, at: 3520,
    build(t) {
      t.floor(15).walls(5).packed(1).trees(1500, 0.3, 44, { ahead: -40 });
      t.run(14, 20, 40).run(56, 30).hop(14, 1);
      // The first one is short: in, a bend, out.
      gully(t).tunnel((q) => q.run(26).turn(18, 64).run(22), { w: 8, h: 7.5, hump: 11.5, fall: 12 });
      t.packed(0).run(16).kick({ h: 1.6, up: 2, half: 11 }, 'First light');
      sink(t, 9, 70, 190).run(16);
      turns(t.walls(8), 15, [-40, 96]).walls(5).run(24).hop(165, 1).hop(72);
      t.packed(1);
      // The long one is a hall, and at its end lies a small step to learn from.
      gully(t).tunnel((q) => { q.run(24); weave(q, [[46, 104, 0], [-46, 104, 0]]).run(24, 29, 120).hop(180).hop(76); }, { w: 9.5, h: 9, cup: 3, hump: 13, fall: 12 });
      brink(t).packed(0).drop(4, 'Window');
      sink(t, 7, 45, 170).run(40);
      t.kick({ h: 2, up: 3, half: 11 }, 'Terrace');
      sink(t, 11, 80, 220).run(10);
      // Quiet, then the dark.
      t.packed(1).run(40).hop(78);
      const from = t.s;
      gully(t).tunnel((q) => q.run(24).turn(30, 88).run(12).run(44, 29, 150).hop(150), { w: 8, h: 8, hump: 12, fall: 12 });
      brink(t).packed(0).drop(12, 'Skylight');
      sink(sink(t, 5, 30, 150), 15, 120, 360);
      t.highlight(t.s - from).packed(0).run(40, 40).run(20).finish();
    },
  },
  {
    id: 'corkscrew', level: 5, name: 'Corkscrew', highlight: 'Tighter and tighter, then the lip', scoring: 'both',
    points: [2500, 7500, 14000], times: [64.5, 56.5, 52.5], hue: 265, day: 0.62, face: 3, off: -400, at: 5740,
    build(t) {
      const TUBE = { w: 9, h: 10, cup: 3.5, hump: 14, fall: 12 };
      t.floor(15).walls(6).packed(1).trees(1600, 0.3, 46, { ahead: -40 });
      t.run(14, 22, 40).run(20, 30);
      t.packed(0).kick({ h: 1.5, up: 3, half: 11 }, 'Drop-in').packed(1).run(20);
      gully(t).tunnel((q) => { q.run(20); weave(q, [[-44, 100, 0], [44, 100, 0]]).run(18, 26).hop(168).hop(68); }, TUBE);
      brink(t).packed(0).drop(4, 'Breather');
      sink(sink(t, 2.5, 14, 70), 5, 60, 170).run(6);
      turns(t.walls(9), 15, [-40, 96]).walls(6).run(8);
      t.kick({ h: 2, up: 4, half: 12 }, 'Thread');
      sink(t, 12, 80, 210).packed(1).run(12).hop(45);
      const from = t.s;
      gully(t).tunnel((q) => { q.run(20); weave(q, [[34, 100, 8], [-30, 88, 8], [25.5, 76, 6], [-20, 64, 6], [14.5, 54, 0]]).run(26, 28, 150).hop(386).hop(284).hop(194); }, TUBE);
      brink(t, 0.45).packed(0).drop(8, 'Spit-out');
      sink(sink(t, 4, 30, 150), 11, 120, 340);
      t.highlight(t.s - from).packed(0).run(50, 41).packed(1).run(40).finish();
    },
  },
  {
    id: 'three-mouths', level: 5, name: 'Three Mouths', highlight: 'Three ways out, high in the air', scoring: 'both',
    points: [3000, 7500, 12000], times: [66.5, 58.5, 54], hue: 40, day: 0.2, face: 3, off: 400, at: 5740,
    build(t) {
      t.floor(16).walls(5).packed(1).trees(1600, 0.3, 58, { ahead: -40 });
      t.run(14, 22, 40).run(40, 28).packed(0).run(10);
      t.kick({ h: 1.8, up: 3, half: 11 }, 'Knock');
      sink(t, 5, 40, 120).run(20);
      turns(t.walls(8), 16, [36, 92]).walls(5).run(10).hop(56).packed(1).run(34);
      gully(t).tunnel((q) => q.run(20).turn(-36, 96).run(32, 30, 150).hop(80), { w: 8.5, h: 8, hump: 12, fall: 12 });
      brink(t).packed(0).drop(4, 'Peephole');
      sink(sink(t, 2, 25, 90), 9, 88, 215).run(12);
      turns(t.walls(8), 16, [-32, 94], [32, 94]).walls(5).run(10).hop(104);
      t.kick({ h: 2, up: 4, half: 11 }, 'Echo');
      sink(t, 11, 80, 210).run(20);
      t.packed(1).floor(22).run(70).hop(66);
      const from = t.s, len = 260, swing = (x: number): number => bend(x * 2) * bend(2 - x * 2), edge = (x: number): number => 0.25 * Math.max(0, 1 - ((1 - x) * len) / 8) ** 2; // (see brink)
      mouths(t, len, { floor: 22, wall: 5 }, 25, [
        // Short and steep: straight down, then flat out.
        { at: (x) => -15 - 4 * bend(x), up: (x) => -7 * swing(x) + edge(x) },
        // Two rolls, then smooth to the edge.
        { at: () => 0, up: (x) => { const u = x * len - 120; return u < 0 ? 0 : u > 64 ? edge(x) : 0.8 * Math.sin((Math.PI * u) / 32) ** 2; } },
        // Round, and it comes out higher up: a little slower, but the longest flight.
        { at: (x) => 15 + 7 * bend(x) + 13 * swing(x), up: (x) => 3 * bend(x / 0.6) + edge(x) },
      ], { w: 6, h: 7, hump: 11, fall: 12 }, (q) => { q.run(len - 44).run(44, 30, 150).hop(190, 1.4, 26); });
      t.packed(0).floor(32).drop(8, 'Three ways out');
      sink(sink(t, 3, 30, 150), 14, 120, 360);
      // (deeper below the high one)
      t.shape(350, (u, d) => -7 * smooth(u / 110) * smooth((350 - u) / 220) * smooth((d - 9) / 10), t.lip - t.s);
      t.highlight(t.s - from).packed(0).run(44, 41).run(26).finish();
    },
  },
];

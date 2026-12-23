import type { KickOptions, TrackBuilder, TrackDef } from '../TrackBuilder';

/** 0 at both ends of a stretch of len metres, 1 in between, eased over a and b metres. */
const swell = (u: number, len: number, a: number, b: number): number => {
  const x = Math.max(0, Math.min(1, u / a, (len - u) / b));
  return x * x * (3 - 2 * x);
};
/** How far snow has fallen away d metres beside a rounded crest, for each metre it falls per metre. */
const fall = (d: number, round: number): number => Math.sqrt(d * d + round * round) - round;

/**
 * A crack in the glacier and the lip in front of it. The snow beyond lies up to `deep` metres lower than a
 * plain landing, over len metres, all of it from `full` metres on: that softens the landing.
 */
const crack = (t: TrackBuilder, o: KickOptions, name: string, deep: number, len: number, full: number): TrackBuilder => {
  t.kick(o, name);
  return t.shape(len, (u) => -deep * swell(u, len, full, len * 0.6), t.lip - t.s);
};

/**
 * A mound to fly off sideways: from its crest the landing falls away, `steep` metres a metre, to the left
 * (side -1), the right (1) or both (0), into a trough `wide` metres out that leads back to the line.
 * All of the landing lies `sink` metres lower, so that there is no level shelf where a rider who fell would stand still.
 */
const hip = (t: TrackBuilder, o: KickOptions, name: string, steep: number, wide: number, side: number, sink = 3): TrackBuilder => {
  t.kick(o, name);
  const len = t.s - t.lip + 30;
  return t.shape(len, (u, d) => -sink * swell(u, len, 30, 60) - steep * swell(u, len, 22, 60) * fall(Math.min(wide, side ? Math.max(0, side * d + 4) : Math.abs(d)), 3), t.lip - t.s);
};

/** Level 2: one flight that the whole track builds up to. */
export const BIG_AIR: readonly TrackDef[] = [
  {
    id: 'crevasse', level: 2, glacier: true, name: 'Crevasse', highlight: 'The jump over the glacier crack', scoring: 'points',
    points: [6000, 12500, 21000], hue: 195, day: 0.885, face: 1, off: -400, at: 5740,
    build(t) {
      t.floor(16).walls(3).packed(1);
      t.run(14, 22, 40).packed(0).run(42, 28);
      // Three cracks, each wider than the last. The lips span the floor and the foot of the walls, so nobody can miss one.
      // (At this low speed the snow has to give way a metre before the lip: else some boards catch on its edge and drop in.)
      crack(t, { h: 2, up: 4, half: 19, gap: { len: 3, depth: 5, from: 1 } }, 'First crack', 1.2, 80, 6).run(24);
      t.rollers(2, 28, 1).run(10);
      crack(t, { h: 2, up: 6, half: 19, gap: { len: 6, depth: 9 } }, 'Second crack', 3, 120, 30).run(20);
      // Down between walls of ice.
      t.walls(7).floor(14).turn(28, 90).turn(-28, 90);
      t.walls(4).run(10).rollers(2, 28, 1).run(6);
      crack(t, { h: 2.4, up: 7, half: 19, gap: { len: 9, depth: 14 } }, 'Third crack', 1.5, 120, 25).run(20);
      // Quiet: the snow turns to bare ice (late, for ice is fast), and two lines of light run ahead to the edge.
      t.walls(3).floor(18).run(104).icy(1).run(14);
      t.glow(90, { dl: -14, ahead: 20 }).glow(90, { dl: 14, ahead: 20 });
      const from = t.s;
      crack(t, { h: 3.4, up: 6, half: 22, gap: { len: 26, depth: 26 } }, 'Crevasse', 1.5, 170, 32);
      t.highlight(t.s - from).icy(0);
      t.run(50).rollers(2, 30, 1).run(30).hops([420, 520, 620, 870, 1240]).finish();
    },
  },
  {
    id: 'the-long-one', level: 2, name: 'The Long One', highlight: 'The long flight, low over the snow', scoring: 'points',
    points: [3000, 8000, 12500], hue: 215, day: 0.17, face: 1, off: 400, at: 5740,
    build(t) {
      t.floor(15).walls(6).packed(1).trees(1700, 0.85, 34, { ahead: -60, big: 1.5 });
      t.run(14, 22, 40).packed(0).run(48, 28);
      t.kick({ h: 2, up: 4, half: 9 }, 'Warm-up').run(30);
      t.rollers(3, 34, 1.2).run(20);
      t.kick({ h: 1.8, up: 2, half: 9 }, 'Glider').shape(100, (u) => -3 * swell(u, 100, 30, 60), t.lip - t.s).run(20);
      // Two fallen trunks before the bends, to slide on the way. (Not in them: off a trunk that lies askew, boards riding switch catch an edge.)
      t.rail(40, { look: 'trunk', dl: -5, ahead: 14 }).run(58).turn(34, 90);
      t.rail(40, { look: 'trunk', dl: 5, ahead: 8 }).run(52).turn(-34, 90).rollers(2, 32, 1.2);
      // The run-in: dead straight, firm, between two rows of old trees.
      for (let k = 0; k < 10; k++) t.tree(20 + k * 26, -21, 1.7).tree(20 + k * 26, 21, 1.7);
      t.packed(1).run(262, 35);
      const from = t.s;
      t.kick({ h: 3, up: 3, half: 17 }, 'The Long One');
      t.highlight(t.s - from).packed(0);
      // The hill sinks away under the flight, about as the flight comes down: long and low for the fast, soft for the slow.
      t.shape(340, (u) => -24 * swell(u, 340, 145, 200), t.lip - t.s);
      t.floor(20).walls(4).run(130).hops([480, 600, 720, 850, 960]).finish();
    },
  },
  {
    id: 'hip-king', level: 2, name: 'Hip King', highlight: 'The great hip: fly left or right', scoring: 'points',
    points: [5000, 11000, 19500], hue: 330, day: 0.49, face: 1, off: 400, at: 3520,
    build(t) {
      t.floor(18).walls(4).packed(1).trees(1600, 0.22, 60, { ahead: -40, birch: true });
      t.run(14, 22, 40).packed(0).run(42, 28);
      t.kick({ h: 2, up: 4, half: 10 }, 'Warm-up').run(16);
      // A hip to the left, one to the right, a small one to both: the snow falls away to the side the line goes.
      t.swing(-40, 230);
      hip(t, { h: 2, up: 7, half: 9 }, 'Left hip', 0.35, 16, -1).run(40);
      t.floor(24).swing(56, 250);
      hip(t, { h: 2.2, up: 7, half: 9 }, 'Right hip', 0.4, 24, 1).run(40);
      t.rollers(2, 32, 1.2).floor(32).run(20).swing(-16, 200);
      hip(t, { h: 2.2, up: 6, half: 10 }, 'Little king', 0.4, 30, 0).run(60);
      // Quiet: the ground opens, and the mound stands alone in it.
      t.floor(44).walls(7).run(30);
      const from = t.s;
      // (A gap without any depth: it only makes the landing begin further out.)
      hip(t, { h: 3.2, up: 9, half: 16, gap: { len: 32, depth: 0 } }, 'Hip King', 0.5, 44, 0, 0);
      t.highlight(t.s - from);
      t.run(80).hops([555, 645, 900, 1235]).finish();
    },
  },
];

import type { TrackDef } from '../TrackBuilder';

/** Level 1: kickers and wood in one flowing line. */
export const SLOPESTYLE: readonly TrackDef[] = [
  {
    id: 'sunset-triple', level: 1, name: 'Sunset Triple', highlight: 'Three kickers in a row, each bigger than the last', scoring: 'points',
    points: [2500, 6000, 12000], hue: 24, day: 0.4, face: 1, off: -400, at: 1300,
    build(t) {
      t.floor(17).walls(5).trees(1600, 0.5, 48, { ahead: -40 });
      t.run(12, 14).run(48, 26);
      // A small one first: the hands wake up.
      t.kick({ h: 1.4, up: 2, half: 4.5 }, 'Warm-up').run(26);
      // Wood on the left, snow waves under it.
      t.rail(40, { look: 'trunk', dl: -6, ahead: 8 }).rollers(3, 15, 0.9).run(16);
      t.kick({ h: 1.8, up: 4, half: 5 }, 'Second').run(20);
      t.turn(26, 78).turn(-26, 78);
      t.rail(48, { look: 'trunk', dl: 5, ahead: 6 }).rail(40, { look: 'trunk', dl: -5, ahead: 20 }).run(66);
      // Quiet: the sun ahead, the speed coming.
      t.floor(15).walls(8).run(58, 27);
      const from = t.s;
      t.kick({ h: 2, up: 4, half: 6 }, 'One').run(30, 27);
      t.kick({ h: 2.6, up: 7, half: 7 }, 'Two').run(34, 28);
      t.kick({ h: 3.4, up: 10, half: 8 }, 'Three');
      t.highlight(t.s - from);
      t.floor(20).walls(4).run(40).rollers(2, 16, 0.8).run(30).finish();
    },
  },
];

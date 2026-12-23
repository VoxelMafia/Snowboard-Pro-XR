import type { TrackBuilder, TrackDef } from '../TrackBuilder';

/**
 * The third way, between the two lips laid last: a log `len` metres long that climbs a mound h high and
 * ends in the air beside them. Without it a rider down the exact middle would only watch the others fly.
 */
function between(t: TrackBuilder, len: number, h: number): void {
  const up = 14, back = t.s - t.lip;
  t.shape(up + 1, (u, d) => h * (u < up ? (u / up) ** 2 : up + 1 - u) * Math.max(0, Math.min(1, (2.5 - Math.abs(d)) / 1.5)), -back - up);
  t.rail(len, { ahead: -back - len });
}

/** Level 1: kickers and wood in one flowing line. */
export const SLOPESTYLE: readonly TrackDef[] = [
  {
    id: 'sunset-triple', level: 1, name: 'Sunset Triple', highlight: 'Three kickers, each one bigger', scoring: 'points',
    points: [7000, 18000, 42000], hue: 24, day: 0.4, face: 1, off: -400, at: 1300,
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
      t.floor(20).walls(4).run(40).rollers(2, 16, 0.8).run(30).hops([165, 345, 440, 535, 1215]).finish();
    },
  },
  {
    id: 'timber-line', level: 1, name: 'Timber Line', highlight: 'A fallen giant into a kicker', scoring: 'points',
    points: [13500, 27000, 33500], hue: 96, day: 0.985, face: 1, off: -400, at: 3520,
    build(t) {
      t.floor(17).walls(5).trees(1600, 0.85, 33, { ahead: -40, big: 1.15 });
      t.run(12, 14).run(30, 28).floor(12);
      // The first log lies dead ahead, so nobody has to aim.
      t.rail(40, { ahead: 4 }).rail(32, { dl: -6, ahead: 10 }).run(34).run(24, 18);
      t.kick({ h: 2, up: 2, half: 7 }, 'Root').run(20);
      // (tipped a little further down behind it: on the level whoever crept over the lip sank in and stood there)
      t.shape(48, (u) => -1.5 * Math.min(1, u / 22, (48 - u) / 26), t.lip + 1 - t.s);
      // Three that link up, end to end, slanting across the way.
      t.rail(40, { to: -3, ahead: 6 }).rail(40, { dl: -3, to: 3, ahead: 47 }).rail(40, { dl: 3, to: 0, ahead: 88 }).run(144);
      t.turn(26, 76).turn(-26, 76).run(30, 18);
      t.kick({ h: 2.8, up: 3, half: 7 }, 'Stump').run(20);
      // One straight ahead, one to the right, and on the left the long one with pieces rotted away: worth the most, but one has to steer there.
      t.rail(88, { dl: -6, gaps: 2, ahead: 6 }).rail(48, { ahead: 14 }).rail(48, { dl: 6, ahead: 34 }).run(98);
      t.turn(-22, 72, 36).turn(22, 72, 36);
      // Quiet: the giant is already in sight.
      t.floor(12).walls(5).run(96, 39);
      const from = t.s;
      // It lies across a hollow and ends where the ramp begins, both ends sunk in the snow: one rides straight up onto it.
      t.rail(104, { straight: true, h: 0.1, ahead: 4 }).run(64, 30).run(36, 18);
      t.kick({ h: 3.6, up: 4, half: 9, gap: { len: 6, depth: 0, from: 2 } }, 'Frozen stream');
      t.freeze(t.lip + 1, 10);
      // The stream has worn itself a hollow: its far bank is low, so whoever drops in rides out again.
      // Beside the kicker it is snowed over, or whoever passes there would ride into that bank.
      const dug = (u: number): number => 1.1 * Math.min(1, u / 3) * Math.min(1, (36 - u) / 28) + 0.9 * Math.max(0, Math.min(1, u / 2, (9 - u) / 2));
      t.shape(36, (u, d) => -dug(u) * Math.max(0, Math.min(1, (9 - Math.abs(d)) / 3)), t.lip + 1 - t.s);
      t.highlight(t.s - from);
      t.floor(16).walls(3).run(20).rail(32, { ahead: 4 }).run(80).hops([485, 905, 985]).finish();
    },
  },
  {
    id: 'twin-lips', level: 1, name: 'Twin Lips', highlight: 'The last pair: fly side by side', scoring: 'points',
    points: [5000, 13000, 20000], hue: 200, day: 0.16, face: 1, off: 400, at: 1300,
    build(t) {
      t.floor(24).walls(5).trees(1600, 0.1, 62, { ahead: -40 });
      t.run(12, 14).run(52, 32).run(22, 18);
      t.kick({ h: 1.9, up: 1, half: 5, dl: 8, twin: true }, 'First pair');
      between(t, 16, 1.6);
      t.run(38, 18).kick({ h: 2.4, up: 3, half: 5, dl: 8, twin: true }, 'Second pair');
      between(t, 16, 1.8);
      t.run(12).rollers(2, 22, 1);
      // (between the two bends, where the line runs straight, a log for each of the two)
      t.turn(40, 96).rail(32, { dl: 7, ahead: -16 }).rail(32, { dl: -7, ahead: -16 }).turn(-40, 96).run(24, 18);
      t.kick({ h: 2.8, up: 4, half: 5, dl: 8, twin: true }, 'Third pair');
      between(t, 16, 2);
      t.run(38, 18).kick({ h: 3.2, up: 4, half: 5, dl: 8, twin: true }, 'Fourth pair');
      between(t, 16, 2.2);
      t.run(8).turn(-28, 84).rail(32, { dl: 7, ahead: -16 }).rail(32, { dl: -7, ahead: -16 }).turn(28, 84);
      // Quiet: the slope opens and the biggest two stand there against the sky.
      t.floor(27).walls(6).run(48, 28);
      const from = t.s;
      t.run(30, 18).kick({ h: 4, up: 6, half: 6, dl: 9, twin: true }, 'The big pair');
      between(t, 32, 3);
      t.highlight(t.s - from);
      t.floor(26).walls(4).run(20).rollers(2, 22, 0.8).run(12).hops([340, 440, 710, 915, 1010, 1310]).finish();
    },
  },
];

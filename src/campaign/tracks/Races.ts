import type { TrackDef } from '../TrackBuilder';

/** Level 6: first over the line. Packed snow, room to pass everywhere. */
export const RACES: readonly TrackDef[] = [
  {
    id: 'boardercross', level: 6, name: 'Boardercross', highlight: 'The finish jump, where the lead can still change', scoring: 'race',
    times: [58, 49, 45], hue: 205, day: 0.16, face: 3, off: -400, at: 1300,
    build(t) {
      t.floor(13).walls(4).packed(1).trees(1600, 0.4, 44, { ahead: -40 });
      t.run(14, 16).run(40, 24);
      // The holeshot: rollers to pump, whoever is smoothest leads into the first turn.
      t.rollers(4, 12, 0.9).run(20);
      t.walls(7).turn(42, 88).turn(-56, 96);
      t.run(14).kick({ h: 1.2, up: 0, half: 9 }, 'Step down').run(24);
      t.turn(48, 92).rollers(2, 30, 1);
      t.turn(-52, 92).run(12);
      t.kick({ h: 1.5, up: 2, half: 9 }, 'Table').run(20);
      t.turn(40, 84).turn(-24, 74).run(20);
      t.walls(4).floor(14).run(60, 26);
      const from = t.s;
      t.kick({ h: 2.6, up: 6, half: 11 }, 'Finish jump');
      t.highlight(t.s - from).run(14).finish();
    },
  },
];

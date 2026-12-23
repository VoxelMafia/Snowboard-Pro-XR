import type { TrackDef } from '../TrackBuilder';

/** 0 up to a, 1 from b to c, 0 again from d on. */
const swell = (u: number, a: number, b: number, c: number, d: number): number => {
  const x = Math.max(0, Math.min(1, (u - a) / (b - a), (d - u) / (d - c)));
  return x * x * (3 - 2 * x);
};

/** Level 4: wood, cable and glowing tubes. */
export const RAILS: readonly TrackDef[] = [
  {
    id: 'gorge-rail', level: 4, name: 'Gorge Rail', highlight: 'A fallen giant across the open gorge', scoring: 'points',
    points: [8000, 19000, 27000], hue: 130, day: 0.08, face: 2, off: 400, at: 3520,
    build(t) {
      t.floor(15).walls(5).trees(170, 0.7, 34, { ahead: -40, big: 1.2 });
      t.run(14, 28, 14).run(28, 28);
      t.rail(40, { ahead: 4 }).rail(32, { dl: -7, ahead: 16 }).rail(32, { dl: 7, ahead: 50 }).run(54).run(20, 18);
      t.kick({ h: 2, up: 2, half: 11 }, 'Rim').run(16);
      // Along the gorge: it opens on the right of the way, wide and deep, and has a trunk of its own at the bottom.
      // Then the way swings over it: a single tree lies from edge to edge, and the rest ride down through it.
      t.trees(330, 0.7, 62, { big: 1.2 });
      const len = 300;
      t.shape(len, (u, d) => {
        const c = 27 - 54 * swell(u, 105, 245, 1000, 1001);
        return -7 * swell(u, 0, 50, 230, len) * swell(d, c - 21, c - 5, c + 5, c + 21);
      });
      t.rail(48, { ahead: 16 }).rail(48, { dl: 27, ahead: 56 }).rail(40, { dl: -7, ahead: 82 }).rail(64, { ahead: 143, piece: 64, h: 0.3 }).rail(48, { dl: -27, ahead: 222 }).rail(40, { dl: 7, ahead: 222 });
      t.run(215, 34).rollers(2, 34, 1.2).run(17);
      t.run(24, 18).drop(3, 'Way out').run(20);
      t.trees(700, 0.7, 40, { big: 1.2 });
      t.turn(26, 90).rail(40, { ahead: 2 }).rail(40, { dl: -7, ahead: 10 }).rail(40, { dl: 7, ahead: 30 }).run(50).turn(-26, 90).run(10, 24);
      t.kick({ h: 2, up: 3, half: 11 }, 'Root plate').run(14);
      t.rail(40, { dl: -6, ahead: 6 }).rail(40, { dl: 6, ahead: 6 }).rollers(2, 32, 1.2);
      // Quiet: the wind has swept the rim hard, and it runs out level into the air.
      // (46: with the edge on this metre of the snow's grid nobody loses speed on it; 43 and 44 dropped some riders into the gorge)
      t.run(50).packed(1).run(46, 13);
      const from = t.s;
      // (no wider than whoever misses the tree clears at half its speed)
      t.drop(9, 'The gorge', { len: 11, depth: 22 }).packed(0);
      // The giant's root end lies along the near rim, low enough to ride onto anywhere, and the trunk goes straight on out from it.
      t.rail(30, { piece: 10, h: 0.3, ahead: t.lip - t.s - 61 }).rail(90, { piece: 30, h: 0.3, ahead: t.lip - t.s - 31 });
      t.highlight(t.s - from);
      t.run(30).rail(32, { ahead: 4 }).run(60).finish();
    },
  },
  {
    id: 'ropeway', level: 4, name: 'Ropeway', highlight: '150 metres on the old cable, high over the ground', scoring: 'points',
    points: [8000, 16000, 21000], hue: 20, day: 0.57, snow: 0.2, face: 2, off: -400, at: 5740,
    build(t) {
      t.floor(18).walls(4).trees(1600, 0.06, 60, { ahead: -40 });
      t.run(14, 22, 16).run(34, 28);
      // The cable's torn end lies on the snow, dead ahead.
      t.rail(45, { look: 'cable', piece: 15, ahead: 4 }).rail(32, { look: 'avyFence', dl: -7, h: 0.4, ahead: 14 }).rail(32, { look: 'avyFence', dl: 7, h: 0.4, ahead: 40 }).run(60).run(16, 24);
      t.kick({ h: 2, up: 4, half: 11 }, 'Loading ramp').run(20);
      // Down past the rusty fences that kept the snow off the masts.
      t.turn(34, 95).rail(40, { look: 'avyFence', h: 0.4 }).rail(40, { look: 'avyFence', dl: -7, h: 0.4, ahead: 10 }).run(46).turn(-34, 95);
      t.rail(40, { look: 'avyFence', dl: -7, h: 0.4, ahead: 2 }).rail(40, { look: 'avyFence', dl: 6, h: 0.4, ahead: 2 }).rail(40, { look: 'avyFence', h: 0.4, ahead: 20 }).rollers(2, 32, 1.2).run(14);
      t.drop(3, 'Broken wall').run(26);
      // A first span, some metres up: what is to come, in small. (Two old supports lie beside it.)
      t.turn(-34, 95).run(10, 28);
      t.run(8, 46, 40).rail(50, { look: 'cable', piece: 25, h: 0.12, straight: true, ahead: 2 }).rail(40, { dl: 6, ahead: 4 }).rail(40, { dl: -6, ahead: 30 }).run(20, 46, 50).run(34, 20, 70);
      t.turn(34, 95);
      // Quiet.
      t.run(50).run(40, 26);
      // (a gully leads down to the cable's end: whoever lets the board run comes out right on it)
      t.shape(90, (u, d) => -2.4 * swell(u, 0, 45, 72, 90) * (1 - Math.min(1, Math.hypot(d, 1.5) / 10)), -62);
      const from = t.s;
      // Here the hill breaks away under the cable and comes back up to it at its end.
      t.run(12, 46, 50);
      // The ropes that carried the cars and the one that pulled them: three friends slide side by side. The first
      // two lie on the snow for a while before the hill leaves them: time enough to get on.
      for (const dl of [0, 6]) t.rail(50, { look: 'cable', piece: 10, h: 0.3, ahead: -48, dl });
      for (const dl of [-6, 0, 6]) t.rail(150, { look: 'cable', piece: 25, h: 0.12, straight: true, ahead: 2, dl });
      t.run(80, 46, 60).run(75, 20, 90);
      t.highlight(t.s - from);
      t.run(10, 20).drop(3.5, 'Valley station').run(50).finish();
    },
  },
  {
    id: 'neon-tubes', level: 4, name: 'Neon Tubes', highlight: 'From tube to tube to tube without touching the snow', scoring: 'points',
    points: [12000, 26000, 36000], hue: 285, day: 0.72, face: 2, off: 400, at: 5740,
    build(t) {
      const O = 24, P = 275, from0 = t.s;
      const tube = (hue: number, len: number, dl: number, ahead: number): void => { t.rail(len, { look: hue === O ? 'tubeOrange' : 'tubePurple', dl, ahead }).glow(-ahead, { dl, hue, ahead: ahead + len + 2 }); };
      t.floor(14).walls(7).trees(1600, 0.9, 34, { ahead: -40, birch: true });
      t.run(14, 28, 14).run(32, 28);
      tube(O, 40, 0, 4); tube(P, 32, -7, 14);
      t.run(56);
      t.kick({ h: 2, up: 4, half: 11 }, 'Spark').run(20);
      // One that bends with the way.
      tube(P, 80, 0, 4); tube(O, 40, 7, 30);
      t.turn(24, 84).turn(-24, 84);
      tube(O, 40, -6, -44); tube(P, 40, 6, 6); tube(O, 40, 0, 4);
      t.rollers(2, 27, 1);
      t.run(6).kick({ h: 2.2, up: 5, half: 11 }, 'Flash').run(16);
      tube(P, 40, 7, 20);
      t.turn(-24, 84);
      tube(O, 40, 0, 2); tube(P, 40, -7, 24);
      t.run(46).turn(24, 84);
      t.glow(t.s - from0, { ahead: 10 });
      // Quiet: the lights along the way go out, and four tubes shine ahead.
      t.run(60).run(20, 28);
      const from = t.s;
      for (const k of [0, 1, 2, 3]) tube(k % 2 ? P : O, 40, 0, 4 + 46 * k);
      // (two more for whoever has slipped off: a second chance, and a friend's own way through)
      tube(P, 40, -7, 72); tube(O, 40, 7, 118);
      // (the way snakes, and each gap lies where it runs straight: the next tube is always dead ahead)
      t.swing(12, 94).run(92).swing(-12, 94).run(92);
      t.highlight(t.s - from);
      t.kick({ h: 2.2, up: 5, half: 11 }, 'Afterglow').run(40).finish();
    },
  },
];

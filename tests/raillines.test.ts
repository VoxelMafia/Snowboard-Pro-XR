import * as THREE from 'three';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { EventBus, type GameEvents, type LandingEvent } from '../src/core/EventBus';
import { createInput } from '../src/physics/Biomechanics';
import { JOIN_GAP, linkRails, makeRail, StaticRails, type Rail } from '../src/physics/Rails';
import { ARCADE_PHYSICS, DEFAULT_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { LINES_IN_VIEW, RailRenderer } from '../src/render/RailRenderer';
import { POINTS, linePoints } from '../src/score/Scoring';
import { ChunkGenerator } from '../src/terrain/ChunkGenerator';
import { FeaturePlacer, type Feature } from '../src/terrain/FeaturePlacer';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { TrickTracker } from '../src/training/TrickTracker';
import { InclinedPlane, run } from './helpers';

const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** Rails through the points, in order; `line` 0 leaves them as pieces on their own. */
function rails(line: number, ...points: Vector3[][]): Rail[] {
  const out = points.map((p, i) => makeRail(100 + i, 'rail', p[0]!, p[1]!));
  if (line) linkRails(line, out);
  return out;
}

/** A rider put on the flat at (x, z = 0), riding toward -Z at `speed`, and what happened to them. */
function ride(list: Rail[], x: number, speed: number, cfg = DEFAULT_PHYSICS) {
  const bus = new EventBus<GameEvents>();
  const locks: GameEvents['railLock'][] = [], exits: GameEvents['railExit'][] = [], bails: string[] = [];
  bus.on('railLock', (e) => locks.push({ ...e }));
  bus.on('railExit', (e) => exits.push({ ...e }));
  bus.on('bail', (e) => bails.push(e.reason));
  const p = new SnowboardPhysics(new InclinedPlane(0), cfg, bus, new StaticRails(list));
  p.reset(x, 0, 0, -1, speed);
  return { p, locks, exits, bails, input: createInput() };
}

describe('rail lines: pieces end to end ridden as one', () => {
  // Three pieces: straight, a bend to the side, a kink up and down again.
  const A = v3(0, 0.3, -2), B = v3(0, 0.3, -10), C = v3(1, 0.3, -18), D = v3(1, 0.9, -24), E = v3(1, 0.3, -30);

  it('pieces that meet are linked, pieces a hop apart are not, and each knows its place', () => {
    const [a, b, c] = rails(9, [A, B], [B, C], [v3(1, 0.3, -18 - JOIN_GAP - 1), v3(1, 0.3, -30)]);
    expect(a!.next).toBe(b);
    expect(b!.prev).toBe(a);
    expect(b!.next).toBeNull();
    expect(c!.prev).toBeNull();
    expect([a!.piece, b!.piece, c!.piece]).toEqual([0, 1, 2]);
    expect(c!.pieces).toBe(3);
    expect(c!.line).toBe(9);
    expect(makeRail(1, 'rail', A, B).line).toBe(0);
  });

  it('the board passes over a bend and a kink without leaving the grind: one lock, one exit at the far end, the whole distance', () => {
    const list = rails(9, [A, B], [B, C], [C, D], [D, E]);
    const { p, locks, exits, bails, input } = ride(list, 0, 7);
    const seen = new Set<number>();
    let worstStep = 0, lastY = NaN, style = '', lean = NaN;
    run(p, input, 120 * 8, () => {
      const rc = p.state.rail;
      if (!rc) return;
      seen.add(rc.rail.piece);
      if (!Number.isNaN(lastY)) worstStep = Math.max(worstStep, Math.abs(p.state.position.y - lastY));
      lastY = p.state.position.y;
      style = rc.style; lean = rc.lean;
    }, () => exits.length > 0);
    expect(bails).toEqual([]);
    expect(locks.length).toBe(1);
    expect(exits.length).toBe(1);
    expect([...seen]).toEqual([0, 1, 2, 3]);
    expect(style).toBe('fiftyFifty');
    expect(lean).toBe(0); // (balance carried over, not reset or knocked)
    // No jump in height at a joint: a step is never more than the slide itself covers.
    expect(worstStep).toBeLessThan(0.05);
    const total = list.reduce((s, r) => s + r.length, 0);
    expect(exits[0]!.distance).toBeGreaterThan(total - 0.5);
    expect(exits[0]!.distance).toBeLessThan(total + 0.2);
    expect(exits[0]!).toMatchObject({ line: 9, piece: 3, pieces: 4, end: true });
    expect(locks[0]!).toMatchObject({ line: 9, piece: 0, pieces: 4 });
  });

  it('a jump off in the middle of a line leaves it there', () => {
    const { p, exits, input } = ride(rails(9, [A, B], [B, C], [C, D], [D, E]), 0, 7);
    run(p, input, 120 * 8, () => { input.pop = p.state.rail && p.state.rail.rail.piece === 1 ? 1 : 0; }, () => exits.length > 0);
    expect(exits[0]!).toMatchObject({ piece: 1, end: false });
  });

  it('a piece on its own still ends where it ends', () => {
    const { p, exits, input } = ride(rails(0, [A, B], [B, C]), 0, 7);
    run(p, input, 120 * 4, undefined, () => exits.length > 0);
    expect(exits[0]!.distance).toBeLessThan(8.2);
    expect(exits[0]!.line).toBe(0);
  });

  it('speed: a line never slides slower than the rider got on, and gains a little downhill; one piece slows as before', () => {
    const exitSpeed = (line: number, endY: number): { vIn: number; vOut: number } => {
      const { p, locks, exits, input } = ride(rails(line, [A, v3(0, endY, -22)]), 0, 6);
      let vIn = 0, vOut = 0;
      run(p, input, 120 * 8, () => {
        const rc = p.state.rail;
        if (!rc) return;
        if (!vIn) vIn = Math.abs(rc.speed);
        vOut = Math.abs(rc.speed);
      }, () => exits.length > 0 || p.state.crashed);
      expect(locks.length).toBe(1);
      return { vIn, vOut };
    };
    // Level and uphill: friction and the climb would slow it.
    const flatOne = exitSpeed(0, 0.3), flatLine = exitSpeed(9, 0.3), upLine = exitSpeed(9, 0.8);
    expect(flatOne.vOut).toBeLessThan(flatOne.vIn - 0.3);
    expect(flatLine.vOut).toBeGreaterThanOrEqual(flatLine.vIn);
    expect(upLine.vOut).toBeGreaterThanOrEqual(upLine.vIn);
    // Downhill: what gravity gives, and railLineGain on top.
    const down = (gain: number): { v: number; t: number } => {
      const { p, exits, input } = ride(rails(9, [v3(0, 2.3, 1), v3(0, 0.3, -19)]), 0, 6, { ...DEFAULT_PHYSICS, railLineGain: gain });
      p.state.position.y = 2.3;
      p.state.grounded = false;
      let v = 0, t = 0;
      run(p, input, 120 * 8, () => { if (p.state.rail) { v = Math.abs(p.state.rail.speed); t += 1 / 120; } }, () => exits.length > 0);
      return { v, t };
    };
    const plain = down(0), helped = down(DEFAULT_PHYSICS.railLineGain);
    expect(plain.v).toBeGreaterThan(6.5); // (gravity alone already speeds it up)
    expect(helped.v).toBeGreaterThan(plain.v + 0.5 * DEFAULT_PHYSICS.railLineGain * helped.t);
    expect(helped.v).toBeLessThan(plain.v + 1.1 * DEFAULT_PHYSICS.railLineGain * helped.t); // (a little, not a rocket)
  });

  it('lock-on: coming down out of the air a line is found from 0.8 m to the side, one trunk only from close by', () => {
    // The board comes down beside the middle of the rail; what counts is whether it is on it at once
    // (given time, the gentle pull toward a rail ahead brings it over anyway).
    const drop = (line: number, x: number, grounded: boolean): boolean => {
      const { p, locks, input } = ride(rails(line, [v3(0, 0.3, 3), v3(0, 0.3, -20)]), x, 7, ARCADE_PHYSICS);
      if (!grounded) { p.state.position.y = 0.5; p.state.grounded = false; }
      run(p, input, 1);
      return locks.length > 0;
    };
    // (A straight board reaches rail.capture 0.28 to the side by itself, plus the help.)
    const beside = 0.28 + (ARCADE_PHYSICS.railAssist + ARCADE_PHYSICS.railLineAssist) / 2;
    expect(ARCADE_PHYSICS.railLineAssist).toBeGreaterThan(ARCADE_PHYSICS.railAssist + 0.3);
    expect(drop(9, beside, false)).toBe(true);
    expect(drop(0, beside, false)).toBe(false);
    expect(drop(0, 0.5, false)).toBe(true); // (the single trunk's reach is what it was)
    expect(drop(9, 0.28 + ARCADE_PHYSICS.railLineAssist + 0.2, false)).toBe(false);
    // Riding on the snow beside it, a line is no easier to touch than a trunk.
    expect(drop(9, beside, true)).toBe(false);
  });

  it('balance: on a line an off-centre entry left alone stays up longer, and the stick still tips or saves it', () => {
    const fall = (line: number, edge: number): number => {
      const { p, locks, bails, input } = ride(rails(line, [A, v3(0, 0.3, -200)]), 0.2, 6);
      input.edge = edge;
      const steps = run(p, input, 120 * 20, undefined, () => bails.length > 0);
      expect(locks.length).toBe(1);
      expect(bails).toEqual(['railBalance']);
      return steps;
    };
    const one = fall(0, 0), line = fall(9, 0);
    expect(line).toBeGreaterThan(one * 1.25);
    // Leaning the wrong way throws it away sooner; the lean still matters.
    expect(fall(9, -0.6)).toBeLessThan(line);
    // Held by the rider it stays up the whole way.
    const { p, bails, input } = ride(rails(9, [A, v3(0, 0.3, -40)]), 0.2, 6);
    run(p, input, 120 * 10, () => {
      const rc = p.state.rail;
      input.edge = rc ? Math.max(-1, Math.min(1, rc.lean * 1.6 + rc.leanRate * 0.5)) : 0;
    }, () => !p.state.rail && p.state.time > 1);
    expect(bails).toEqual([]);
  });
});

describe('rail lines: points', () => {
  const land: LandingEvent = {
    grade: 'stomp', impactSpeed: 2, misalignment: 0, rotation: 0, airTime: 0.2, grabTime: 0,
    switchLanding: false, switchTakeoff: false, flip: 0, grabKind: '', grabTweak: 0, x: 0, z: -50, time: 9,
  };
  const tracker = () => {
    const bus = new EventBus<GameEvents>();
    return { bus, t: new TrickTracker(bus, new SlopeSpline({ seed: 1 }), null) };
  };
  const on = (bus: EventBus<GameEvents>, line: number, piece: number, pieces: number) =>
    bus.emit('railLock', { kind: 'rail', style: 'fiftyFifty', time: 1, trick: '50-50', line, piece, pieces });
  const off = (bus: EventBus<GameEvents>, line: number, piece: number, pieces: number, distance: number, end = true) =>
    bus.emit('railExit', { kind: 'rail', style: 'fiftyFifty', distance, time: 2, line, piece, pieces, end });
  const base = (locks: number, metres: number, extra: number) =>
    Math.round((locks * POINTS.railOn + metres * POINTS.railMetre + extra + 0.2 * POINTS.airPerSecond) * POINTS.stomp);

  it('linePoints', () => {
    expect(linePoints(0, 0)).toBe(0);
    expect(linePoints(1, 0)).toBe(POINTS.railLine);
    expect(linePoints(1, 2)).toBe(POINTS.railLine + 2 * POINTS.railTransfer);
  });

  it('a whole line, with a hop over its gap, pays the line bonus once and is named once', () => {
    const { bus, t } = tracker();
    on(bus, 5, 0, 4);
    off(bus, 5, 1, 4, 22); // (pieces 0 and 1 are joined: left at the gap after piece 1)
    on(bus, 5, 2, 4);
    off(bus, 5, 3, 4, 20);
    bus.emit('land', land);
    expect(t.last!.trick).toBe('50-50 rail full line');
    expect(t.last!.points).toBe(base(2, 42, POINTS.railLine));
  });

  it('no bonus for a line joined late, left early, or with a piece jumped over', () => {
    for (const [first, last, end, skip] of [[1, 3, true, false], [0, 2, true, false], [0, 3, false, false], [0, 3, true, true]] as const) {
      const { bus, t } = tracker();
      on(bus, 5, first, 4);
      if (skip) { off(bus, 5, 0, 4, 10); on(bus, 5, 2, 4); }
      off(bus, 5, last, 4, 30, end);
      bus.emit('land', land);
      expect(t.last!.trick, `${first} ${last} ${end} ${skip}`).toBe('50-50 rail');
      expect(t.last!.points).toBe(base(skip ? 2 : 1, skip ? 40 : 30, 0));
    }
  });

  it('line to line without touching snow is a transfer; with a landing between it is not', () => {
    const { bus, t } = tracker();
    on(bus, 5, 2, 3);
    off(bus, 5, 2, 3, 10);
    on(bus, 8, 0, 3);
    off(bus, 8, 2, 3, 30);
    bus.emit('land', land);
    expect(t.last!.trick).toBe('50-50 to 50-50 rail full line transfer');
    expect(t.last!.points).toBe(base(2, 40, POINTS.railLine + POINTS.railTransfer));
    on(bus, 5, 2, 3);
    off(bus, 5, 2, 3, 10);
    bus.emit('land', land);
    on(bus, 8, 1, 3);
    off(bus, 8, 2, 3, 10);
    bus.emit('land', land);
    expect(t.last!.trick).toBe('50-50 rail');
    // From a single log onto a line is no transfer either.
    bus.emit('railLock', { kind: 'rail', style: 'fiftyFifty', time: 1, trick: '50-50' });
    bus.emit('railExit', { kind: 'rail', style: 'fiftyFifty', distance: 5, time: 2 });
    on(bus, 8, 1, 3);
    off(bus, 8, 2, 3, 10);
    bus.emit('land', land);
    expect(t.last!.trick).toBe('50-50 to 50-50 rail');
  });

  it('a fall loses the line', () => {
    const { bus, t } = tracker();
    on(bus, 5, 0, 2);
    bus.emit('bail', { reason: 'railBalance', time: 3 });
    on(bus, 5, 1, 2);
    off(bus, 5, 1, 2, 10);
    bus.emit('land', land);
    expect(t.last!.trick).toBe('50-50 rail');
  });
});

describe('deadfall lines in the tree worlds', () => {
  function world(seed: number) {
    const spline = new SlopeSpline({ seed });
    const fp = new FeaturePlacer(seed);
    const terrain = new ChunkGenerator(spline, { seed, decorate: fp.decorate });
    terrain.getChunk(0);
    return { spline, fp, terrain };
  }
  /** Every deadfall line of the first section of `zone` on the faces either side of the start. */
  function linesOf(fp: FeaturePlacer, zone: string): { all: readonly Feature[]; lines: Feature[][] }[] {
    const out: { all: readonly Feature[]; lines: Feature[][] }[] = [];
    for (const b of [-1, 0, 1]) {
      for (let k = 1; k < 80; k++) {
        if (fp.freeZone(k, b) !== zone) continue;
        const all = fp.section(k, b), ids = [...new Set(all.filter((f) => f.line && f.line < 2 ** 44 && (f.look ?? 'trunk') === 'trunk').map((f) => f.line!))]; // (not the rails below kickers: railtypes.test.ts)
        out.push({ all, lines: ids.map((id) => all.filter((f) => f.line === id)) });
        break;
      }
    }
    return out;
  }

  it('drawn: the shared buffers hold whole vertices, however far they grow', () => {
    const { fp } = world(1337), sizes = new Set<number>();
    for (const [s, l] of [[1500, 1000], [900, 0], [2100, -400]] as const) {
      const view = new RailRenderer(fp, 12, false); // (a fresh one each: its buffers only ever grow)
      for (let i = 0; i < 40; i++) view.update(s + i * 8, l);
      view.group.traverse((o) => {
        const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        for (const a of Object.values(g?.attributes ?? {})) { expect(a.array.length % a.itemSize).toBe(0); sizes.add(a.array.length); }
      });
    }
    expect(sizes.size).toBeGreaterThan(3);
  });

  it('drawn: the shared buffers hold every part at its place all the way down, and only what changed is sent again', () => {
    const { fp } = world(1337), view = new RailRenderer(fp, 12, false), o = new THREE.Vector3();
    type Slot = { id: number; near: boolean; group: THREE.Group; metal: THREE.Mesh; paint: THREE.Mesh };
    const { slots, merged } = view as unknown as { slots: Slot[]; merged: { mesh: THREE.Mesh }[] };
    let sent = 0, whole = 0, fills = 0, wrong = 0, checked = 0;
    const seen = merged.map(() => 0), card = merged.map(() => new Float32Array(0));
    for (let i = 0; i < 300; i++) {
      if (i === 150) view.setOrigin(o.set(30, -400, -900));
      view.update(900 + i * 4, 0);
      merged.forEach((m, k) => {
        const at = m.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        if (at.version === seen[k]! || !at.count) return;
        // What the graphics card gets: all of a new buffer, or the marked stretch of the one it has.
        const range = at.updateRanges[0], old = card[k]!.length === at.array.length;
        if (old && range) card[k]!.set((at.array as Float32Array).subarray(range.start, range.start + range.count), range.start); else card[k] = (at.array as Float32Array).slice();
        sent += old && range ? range.count : at.array.length; whole += at.array.length;
        at.clearUpdateRanges(); seen[k] = at.version;
        fills++;
      });
      if (i % 10 || (view as unknown as { dirty: boolean }).dirty) continue; // (a line just made is drawn in the next frame)
      checked++;
      merged.forEach((m, k) => {
        let n = 0;
        for (const s of slots) {
          if (s.id < 0 || s.near !== k < 2) continue;
          const g = (k % 2 ? s.paint : s.metal).geometry, p = g.getAttribute('position');
          for (let j = 0; p && j < (g.index ? g.index.count : p.count); j++) {
            const v = g.index ? g.index.getX(j) : j;
            if (Math.abs(card[k]![n++]! - p.getX(v) - s.group.position.x) + Math.abs(card[k]![n++]! - p.getY(v) - s.group.position.y) + Math.abs(card[k]![n++]! - p.getZ(v) - s.group.position.z) > 1e-3) wrong++;
          }
        }
        if (n / 3 !== m.mesh.geometry.drawRange.count && m.mesh.visible) wrong++;
      });
    }
    expect(wrong).toBe(0);
    expect(checked).toBeGreaterThan(20);
    expect(fills).toBeGreaterThan(10);
    expect(sent / whole).toBeLessThan(0.5);
  }, 60000);

  it('drawn: what the board can reach does not wait for the far mountain to be laid out, and nothing drawn goes away meanwhile', () => {
    const { fp } = world(1337), view = new RailRenderer(fp, 40, false), S = 900;
    type Slot = { id: number };
    const ids = (): number[] => (view as unknown as { slots: Slot[] }).slots.map((s) => s.id).filter((id) => id >= 0);
    // How far ahead of the rider the mountain is laid out, m.
    let laid = 0;
    view.laidOut = (_s0, s1) => s1 <= S + laid;
    const frames = (): void => { for (let i = 0; i < 40; i++) view.update(S, 0); };
    frames();
    expect(ids()).toEqual([]);
    laid = 100;
    frames();
    const near = ids(), reach = fp.featuresIn(S - 40, S + 40, [], -20, 20).filter((f) => (f.kind === 'rail' || f.kind === 'box') && !f.stump && !f.line && f.s + f.length > S - 40);
    expect(near.length).toBeGreaterThan(0);
    expect(reach.length).toBeGreaterThan(0);
    for (const f of reach) expect(near).toContain(f.id);
    laid = 1000;
    frames();
    const all = ids();
    expect(all.some((id) => !near.includes(id))).toBe(true);
    laid = 100;
    view.update(S + 4, 0);
    expect(ids()).toEqual(all);
  });

  it('drawn: a whole line is one mesh held by its first trunk, boulder included, and never more than two lines at once', () => {
    const { fp } = world(1337);
    const view = new RailRenderer(fp, 10, false);
    const slots = (view as unknown as { slots: { id: number; group: { visible: boolean }; paint: { geometry: THREE.BufferGeometry } }[] }).slots;
    for (const { all, lines } of linesOf(fp, 'japan')) {
      const [near, far] = lines as [Feature[], Feature[]];
      const mid = near[Math.floor(near.length / 2)]!;
      view.update(mid.s, mid.lateral); // (standing half way down it: its first trunk is far behind)
      for (let i = 0; i < 40; i++) view.update(mid.s, mid.lateral);
      const shown = slots.filter((sl) => sl.group.visible);
      const drawn = (f: Feature) => shown.find((sl) => sl.id === f.id);
      // One slot for the line, none for its other trunks.
      const slot = drawn(near[0]!)!;
      expect(slot).toBeDefined();
      for (const p of near.slice(1)) expect(drawn(p)).toBeUndefined();
      const g = slot.paint.geometry;
      for (const name of ['position', 'normal', 'color']) expect(g.getAttribute(name).count).toBeGreaterThan(near.length * 100);
      // It reaches from the first trunk's root to the last one's tip, and down to the foot of the boulder.
      g.computeBoundingBox();
      const first = fp.railFor(near[0]!)!, last = fp.railFor(near[near.length - 1]!)!, kink = fp.railFor(near.find((p) => p.prop)!)!;
      expect(g.boundingBox!.max.y).toBeGreaterThan(first.a.y - 0.2);
      expect(g.boundingBox!.min.y).toBeLessThan(last.b.y);
      expect(g.boundingBox!.containsPoint(new THREE.Vector3(kink.a.x, kink.a.y - 0.8, kink.a.z))).toBe(true);
      // Every other log, stump-free rail and snag of the section is still drawn; lines stay at two.
      const lineSlots = shown.filter((sl) => all.some((f) => f.id === sl.id && f.line));
      expect(lineSlots.length).toBeLessThanOrEqual(LINES_IN_VIEW);
      expect(drawn(far[0]!)).toBeDefined();
    }
  }, 60000);

  for (const seed of [1337, 7, 20261219]) {
    const { fp, terrain, spline } = world(seed);
    for (const zone of ['japan', 'glades', 'gully']) {
      it(`seed ${seed}, ${zone}: two lines a section, 3 to 6 trunks, 30 to 80 m, one kink over a boulder, a gap to hop, clear of every hit and landing`, () => {
        const found = linesOf(fp, zone);
        expect(found.length).toBeGreaterThan(0);
        for (const { all, lines } of found) {
          expect(lines.length).toBe(2);
          expect(lines.length).toBeLessThanOrEqual(LINES_IN_VIEW);
          for (const ps of lines) {
            expect(ps.length).toBeGreaterThanOrEqual(3);
            expect(ps.length).toBeLessThanOrEqual(6);
            const first = ps[0]!, last = ps[ps.length - 1]!, span = last.s + last.length - first.s;
            expect(span).toBeGreaterThanOrEqual(30);
            expect(span).toBeLessThanOrEqual(80);
            expect(Math.floor(first.s / 260)).toBe(Math.floor((last.s + last.length) / 260)); // (inside its section)
            expect(ps.filter((p) => p.prop).length).toBe(1);
            let gaps = 0;
            ps.forEach((p, i) => {
              expect(p.kind).toBe('rail');
              expect(p.natural).toBe(true);
              expect([p.piece, p.pieces]).toEqual([i, ps.length]);
              // Along the fall line: a trunk drifts sideways by a tenth of its length at most.
              expect(Math.abs(p.skew ?? 0)).toBeLessThan(p.length * 0.13);
              if (i > 0) {
                const gap = p.s - ps[i - 1]!.s - ps[i - 1]!.length;
                if (gap > 0.05) { gaps++; expect(gap).toBeGreaterThan(1); expect(gap).toBeLessThan(2.2); }
              }
              // Never in a hit's run-in, take-off or landing (trees just stand back from it).
              for (const o of all) {
                if (o.line === p.line || o.kind === 'glade' || o.kind === 'halfpipe') continue; // (a gully's line lies along its floor)
                const inside = p.s + p.length > o.s - 4 && p.s < o.s + o.length + 4 && Math.abs(p.lateral - o.lateral) < (o.width + p.width) / 2 + 3;
                expect(inside, `trunk at ${p.s.toFixed(0)},${p.lateral.toFixed(0)} in a ${o.kind} at ${o.s.toFixed(0)},${o.lateral.toFixed(0)}`).toBe(false);
              }
            });
            expect(gaps).toBeGreaterThanOrEqual(1);
            expect(gaps).toBeLessThanOrEqual(2);
          }
        }
      }, 60000);

      it(`seed ${seed}, ${zone}: the trunks meet at their joints, lie clear of the snow, the boulder is solid, and the line rides end to end`, () => {
        const w = new Float64Array(2), loc = new Float64Array(2);
        let whole = 0, lines = 0;
        for (const { lines: found } of linesOf(fp, zone)) for (const ps of found) {
          lines++;
          const rs = ps.map((p) => fp.railFor(p)!);
          rs.forEach((r, i) => {
            const p = ps[i]!;
            expect(r.line).toBe(p.line);
            const joined = i + 1 < ps.length && ps[i + 1]!.s - p.s - p.length < 0.05;
            expect(r.next).toBe(joined ? rs[i + 1] : null);
            if (joined) expect(r.b.distanceTo(rs[i + 1]!.a)).toBe(0);
            // Downhill all the way, kink included, and never buried.
            expect(r.dir.y).toBeLessThan(0);
            for (let j = 0; j <= 8; j++) {
              const u = j / 8, x = r.a.x + (r.b.x - r.a.x) * u, z = r.a.z + (r.b.z - r.a.z) * u;
              spline.project(x, z, p.s, loc);
              expect(r.a.y + (r.b.y - r.a.y) * u - terrain.heightLocal(loc[0]!, loc[1]!)).toBeGreaterThan(0.05);
            }
            if (p.prop) {
              const ground = terrain.heightLocal(p.s, p.lateral - (p.skew ?? 0) / 2);
              expect(fp.obstacleAt(r.a.x, r.a.z, 0.3, ground + 0.3)).toBe('rock');
              expect(fp.obstacleAt(r.a.x, r.a.z, 0.3, r.a.y)).toBeNull(); // (the trunk on top of it is clear)
              expect(r.a.y - ground).toBeGreaterThan(p.prop + 0.3);
            }
          });
          // Ride it: onto the first trunk from the snow above it, hands off the stick, to the far end.
          // (A pad player's helped balance; the gaps are short enough to carry over at this speed.)
          const bus = new EventBus<GameEvents>();
          const physics = new SnowboardPhysics(terrain, ARCADE_PHYSICS, bus, fp, fp);
          const r0 = rs[0]!;
          spline.toWorldXZ(ps[0]!.s - 6, ps[0]!.lateral, w);
          physics.reset(w[0]!, w[1]!, r0.dir.x, r0.dir.z, 9);
          const input = createInput();
          input.assist = 1;
          let first = -1, next = 0, clean = true, done = false, slid = 0, vIn = 0, vOut = 0;
          bus.on('railLock', (e) => {
            if (first < 0) { first = e.piece!; vIn = physics.state.velocity.length(); }
            if (e.piece !== next) clean = false;
          });
          bus.on('railExit', (e) => {
            next = e.piece! + 1;
            slid += e.distance;
            if (!e.end) clean = false;
            if (e.piece === ps.length - 1) { done = true; vOut = physics.state.velocity.length(); }
          });
          for (let i = 0; i < 120 * 14 && !physics.state.crashed && !done; i++) physics.step(input, 1 / 120);
          if (first === 0 && clean && done) {
            whole++;
            expect(slid).toBeGreaterThan(ps.reduce((sum, p) => sum + p.length, 0) * 0.8); // (after a gap it comes down a few metres along the next trunk)
            expect(vOut).toBeGreaterThanOrEqual(vIn);
          }
        }
        expect(lines).toBeGreaterThan(0);
        expect(whole).toBe(lines);
      }, 120000);
    }
  }
});

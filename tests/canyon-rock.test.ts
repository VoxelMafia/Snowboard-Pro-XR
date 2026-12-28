import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { wayOut, Wedged } from '../src/flow/Wedged';
import type { GetUpWorld } from '../src/flow/GetUp';
import { DeckGround } from '../src/living/LiftRails';
import { createInput } from '../src/physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from '../src/physics/SnowboardPhysics';
import { IceBuffers, IceMesher, NEAR, NEAR_LITE, ROOM } from '../src/render/IceWallView';
import { type IceWall, RIM } from '../src/terrain/IceWalls';
import { RIDER_WIDE, RockWalls } from '../src/terrain/RockWalls';
import { rideWorld } from './dream/lineRider';

/** The canyon's rock against whoever rides into it: solid where it is drawn, and nothing that steers anybody round it. */
const MID = 399;

describe("the canyon's rock", () => {
  const w = rideWorld(), fp = w.features, H = (s: number, l: number): number => w.ground.heightLocal(s, l), p = new Float64Array(2), q = new Float64Array(2);
  const newRock = (): RockWalls => new RockWalls(fp, w.spline, H);
  /** Lays out all that is near (x, z). */
  const at = (rock: RockWalls, x: number, z: number, s: number): void => { for (let i = 0; i < 20; i++) rock.look(x + (i & 1) * 4, z, s); };
  /** Every `each`th place on the outline of a wall that faces the open: where it is, and which way it looks. */
  function* faces(wall: IceWall, each: number): Generator<[number, number, number, number]> {
    for (let i = 0, r = wall.rim; i + RIM < r.length; i += RIM * each) if (r[i + 4] === 1 && r[i] === r[i]) yield [r[i]!, r[i + 1]!, r[i + 2]!, r[i + 3]!];
  }

  it('is met where it is seen', () => {
    const m = new IceMesher(w.ground, w.spline), rock = newRock(), off: number[] = [];
    for (const k of [2, 8, 12]) for (const wall of fp.iceWalls(k, MID)) {
      const buf = new IceBuffers(ROOM[NEAR]);
      m.begin(wall, buf, NEAR);
      for (let i = 0; i < 2 * wall.blocks.length; i++) m.step(); // (the rock without its drift)
      for (const [s, l, ns, nl] of faces(wall, 4)) {
        w.spline.toWorldXZ(s + ns * 4, l + nl * 4, p); w.spline.toWorldXZ(s - ns * 3, l - nl * 3, q);
        const long = Math.hypot(q[0]! - p[0]!, q[1]! - p[1]!), dx = (q[0]! - p[0]!) / long, dz = (q[1]! - p[1]!) / long, y = H(s + ns * 0.4, l + nl * 0.4);
        const drawn = Math.min(...[0.5, 0.8, 1.1, 1.4].map((up) => ray(buf, p[0]! - m.anchor[0]!, y + up - m.anchor[1]!, p[1]! - m.anchor[2]!, dx, dz)));
        if (drawn > long + 3) continue;
        at(rock, p[0]!, p[1]!, s);
        let met = 0;
        while (met < long + 3 && rock.meet(p[0]! + dx * met, y, p[1]! + dz * met, 0.02) <= 0) met += 0.05;
        off.push(met - drawn);
      }
    }
    off.sort((a, b) => a - b);
    const within = (d: number): number => off.filter((o) => Math.abs(o) < d).length / off.length;
    console.log(`${off.length} places: half of them within ${Math.abs(off[off.length >> 1]!).toFixed(2)} m, ${Math.round(within(0.3) * 100)} % within 0.3 m, ${Math.round(within(0.8) * 100)} % within 0.8 m`);
    expect(off.length).toBeGreaterThan(200);
    expect(within(0.3)).toBeGreaterThan(0.75);
    expect(within(0.8)).toBeGreaterThan(0.88);
    expect(rock.dropped).toBe(0);
  }, 60000);

  it('stops who rides into it: a graze scrapes, a hard hit is a fall, and nobody gets in or is moved a metre in a step', () => {
    const floor = new DeckGround(w.ground), bus = new EventBus(), ph = new SnowboardPhysics(floor, ARCADE_PHYSICS, bus, fp, fp), st = ph.state, input = createInput(), was = new Vector3(), rock = floor.rock = ph.ragdoll.rock = newRock(), rows: string[] = [];
    const rides = (deg: number, v: number): { met: number; fell: number; on: number } => {
      let met = 0, fell = 0, on = 0, deepest = 0, jump = 0;
      const c = Math.cos((deg * Math.PI) / 180), z = Math.sin((deg * Math.PI) / 180);
      for (const k of [2, 3, 8]) for (const wall of fp.iceWalls(k, MID)) for (const [s, l, ns, nl] of faces(wall, 30)) {
        // Down the slope along the wall, turned `deg` into it.
        const flat = Math.abs(nl) <= 0.02, ts = flat ? 1 : Math.abs(nl), tl = flat ? 0 : -Math.sign(nl) * ns, hs = ts * c - ns * z, hl = tl * c - nl * z, back = Math.min(14, 3 / Math.max(0.15, z) + 2), a = s - hs * back, b = l - hl * back;
        w.spline.toWorldXZ(a, b, p); w.spline.toWorldXZ(a + hs, b + hl, q);
        at(rock, p[0]!, p[1]!, a);
        if (rock.meet(p[0]!, H(a, b), p[1]!, 0.8) > 0) continue;
        ph.reset(p[0]!, p[1]!, q[0]! - p[0]!, q[1]! - p[1]!, v);
        let hint = a, hit = 0;
        for (let t = 1; t < 360 && !st.crashed && (hit === 0 || t < hit + 120); t++) {
          was.copy(st.position); const fast = ph.speed;
          ph.step(input, 1 / 120);
          w.spline.project(st.position.x, st.position.z, hint, q); hint = q[0]!;
          const x = st.position.x, y = st.position.z;
          rock.hold(ph, hint);
          if (hit === 0 && (st.position.x !== x || st.position.z !== y)) { hit = t; met++; }
          if (st.crashed) { if (st.crashReason === 'rock') fell++; break; }
          deepest = Math.max(deepest, rock.meet(st.position.x, st.position.y, st.position.z, 0.05));
          jump = Math.max(jump, Math.hypot(st.position.x - was.x, st.position.z - was.z) - Math.max(fast, ph.speed) / 120);
        }
        if (hit > 0 && !st.crashed) on++;
      }
      rows.push(`${deg} degrees at ${v} m/s: ${met} met it, ${fell} fell, ${on} rode on, middle at most ${deepest.toFixed(2)} m in, moved ${jump.toFixed(2)} m`);
      expect(deepest, rows.at(-1)).toBeLessThan(0.6);
      expect(jump, rows.at(-1)).toBeLessThan(0.5);
      return { met, fell, on };
    };
    const slow = rides(20, 6), graze = rides(8, 20), hard = rides(45, 24);
    console.log(rows.join('\n'));
    expect(slow.met).toBeGreaterThan(30);
    expect(slow.fell).toBeLessThan(0.1 * slow.met);
    expect(graze.on).toBeGreaterThan(0.45 * graze.met);
    expect(hard.fell).toBeGreaterThan(0.7 * hard.met);
  }, 120000);

  it('lets out whoever came down inside it, and nobody is set down metres away', () => {
    const rock = newRock();
    let most = 0, long = 0, met = 0;
    for (const k of [2, 3, 8, 12]) for (const wall of fp.iceWalls(k, MID)) {
      const b = wall.blocks[wall.blocks.length >> 1]!, hd = w.spline.heading(b.s, b.l);
      if (b.h < 5) continue;
      w.spline.toWorldXZ(b.s, b.l, p);
      at(rock, p[0]!, p[1]!, b.s);
      // Down the slope at 25 m/s, in the middle of the wall, below its top.
      const body = { position: new Vector3(p[0]!, H(b.s, b.l) + b.h * 0.4, p[1]!), velocity: new Vector3(Math.sin(hd) * 25, 0, -Math.cos(hd) * 25) }, was = new Vector3();
      let n = 0;
      for (; n < 240; n++) {
        was.copy(body.position);
        if (!rock.push(body, RIDER_WIDE, (nx, nz, into) => { body.velocity.x += nx * into; body.velocity.z += nz * into; })) break;
        most = Math.max(most, body.position.distanceTo(was));
      }
      met++; long = Math.max(long, n);
    }
    console.log(`${met} walls, longest way out ${(long / 120).toFixed(2)} s, at most ${most.toFixed(2)} m a step`);
    expect(met).toBeGreaterThan(10);
    expect(most).toBeLessThan(0.5);
    expect(long).toBeLessThan(180);
  }, 60000);

  it('lets whoever rides along it slide on, past the columns that jut out of it, also with no key pressed', () => {
    const floor = new DeckGround(w.ground), ph = new SnowboardPhysics(floor, ARCADE_PHYSICS, new EventBus(), fp, fp), st = ph.state, input = createInput(), rock = floor.rock = ph.ragdoll.rock = newRock();
    // (at s 1790 columns jut half a metre to two and a half out of the wall: met head on, they stopped four riders of these six)
    for (const [s, l, dl, v] of [[1772, 78993, 0, 11], [1778, 78992, 0, 11], [1772, 78993, 0.1, 11], [1772, 78993, -0.1, 11], [1772, 78993, 0, 6], [1772, 78994, -0.05, 14]] as const) {
      w.spline.toWorldXZ(s, l, p); w.spline.toWorldXZ(s + 1, l + dl, q);
      at(rock, p[0]!, p[1]!, s);
      ph.reset(p[0]!, p[1]!, q[0]! - p[0]!, q[1]! - p[1]!, v);
      let hint: number = s, slow = 0, jump = 0;
      for (let t = 0; t < 120 * 9 && !st.crashed; t++) {
        const x = st.position.x, z = st.position.z, fast = ph.speed;
        ph.step(input, 1 / 120);
        w.spline.project(st.position.x, st.position.z, hint, q); hint = q[0]!;
        rock.hold(ph, hint);
        if (ph.speed < 0.7) slow++;
        jump = Math.max(jump, Math.hypot(st.position.x - x, st.position.z - z) - Math.max(fast, ph.speed) / 120);
      }
      expect(st.crashed || hint > s + 40, `from ${s}, ${l} at ${v} m/s: came to ${hint.toFixed(0)}`).toBe(true);
      expect(slow / 120).toBeLessThan(2);
      expect(jump).toBeLessThan(0.35);
    }
  }, 60000);

  it('keeps nobody: not in a crack, not between a slope and a wall, not where they were put inside it', () => {
    const floor = new DeckGround(w.ground), ph = new SnowboardPhysics(floor, ARCADE_PHYSICS, new EventBus(), fp, fp), st = ph.state, input = createInput(), rock = floor.rock = ph.ragdoll.rock = newRock(), kept: string[] = [], out = new Float64Array(3);
    const world: GetUpWorld = { toWorldXZ: (s, l, o) => w.spline.toWorldXZ(s, l, o), obstacleAt: (x, z, r, y) => fp.solidAt(x, z, r, y), ground: w.ground }, g = { height: 0, normal: new Vector3(), surface: 'powder' as const, depth: 0, heightOnly: false };
    let rides = 0, helped = 0, inside = 0;
    /** Rides on from (s, l) that way, leaning ahead or steering to and fro, until 6 m away from wherever they stood still. */
    const ride = (s: number, l: number, ds: number, dl: number, v: number, steer: boolean, free: boolean): void => {
      w.spline.toWorldXZ(s, l, p); w.spline.toWorldXZ(s + ds, l + dl, q);
      at(rock, p[0]!, p[1]!, s);
      if (free && rock.meet(p[0]!, H(s, l), p[1]!, 0.4) > 0) return;
      ph.reset(p[0]!, p[1]!, q[0]! - p[0]!, q[1]! - p[1]!, v);
      rides++;
      const wedged = new Wedged();
      let hint = s, slow = 0, stood = 0, as = 0, al = 0;
      for (let t = 1; t < 14 * 120; t++) {
        input.foreAft = steer ? 0.2 : 0.8; input.edge = steer && stood ? (Math.floor((t - stood) / 240) % 2 ? -0.8 : 0.8) : 0;
        ph.step(input, 1 / 120);
        w.spline.project(st.position.x, st.position.z, hint, q); hint = q[0]!;
        rock.hold(ph, hint);
        if (st.crashed) return;
        if (free && rock.meet(st.position.x, st.position.y, st.position.z, 0.05) > 0.4) inside++;
        slow = ph.speed < 0.7 ? slow + 1 : 0;
        if (!stood && slow > 40) { stood = t; as = hint; al = q[1]!; }
        if (stood ? Math.hypot(hint - as, q[1]! - al) > 6 : t > 7 * 120) return;
        if (t % 2 === 0 && wedged.step(1 / 60, hint, q[1]!, ph.shoving || ph.atRock || rock.held, ph.atRock || rock.held)) { if (!wayOut(world, hint, q[1]!, g, out)) break; helped++; return; }
      }
      kept.push(`${s.toFixed(0)}, ${l.toFixed(0)}`);
    };
    // Where riders got stuck on 2026-12-27.
    for (const v of [0, 5, 10]) for (const [s, l, ds, dl, free] of [[1770, 79005, 1, -0.8, true], [1772, 78993, 1, 0, true], [1803, 78878, 1, 0, true], [1804, 78874, 1, 0, false], [1772, 78989, 1, 0, false], [6359, 78694, 1, 0, false]] as const) {
      fp.iceWalls(Math.floor(s / 260), Math.round(l / 200));
      ride(s, l, ds, dl, v, v === 5, free);
    }
    for (const b of [395, MID, 403]) for (const k of [3, 9, 15]) for (const wall of fp.iceWalls(k, b)) {
      for (const [s, l, ns, nl] of faces(wall, 60)) ride(s + ns, l + nl, 1, 0, 6, rides % 2 === 0, true);
      const mid = wall.blocks[wall.blocks.length >> 1]!;
      ride(mid.s, mid.l, 1, 0, 6, rides % 2 === 0, false);
    }
    console.log(`${rides} rides close to the rock, ${helped} helped out of where they stood, kept: ${kept.join('; ') || 'nobody'}; ${inside} steps in the rock`);
    expect(rides).toBeGreaterThan(80);
    expect(kept).toEqual([]);
    expect(inside).toBeLessThan(rides / 10);
    expect(helped).toBeLessThan(rides * 0.3);
  }, 120000);

  it('never dams the way down: whoever comes down into a dip beside a wall gets on from there', () => {
    // (as far round as it takes to come out lower down; the first four were shut in, up to 20 m deep, the second by a wall down the floor of its gully)
    const G = 2, N = 64, h = new Float64Array(N * N), wall = new Uint8Array(N * N), out = new Vector3();
    // Water runs in from everywhere until it stands still: where it stands over the snow nobody comes out.
    const fill = (walls: boolean): Float64Array => {
      const full = h.map((y, c) => (c < N || c >= N * (N - 1) || c % N === 0 || c % N === N - 1 ? y : Infinity));
      for (let again = true; again;) {
        again = false;
        for (let i = 1; i < N - 1; i++) for (let j = 1; j < N - 1; j++) {
          const c = i * N + j;
          if (walls && wall[c]) continue;
          let low = Infinity;
          for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const d = c + a * N + b; if (d !== c && !(walls && wall[d])) low = Math.min(low, full[d]!); }
          const y = Math.max(h[c]!, low);
          if (y < full[c]! - 1e-6) { full[c] = y; again = true; }
        }
      }
      return full;
    };
    for (const [s0, l0] of [[11022, 78492], [11805, 78506], [1938, 78758], [2044, 78838], [2300, 79800]] as const) {
      for (const k of [-1, 0, 1]) for (const b of [-1, 0, 1]) fp.iceWalls(Math.floor(s0 / 260) + k, Math.round(l0 / 200) + b);
      for (let c = 0; c < N * N; c++) {
        const s = s0 + (Math.floor(c / N) - N / 2) * G, l = l0 + ((c % N) - N / 2) * G;
        h[c] = H(s, l); w.spline.toWorldXZ(s, l, p);
        wall[c] = fp.wallPush(p[0]!, p[1]!, 0.4, h[c]! + 0.6, out) > 0 ? 1 : 0;
      }
      const now = fill(true), bare = fill(false);
      let shut = 0;
      for (let c = 0; c < N * N; c++) if (!wall[c] && now[c]! - bare[c]! > 1.5) shut++;
      expect(shut, `cells shut in at ${s0}, ${l0}`).toBeLessThan(12);
    }
  }, 60000);

  it('is open where a steep slope falls against it and its foot runs level: nobody is left lying there', () => {
    // (right after the start: whoever slid down the side at s 275 to 300 lay between the slope and the wall at l 79700)
    const floor = new DeckGround(w.ground), ph = new SnowboardPhysics(floor, ARCADE_PHYSICS, new EventBus(), fp, fp), st = ph.state, input = createInput(), rock = floor.rock = ph.ragdoll.rock = newRock(), left: string[] = [];
    for (let s = 270; s <= 300; s += 5) for (const l of [79710, 79714]) for (const v of [3, 8]) {
      w.spline.toWorldXZ(s, l, p); w.spline.toWorldXZ(s + 1, l - 0.5, q);
      at(rock, p[0]!, p[1]!, s);
      ph.reset(p[0]!, p[1]!, q[0]! - p[0]!, q[1]! - p[1]!, v);
      let hint = s;
      for (let t = 0; t < 120 * 8 && !st.crashed; t++) { ph.step(input, 1 / 120); w.spline.project(st.position.x, st.position.z, hint, q); hint = q[0]!; rock.hold(ph, hint); }
      if (!st.crashed && Math.hypot(hint - s, q[1]! - l) < 45) left.push(`${s},${l} at ${v}: ${hint.toFixed(0)},${q[1]!.toFixed(0)}`);
    }
    expect(left).toEqual([]);
  }, 60000);

  it('is there as soon as its thread has laid it out, also for whoever waits where they are', () => {
    let ready = false;
    const late = Object.create(fp, { sectionReady: { value: (k: number, b: number): boolean => ready && fp.sectionReady(k, b) } }) as typeof fp, wall = fp.iceWalls(8, MID)[0]!, { s, l } = wall.blocks[wall.blocks.length >> 1]!, rock = new RockWalls(late, w.spline, H);
    w.spline.toWorldXZ(s, l, p);
    const met = (): number => rock.meet(p[0]!, H(s, l), p[1]!, 0.02);
    for (let i = 0; i < 100; i++) rock.look(p[0]!, p[1]!, s);
    expect(met()).toBe(0);
    ready = true;
    for (let i = 0; i < 60; i++) rock.look(p[0]!, p[1]!, s);
    expect(met()).toBeGreaterThan(0);
  });

  it('stands in nobody\'s way who rides straight out of a kicker\'s landing', () => {
    // (at 599, 7604 and 9957 m five or six of six riders met a wall 111 to 142 m below the lip)
    let kickers = 0;
    const met: string[] = [];
    for (const [from, to] of [[1, 6], [23, 31], [35, 40]] as const) for (let k = from; k <= to; k++) for (let b = MID - 1; b <= MID + 1; b++) for (const f of fp.kickers(k, b)) {
      if (!fp.sandy(f.lateral)) continue;
      const end = f.s + f.length;
      kickers++;
      for (const q of [k, k + 1]) for (const wall of fp.iceWalls(q, b)) for (const x of wall.blocks) {
        const sides = x.plan.filter((_, i) => i & 1).map((l) => x.l + l - f.lateral);
        if (x.s > end && x.s < end + 75 && Math.min(...sides) < 1 && Math.max(...sides) > -1) met.push(`${(f.s + f.inRun).toFixed(0)}, ${f.lateral.toFixed(0)}: rock at ${x.s.toFixed(0)}, ${x.l.toFixed(0)}`);
      }
    }
    expect(kickers).toBeGreaterThan(30);
    expect(met).toEqual([]);
  }, 60000);

  it('lets whoever falls off the top of it fall beside it, not down inside its edge', () => {
    const floor = new DeckGround(w.ground), ph = new SnowboardPhysics(floor, ARCADE_PHYSICS, new EventBus(), fp, fp), st = ph.state, input = createInput(), rock = floor.rock = ph.ragdoll.rock = newRock(), to = new Vector3();
    const g = { height: 0, normal: new Vector3(0, 1, 0), surface: 'powder' as const, depth: 0, probeY: 1e6 };
    let drops = 0, long = 0;
    for (const [S, L] of [[15653, 79899], [5790, 79850]] as const) {
      for (const b of [-1, 0, 1]) fp.iceWalls(Math.floor(S / 260), Math.round(L / 200) + b);
      for (let a = -14; a <= 14; a += 2) for (let c = -14; c <= 14; c += 2) {
        w.spline.toWorldXZ(S + a, L + c, p); w.spline.toWorldXZ(S + a + 1, L + c, q);
        at(rock, p[0]!, p[1]!, S + a);
        g.probeY = 1e6;
        const top = floor.sample(p[0]!, p[1]!, g).height, dx = q[0]! - p[0]!, dz = q[1]! - p[1]!;
        if (top - H(S + a, L + c) < 1) continue;
        ph.dropFrom(new Vector3(p[0]!, top + 1.5, p[1]!), to.set(dx, 0, dz).clone(), new Vector3(dx * 1.5, -5, dz * 1.5));
        drops++;
        let deep = 0;
        for (let t = 0; t < 180 && !st.crashed; t++) { ph.step(input, 1 / 120); rock.hold(ph, S + a); if (t > 30 && rock.meet(st.position.x, st.position.y + 0.85, st.position.z, 0.02) > 0.4) deep++; }
        if (deep > 12) long++;
      }
    }
    expect(drops).toBeGreaterThan(40);
    expect(long).toBe(0);
  }, 60000);

  it('has no drift drawn over whoever stands against it', () => {
    const m = new IceMesher(w.ground, w.spline), rock = newRock();
    for (const d of [NEAR, NEAR_LITE] as const) {
      const over: number[] = [], where: string[] = [];
      let free = 0;
      for (const k of [2, 3, 8]) for (const wall of fp.iceWalls(k, MID)) {
        const buf = new IceBuffers(ROOM[d]);
        m.begin(wall, buf, d);
        for (let i = 0; i < 2 * wall.blocks.length; i++) m.step();
        const rocks = buf.n;
        while (!m.step());
        for (const [s, l, ns, nl] of faces(wall, 3)) for (const out of [-2, -1.5, -1, -0.5, 0, 0.5, 1]) {
          const a = s + ns * out, b = l + nl * out, y = H(a, b);
          w.spline.toWorldXZ(a, b, p);
          at(rock, p[0]!, p[1]!, a);
          if (rock.meet(p[0]!, y, p[1]!, RIDER_WIDE) > 0) continue;
          free++;
          const up = above(buf, rocks, p[0]! - m.anchor[0]!, p[1]! - m.anchor[2]!) + m.anchor[1]! - y;
          if (up === -Infinity) continue;
          over.push(up); if (up > 0.3) where.push(`${a.toFixed(0)}, ${b.toFixed(0)}: ${up.toFixed(1)}`);
        }
      }
      over.sort((a, b) => a - b);
      console.log(`detail ${d}: ${free} places, ${over.length} with a drift, over the ridden snow: half ${over[over.length >> 1]!.toFixed(2)}, 1 in 10 ${over[Math.floor(over.length * 0.9)]!.toFixed(2)}, 1 in 50 ${over[Math.floor(over.length * 0.98)]!.toFixed(2)}, most ${over.at(-1)!.toFixed(2)} m; ${where.length} over 0.3: ${where.slice(0, 5).join('; ')}`);
      expect(over.length).toBeGreaterThan(100);
      expect(where.length, where.slice(0, 5).join('; ')).toBeLessThan(0.03 * free);
    }
  }, 120000);
});

/** How far a level ray goes until it meets a triangle. */
function ray(buf: IceBuffers, x: number, y: number, z: number, dx: number, dz: number): number {
  const P = buf.pos;
  let least = Infinity;
  for (let o = 0; o < buf.n * 3; o += 9) {
    const ax = P[o]!, ay = P[o + 1]!, az = P[o + 2]!;
    if (Math.abs(ax - x) > 14 || Math.abs(az - z) > 14) continue;
    const e1x = P[o + 3]! - ax, e1y = P[o + 4]! - ay, e1z = P[o + 5]! - az, e2x = P[o + 6]! - ax, e2y = P[o + 7]! - ay, e2z = P[o + 8]! - az;
    const hx = -dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y, det = e1x * hx + e1y * hy + e1z * hz;
    if (Math.abs(det) < 1e-9) continue;
    const sx = x - ax, sy = y - ay, sz = z - az, u = (sx * hx + sy * hy + sz * hz) / det, qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (dx * qx + dz * qz) / det;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (t > 0 && t < least) least = t;
  }
  return least;
}

/** Highest triangle after corner `from` over (x, z), -Infinity if none is. */
function above(buf: IceBuffers, from: number, x: number, z: number): number {
  const P = buf.pos;
  let most = -Infinity;
  for (let o = from * 3; o < buf.n * 3; o += 9) {
    const ax = P[o]! - x, az = P[o + 2]! - z, bx = P[o + 3]! - x, bz = P[o + 5]! - z, cx = P[o + 6]! - x, cz = P[o + 8]! - z;
    const u = bx * cz - bz * cx, v = cx * az - cz * ax, t = ax * bz - az * bx, all = u + v + t;
    if (Math.abs(all) < 1e-6 || u / all < 0 || v / all < 0 || t / all < 0) continue;
    most = Math.max(most, (P[o + 1]! * u + P[o + 4]! * v + P[o + 7]! * t) / all);
  }
  return most;
}

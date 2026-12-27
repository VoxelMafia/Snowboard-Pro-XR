import { Quaternion, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { arrival, besideFriend, bump, standBeside, startSpot, type CrewWorld } from '../src/net/Crew';
import { Doing, MotionTrack, PACKET, pack, still, unpack, type Motion } from '../src/net/Motion';
import { ROOM_SIZE, Room, cleanName } from '../src/net/Room';
import { cleanCode, makeCode, roomLink } from '../src/net/RoomCode';
import { roomAddress, wholeMountain } from '../src/app/WhichMountain';
import { Settings, DEFAULTS } from '../src/menu/Settings';
import type { GroundSample } from '../src/terrain/Ground';
import { Air } from './air';
import { InclinedPlane } from './helpers';

async function room(riders: number): Promise<{ air: Air; all: Room[] }> {
  const air = new Air(), all: Room[] = [];
  for (let i = 0; i < riders; i++) {
    const r = new Room(air, 1337, () => Date.now());
    r.name = `R${i}`;
    const going = i === 0 ? r.create() : r.join(all[0]!.code);
    await vi.advanceTimersByTimeAsync(200);
    await going;
    all.push(r);
  }
  await vi.advanceTimersByTimeAsync(1500);
  return { air, all };
}
const names = (r: Room): string[] => r.friends.filter((f) => f).map((f) => f!.name).sort();

describe('a room', () => {
  it('joins everybody to everybody, each on a start spot of their own', async () => {
    vi.useFakeTimers();
    const { all } = await room(ROOM_SIZE);
    all.forEach((r, i) => {
      expect(r.state).toBe('in');
      expect(names(r)).toEqual(all.map((o) => o.name).filter((n) => n !== `R${i}`));
    });
    expect(new Set(all.map((r) => r.spot)).size).toBe(ROOM_SIZE);
    all.forEach((r) => r.leave());
    vi.useRealTimers();
  });

  it('carries the competition: points, best trick and best combo reach the others at once, and a latecomer and a leaver are handled', async () => {
    vi.useFakeTimers();
    const { air, all } = await room(3);
    const [a, b, c] = all as [Room, Room, Room];
    const seen = (r: Room, name: string): unknown[] => { const f = r.friends.find((x) => x?.name === name)!; return [f.score, f.best, f.trick, f.combo]; };
    Object.assign(a, { score: 4200, best: 1350, trick: 'BS Double Cork 1080 \u0007Indy', combo: 3100 });
    a.tell();
    await vi.advanceTimersByTimeAsync(50);
    expect(seen(b, 'R0')).toEqual([4200, 1350, 'BS Double Cork 1080 Indy', 3100]);
    expect(seen(c, 'R0')).toEqual([4200, 1350, 'BS Double Cork 1080 Indy', 3100]);
    // Told again straight away: held back (the look after the room carries it within a second).
    a.score = 5000;
    a.tell();
    await vi.advanceTimersByTimeAsync(50);
    expect(seen(b, 'R0')[0]).toBe(4200);
    await vi.advanceTimersByTimeAsync(1100);
    expect(seen(b, 'R0')[0]).toBe(5000);
    // Nonsense from the line is not taken.
    b.friends.find((x) => x?.name === 'R0')!.wire.onMessage!(JSON.stringify({ score: 'lots', best: -4, combo: 1e999 }));
    expect(seen(b, 'R0')).toEqual([5000, 0, 'BS Double Cork 1080 Indy', 3100]);
    // A latecomer hears the standing as they come in.
    const d = new Room(air, 1337, () => Date.now());
    d.name = 'Late';
    void d.join(a.code);
    await vi.advanceTimersByTimeAsync(400);
    expect(seen(d, 'R0')[0]).toBe(5000);
    // The rider minding the door leaves: gone from the others' rooms, who go on telling each other.
    a.leave();
    await vi.advanceTimersByTimeAsync(100);
    expect(names(b)).toEqual(['Late', 'R2']);
    c.score = 77;
    c.tell();
    await vi.advanceTimersByTimeAsync(50);
    expect(seen(b, 'R2')[0]).toBe(77);
    expect(seen(d, 'R2')[0]).toBe(77);
    [b, c, d].forEach((r) => r.leave());
    vi.useRealTimers();
  });

  it('turns away a wrong code and one rider too many', async () => {
    vi.useFakeTimers();
    const { air, all } = await room(ROOM_SIZE);
    const extra = new Room(air, 1337, () => Date.now());
    void extra.join(all[0]!.code);
    await vi.advanceTimersByTimeAsync(200);
    expect([extra.state, extra.problem]).toEqual(['off', 'full']);
    void extra.join('ZZZZ' === all[0]!.code ? 'YYYY' : 'ZZZZ');
    await vi.advanceTimersByTimeAsync(200);
    expect([extra.state, extra.problem]).toEqual(['off', 'noRoom']);
    all.forEach((r) => r.leave());
    vi.useRealTimers();
  });

  it('stays open when the one who made it leaves: the code still lets people in', async () => {
    vi.useFakeTimers();
    const { air, all } = await room(3);
    const code = all[0]!.code;
    all[0]!.leave();
    await vi.advanceTimersByTimeAsync(15000);
    expect(names(all[1]!)).toEqual(['R2']);
    const late = new Room(air, 1337, () => Date.now());
    late.name = 'Late';
    void late.join(code);
    await vi.advanceTimersByTimeAsync(1500);
    expect(names(late)).toEqual(['R1', 'R2']);
    expect(new Set([late, all[1]!, all[2]!].map((r) => r.spot)).size).toBe(3);
    [late, all[1]!, all[2]!].forEach((r) => r.leave());
    vi.useRealTimers();
  });

  it('sends a newcomer on to the mountain the room is on', async () => {
    vi.useFakeTimers();
    const { air, all } = await room(1);
    const other = new Room(air, 7, () => Date.now());
    const moved = vi.fn(() => true);
    other.onOtherMountain = moved;
    void other.join(all[0]!.code);
    await vi.advanceTimersByTimeAsync(200);
    expect(moved).toHaveBeenCalledWith(1337, all[0]!.code, false);
    all[0]!.leave(); other.leave();
    vi.useRealTimers();
  });

  it('sends whoever comes to the room to its mountain, with every face or without', async () => {
    vi.useFakeTimers();
    const { air, all } = await room(1);
    const other = new Room(air, 1337, () => Date.now(), true);
    const moved = vi.fn(() => true);
    other.onOtherMountain = moved;
    void other.join(all[0]!.code);
    await vi.advanceTimersByTimeAsync(200);
    expect(moved).toHaveBeenCalledWith(1337, all[0]!.code, false);
    all[0]!.leave(); other.leave();
    vi.useRealTimers();
  });

  it('says so instead of loading for ever when the page is where the room should be and still differs', async () => {
    vi.useFakeTimers();
    const { air, all } = await room(1);
    const other = new Room(air, 1337, () => Date.now(), true);
    other.onOtherMountain = () => false;
    void other.join(all[0]!.code);
    await vi.advanceTimersByTimeAsync(200);
    expect([other.state, other.problem]).toEqual(['off', 'version']);
    all[0]!.leave(); other.leave();
    vi.useRealTimers();
  });

  it('gets the newer game first when the friend in the room has it, and says who has to when it is the friend', async () => {
    vi.useFakeTimers();
    const { air, all } = await room(1), host = all[0]!;
    const come = async (world: string, made: number, got: boolean | null): Promise<{ r: Room; fetched: ReturnType<typeof vi.fn>; note: boolean }> => {
      const r = new Room(air, 1337, () => Date.now()), fetched = vi.fn(async () => { await new Promise((d) => setTimeout(d, 300)); return got === true; });
      r.version = { world, made };
      if (got !== null) r.onNewerGame = fetched;
      void r.join(host.code);
      await vi.advanceTimersByTimeAsync(200);
      const note = r.updating;
      await vi.advanceTimersByTimeAsync(400);
      return { r, fetched, note };
    };
    host.version = { world: 'B', made: 2 };
    const behind = await come('A', 1, true);
    expect([behind.note, behind.r.problem]).toEqual([true, null]);
    expect(behind.fetched).toHaveBeenCalledWith(host.code, expect.any(Function));
    const stuck = await come('A', 1, false), alone = await come('A', 1, null), ahead = await come('C', 3, true);
    expect([stuck.r.state, stuck.r.problem, stuck.r.updating]).toEqual(['off', 'version', false]);
    expect(alone.r.problem).toBe('version');
    expect([ahead.r.problem, ahead.fetched.mock.calls.length]).toEqual(['older', 0]);
    // The same ground made another day, or a game that doesn't know its ground: they ride together.
    for (const [world, made] of [['B', 1], ['', 0]] as const) { const { r } = await come(world, made, true); expect([r.state, r.problem]).toEqual(['in', null]); r.leave(); }
    for (const { r } of [behind, stuck, alone, ahead]) r.leave();
    host.leave();
    vi.useRealTimers();
  });

  it('gets a page of any version onto the ground of a room of any version in one move, or stops there', () => {
    // What a page loads with: today's game without the mountain as its default, one day's with it, an old one knowing only =1.
    const pages = [(q: string) => wholeMountain(new URLSearchParams(q), true, false), (q: string) => wholeMountain(new URLSearchParams(q), true, true),
      (q: string) => wholeMountain(new URLSearchParams(q), false, true), (q: string) => new URLSearchParams(q).get('mountain') === '1', () => false];
    for (const [n, whole] of pages.entries()) for (const faces of [true, false]) for (const seed of [1337, 7]) for (const start of ['?room=BCDF', '', '?mountain=1', '?mountain=0&view=third', '?seed=7&mountain=1&room=bcdf&track=a%20b', '?seed=1337&room=BCDF']) {
      let at = start, moves = 0;
      while ((Number(new URLSearchParams(at).get('seed') ?? 1337) !== seed || whole(at) !== faces) && moves < 9) { const to = roomAddress(at, seed, faces, 'BCDF'); if (!to) break; at = to; moves++; }
      expect(moves).toBeLessThan(2);
      if (n < 4) expect(whole(at)).toBe(faces); // (the last one never shows the mountain: it stays, and says so)
      if (start.includes('track')) expect(new URLSearchParams(at).get('track')).toBe('a b');
    }
  });

  it('carries the ride across, and the jump goes round the friends in turn', async () => {
    vi.useFakeTimers();
    const { all } = await room(3);
    const me = still();
    for (let i = 0; i < 30; i++) {
      for (const [k, r] of all.entries()) { me.x = k * 10 + i * 0.5; me.vx = 15; me.doing = Doing.Riding; r.send(me); }
      await vi.advanceTimersByTimeAsync(34);
    }
    const a = all[0]!, first = a.after(-1)!, second = a.after(first.slot)!;
    expect(second.id).not.toBe(first.id);
    expect(a.after(second.slot)!.id).toBe(first.id);
    const seen = still();
    expect(first.track.read(Date.now(), seen)).toBe(true);
    expect(seen.x).toBeGreaterThan(first.track.latest!.x - 2.5);
    expect(seen.x).toBeLessThanOrEqual(first.track.latest!.x);
    // Nobody heard from: nobody to jump to.
    await vi.advanceTimersByTimeAsync(3000);
    expect(a.after(-1)).toBeNull();
    all.forEach((r) => r.leave());
    vi.useRealTimers();
  });
});

describe('positions on the wire', () => {
  const view = (): DataView => new DataView(new ArrayBuffer(PACKET));
  const riding = (x: number): Motion => ({ ...still(), x, y: -1200, z: -8000, vx: 20, edge: -0.6, crouch: 0.4, rush: 1.25, doing: Doing.Air, grab: 7 });

  it('come back as they went out', () => {
    const q = new Quaternion().setFromAxisAngle(new Vector3(1, 2, 3).normalize(), 2.2);
    const m = { ...riding(312.345), qx: q.x, qy: q.y, qz: q.z, qw: q.w }, v = view(), out = still();
    pack(m, 123456, v);
    expect(unpack(v, out)).toBe(123456);
    for (const k of Object.keys(m) as (keyof Motion)[]) if (k !== 'slide') expect(out[k]).toBeCloseTo(m[k] as number, 1.9);
    // Every grab and both rail stances make it across.
    for (let grab = 0; grab <= 10; grab++) for (const slide of [false, true]) {
      pack({ ...m, grab, slide, doing: slide ? Doing.Rail : Doing.Air }, 1, v);
      unpack(v, out);
      expect([out.grab, out.slide]).toEqual([grab, slide]);
    }
  });

  it('are refused when they make no sense', () => {
    const v = view(), m = riding(0), track = new MotionTrack();
    pack(m, 10, v);
    v.setFloat32(8, NaN);
    expect(track.push(v, 0)).toBe(false);
    expect(track.push(new DataView(new ArrayBuffer(3)), 0)).toBe(false);
    pack(m, 10, v);
    expect(track.push(v, 0)).toBe(true);
    pack(m, 9, v);
    expect(track.push(v, 0)).toBe(false);
  });

  it('are drawn evenly although they arrive unevenly and some are lost', () => {
    const track = new MotionTrack(), v = view(), out = still();
    const due: [number, number][] = [];
    for (let i = 0; i < 90; i++) if (i % 7 !== 3) due.push([i * 33, i * 33 + 5000 + 40 + ((i * 37) % 30)]);
    due.sort((a, b) => a[1] - b[1]);
    let was = NaN, worst = 0;
    for (let now = 5400; now < 7900; now += 11) {
      while (due.length && due[0]![1] <= now) { const [t, came] = due.shift()!; pack(riding((t / 1000) * 20), t, v); track.push(v, came); }
      track.read(now, out);
      if (!Number.isNaN(was)) worst = Math.max(worst, Math.abs(out.x - was - 0.22));
      was = out.x;
    }
    expect(worst).toBeLessThan(0.1);
  });

  it('show a friend on a slow device at an even pace, however long each of their frames takes to draw', async () => {
    vi.useFakeTimers();
    const { all } = await room(2);
    const [slow, fast] = all as [Room, Room], out = still(), t0 = Date.now();
    let was = NaN, worst = 0, frame = t0;
    for (let i = 0; i < 90; i++) {
      // Ten frames a second; the position is the frame's, the message leaves 20 to 80 ms later.
      const work = 20 + ((i * 37) % 61);
      for (let ms = 0; ms < 100; ms += 10) {
        if (ms === Math.floor(work / 10) * 10) slow.send(riding(((frame - t0) / 1000) * 20), frame);
        await vi.advanceTimersByTimeAsync(10);
        const f = fast.friends.find((x) => x)!;
        if (!f.track.read(Date.now(), out) || i < 20) continue;
        if (!Number.isNaN(was)) worst = Math.max(worst, Math.abs(out.x - was - 0.2));
        was = out.x;
      }
      frame += 100;
    }
    all.forEach((r) => r.leave());
    vi.useRealTimers();
    // (20 m/s is 0.2 m each time; stamped as they were sent it was up to a metre off)
    expect(worst).toBeLessThan(0.05);
  });
});

describe('riding as a crew', () => {
  const plane = new InclinedPlane(20);
  const world = (blocked: (x: number, z: number) => boolean = () => false): CrewWorld => ({
    toWorldXZ: (s, l, out) => { out[0] = l; out[1] = -s; return out; },
    project: (x, z, _h, out) => { out[0] = -z; out[1] = x; return out; },
    heading: () => 0, obstacleAt: (x, z) => blocked(x, z), ground: plane,
  });
  const g: GroundSample = { height: 0, normal: new Vector3(), surface: 'groomer' };
  const friend: Motion = { ...still(), x: 4, z: -500, vx: 5, vz: -15, vy: -5, rush: 1.25, doing: Doing.Riding };

  it('arrives two to three metres off on the diagonal, at the same speed and heading', () => {
    const a = besideFriend(world(), friend, [], 0, g, arrival());
    const dx = a.x - friend.x, dz = a.z - friend.z, along = dx * a.dirX + dz * a.dirZ;
    expect(Math.hypot(dx, dz)).toBeGreaterThan(2);
    expect(Math.hypot(dx, dz)).toBeLessThan(3);
    expect(along).toBeLessThan(-1.5);
    expect(a.speed * 1.25).toBeCloseTo(Math.hypot(5, 15, 5), 3);
    expect(a.dirX / -a.dirZ).toBeCloseTo(5 / 15, 5);
  });

  it('takes the other side when a tree or another friend is there', () => {
    const a = { ...besideFriend(world(), friend, [], 0, g, arrival()) };
    const b = { ...besideFriend(world(), friend, [{ ...still(), x: a.x, z: a.z }], 0, g, arrival()) };
    const c = { ...besideFriend(world((x, z) => Math.hypot(x - a.x, z - a.z) < 1), friend, [], 0, g, arrival()) };
    for (const o of [b, c]) expect(Math.hypot(o.x - a.x, o.z - a.z)).toBeGreaterThan(1.6);
  });

  it('stands beside a friend who waits, and lines the room up at the start', () => {
    const at = standBeside(world(), { ...friend, vx: 0, vz: 0, doing: Doing.Standing }, [], 0, g, arrival());
    expect(Math.hypot(at.x - friend.x, at.z - friend.z)).toBeCloseTo(2.4, 5);
    const l = Array.from({ length: ROOM_SIZE }, (_, i) => startSpot(world(), 200, -200, i, g)).sort((a, b) => a - b);
    for (let i = 1; i < l.length; i++) expect(l[i]! - l[i - 1]!).toBeGreaterThan(1.5);
  });

  it('pushes riders apart softly and leaves others alone', () => {
    const me = { position: { x: 4.5, y: 0, z: -500 }, velocity: { x: -3, y: -5, z: -15 } }, f = { ...friend, y: 0 };
    const hit = bump(me, f, 1 / 120);
    expect(hit).toBeCloseTo(8, 5);
    expect(me.velocity.x).toBeGreaterThan(0);
    expect(me.position.x).toBeGreaterThan(4.5);
    expect(me.velocity.z).toBe(-15);
    expect(bump({ position: { x: 6, y: 0, z: -500 }, velocity: { x: 0, y: 0, z: 0 } }, f, 1 / 120)).toBe(0);
    expect(bump({ position: { x: 4.2, y: 3, z: -500 }, velocity: { x: 0, y: 0, z: 0 } }, f, 1 / 120)).toBe(0);
  });
});

describe('what people type', () => {
  it('room codes, links and names', () => {
    for (let i = 0; i < 50; i++) { const c = makeCode(); expect(cleanCode(c.toLowerCase())).toBe(c); }
    expect(cleanCode(' kr-tb ')).toBe('KRTB');
    expect(cleanCode('KRT')).toBe('');
    expect(cleanCode(null)).toBe('');
    expect(roomLink('https://a.io/game/?seed=3&debug#x', 'KRTB')).toBe('https://a.io/game/?room=KRTB');
    expect(cleanName('  Da\nri\u0007us   the very long name ')).toBe('Da ri us the ver');
  });

  it('settings are remembered, and damaged ones fall back', () => {
    const m = new Map<string, string>(), store = { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v); } };
    const a = new Settings(store);
    a.set('sound', 0.5);
    a.set('fov', 500);
    expect(new Settings(store).now).toEqual({ ...DEFAULTS, sound: 0.5 });
    m.set('sbx.settings', '{"sound":"loud","view":"third"');
    expect(new Settings(store).now).toEqual(DEFAULTS);
  });

  it('a first visit starts behind the rider, everyone else keeps the view they had', () => {
    const visit = (kept: Record<string, string>) => {
      const m = new Map(Object.entries(kept)), store = { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => { m.set(k, v); } };
      new Settings(store);
      m.set('sbx.keyHints', '1,0'); // (ridden since)
      return new Settings(store).now.view;
    };
    expect(visit({})).toBe('third');
    expect(visit({ 'sbx.keyHints': '31,1' })).toBe('first'); // rode before, never touched a setting
    expect(visit({ 'sbx.settings': JSON.stringify({ ...DEFAULTS, view: 'first' }) })).toBe('first');
    expect(visit({ 'sbx.settings': JSON.stringify({ ...DEFAULTS, view: 'third' }) })).toBe('third');
  });
});

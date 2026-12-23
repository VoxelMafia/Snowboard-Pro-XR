import { describe, expect, it } from 'vitest';
import { Vector2, type InstancedBufferGeometry, type Mesh } from 'three';
import type { WebGLRenderer } from 'three';
import { BOARD_TIP_WIDTH, BOARD_WAIST } from '../src/render/BoardModel';
import { BestTrack } from '../src/render/BestTrack';
import { RiderTracks } from '../src/render/RiderTracks';
import { TRAIL_Y0, TrailMap, boardCut, skidSweep } from '../src/render/TrailMap';

const blank = () => ({ depth: 0, halfWidth: 0, bank: 0, sluff: 0 });
const still = { center: new Vector2(), step: new Vector2(), size: 64, level: 0 };
const moved = { center: new Vector2(0, -10), step: new Vector2(0, -0.15), size: 64, level: 0 };

function tracks(origin = { x: 0, z: 0 }) {
  const t = new RiderTracks(() => 1, origin, 4);
  const [now, past] = t.group.children as Mesh<InstancedBufferGeometry>[];
  /** Rider k straight down the hill from z, `n` frames of 0.2 m. */
  const ride = (k: number, z: number, n: number) => {
    for (let i = 0; i < n; i++) { t.ride(k, k * 3, z - i * 0.2, 0, -1, 0.3); t.prepare(still, 1 / 60); }
  };
  return { t, now: now!, past: past!, ride };
}

describe('tracks of the other riders', () => {
  it('cuts what is ridden now, and nothing once everyone has stopped', () => {
    const { t, now, ride } = tracks();
    ride(1, 0, 2);
    expect(now.visible).toBe(true);
    const cut = now.geometry.getAttribute('aCut');
    expect(cut.getW(1)).toBeGreaterThan(0.9);
    expect(cut.getW(0)).toBe(0);
    t.prepare(still, 1 / 60);
    expect(now.visible).toBe(false);
  });

  it('remembers the stretches in one unbroken line and lays them into new ground only', () => {
    const { t, past, ride } = tracks();
    ride(0, 0, 50);
    expect(past.visible).toBe(false);
    t.prepare(moved, 1 / 60);
    expect(past.visible).toBe(true);
    const n = past.geometry.instanceCount, seg = past.geometry.getAttribute('aSeg');
    expect(n).toBeGreaterThan(15);
    for (let i = 1; i < n; i++) expect(seg.getY(i)).toBeCloseTo(seg.getW(i - 1), 4);
  });

  it('leaves a gap for a jump or a rider set down elsewhere', () => {
    const { t, past, ride } = tracks();
    ride(0, 0, 10);
    t.lift(0);
    ride(0, -12, 10);
    ride(0, -300, 10);
    t.prepare(moved, 1 / 60);
    const seg = past.geometry.getAttribute('aSeg');
    for (let i = 0; i < past.geometry.instanceCount; i++) expect(Math.abs(seg.getW(i) - seg.getY(i))).toBeLessThan(1);
  });

  it('never grows, however long the ride', () => {
    const { t, past, ride } = tracks();
    const before = past.geometry.getAttribute('aSeg').array;
    for (let k = 0; k < 4; k++) ride(k, 0, 4000);
    t.prepare(moved, 1 / 60);
    expect(past.geometry.getAttribute('aSeg').array).toBe(before);
    expect(past.geometry.instanceCount * 4).toBe(before.length);
    expect(before.every(Number.isFinite)).toBe(true);
  });

  it('is shaped by the snow and the riding', () => {
    const packed = boardCut(blank(), 0, 0, 10, 0, false), powder = boardCut(blank(), 0, 0, 10, 1, false), turn = boardCut(blank(), 0.6, 0, 10, 1, false);
    expect(turn.depth).toBeGreaterThan(packed.depth * 2);
    // Straight on the board floats over powder and leaves a light track; in a turn, across the way or slow it goes deep.
    expect(powder.depth).toBeLessThan(turn.depth * 0.25);
    expect(boardCut(blank(), 0, 0.7, 10, 1, false).depth).toBeGreaterThan(0.9);
    expect(boardCut(blank(), 0, 0, 0.5, 1, false).depth).toBeGreaterThan(0.9);
    // A little wider than the board, never a ditch; only a real slide sweeps wide.
    for (const cut of [packed, powder, boardCut(blank(), 0.6, 0, 20, 1, false)]) {
      expect(cut.halfWidth * 2).toBeGreaterThan(BOARD_WAIST);
      expect(cut.halfWidth * 2).toBeLessThan(BOARD_TIP_WIDTH * 1.2);
    }
    expect(skidSweep(0.25, 0.45)).toBeLessThan(0.04);
    expect(skidSweep(1, 0.45)).toBeCloseTo(0.45);
    expect(Math.sign(boardCut(blank(), 0.5, 0, 10, 1, false).bank)).toBe(-Math.sign(boardCut(blank(), -0.5, 0, 10, 1, false).bank));
  });

  it('forgets a rider who starts over, and keeps everyone else', () => {
    const { t, past, ride } = tracks();
    ride(0, 0, 20);
    ride(1, 0, 20);
    t.forget(0);
    t.prepare(moved, 1 / 60);
    const seg = past.geometry.getAttribute('aSeg'), cut = past.geometry.getAttribute('aCut');
    let kept = 0;
    for (let i = 0; i < past.geometry.instanceCount; i++) {
      if (seg.getX(i) === 0) expect(cut.getW(i)).toBe(0);
      else { expect(cut.getW(i)).toBeGreaterThan(0.5); kept++; }
    }
    expect(kept).toBeGreaterThan(5);
  });
});

describe("the best run's old track", () => {
  const n = 600, on = (v: number) => new Float32Array(n).fill(v);
  const line = { score: 1, s0: 0, n, timed: true, grabs: true, l: on(0), down: on(1), t: on(0), y: on(0), yaw: on(0), flip: on(0), edge: on(0), rail: on(0), grab: on(0) };
  /** Snow contact the shader reads at fall-line position s. */
  const down = (b: BestTrack, s: number) => {
    const w = b.uniforms.uBestWin.value, i = Math.round((s - w.x) * w.y);
    return i < w.z ? (b.uniforms.uBestLine.value.image as { data: Float32Array }).data[i * 2 + 1] : 0;
  };

  it('is not drawn where the run went under the snow, and waits for ground not made yet', () => {
    const b = new BestTrack();
    let ready = false;
    b.under = (s) => (s < 300 || s > 400 ? false : ready ? true : null);
    b.show(line);
    b.update(130);
    expect(down(b, 200)).toBe(1);
    expect(down(b, 350)).toBe(0);
    expect(down(b, 450)).toBe(0);
    ready = true;
    b.update(140);
    expect(down(b, 450)).toBe(0);
    b.update(151);
    expect([down(b, 200), down(b, 350), down(b, 450)]).toEqual([1, 0, 1]);
  });
});

describe('how high the snow lies that a track is in', () => {
  const renderer = { xr: { enabled: false }, getRenderTarget: () => null, setRenderTarget: () => {}, render: () => {} } as unknown as WebGLRenderer;
  const passOf = (map: TrailMap) => (map as unknown as { mat: { uniforms: Record<string, { value: number }> } }).mat.uniforms;

  it('stays known all the way to the next re-centred origin, a kilometre down', () => {
    const map = new TrailMap(64);
    let stored = NaN; // the height of the first cut, as the passes carry it along
    for (let y = 0; y >= -1000; y -= 0.5) {
      map.update(renderer, 0, y, 0, -1, 1, 0.15, 0.45, 1 / 60, 0, 0, y);
      const u = passOf(map);
      // (0 = not known, and that is drawn on the open snow over a tunnel; past 512 half floats step by half a metre)
      expect(u['uY']!.value).toBeGreaterThan(TRAIL_Y0 - 64);
      expect(u['uY']!.value).toBeLessThan(TRAIL_Y0 + 64);
      stored = Number.isNaN(stored) ? u['uY']!.value : stored - u['uDy']!.value;
      expect(stored - TRAIL_Y0 + map.level).toBeCloseTo(0);
      expect(map.uniforms.uTrailLevel.value).toBe(map.level);
    }
  });

  it('is the same snow after the origin moved', () => {
    const map = new TrailMap(64);
    map.update(renderer, 0, 0, 0, -1, 1, 0.15, 0.45, 1 / 60, 0, 0, -990);
    const before = passOf(map)['uY']!.value;
    map.shift(0, 0, -990);
    map.update(renderer, 0, 0, 0, -1, 1, 0.15, 0.45, 1 / 60, 0, 0, 0);
    expect(passOf(map)['uDy']!.value).toBe(0);
    expect(passOf(map)['uY']!.value).toBe(before);
  });
});

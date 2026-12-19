import { describe, expect, it } from 'vitest';
import { Vector2, type InstancedBufferGeometry, type Mesh } from 'three';
import { BOARD_TIP_WIDTH, BOARD_WAIST } from '../src/render/BoardModel';
import { RiderTracks } from '../src/render/RiderTracks';
import { boardCut, skidSweep } from '../src/render/TrailMap';

const blank = () => ({ depth: 0, halfWidth: 0, bank: 0, sluff: 0 });
const still = { center: new Vector2(), step: new Vector2(), size: 64 };
const moved = { center: new Vector2(0, -10), step: new Vector2(0, -0.15), size: 64 };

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
    const packed = boardCut(blank(), 0, 0, 10, 0, false), powder = boardCut(blank(), 0, 0, 10, 1, false);
    expect(powder.depth).toBeGreaterThan(packed.depth * 2);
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

import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { RiderModel, type RiderPose } from '../src/render/RiderModel';

const base: RiderPose = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false, speed: 12 };
const hipY = (r: RiderModel) => (r as unknown as { hip: THREE.Vector3 }).hip.y;

function rig() {
  const board = new THREE.Group();
  const r = new RiderModel(0.3);
  board.add(r.root);
  return { board, r };
}

describe('legs as suspension', () => {
  it('rides a steady slope at the same height as on the flat', () => {
    const flat = rig(), slope = rig();
    for (let i = 0; i < 180; i++) {
      slope.board.position.y -= 6 / 60; // 6 m/s down the fall line
      flat.r.update(1 / 60, base); slope.r.update(1 / 60, base);
    }
    expect(Math.abs(hipY(slope.r) - hipY(flat.r))).toBeLessThan(0.01);
  });

  it('folds into a bump and comes back up, deeper for a bigger one', () => {
    const dip = (h: number) => {
      const { board, r } = rig();
      for (let i = 0; i < 60; i++) r.update(1 / 60, base);
      const tall = hipY(r);
      let low = tall;
      for (let i = 0; i < 90; i++) {
        if (i < 6) board.position.y += h / 6;
        r.update(1 / 60, base);
        low = Math.min(low, hipY(r));
      }
      expect(Math.abs(hipY(r) - tall)).toBeLessThan(0.01);
      return tall - low;
    };
    const small = dip(0.08), big = dip(0.3);
    expect(small).toBeGreaterThan(0.02);
    expect(big).toBeGreaterThan(small * 1.8);
  });

  it('soaks a landing with the fall speed it carried, and never folds past the leg', () => {
    const land = (v: number) => {
      const { board, r } = rig();
      for (let i = 0; i < 60; i++) r.update(1 / 60, base);
      const tall = hipY(r);
      for (let i = 0; i < 30; i++) { board.position.y -= v / 60; r.update(1 / 60, { ...base, air: true }); }
      let low = tall;
      for (let i = 0; i < 60; i++) { r.update(1 / 60, base); low = Math.min(low, hipY(r)); }
      expect(Number.isFinite(low)).toBe(true);
      return tall - low;
    };
    const soft = land(2), hard = land(8);
    expect(hard).toBeGreaterThan(soft + 0.05);
    expect(hard).toBeLessThan(0.45);
  });
});

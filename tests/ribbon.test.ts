import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { SnowRibbon } from '../src/terrain/SnowRibbon';

describe('SnowRibbon', () => {
  it('is a fixed ring buffer: wraps without growing and breaks strips on airtime', () => {
    const r = new SnowRibbon(100);
    const pos = r.mesh.geometry.getAttribute('position');
    const len = pos.array.length;
    const p = new Vector3();
    const side = new Vector3(1, 0, 0);
    for (let i = 0; i < 1000; i++) {
      p.set(0, 0, -i * 0.3);
      r.push(p, side, 1, i / 120);
      if (i === 500) r.break();
    }
    // 999 segments minus one lifted pen = 998 written, wrapped into 100 slots.
    expect(r.cursor).toBe(998 % 100);
    expect(r.mesh.geometry.getAttribute('position').array).toBe(pos.array);
    expect(pos.array.length).toBe(len);
  });
});


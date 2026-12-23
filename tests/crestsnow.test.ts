import { describe, expect, it } from 'vitest';
import { crests } from '../src/render/CrestSnow';

describe('snow off the crests', () => {
  // A ring of low hills with three peaks: the third stands right beside the first.
  const pos: number[] = [], peaks: [number, number][] = [[0.5, 900], [2.5, 700], [0.56, 880]];
  for (let i = 0; i < 360; i++) { const a = (i / 360) * Math.PI * 2; pos.push(Math.cos(a) * 3000, 100, Math.sin(a) * 3000); }
  for (const [a, y] of peaks) pos.push(Math.cos(a) * 3000, y, Math.sin(a) * 3000);

  it('takes the highest tops of the outline, not two side by side', () => {
    expect(crests(pos, 2, 0.15).map((c) => Math.round(c.y))).toEqual([900, 700]);
  });
  it('takes no more than asked for, all of them apart', () => {
    const all = crests(pos, 10, 0.4), way = (c: { x: number; z: number }): number => Math.atan2(c.z, c.x);
    expect(all.length).toBe(10);
    for (const a of all) for (const b of all) if (a !== b) expect(Math.abs(Math.atan2(Math.sin(way(a) - way(b)), Math.cos(way(a) - way(b))))).toBeGreaterThan(0.38);
  });
});

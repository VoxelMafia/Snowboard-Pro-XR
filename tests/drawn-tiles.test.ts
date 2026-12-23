import { describe, expect, it } from 'vitest';
import { DrawnTiles } from '../src/render/DrawnTiles';

describe('the tiles a ring draws', () => {
  it('knows exactly the ground under them, on either side of zero and on other faces', () => {
    const d = new DrawnTiles(32, 192);
    d.add(50, -2); d.add(51, -2); d.add(50, 208);
    expect(d.at(50 * 32 + 1, -193)).toBe(true);
    expect(d.at(51 * 32 + 31, -383)).toBe(true);
    expect(d.at(52 * 32 + 1, -193)).toBe(false);
    expect(d.at(50 * 32 + 1, -1)).toBe(false);
    expect(d.at(50 * 32 + 1, 208 * 192 + 5)).toBe(true);
    // (same place in the table, another tile)
    expect(d.at((50 + 64) * 32 + 1, -193)).toBe(false);
  });
  it('forgets them and says that it changed', () => {
    const d = new DrawnTiles(96, 1664), v = d.version;
    d.add(3, 0); d.clear();
    expect(d.at(3 * 96 + 1, 1)).toBe(false);
    expect(d.version).toBeGreaterThan(v);
  });
});

import { expect, it } from 'vitest';
import { coarsen } from '../src/heli/HighView';

it('headset: the fine snow under the board is drawn only where the picture is, and no triangle in it is missing', async () => {
  const ctx: unknown = new Proxy({}, { get: () => () => ({ data: new Uint8ClampedArray(256 * 256 * 4) }), set: () => true });
  (globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
  const { listByDirections, stretch } = await import('../src/render/PowderPatch');
  // The headset's patch: 8 terrain cells of 2 m across, 16 fine cells in each, every other one past 6 m.
  const cells = 8, sub = 16, n = cells * sub + 1, idx = new Uint32Array((n - 1) * (n - 1) * 6);
  let k = 0;
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < n - 1; j++) { const a = i * n + j; idx.set([a, a + 1, a + n, a + 1, a + n + 1, a + n], k); k += 6; }
  const out = new Uint32Array(idx.length), mid = n / 2 - 1.5;
  k = coarsen(idx, k, n, n, out, 2, (i, j) => Math.hypot(i - mid, j - mid) * 0.125 < 6);
  const lists = listByDirections(out, k, n);
  // Each list holds the same triangles.
  const name = (a: ArrayLike<number>, at: number): string => `${a[at]} ${a[at + 1]} ${a[at + 2]}`;
  const all = new Set<string>();
  for (let t = 0; t < k; t += 3) all.add(name(out, t));
  for (let q = 0; q < 4; q++) {
    const got = new Set<string>();
    for (let t = 0; t < k; t += 3) got.add(name(lists.index, q * k + t));
    expect(got.size).toBe(all.size);
    for (const tri of got) expect(all.has(tri)).toBe(true);
  }
  /** The cells `seen` picks: every triangle with a point in one of them is in the stretch drawn. Returns the share of the triangles drawn. */
  const part = { start: 0, count: 0 }, within = new Float64Array(8);
  const drawnFor = (seen: (a: number, b: number) => boolean, what: string): number => {
    for (let q = 0; q < 8; q += 2) { within[q] = Infinity; within[q + 1] = -Infinity; }
    const on = new Uint8Array(cells * cells);
    for (let a = 0; a < cells; a++) for (let b = 0; b < cells; b++) {
      if (!seen(a, b)) continue;
      on[a * cells + b] = 1;
      within[0] = Math.min(within[0]!, a); within[1] = Math.max(within[1]!, a + 1);
      within[2] = Math.min(within[2]!, b); within[3] = Math.max(within[3]!, b + 1);
      within[4] = Math.min(within[4]!, a + b); within[5] = Math.max(within[5]!, a + b + 2);
      within[6] = Math.min(within[6]!, a - b - 1); within[7] = Math.max(within[7]!, a + 1 - b);
    }
    if (within[1]! < 0) return 0;
    for (let q = 0; q < 8; q++) within[q] = within[q]! * sub;
    stretch(lists, within, part);
    const drawn = new Set<string>();
    for (let t = part.start; t < part.start + part.count; t += 3) drawn.add(name(lists.index, t));
    expect(part.count % 3).toBe(0);
    for (let t = 0; t < k; t += 3) {
      let touches = false;
      for (let c = 0; c < 3 && !touches; c++) {
        const v = out[t + c]!, i = Math.floor(v / n), j = v % n;
        // (a point on a cell's edge belongs to the cells on both sides)
        for (const a of [Math.floor(i / sub), Math.floor((i - 1) / sub)]) for (const b of [Math.floor(j / sub), Math.floor((j - 1) / sub)]) {
          if (a >= 0 && b >= 0 && a < cells && b < cells && on[a * cells + b]) touches = true;
        }
      }
      if (touches) expect(drawn.has(name(out, t)), `${what}: triangle ${name(out, t)}`).toBe(true);
    }
    return part.count / k;
  };
  // Looking ahead from the middle in sixteen directions: the cells in a wedge of 150 degrees, from a metre behind the eye.
  let most = 0, sum = 0;
  for (let d = 0; d < 16; d++) {
    const yaw = d * Math.PI / 8, fx = Math.cos(yaw), fz = Math.sin(yaw);
    const share = drawnFor((a, b) => {
      for (const [da, db] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const x = a + da - cells / 2 + fx * 0.5, z = b + db - cells / 2 + fz * 0.5;
        if ((x * fx + z * fz) / (Math.hypot(x, z) || 1) > Math.cos(75 * Math.PI / 180)) return true;
      }
      return false;
    }, `ahead ${d}`);
    most = Math.max(most, share); sum += share;
  }
  // (measured: 67% along the grid, 84% along a diagonal; the game's own narrower picture draws 50 to 64%)
  expect(most).toBeLessThan(0.88);
  expect(sum / 16).toBeLessThan(0.8);
  // Single cells, strips, a far corner, everything, nothing.
  let seed = 7;
  const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let trial = 0; trial < 60; trial++) {
    const a0 = Math.floor(rnd() * cells), b0 = Math.floor(rnd() * cells), a1 = a0 + Math.floor(rnd() * (cells - a0)), b1 = b0 + Math.floor(rnd() * (cells - b0)), odd = rnd() < 0.3;
    drawnFor((a, b) => (a >= a0 && a <= a1 && b >= b0 && b <= b1) || (odd && a === b), `trial ${trial}`);
  }
  expect(drawnFor((a, b) => a === 7 && b === 0, 'corner')).toBeLessThan(0.12);
  expect(drawnFor(() => true, 'all')).toBe(1);
  expect(drawnFor(() => false, 'none')).toBe(0);
}, 120_000);

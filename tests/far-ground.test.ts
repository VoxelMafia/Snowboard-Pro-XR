import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { HighView } from '../src/heli/HighView';

/** A row of near-ring tiles down the hill (-z), each `deep` m deep and `wide` m wide, as TerrainRenderer lays them: quads first, three points of rock after. */
function tiles(ns: number, nl: number, rows: number, cell: number) {
  const group = new THREE.Group(), deep = (ns - 1) * cell, wide = (nl - 1) * cell;
  const quads: number[] = [];
  for (let i = 0; i < ns - 1; i++) for (let j = 0; j < nl - 1; j++) { const a = i * nl + j; quads.push(a, a + 1, a + nl, a + 1, a + nl + 1, a + nl); }
  const shared = new THREE.BufferAttribute(new Uint32Array([...quads, ns * nl, ns * nl + 1, ns * nl + 2]), 1);
  for (let r = 0; r < rows; r++) {
    const pos = new Float32Array((ns * nl + 3) * 3);
    for (let i = 0; i < ns; i++) for (let j = 0; j < nl; j++) pos.set([j * cell - wide / 2, 0, -i * cell], (i * nl + j) * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aRock', new THREE.BufferAttribute(new Float32Array(ns * nl + 3), 1));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array((ns * nl + 3) * 3).fill(0.95), 3));
    g.setIndex(shared);
    g.setDrawRange(0, shared.count);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -deep / 2), Math.hypot(deep, wide) / 2);
    const m = new THREE.Mesh(g);
    m.position.set(0, 0, -r * deep);
    group.add(m);
  }
  return { group, grid: { ns, nl }, shared, deep };
}

describe('the far ground on a computer (HighView, wide)', () => {
  const eye = new THREE.Vector3(0, 2, 0);
  const settle = (v: HighView, at = eye): void => { for (let f = 0; f < 80; f++) v.update(false, 0, at); };
  const drawn = (m: THREE.Object3D): number => (m as THREE.Mesh).geometry.drawRange.count;

  it('keeps every point near the rider, every other from about 260 m, every fourth from about 560 m', () => {
    const t = tiles(41, 121, 22, 1.6), v = new HighView(t, true), full = t.shared.count;
    settle(v);
    t.group.children.forEach((m, r) => {
      const near = r * t.deep, far = near + t.deep;
      if (far < 250) expect(drawn(m)).toBe(full);
      else if (near > 280 && far < 550) { expect(drawn(m)).toBeLessThan(full * 0.34); expect(drawn(m)).toBeGreaterThan(full * 0.2); }
      else if (near > 580) expect(drawn(m)).toBeLessThan(full * 0.15);
    });
    // (the whole ring: about a third of the triangles it had)
    const all = t.group.children.reduce((n, m) => n + drawn(m), 0);
    expect(all).toBeLessThan(22 * full * 0.36);
  });

  it('gives a tile its own points back as the rider comes near, and the rock at its end is still drawn', () => {
    const t = tiles(41, 121, 22, 1.6), v = new HighView(t, true), last = t.group.children[21] as THREE.Mesh;
    settle(v);
    const idx = last.geometry.index!.array, n = drawn(last);
    expect([idx[n - 3], idx[n - 2], idx[n - 1]]).toEqual([41 * 121, 41 * 121 + 1, 41 * 121 + 2]);
    settle(v, new THREE.Vector3(0, 2, -21 * t.deep));
    expect(last.geometry.index).toBe(t.shared);
    expect(drawn(last)).toBe(t.shared.count);
    expect(drawn(t.group.children[0]!)).toBeLessThan(t.shared.count * 0.15);
  });

  it('a tile with an index of its own gets a coarse list only as long as it needs, and keeps it for the next tile in that slot', () => {
    const t = tiles(41, 121, 22, 1.6), v = new HighView(t, true), slot = t.group.children[20] as THREE.Mesh;
    // (room for a tunnel's patch, as TerrainRenderer gives a slot: three times the plain grid)
    const own = new THREE.BufferAttribute(new Uint32Array(t.shared.count * 3), 1);
    (own.array as Uint32Array).set(t.shared.array);
    own.needsUpdate = true;
    slot.geometry.setIndex(own);
    slot.geometry.setDrawRange(0, t.shared.count);
    settle(v);
    const coarse = slot.geometry.index!;
    expect(coarse).not.toBe(own);
    expect(coarse.count).toBeLessThan(t.shared.count * 0.2);
    // a plain tile lands in the slot, then one with a tunnel again
    slot.geometry.setIndex(t.shared);
    settle(v);
    (own.array as Uint32Array).set(t.shared.array);
    own.needsUpdate = true;
    slot.geometry.setIndex(own);
    slot.geometry.setDrawRange(0, t.shared.count);
    settle(v);
    expect(slot.geometry.index).toBe(coarse);
  });

  it('leaves rock, ice, water and paint point for point, and closes the snow round them', () => {
    const t = tiles(41, 121, 22, 1.6), v = new HighView(t, true), nl = 121;
    const cliff = t.group.children[20] as THREE.Mesh, lake = t.group.children[19] as THREE.Mesh, line = t.group.children[18] as THREE.Mesh;
    const within = (i: number, j: number): boolean => i >= 10 && i <= 14 && j >= 50 && j <= 60;
    for (let i = 10; i <= 14; i++) for (let j = 50; j <= 60; j++) {
      (cliff.geometry.getAttribute('aRock').array as Float32Array)[i * nl + j] = 0.7;
      (lake.geometry.getAttribute('aRock').array as Float32Array)[i * nl + j] = -1.5;
      (line.geometry.getAttribute('color').array as Float32Array)[(i * nl + j) * 3] = 0.2;
    }
    settle(v);
    for (const m of [cliff, lake, line]) {
      const idx = m.geometry.index!.array, n = drawn(m), tris = new Set<string>();
      expect(m.geometry.index).not.toBe(t.shared);
      for (let k = 0; k + 2 < n; k += 3) tris.add(`${idx[k]},${idx[k + 1]},${idx[k + 2]}`);
      // every cell with a marked corner is there as the fine grid has it
      for (let i = 9; i <= 14; i++) for (let j = 49; j <= 60; j++) {
        if (!(within(i, j) || within(i + 1, j) || within(i, j + 1) || within(i + 1, j + 1))) continue;
        const a = i * nl + j;
        expect(tris.has(`${a},${a + 1},${a + nl}`) && tris.has(`${a + 1},${a + nl + 1},${a + nl}`)).toBe(true);
      }
      // no open edge but the tile's outline
      const edges = new Set<string>();
      for (let k = 0; k + 2 < n - 3; k += 3) for (let e = 0; e < 3; e++) edges.add(`${idx[k + e]}>${idx[k + (e + 1) % 3]}`);
      const rim = (p: number): boolean => p < nl || p >= 40 * nl || p % nl === 0 || p % nl === nl - 1;
      for (const e of edges) { const [a, b] = e.split('>').map(Number) as [number, number]; if (!edges.has(`${b}>${a}`)) expect(rim(a) && rim(b)).toBe(true); }
      expect(n).toBeLessThan(t.shared.count * 0.2);
    }
    // a plain tile beside them still shares the list all plain tiles share
    expect((t.group.children[21] as THREE.Mesh).geometry.index).toBe((t.group.children[17] as THREE.Mesh).geometry.index);
  });

  it('from the air a computer draws every point, as before', () => {
    const t = tiles(41, 121, 22, 1.6), v = new HighView(t, true), full = t.shared.count;
    settle(v);
    expect(drawn(t.group.children[21]!)).toBeLessThan(full * 0.15);
    for (let f = 0; f < 3; f++) v.update(true, 200, new THREE.Vector3(0, 300, 0));
    for (const m of t.group.children) { expect((m as THREE.Mesh).geometry.index).toBe(t.shared); expect(drawn(m)).toBe(full); }
  });

  it('the headset keeps its own, nearer distances', () => {
    const t = tiles(41, 121, 22, 1.6), v = new HighView(t), full = t.shared.count;
    settle(v);
    expect(drawn(t.group.children[0]!)).toBe(full);
    expect(drawn(t.group.children[3]!)).toBeLessThan(full * 0.34);
    expect(drawn(t.group.children[21]!)).toBeGreaterThan(full * 0.2); // (riding: never every fourth)
  });
});

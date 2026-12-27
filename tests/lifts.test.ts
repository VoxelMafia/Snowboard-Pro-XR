import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { cabinShape, chairShape, type Shape } from '../src/lifts/Carriers';
import { chairBottom, chairTop, gondolaStation, type StationSpec } from '../src/lifts/Stations';
import { LiftRide } from '../src/lifts/LiftRide';
import { towerShape } from '../src/lifts/Towers';
import { ChairLift } from '../src/living/ChairLift';
import { Gondola } from '../src/living/Gondola';
import { DeckGround } from '../src/living/LiftRails';
import type { Ropeway } from '../src/living/Ropeway';
import { RIDER, Solids } from '../src/physics/Solids';
import type { Ground, GroundSample } from '../src/terrain/Ground';

/** A canvas nobody looks at (the signs' picture). */
vi.stubGlobal('document', { body: { appendChild: () => undefined }, createElement: () => {
  const g: unknown = new Proxy({}, { get: (_t, k) => k === 'measureText' ? () => ({ width: 10 }) : String(k).startsWith('create') ? () => ({ addColorStop: () => undefined }) : () => undefined, set: () => true });
  return { width: 0, height: 0, style: {}, getContext: () => g };
} });

const tris = (s: Shape): number => [s.solid, s.glass].reduce((n, g) => n + (g ? g.getAttribute('position').count / 3 : 0), 0);
const G: StationSpec = { top: false, grip: 4.4, half: 2.2, wheelZ: -6.5, mouthZ: 4, fast: 6, slow: 1.1 }, C: StationSpec = { top: false, grip: 3.3, half: 2.6, wheelZ: -4.5, mouthZ: 5.4, fast: 5, slow: 0.9 };

/** A mountainside of about 20 degrees falling toward -z, with rises, hollows and a side slope: s runs down it, l across. */
const height = (x: number, z: number): number => z * 0.36 + x * 0.05 + 7 * Math.sin(z / 47 + x / 60) + 2.2 * Math.sin(z / 13 - x / 19);
const hill: Ground = { sample: (x: number, z: number, out: GroundSample) => { out.height = height(x, z); return out; } };
const slope = { toWorldXZ: (s: number, l: number, out: Float64Array) => { out[0] = l; out[1] = -s; return out; } };
const sample = (): GroundSample => ({ height: 0, normal: new THREE.Vector3(), surface: 'powder', heightOnly: true } as GroundSample);
/** Where a line's carriers are drawn (world), and which way they look. */
interface Inside { carriers: { solid: { mesh: THREE.InstancedMesh; live: THREE.InstancedBufferAttribute } }[]; base: THREE.Vector3; spec: { hang: number; fast: number }; loopTime: number }

describe('the gondola and the chairlift', () => {
  // (three gives a lit mesh without normals another shader, so the one made behind the loading screen would not be the one drawn)
  it('have normals in all that is lit before they stand anywhere', () => {
    for (const lift of [new Gondola(hill, slope, () => 0, true), new ChairLift(hill, slope, () => 0, true)]) lift.group.traverse((o) => {
      const m = o as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
      // (three points: the glass of a station that has none)
      if (m.isMesh && m.material.isMeshStandardMaterial && !m.material.flatShading && m.geometry.getAttribute('position').count > 3) expect(Object.keys(m.geometry.attributes)).toContain('normal');
    });
  });
  it('are drawn in detail near by and with a few shapes far off', () => {
    const all: [string, (how: 'fine' | 'light' | 'far') => Shape, number, number][] = [
      ['cabin', cabinShape, 4500, 160], ['chair', chairShape, 3000, 80],
      ['valley', (h) => gondolaStation(G, h, false), 5500, 700], ['summit, mirrored', (h) => gondolaStation({ ...G, top: true }, h, true), 5500, 700],
      ['chair bottom', (h) => chairBottom(C, h), 5500, 700], ['chair top', (h) => chairTop({ ...C, top: true }, h), 5500, 700],
      ['tower', (h) => ({ solid: towerShape({ rope: 14.3, half: 2.2, wheels: 8, speed: 6 }, h), glass: null }), 2000, 140],
    ];
    for (const [name, make, light, far] of all) {
      const fine = make('fine');
      expect(tris(fine), name).toBeGreaterThan(2 * tris(make('light')));
      expect(tris(make('light')), name).toBeLessThan(light);
      expect(tris(make('far')), name).toBeLessThan(far);
      expect(fine.solid.getAttribute('position').array.every((v) => Number.isFinite(v)), name).toBe(true);
    }
  });

  for (const [name, make] of [['gondola', (on: Ground = hill) => new Gondola(on, slope, () => 0, true)], ['chairlift', (on: Ground = hill) => new ChairLift(on, slope, () => 0, true)]] as const) {
    it(`${name}: carriers run round smoothly, always over the snow and off each other's walls`, () => {
      const lift = make(), way = lift.way as Ropeway, w = way as unknown as Inside, origin = new THREE.Vector3(), m = new THREE.Matrix4(), dt = 1 / 30;
      const view = { x: 0, y: 1e6, z: 0, night: 0, height: 1000, fov: 60 };
      for (let line = 0; line < 3; line++) {
        const topWas = way.decks[0]!.z;
        lift.frame(dt, line * 2400, 0, origin, view);
        expect(way.decks[0]!.z).not.toBe(topWas);
        const far = w.carriers.at(-1)!.solid, n = far.mesh.count, was = new Float64Array(n * 3), yaw = new Float64Array(n), floor = new DeckGround(hill), at = sample();
        floor.sources = [way];
        let lowest = 1e9, jump = 0, turn = 0;
        for (let i = 0; i < (w.loopTime / n + 2) / dt; i++) {
          lift.frame(dt, line * 2400, 0, origin, view);
          for (let c = 0; c < n; c++) {
            far.mesh.getMatrixAt(c, m);
            const e = m.elements, x = e[12]! + w.base.x, y = e[13]! + w.base.y, z = e[14]! + w.base.z, h = Math.atan2(e[8]!, e[10]!);
            lowest = Math.min(lowest, y - w.spec.hang - floor.sample(x, z, at).height);
            if (i > 0) { jump = Math.max(jump, Math.hypot(x - was[c * 3]!, y - was[c * 3 + 1]!, z - was[c * 3 + 2]!) / dt); turn = Math.max(turn, Math.abs(Math.atan2(Math.sin(h - yaw[c]!), Math.cos(h - yaw[c]!)))); }
            was.set([x, y, z], c * 3); yaw[c] = h;
          }
        }
        expect(lowest).toBeGreaterThan(-0.06); // (a chair's footrest all but brushes the deck)
        expect(jump).toBeLessThan(w.spec.fast * 1.05);
        expect(turn).toBeLessThan(0.09);
      }
    });

    it(`${name}: the rope hangs between uneven towers, bends down over each of them, and the line slants and turns a little`, () => {
      const lift = make(), way = lift.way, w = way as unknown as { towerX: Float64Array; towerZ: Float64Array; towerY: Float64Array; towerYaw: Float64Array; px: Float64Array; py: Float64Array; pz: Float64Array; np: number; spec: { half: number }; st: { x: number; z: number; yaw: number }[] };
      for (let line = 0; line < 4; line++) {
        lift.frame(1 / 30, line * 2400, 0, new THREE.Vector3());
        const T = w.towerX.length, spans: number[] = [], tall: number[] = [];
        for (let k = 0; k < T; k++) {
          tall.push(w.towerY[k]! - height(w.towerX[k]!, w.towerZ[k]!));
          if (k > 0) spans.push(Math.hypot(w.towerX[k]! - w.towerX[k - 1]!, w.towerZ[k]! - w.towerZ[k - 1]!));
        }
        expect(Math.max(...spans) - Math.min(...spans), `${name} ${line}`).toBeGreaterThan(12);
        expect(Math.max(...tall) - Math.min(...tall), `${name} ${line}`).toBeGreaterThan(1.5);
        // Along the rope the way only ever bends down at a tower, and up between them.
        let bends = 0;
        for (let i = 1; i + 1 < w.np; i++) {
          const near = Math.min(...Array.from(w.towerX, (x, k) => Math.abs(Math.hypot(w.px[i]! - x, w.pz[i]! - w.towerZ[k]!) - w.spec.half) + (Math.hypot(w.px[i]! - x, w.pz[i]! - w.towerZ[k]!) > 4 ? 9 : 0)));
          if (near > 0.01) continue;
          const a = Math.hypot(w.px[i]! - w.px[i - 1]!, w.pz[i]! - w.pz[i - 1]!), b = Math.hypot(w.px[i + 1]! - w.px[i]!, w.pz[i + 1]! - w.pz[i]!);
          expect((w.py[i + 1]! - w.py[i]!) / b - (w.py[i]! - w.py[i - 1]!) / a).toBeLessThan(0.02); // (in the deepest hollow a tower may have to hold it down)
          bends++;
        }
        expect(bends).toBe(2 * T);
        // From above: slantwise, and one turn no wheels would refuse.
        expect(Math.abs(w.st[0]!.x - w.st[1]!.x)).toBeGreaterThan(20);
        const turn = Math.abs(Math.atan2(Math.sin(w.st[0]!.yaw - w.st[1]!.yaw + Math.PI), Math.cos(w.st[0]!.yaw - w.st[1]!.yaw + Math.PI)));
        expect(turn).toBeGreaterThan(0.05); expect(turn).toBeLessThan(0.095);
      }
    });

    it(`${name}: away from the stations riders pass under every carrier, also after a small jump`, () => {
      const lift = make(), w = lift.way as unknown as { px: Float64Array; py: Float64Array; pz: Float64Array; np: number; spec: { hang: number }; st: { x: number; z: number }[] };
      for (let line = 0; line < 6; line++) {
        lift.frame(1 / 30, line * 2400, 0, new THREE.Vector3());
        let lowest = 1e9;
        for (let i = 0; i + 1 < w.np; i++) for (let u = 0; u < 1; u += 0.05) {
          const at = (p: Float64Array): number => p[i]! + (p[i + 1]! - p[i]!) * u, x = at(w.px), z = at(w.pz);
          if (w.st.some((t) => Math.hypot(t.x - x, t.z - z) < 22)) continue;
          lowest = Math.min(lowest, at(w.py) - w.spec.hang - height(x, z));
        }
        expect(lowest, `${name} line ${line}`).toBeGreaterThan(4);
      }
    });

    it(`${name}: is drawn once unseen while it waits for its snow, then not at all until it has its place`, () => {
      let made = false;
      const lift = make({ ...hill, ask: () => made }), way = lift.way, origin = new THREE.Vector3(), seen = new Set<THREE.BufferGeometry>();
      const drawn = (): THREE.InstancedMesh[] => way.group.children.filter((o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && o.visible && o.count > 0);
      for (let i = 0; i < 12; i++) { lift.frame(1 / 60, 0, 0, origin); for (const m of drawn()) { seen.add(m.geometry); expect(m.count).toBe(1); } }
      // (two builds of towers and carriers, and of the two stations: more than one shape each)
      expect(seen.size).toBeGreaterThanOrEqual(8);
      expect(drawn()).toHaveLength(0);
      made = true;
      lift.frame(1 / 60, 0, 0, origin);
      const now = drawn();
      expect(now.filter((m) => m.count === 1).length).toBeGreaterThanOrEqual(2); // both stations
      expect(now.some((m) => m.count > 4)).toBe(true); // the carriers
    });

    it(`${name}: a rider can get from each deck to the slope over its ramp`, () => {
      const lift = make(), way = lift.way, floor = new DeckGround(hill), solids = new Solids(), at = sample();
      for (let line = 0; line < 3; line++) {
        lift.frame(1 / 30, line * 2400, 0, new THREE.Vector3());
        floor.sources = [way];
        for (const i of [0, 1]) {
          const deck = way.decks[i]!, ramp = way.decks[2 + i]!, cx = Math.cos(ramp.yaw), cz = -Math.sin(ramp.yaw);
          // The deck stands on the highest snow under it, not in it.
          expect(deck.y).toBeGreaterThan(height(deck.x, deck.z));
          let was = NaN, step = 0;
          for (let d = -ramp.hw - 1.5; d < ramp.hw + 2; d += 0.1) {
            const h = floor.sample(ramp.x + cx * d, ramp.z + cz * d, at).height;
            if (d > -ramp.hw - 1.5) step = Math.max(step, Math.abs(h - was));
            was = h;
          }
          expect(step, `${name} line ${line} terminal ${i}: ${(2 * ramp.hw).toFixed(0)} m at ${ramp.tilt!.toFixed(2)}`).toBeLessThan(0.45);
          // Nothing solid in the way out: a body going down it is never held up.
          solids.sources = [way];
          for (const side of [0, ramp.hd - 0.8, 0.8 - ramp.hd]) for (let d = -ramp.hw - 0.5; d < ramp.hw + 2; d += 0.1) {
            const x = ramp.x + cx * d - cz * side, z = ramp.z + cz * d + cx * side, body = { position: new THREE.Vector3(x, floor.sample(x, z, at).height, z), velocity: new THREE.Vector3(cx * 5, 0, cz * 5) };
            expect(solids.push(body, RIDER), `${name} line ${line} terminal ${i} at ${d.toFixed(1)}, ${side.toFixed(1)}`).toBeLessThan(1e-9);
            // (over its end, where the snow lies lower, a little on the way they go: that is no hindrance)
            expect((body.position.x - x) * cx + (body.position.z - z) * cz).toBeGreaterThan(-1e-9);
          }
        }
      }
    });

    it(`${name}: stopping on the valley deck takes a rider up, and off at the top onto the ramp`, () => {
      const lift = make(), way = lift.way, origin = new THREE.Vector3(), dt = 1 / 60;
      lift.frame(dt, 0, 0, origin);
      const ride = new LiftRide([{ way, chair: name === 'chairlift' }], false), deck = way.decks[1]!, p = new THREE.Vector3(deck.x, deck.y, deck.z);
      // Riding across it, or standing beside it, nobody is taken.
      for (let i = 0; i < 200; i++) { expect(ride.offer(dt, true, p, 8, false)).toBe(false); expect(ride.offer(dt, true, new THREE.Vector3(p.x + 60, p.y, p.z), 0, false)).toBe(false); }
      // (the lesson in steering keeps quiet while the lift's own line stands there, and only then)
      expect(ride.speaks).toBe(false); ride.offer(dt, true, p, 8, false); expect(ride.speaks).toBe(true);
      let waited = 0;
      while (!ride.offer(dt, true, p, 0.2, false)) { waited += dt; expect(waited).toBeLessThan(2); }
      const was = ride.at.clone(), low = ride.at.y;
      expect(Math.hypot(was.x - p.x, was.z - p.z)).toBeLessThan(14);
      let time = 0;
      while (!ride.carry(dt)) {
        time += dt;
        lift.frame(dt, 0, 0, origin);
        expect(ride.at.distanceTo(was)).toBeLessThan(0.15); // never a jump in the view
        expect(ride.at.y).toBeGreaterThan(height(ride.at.x, ride.at.z));
        was.copy(ride.at);
        expect(time).toBeLessThan(170);
      }
      expect(time).toBeGreaterThan(60);
      expect(ride.at.y - low).toBeGreaterThan(100);
      const off = new THREE.Vector4(), top = way.decks[0]!, ramp = way.decks[2]!;
      ride.end(off);
      expect(ride.active).toBe(false); expect(ride.speaks).toBe(false);
      // On the deck, a step before the ramp, facing down it.
      const c = Math.cos(top.yaw), s = Math.sin(top.yaw), x = off.x - top.x, z = off.y - top.z;
      expect(Math.abs(x * c - z * s)).toBeLessThan(top.hw); expect(Math.abs(x * s + z * c)).toBeLessThan(top.hd);
      expect((ramp.x - off.x) * off.z + (ramp.z - off.y) * off.w).toBeGreaterThan(0);
      expect(way.decks.length).toBe(4);
    });

    it(`${name}: no tree stands in its stations, and every carrier passes over the treetops`, () => {
      const lift = make(), way = lift.way as Ropeway, w = way as unknown as Inside, trees: [number, number, number][] = [];
      let h = 12345;
      const rnd = (): number => (h = (h * 16807) % 2147483647) / 2147483647;
      // A thin wood of trees up to 18 m, everywhere.
      for (let i = 0; i < 4000; i++) trees.push([rnd() * 6400, (rnd() - 0.5) * 520, 5 + rnd() * rnd() * 13]);
      const each = (s0: number, s1: number, l0: number, l1: number, f: (s: number, l: number, tall: number) => void): void => { for (const [s, l, tall] of trees) if (s > s0 && s < s1 && l > l0 && l < l1) f(s, l, tall); };
      let asked = 0;
      way.woods = { ready: () => asked++ > 20, each };
      const view = { x: 0, y: 1e6, z: 0, night: 0, height: 1000, fov: 60 }, origin = new THREE.Vector3(), m = new THREE.Matrix4(), dt = 0.1;
      let lines = 0, under = 0;
      for (let line = 0; line < 3; line++) {
        for (let i = 0; i < 40; i++) lift.frame(dt, line * 2000, 0, origin, view);
        const far = w.carriers.at(-1)!.solid, n = far.mesh.count;
        lines++;
        for (const d of [way.decks[0]!, way.decks[1]!]) for (const [s, l] of trees) {
          const x = l - d.x, z = -s - d.z, c = Math.cos(d.yaw), k = Math.sin(d.yaw);
          expect(Math.abs(x * c - z * k) < d.hw - 1 && Math.abs(x * k + z * c) < d.hd - 1, `${name} line ${line}: tree in a station`).toBe(false);
        }
        for (let i = 0; i < w.loopTime / n / dt; i++) {
          lift.frame(dt, line * 2000, 0, origin, view);
          for (let c = 0; c < n; c++) {
            far.mesh.getMatrixAt(c, m);
            const x = m.elements[12]! + w.base.x, y = m.elements[13]! + w.base.y - w.spec.hang, z = m.elements[14]! + w.base.z;
            for (const [s, l, tall] of trees) if (Math.hypot(l - x, -s - z) < 0.9) { under++; expect(y - (height(l, -s) + tall), `${name} line ${line}`).toBeGreaterThan(0); }
          }
        }
      }
      expect(lines).toBe(3);
      expect(under).toBeGreaterThan(5);
    });
  }
});

import * as THREE from 'three';
import { type Cave, caveField, read, wide } from '../terrain/halls/Cave';
import { deepRows } from '../terrain/halls/HallCuts';
import { HallMesher, type HallPiece, hallPieces } from '../terrain/halls/HallMesher';
import type { MountainClient } from '../terrain/MountainClient';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { HALL_OPEN } from './SnowMaterial';

/** A hall is made when the rider is this near above it, and let go of again this far off, m. */
const MAKE = 700, DROP = 1100;
/** Outside, a hall's inside is drawn from this near its mouths, and down the way in no further than one sees from above it, m. (Down in the cut one sees to its far end: there all of it is drawn.) */
const NEAR = 260, SEEN = 200;
/**
 * The light in the mouths. Deep in a hall the world outside is not drawn: each mouth is closed by a
 * plain of daylight, as snow-blind eyes see it from the dark. On the way in it brightens over
 * LIT metres, from BLIND past the cut's end; then the world goes. On the way out the world is back
 * WAKE metres before the light starts to thin, all behind it, and the light is gone CLEAR metres before the opening.
 */
const BLIND = 14, LIT = 34, WAKE = 25, THIN = 75, CLEAR = 30;
/** How much brighter than the haze that light is. */
const GLARE = 1.5;
const HIGH = 1e4;

interface Hall { cave: Cave; pieces: (THREE.Mesh | null)[]; at: THREE.Vector3[]; u0: number[]; asked: number; plugs: THREE.Mesh[]; plugAt: THREE.Vector3[] }

export interface HallMeshOptions {
  scene: THREE.Scene;
  halls: readonly Cave[];
  /** The bare run's height (FeaturePlacer.runY). */
  runY: (s: number) => number;
  spline: SlopeSpline;
  /** The near ring's snow, and its cell: a hall is cut from the same. */
  material: THREE.Material;
  cell: number;
  /** The mountain thread that makes them (none: made on this one, a piece a frame). */
  thread: MountainClient | null;
  /** What is not drawn while the rider is deep inside. */
  outside: readonly (THREE.Object3D | null | undefined)[];
}

/**
 * The halls under the snow as drawn: each one's deep part in a few meshes of its own, made once on
 * the mountain thread before the rider gets there. Its open cuts belong to the snow's tiles
 * (TunnelMesher). While the rider is deep inside, nothing outside is drawn.
 */
export class HallMesh {
  readonly group = new THREE.Group();
  /** Is the world outside left out right now? */
  hidden = false;
  private readonly live: Hall[] = [];
  private readonly origin = new THREE.Vector3(NaN, NaN, NaN);
  private readonly w = new Float64Array(2);
  private readonly light = new THREE.MeshBasicMaterial({ transparent: true, fog: false, side: THREE.DoubleSide });
  private readonly outside: THREE.Object3D[];
  private readonly was: boolean[] = [];
  private readonly fog: THREE.Color | null;
  private mesher: HallMesher | null = null;
  private busy = false;

  constructor(private readonly o: HallMeshOptions) {
    this.outside = o.outside.filter((x): x is THREE.Object3D => !!x);
    this.fog = (o.scene.fog as THREE.FogExp2 | null)?.color ?? null;
    if (o.halls.length > 0) o.scene.add(this.group);
  }

  /** Once a frame before drawing: the rider's place on the mountain and height, the eye that sees (scene metres), and the scene's origin. */
  frame(s: number, l: number, y: number, eye: THREE.Vector3, origin: THREE.Vector3): void {
    if (this.o.halls.length === 0) return;
    this.stream(s, l);
    if (!this.origin.equals(origin)) {
      this.origin.copy(origin);
      for (let i = 0; i < this.live.length; i++) this.place(this.live[i]!);
    }
    this.o.spline.project(eye.x + origin.x, eye.z + origin.z, s, this.w);
    const es = this.w[0]!, el = this.w[1]!, ey = eye.y + origin.y;
    let deep = false, bright = 0;
    HALL_OPEN.set(1, 0, 1, 0);
    for (let i = 0; i < this.live.length; i++) {
      const h = this.live[i]!, c = h.cave, u = s - c.sa, eu = es - c.sa, a = c.roofed[0], b = c.roofed[1];
      const inside = this.under(c, s, l, y + 1, 2) && this.under(c, es, el, ey, 8), near = Math.abs(l - c.l) < NEAR, sunk = this.below(c, eu, el - c.l, ey - this.o.runY(es));
      for (let k = 0; k < h.pieces.length; k++) {
        const m = h.pieces[k], from = h.u0[k]!;
        if (m) m.visible = inside || sunk || (near && ((eu < a && eu > a - NEAR && from - Math.max(eu, 0) < SEEN) || (eu > b - 20 && eu < b + NEAR)));
      }
      if (sunk) HALL_OPEN.set(c.sa + a, c.sa + b, c.l + c.left, c.l + c.right);
      let at = 0;
      if (inside) {
        const lo = Math.min(u, eu), hi = Math.max(u, eu);
        at = Math.min(1, Math.max(0, (lo - a - BLIND) / LIT)) * Math.min(1, Math.max(0, (b - CLEAR - hi) / (THIN - CLEAR)));
        if (at === 1 && hi < b - THIN - WAKE && h.asked === h.pieces.length && h.pieces[h.pieces.length - 1]) deep = true;
      }
      for (let k = 0; k < h.plugs.length; k++) h.plugs[k]!.visible = at > 0;
      bright = Math.max(bright, at);
    }
    if (bright > 0) {
      this.light.opacity = bright * bright * (3 - 2 * bright);
      if (this.fog) this.light.color.copy(this.fog).multiplyScalar(GLARE);
    }
    this.hide(deep);
  }

  /** Is (s, l, y) in the air of c's roofed part, or no more than about `slack` metres into its ice (a camera pushed into a wall is no camera outside)? */
  private under(c: Cave, s: number, l: number, y: number, slack: number): boolean {
    const u = s - c.sa;
    if (u < c.roofed[0] || u > c.roofed[1]) return false;
    const run = this.o.runY(s);
    return caveField(c, s, l, y, run + HIGH, run) < slack;
  }

  /** Is the eye at u, x and `over` metres over the run in one of c's volumes or its open cuts, below the snow round it? (From there none of the hill over the hall is seen.) */
  private below(c: Cave, u: number, x: number, over: number): boolean {
    if (u < 25 || u > c.len - 5) return false;
    for (let i = 0; i < c.airs.length; i++) {
      const a = c.airs[i]!.a;
      if (u > a.from && u < a.to && Math.abs(x - read(a.c, u)) < wide(c, a, u) + 1 && over < read(a.f, u) + read(a.ht, u) + 1) return true;
    }
    return false;
  }

  /** (Every frame while it lasts: some of what stands outside turns itself on again each frame.) */
  private hide(on: boolean): void {
    if (!on && !this.hidden) return;
    for (let i = 0; i < this.outside.length; i++) {
      const x = this.outside[i]!;
      if (!this.hidden) this.was[i] = false;
      if (!on) { if (this.was[i]) x.visible = true; } else if (x.visible) { this.was[i] = true; x.visible = false; }
    }
    this.hidden = on;
  }

  /** Makes the halls ahead, a piece at a time, and lets go of those left behind. */
  private stream(s: number, l: number): void {
    for (let i = this.live.length - 1; i >= 0; i--) if (this.off(this.live[i]!.cave, s, l) > DROP) this.drop(i);
    for (let i = 0; i < this.o.halls.length; i++) {
      const c = this.o.halls[i]!;
      if (this.off(c, s, l) < MAKE && !this.has(c)) this.live.push(this.begin(c));
    }
    if (this.busy && this.o.thread!.failed) {
      // (it took what it was asked for with it: made here instead)
      this.busy = false;
      for (let i = 0; i < this.live.length; i++) { const h = this.live[i]!; while (h.asked > 0 && !h.pieces[h.asked - 1]) h.asked--; }
    }
    if (this.busy) return;
    for (let i = 0; i < this.live.length; i++) { const h = this.live[i]!; if (h.asked < h.pieces.length) { this.ask(h, h.asked++); return; } }
  }

  private has(c: Cave): boolean {
    for (let i = 0; i < this.live.length; i++) if (this.live[i]!.cave === c) return true;
    return false;
  }

  private off(c: Cave, s: number, l: number): number { return Math.max(0, c.sa - s, s - c.sa - c.len, Math.abs(l - c.l) - 100); }

  private begin(c: Cave): Hall {
    const n = hallPieces(c, this.o.cell), [first, last] = deepRows(c, this.o.cell);
    const h: Hall = { cave: c, pieces: Array.from({ length: n }, () => null), at: [], u0: [], asked: 0, plugs: [], plugAt: [] };
    for (let k = 0; k <= n; k++) h.u0.push((first + Math.round(((last - first) * k) / n)) * this.o.cell - c.sa);
    // The light: one pane across each opening, a little into the snow all round it (only its opening is ever seen).
    c.ways.forEach(({ lane }, i) => { if (i === 0) this.pane(h, c, 0, c.roofed[0] + 1); this.pane(h, c, i, c.roofed[1] - 1); });
    this.place(h);
    return h;
  }

  private pane(h: Hall, c: Cave, way: number, u: number): void {
    const a = c.ways[way]!.lane, s = c.sa + u, l = c.l + read(a.c, u), wd = wide(c, a, u) + 1.5, ht = read(a.ht, u) + 3, w = this.w;
    this.o.spline.toWorldXZ(s, l, w);
    const at = new THREE.Vector3(w[0]!, this.o.runY(s) + read(a.f, u) + ht / 2 - 1.5, w[1]!);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(wd * 2, ht), this.light);
    m.rotation.y = -this.o.spline.heading(s, l);
    m.visible = false;
    this.group.add(m);
    h.plugs.push(m); h.plugAt.push(at);
  }

  private ask(h: Hall, k: number): void {
    const c = h.cave, cell = this.o.cell, t = this.o.thread;
    this.busy = true;
    if (t && !t.failed) {
      t.askHall(c, k, cell, (p) => { this.busy = false; this.put(h, k, p); });
      return;
    }
    this.busy = false;
    this.mesher ??= new HallMesher(this.o.runY, (s, l, out) => this.o.spline.toWorldXZ(s, l, out));
    this.put(h, k, this.mesher.piece(c, k, cell));
  }

  private put(h: Hall, k: number, p: HallPiece): void {
    if (!this.live.includes(h)) return; // (left behind meanwhile)
    const g = new THREE.BufferGeometry();
    const set = (name: string, a: Float32Array, n: number): void => { g.setAttribute(name, new THREE.BufferAttribute(a, n)); };
    set('position', p.pos, 3); set('normal', p.normal, 3); set('uv', p.uv, 2); set('aPiste', p.piste, 1); set('aRock', p.rock, 1); set('aRelief', p.relief, 2); set('color', p.color, 3);
    g.setIndex(new THREE.BufferAttribute(p.index, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(p.sphere[0], p.sphere[1], p.sphere[2]), p.sphere[3]);
    const m = new THREE.Mesh(g, this.o.material);
    m.receiveShadow = true;
    m.visible = false;
    h.pieces[k] = m;
    h.at[k] = new THREE.Vector3(p.x, p.y, p.z);
    this.group.add(m);
    this.place(h);
  }

  private place(h: Hall): void {
    if (Number.isNaN(this.origin.x)) return;
    for (let k = 0; k < h.pieces.length; k++) h.pieces[k]?.position.copy(h.at[k]!).sub(this.origin);
    for (let k = 0; k < h.plugs.length; k++) h.plugs[k]!.position.copy(h.plugAt[k]!).sub(this.origin);
  }

  private drop(i: number): void {
    const h = this.live.splice(i, 1)[0]!;
    for (const m of [...h.pieces, ...h.plugs]) if (m) { this.group.remove(m); m.geometry.dispose(); }
  }
}

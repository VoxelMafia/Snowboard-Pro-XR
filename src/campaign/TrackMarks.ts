import * as THREE from 'three';
import type { Solid, SolidSource } from '../physics/Solids';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { pipeLip } from './Pipe';
import type { Track } from './TrackBuilder';

/** Metres between two pairs of poles down the track, and how far outside the floor they stand. */
const EVERY = 55, BESIDE = 1.2;
/** Height of the start and finish frames, metres. */
const FRAME = { start: 5.5, finish: 8 };
const MOST = 96;

/**
 * What shows the way down a track: bamboo poles with a flag in the track's colour along both sides,
 * two lit masts at the start and a lit frame at the finish, seen from far off. Thin poles that give way: nobody
 * runs into them. The masts stand firm (the finish's beam lets through whoever flies over the line). Four draw calls, laid out once per track from its own plan.
 */
export class TrackMarks implements SolidSource {
  readonly solids: Solid[] = [];
  readonly boundX = 0;
  readonly boundZ = 0;
  readonly boundR = Infinity;
  readonly group = new THREE.Group();
  private readonly poles: THREE.InstancedMesh;
  private readonly flags: THREE.InstancedMesh;
  private readonly frames: THREE.InstancedMesh;
  private readonly cloth = new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide });
  private readonly light = new THREE.MeshBasicMaterial({ toneMapped: false });
  private readonly base = new THREE.Vector3();
  /** All lines of light of the track in one mesh. */
  private readonly lines = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide }));
  private shown: Track | null = null;

  constructor(private readonly spline: SlopeSpline, private readonly snow: { over(t: Track, s: number, l: number): number }) {
    const pole = new THREE.CylinderGeometry(0.03, 0.04, 2.6, 5).translate(0, 0.9, 0);
    const flag = new THREE.PlaneGeometry(0.75, 0.5).translate(0.4, 1.9, 0);
    this.poles = new THREE.InstancedMesh(pole, new THREE.MeshStandardMaterial({ color: 0xb98d52, roughness: 0.8 }), MOST);
    this.flags = new THREE.InstancedMesh(flag, this.cloth, MOST);
    this.frames = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this.light, 6);
    for (const m of [this.poles, this.flags, this.frames]) { m.frustumCulled = false; this.group.add(m); }
    this.lines.frustumCulled = false;
    this.group.add(this.lines);
    this.group.visible = false;
  }

  /** The marks of track t (null: none). */
  show(t: Track | null): void {
    if (t === this.shown) return;
    this.shown = t;
    this.solids.length = 0;
    this.group.visible = t !== null;
    if (!t) return;
    const color = new THREE.Color().setHSL(t.def.hue / 360, 0.95, 0.55);
    this.cloth.color.copy(color);
    this.cloth.emissive.copy(color).multiplyScalar(0.35);
    this.light.color.copy(color).multiplyScalar(1.6);
    const at = new Float64Array(2), m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    const spot = (s: number, side: number, out: number): THREE.Vector3 => {
      const i = Math.round(s - t.from), l = t.centre + t.mid[i]! + side * (t.half[i]! + (t.pipe[i]! > 0.5 ? pipeLip(side < 0 ? t.left[i]! : t.right[i]!) : 0) + out);
      this.spline.toWorldXZ(s, l, at);
      return p.set(at[0]!, this.spline.y(s) + this.snow.over(t, s, l), at[1]!).sub(this.base);
    };
    const across = -this.spline.heading(t.start, t.centre); // (a face looks its own way)
    this.base.set(0, 0, 0);
    this.base.copy(spot(t.start, 0, 0));
    let n = 0;
    for (let s = t.start + 20; s < t.finish - 10 && n < MOST; s += EVERY) if (!t.tunnels.some((q) => s > q.sa - 2 && s < q.sb + 2)) for (const side of [-1, 1]) {
      // (a little out of true, as pushed in by hand)
      q.setFromEuler(new THREE.Euler(0.06 * Math.sin(s * 1.7), across + 0.5 * Math.sin(s * 0.9 + side), 0.08 * Math.sin(s * 2.3 + side)));
      m.compose(spot(s, side, BESIDE), q, one);
      this.poles.setMatrixAt(n, m);
      this.flags.setMatrixAt(n, m);
      n++;
    }
    this.poles.count = this.flags.count = n;
    let k = 0;
    const size = new THREE.Vector3();
    for (const [s, h, thick] of [[t.start, FRAME.start, 0.2], [t.finish, FRAME.finish, 0.5]] as const) {
      const a = spot(s, -1, BESIDE).clone(), b = spot(s, 1, BESIDE).clone(), top = Math.max(a.y, b.y) + h;
      q.setFromEuler(new THREE.Euler(0, across, 0));
      for (const e of [a, b]) this.solids.push({ x: e.x + this.base.x, z: e.z + this.base.z, yaw: across, hw: thick / 2, hd: thick / 2, y0: e.y + this.base.y - 1, y1: top + this.base.y });
      for (const e of [a, b]) this.frames.setMatrixAt(k++, m.compose(p.set(e.x, (e.y - 1 + top) / 2, e.z), q, size.set(thick, top - e.y + 1, thick)));
      // (nothing across the start: it would hang in the face of whoever drops in under it)
      if (s === t.finish) this.frames.setMatrixAt(k++, m.compose(p.set((a.x + b.x) / 2, top, (a.z + b.z) / 2), q, size.set(Math.hypot(b.x - a.x, b.z - a.z) + thick, thick * 2.4, thick)));
    }
    this.frames.count = k;
    this.strips(t);
    for (const i of [this.poles, this.flags, this.frames]) i.instanceMatrix.needsUpdate = true;
  }

  /** Flat bands of light, 12 cm wide, two metres a piece. */
  private strips(t: Track): void {
    const pos: number[] = [], col: number[] = [], idx: number[] = [], at = new Float64Array(2), c = new THREE.Color();
    for (const g of t.glows) {
      c.setHSL(g.hue / 360, 1, 0.6).multiplyScalar(1.8);
      for (const side of g.dl === 'rims' ? [-1, 1] : [0]) for (let s = g.s0; s <= g.s1; s += 2) {
        const i = Math.max(0, Math.min(t.count - 1, Math.round(s - t.from))), wall = side < 0 ? t.left[i]! : t.right[i]!;
        const dl = g.dl === 'rims' ? side * (t.half[i]! + (t.pipe[i]! > 0.5 ? pipeLip(wall) + 0.4 : wall * 1.7)) : g.dl;
        const n = pos.length / 3;
        for (const e of [-0.06, 0.06]) {
          const l = t.centre + t.mid[i]! + dl + e;
          this.spline.toWorldXZ(s, l, at);
          pos.push(at[0]! - this.base.x, this.spline.y(s) + this.snow.over(t, s, l) + (Math.max(t.pack[i]!, t.ice[i]!) > 0.5 ? 0.3 : 0.7) + g.h - this.base.y, at[1]! - this.base.z);
          col.push(c.r, c.g, c.b);
        }
        if (s > g.s0) idx.push(n - 2, n - 1, n, n, n - 1, n + 1);
      }
    }
    const geo = this.lines.geometry;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    this.lines.visible = idx.length > 0;
  }

  /** Once a frame: the marks stay where they are in the world. */
  update(origin: THREE.Vector3): void { if (this.shown) this.group.position.copy(this.base).sub(origin); }
}

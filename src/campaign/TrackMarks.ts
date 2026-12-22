import * as THREE from 'three';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { Track } from './TrackBuilder';

/** Metres between two pairs of poles down the track, and how far outside the floor they stand. */
const EVERY = 55, BESIDE = 1.2;
/** Height of the start and finish frames, metres. */
const FRAME = { start: 5.5, finish: 8 };
const MOST = 96;

/**
 * What shows the way down a track: bamboo poles with a flag in the track's colour along both sides,
 * two lit masts at the start and a lit frame at the finish, seen from far off. Thin poles that give way: nobody
 * runs into them. Three draw calls, laid out once per track from its own plan.
 */
export class TrackMarks {
  readonly group = new THREE.Group();
  private readonly poles: THREE.InstancedMesh;
  private readonly flags: THREE.InstancedMesh;
  private readonly frames: THREE.InstancedMesh;
  private readonly cloth = new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide });
  private readonly light = new THREE.MeshBasicMaterial({ toneMapped: false });
  private readonly base = new THREE.Vector3();
  private shown: Track | null = null;

  constructor(private readonly spline: SlopeSpline, private readonly snow: { over(t: Track, s: number, l: number): number }) {
    const pole = new THREE.CylinderGeometry(0.03, 0.04, 2.6, 5).translate(0, 0.9, 0);
    const flag = new THREE.PlaneGeometry(0.75, 0.5).translate(0.4, 1.9, 0);
    this.poles = new THREE.InstancedMesh(pole, new THREE.MeshStandardMaterial({ color: 0xb98d52, roughness: 0.8 }), MOST);
    this.flags = new THREE.InstancedMesh(flag, this.cloth, MOST);
    this.frames = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this.light, 6);
    for (const m of [this.poles, this.flags, this.frames]) { m.frustumCulled = false; this.group.add(m); }
    this.group.visible = false;
  }

  /** The marks of track t (null: none). */
  show(t: Track | null): void {
    if (t === this.shown) return;
    this.shown = t;
    this.group.visible = t !== null;
    if (!t) return;
    const color = new THREE.Color().setHSL(t.def.hue / 360, 0.95, 0.55);
    this.cloth.color.copy(color);
    this.cloth.emissive.copy(color).multiplyScalar(0.35);
    this.light.color.copy(color).multiplyScalar(1.6);
    const at = new Float64Array(2), m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    const spot = (s: number, side: number, out: number): THREE.Vector3 => {
      const i = Math.round(s - t.from), l = t.centre + t.mid[i]! + side * (t.half[i]! + out);
      this.spline.toWorldXZ(s, l, at);
      return p.set(at[0]!, this.spline.y(s) + this.snow.over(t, s, l), at[1]!).sub(this.base);
    };
    const across = -this.spline.heading(t.start, t.centre); // (a face looks its own way)
    this.base.set(0, 0, 0);
    this.base.copy(spot(t.start, 0, 0));
    let n = 0;
    for (let s = t.start + 20; s < t.finish - 10 && n < MOST; s += EVERY) for (const side of [-1, 1]) {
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
      for (const e of [a, b]) this.frames.setMatrixAt(k++, m.compose(p.set(e.x, (e.y - 1 + top) / 2, e.z), q, size.set(thick, top - e.y + 1, thick)));
      // (nothing across the start: it would hang in the face of whoever drops in under it)
      if (s === t.finish) this.frames.setMatrixAt(k++, m.compose(p.set((a.x + b.x) / 2, top, (a.z + b.z) / 2), q, size.set(Math.hypot(b.x - a.x, b.z - a.z) + thick, thick * 2.4, thick)));
    }
    this.frames.count = k;
    for (const i of [this.poles, this.flags, this.frames]) i.instanceMatrix.needsUpdate = true;
  }

  /** Once a frame: the marks stay where they are in the world. */
  update(origin: THREE.Vector3): void { if (this.shown) this.group.position.copy(this.base).sub(origin); }
}

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { GuardRails, GuardStretch } from '../progress/GuardRails';
import { GUARD_HEIGHT } from '../progress/GuardRails';
import { paint } from './Models';

/** Guardrail stretches drawn at once (one mesh each). */
export const GUARDS_IN_VIEW = 4;
const STEEL = 0x9aa3ab, STEEL_DARK = 0x5c636b, SNOW = 0xf2f5fa;

interface Slot { mesh: THREE.Mesh; key: number }

/**
 * The pass roads' guardrails: a galvanised W-beam on square posts every 2 m, a crust of snow on
 * top, one merged mesh per stretch in a small pool. Built only when a new stretch comes into range.
 */
export class GuardRailView {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];
  private readonly found: GuardStretch[] = [];
  private readonly origin = new THREE.Vector3();
  private atS = NaN;
  private atL = NaN;
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(private readonly guard: GuardRails, private readonly detail: boolean) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.35 });
    for (let i = 0; i < GUARDS_IN_VIEW; i++) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
      mesh.castShadow = detail;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.group.add(mesh);
      this.slots.push({ mesh, key: NaN });
    }
  }

  /** Nearest stretch first: how far its nearer end is from the rider across the face. */
  private readonly byNear = (a: GuardStretch, b: GuardStretch): number => this.off(a) - this.off(b);
  private off(g: GuardStretch): number { return Math.max(0, g.l0 - this.atL, this.atL - g.l1); }

  private keyOf(g: GuardStretch): number { return g.road * 65536 + g.index; }

  update(riderS: number, riderL: number, origin: THREE.Vector3): void {
    if (!this.origin.equals(origin)) {
      for (const s of this.slots) s.mesh.position.add(this.origin).sub(origin);
      this.origin.copy(origin);
    }
    if (Math.abs(riderS - this.atS) < 4 && Math.abs(riderL - this.atL) < 4) return;
    this.atS = riderS;
    this.atL = riderL;
    // Only in reach of a road: the nearest stretches along it.
    // (wide: a road runs across the face, and its rails are seen from far along it)
    const list = this.guard.stretchesNear(riderS, riderL, 320, this.found);
    list.sort(this.byNear);
    if (list.length > GUARDS_IN_VIEW) list.length = GUARDS_IN_VIEW;
    for (const s of this.slots) if (!Number.isNaN(s.key) && !list.some((g) => this.keyOf(g) === s.key)) { s.key = NaN; s.mesh.visible = false; }
    for (const g of list) {
      const k = this.keyOf(g);
      if (this.slots.some((s) => s.key === k)) continue;
      const slot = this.slots.find((s) => Number.isNaN(s.key));
      if (!slot) break;
      slot.mesh.geometry.dispose();
      slot.mesh.geometry = this.build(g);
      slot.mesh.position.set(0, 0, 0);
      slot.mesh.visible = true;
      slot.key = k;
      break; // one a look is plenty
    }
    if (this.guard.pending || list.some((g) => !this.slots.some((s) => s.key === this.keyOf(g)))) this.atS = NaN; // more to build next frame
  }

  private slab(c: THREE.Vector3, w: number, h: number, l: number, dir: THREE.Vector3, hex: number): THREE.BufferGeometry {
    const g = new THREE.BoxGeometry(w, h, l);
    const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), dir, this.up);
    g.applyMatrix4(m.setPosition(c));
    return paint(g, hex);
  }

  private build(g: GuardStretch): THREE.BufferGeometry {
    const o = this.origin, parts: THREE.BufferGeometry[] = [];
    for (let j = 0; j < g.rails.length; j++) {
      const r = g.rails[j]!;
      const a = r.a.clone().sub(o), b = r.b.clone().sub(o), mid = a.clone().add(b).multiplyScalar(0.5);
      const flat = new THREE.Vector3(r.dir.x, 0, r.dir.z).normalize();
      // The W-beam: a deep steel band hung just under the top, its rolled edge on top.
      parts.push(this.slab(mid.clone().setY(mid.y - 0.2), 0.06, 0.32, r.length + 0.04, r.dir, STEEL));
      parts.push(this.slab(mid.clone().setY(mid.y - 0.03), 0.1, 0.06, r.length + 0.04, r.dir, STEEL));
      parts.push(this.slab(mid.clone().setY(mid.y + 0.02), 0.12, 0.05, r.length, r.dir, SNOW));
      // Posts every 2 m behind the beam (on the downhill side), down into the snow.
      const across = new THREE.Vector3(-flat.z, 0, flat.x);
      const posts = Math.max(1, Math.round(r.length / 2));
      for (let p = 0; p < posts + (j === g.rails.length - 1 ? 1 : 0); p++) {
        const t = p / posts, at = a.clone().lerp(b, t).addScaledVector(across, 0.1);
        const h = GUARD_HEIGHT + 0.35;
        parts.push(this.slab(at.setY(at.y - h / 2), 0.1, h, 0.1, flat, STEEL_DARK));
      }
    }
    if (!this.detail) for (const p of parts) p.deleteAttribute('uv');
    const geo = mergeGeometries(parts)!;
    geo.computeVertexNormals();
    return geo;
  }
}

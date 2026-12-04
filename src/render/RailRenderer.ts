import * as THREE from 'three';
import type { Rail } from '../physics/Rails';
import type { Feature, FeaturePlacer } from '../terrain/FeaturePlacer';

interface Slot {
  group: THREE.Group;
  top: THREE.Mesh;
  legA: THREE.Mesh;
  legB: THREE.Mesh;
  id: number;
}

/**
 * Pooled meshes for rails and boxes ahead of the rider. Each slot is re-posed (not rebuilt) when a
 * new feature comes into range, so streaming costs no allocations or GPU uploads.
 */
export class RailRenderer {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];
  private readonly scratch: Feature[] = [];
  private readonly origin = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly mid = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly zAxis = new THREE.Vector3(0, 0, 1);
  private readonly live = new Set<number>();

  constructor(private readonly features: FeaturePlacer, count = 10) {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 12).rotateX(Math.PI / 2);
    const steel = new THREE.MeshStandardMaterial({ color: 0xc8d2dc, metalness: 0.9, roughness: 0.25 });
    const boxTop = new THREE.MeshStandardMaterial({ color: 0x2b2f38, roughness: 0.5, metalness: 0.2, emissive: 0x0a3a44, emissiveIntensity: 0.4 });
    const leg = new THREE.MeshStandardMaterial({ color: 0x3a3f48, roughness: 0.7 });
    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      const top = new THREE.Mesh(box, boxTop);
      top.userData['cyl'] = cyl;
      top.userData['box'] = box;
      top.userData['steel'] = steel;
      top.userData['boxTop'] = boxTop;
      const legA = new THREE.Mesh(box, leg);
      const legB = new THREE.Mesh(box, leg);
      for (const m of [top, legA, legB]) { m.castShadow = true; g.add(m); }
      g.visible = false;
      this.group.add(g);
      this.slots.push({ group: g, top, legA, legB, id: -1 });
    }
  }

  setOrigin(o: THREE.Vector3): void {
    this.origin.copy(o);
    for (const s of this.slots) s.id = -1;
  }

  update(riderS: number, riderL = 0): void {
    const live = this.live;
    live.clear();
    const list = this.features.featuresIn(riderS - 40, riderS + 350, this.scratch, riderL - 250, riderL + 250);
    for (const f of list) if (f.kind === 'box' || f.kind === 'rail') live.add(f.id);
    for (const s of this.slots) if (s.id >= 0 && !live.has(s.id)) { s.id = -1; s.group.visible = false; }
    for (const f of list) {
      if (f.kind !== 'box' && f.kind !== 'rail') continue;
      if (this.slots.some((s) => s.id === f.id)) continue;
      const slot = this.slots.find((s) => s.id === -1);
      const rail = this.features.railFor(f);
      if (!slot || !rail) break;
      this.pose(slot, rail);
      slot.id = f.id;
    }
  }

  private pose(slot: Slot, r: Rail): void {
    const isBox = r.kind === 'box';
    const top = slot.top;
    top.geometry = isBox ? (top.userData['box'] as THREE.BufferGeometry) : (top.userData['cyl'] as THREE.BufferGeometry);
    top.material = isBox ? (top.userData['boxTop'] as THREE.Material) : (top.userData['steel'] as THREE.Material);
    const thick = isBox ? 0.22 : 0.06;
    const width = isBox ? 0.5 : 0.06;
    this.mid.addVectors(r.a, r.b).multiplyScalar(0.5).sub(this.origin);
    this.q.setFromUnitVectors(this.zAxis, r.dir);
    top.position.copy(this.mid).y -= thick / 2;
    top.quaternion.copy(this.q);
    top.scale.set(width, thick, r.length);
    // Legs/supports at both ends, down into the snow.
    for (const [leg, end] of [[slot.legA, r.a], [slot.legB, r.b]] as const) {
      const h = 0.9;
      this.tmp.copy(end).sub(this.origin).addScaledVector(r.dir, end === r.a ? 0.4 : -0.4);
      leg.position.set(this.tmp.x, this.tmp.y - thick - h / 2 + 0.05, this.tmp.z);
      leg.quaternion.copy(this.q);
      leg.scale.set(isBox ? 0.45 : 0.08, h, isBox ? 0.3 : 0.08);
    }
    slot.group.visible = true;
  }
}

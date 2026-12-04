import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { FeaturePlacer, ResortProp } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';

/**
 * Ski-resort dressing: low-poly props built once and drawn as instanced batches (one draw call per
 * prop type), so a whole resort costs a handful of calls. Placement comes from the terrain/feature
 * side: call `add(kind, position, yaw)` per prop and `commit()` after a batch of changes.
 *
 * Kinds (all in metres, origin at the base on the snow, +z = "front"):
 * - liftTower: 11 m steel pylon with crossarm and sheave wheels (cables are separate, see `cable`).
 * - pisteMarker: 1.8 m pole, orange-black (piste edge) — `markerColor` sets blue/red/black runs.
 * - fence: 4 m section of orange safety netting on posts.
 * - hut: 6 x 5 m timber hut with a snow-loaded pitched roof.
 */
export type PropKind = 'liftTower' | 'pisteMarker' | 'fence' | 'hut';

function colored(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
  const n = g.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g.index ? g.toNonIndexed() : g;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number, rotZ = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotZ) g.rotateZ(rotZ);
  g.translate(x, y, z);
  return colored(g, hex);
}

function cyl(r: number, h: number, x: number, y: number, z: number, hex: number, seg = 6): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, h, seg);
  g.translate(x, y + h / 2, z);
  return colored(g, hex);
}

function build(kind: PropKind): THREE.BufferGeometry {
  const steel = 0x8a929c, dark = 0x2a2e35, orange = 0xf06a1c, wood = 0x6b4a30, snow = 0xf2f5fa;
  const parts: THREE.BufferGeometry[] = [];
  switch (kind) {
    case 'liftTower':
      parts.push(cyl(0.35, 10.5, 0, 0, 0, steel, 8));
      parts.push(box(1.4, 0.5, 1.4, 0, 0.25, 0, 0x9a9a9a)); // concrete footing
      parts.push(box(6.0, 0.35, 0.35, 0, 10.6, 0, steel)); // crossarm
      for (const x of [-2.6, 2.6]) {
        parts.push(box(1.4, 0.25, 0.25, x, 10.3, 0, dark)); // sheave train
        parts.push(cyl(0.25, 0.12, x - 0.45, 10.1, 0, dark, 8), cyl(0.25, 0.12, x + 0.45, 10.1, 0, dark, 8));
      }
      parts.push(box(0.6, 0.05, 0.5, 0, 11.0, 0, snow)); // snow cap on the arm
      break;
    case 'pisteMarker':
      for (let i = 0; i < 6; i++) parts.push(cyl(0.035, 0.3, 0, i * 0.3, 0, i % 2 ? dark : orange, 5));
      parts.push(box(0.22, 0.22, 0.02, 0, 1.85, 0, orange));
      break;
    case 'fence':
      for (const x of [-2, 0, 2]) parts.push(cyl(0.04, 1.4, x, 0, 0, dark, 5));
      parts.push(box(4.0, 1.1, 0.02, 0, 0.75, 0, orange));
      break;
    case 'hut':
      parts.push(box(6, 3, 5, 0, 1.5, 0, wood));
      parts.push(box(1.1, 2.0, 0.08, 0, 1.0, 2.52, 0x3a2a1c)); // door
      for (const x of [-1.9, 1.9]) parts.push(box(1.0, 0.8, 0.06, x, 1.9, 2.52, 0xffcc88)); // warm windows
      for (const s of [-1, 1]) {
        parts.push(box(3.6, 0.2, 5.8, s * 1.55, 3.95, 0, 0x4a3326, s * -0.55)); // roof planes
        parts.push(box(3.6, 0.35, 5.9, s * 1.6, 4.2, 0, snow, s * -0.55)); // snow load
      }
      parts.push(box(0.5, 1.2, 0.5, 1.8, 4.6, -1.2, 0x7a7a7a)); // chimney
      break;
  }
  const g = mergeGeometries(parts)!;
  g.computeVertexNormals();
  return g;
}

export class ResortProps {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<PropKind, THREE.InstancedMesh>();
  private readonly cables: THREE.LineSegments;
  private readonly cablePts: number[] = [];
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly one = new THREE.Vector3(1, 1, 1);

  constructor(cap: Partial<Record<PropKind, number>> = {}, shadows = true) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.1 });
    const caps: Record<PropKind, number> = { liftTower: 40, pisteMarker: 400, fence: 120, hut: 8, ...cap };
    for (const kind of Object.keys(caps) as PropKind[]) {
      const m = new THREE.InstancedMesh(build(kind), mat, caps[kind]);
      m.count = 0;
      m.castShadow = shadows && kind !== 'pisteMarker';
      m.receiveShadow = true;
      m.frustumCulled = false;
      this.meshes.set(kind, m);
      this.group.add(m);
    }
    this.cables = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x1c1f24 }));
    this.cables.frustumCulled = false;
    this.group.add(this.cables);
  }

  clear(): void {
    for (const m of this.meshes.values()) m.count = 0;
    this.cablePts.length = 0;
  }

  add(kind: PropKind, position: THREE.Vector3, yaw = 0): boolean {
    const m = this.meshes.get(kind)!;
    if (m.count >= m.instanceMatrix.count) return false;
    this.q.setFromAxisAngle(this.up, yaw);
    m.setMatrixAt(m.count++, this.m4.compose(position, this.q, this.one));
    return true;
  }

  /** A sagging haul rope between two tower sheave points (both lines: up and down track). */
  cable(a: THREE.Vector3, b: THREE.Vector3, sag = 1.2, segments = 10): void {
    for (const off of [-2.6, 2.6]) {
      const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1;
      const ox = (-dz / len) * off, oz = (dx / len) * off;
      for (let i = 0; i < segments; i++) {
        for (const t of [i / segments, (i + 1) / segments]) {
          this.cablePts.push(a.x + dx * t + ox, a.y + (b.y - a.y) * t + 10.2 - sag * 4 * t * (1 - t), a.z + dz * t + oz);
        }
      }
    }
  }

  private streamKey = '';
  private readonly w = new Float64Array(2);
  private readonly p = new THREE.Vector3();

  /**
   * Keep the resort around the rider: sections k-1..k+2 of the bands either side, in render space
   * (world - origin). Rebuilds only when the rider's section/band or the origin changes.
   */
  stream(fp: FeaturePlacer, spline: SlopeSpline, terrain: ChunkGenerator, riderS: number, riderL: number, origin: THREE.Vector3): void {
    const k0 = Math.floor(Math.max(0, riderS) / fp.sectionLength), b0 = fp.bandOf(riderL);
    const key = `${k0}|${b0}|${origin.x}|${origin.y}|${origin.z}`;
    if (key === this.streamKey) return;
    this.streamKey = key;
    this.clear();
    const towers = new Map<number, { seq: number; pos: THREE.Vector3 }[]>();
    for (let k = Math.max(0, k0 - 1); k <= k0 + 2; k++) {
      for (let b = b0 - 1; b <= b0 + 1; b++) {
        for (const r of fp.resort(k, b) as ResortProp[]) {
          spline.toWorldXZ(r.s, r.l, this.w);
          this.p.set(this.w[0]! - origin.x, terrain.heightLocal(r.s, r.l) - origin.y, this.w[1]! - origin.z);
          this.add(r.kind, this.p, Math.PI - spline.heading(r.s) + r.yaw);
          if (r.kind === 'liftTower') {
            let list = towers.get(r.lift);
            if (!list) towers.set(r.lift, (list = []));
            list.push({ seq: r.seq, pos: this.p.clone() });
          }
        }
      }
    }
    for (const list of towers.values()) {
      list.sort((a, c) => a.seq - c.seq);
      for (let i = 1; i < list.length; i++) {
        if (list[i]!.seq === list[i - 1]!.seq + 1) this.cable(list[i - 1]!.pos, list[i]!.pos);
      }
    }
    this.commit();
  }

  commit(): void {
    for (const m of this.meshes.values()) m.instanceMatrix.needsUpdate = true;
    this.cables.geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.cablePts, 3));
  }
}

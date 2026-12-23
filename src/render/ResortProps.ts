import * as THREE from 'three';
import { chairGeometry, fenceGeometry, hutGeometry, liftTowerGeometry, pisteMarkerGeometry } from './Models';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { FeaturePlacer, ResortProp } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { addSnowCap } from './SnowCap';
import { signGeometry, signMaterial, type SignKind } from './Signage';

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
export type PropKind = 'liftTower' | 'pisteMarker' | 'fence' | 'hut' | SignKind;

const SIGNS: ReadonlySet<string> = new Set(['signBlue', 'signRed', 'signBlack', 'trailMap', 'freerideGate']);

function build(kind: PropKind | 'chair'): THREE.BufferGeometry {
  switch (kind) {
    case 'liftTower': return liftTowerGeometry();
    case 'pisteMarker': return pisteMarkerGeometry();
    case 'fence': return fenceGeometry();
    case 'hut': return hutGeometry();
    case 'chair': return chairGeometry();
    default: return signGeometry(kind);
  }
}

/**
 * Map a placement record to a prop kind. Run signs come as kind 'routeSign' with a `grade` of
 * 'blue' | 'red' | 'black'; everything else uses its kind as-is.
 */
function propKind(r: ResortProp): PropKind {
  const rec = r as unknown as { kind: string; grade?: string };
  if (rec.kind === 'routeSign') return rec.grade === 'black' ? 'signBlack' : rec.grade === 'red' ? 'signRed' : 'signBlue';
  return rec.kind as PropKind;
}

export class ResortProps {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<PropKind | 'chair', THREE.InstancedMesh>();
  private readonly cables: THREE.LineSegments;
  private readonly cablePts: number[] = [];
  private readonly chairPos = new THREE.Vector3();
  /** Chair spacing along the rope, m (Quest hangs half as many). */
  private readonly chairGap: number;
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly one = new THREE.Vector3(1, 1, 1);

  constructor(cap: Partial<Record<PropKind, number>> = {}, shadows = true) {
    this.chairGap = shadows ? 14 : 28;
    const mat = addSnowCap(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.05 }), 0.55, 'prop');
    const signMat = signMaterial();
    const caps: Record<PropKind | 'chair', number> = {
      liftTower: 40, pisteMarker: 400, fence: 120, hut: 8, chair: 400,
      signBlue: 60, signRed: 60, signBlack: 60, trailMap: 12, freerideGate: 16, ...cap,
    };
    for (const kind of Object.keys(caps) as (PropKind | 'chair')[]) {
      const m = new THREE.InstancedMesh(build(kind), SIGNS.has(kind) ? signMat : mat, caps[kind]);
      m.count = 0;
      m.visible = false; // (an empty instanced mesh is still drawn: three.js has no instances to cull it by)
      m.castShadow = shadows && kind !== 'pisteMarker';
      m.receiveShadow = true;
      m.frustumCulled = false;
      this.meshes.set(kind, m);
      this.group.add(m);
    }
    this.cables = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x14171b }));
    this.cables.frustumCulled = false;
    this.group.add(this.cables);
  }

  clear(): void {
    for (const m of this.meshes.values()) { m.count = 0; m.visible = false; }
    this.cablePts.length = 0;
  }

  add(kind: PropKind | 'chair', position: THREE.Vector3, yaw = 0): boolean {
    const m = this.meshes.get(kind);
    if (!m) return false;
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
      // Chairs hang every ~14 m, facing down the line on one side and up it on the other.
      const yaw = Math.atan2(dx, dz) + (off > 0 ? Math.PI : 0);
      for (let t = 0.1; t < 0.95; t += this.chairGap / len) {
        this.chairPos.set(a.x + dx * t + ox, a.y + (b.y - a.y) * t + 9.85 - sag * 4 * t * (1 - t), a.z + dz * t + oz);
        this.add('chair', this.chairPos, yaw);
      }
    }
  }

  private readonly streamKey = [NaN, NaN, NaN, NaN, NaN];
  private readonly w = new Float64Array(2);
  private readonly p = new THREE.Vector3();

  /**
   * Keep the resort around the rider: sections k-1..k+2 of the bands either side, in render space
   * (world - origin). Rebuilds only when the rider's section/band or the origin changes.
   */
  stream(fp: FeaturePlacer, spline: SlopeSpline, terrain: ChunkGenerator, riderS: number, riderL: number, origin: THREE.Vector3): void {
    const k0 = Math.floor(Math.max(0, riderS) / fp.sectionLength), b0 = fp.bandOf(riderL);
    const sk = this.streamKey;
    if (sk[0] === k0 && sk[1] === b0 && sk[2] === origin.x && sk[3] === origin.y && sk[4] === origin.z) return;
    sk[0] = k0; sk[1] = b0; sk[2] = origin.x; sk[3] = origin.y; sk[4] = origin.z;
    this.clear();
    const towers = new Map<number, { seq: number; pos: THREE.Vector3 }[]>();
    // Quest keeps only the rider's band and the next section ahead.
    const wide = this.chairGap < 20;
    for (let k = Math.max(0, wide ? k0 - 1 : k0); k <= k0 + (wide ? 2 : 1); k++) {
      for (let b = wide ? b0 - 1 : b0; b <= (wide ? b0 + 1 : b0); b++) {
        for (const r of fp.resort(k, b) as ResortProp[]) {
          spline.toWorldXZ(r.s, r.l, this.w);
          this.p.set(this.w[0]! - origin.x, terrain.heightLocal(r.s, r.l) - origin.y, this.w[1]! - origin.z);
          this.add(propKind(r), this.p, Math.PI - spline.heading(r.s, r.l) + r.yaw);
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
    for (const m of this.meshes.values()) { m.instanceMatrix.needsUpdate = true; m.visible = m.count > 0; }
    this.cables.geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.cablePts, 3));
    this.cables.visible = this.cablePts.length > 0;
  }
}

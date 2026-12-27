import * as THREE from 'three';
import { boneNumbers } from './BoneNumbers';
import { castSimply } from './ShadowShape';

interface Source {
  mesh: THREE.Mesh;
  /** First vertex of this source in the batch. */
  base: number;
  count: number;
}

/**
 * Collapses many meshes under one root into a single draw: one vertex-coloured geometry (each
 * source keeps its material's colour), rebuilt on the CPU by `update()` from the sources' current
 * transforms and vertices. The sources stay in the scene graph for posing but are not drawn.
 * Used for the rider (cloth lofts + head kit + mitts) and the board hardware: tens of draw calls,
 * plus their shadow passes, become one (Quest budget).
 *
 * `rigid`: none of the parts changes shape. The vertices are then sent to the graphics card once and
 * each child of the root moves its own share of them like a bone, so nothing is uploaded per frame.
 */
export class MeshBatch {
  readonly mesh: THREE.Mesh;
  private readonly sources: Source[] = [];
  private readonly pos: Float32Array;
  private readonly nrm: Float32Array;
  private readonly rootInv = new THREE.Matrix4();
  private readonly m = new THREE.Matrix4();
  private readonly nm = new THREE.Matrix3();

  constructor(private readonly root: THREE.Object3D, meshes: THREE.Mesh[], material: THREE.Material, private readonly rigid = false) {
    let total = 0, indices = 0;
    for (const mesh of meshes) {
      const g = mesh.geometry as THREE.BufferGeometry;
      const count = g.getAttribute('position').count;
      this.sources.push({ mesh, base: total, count });
      total += count;
      indices += g.index ? g.index.count : count;
    }
    this.pos = new Float32Array(total * 3);
    this.nrm = new Float32Array(total * 3);
    const uv = new Float32Array(total * 2);
    const col = new Float32Array(total * 3);
    const index = new Uint32Array(indices);
    let ii = 0;
    for (const s of this.sources) {
      const g = s.mesh.geometry as THREE.BufferGeometry;
      const c = ((s.mesh.material as THREE.MeshStandardMaterial).color ?? new THREE.Color(1, 1, 1));
      const gc = g.getAttribute('color'); // optional baked shade, multiplied into the part colour
      for (let v = 0; v < s.count; v++) {
        if (gc) col.set([c.r * gc.getX(v), c.g * gc.getY(v), c.b * gc.getZ(v)], (s.base + v) * 3);
        else col.set([c.r, c.g, c.b], (s.base + v) * 3);
      }
      const guv = g.getAttribute('uv');
      if (guv) for (let v = 0; v < s.count; v++) { uv[(s.base + v) * 2] = guv.getX(v); uv[(s.base + v) * 2 + 1] = guv.getY(v); }
      if (g.index) for (let k = 0; k < g.index.count; k++) index[ii++] = g.index.getX(k) + s.base;
      else for (let k = 0; k < s.count; k++) index[ii++] = k + s.base;
      s.mesh.visible = false;
    }
    const geo = new THREE.BufferGeometry();
    const usage = rigid ? THREE.StaticDrawUsage : THREE.DynamicDrawUsage;
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(usage));
    geo.setAttribute('normal', new THREE.BufferAttribute(this.nrm, 3).setUsage(usage));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    this.mesh = rigid ? this.bindParts(geo, material) : new THREE.Mesh(geo, material);
    if (!rigid) castSimply(this.mesh);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.userData['batch'] = this;
    root.add(this.mesh);
  }

  /** Bake every source into the frame of the root's child it hangs under, and bind it to that child. */
  private bindParts(geo: THREE.BufferGeometry, material: THREE.Material): THREE.SkinnedMesh {
    this.root.updateMatrixWorld(true);
    const parts: THREE.Object3D[] = [];
    const skinIndex = new Uint16Array(this.pos.length / 3 * 4), skinWeight = new Float32Array(skinIndex.length), partOf = new Uint16Array(this.pos.length / 3);
    for (const s of this.sources) {
      let part: THREE.Object3D = s.mesh;
      while (part.parent && part.parent !== this.root) part = part.parent;
      let i = parts.indexOf(part);
      if (i < 0) i = parts.push(part) - 1;
      this.bake(s, this.rootInv.copy(part.matrixWorld).invert());
      for (let v = s.base; v < s.base + s.count; v++) { skinIndex[v * 4] = partOf[v] = i; skinWeight[v * 4] = 1; }
    }
    geo.setAttribute('skinIndex', boneNumbers(skinIndex));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
    const mesh = new THREE.SkinnedMesh(geo, material);
    castSimply(mesh, undefined, undefined, partOf);
    // A skeleton only reads its bones' world matrices: the parts themselves can be the bones.
    mesh.bind(new THREE.Skeleton(parts as THREE.Bone[], parts.map(() => new THREE.Matrix4())), new THREE.Matrix4());
    return mesh;
  }

  /** The material vertex v came from. */
  materialAt(v: number): THREE.Material {
    let i = this.sources.length - 1;
    while (i > 0 && this.sources[i]!.base > v) i--;
    return this.sources[i]!.mesh.material as THREE.Material;
  }

  /** Rebake every source's vertices into the batch (call after posing). */
  update(): void {
    if (this.rigid) return; // the renderer reads the parts' matrices itself
    this.root.updateMatrixWorld(true);
    this.rootInv.copy(this.root.matrixWorld).invert();
    for (const s of this.sources) this.bake(s, this.rootInv);
    this.mesh.geometry.attributes.position!.needsUpdate = true;
    this.mesh.geometry.attributes.normal!.needsUpdate = true;
  }

  /** Write one source's vertices into the batch, in the frame `inv` leads to. */
  private bake(s: Source, inv: THREE.Matrix4): void {
    const { pos, nrm } = this;
    const g = s.mesh.geometry as THREE.BufferGeometry;
    const p = g.getAttribute('position').array as ArrayLike<number>;
    const n = g.getAttribute('normal').array as ArrayLike<number>;
    const e = this.m.multiplyMatrices(inv, s.mesh.matrixWorld).elements;
    const ne = this.nm.getNormalMatrix(this.m).elements;
    for (let v = 0; v < s.count; v++) {
      const i = v * 3, o = (s.base + v) * 3;
      const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!;
      pos[o] = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!;
      pos[o + 1] = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!;
      pos[o + 2] = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!;
      const a = n[i]!, b = n[i + 1]!, c = n[i + 2]!;
      let nx = ne[0]! * a + ne[3]! * b + ne[6]! * c;
      let ny = ne[1]! * a + ne[4]! * b + ne[7]! * c;
      let nz = ne[2]! * a + ne[5]! * b + ne[8]! * c;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= l; ny /= l; nz /= l;
      nrm[o] = nx; nrm[o + 1] = ny; nrm[o + 2] = nz;
    }
  }
}

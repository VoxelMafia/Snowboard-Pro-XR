import * as THREE from 'three';
import { bankFoot, type Deck } from '../living/LiftRails';

/** Pieces along a track, points across it, how wide it is (m) and how far apart the groomer's ridges are. */
const ALONG = 48, ACROSS = [-1, -0.72, 0, 0.72, 1], WIDE = 2.1, RIDGE = 0.11;

/** The groomer's ridges: light and shade across the track, gone by themselves far off (mip levels). */
function corduroy(): THREE.DataTexture {
  const n = 64, px = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) { const k = 0.5 + 0.5 * Math.sin((i / n) * Math.PI * 2), v = 212 + 43 * k; px.set([v - 7, v - 2, Math.min(255, v + 5), 255], i * 4); }
  const t = new THREE.DataTexture(px, n, 1);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

/** Groomed tracks between the lifts and the run, laid on the snow, melting into it at their sides and ends. */
export class SnowTrack {
  readonly mesh: THREE.Mesh;
  private readonly pos: Float64Array;

  constructor(count: number) {
    const row = ACROSS.length, n = count * (ALONG + 1) * row, uv = new Float32Array(n * 2), col = new Float32Array(n * 4), index: number[] = [];
    this.pos = new Float64Array(n * 3);
    for (let t = 0, i = 0; t < count; t++) for (let k = 0; k <= ALONG; k++) for (let a = 0; a < row; a++, i++) {
      uv[i * 2] = (ACROSS[a]! * WIDE) / RIDGE; uv[i * 2 + 1] = k;
      col.fill(1, i * 4, i * 4 + 3); col[i * 4 + 3] = (Math.abs(ACROSS[a]!) === 1 ? 0 : 1) * Math.min(1, k / 3, (ALONG - k) / 12);
      if (k < ALONG && a + 1 < row) index.push(i, i + row, i + 1, i + 1, i + row, i + row + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); // (filled as it is laid, but there from the start: without one its shader, made ahead, is another)
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 4)); g.setIndex(index);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
    this.mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: corduroy(), vertexColors: true, roughness: 0.92, side: THREE.DoubleSide, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    this.mesh.receiveShadow = true;
  }

  /** Track `t` from (x0, z0) to (x1, z1), world. */
  lay(t: number, x0: number, z0: number, x1: number, z1: number, height: (x: number, z: number) => number): void {
    const dx = x1 - x0, dz = z1 - z0, d = Math.hypot(dx, dz) || 1, wx = (-dz / d) * WIDE, wz = (dx / d) * WIDE;
    let o = t * (ALONG + 1) * ACROSS.length * 3;
    for (let k = 0; k <= ALONG; k++) for (const a of ACROSS) {
      const x = x0 + (dx * k) / ALONG + wx * a, z = z0 + (dz * k) / ALONG + wz * a;
      this.pos[o++] = x; this.pos[o++] = height(x, z) + 0.05; this.pos[o++] = z;
    }
  }

  /** All laid: drawn from `base`; `mid` and `reach` hold all of it. */
  done(base: THREE.Vector3, mid: THREE.Vector3, reach: number): void {
    settle(this.mesh, this.pos, base, mid, reach);
  }
}

/** Pieces along a ramp and points across it. */
const STEPS = 12, BED = [-1, -0.5, 0, 0.5, 1], ROW = BED.length, FLAT = (STEPS + 1) * ROW;
/** Once round a ramp's edge: the point of its bed there and which way out is; at a corner the bank turns in a few steps. */
const RIM: readonly { at: number; u: number; v: number }[] = (() => {
  const out: { at: number; u: number; v: number }[] = [];
  const corner = (at: number, from: number): void => { for (let k = 1; k < 4; k++) { const a = from - (k * Math.PI) / 8; out.push({ at, u: Math.cos(a), v: Math.sin(a) }); } };
  for (let k = 0; k <= STEPS; k++) out.push({ at: k * ROW + ROW - 1, u: 0, v: 1 });
  corner(FLAT - 1, Math.PI / 2);
  for (let a = ROW - 1; a >= 0; a--) out.push({ at: STEPS * ROW + a, u: 1, v: 0 });
  corner(STEPS * ROW, 0);
  for (let k = STEPS; k >= 0; k--) out.push({ at: k * ROW, u: 0, v: -1 });
  corner(0, -Math.PI / 2);
  for (let a = 0; a < ROW; a++) out.push({ at: a, u: -1, v: 0 });
  corner(ROW - 1, -Math.PI);
  return out;
})();
const POINTS = FLAT + 2 * RIM.length;

/** Snow ramps between a lift's deck and the slope (LiftRails.Deck with a tilt): a bed, and banks down to the slope's snow all round it. */
export class SnowRamp {
  readonly mesh: THREE.Mesh;
  private readonly pos: Float64Array;

  constructor(count: number) {
    const n = count * POINTS, index: number[] = [], quad = (a: number, b: number, c: number, d: number): void => { index.push(a, b, c, c, b, d); };
    this.pos = new Float64Array(n * 3);
    for (let i = 0; i < n; i += POINTS) {
      for (let k = 0; k < STEPS; k++) for (let a = 0; a + 1 < ROW; a++) quad(i + k * ROW + a, i + (k + 1) * ROW + a, i + k * ROW + a + 1, i + (k + 1) * ROW + a + 1);
      for (let j = 0; j < RIM.length; j++) {
        const m = (j + 1) % RIM.length, r = i + FLAT, f = r + RIM.length;
        quad(i + RIM[j]!.at, i + RIM[m]!.at, r + j, r + m); quad(r + j, r + m, f + j, f + m);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setIndex(index);
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); // (as above)
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
    this.mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xf1f5fb, roughness: 0.88, side: THREE.DoubleSide }));
    this.mesh.receiveShadow = true;
  }

  /** Ramp `t` over deck `d`, leading away from the terminal along its own +x. It is drawn where it is ridden (DeckGround), a touch lower. */
  lay(t: number, d: Deck, height: (x: number, z: number) => number): void {
    const c = Math.cos(d.yaw), s = Math.sin(d.yaw), fall = d.bank ?? 1;
    const put = (i: number, u: number, y: number, v: number): void => { const o = (t * POINTS + i) * 3; this.pos[o] = d.x + u * c + v * s; this.pos[o + 1] = y - 0.03; this.pos[o + 2] = d.z - u * s + v * c; };
    const along = (i: number): number => (Math.floor(i / ROW) / STEPS) * 2 * d.hw - d.hw, across = (i: number): number => BED[i % ROW]! * d.hd, bed = (u: number): number => d.y + u * (d.tilt ?? 0);
    for (let i = 0; i < FLAT; i++) put(i, along(i), bed(along(i)) + 0.015 * Math.sin(along(i) * 1.9 + (i % ROW) * 1.5), across(i));
    for (let j = 0; j < RIM.length; j++) {
      const r = RIM[j]!, u = along(r.at), v = across(r.at), foot = bankFoot(d, u, v, r.u, r.v, height);
      put(FLAT + j, u + r.u * 0.25, bed(u) - 0.25 * fall, v + r.v * 0.25);
      put(FLAT + RIM.length + j, u + r.u * foot, bed(u) - foot * fall, v + r.v * foot);
    }
  }

  done(base: THREE.Vector3, mid: THREE.Vector3, reach: number): void { settle(this.mesh, this.pos, base, mid, reach); }
}

/** Places (world) into the mesh, drawn from `base`; its normals look up; `mid` and `reach` hold all of it. */
function settle(mesh: THREE.Mesh, pos: Float64Array, base: THREE.Vector3, mid: THREE.Vector3, reach: number): void {
  const g = mesh.geometry, p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, pos[i * 3]! - base.x, pos[i * 3 + 1]! - base.y, pos[i * 3 + 2]! - base.z);
  p.needsUpdate = true;
  g.computeVertexNormals();
  // (the strip is wound either way: snow's normals look up)
  const n = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) if (n.getY(i) < 0) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  n.needsUpdate = true;
  g.boundingSphere!.set(mid, reach);
}

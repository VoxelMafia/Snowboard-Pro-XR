import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * What the player sits on in the calm view: a small round platform with a rail, fixed to their real
 * room. It stays still when they do, which gives the eyes something that agrees with the body, and it
 * hides the snow streaming by right under them, the strongest feeling of speed there is. One draw call.
 */
export class CalmDeck {
  readonly mesh: THREE.Mesh;
  private readonly mat: THREE.MeshBasicMaterial;
  private rail = NaN;

  constructor() {
    this.mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
  }

  /** x, z: where the player sits in the room. eye: height of their eyes over the floor. alone: nothing else is on show (stopped). */
  show(x: number, z: number, eye: number, alone: boolean): void {
    // The rail stays well under the line of sight to the rider (it is about 45 degrees down).
    const rail = Math.max(0.25, Math.round((eye - 0.95) * 20) / 20);
    if (rail !== this.rail) { this.rail = rail; this.mesh.geometry.dispose(); this.mesh.geometry = build(rail); }
    this.mesh.position.set(x, 0, z);
    this.mesh.visible = true;
    this.mat.depthTest = !alone;
    this.mesh.renderOrder = alone ? 102 : 0; // over the dark (ComfortOverlay draws at 100, 101)
  }

  hide(): void { this.mesh.visible = false; }
}

function build(rail: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, hex: number): void => {
    const c = new THREE.Color(hex), n = g.attributes['position']!.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(a, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    g.deleteAttribute('uv');
    parts.push(g.index ? g.toNonIndexed() : g);
  };
  // Drawn bottom to top: without a depth test the later parts cover the earlier ones.
  add(new THREE.CircleGeometry(0.85, 40).rotateX(-Math.PI / 2), 0x1b2a35);
  add(new THREE.RingGeometry(0.8, 0.85, 40).rotateX(-Math.PI / 2).translate(0, 0.004, 0), 0x3fb6c8);
  add(new THREE.RingGeometry(0.42, 0.43, 40).rotateX(-Math.PI / 2).translate(0, 0.004, 0), 0x2f4656);
  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) / 6) * Math.PI * 2;
    add(new THREE.CylinderGeometry(0.012, 0.012, rail, 6, 1, true).translate(Math.sin(a) * 0.95, rail / 2, Math.cos(a) * 0.95), 0x2f4656);
  }
  add(new THREE.TorusGeometry(0.95, 0.018, 6, 48).rotateX(Math.PI / 2).translate(0, rail, 0), 0x55707f);
  return mergeGeometries(parts)!;
}

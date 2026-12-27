import * as THREE from 'three';

/** Where the gloves pressed it flat: directions and how far out the snow still stands there. */
const PRESSED: [number, number, number, number][] = [[0.9, 0.25, 0.35, 0.9], [-0.85, 0.3, -0.42, 0.91], [0.1, 0.93, -0.35, 0.93], [-0.2, -0.75, 0.63, 0.92], [0.3, -0.5, -0.81, 0.94]];

const wave = (x: number, y: number, z: number, f: number): number =>
  (Math.sin(x * f + 1.3 + 1.7 * Math.sin(y * f * 0.8)) + Math.sin(y * f * 1.1 + 0.4 + 1.5 * Math.sin(z * f * 0.9)) + Math.sin(z * f * 0.95 + 2.1 + 1.6 * Math.sin(x * f))) / 3;

/** How far out the snow is in the direction (x, y, z), of 1. */
function reach(x: number, y: number, z: number): number {
  let r = 1 + 0.035 * wave(x, y, z, 2.6);
  for (const [px, py, pz, d] of PRESSED) {
    const c = (x * px + y * py + z * pz) / Math.hypot(px, py, pz);
    if (c <= 0.5) continue;
    const flat = d / c, h = Math.max(0, 0.05 - Math.abs(r - flat)) / 0.05;
    r = Math.min(r, flat) - h * h * 0.0125;
  }
  return r + 0.014 * wave(x, y, z, 7) + 0.008 * wave(z, x, y, 17);
}

/** A ball of snow as gloves press it: a little uneven, flat where the hands were, grey in its dents. */
export function snowballGeometry(radius: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 7), p = g.getAttribute('position') as THREE.BufferAttribute, n = g.getAttribute('normal') as THREE.BufferAttribute;
  const colour = new Float32Array(p.count * 3), d = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), t = new THREE.Vector3(), c = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3();
  const out = (q: THREE.Vector3): THREE.Vector3 => { q.normalize(); return q.multiplyScalar(reach(q.x, q.y, q.z)); };
  for (let i = 0; i < p.count; i++) {
    d.fromBufferAttribute(p, i).normalize();
    t.set(Math.abs(d.y) < 0.9 ? 0 : 1, Math.abs(d.y) < 0.9 ? 1 : 0, 0);
    a.crossVectors(d, t).normalize(); b.crossVectors(d, a);
    c.copy(d); out(c);
    out(u.copy(d).addScaledVector(a, 0.02)).sub(c); out(v.copy(d).addScaledVector(b, 0.02)).sub(c);
    u.cross(v).normalize();
    if (u.dot(d) < 0) u.negate();
    n.setXYZ(i, u.x, u.y, u.z);
    const dent = 1 - 0.13 * THREE.MathUtils.smoothstep(0.5 * wave(d.x, d.y, d.z, 7) + 0.5 * wave(d.z, d.x, d.y, 17), 0.25, -0.45);
    colour[i * 3] = dent * 0.98; colour[i * 3 + 1] = dent * 0.99; colour[i * 3 + 2] = Math.min(1, dent + 0.03);
    p.setXYZ(i, c.x * radius, c.y * radius, c.z * radius);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  g.deleteAttribute('uv');
  return g;
}

/**
 * The most light a ball throws back, linear: a little under white. The headlamp half a metre behind it would make it a
 * second sun, blinding whoever holds it (the lamp is set for the snow metres ahead). Held back all over alike it would be
 * a white disc, so what is held back most keeps its dents and gets darker towards its edge.
 */
const BRIGHTEST = 0.7;

export function snowballMaterial(): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ color: 0xf4f8ff, vertexColors: true, roughness: 0.9, emissive: 0x2c3442 });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      vec3 thrown = reflectedLight.directDiffuse + reflectedLight.directSpecular;
      float calm = min(1.0, ${BRIGHTEST} / max(max(thrown.r, thrown.g), max(thrown.b, 1e-4)));
      calm *= mix(diffuseColor.r * diffuseColor.r * (0.25 + 0.75 * saturate(dot(normal, normalize(vViewPosition)))), 1.0, calm);
      reflectedLight.directDiffuse *= calm;
      reflectedLight.directSpecular *= calm;`);
  };
  return m;
}

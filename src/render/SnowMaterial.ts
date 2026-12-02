import * as THREE from 'three';
import { Rng } from '../core/Rng';

/** Corduroy groomer bump texture: fine ridges across the lateral axis plus grain. Generated once. */
function corduroyTexture(seed: number): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  const rng = new Rng(seed);
  const ridges = 32; // per texture tile across u
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * ridges;
      const ridge = Math.pow(0.5 + 0.5 * Math.cos(u * Math.PI * 2), 3);
      const grain = rng.next() * 0.35;
      const v = Math.round((ridge * 0.75 + grain) * 255);
      const k = (y * size + x) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = v;
      img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/**
 * PBR-lite snow: MeshStandardMaterial with a corduroy bump that is masked per vertex
 * (aPiste = 1 on the groomed piste, 0 off-piste) and a slight blue tint in shadowed areas
 * comes from the hemisphere light.
 */
export function createSnowMaterial(seed: number): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0,
    bumpMap: corduroyTexture(seed),
    bumpScale: 0.6,
    vertexColors: true,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPiste;\nvarying float vPiste;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPiste = aPiste;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vPiste;')
      .replace(
        '#include <bumpmap_pars_fragment>',
        THREE.ShaderChunk.bumpmap_pars_fragment.replace(/bumpScale \* texture2D/g, 'bumpScale * vPiste * texture2D'),
      );
  };
  return mat;
}

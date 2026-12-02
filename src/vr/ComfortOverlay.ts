import * as THREE from 'three';

/**
 * Head-locked comfort visuals: a soft tunnel vignette and a fade-to-black for run end. Both are
 * tiny meshes parented to the camera, drawn last, so they work in every XR view and on desktop.
 */
export class ComfortOverlay {
  private readonly vignette: THREE.Mesh;
  private readonly fade: THREE.Mesh;
  private readonly vMat: THREE.ShaderMaterial;
  private readonly fMat: THREE.MeshBasicMaterial;

  constructor(camera: THREE.Camera) {
    this.vMat = new THREE.ShaderMaterial({
      uniforms: { uStrength: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader:
        'uniform float uStrength; varying vec2 vUv; void main(){ float r = length(vUv - 0.5) * 2.0;' +
        ' float a = smoothstep(1.0 - uStrength * 0.75, 1.15 - uStrength * 0.6, r) * uStrength; gl_FragColor = vec4(0.02,0.04,0.07,a); }',
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.vignette = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), this.vMat);
    this.vignette.position.z = -0.12;
    this.vignette.renderOrder = 100;
    this.vignette.frustumCulled = false;
    this.fMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, depthTest: false, depthWrite: false, side: THREE.BackSide });
    this.fade = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), this.fMat);
    this.fade.renderOrder = 101;
    this.fade.frustumCulled = false;
    camera.add(this.vignette, this.fade);
  }

  update(vignette: number, fade: number): void {
    this.vMat.uniforms['uStrength']!.value = vignette;
    this.vignette.visible = vignette > 0.01;
    this.fMat.opacity = fade;
    this.fade.visible = fade > 0.001;
  }
}

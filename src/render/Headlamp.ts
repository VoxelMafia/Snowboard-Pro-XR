import * as THREE from 'three';
import { OUTFIT } from './OutfitColors';

/**
 * Helmet headlamp: one spotlight with no shadows (cheap on the Quest), riding at the rider's eyes and
 * thrown a little below the line of sight onto the snow ahead. It comes on with the dark, building up
 * through sundown and fading out at sunrise, the same in desktop and VR. No allocation per frame.
 */
export class Headlamp {
  readonly light = new THREE.SpotLight(OUTFIT.headlamp, 0, 80, 0.5, 0.6, 1);
  private readonly dir = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.light.castShadow = false;
    this.light.visible = false;
    scene.add(this.light, this.light.target);
  }

  /** at: the eyes (world); forward: where the head looks (world, unit); night: 0 day .. 1 night. */
  update(at: THREE.Vector3, forward: THREE.Vector3, night: number): void {
    const n = Math.max(0, Math.min(1, (night - 0.15) / 0.7));
    const k = n * n * (3 - 2 * n);
    this.light.visible = k > 0.001;
    if (!this.light.visible) return;
    this.light.intensity = 60 * k;
    this.light.position.copy(at);
    // Aimed a little under the gaze, where a rider looks for the next turn.
    this.dir.copy(forward);
    this.dir.y -= 0.12;
    this.dir.normalize();
    this.light.target.position.copy(at).addScaledVector(this.dir, 10);
  }
}

import * as THREE from 'three';
import { OUTFIT } from './OutfitColors';

/**
 * Helmet headlamp: one spotlight with no shadows (cheap on the Quest), riding at the rider's eyes and
 * thrown a little below the line of sight onto the snow ahead. It comes on with the dark, building up
 * through sundown and fading out at sunrise, the same in desktop and VR. No allocation per frame.
 */
export class Headlamp {
  readonly light = new THREE.SpotLight(OUTFIT.headlamp, 0, 70, 0.78, 0.95, 1.4);
  private readonly dir = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.light.castShadow = false;
    this.light.visible = false;
    scene.add(this.light, this.light.target);
  }

  /**
   * at: the eyes (world); q: the head's (or camera's) full world orientation, flips and rolls included;
   * ahead: +1 if the head looks along its +z (rider head), -1 along -z (camera). night: 0 day .. 1 night.
   */
  update(at: THREE.Vector3, q: THREE.Quaternion, ahead: number, night: number): void {
    const n = Math.max(0, Math.min(1, (night - 0.15) / 0.7));
    const k = n * n * (3 - 2 * n);
    this.light.visible = k > 0.001;
    if (!this.light.visible) return;
    this.light.intensity = 22 * k;
    this.light.position.copy(at);
    // Aimed a little under the gaze, where a rider looks for the next turn.
    // Tilted down in the head's own frame, so upside down in a flip it still points where the face does.
    this.dir.set(0, -0.15, ahead).normalize().applyQuaternion(q);
    this.light.target.position.copy(at).addScaledVector(this.dir, 10);
  }
}

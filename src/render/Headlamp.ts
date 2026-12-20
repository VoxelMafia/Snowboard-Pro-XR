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
  /** null = automatic (on in the dark); true / false = the player switched it. */
  private forced: boolean | null = null;
  private autoWas = false;
  private glow = 0;
  private nightNow = 0;

  constructor(scene: THREE.Scene) {
    this.light.castShadow = false;
    // Always in the scene, dark at 0: switching a light on or off changes the light count, and every
    // lit material then compiles again (a hitch of seconds riding into a tunnel, longer on the Quest).
    scene.add(this.light, this.light.target);
  }

  /** D-pad left / left stick click: switch the lamp against what it is doing now. */
  toggle(): void { this.forced = this.forced === null ? !(this.nightNow > 0.15 && this.glow > 0.05) : !this.forced; }

  /**
   * at: the eyes (world); q: the head's (or camera's) full world orientation, flips and rolls included;
   * ahead: +1 if the head looks along its +z (rider head), -1 along -z (camera). night: 0 day .. 1 night.
   */
  update(at: THREE.Vector3, q: THREE.Quaternion, ahead: number, night: number): void {
    const n = Math.max(0, Math.min(1, (night - 0.15) / 0.7));
    const auto = n * n * (3 - 2 * n);
    this.nightNow = night;
    // A switch holds until day turns to night or back; then it is automatic again.
    const autoOn = night > 0.5;
    if (autoOn !== this.autoWas) this.forced = null;
    this.autoWas = autoOn;
    const want = this.forced === null ? auto : this.forced ? 1 : 0;
    this.glow += (want - this.glow) * 0.15; // a quick fade, not a hard click
    const k = this.glow;
    this.light.intensity = k > 0.001 ? 22 * k : 0;
    if (k <= 0.001) return;
    this.light.position.copy(at);
    // Aimed a little under the gaze, where a rider looks for the next turn.
    // Tilted down in the head's own frame, so upside down in a flip it still points where the face does.
    this.dir.set(0, -0.15, ahead).normalize().applyQuaternion(q);
    this.light.target.position.copy(at).addScaledVector(this.dir, 10);
  }
}

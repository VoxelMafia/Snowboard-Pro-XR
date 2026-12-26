import * as THREE from 'three';
import { makeSea, seaUniforms } from '../render/CloudSea';
import type { Environment } from '../render/Environment';
import { standInClouds } from '../render/SnowMaterial';
import { FACE_0_L } from '../terrain/MountainShape';

/**
 * The clouds lie this far below the summit until the rider comes down near them, then always this far below the
 * rider: near enough to hide the low, far ground, far enough that the run ahead is clear of them on the steepest face.
 */
const SEA_LEVEL = -750, SEA_BELOW = 450;
/** How far over the clouds the range of other peaks has its foot: islands in them, neither drowned nor towering over the rider. */
const RANGE_OVER = 300;
/** Flying higher over the snow than this, the clouds stay below the snow and do not rise with the helicopter (it has to see where it lands). */
const FLOWN = 100;
/** Haze (exponential, per metre) while riding, and high above the snow. */
const HAZE_RIDE = 0.00034, HAZE_AIR = 0.00009;

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * The air round the one big mountain (?mountain=1): thin enough to see all of it, a sea of clouds
 * round its foot (the slope never ends, so its foot must not show), and the other peaks of the range
 * lower and further off, standing out of the same clouds.
 */
export class MountainAir {
  private readonly sea = makeSea();
  private readonly at = new THREE.Vector3();
  private readonly orbit: number[] | null;
  /** Height the clouds go by, world metres: the viewer's, eased. */
  private from = NaN;
  private last = 0;
  /** What the weather's haze is multiplied by. */
  thin = 1;
  /** Ground below this (scene metres) cannot be seen: the clouds lie before it, and paint the same without it. */
  covered = -Infinity;

  /** `orbit` (?orbit=distance,height,degrees): the camera stands out in the air looking at the summit, for pictures. */
  constructor(scene: THREE.Scene, private readonly env: Environment, private readonly camera: THREE.PerspectiveCamera, orbit: string | null) {
    this.orbit = orbit === null ? null : orbit.split(',').map(Number);
    camera.far = 40000;
    if (this.orbit) camera.near = 5;
    camera.updateProjectionMatrix();
    env.lowerRange();
    standInClouds();
    scene.add(this.sea);
  }

  /** `origin`: the floating origin; `ground`: snow height under the viewer, world metres. */
  update(origin: THREE.Vector3, ground: number, time: number): void {
    const cam = this.camera;
    if (this.orbit) {
      const [r = 5000, h = 600, deg = 0, aim = -900] = this.orbit, a = (deg * Math.PI) / 180;
      cam.position.set(FACE_0_L + Math.sin(a) * r, h, -Math.cos(a) * r).sub(origin);
      cam.lookAt(FACE_0_L - origin.x, aim - origin.y, -origin.z);
      cam.updateMatrixWorld();
    }
    const eye = cam.getWorldPosition(this.at), y = eye.y + origin.y;
    // (over ground that is not made yet its height is unknown: as if just above it)
    const high = this.orbit ? 1 : Number.isFinite(ground) ? smooth((y - ground - 60) / 900) : 0;
    this.thin = (HAZE_RIDE + (HAZE_AIR - HAZE_RIDE) * high) / 0.00085;
    const want = this.orbit || !Number.isFinite(ground) ? y : Math.min(y, ground + FLOWN), dt = Math.min(0.1, Math.max(0, time - this.last));
    this.last = time;
    // (eased: flying over a cliff the snow below falls away at once. Put somewhere else, they are there with the viewer.)
    this.from = Math.abs(want - this.from) < 300 ? this.from + (want - this.from) * (1 - Math.exp(-dt * 1.5)) : want;
    const level = Math.min(SEA_LEVEL, this.from - SEA_BELOW);
    // (a metre to spare for rounding. An eye under the clouds, should one ever get there, sees all of it.)
    this.covered = y > level + 1 ? level - origin.y - 1 : -Infinity;
    this.sea.position.set(eye.x, level - origin.y, eye.z);
    seaUniforms.uSeaY.value = level - origin.y;
    seaUniforms.uSeaFrom.value.set(origin.x, origin.z);
    seaUniforms.uSeaTime.value = time;
    this.env.rangeY = level - origin.y + RANGE_OVER;
  }

  /**
   * The clouds take on the light of the scene's sun. Once a frame, after the weather: the day sets the sun anew only
   * every half metre ridden, and the weather dims it after that. Read between the two, the clouds flickered from
   * dimmed to undimmed with every other picture.
   */
  light(): void {
    seaUniforms.uSeaLight.value.copy(this.env.sun.color).multiplyScalar(this.env.sun.intensity / 3.6);
  }
}

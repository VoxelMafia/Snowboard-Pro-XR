import * as THREE from 'three';
import { makeGlove } from '../render/FirstPersonRig';
import type { HoloHud } from '../render/HoloHud';
import type { TrackedBody } from './PoseMapper';
import { stanceAxes, yawOf, type Stance } from './Stance';

/**
 * Player space for VR. The headset moves the camera freely inside it (independent head look);
 * the game only translates it with the board and yaws it to the comfort-smoothed line of travel,
 * so the horizon never tilts and the world never spins with the board. The calibrated stance spot
 * on the real floor is placed exactly on the virtual board.
 */
export class XRRig {
  readonly dolly = new THREE.Group();
  readonly leftGlove = makeGlove(-1);
  readonly rightGlove = makeGlove(1);
  private readonly axes = { tx: 0, tz: 0, nx: 0, nz: 0 };
  private readonly off = new THREE.Vector3();

  private home: { parent: THREE.Object3D | null; hudParent: THREE.Object3D | null; hudPos: THREE.Vector3; hudRot: THREE.Euler } | null = null;

  constructor() {
    this.dolly.add(this.leftGlove, this.rightGlove);
    this.leftGlove.visible = this.rightGlove.visible = false;
  }

  /** Move the camera into player space and the holo HUD onto the tracked left hand. */
  enter(camera: THREE.Camera, hud: HoloHud): void {
    this.home = { parent: camera.parent, hudParent: hud.mesh.parent, hudPos: hud.mesh.position.clone(), hudRot: hud.mesh.rotation.clone() };
    camera.position.set(0, 0, 0);
    camera.quaternion.identity();
    this.dolly.add(camera);
    this.leftGlove.add(hud.mesh);
    hud.mesh.position.set(0.02, 0.09, -0.02);
    hud.mesh.rotation.set(-0.9, 0.2, 0);
  }

  /** Restore the desktop arrangement. */
  exit(camera: THREE.Camera, hud: HoloHud): void {
    if (!this.home) return;
    this.home.parent?.add(camera);
    this.home.hudParent?.add(hud.mesh);
    hud.mesh.position.copy(this.home.hudPos);
    hud.mesh.rotation.copy(this.home.hudRot);
    this.leftGlove.visible = this.rightGlove.visible = false;
    this.home = null;
  }

  /** boardPos: render-space board contact point. travelYaw: comfort-smoothed yaw of travel. */
  update(boardPos: THREE.Vector3, travelYaw: number, stance: Stance, body: TrackedBody): void {
    const ax = stanceAxes(stance, this.axes);
    const noseYaw = yawOf(ax.nx, ax.nz);
    const yaw = travelYaw - noseYaw; // room nose axis -> direction of travel
    this.dolly.rotation.set(0, yaw, 0);
    this.off.set(stance.cx, 0, stance.cz).applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
    this.dolly.position.copy(boardPos).sub(this.off);

    this.place(this.leftGlove, body.left);
    this.place(this.rightGlove, body.right);
  }

  private place(g: THREE.Object3D, p: { x: number; y: number; z: number } | null): void {
    g.visible = !!p;
    if (p) g.position.set(p.x, p.y, p.z);
  }
}

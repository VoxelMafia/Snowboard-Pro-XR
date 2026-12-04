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
  private readonly handQ = new THREE.Quaternion();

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

  /**
   * Third-person "drone" view: the player space floats behind and above the rider instead of on
   * the board. It still only translates with the board and yaws with the comfort-smoothed line of
   * travel (never pitch or roll, so the horizon stays level), and its height is damped so bumps and
   * airs don't bob the view. The headset looks around freely; the avatar mirrors the tracked body.
   */
  thirdPerson = true;
  /** Drone offset: metres behind along the line of travel and metres above the rider's head. */
  droneBack = 2.6;
  droneUp = 0.75;
  /** Set when the rider holds both hands above the head (view toggle gesture); consumer clears it. */
  toggleRequested = false;
  private droneY = NaN;
  private gestureTime = 0;
  private readonly dir = new THREE.Vector3();

  /** boardPos: render-space board contact point. travelYaw: comfort-smoothed yaw of travel. */
  update(boardPos: THREE.Vector3, travelYaw: number, stance: Stance, body: TrackedBody, dt = 1 / 72): void {
    const ax = stanceAxes(stance, this.axes);
    const noseYaw = yawOf(ax.nx, ax.nz);
    const yaw = travelYaw - noseYaw; // room nose axis -> direction of travel
    this.dolly.rotation.set(0, yaw, 0);
    this.off.set(stance.cx, 0, stance.cz).applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
    this.dolly.position.copy(boardPos).sub(this.off);
    if (this.thirdPerson) {
      this.dir.set(ax.nx, 0, ax.nz).applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw); // world line of travel
      this.dolly.position.addScaledVector(this.dir, -this.droneBack);
      const want = boardPos.y + this.droneUp;
      this.droneY = Number.isNaN(this.droneY) ? want : this.droneY + (want - this.droneY) * Math.min(1, dt * 2.5);
      // Never let the damped height lag more than 1.2 m behind (big drops).
      this.droneY = Math.max(want - 1.2, Math.min(want + 1.2, this.droneY));
      this.dolly.position.y = this.droneY;
    } else {
      this.droneY = NaN;
    }

    // Gloves stand in for the hands only in first person; in third person the avatar's mitts do.
    this.place(this.leftGlove, this.thirdPerson ? null : body.left);
    this.place(this.rightGlove, this.thirdPerson ? null : body.right);

    // Toggle gesture: both hands held above the head for 0.8 s.
    const h = body.head.y;
    const up = !!body.left && !!body.right && body.left.y > h + 0.15 && body.right.y > h + 0.15;
    if (up) {
      this.gestureTime += dt;
      if (this.gestureTime > 0.8) { this.toggleRequested = true; this.gestureTime = -1.5; }
    } else if (this.gestureTime > 0) this.gestureTime = 0;
    else this.gestureTime = Math.min(0, this.gestureTime + dt);
  }

  /** Snap the damped drone height on the next update (run start, view switch). */
  resetDrone(): void { this.droneY = NaN; }

  private place(g: THREE.Object3D, p: { x: number; y: number; z: number; orientation?: { x: number; y: number; z: number; w: number } } | null): void {
    g.visible = !!p;
    if (p) {
      g.position.set(p.x, p.y, p.z);
      if (p.orientation) {
        // Convert the wrist orientation from room space into this board-aligned dolly's space.
        this.handQ.set(p.orientation.x, p.orientation.y, p.orientation.z, p.orientation.w);
        g.quaternion.copy(this.dolly.quaternion).invert().multiply(this.handQ);
      }
    }
  }
}

import * as THREE from 'three';
import { PovBody, type PovHand } from '../render/PovBody';
import type { HoloHud } from '../render/HoloHud';
import type { TrackedBody } from './PoseMapper';
import { stanceAxes, yawOf, type Stance } from './Stance';

/**
 * Player space for VR. The headset moves the camera freely inside it (independent head look);
 * the game only translates it with the board and yaws it to the comfort-smoothed line of travel,
 * so the horizon never tilts and the world never spins with the board. The calibrated stance spot
 * on the real floor is placed exactly on the virtual board.
 */
/** Eye height of the unscaled first-person body standing on the board with the knees a little bent, metres. */
const POV_EYE = 1.88;

export class XRRig {
  readonly dolly = new THREE.Group();
  /** The rider's own body in first person: mittens, red sleeves, jacket and legs under the headset. */
  readonly body = new PovBody();
  readonly leftGlove = this.body.gloves[0];
  readonly rightGlove = this.body.gloves[1];
  private readonly hands: [PovHand, PovHand] = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }];
  private readonly headV = new THREE.Vector3();
  private readonly noseV = new THREE.Vector3();
  private readonly backV = new THREE.Vector3();
  private readonly toeV = new THREE.Vector3();
  private readonly footA = new THREE.Vector3();
  private readonly footB = new THREE.Vector3();
  private readonly axes = { tx: 0, tz: 0, nx: 0, nz: 0 };
  private readonly off = new THREE.Vector3();
  private readonly handQ = new THREE.Quaternion();

  private home: { parent: THREE.Object3D | null; hudParent: THREE.Object3D | null; hudPos: THREE.Vector3; hudRot: THREE.Euler } | null = null;

  constructor() {
    this.dolly.add(this.body.group);
    this.body.group.visible = false;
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
    this.body.group.visible = false;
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
  update(boardPos: THREE.Vector3, travelYaw: number, stance: Stance, body: TrackedBody, dt = 1 / 72, bindings?: THREE.Vector3[]): void {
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

    // The first-person body (mittens, sleeves, jacket, legs) hangs under the tracked head and
    // stands in the virtual bindings; in third person the avatar is the body instead.
    this.body.group.visible = !this.thirdPerson;
    if (!this.thirdPerson) {
      this.noseV.set(ax.nx, 0, ax.nz);
      this.toeV.set(ax.tx, 0, ax.tz);
      if (bindings) {
        this.dolly.updateMatrixWorld(true);
        this.dolly.worldToLocal(this.footA.copy(bindings[0]!));
        this.dolly.worldToLocal(this.footB.copy(bindings[1]!));
      } else {
        this.footA.set(stance.cx + ax.nx * 0.295, 0.16, stance.cz + ax.nz * 0.295);
        this.footB.set(stance.cx - ax.nx * 0.295, 0.16, stance.cz - ax.nz * 0.295);
      }
      // Size the body to the measured floor-to-headset height: a standing rider with slightly bent
      // knees whose eyes are exactly where the player's are (seated, short or tall).
      this.body.scale = Math.max(0.55, Math.min(1.2, (stance.headHeight - 0.16) / (POV_EYE - 0.16)));
      this.body.measureArms = true;
      this.headV.set(body.head.x, body.head.y, body.head.z);
      this.backV.set(-body.head.fx, 0, -body.head.fz);
      if (this.backV.lengthSq() < 1e-4) this.backV.set(0, 0, 1);
      this.backV.normalize();
      this.body.update(this.headV, THREE.Object3D.DEFAULT_UP, this.noseV, this.toeV, this.backV, this.footA, this.footB,
        this.hand(0, body.left), this.hand(1, body.right), stance.side === 'regular');
    }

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

  private hand(i: 0 | 1, p: { x: number; y: number; z: number; orientation?: { x: number; y: number; z: number; w: number } } | null): PovHand | null {
    if (!p) return null;
    const h = this.hands[i];
    h.x = p.x; h.y = p.y; h.z = p.z;
    if (p.orientation) {
      // Convert the wrist orientation from room space into this board-aligned dolly's space.
      this.handQ.set(p.orientation.x, p.orientation.y, p.orientation.z, p.orientation.w);
      this.handQ.premultiply(this.invQ.copy(this.dolly.quaternion).invert());
      h.orientation = { x: this.handQ.x, y: this.handQ.y, z: this.handQ.z, w: this.handQ.w };
    } else h.orientation = null;
    return h;
  }
  private readonly invQ = new THREE.Quaternion();
}

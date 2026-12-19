import type { RiderInputState } from '../physics/Biomechanics';
import { GamepadRider } from './GamepadInput';
import { GazeSteer, type GazeFrame } from './GazeSteer';
import type { InputSource } from './InputSource';

/**
 * Keyboard + gamepad stand-in for the body-pose pipeline. Produces the same RiderInputState
 * a tracked body would: analogue edge that ramps like a hip shift, crouch-and-extend ollie.
 *
 *   A/D or Left/Right : heel / toe edge      W/S or Up/Down : fore / aft
 *   Space (hold, release) : crouch then pop  Q/E : wind-up
 *   Gamepad: see GamepadInput.ts (left stick steers, spins and flips, right stick grabs and butters, A jump, LT brake)
 */
export class DesktopController implements InputSource {
  readonly name = 'desktop';
  private readonly keys = new Set<string>();
  private edge = 0;
  private foreAft = 0;
  private crouch = 0;
  private crouchHeld = false;
  private popQueued = 0;
  private bentInAir = false;
  private snowTime = 0;
  /** Edge ramp rate per second (a hip shift takes ~0.3 s). */
  edgeRate = 3.5;
  /** Seconds a held key takes to sink from a comfortable edge to full edge. */
  edgeDeepen = 0.9;
  private edgeHeld = 0;
  private edgeHeldSign = 0;
  /** Mouse look: the gaze steers, exactly as the head does in the headset. */
  readonly gaze = new GazeSteer();
  private gazeFrame: GazeFrame | null = null;
  private dropIn = false;
  /** Xbox-style pad: merged over the keys whenever the player is using it. */
  readonly pad = new GamepadRider();
  /** Toe-side sign: +1 regular. Flip for goofy stance mapping. */
  toeSign = 1;

  /** Where the rider is looking against where the board is going, or null for no gaze steering. */
  setGaze(frame: GazeFrame | null): void { this.gazeFrame = frame; }

  /** Briefly turn the board downhill when pointer lock is acquired from the standing start. */
  setDropIn(on: boolean): void { this.dropIn = on; }

  private readonly onDown = (e: KeyboardEvent): void => {
    this.keys.add(e.code);
    if (e.code === 'Space') e.preventDefault();
  };
  private readonly onUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  constructor(private readonly target: Window = window) {
    target.addEventListener('keydown', this.onDown);
    target.addEventListener('keyup', this.onUp);
  }

  private axis(neg: string, neg2: string, pos: string, pos2: string): number {
    return (this.keys.has(pos) || this.keys.has(pos2) ? 1 : 0) - (this.keys.has(neg) || this.keys.has(neg2) ? 1 : 0);
  }

  sample(dt: number, out: RiderInputState): void {
    let edgeT = this.axis('KeyA', 'ArrowLeft', 'KeyD', 'ArrowRight');
    let faT = this.axis('KeyS', 'ArrowDown', 'KeyW', 'ArrowUp');
    let wind = this.axis('KeyQ', 'KeyQ', 'KeyE', 'KeyE');
    let crouchHeld = this.keys.has('Space');
    if (this.dropIn) faT = 1;

    // A key is all-or-nothing, a hip shift is not: a press rolls straight onto a comfortable carving
    // edge, and holding it keeps sinking deeper into the turn. (A stick is already analogue.)
    const digital = Math.abs(edgeT) === 1;
    this.edgeHeld = digital && Math.sign(edgeT) === this.edgeHeldSign ? this.edgeHeld + dt : 0;
    this.edgeHeldSign = digital ? Math.sign(edgeT) : 0;
    if (digital) edgeT *= 0.5 + 0.5 * Math.min(1, this.edgeHeld / this.edgeDeepen);
    const step = this.edgeRate * dt;
    this.edge += Math.max(-step, Math.min(step, edgeT * this.toeSign - this.edge));
    this.foreAft += (faT - this.foreAft) * Math.min(1, dt * 8);

    // Desktop mouse look is a world-space gaze target, so the carve eases out as the board
    // turns toward it. Looking back to neutral releases the edge instead of holding a circle.
    // With the pad in the hands only the left stick steers: the mouse look is let go.
    const gazeEdge = this.gazeFrame && !this.pad.engaged ? this.gaze.update(dt, this.gazeFrame, this.edge) : this.gaze.release(dt);

    if (crouchHeld) this.crouch = Math.min(1, this.crouch + dt * 3);
    const st = this.pad.ride?.state;
    const air = !!st && !st.grounded && !st.holding;
    this.snowTime = air ? 0 : this.snowTime + dt;
    if (crouchHeld && !this.crouchHeld) this.bentInAir = air && !st!.rail;
    // (Knees bent in the air for the landing: coming back up out of that is not a jump.)
    if (this.crouchHeld && !crouchHeld && !(this.bentInAir && !air && this.snowTime < 0.5)) this.popQueued = 0.35 + 0.65 * this.crouch;
    if (!crouchHeld) this.crouch = Math.max(0, this.crouch - dt * 6);
    this.crouchHeld = crouchHeld;

    out.edge = Math.max(-1, Math.min(1, this.edge + gazeEdge));
    out.foreAft = this.foreAft;
    out.compression = this.crouch;
    out.windup = wind;
    out.grab = this.keys.has("KeyG") || this.keys.has("KeyF") ? 1 : 0;
    // Super moves: Z = the leading foot out of its binding, X = the trailing one (the physics only lets them out in the air).
    out.feet = (this.keys.has('KeyZ') ? 1 : 0) | (this.keys.has('KeyX') ? 2 : 0);
    // Keys and sticks can't feel the turn, so the body balances itself over the edge.
    out.assist = 1;
    out.pop = this.popQueued;
    this.popQueued = 0;
    this.pad.toeSign = this.toeSign;
    this.pad.apply(dt, out);
  }

  /** True while the given key is down (e.g. 'KeyR' restart). Edge-trigger handled by caller. */
  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onDown);
    this.target.removeEventListener('keyup', this.onUp);
  }
}

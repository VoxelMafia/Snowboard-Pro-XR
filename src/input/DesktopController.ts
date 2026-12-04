import type { RiderInputState } from '../physics/Biomechanics';
import type { InputSource } from './InputSource';

/**
 * Keyboard + gamepad stand-in for the body-pose pipeline. Produces the same RiderInputState
 * a tracked body would: analogue edge that ramps like a hip shift, crouch-and-extend ollie.
 *
 *   A/D or Left/Right : heel / toe edge      W/S or Up/Down : fore / aft
 *   Space (hold, release) : crouch then pop  Q/E : wind-up
 *   Gamepad: left stick X = edge, Y = fore/aft, A = crouch/pop, triggers = wind-up
 */
export class DesktopController implements InputSource {
  readonly name = 'desktop';
  private readonly keys = new Set<string>();
  private edge = 0;
  private foreAft = 0;
  private crouch = 0;
  private crouchHeld = false;
  private popQueued = 0;
  /** Edge ramp rate per second (a hip shift takes ~0.3 s). */
  edgeRate = 3.5;
  /** Seconds a held key takes to sink from a comfortable edge to full edge. */
  edgeDeepen = 0.9;
  private edgeHeld = 0;
  private edgeHeldSign = 0;
  private gazeError = 0;
  private gazeForwardSign = 1;
  private gazeEdge = 0;
  private dropIn = false;
  /** Toe-side sign: +1 regular. Flip for goofy stance mapping. */
  toeSign = 1;
  /** Full head-turn angle needed for a confident carve. */
  headFullTurn = 40 * Math.PI / 180;

  /** Set the world-space gaze error against the board's current travel direction. */
  setGazeError(error: number, forwardSign = 1): void {
    this.gazeError = error;
    this.gazeForwardSign = Math.sign(forwardSign) || 1;
  }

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

    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : null;
    const pad = pads?.[0];
    if (pad) {
      const dz = (v: number) => (Math.abs(v) < 0.12 ? 0 : v);
      if (dz(pad.axes[0] ?? 0) !== 0) edgeT = dz(pad.axes[0] ?? 0);
      if (dz(pad.axes[1] ?? 0) !== 0) faT = -dz(pad.axes[1] ?? 0);
      const lt = pad.buttons[6]?.value ?? 0, rt = pad.buttons[7]?.value ?? 0;
      if (lt + rt > 0.05) wind = rt - lt;
      crouchHeld ||= pad.buttons[0]?.pressed ?? false;
    }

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
    const magnitude = Math.abs(this.gazeError);
    const raw = Math.min(1, magnitude / this.headFullTurn);
    const demand = raw * raw * (3 - 2 * raw);
    const targetGazeEdge = magnitude < 3 * Math.PI / 180 ? 0 : -Math.sign(this.gazeError) * demand * this.gazeForwardSign;
    this.gazeEdge += (targetGazeEdge - this.gazeEdge) * (1 - Math.exp(-7 * dt));

    if (crouchHeld) this.crouch = Math.min(1, this.crouch + dt * 3);
    if (this.crouchHeld && !crouchHeld) this.popQueued = 0.35 + 0.65 * this.crouch;
    if (!crouchHeld) this.crouch = Math.max(0, this.crouch - dt * 6);
    this.crouchHeld = crouchHeld;

    out.edge = Math.max(-1, Math.min(1, this.edge + this.gazeEdge));
    out.foreAft = this.foreAft;
    out.compression = this.crouch;
    out.windup = wind;
    out.grab = this.keys.has("KeyG") || this.keys.has("KeyF") || (pad?.buttons[2]?.pressed ?? false) ? 1 : 0;
    // Keys and sticks can't feel the turn, so the body balances itself over the edge.
    out.assist = 1;
    out.pop = this.popQueued;
    this.popQueued = 0;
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

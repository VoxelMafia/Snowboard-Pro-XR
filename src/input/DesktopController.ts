import type { RiderInputState } from '../physics/Biomechanics';
import { DEFAULT_PAD, GamepadRider, OLD_PAD } from './GamepadInput';
import { GazeSteer, type GazeFrame } from './GazeSteer';
import type { InputSource } from './InputSource';
import { KeyPad, RIGHT_MOUSE, isRideKey } from './KeyPad';

/**
 * The flat screen's hands: mouse look, keys (KeyPad.ts) and a real pad (GamepadInput.ts), all three through one
 * mapping into the same RiderInputState a tracked body gives.
 */
export class DesktopController implements InputSource {
  readonly name = 'desktop';
  /** The keys as a pad, and the rider that pad steers. */
  readonly keys = new KeyPad();
  private readonly keyRider = new GamepadRider();
  /** Mouse look: the gaze steers, exactly as the head does in the headset. */
  readonly gaze = new GazeSteer();
  private gazeFrame: GazeFrame | null = null;
  /** Setting off from the standing start by itself: over the nose 1, over the tail -1, not 0. And how the keys and the stick leaned the step before. */
  private dropIn = 0;
  private leaned = 0;
  /** Xbox-style pad: it takes over from the keys when touched, and they from it. */
  readonly pad = new GamepadRider();
  /** Toe-side sign: +1 regular. Flip for goofy stance mapping. */
  toeSign = 1;

  /** Thrown rotation, for keys, pad and touch alike. */
  set throws(on: boolean) { this.pad.throws = this.keyRider.throws = on; }

  /** Strong turns (they are the normal ones; off = as they were before), for keys, pad and touch alike. */
  set strongTurns(on: boolean) {
    this.keys.strong = on;
    Object.assign(this.pad.tune, DEFAULT_PAD, on ? null : OLD_PAD);
    Object.assign(this.keyRider.tune, DEFAULT_PAD, on ? null : OLD_PAD);
  }

  /** Where the rider is looking against where the board is going, or null for no gaze steering. */
  setGaze(frame: GazeFrame | null): void { this.gazeFrame = frame; }

  /** Briefly turn the board downhill when pointer lock is acquired from the standing start. */
  setDropIn(on: boolean): void { this.dropIn = on ? 1 : 0; }

  /**
   * A tap is enough to set off: the board needs 0.4 s to swing round, and a W or a stick let go before that left the rider
   * standing half turned. (Only what is pressed while they stand: a W still held from the ride before does not count.)
   */
  private setOff(): void {
    const pad = this.pad.pad?.axes, x = pad?.[0] ?? 0, y = pad?.[1] ?? 0;
    const lean = this.keys.lean || (Math.abs(y) > 0.5 && Math.abs(y) > Math.abs(x) ? -Math.sign(y) : 0);
    const st = this.pad.ride?.state;
    if (st && !st.holding) this.dropIn = 0;
    else if (st && lean !== 0 && lean !== this.leaned) this.dropIn = lean;
    this.leaned = lean;
  }

  private press(code: string): void {
    this.keys.down(code);
    if (isRideKey(code)) this.pad.engaged = false; // (a pad still in use takes it back the same step)
  }
  private readonly onDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey) return; // a browser shortcut, not the ride
    this.press(e.code);
    if (e.code === 'Space') e.preventDefault();
  };
  private readonly onUp = (e: KeyboardEvent): void => this.keys.up(e.code);
  private readonly onMouse = (e: MouseEvent): void => { if (e.button === 2 && (e.target as Element | null)?.tagName === 'CANVAS') this.press(RIGHT_MOUSE); };
  private readonly onMouseUp = (e: MouseEvent): void => { if (e.button === 2) this.keys.up(RIGHT_MOUSE); };
  private readonly onMenu = (e: MouseEvent): void => { if ((e.target as Element | null)?.tagName === 'CANVAS') e.preventDefault(); };
  /** Every key let go. */
  readonly letGo = (): void => this.keys.letGo();

  constructor(private readonly target: Window = window) {
    this.keyRider.source = () => this.keys.pad;
    this.keyRider.engaged = true;
    target.addEventListener('keydown', this.onDown);
    target.addEventListener('keyup', this.onUp);
    target.addEventListener('mousedown', this.onMouse);
    target.addEventListener('mouseup', this.onMouseUp);
    target.addEventListener('contextmenu', this.onMenu);
    target.addEventListener('blur', this.letGo);
  }

  sample(dt: number, out: RiderInputState): void {
    out.edge = out.foreAft = out.compression = out.windup = out.grab = out.feet = out.pop = 0;
    this.keyRider.ride = this.pad.ride;
    this.keyRider.toeSign = this.pad.toeSign = this.toeSign;
    this.keys.step(dt, this.pad.ride, this.dropIn);
    this.keyRider.apply(dt, out);

    // Desktop mouse look is a world-space gaze target, so the carve eases out as the board
    // turns toward it. Looking back to neutral releases the edge instead of holding a circle.
    // With the pad in the hands only the left stick steers, with a steering key down only the key; the brake and a grab have the edge to themselves.
    const look = this.gazeFrame && !this.pad.engaged && !this.keys.steering;
    const gazeEdge = look ? this.gaze.update(dt, this.gazeFrame!, out.edge) : this.gaze.release(dt);
    if (out.grab === 0) out.edge = Math.max(-1, Math.min(1, out.edge + gazeEdge * (1 - this.keys.braking)));
    this.pad.apply(dt, out);
    this.setOff();
  }

  /** True while the given key is down (e.g. 'KeyR' restart). Edge-trigger handled by caller. */
  isDown(code: string): boolean { return this.keys.has(code); }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onDown);
    this.target.removeEventListener('keyup', this.onUp);
    this.target.removeEventListener('mousedown', this.onMouse);
    this.target.removeEventListener('mouseup', this.onMouseUp);
    this.target.removeEventListener('contextmenu', this.onMenu);
    this.target.removeEventListener('blur', this.letGo);
  }
}

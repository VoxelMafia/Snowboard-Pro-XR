import type { EventBus } from '../core/EventBus';
import type { RiderInputState } from '../physics/Biomechanics';
import type { SlamMoment } from '../physics/SlamMoment';
import { FEEL, SpinTicks, gripGrain, warnLevel } from './RideHaptics';
import { STOP_ACROSS, stopThrow } from './StopLaw';

/**
 * Xbox-style gamepad for flat-screen play. It writes the same RiderInputState the tracked body
 * writes in the headset, so the pad rides the very same physics, tricks and start as VR.
 *
 * One job per control, and nothing changes meaning with another button held:
 *
 *   Left stick     the board and the rotation. Left / right steers (always "stick right = turn right", also riding
 *                  switch), forward drops in at the start and, riding, leans onto the leading end: faster.
 *                  In the air sideways spins, down = backflip,
 *                  up = frontflip (the same on screen riding switch), a diagonal is both at once (cork, rodeo,
 *                  misty). Pushed right over in the crouch it winds that up for the take-off (half way still
 *                  steers). Let go to spot the landing.
 *                  On a log, sideways turns the board across a quarter, forward / back presses the nose or the tail
 *   Right stick    style. In the air it grabs, and the direction picks which grab, in eight even sectors; let go
 *                  to let go (near the snow the hand comes off by itself). On the snow it butters: up presses the
 *                  leading end, down the trailing one, and sideways swings the board round on it. On a rail the same:
 *                  a rail butter, the board spun round smoothly as far as the stick is held
 *   A (or RT)      the knees. Hold = crouch and charge, release = jump; held in the air = tuck (turns faster);
 *                  pressed as the snow arrives = bend into the landing and soak it up
 *   X              an Indy without the stick (a grab folds the rider up too: turns faster)
 *   LB / RB        super moves, in the air: hold LB = the leading foot out of its binding, RB = the trailing one;
 *                  LB with a grab = can-can; both with a grab = no-footer, with the right stick up (the nose) = Superman;
 *                  both without a grab = the board up overhead. Let go to strap back in
 *                  (near the snow the feet strap in by themselves). Both with the right stick down = the board as a guitar.
 *                  On a rail: one = a squat on one leg; both = a handstand, and then the right stick up = on one arm
 *                  with the board held out, down = the guitar, sideways = the handstand spins (Stunts.ts)
 *   LT             brake. In the air it brakes the rotation: the body lays out long and floats round slower
 *                  (with the stick let go it opens right up for the landing)
 *   Thrown rotation (`throws`): the crouch winds the left stick up, the take-off lets it go as one throw, and in
 *   the air the stick starts, stops and turns back nothing: pushed on into the spin it only pulls the arms in, against it opens them
 *   Y view   Menu restart   View next friend (in a room)   A after a fall: up at once   B skip the dream
 */

export interface PadButtonLike { readonly pressed: boolean; readonly value: number }
export interface PadActuatorLike {
  playEffect?(type: string, params: { startDelay?: number; duration: number; weakMagnitude: number; strongMagnitude: number }): unknown;
}
export interface PadLike {
  readonly id?: string;
  readonly axes: ArrayLike<number>;
  readonly buttons: ArrayLike<PadButtonLike>;
  readonly mapping?: string;
  readonly connected?: boolean;
  readonly vibrationActuator?: PadActuatorLike | null;
}
interface Vec3Like { x: number; y: number; z: number }
/** What the pad needs to see of the board (SnowboardPhysics fits). */
export interface PadRide {
  readonly state: { grounded: boolean; holding: boolean; crashed: boolean; switchStance: boolean; airTime: number; spinAngle?: number; rail?: unknown; forward: Vec3Like; velocity: Vec3Like };
  readonly speed: number;
  readonly lastSlip: number;
  readonly wobble: number;
  /** Seconds until the snow, in the air. */
  readonly timeToLand?: number;
}

export const PAD = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9 } as const;

const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

let standIn: PadLike | null = null;
/** A pad drawn on a touch screen (TouchControls): used when no real pad is connected. */
export function setStandInPad(pad: PadLike | null): void { standIn = pad; }

/** The first usable pad the browser reports (standard mapping preferred), else the touch screen's stand-in, or null. */
export function findPad(): PadLike | null {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return standIn;
  const pads = navigator.getGamepads();
  let other: PadLike | null = null;
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i];
    if (!p || !p.connected) continue;
    if (p.mapping === 'standard') return p as unknown as PadLike;
    // Headset controllers are not a game pad: body steering owns those.
    if (!other && p.mapping !== 'xr-standard' && p.axes.length >= 4 && p.buttons.length >= 10) other = p as unknown as PadLike;
  }
  return other ?? standIn;
}

/** Which of the eight even directions a stick points in, folded to a quarter: 0 sideways, 1 diagonal, 2 up or down. */
function sector(x: number, y: number): 0 | 1 | 2 {
  const a = Math.atan2(Math.abs(y), Math.abs(x));
  return a < Math.PI / 8 ? 0 : a > (3 * Math.PI) / 8 ? 2 : 1;
}

export interface PadTuning {
  /** Radial stick dead zone. */
  deadzone: number;
  /** Steering response curve exponent for the share that is not `even` (higher = more of it kept for the rim). */
  curve: number;
  /** Share of the steering that follows the stick evenly, 0..1 (0 = all on the curve: nothing happens near the centre). */
  even: number;
  /** How fast the edge follows the stick, per second (the board's own edge rate adds the weight). */
  edgeRate: number;
  /** Seconds of crouch for a full-power pop. */
  chargeTime: number;
  /** Seconds of held stick for a full-power spin. */
  windTime: number;
  /** Spin of a full cork against a flat spin (stick on the diagonal). */
  corkSpin: number;
  /** Board angle across the line of travel at full brake, rad. */
  brakeAngle: number;
  /** Share of the steering edge that reaches the board in the air (it lies flat for the landing). */
  airEdge: number;
  /** How strongly the landing is spotted when the spin stick is let go in the air, 0..1. */
  autoSpot: number;
  /** Deepest edge the stick alone asks for, 0..1 (the last bit is left to the physics and the brake). */
  maxEdge: number;
  /** Seconds the stick is smoothed over, so a nervous thumb does not shake the board. */
  smooth: number;
  /** Nose / tail weight the stick gives on the snow, 0..1. */
  press: number;
  /** How much the feet twist the board straight with the stick at low speed (fades out by 8 m/s), 0..1. */
  steer: number;
  /** Right stick travel where the press for a butter begins, 0..1 (full a quarter further). */
  butterAt: number;
}
export const DEFAULT_PAD: PadTuning = {
  deadzone: 0.16, curve: 3, even: 0.5, edgeRate: 8, chargeTime: 0.4, windTime: 0.4, corkSpin: 0.8, brakeAngle: STOP_ACROSS, airEdge: 0.3, autoSpot: 0.7,
  maxEdge: 0.85, smooth: 0.03, press: 0.4, steer: 0.3, butterAt: 0.35,
};
/** Strong turns (STRONG_TURNS in the physics): the thumb reaches the board a little sooner, half a push is more of a turn, and the rim is a deeper edge. */
export const STRONG_PAD: Partial<PadTuning> = { even: 0.6, edgeRate: 9, smooth: 0.03, maxEdge: 0.88 };
/** Thrown rotation: seconds of held stick for the hardest spin and flip, and seconds a wind-up outlasts the stick (thumb and jump button are never let go at once). */
const THROW_WIND = 0.55, THROW_WIND_FLIP = 0.35, THROW_KEEP = 0.35;
/**
 * Nobody hits the lip to the frame. A jump held up to it (let go at most LATE_JUMP s before, or pressed that soon after)
 * may still be wound up for LATE s of the air, faster than on the snow (LATE_WIND s for all of a spin, LATE_FLIP for a flip); and one let go too early,
 * that only gave a hop, is remembered for EARLY s: the next lip throws it.
 */
const LATE = 0.35, LATE_JUMP = 0.25, LATE_WIND = 0.3, LATE_FLIP = 0.15, EARLY = 0.8, HOP = 0.5;
/** Holding the stick forward this long is riding fast, not winding up a frontflip, s. */
const HABIT = 0.7;
/** How far the stick alone pulls a thrown rider's arms in or out, of a full tuck. */
const ARMS = 0.4;

/** Maps one pad frame onto rider intent. No allocation per sample. */
export class GamepadRider {
  readonly tune: PadTuning = { ...DEFAULT_PAD };
  /** The board the pad is riding; without it the pad still steers, minus brake, switch mirroring and spotting. */
  ride: PadRide | null = null;
  /** Injected in tests; the browser's pads otherwise. */
  source: () => PadLike | null = findPad;
  /** Played by touch: on a rail either foot key takes both feet out, and the left stick may pick the stunt. */
  eitherFoot = false;
  /** +1 regular, -1 goofy (set by DesktopController). */
  toeSign = 1;
  /** Spins and flips are thrown from the take-off (RiderInputState.thrown) instead of driven in the air. */
  throws = false;
  private keep = 0;
  /** Seconds since the jump was last held, and whether that was close enough to this take-off to belong to it; what the last jump threw, and how long ago. */
  private jumpAge = 9;
  private jumpTook = false;
  private lastSpin = 0;
  private lastFlip = 0;
  private lastAge = 9;
  /** True once the player has touched the pad; stays true while it is connected. */
  engaged = false;
  /** Pad seen this sample (may still be untouched). */
  pad: PadLike | null = null;

  private edge = 0;
  private foreAft = 0;
  private crouch = 0;
  private crouchHeld = false;
  private wound = 0;
  private woundFlip = 0;
  private wasAir = false;
  /** Spinning with the left stick is on in this air: set up in the crouch, or the stick was let go and pushed again. */
  private spinOpen = false;
  private spunAir = false;
  /** Flips on the left stick are on: it was pushed at the crouch or the take-off, or later, so a lean held out of habit never throws one. */
  private flipOpen = false;
  /** Seconds the left stick has been held forward or back. */
  private leanTime = 0;
  /** Steering fades back in after a landing with the spin still held, 0..1. */
  private steerIn = 1;
  /** The right stick has a hand on the board; it may grab (pushed in this air, not held over from a butter); it may butter (not held over from a grab). */
  private stickGrab = false;
  private grabOpen = false;
  private butterOpen = true;
  private bentInAir = false;
  private snowTime = 0;
  private lead = 1;
  private sx = 0;
  private wasEngaged = false;

  /** The edge the pad is asking for right now, -1..1. */
  get edgeNow(): number { return this.edge; }

  private stickX = 0;
  private stickY = 0;
  /** Radial dead zone with the travel rescaled, so the stick starts at zero right outside it. */
  private stick(x: number, y: number): void {
    const dz = this.tune.deadzone, m = Math.hypot(x, y);
    if (m <= dz) { this.stickX = this.stickY = 0; return; }
    const k = Math.min(1, (m - dz) / (0.96 - dz)) / m;
    this.stickX = clamp(x * k, -1, 1);
    this.stickY = clamp(y * k, -1, 1);
  }

  /** The button moment of a big slam: while it shows the face buttons are its own. */
  moment: SlamMoment | null = null;
  /** Face buttons pressed for the moment, one bit each: until they are let go they do nothing else. */
  eaten = 0;
  private faceWas = 0;
  private moments(b: PadLike['buttons']): void {
    const m = this.moment;
    let face = 0;
    for (let i = 0; i < 4; i++) if (b[i]?.pressed) face |= 1 << i;
    const fresh = face & ~this.faceWas;
    this.faceWas = face;
    this.eaten &= face;
    if (!m) return;
    m.busy = face;
    if (!fresh || !m.guarded) return;
    this.eaten |= fresh;
    for (let i = 0; i < 4; i++) if (fresh & (1 << i)) m.press(i);
  }

  /** On the snow after a jump let go too early: its throw is still wound up. */
  private early = false;
  private remember(dt: number, air: boolean, railed: boolean, pop: number, held: boolean, airTime: number): void {
    this.lastAge += dt;
    if (pop > 0) { this.lastSpin = this.wound; this.lastFlip = this.woundFlip; this.lastAge = 0; }
    // A real air, a turn that came round, or a new wind-up: that one is done with.
    if (railed || held || (air && (airTime > HOP || Math.abs(this.ride?.state.spinAngle ?? 0) > 1))) this.lastAge = 9;
    this.early = !air && !railed && pop === 0 && this.lastAge < EARLY;
    if (this.early) { this.wound = this.lastSpin; this.woundFlip = this.lastFlip; }
  }

  /** Merge the pad into `out` (already filled by the keyboard). Returns true when the pad is driving. */
  apply(dt: number, out: RiderInputState): boolean {
    const pad = (this.pad = this.source());
    if (!pad) {
      if (this.wasEngaged) { out.pivot = 0; out.spot = 0; delete out.flip; delete out.spin; }
      this.engaged = this.wasEngaged = false;
      this.edge = this.foreAft = this.crouch = this.wound = this.woundFlip = 0;
      this.crouchHeld = false;
      this.jumpAge = this.lastAge = 9;
      return false;
    }
    const t = this.tune, b = pad.buttons, ride = this.ride, st = ride?.state;
    const val = (i: number): number => b[i]?.value ?? 0;
    this.moments(b);
    const down = (i: number): boolean => (b[i]?.pressed ?? false) && (i > 3 || (this.eaten & (1 << i)) === 0);

    this.stick(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
    // A short low-pass takes thumb tremor and stick snap-back out of the steering.
    this.sx += (this.stickX - this.sx) * Math.min(1, dt / Math.max(1e-3, t.smooth));
    if (this.stickX === 0 && Math.abs(this.sx) < 0.01) this.sx = 0;
    const lx = this.sx, lxNow = this.stickX, lyNow = this.stickY; // (tricks want the thumb itself, unsmoothed)
    // Steering sideways must not throw a flip: the fore/aft axis only wakes outside a cone round the X axis.
    const ly = -Math.sign(this.stickY) * Math.max(0, Math.abs(this.stickY) - 0.3 * Math.abs(lx));
    this.stick(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
    const gx = this.stickX, gy = -this.stickY, push = Math.min(1, Math.hypot(gx, gy));
    const lt = clamp((val(PAD.LT) - 0.06) / 0.9, 0, 1);
    const rt = Math.max(clamp((val(PAD.RT) - 0.06) / 0.9, 0, 1), down(PAD.A) ? 1 : 0);
    const button = down(PAD.X);

    // Which end leads: steering is mirrored riding switch, so the stick always turns the way it points.
    if (st && (st.grounded || st.holding)) {
      const f = st.forward, v = st.velocity, sp = Math.hypot(v.x, v.z);
      if (sp > 1) {
        const along = (f.x * v.x + f.z * v.z) / sp;
        if (Math.abs(along) > 0.35) this.lead = along < 0 ? -1 : 1;
      } else this.lead = st.switchStance ? -1 : 1;
    }
    if (!this.engaged && (lx !== 0 || ly !== 0 || push > 0 || lt > 0 || rt > 0 || button || down(PAD.LB) || down(PAD.RB))) this.engaged = true;
    if (!this.engaged) return false;
    this.wasEngaged = true;

    const air = st ? !st.grounded && !st.holding : false;
    const railed = !!st?.rail;
    this.snowTime = air ? 0 : this.snowTime + dt;
    const airTime = air ? st!.airTime : 0;
    if (air && !railed) {
      if (!this.wasAir) { this.spinOpen = this.wound !== 0 || this.crouchHeld; this.spunAir = false; }
      // Steering held over the edge is not a spin, unless it stays held into a real air.
      if (Math.abs(lx) < 0.25 || airTime > 0.45) this.spinOpen = true;
    } else if (this.wasAir) { this.steerIn = this.spunAir ? 0 : 1; this.spunAir = false; }
    this.wasAir = air && !railed;
    this.steerIn = Math.abs(lx) < 0.15 && Math.abs(lyNow) < 0.15 ? 1 : Math.min(1, this.steerIn + dt / 0.5);
    let feet = air ? (out.feet ?? 0) | (down(PAD.LB) ? 1 : 0) | (down(PAD.RB) ? 2 : 0) : 0;
    // (a thumb has no room for two keys and a stick: on a rail either foot key takes both feet out)
    if (railed && feet && this.eitherFoot) feet = 3;
    // The right stick: a grab in the air, a butter on the snow. Held from one into the other it waits to be let go first.
    if (air && !railed) {
      if (!this.grabOpen && (push < 0.25 || airTime > 0.45)) this.grabOpen = true;
      const landing = airTime > 0.3 && (ride!.timeToLand ?? 1) < 0.15;
      this.stickGrab = this.grabOpen && airTime > 0.1 && !landing && push > (this.stickGrab ? 0.3 : 0.45);
      if (airTime > 0.3) this.butterOpen = false;
    } else this.stickGrab = this.grabOpen = false;
    if (push < 0.25) this.butterOpen = true;
    const grab = button || this.stickGrab;
    const lean = (!air || railed) && this.butterOpen ? clamp((push - t.butterAt) / 0.25, 0, 1) : 0;
    const swing = sector(gx, gy) < 2 ? gx : 0;

    // Carve. The curve gives fine control round the centre and the full edge at the rim.
    // Half of it follows the stick evenly, so a small push is already a small correction and the same push is always
    // the same turn; the rest comes in toward the rim, where the deep carves are.
    const ax = Math.abs(lx);
    let edgeT = Math.sign(lx) * (t.even * ax + (1 - t.even) * Math.pow(ax, t.curve)) * t.maxEdge * this.toeSign * this.lead;
    let faT = ly;
    let pivot = 0;
    let spot = 0;

    // Crouch and pop: the trigger is the knees. Release fires the stored spring.
    const held = this.crouchHeld ? rt > 0.25 : rt > 0.35;
    let pop = 0;
    if (held) this.crouch = Math.min(1, this.crouch + (dt / t.chargeTime) * Math.max(0.5, rt));
    else {
      // Knees bent in the air for the landing: coming back up out of that is not a jump.
      if (this.crouchHeld && !(this.bentInAir && !air && this.snowTime < 0.5)) pop = 0.4 + 0.6 * this.crouch;
      this.crouch = Math.max(0, this.crouch - dt * 6);
    }
    if (held && !this.crouchHeld) this.bentInAir = air && !railed;
    this.crouchHeld = held;
    this.jumpAge = held ? 0 : this.jumpAge + dt;
    if (!air) this.jumpTook = false;
    else if (airTime < LATE_JUMP && this.jumpAge < LATE_JUMP) this.jumpTook = true;
    // The take-off is not over yet: this jump may still be wound up.
    const late = this.throws && air && !railed && airTime < LATE && this.jumpTook;

    // Spin: the stick winds the shoulders (+ wind-up spins left, so stick right is negative).
    // The longer it is held before the pop, the more spin goes into the take-off.
    // A spin takes a clear push, past half way: up to there the stick only steers, on the snow and over every bump.
    // (A flip is thrown by a shorter push than a spin: up and down the stick does not steer.)
    const tiltL = sector(lxNow, lyNow), far = Math.hypot(lxNow, lyNow);
    const wide = clamp(!this.throws ? (far - 0.55) / 0.3 : tiltL > 0 ? (far - 0.4) / 0.35 : (far - 0.55) / 0.4, 0, 1);
    this.leanTime = Math.abs(lyNow) < 0.3 ? 0 : this.leanTime + dt;
    if (!held && !air && pop === 0) this.flipOpen = false;
    else if (this.leanTime < (this.throws ? HABIT : 0.3) || (this.throws && lyNow > 0)) this.flipOpen = true;
    const flipL = this.flipOpen && tiltL > 0 && (held || (air && !railed)) ? Math.sign(lyNow) * -wide : 0;
    const ry = flipL;
    const side = tiltL < 2 ? Math.sign(lxNow) * wide : 0;
    let spinX = 0;
    if (railed) spinX = Math.abs(lx) > 0.4 ? lx : 0; // (the right stick butters the board round instead, below)
    else if (air) spinX = this.spinOpen || late ? side : 0;
    else if (held) spinX = side;
    const turnL = Math.max(Math.abs(spinX), Math.abs(flipL));
    if (ry !== 0) spinX *= t.corkSpin;
    if (air && (spinX !== 0 || ry !== 0)) this.spunAir = true;
    const windT = -spinX;
    const k = Math.min(1, dt / (late ? LATE_WIND : this.throws ? THROW_WIND : t.windTime));
    const kf = this.throws ? Math.min(1, dt / (late ? LATE_FLIP : THROW_WIND_FLIP)) : k;
    this.keep = this.throws && turnL === 0 ? this.keep + dt : 0;
    // (In the air a throw is spent: what the stick does there is no wind-up. Only a jump let go a touch late still has it.)
    const kept = this.throws && (air && !railed ? airTime < LATE && !(late && turnL > 0) : this.keep > 0 && this.keep < THROW_KEEP && (held || pop > 0));
    if (kept) { /* as it was */ }
    else this.wound = windT === 0 ? this.wound * Math.max(0, 1 - dt * 10) : clamp(this.wound + Math.sign(windT - this.wound) * Math.min(Math.abs(windT - this.wound), k), -1, 1);

    if (kept) { /* as it was */ }
    else this.woundFlip = ry === 0 ? this.woundFlip * Math.max(0, 1 - dt * 10) : clamp(this.woundFlip + clamp(-ry - this.woundFlip, -kf, kf), -1, 1);
    if (this.throws) this.remember(dt, air, railed, pop, held, airTime);
    let flip = 0;

    if (railed) {
      // On a log the left stick balances and presses the nose or the tail, and sideways it turns the board; the right stick does the same.
      spot = 0;
      if (spinX !== 0) edgeT = 0;
      // The right stick butters on the rail as on the snow: up / down presses the nose or the tail,
      // sideways spins the board round on it, smoothly, as far and as fast as it is pushed.
      if (lean > 0 && Math.abs(gy) > 0.35) faT = Math.sign(gy) * lean;
      pivot = lean > 0 && Math.abs(gx) > 0.25 ? Math.sign(gx) * clamp((Math.abs(gx) - 0.25) / 0.6, 0, 1) : 0;
      if (feet === 3) {
        // Both feet out the stick picks the stunt (Stunts.ts): up, down, or sideways to spin. By touch the left one does too.
        const px = this.eitherFoot && push < 0.25 ? lxNow : gx, py = this.eitherFoot && push < 0.25 ? -lyNow : gy;
        faT = Math.abs(py) > 0.45 && Math.abs(py) >= Math.abs(px) ? Math.sign(py) : 0;
        pivot = faT === 0 && Math.abs(px) > 0.35 ? Math.sign(px) * clamp((Math.abs(px) - 0.25) / 0.6, 0, 1) : 0;
        spinX = 0;
      }
      const thrown = this.throws && pop > 0; // (let go this very step: the wind-up goes with it)
      if (!held && !thrown) this.wound = feet === 3 ? 0 : windT; // turning the board is a flick, nothing to wind up
      flip = held || thrown ? this.woundFlip : 0;
    } else if (air) {
      // The board lies flat in the air unless a grab is being tweaked.
      // Only in a real air: the board skips over bumps all the time, and steering must not cut out there.
      const real = clamp((st!.airTime - 0.18) / 0.15, 0, 1);
      if (!grab) edgeT *= (1 - (1 - t.airEdge) * real) * (1 - Math.min(1, Math.abs(spinX)));
      else {
        // Eight even sectors, so every grab has the same room on the stick. Sideways, how far it is pushed is the tweak.
        const far = push, part = sector(gx, gy);
        edgeT = far === 0 || part === 2 ? 0 : Math.sign(gx) * (part === 1 || far > 0.8 ? 1 : 0.6) * this.toeSign * this.lead;
        faT = far === 0 || part === 0 ? 0 : Math.sign(gy) * (0.7 + 0.3 * far);
      }
      // Stick let go = the rider opens up and looks for the snow; LT forces it.
      spot = spinX === 0 && ry === 0 ? Math.max(lt, t.autoSpot) * real : 0;
      // A flip is a decision: a stick already forward out of habit at the take-off stays a lean (flipOpen).
      flip = -ry;
      if (!grab) faT = clamp(faT, -0.4, 0.4);
    } else if (st && !st.holding) {
      // On the snow the stick only shifts a little weight; the board stays calm under it.
      // The right stick is a full press on one end (pushed straight to the side, on the leading one).
      // Forward is always toward the end that leads (also riding switch): the charge, which rides faster.
      faT *= t.press * (1 - lean) * this.steerIn * this.lead;
      faT += (gy < -0.2 ? -1 : 1) * lean * this.lead;
      if (!held && pop === 0 && !this.early) this.wound = this.woundFlip = 0;
      flip = this.woundFlip;
      // The instant answer: the feet turn the board a little the moment the stick moves; the edge then carries the turn.
      // Only when slow, where the edge alone turns lazily. At cruising speed the carve answers by itself and a
      // twisted board just skids sideways, so the twist fades out there.
      pivot = Math.sign(lx) * Math.pow(Math.abs(lx), t.curve) * t.steer * (1 - clamp((ride.speed - 3) / 5, 0, 1));
      // Pressed on one end, either stick pushed sideways swings the flat board round on it instead of carving: a butter.
      pivot += ((swing !== 0 ? swing : lx) - pivot) * lean;
      edgeT *= (1 - lean) * this.steerIn;
      pivot *= this.steerIn;
      // Pushed right over in the crouch the stick winds the spin, and the board runs straight at the lip.
      if (held) { const off = this.throws ? Math.min(1, turnL * 3) : turnL; edgeT *= 1 - off; pivot *= 1 - off; faT *= 1 - Math.abs(flipL); }
      if (lt > 0 && ride.speed > 1.5) {
        // Brake: swing the board heel-side across the line of travel and stand on the heel edge.
        const f = st.forward, v = st.velocity;
        // Signed angle from travel to the toe side (toe = forward x up), about +Y.
        const tx = -f.z, tz = f.x;
        const a = Math.atan2(v.z * tx - v.x * tz, v.x * tx + v.z * tz);
        // A light squeeze holds a small skid angle; pulled through, the board is thrown right across: the stop.
        const want = (a > 0 ? 1 : -1) * (90 * DEG - t.brakeAngle * lt);
        const on = Math.min(1, lt * 3);
        pivot = pivot * (1 - on) - stopThrow(want - a) * on;
        edgeT = edgeT * (1 - on) - Math.max(lt, on * 0.6);
      }
    }

    const step = t.edgeRate * dt;
    this.edge += clamp(edgeT - this.edge, -step, step);
    this.foreAft += (faT - this.foreAft) * Math.min(1, dt * 10);

    const thrown = this.throws && air && !railed;
    // Merge: whatever the pad is doing wins over idle keys.
    if (Math.abs(this.edge) > 0.01 || lx !== 0) out.edge = clamp(this.edge, -1, 1);
    if (Math.abs(this.foreAft) > 0.01) out.foreAft = this.foreAft;
    out.compression = Math.max(out.compression, this.crouch);
    out.pop = Math.max(out.pop, pop);
    if (Math.abs(this.wound) > 0.01 && !(thrown && pop === 0 && !late)) out.windup = this.wound;
    out.thrown = this.throws;
    out.spin = air && !railed && !thrown ? windT : 0;
    if (thrown) { flip = pop > 0 || late ? this.woundFlip : 0; spot = 0; }
    // Stick down = backflip. Seen down the line of travel: riding switch the board's own nose points back up the hill.
    out.flip = Math.abs(flip) > 0.01 ? flip * this.lead : 0;
    out.pivot = pivot;
    out.spot = spot;
    // LT in the air lays the body out long: the rotation floats round slower (A / RT tucks it up: faster).
    out.style = air && !railed ? -lt : 0;
    if (thrown && lt === 0) out.style = clamp(-side * Math.sign(st!.spinAngle ?? 0), -1, 1) * ARMS;
    if (grab) out.grab = 1;
    // Super moves: the bumpers are the feet, in the air and on rails.
    out.feet = feet;
    out.assist = 1;
    return true;
  }
}

/**
 * The pad beyond steering: menu buttons and rumble. One per page; call frame() every rendered frame.
 * Rumble is sparse on purpose (see RideHaptics): the edge gripping, a tick each half spin, a deep warning, one hit for a fall.
 * Nothing on a landing.
 */
export class GamepadPlay {
  /** 0 = no rumble, 1 = default. */
  gain = 1;
  /** Held this frame. */
  restart = false;
  /** A pressed anew after a fall: get up now (or, with the run over, ride again). */
  up = false;
  skip = false;
  /** Any button but Menu was pressed anew this frame. */
  pressed = false;
  /** Buttons down last frame, one bit each. */
  private buttonsWas = 0;
  private viewWas = false;
  private friendWas = false;
  private friendHit = false;
  private dialWas = 0;
  private dialHit = 0;
  private aWas = false;
  private aFresh = false;
  private viewHit = false;
  private firstUse = false;
  private seenEngaged = false;
  private pulseWeak = 0;
  private pulseStrong = 0;
  private pulseLeft = 0;
  private acc = 0;
  private readonly spins = new SpinTicks();
  /** Last continuous output (tests, diagnostics). */
  weak = 0;
  strong = 0;
  /** Spin ticks played so far (tests, diagnostics). */
  ticks = 0;

  constructor(private readonly rider: GamepadRider, bus: EventBus, private readonly ride: PadRide) {
    rider.ride = ride;
    bus.on('rockTouch', (e) => this.warn(e.strength, 0.15));
    bus.on('bail', () => this.pulse(FEEL.hitWeak, FEEL.hitStrong, FEEL.hitTime));
  }

  /** One-shot thump layered over the grain: the fall. */
  pulse(weak: number, strong: number, seconds: number): void {
    this.pulseWeak = Math.max(this.pulseLeft > 0 ? this.pulseWeak : 0, Math.min(1, weak));
    this.pulseStrong = Math.max(this.pulseLeft > 0 ? this.pulseStrong : 0, Math.min(1, strong));
    this.pulseLeft = Math.max(this.pulseLeft, seconds);
  }

  /** Danger close by (running snow, rock): a deep, soft rumble on the heavy motor alone. strength 0..1. */
  warn(strength: number, seconds: number): void {
    this.pulse(0, warnLevel(strength), seconds);
  }

  /** True once: Y was pressed since the last call. */
  takeView(): boolean { const h = this.viewHit; this.viewHit = false; return h; }
  /** True once: View (Select) was pressed since the last call. */
  takeFriend(): boolean { const h = this.friendHit; this.friendHit = false; return h; }
  /** Once per press of the D-pad: 1 = next radio station (right), 3 = headlamp on / off (left), 2 = radio on / off (up), else 0. Down is strap in / out (OnFoot). */
  takeRadio(): number { const h = this.dialHit; this.dialHit = 0; return h; }
  /** True once: the player picked the pad up for the first time. */
  takeFirstUse(): boolean { const h = this.firstUse; this.firstUse = false; return h; }

  /** `enabled` false (in the headset) silences the pad. */
  frame(dt: number, enabled = true): void {
    const pad = enabled ? findPad() : null;
    this.restart = this.up = this.skip = this.pressed = false;
    if (!pad) { this.buttonsWas = 0; this.viewWas = this.friendWas = false; this.dialWas = 0; this.pulseLeft = 0; this.seenEngaged = false; return; }
    const down = (i: number): boolean => pad.buttons[i]?.pressed ?? false;
    let buttons = 0;
    for (let i = 0; i < pad.buttons.length; i++) if (i !== PAD.MENU && down(i)) buttons |= 1 << i;
    this.pressed = (buttons & ~this.buttonsWas) !== 0;
    this.buttonsWas = buttons;
    // Only pressed anew after the fall: a crouch held into the crash must not skip it.
    const a = down(PAD.A);
    if (!this.ride.state.crashed) this.aFresh = false;
    else if (a && !this.aWas) this.aFresh = true;
    this.aWas = a;
    this.restart = down(PAD.MENU);
    const friend = down(PAD.VIEW);
    if (friend && !this.friendWas) this.friendHit = true;
    this.friendWas = friend;
    const dial = down(15) ? 1 : down(14) ? 3 : down(12) ? 2 : 0;
    if (dial !== 0 && this.dialWas === 0) this.dialHit = dial;
    this.dialWas = dial;
    this.up = a && this.aFresh;
    const quiet = this.rider.moment?.guarded ?? false; // (the button moment has them)
    this.skip = down(PAD.B) && !quiet && (this.rider.eaten & 2) === 0;
    const y = down(PAD.Y);
    if (y && !this.viewWas && !quiet) this.viewHit = true;
    this.viewWas = y;
    if (this.rider.engaged && !this.seenEngaged) this.firstUse = true;
    this.seenEngaged ||= this.rider.engaged; // (put down for the keys and taken up again is not a first time)

    // Rumble only for a player who is actually holding the pad.
    const r = this.ride, s = r.state;
    let weak = 0, strong = 0;
    if (this.rider.engaged && this.gain > 0) {
      // Quiet by default: nothing riding straight, a fine grain that grows with the edge and the speed.
      if (s.grounded && !s.holding && !s.crashed) weak = FEEL.grainPad * gripGrain(this.rider.edgeNow, r.speed, r.lastSlip);
      if (this.pulseLeft > 0) { weak = Math.max(weak, this.pulseWeak); strong = Math.max(strong, this.pulseStrong); }
    }
    this.pulseLeft = Math.max(0, this.pulseLeft - dt);
    const tick = this.spins.step(!s.grounded && !s.crashed && !s.rail, s.spinAngle ?? 0) && this.rider.engaged && this.gain > 0;
    // Anything too faint to feel is truly off: riding straight is silent.
    this.weak = weak * this.gain < 0.02 ? 0 : Math.min(1, weak * this.gain);
    this.strong = strong * this.gain < 0.02 ? 0 : Math.min(1, strong * this.gain);
    // Overlapping effects make one even rumble; restarting them too often is itself felt as a stutter.
    this.acc -= dt;
    if (tick) this.ticks++;
    else if (this.acc > 0) return;
    // A tick is its own short effect on the light motor; the even rumble picks up again right after it.
    this.acc = tick ? FEEL.tickMs / 1000 : 0.1;
    if (!tick && this.weak === 0 && this.strong === 0) return;
    try {
      const fx = pad.vibrationActuator?.playEffect?.('dual-rumble', tick ? this.tickFx(Math.max(this.weak, Math.min(1, FEEL.tick * this.gain)), this.strong) : this.evenFx(this.weak, this.strong));
      if (fx && typeof (fx as Promise<unknown>).catch === 'function') (fx as Promise<unknown>).catch(() => {});
    } catch { /* no actuator on this pad or browser */ }
  }

  // Reused effect records: nothing is allocated while riding.
  private readonly even = { startDelay: 0, duration: 220, weakMagnitude: 0, strongMagnitude: 0 };
  private readonly short = { startDelay: 0, duration: FEEL.tickMs, weakMagnitude: 0, strongMagnitude: 0 };
  private evenFx(weak: number, strong: number): PadEffect { this.even.weakMagnitude = weak; this.even.strongMagnitude = strong; return this.even; }
  private tickFx(weak: number, strong: number): PadEffect { this.short.weakMagnitude = weak; this.short.strongMagnitude = strong; return this.short; }
}

type PadEffect = { startDelay?: number; duration: number; weakMagnitude: number; strongMagnitude: number };

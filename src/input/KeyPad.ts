import type { SlamMoment } from '../physics/SlamMoment';
import { PAD, type PadLike, type PadRide } from './GamepadInput';

/**
 * Keyboard and mouse buttons as a pad: they fill in the sticks and buttons an Xbox pad reports, so the keys ride
 * the very same mapping, physics and tricks (GamepadInput.ts), also riding switch. The mouse itself steers by
 * looking (GazeSteer.ts), beside this.
 *
 *   A / D, arrows   steer; in the air (or held in the crouch) spin
 *   W / S, arrows   lean forward = faster / back; pressed in the air or the crouch: frontflip / backflip
 *   Space           hold = crouch, let go = jump; in the air tuck, near the snow bend into the landing
 *   E, right mouse  grab. A direction pressed while it is held picks which one (none = Indy); on the snow it butters
 *   Q               brake; in the air lay out long, turn slower
 *   F               the feet: a no-footer. With W only the leading foot, with S only the trailing one, with Space the board up in the hands;
 *                   E + S, then F: the board as a guitar. On a rail: a handstand, W on one arm, S the guitar, A / D spinning
 *
 * One rule sorts the direction keys out: a key belongs to what was held when it went down. One already down goes on
 * turning the rider while E or F joins it; one pressed after E picks the grab and turns nothing.
 */
type Role = 'move' | 'grab' | 'feet';
type Way = 'left' | 'right' | 'up' | 'down';
const WAYS: Readonly<Record<string, Way>> = { KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down' };
const CODES = Object.keys(WAYS);
export const RIGHT_MOUSE = 'Mouse2';
const ACTIONS = new Set(['Space', 'KeyE', 'KeyQ', 'KeyF', RIGHT_MOUSE]);
/** The keys of the button moment, in the pad's order A, B, X, Y. */
export const MOMENT_KEYS: readonly string[] = ['Space', 'KeyQ', 'KeyE', 'KeyX'];
export const isRideKey = (code: string): boolean => code in WAYS || ACTIONS.has(code);

/** A steering key goes straight to a comfortable carve, and held sinks to the deepest edge over DEEPEN seconds (?turns=0: the turns as they were). */
const CARVE = 0.74, DEEPEN = 0.9;
/** The same for strong turns, and how fast the key pushes the stick over and brings it back (or across), per second. */
const STRONG_CARVE = 0.8, STRONG_DEEPEN = 0.6, PUSH = 4.5, BACK = 8, STRONG_PUSH = 6.3, STRONG_BACK = 9.5;
/** In the crouch a short press still steers (below where the stick winds a spin); held this long it winds: pressed in the crouch, or brought into it from a turn. */
const STEER_ONLY = 0.52, WIND = 0.15, WIND_TURN = 0.45;
/** A key tapped so shortly that it was up again before the ride looked (a slow picture) still counts for one step, if that comes within this many ms. */
const TAP_COUNTS = 300;
/** Seconds in the air before the hands go down, and before the snow when they let go. */
const GRAB_FROM = 0.12, GRAB_UNTIL = 0.2;

export class KeyPad {
  readonly pad: PadLike & { readonly axes: Float32Array; readonly buttons: { pressed: boolean; value: number }[] };
  /** The keys steer right now (the mouse look goes along instead of steering). */
  steering = false;
  /** Strong turns, the normal ones: a key is a firm push of the stick, not a slow one (?turns=0). */
  strong = true;
  private readonly held = new Set<string>();
  private readonly roles = new Map<string, Role>();
  /** Pressed since the last step; and those of them let go again since, with the time. */
  private readonly unseen = new Set<string>();
  private readonly tapped = new Map<string, number>();
  private last: 'grab' | 'feet' = 'grab';
  private x = 0;
  private side = 0;
  private sideTime = 0;
  private crouched = false;
  /** Seconds the side key still needs in the crouch until it winds the spin. */
  private windLeft = 0;
  private brake = 0;
  private buttered = false;

  constructor() {
    const buttons: { pressed: boolean; value: number }[] = [];
    for (let i = 0; i < 17; i++) buttons.push({ pressed: false, value: 0 });
    this.pad = { axes: new Float32Array(4), buttons, mapping: 'standard', connected: true };
  }

  /** The button moment of a big slam: while it shows Space, Q, E and X are its own, and nothing else until let go. */
  moment: SlamMoment | null = null;
  private readonly eaten = new Set<string>();

  has(code: string): boolean { return this.held.has(code) && !this.tapped.has(code); }
  /** Forward 1, back -1, neither 0: what W and S ask for in this step. */
  lean = 0;

  down(code: string): void {
    if (this.tapped.has(code)) this.release(code);
    if (this.held.has(code) || this.eaten.has(code)) return; // (the keyboard repeats a held key)
    const face = MOMENT_KEYS.indexOf(code);
    if (face >= 0 && this.moment?.guarded) { this.eaten.add(code); this.moment.press(face); return; }
    this.held.add(code);
    this.unseen.add(code);
    if (code === 'KeyE' || code === RIGHT_MOUSE) this.last = 'grab';
    else if (code === 'KeyF') this.last = 'feet';
    const way = WAYS[code];
    if (!way) return;
    const grab = this.grabHeld, feet = this.held.has('KeyF') && (way === 'up' || way === 'down');
    this.roles.set(code, grab && feet ? this.last : grab ? 'grab' : feet ? 'feet' : 'move');
  }

  up(code: string): void {
    this.eaten.delete(code);
    if (this.unseen.has(code)) this.tapped.set(code, performance.now()); else this.release(code);
  }

  private release(code: string): void {
    this.held.delete(code);
    this.roles.delete(code);
    this.unseen.delete(code);
    this.tapped.delete(code);
  }

  /** The keys tapped since the last step, let go now; `old`: only those tapped too long ago to count (nobody rode meanwhile). */
  private endTaps(old: boolean): void {
    const now = performance.now();
    this.tapped.forEach((at, code) => { if (!old || now - at > TAP_COUNTS) this.release(code); });
  }

  /** Every key let go (the menu came up, the window lost the keyboard: their release is never heard). */
  letGo(): void {
    this.held.clear();
    this.unseen.clear();
    this.tapped.clear();
    this.eaten.clear();
    this.roles.clear();
  }

  private get grabHeld(): boolean { return this.held.has('KeyE') || this.held.has(RIGHT_MOUSE); }

  /** -1, 0 or 1: the keys of this role, one way against the other. */
  private axis(role: Role, neg: Way, pos: Way): number {
    let n = false, p = false;
    for (let i = 0; i < CODES.length; i++) {
      const c = CODES[i]!;
      if (this.roles.get(c) !== role) continue;
      if (WAYS[c] === neg) n = true; else if (WAYS[c] === pos) p = true;
    }
    return (p ? 1 : 0) - (n ? 1 : 0);
  }

  /** The same whatever the keys were pressed for: with the feet out on a rail there is only one thing to pick. */
  private any(neg: Way, pos: Way): number {
    let n = 0, p = 0;
    for (let i = 0; i < CODES.length; i++) { const c = CODES[i]!; if (this.held.has(c)) { if (WAYS[c] === neg) n = 1; else if (WAYS[c] === pos) p = 1; } }
    return p - n;
  }

  private set(i: number, v: number): void {
    const b = this.pad.buttons[i]!;
    b.value = v;
    b.pressed = v > 0.5;
  }

  /** The pad for this step. `start`: lean onto the nose (1) or the tail (-1) whatever is pressed (setting off after a click or a tap). */
  step(dt: number, ride: PadRide | null, start: number): void {
    if (this.tapped.size > 0) this.endTaps(true);
    const st = ride?.state, rail = !!st?.rail;
    const air = !!st && !st.grounded && !st.holding && !rail, airTime = air ? st.airTime : 0;
    const grab = this.grabHeld, feet = this.held.has('KeyF'), crouch = this.held.has('Space');
    // A direction whose E or F was let go is a steering key again; not in mid-air, where it would start a spin or a flip.
    if (!air) for (let i = 0; i < CODES.length; i++) {
      const r = this.roles.get(CODES[i]!);
      if (r === 'grab' && !grab || r === 'feet' && !feet) this.roles.set(CODES[i]!, 'move');
    }

    const side = this.axis('move', 'left', 'right'), lean = start || (this.lean = this.axis('move', 'down', 'up'));
    const snowCrouch = crouch && !air && !rail;
    if (side !== this.side) { this.sideTime = 0; this.windLeft = WIND; } else this.sideTime += dt;
    if (snowCrouch && !this.crouched && side !== 0) this.windLeft = this.sideTime < WIND ? WIND : WIND_TURN;
    if (snowCrouch) this.windLeft -= dt;
    this.side = side;
    this.crouched = snowCrouch;
    this.steering = side !== 0 && !air;

    const carve = this.strong ? STRONG_CARVE : CARVE;
    const all = air || rail || snowCrouch && this.windLeft <= 0;
    const want = side * (all ? 1 : snowCrouch ? STEER_ONLY : carve + (1 - carve) * Math.min(1, this.sideTime / (this.strong ? STRONG_DEEPEN : DEEPEN)));
    const rate = (all ? 12 : side === 0 || side * this.x < 0 ? (this.strong ? STRONG_BACK : BACK) : this.strong ? STRONG_PUSH : PUSH) * dt;
    this.x += Math.max(-rate, Math.min(rate, want - this.x));

    const axes = this.pad.axes;
    axes[0] = this.x;
    // Riding, the turn comes first: leaning forward through it must not take edge away.
    axes[1] = -lean * (side !== 0 && !air && !crouch ? 0.5 : 1);
    const gx = grab ? this.axis('grab', 'left', 'right') : 0, gy = grab ? this.axis('grab', 'down', 'up') : 0;
    const foot = this.axis('feet', 'down', 'up'), stunt = rail && feet;
    // On a rail with the feet out the direction keys pick the stunt, as the right stick does.
    axes[2] = stunt ? this.any('left', 'right') : gx;
    axes[3] = stunt ? -this.any('down', 'up') : -gy;
    if (stunt) axes[0] = axes[1] = this.x = 0;

    // A butter held over a lip is not a grab yet: only once it is a real air.
    if (!air) this.buttered = gx !== 0 || gy !== 0; else if (airTime > 0.45) this.buttered = false;
    const hands = (grab || feet) && airTime > GRAB_FROM && (ride!.timeToLand ?? 1) > GRAB_UNTIL && !this.buttered;
    const boardUp = feet && crouch && !grab;
    this.set(PAD.X, hands && !boardUp ? 1 : 0);
    this.set(PAD.LB, stunt || (feet && air && foot >= 0) ? 1 : 0);
    this.set(PAD.RB, stunt || (feet && air && foot <= 0) ? 1 : 0);

    this.set(PAD.A, crouch ? 1 : 0);
    this.brake = !this.held.has('KeyQ') ? 0 : Math.min(1, Math.max(0.35, this.brake + dt / 0.6));
    this.set(PAD.LT, this.brake);
    this.unseen.clear();
    if (this.tapped.size > 0) this.endTaps(false);
  }

  /** How hard the brake is on, 0..1. */
  get braking(): number { return this.brake; }
}

import * as THREE from 'three';
import { FlightHints } from '../heli/FlightHints';
import { FlightInput } from '../heli/FlightInput';
import type { Ropeway } from '../living/Ropeway';
import { Doing, type Motion } from '../net/Motion';
import { CABIN_FLOOR, CHAIR_SEAT } from './Carriers';

/**
 * Up the mountain on the gondola or the chairlift, the same on every device: stop on the valley
 * station's deck and the next carrier takes you, board on. You sit in it all the way (the picture
 * blinks instead of a walk through the door), and at the top you roll off down the ramp. The two
 * buttons are the helicopter's: one goes straight to the top, the other jumps off a chair.
 *
 * The rider in the seat is the game's own rider: while you ride, physics stands still and its board
 * goes with the carrier (as on the helicopter's skid), so mountain, friends and headset follow.
 */
export interface LiftLine { way: Ropeway; chair: boolean }

/** Where the board hangs in the carrier's own frame (+z ahead), feet a seat's depth in front of the hips. */
const ON_CHAIR = new THREE.Vector3(0.27, CHAIR_SEAT - 0.44, 0.5), IN_CABIN = new THREE.Vector3(0, CABIN_FLOOR + 0.05, -0.4);
/** Slower than this for so long on the deck: the rider wants to go up. */
const STILL = 1.6, WAIT = 1.1;
/** Seconds the controls stay on the screen. */
const TOLD = 9;
const TEXT = {
  keys: { chair: 'Space jump off   ·   H straight to the top', cabin: 'H straight to the top' },
  pad: { chair: 'A jump off   ·   X straight to the top', cabin: 'X straight to the top' },
  touch: { chair: 'JUMP off   ·   SKIP straight to the top', cabin: 'SKIP straight to the top' },
  headset: { chair: 'B: jump off.   Y: straight to the top.', cabin: 'Y: straight to the top.' },
  barehands: { chair: 'Raise one hand to jump off.', cabin: 'Enjoy the view.' },
} as const;

export class LiftRide {
  readonly input = new FlightInput();
  /** The board in the seat (world), how fast it goes, which way it travels (level), and the carrier's own up. */
  readonly at = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  readonly ahead = new THREE.Vector3(0, 0, -1);
  readonly up = new THREE.Vector3(0, 1, 0);
  /** For the headset's panel: what to say now, or null. */
  note: { title: string; body: string } | null = null;
  private line: LiftLine | null = null;
  private i = -1;
  private stood = 0;
  private time = 0;
  private readonly hints: FlightHints;
  private readonly camAt = new THREE.Vector3();
  private readonly v = new THREE.Vector3();

  constructor(private readonly lines: readonly LiftLine[], private readonly touch: boolean) { this.hints = new FlightHints(touch); }

  get active(): boolean { return this.line !== null; }
  get chair(): boolean { return this.line?.chair ?? false; }
  /** On a valley deck or on the way up: the line low on the screen belongs to the lift, the riding lesson waits. */
  speaks = false;

  /** On the snow, `can` = free to be taken along. True once somebody has stopped on a valley deck long enough: they are aboard. */
  offer(dt: number, can: boolean, p: THREE.Vector3, speed: number, headset: boolean): boolean {
    let on: LiftLine | null = null;
    if (can) for (const l of this.lines) if (l.way.onValleyDeck(p)) on = l;
    const what = on?.chair ? 'chair' : 'cabin';
    this.speaks = on !== null;
    this.stood = on && speed < STILL ? this.stood + dt : 0;
    this.hints.show(on && !headset ? `Stop here: the next ${what} takes you up` : '');
    this.note = on && headset ? { title: on.chair ? 'Chairlift' : 'Gondola', body: `Stop here: the next ${what}\ntakes you up.` } : null;
    if (!on || this.stood < WAIT) return false;
    this.line = on; this.stood = this.time = 0;
    // The wait for the next carrier passes in the blink.
    this.i = on.way.takeNext();
    this.input.reset();
    this.sit(0);
    return true;
  }

  /** Once a drawn frame, before the rider is placed: along with the carrier. True at the top: off now. */
  carry(dt: number): boolean {
    const l = this.line!;
    l.way.tick(dt);
    this.time += dt;
    this.sit(dt);
    return l.way.atTop(this.i) || this.input.skip;
  }

  /** May a rider let go here? Off a chair with its bar still down, never through a cabin's wall. */
  get jumps(): boolean { return this.chair && this.input.jump && this.time > 1; }

  private sit(dt: number): void {
    const l = this.line!, w = l.way, seat = l.chair ? ON_CHAIR : IN_CABIN;
    w.locate(this.i, dt);
    this.at.copy(seat).applyQuaternion(w.carrierQ).add(w.carrierAt);
    this.up.set(0, 1, 0).applyQuaternion(w.carrierQ);
    this.ahead.set(0, 0, 1).applyQuaternion(w.carrierQ).setY(0).normalize();
    this.velocity.copy(w.carrierV);
  }

  /** What to say while riding: the controls for a few seconds. */
  tell(headset: boolean): void {
    const d = this.touch ? 'touch' : this.input.device, t = TEXT[headset && d !== 'headset' ? 'barehands' : d][this.chair ? 'chair' : 'cabin'];
    this.hints.show(!headset && this.time < TOLD ? t : '');
    this.note = headset && this.time < TOLD ? { title: 'Going up', body: t } : null;
  }

  /** Off the carrier; `out` gets where on the top deck (world x, z) and which way (z, w) the ramp leads. */
  end(out?: THREE.Vector4): void {
    if (out) this.line?.way.wayOff(out);
    if (this.line) this.line.way.ridden = -1;
    this.line = null; this.i = -1; this.stood = 0; this.note = null; this.speaks = false;
    this.hints.show('');
    this.input.reset();
  }

  /** From outside and a little behind, on the side away from the other rope; `look` = where the caught mouse looks (yaw), or NaN. Render space. */
  follow(camera: THREE.PerspectiveCamera, look: number, origin: THREE.Vector3, groundAt: (x: number, z: number) => number): void {
    const p = this.v.copy(this.at).sub(origin), yaw = Math.atan2(-this.ahead.x, -this.ahead.z);
    const a = look === look ? look : yaw - 0.62 + 0.3 * Math.sin(this.time * 0.12), back = this.chair ? 6.2 : 7.4;
    this.camAt.set(p.x + Math.sin(a) * back, p.y + 1.7, p.z + Math.cos(a) * back);
    const g = groundAt(this.camAt.x, this.camAt.z);
    if (g === g) this.camAt.y = Math.max(this.camAt.y, g + 1);
    camera.position.copy(this.camAt);
    camera.lookAt(p.x, p.y + 1.1, p.z);
  }

  /** What the others see: sitting still in a carrier of their own (Motion has no field for it: standing "across a rail" is said by nobody else). */
  fillMotion(m: Motion): void {
    m.doing = Doing.Standing; m.slide = true; m.grab = 0; m.edge = 0; m.crouch = this.chair ? 1 : 0;
    m.vx = this.velocity.x; m.vy = this.velocity.y; m.vz = this.velocity.z; m.rush = 1;
  }

  private readonly fq = new THREE.Quaternion();
  /** A carrier round every friend who is on a lift, whichever line it is on in their own game. */
  showFriends(friends: readonly Motion[], here: (slot: number) => boolean): void {
    for (const l of this.lines) l.way.guests = 0;
    for (let k = 0; k < friends.length; k++) {
      const f = friends[k]!;
      if (f.doing !== Doing.Standing || !f.slide || !here(k)) continue;
      const chair = f.crouch > 0.5, line = this.lines.find((l) => l.chair === chair);
      if (!line) continue;
      // The board lies across: the way it travels is over the toes.
      this.v.set(1, 0, 0).applyQuaternion(this.fq.set(f.qx, f.qy, f.qz, f.qw));
      const yaw = Math.atan2(this.v.x, this.v.z), s = chair ? ON_CHAIR : IN_CABIN, c = Math.cos(yaw), n = Math.sin(yaw);
      line.way.guest(f.x - (s.x * c + s.z * n), f.y - s.y, f.z - (-s.x * n + s.z * c), yaw);
    }
  }
}

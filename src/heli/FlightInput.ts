import { PAD, findPad } from '../input/GamepadInput';
import { wrapAngle } from '../vr/Stance';
import { hands, type Sticks } from './Flight';

/**
 * The controls in the air, one job each and the same on every device:
 *
 *   Left stick / W A S D          fly forward and back, sideways (at speed it banks round that way)
 *   Right stick / arrow keys      turn, and up / down
 *   A / Space                     jump off (from high up the pilot comes down first)
 *   A / Space twice, quickly      jump off right here, from any height
 *   X / H                         skip the flight
 *   Mouse (caught)                look: the nose follows
 *
 * A phone's glass is a pad (TouchControls), so it flies the same. In the headset the two thumbsticks
 * are the pad's, B jumps and Y skips (A and X stop everything there, XRMode); and as on the snow you go where you look. With bare hands looking is all there is:
 * it flies ahead, looking up and down climbs and sinks, looking right down at the snow stops it, and
 * a raised hand jumps (raised twice: from any height).
 */
export class FlightInput {
  readonly st: Sticks = hands();
  /** Pressed anew; stays set until the flight has taken it. */
  jump = false;
  skip = false;
  /** The hands, not the look, turned it this frame. */
  turned = false;
  /** What the player holds, for the hints. */
  device: 'keys' | 'pad' | 'headset' | 'barehands' = 'keys';
  private jumpWas = true;
  private skipWas = true;

  /** Forget what is held down now: it was meant for something else. */
  reset(): void {
    this.jumpWas = this.skipWas = true;
    this.jump = this.skip = false;
    this.st.move = this.st.slide = this.st.turn = this.st.lift = 0;
  }

  /** Screen: keys, pad or glass. `look`: how far the caught mouse looks away from the nose (+ = left), or 0. */
  flat(isDown: (code: string) => boolean, look: number): void {
    const st = this.st, axis = (neg: string, pos: string): number => (isDown(pos) ? 1 : 0) - (isDown(neg) ? 1 : 0);
    st.move = axis('KeyS', 'KeyW'); st.slide = axis('KeyA', 'KeyD');
    st.turn = axis('ArrowLeft', 'ArrowRight'); st.lift = axis('ArrowDown', 'ArrowUp');
    let a = isDown('Space'), x = isDown('KeyH');
    if (st.move || st.slide || st.turn || st.lift || a) this.device = 'keys';
    const pad = findPad();
    if (pad) {
      const b = pad.buttons;
      const move = -bend(pad.axes[1]), slide = bend(pad.axes[0]), turn = bend(pad.axes[2]);
      const lift = -bend(pad.axes[3]) + bend(b[PAD.RT]?.value) - bend(b[PAD.LT]?.value);
      const pa = b[PAD.A]?.pressed ?? false, px = b[PAD.X]?.pressed ?? false;
      if (move || slide || turn || lift || pa || px) this.device = 'pad';
      if (move) st.move = move;
      if (slide) st.slide = slide;
      if (turn) st.turn = turn;
      if (lift) st.lift = Math.max(-1, Math.min(1, lift));
      a ||= pa; x ||= px;
    }
    this.turned = Math.abs(st.turn) > 0.1 || Math.abs(st.slide) > 0.1;
    if (!this.turned) st.turn = Math.max(-1, Math.min(1, -look * 1.8));
    this.press(a, x);
  }

  /** Just jumped: do the hands still hold what flew it? (That asks for no trick, until they have let go once.) */
  stillFlying(isDown: (code: string) => boolean): boolean {
    this.flat(isDown, 0);
    const st = this.st;
    return st.move !== 0 || st.slide !== 0 || st.turn !== 0 || st.lift !== 0;
  }

  /** Headset. `gaze`: how far the head looks away from the nose (+ = left), `pitch`: up (+) or down, radians; `raised`: one hand held up. */
  headset(session: XRSession | null | undefined, gaze: number, pitch: number, raised: boolean): void {
    const st = this.st;
    st.move = st.slide = st.turn = st.lift = 0;
    let a = raised, x = false, sticks = false;
    if (session) for (const src of session.inputSources) {
      const g = src.gamepad;
      if (!g || src.hand || g.axes.length < 4) continue;
      sticks = true;
      const ax = bend(g.axes[2]), ay = -bend(g.axes[3]);
      if (src.handedness === 'right') { st.turn = ax; st.lift = ay; } else { st.slide = ax; st.move = ay; }
      if (g.buttons[5]?.pressed) { if (src.handedness === 'right') a = true; else x = true; }
    }
    this.device = sticks ? 'headset' : 'barehands';
    // Looking to the side turns it that way, gently, once the head is well off the nose.
    const off = wrapAngle(gaze), side = Math.sign(off) * Math.max(0, Math.min(1, (Math.abs(off) - 0.3) / 0.8));
    this.turned = Math.abs(st.turn) > 0.1;
    if (sticks) { if (!this.turned && st.move > 0.2) st.turn = -side * 0.66; } else {
      st.turn = -side * 0.66;
      st.move = pitch < -0.6 ? 0 : 0.75;
      st.lift = pitch > 0.25 ? 0.6 : pitch < -0.35 ? -0.6 : 0;
    }
    this.press(a, x);
  }

  private press(a: boolean, x: boolean): void {
    if (a && !this.jumpWas) this.jump = true;
    if (x && !this.skipWas) this.skip = true;
    this.jumpWas = a; this.skipWas = x;
  }
}

/** A stick's own dead zone, and a soft middle. */
function bend(v: number | undefined): number {
  const a = Math.abs(v ?? 0), t = Math.min(1, Math.max(0, (a - 0.16) / 0.8));
  return Math.sign(v ?? 0) * t * (0.45 + 0.55 * t);
}

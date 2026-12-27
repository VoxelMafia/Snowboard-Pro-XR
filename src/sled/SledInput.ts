import { PAD, findPad } from '../input/GamepadInput';
import { wrapAngle } from '../vr/Stance';
import type { SledHands } from './SledDrive';

/**
 * The controls of the snowmobile, one job each and the same on every device:
 *
 *   W / up, right trigger or A       gas
 *   S / down, left trigger           brake; held at a stop: back up
 *   A D / left right, left stick     steer
 *   Mouse (caught)                   look: it goes where you look, as on the board
 *   H, X                             get off (and on)
 *
 * A phone's glass is a pad (TouchControls): JUMP reads GAS there. In the headset it goes where you
 * look, the triggers are gas and brake, the left stick steers as well. With bare hands looking is all
 * there is: it drives by itself, looking down at the snow stops it, both hands low get you off.
 */
export class SledInput {
  readonly hands: SledHands = { gas: 0, brake: 0, steer: 0 };
  /** The hands, not the look, steered it this frame. */
  turned = false;
  /** What the player holds, for the hints. */
  device: 'keys' | 'pad' | 'headset' | 'barehands' = 'keys';

  /** A headset without anything in the hands? */
  static bare(session: XRSession | null | undefined): boolean {
    if (session) for (const src of session.inputSources) if (src.gamepad && !src.hand) return false;
    return true;
  }

  /** Nobody drives: hands off. */
  release(): void { const h = this.hands; h.gas = h.brake = h.steer = 0; }

  /** Screen: keys, pad or glass. `look`: how far the caught mouse looks away from the nose (+ = left), or 0. */
  flat(isDown: (code: string) => boolean, look: number): void {
    const h = this.hands;
    h.gas = isDown('KeyW') || isDown('ArrowUp') ? 1 : 0;
    h.brake = isDown('KeyS') || isDown('ArrowDown') ? 1 : 0;
    h.steer = (isDown('KeyA') || isDown('ArrowLeft') ? 1 : 0) - (isDown('KeyD') || isDown('ArrowRight') ? 1 : 0);
    if (h.gas || h.brake || h.steer) this.device = 'keys';
    const pad = findPad();
    if (pad) {
      const b = pad.buttons, gas = Math.max(soft(b[PAD.RT]?.value), b[PAD.A]?.pressed ? 1 : 0), brake = soft(b[PAD.LT]?.value), steer = -bend(pad.axes[0]);
      if (gas || brake || steer) this.device = 'pad';
      if (gas) h.gas = gas;
      if (brake) h.brake = brake;
      if (steer) h.steer = steer;
    }
    this.turned = Math.abs(h.steer) > 0.08;
    if (!this.turned) h.steer = Math.abs(look) > 0.02 ? Math.max(-1, Math.min(1, look * 1.7)) : 0;
  }

  /** Headset. `gaze`: how far the head looks away from the nose (+ = left), `pitch`: up (+) or down, radians; `speed`: how fast it goes. */
  headset(session: XRSession | null | undefined, gaze: number, pitch: number, speed: number): void {
    const h = this.hands;
    let sticks = false;
    this.release();
    if (session) for (const src of session.inputSources) {
      const g = src.gamepad;
      if (!g || src.hand || g.axes.length < 4) continue;
      sticks = true;
      const pull = soft(g.buttons[0]?.value);
      if (src.handedness === 'right') h.gas = Math.max(h.gas, pull);
      else {
        h.brake = Math.max(h.brake, pull);
        h.steer = -bend(g.axes[2]);
        const y = -bend(g.axes[3]);
        if (y > 0) h.gas = Math.max(h.gas, y); else h.brake = Math.max(h.brake, -y);
      }
    }
    this.device = sticks ? 'headset' : 'barehands';
    this.turned = Math.abs(h.steer) > 0.08;
    // It goes where you look, gently: a glance aside does not turn it.
    const off = wrapAngle(gaze);
    if (!this.turned) h.steer = Math.sign(off) * Math.max(0, Math.min(0.8, (Math.abs(off) - 0.12) * 1.1));
    if (sticks) return;
    // (never backwards by a look at the snow)
    if (pitch < -0.6) h.brake = speed > 0.6 ? 0.7 : 0; else h.gas = 0.55;
  }
}

/** A stick's own dead zone and a soft middle; a trigger's. */
function bend(v: number | undefined): number {
  const a = Math.abs(v ?? 0), t = Math.min(1, Math.max(0, (a - 0.14) / 0.82));
  return Math.sign(v ?? 0) * t * (0.45 + 0.55 * t);
}
const soft = (v: number | undefined): number => Math.min(1, Math.max(0, ((v ?? 0) - 0.06) / 0.88));

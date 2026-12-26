import { SLAM_AT, STUNT_HOLD, stuntTime, type Stunt, type StuntKind } from './Stunts';

/**
 * The button moment of the biggest moves: as the board comes down out of the hands, one of the four face buttons
 * lights up beside it. Pressed before the boots hit the bindings, the slam is perfect: more points, more snow and a
 * push for the next jump. Missed or wrong, nothing is lost but that: the board snaps back on by itself.
 *
 * While it shows, and a moment longer, those four buttons do nothing else (GamepadRider, KeyPad and TouchControls
 * ask `guarded`): a press a little late must not become a jump or a grab.
 */
/** Seconds the buttons stay quiet after it is over. */
const GUARD = 0.35;
/** With the end of the rail or the snow coming up it shows this much before the board starts down, s. */
const AHEAD = 0.35;

/** The moves that end with the board swung out of the hands. */
const swung = (k: StuntKind): boolean => k === 'Headliner' || k === 'Lighthouse';

export class SlamMoment {
  /** The button asked for: 0 A, 1 B, 2 X, 3 Y. */
  button = 0;
  /** It shows, and a press counts. */
  open = false;
  /** Pressed in time: the slam that follows is a perfect one. */
  hit = false;
  /** The wrong one was pressed. */
  missed = false;
  /** 0..1 of the way to the slam. */
  near = 0;
  /** Buttons held down anyway, one bit each: never the one asked for (it would have to be let go first). */
  busy = 0;
  private used = false;
  private guard = 0;
  /** Which button comes next (tests set their own). */
  random: () => number = Math.random;

  /** The four buttons belong to the moment now. */
  get guarded(): boolean { return this.open || this.guard > 0; }

  reset(): void {
    this.open = this.hit = this.missed = this.used = false;
    this.guard = this.near = 0;
  }

  /** One step, after the stunt's own. `left` as there: seconds to the end of the rail or to the snow. */
  step(st: Stunt, left: number, dt: number): void {
    if (this.guard > 0) this.guard -= dt;
    if (st.slam) { this.shut(); return; }
    const down = st.closing && swung(st.from) && st.u < SLAM_AT;
    const soon = swung(st.to) && st.u === 1 && st.held > STUNT_HOLD * 0.5 && left < stuntTime(st.to, '') + AHEAD;
    if (!down && !soon) {
      this.shut();
      if (!st.active || st.to !== '') this.used = this.hit = this.missed = false;
      return;
    }
    this.near = down ? st.u / SLAM_AT : 0;
    if (this.used) return;
    this.used = this.open = true;
    let k = Math.min(3, Math.floor(this.random() * 4));
    for (let i = 0; i < 4 && (this.busy & (1 << k)) !== 0; i++) k = (k + 1) & 3;
    this.button = k;
  }

  /** A face button was pressed anew. */
  press(button: number): void {
    if (!this.open) return;
    if (button === this.button) this.hit = true; else this.missed = true;
    this.shut();
  }

  /** The hands did it themselves (a headset, a tap on the spot). */
  strike(): void { this.press(this.button); }

  private shut(): void {
    if (this.open) this.guard = GUARD;
    this.open = false;
  }
}

import type { RunEndReason } from './EventBus';

export interface GameLoopOptions {
  /** Called at a fixed rate with dt = 1/hz. */
  step: (dt: number, tick: number) => void;
  /** Called once per frame with interpolation alpha in [0, 1). */
  render?: (alpha: number) => void;
  /** Called once when the run ends (1-life roguelike: crash ends the run). */
  onRunEnd?: (reason: RunEndReason, tick: number) => void;
  hz?: number;
  /** Most time a frame catches up after a hitch, seconds. A device whose frames are always long may catch up more (GameLoop.most). */
  maxFrameTime?: number;
}

/** Frames looked back on to tell a slow device from a hitch: the middle one of these is how long a frame usually takes. */
const LOOK = 9;
/** A frame this much longer than usual is still no hitch. */
const UNEVEN = 2;
/** Never more than this in one frame, seconds (4 frames a second): a step must cost less than it lasts, so this can't run away. */
const CEILING = 0.25;
/** Longer than this between two frames and the page was away, not slow, seconds: nothing to catch up. */
const AWAY = 1;
/** Seconds lost to hitches are paid back faster the more there are of them (0.05 s: 5% faster), at most this much faster, and no more than so many. */
const PAY = 0.25, MOST_OWED = 0.5;

/**
 * Fixed-timestep accumulator decoupled from rendering. Time source is pushed in via frame(),
 * so it runs identically under WebXR setAnimationLoop, rAF, or headless tests.
 */
export class GameLoop {
  readonly dt: number;
  tick = 0;
  running = true;
  /** 1 = real time; less is slow motion (only ever when riding alone). */
  rate = 1;
  private acc = 0;
  private last = -1;
  private readonly maxFrameTime: number;
  /** In a room: what a hitch cost is ridden again bit by bit, so that nobody falls behind for their device's sake. */
  keepUp = false;
  private owed = 0;
  private readonly times = new Float64Array(LOOK);
  private readonly sorted = new Float64Array(LOOK);
  private frames = 0;

  constructor(private readonly opts: GameLoopOptions) {
    this.dt = 1 / (opts.hz ?? 120);
    this.maxFrameTime = opts.maxFrameTime ?? 0.25;
  }

  /** Feed wall-clock time in seconds; returns number of fixed steps run. */
  frame(nowSeconds: number): number {
    if (this.last < 0) this.last = nowSeconds;
    const frameTime = this.ridden(Math.max(0, nowSeconds - this.last));
    this.last = nowSeconds;
    let steps = 0;
    if (this.running) {
      this.acc += frameTime * this.rate;
      while (this.acc >= this.dt && this.running) {
        this.opts.step(this.dt, this.tick);
        this.tick++;
        this.acc -= this.dt;
        steps++;
      }
    }
    this.opts.render?.(this.running ? this.acc / this.dt : 0);
    return steps;
  }

  /** How much of the time gone since the last frame is ridden in this one. */
  private ridden(gone: number): number {
    if (gone > AWAY) { this.owed = 0; return Math.min(gone, this.maxFrameTime); }
    this.times[this.frames++ % LOOK] = gone;
    const most = this.most();
    if (!this.keepUp) { this.owed = 0; return Math.min(gone, most); }
    if (gone > most) { this.owed = Math.min(MOST_OWED, this.owed + gone - most); return most; }
    const back = gone * Math.min(PAY, this.owed);
    this.owed -= back;
    return gone + back;
  }

  /**
   * The longest time one frame may ride. A single hitch on a fast device is cut short, or the frame after it
   * would be late too. Where every frame is long, cutting them all was slow motion: such a rider went
   * slower than their friends. There a frame rides all the time it took.
   */
  private most(): number {
    this.sorted.set(this.times);
    this.sorted.sort();
    return Math.max(this.maxFrameTime, Math.min(CEILING, this.sorted[LOOK >> 1]! * UNEVEN));
  }

  /** Run N fixed steps directly (headless sims / replays). */
  advance(steps: number): void {
    for (let i = 0; i < steps && this.running; i++) { this.opts.step(this.dt, this.tick); this.tick++; }
  }

  /** End the run; stepping stops, rendering continues (for the death/summary screen). */
  endRun(reason: RunEndReason): void {
    if (!this.running) return;
    this.running = false;
    this.opts.onRunEnd?.(reason, this.tick);
  }

  /** Start a fresh run (new seed handled by caller). */
  restart(): void { this.running = true; this.tick = 0; this.acc = this.owed = 0; }
}

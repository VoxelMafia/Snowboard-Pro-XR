import type { RunEndReason } from './EventBus';

export interface GameLoopOptions {
  /** Called at a fixed rate with dt = 1/hz. */
  step: (dt: number, tick: number) => void;
  /** Called once per frame with interpolation alpha in [0, 1). */
  render?: (alpha: number) => void;
  /** Called once when the run ends (1-life roguelike: crash ends the run). */
  onRunEnd?: (reason: RunEndReason, tick: number) => void;
  hz?: number;
  /** Clamp on frame delta to avoid spiral of death after tab stalls. */
  maxFrameTime?: number;
}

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

  constructor(private readonly opts: GameLoopOptions) {
    this.dt = 1 / (opts.hz ?? 120);
    this.maxFrameTime = opts.maxFrameTime ?? 0.25;
  }

  /** Feed wall-clock time in seconds; returns number of fixed steps run. */
  frame(nowSeconds: number): number {
    if (this.last < 0) this.last = nowSeconds;
    const frameTime = Math.min(nowSeconds - this.last, this.maxFrameTime);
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
  restart(): void { this.running = true; this.tick = 0; this.acc = 0; }
}

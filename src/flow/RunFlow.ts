/**
 * The shape of one sitting: an optional "dream run" on the wildest terrain, a whiteout as the rider
 * wakes on the summit, the heel-edge hold, the real run, where a fall plays out
 * until the body lies still and the rider is then quickly back on the board, and the result card when the run really ends. Pure state and timing: the host (main.ts) feeds it what physics is doing and reacts
 * to its hooks, so the whole flow runs headless in tests.
 */
export type FlowState = 'idle' | 'dream' | 'transition' | 'fly' | 'hold' | 'run' | 'crash' | 'result';

export interface FlowSignals {
  /** physics.state.crashed */
  crashed: boolean;
  /** physics.crash.settled: the fallen rider has slid to a stop. */
  settled: boolean;
  /** The fallen body has stopped travelling (it may still be settling into the snow). */
  lying?: boolean;
  /** physics.crash.time: seconds since the fall began. */
  crashTime: number;
  /** This fall ends the run (an avalanche burial in the guided mode); any other, the rider gets straight up again. */
  fatal?: boolean;
  /** physics.state.holding: still standing on the start edge. */
  holding: boolean;
}

export interface FlowHooks {
  /** Put the rider on the dream face, already moving. */
  startDream(): void;
  /** Put the rider on the summit in the heel-edge hold (fresh run: score, trails, camera). */
  startSummit(): void;
  /** The rider is back on the board where they fell, rolling. */
  getUp(): void;
  /** The real run is over: show the result. */
  showResult(): void;
}

export interface FlowTiming {
  /** The dream ends by itself after this long, seconds. */
  dreamSeconds: number;
  /** Whiteout from the dream (or its crash) to full white, seconds. */
  fadeOut: number;
  /** A skipped dream whites out faster. */
  skipFadeOut: number;
  /** White clearing to reveal the summit (and the dream's own opening), seconds. */
  fadeIn: number;
  /** From lying still to riding again, seconds. */
  getUp: number;
  /** A button gets the rider up at once from here on, seconds since the fall began. */
  getUpAsked: number;
  /** Beat between the fallen rider coming to rest and the result card, seconds. */
  restBeat: number;
  /** The result shows after this long even if the rider is still sliding, seconds. */
  maxCrash: number;
}

export const DEFAULT_TIMING: FlowTiming = { dreamSeconds: 60, fadeOut: 0.9, skipFadeOut: 0.35, fadeIn: 1.6, getUp: 0.9, getUpAsked: 0.25, restBeat: 1.2, maxCrash: 6 };

export class RunFlow {
  state: FlowState = 'idle';
  /** Seconds in the current state. */
  time = 0;
  /** Whiteout 0 (clear) .. 1 (white). */
  veil = 0;
  /** Why the last dream ended (null until one has). */
  dreamEnd: 'crash' | 'time' | 'skip' | null = null;
  private fade = 0;
  private asked = false;
  /** Seconds the fallen rider has been getting up. */
  private rising = 0;

  constructor(private readonly hooks: FlowHooks, readonly timing: FlowTiming = DEFAULT_TIMING) {}

  /** True while the rider is in the dream or waking from it: nothing here counts or is scored. */
  get dreaming(): boolean {
    return this.state === 'dream' || this.state === 'transition';
  }

  /** Seconds until a fallen rider is riding again; Infinity while the fall still plays out. */
  get upIn(): number {
    return this.rising > 0 ? this.timing.getUp - this.rising : Infinity;
  }

  /** Start a sitting: with the dream, or straight on the summit. */
  begin(dream: boolean): void {
    if (dream) {
      this.enter('dream');
      this.veil = 1; // the dream opens out of white
      this.hooks.startDream();
    } else {
      this.veil = 0;
      this.enter('hold');
      this.hooks.startSummit();
    }
  }

  /** Back on the summit at once, from anywhere in the real run. Ignored while dreaming. */
  restart(): boolean {
    if (this.dreaming || this.state === 'idle') return false;
    this.veil = 0;
    this.enter('hold');
    this.hooks.startSummit();
    return true;
  }

  /** Off with the helicopter (src/heli): no run until the rider jumps, which is a fresh begin(). Ignored while dreaming. */
  fly(): boolean {
    if (this.dreaming || this.state === 'idle') return false;
    this.veil = 0;
    this.enter('fly');
    return true;
  }

  /** The rider wants back on the board now (any button during a fall). */
  askUp(): void {
    if (this.state === 'crash') this.asked = true;
  }

  /** Leave the dream early. */
  skip(): boolean {
    if (this.state !== 'dream') return false;
    this.wake('skip');
    return true;
  }

  update(dt: number, sig: FlowSignals): void {
    this.time += dt;
    const t = this.timing;
    switch (this.state) {
      case 'dream':
        this.veil = Math.max(0, this.veil - dt / t.fadeIn);
        // A dream crash costs nothing: it is the moment of waking.
        if (sig.crashed) this.wake('crash');
        else if (this.time >= t.dreamSeconds) this.wake('time');
        break;
      case 'transition':
        this.veil = Math.min(1, this.veil + dt / this.fade);
        if (this.veil >= 1) {
          this.enter('hold');
          this.hooks.startSummit();
        }
        break;
      case 'hold':
        this.veil = Math.max(0, this.veil - dt / t.fadeIn);
        if (sig.crashed) this.enter('crash');
        else if (!sig.holding) this.enter('run');
        break;
      case 'run':
        this.veil = Math.max(0, this.veil - dt / t.fadeIn);
        if (sig.crashed) this.enter('crash');
        break;
      case 'crash':
        this.veil = 0;
        if (!sig.fatal) {
          // Once down, a last twitch of the body does not start the wait again.
          if (this.rising > 0 || sig.lying || sig.settled) this.rising += dt;
          if (this.rising >= t.getUp || (this.asked && sig.crashTime >= t.getUpAsked)) {
            this.enter('run');
            this.hooks.getUp();
          }
        } else if ((sig.settled && sig.crashTime > t.restBeat) || sig.crashTime > t.maxCrash) {
          this.enter('result');
          this.hooks.showResult();
        }
        break;
      default:
        break;
    }
  }

  private wake(why: 'crash' | 'time' | 'skip'): void {
    this.dreamEnd = why;
    this.fade = why === 'skip' ? this.timing.skipFadeOut : this.timing.fadeOut;
    this.enter('transition');
  }

  private enter(s: FlowState): void {
    this.state = s;
    this.asked = false;
    this.rising = 0;
    this.time = 0;
  }
}

/** Metres ridden this run: from where it began to where it ended, never negative. */
export function distanceRidden(s: number, startS: number): number {
  return Math.max(0, Math.round(s - startS));
}

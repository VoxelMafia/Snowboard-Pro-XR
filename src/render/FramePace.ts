import type * as THREE from 'three';

/**
 * As sharp as this phone can draw smoothly. A slow picture is felt as a delay between the thumb and
 * the board, so the resolution gives way before the ride does, but only where that buys frames: a
 * phone held up by something else (its processor, or a battery saver that draws 30 frames whatever
 * the picture) gets its sharp picture back. ?pace=0..6 holds a step by hand.
 *
 * The step that held is remembered on this device. Climbing is tried again and again, each time after
 * a longer wait once it failed, so it neither hunts up and down nor stays blurry after one slow minute.
 */
const KEY = 'sbx.pace3';
/** Pixels drawn per CSS pixel and axis at each step (a phone's screen has 2.5 to 3.5). */
const RATIO = [2, 1.7, 1.45, 1.2, 1, 0.8, 0.65] as const;
/** Where a phone never seen before starts. */
const START = 2;
/** The whole picture at most, pixels: a tablet's screen is several phones large. */
const MOST = 1_700_000;
/** Frames per second to hold: while the picture is sharp, and before it may get coarser than the page itself. */
const SMOOTH = 48, BEARABLE = 36;
/** At this rate the screen's own 60 Hz may be what holds the frames back: worth a try at the next step up. */
const FULL = 55;
/** A lower step has to bring this much, or the resolution was not what held the frames up. */
const GAIN = 1.1;
const WINDOW = 1; // s
/** Seconds of smooth riding before a step up. */
const CLIMB = 4;
/** Seconds without another try after one that failed; doubles each time. */
const PATIENCE = 20;
/** Slow seconds in a row before a step down (making the first shaders and snow is over sooner), and before a step up after one. */
const SLOW = 2, SETTLE = 6;

export class FramePace {
  level: number;
  /** Frame rate over the last window, without its slowest tenth (a hitch says nothing about the resolution). */
  fps = 0;
  private last = 0;
  private readonly gaps = new Float32Array(256);
  private frames = 0;
  private time = 0;
  /** Seconds left before the measuring starts again (after the start, a step, a pause). */
  private rest = 2.5;
  private smooth = 0;
  private slow = 0;
  /** While stepping down: the step it began at and its frame rate (0 = not stepping down). */
  private from = 0;
  private fromFps = 0;
  /** Set by a step up until a window has shown that it holds. */
  private climbed = false;
  private noDrop = 0;
  private noClimb = 0;
  private dropWait = PATIENCE;
  private climbWait = PATIENCE;
  private readonly fixed: boolean;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly resized: () => void, asked: string | null) {
    let kept: string | null = asked;
    try { kept ??= localStorage.getItem(KEY); } catch { /* not remembered */ }
    this.fixed = asked !== null;
    this.level = kept === null ? START : Math.max(0, Math.min(RATIO.length - 1, Math.round(Number(kept)) || 0));
    this.fit();
  }

  /** Pixels per CSS pixel at a step, on this screen. */
  ratio(level = this.level): number {
    return Math.min(devicePixelRatio, RATIO[level]!, Math.max(1, Math.sqrt(MOST / (innerWidth * innerHeight))));
  }

  /** Also when the page changed its size. */
  fit(): void {
    this.renderer.setPixelRatio(this.ratio());
    this.resized();
  }

  /** The next step up (-1) or down (1) that looks any different here; the same one at the end. */
  private next(way: 1 | -1, level = this.level): number {
    for (let l = level + way; l >= 0 && l < RATIO.length; l += way) if (this.ratio(l) !== this.ratio(level)) return l;
    return level;
  }

  private go(level: number): void {
    this.level = level;
    this.smooth = 0;
    this.rest = 1;
    this.fit();
  }

  private keep(): void {
    try { localStorage.setItem(KEY, String(this.level)); } catch { /* not remembered */ }
  }

  /** Once per rendered frame. `measure` false while the picture is not the game's own (headset on). */
  frame(now: number, measure: boolean): void {
    const dt = (now - this.last) / 1000;
    this.last = now;
    // A long gap is the page coming back from the background or a chunk of loading, not the frame rate.
    if (!measure || dt <= 0 || dt > 1) { this.time = this.frames = 0; this.rest = Math.max(this.rest, 1); return; }
    if (this.rest > 0) { this.rest -= dt; return; }
    this.time += dt;
    if (this.frames < this.gaps.length) this.gaps[this.frames++] = dt;
    if (this.time < WINDOW) return;
    const seen = this.gaps.subarray(0, this.frames).sort(), n = Math.ceil(this.frames * 0.9);
    let sum = 0;
    for (let i = 0; i < n; i++) sum += seen[i]!;
    this.fps = n / sum;
    this.noDrop -= this.time;
    this.noClimb -= this.time;
    this.time = this.frames = 0;
    if (!this.fixed) this.judge();
  }

  private judge(): void {
    const fps = this.fps, sharp = this.ratio() > 1;
    if (fps >= (sharp ? SMOOTH : BEARABLE)) {
      this.slow = 0;
      if (this.fromFps || this.climbed) { this.keep(); this.fromFps = 0; this.climbed = false; }
      const up = this.next(-1);
      // Even if the graphics chip did nothing but fill pixels, or as fast as the screen goes: one step sharper.
      const after = fps * (this.ratio() / this.ratio(up)) ** 2;
      this.smooth = up !== this.level && this.noClimb <= 0 && (fps >= FULL || after >= SMOOTH) ? this.smooth + 1 : 0;
      if (this.smooth >= CLIMB) { this.climbed = true; this.go(up); }
      return;
    }
    this.smooth = 0;
    if (this.climbed) {
      // The step up was one too many: back, and longer before the next try.
      this.climbed = false;
      this.noClimb = this.climbWait;
      this.climbWait *= 2;
      this.go(this.next(1));
      return;
    }
    if (this.noDrop > 0) return;
    let down = this.next(1);
    if (this.ratio(down) < 1 && fps >= BEARABLE) down = this.level;
    if (!this.fromFps) {
      if (down === this.level || ++this.slow < SLOW) return;
      this.slow = 0;
      this.from = this.level;
      this.fromFps = fps;
      this.noClimb = Math.max(this.noClimb, SETTLE);
      // Far too slow: two steps at once.
      this.go(fps < SMOOTH * 0.6 && this.ratio(this.next(1, down)) >= 1 ? this.next(1, down) : down);
      return;
    }
    const helped = fps >= this.fromFps * GAIN;
    if (down !== this.level && (helped || this.level < this.from + 2)) { this.go(down); return; }
    if (helped) this.keep();
    else {
      // Fewer pixels, no more frames: something else holds the phone up, so the sharp picture comes back.
      this.noDrop = this.dropWait;
      this.dropWait *= 2;
      this.go(this.from);
    }
    this.fromFps = 0;
  }
}

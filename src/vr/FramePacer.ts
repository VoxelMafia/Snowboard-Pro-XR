/**
 * Keeps the headset on its refresh rate. Counts frames the display had to repeat (the app was late)
 * and, when that keeps happening, renders fewer pixels until it stops; sharpness comes back by
 * itself once frames are on time again. A single long stall (a chunk build, a collected heap) is
 * counted apart as a hitch: fewer pixels would not have helped it.
 *
 * Pure numbers, no allocation: call update() once per headset frame.
 */
export class FramePacer {
  /** Share of the full render size per axis, minScale..1. */
  scale = 1;
  /** Display frames repeated because ours was late, and long stalls, since reset(). */
  dropped = 0;
  hitches = 0;
  /** Repeated display frames in the last full second (read-out). */
  droppedLastSecond = 0;
  /** True once the smallest size still cannot hold the rate: the caller may ask for a lower refresh rate. */
  wantsLowerRate = false;

  private period: number;
  private winFrames = 0;
  private winLate = 0;
  private winTime = 0;
  private clean = 0;
  private sinceRaise = 99;
  private raiseWait: number;
  private lowTime = 0;
  private secTime = 0;
  private secDropped = 0;

  constructor(hz = 90, readonly minScale = 0.6, private readonly firstRaiseWait = 4) {
    this.period = 1 / hz;
    this.raiseWait = firstRaiseWait;
  }

  get hz(): number { return 1 / this.period; }

  /** New refresh rate (or new session): counters and the size start afresh. */
  reset(hz: number, keepScale = false): void {
    this.period = 1 / hz;
    if (!keepScale) this.scale = 1;
    this.dropped = this.hitches = this.droppedLastSecond = 0;
    this.winFrames = this.winLate = this.winTime = this.clean = this.lowTime = this.secTime = this.secDropped = 0;
    this.sinceRaise = 99;
    this.raiseWait = this.firstRaiseWait;
    this.wantsLowerRate = false;
  }

  /** dt: seconds since the previous headset frame. Returns true when `scale` changed. */
  update(dt: number): boolean {
    const p = this.period;
    if (dt > 6 * p) this.hitches++;
    else if (dt > 1.4 * p) {
      const n = Math.round(dt / p) - 1;
      this.dropped += n;
      this.secDropped += n;
      this.winLate++;
    }
    this.secTime += dt;
    if (this.secTime >= 1) { this.droppedLastSecond = this.secDropped; this.secDropped = 0; this.secTime = 0; }

    this.winFrames++;
    this.winTime += dt;
    if (this.winTime < 0.5) return false;
    const late = this.winLate, frames = this.winFrames, time = this.winTime;
    this.winLate = this.winFrames = this.winTime = 0;
    this.sinceRaise += time;
    const before = this.scale;
    if (late > frames * 0.1) {
      // Late more than one frame in ten: fewer pixels now. If that follows a step back up, wait longer before the next try.
      if (this.sinceRaise < 3) this.raiseWait = Math.min(30, this.raiseWait * 2);
      this.clean = 0;
      if (this.scale <= this.minScale + 1e-6) {
        this.lowTime += time;
        if (this.lowTime > 3) this.wantsLowerRate = true;
      } else this.scale = Math.max(this.minScale, this.scale - 0.1);
    } else if (late === 0) {
      this.lowTime = 0;
      this.clean += time;
      if (this.clean >= this.raiseWait && this.scale < 1) {
        this.scale = Math.min(1, this.scale + 0.05);
        this.clean = 0;
        this.sinceRaise = 0;
      }
    } else this.clean = 0;
    return this.scale !== before;
  }
}

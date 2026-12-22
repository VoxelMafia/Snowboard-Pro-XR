import { Rng } from '../core/Rng';
import type { Concept } from './SlopeHazard';
import type { Line } from './LineChoice';
import { SECTOR_NAMES, type Snowpack } from './Snowpack';

/**
 * Stage 2: the slab the rider can trigger while riding. Pure and seeded, in fall-line coordinates
 * (s down the line, l across it), so it runs headless: the host feeds the rider's (s, l) and gets
 * back a phase and one-shot cues (whumpf, release, caught, out).
 *
 *   armed -> warning (whumpf, shooting cracks) -> sliding (crown breaks above, debris chases)
 *         -> escaped (cut out to the flank, or outran it)  |  caught -> swim -> surfaced | buried
 *
 * Getting out is the normal riding: hold speed and cut ~45 degrees to the side until past the
 * slab's flank. Caught riders fight to stay on top (arm strokes in VR, stick or keys on the screen).
 */
export type SlidePhase = 'none' | 'armed' | 'warning' | 'sliding' | 'escaped' | 'caught' | 'surfaced' | 'buried';
export type Escape = 'flank' | 'outran' | 'surfaced' | 'buried' | null;

export interface SlideTuning {
  /** Seconds from the whumpf to the crown breaking. */
  warning: number;
  /** Crown this far above the rider at release, m. */
  crownAbove: number;
  /** Debris speed at release, its acceleration and top speed (m/s, m/s^2). */
  v0: number;
  accel: number;
  vMax: number;
  /** Debris runs this far below the crown, then stops, m. */
  runout: number;
  /** Beyond the slab's edge by this much counts as out, m. */
  margin: number;
  /** Seconds the caught rider fights the flow. */
  swimSeconds: number;
}

// The debris is faster than a rider straight down the fall line (~25-30 m/s): only cutting out to
// the flank gets you clear. Real slab debris runs at 30-60 m/s.
export const DEFAULT_SLIDE: SlideTuning = { warning: 0.9, crownAbove: 18, v0: 12, accel: 14, vMax: 45, runout: 520, margin: 4, swimSeconds: 3.2 };

/** Seconds after the rider is out (escaped, surfaced) before the slide is over and the next zone can go. */
export const SLIDE_SETTLE = 20;

/** Chance this line releases under a rider today: steep, loaded, convex and signs make it likely. */
export function triggerChance(line: Line): number {
  const h = line.hazard;
  const x = 0.7 * h.likelihood + 0.3 * h.hazard;
  const t = Math.max(0, Math.min(1, (x - 0.16) / 0.48));
  return Math.max(0.01, Math.min(0.92, 0.95 * t ** 1.3));
}

/** A chase down a campaign track: the slide keeps this far behind a rider at `v` m/s, m, gains `pull` m/s on them for each metre more, and never drops below `slow` m/s. */
const CHASE = { gap: 25, v: 24, pull: 0.6, slow: 19, half: 45 };

export class SlabRelease {
  phase: SlidePhase = 'none';
  /** Seconds in the current phase. */
  time = 0;
  /** Distance down the line where the rider breaks it loose (Infinity: it holds today). */
  triggerS = Infinity;
  /** Slab geometry, fixed at release: crown s, centre lateral and half width. */
  crownS = 0;
  centreL = 0;
  halfWidth = 0;
  /** Debris front (s) and speed. */
  frontS = 0;
  frontV = 0;
  /** Caught: 0 on top .. 1 deep. */
  depth = 0;
  escape: Escape = null;
  /** One-shot cues, true for the frame they happen: read them after update(). */
  whumpf = false;
  released = false;
  caught = false;
  out = false;
  /** Burial: the hook for the coming beacon / probe / shovel rescue (null until wired). */
  onBuried: ((s: number, l: number) => void) | null = null;
  /** Metres below the crown the debris stops. */
  runout: number;
  private chasing = false;
  private line: Line | null = null;
  private sp: Snowpack | null = null;
  private riderS = 0;

  constructor(readonly tuning: SlideTuning = DEFAULT_SLIDE) { this.runout = tuning.runout; }

  /**
   * At the drop-in: will this line slide, and where. `force` (?slide=1) breaks it ~25 m in.
   * Same seed, day and line, same answer.
   */
  arm(line: Line, sp: Snowpack, seed: number, s0: number, force = false): void {
    this.reset();
    this.line = line;
    this.sp = sp;
    const r = new Rng(seed ^ 0xa7a1).fork(sp.day * 131 + Math.round(line.lateral) + 7);
    const p = triggerChance(line);
    this.phase = 'armed';
    if (force) this.triggerS = s0 + 25;
    else if (r.next() < p) this.triggerS = s0 + 30 + r.next() * 110; // the steep upper slope, where it was rated
    else this.triggerS = Infinity;
  }

  /** Arm for a release at a set distance down the line (the zone the rider rides into decided it). */
  armAt(line: Line, sp: Snowpack, triggerS: number): void {
    this.reset();
    this.line = line;
    this.sp = sp;
    this.phase = 'armed';
    this.triggerS = triggerS;
  }

  /**
   * A slide that belongs to a campaign track: breaks loose as the rider passes `from`, stays on their heels and
   * stops at `to`. No way out to the side; who is too slow is knocked over, loses the time, and rides on.
   */
  chase(from: number, l: number, to: number): void {
    this.reset();
    this.phase = 'armed';
    this.triggerS = from;
    this.chasing = true;
    this.centreL = l;
    this.runout = to - from;
  }

  reset(): void {
    this.chasing = false;
    this.runout = this.tuning.runout;
    this.line = this.sp = null;
    this.phase = 'none';
    this.time = 0;
    this.triggerS = Infinity;
    this.escape = null;
    this.depth = 0;
    this.whumpf = this.released = this.caught = this.out = false;
  }

  /** Is the slide part of the run right now (the host shows the fx and holds the result for the swim)? */
  get live(): boolean {
    return this.phase === 'warning' || this.phase === 'sliding' || this.phase === 'caught';
  }

  /** The rider got out a while ago and the debris has stopped: the slide is over (the next zone may go). */
  get settled(): boolean {
    return (this.phase === 'escaped' || this.phase === 'surfaced') && this.time >= SLIDE_SETTLE;
  }

  /** Swimming: the rider is in the debris and the run is not decided yet. */
  get swimming(): boolean {
    return this.phase === 'caught';
  }

  /**
   * One step with the rider at (s, l). `effort` 0..1 is the swim (SwimMeter) while caught.
   * Allocation-free.
   */
  update(dt: number, s: number, l: number, effort = 0): void {
    this.whumpf = this.released = this.caught = this.out = false;
    this.riderS = s;
    this.time += dt;
    const t = this.tuning;
    switch (this.phase) {
      case 'armed':
        if (s >= this.triggerS) { this.enter('warning'); this.whumpf = true; if (!this.chasing) this.centreL = l; }
        break;
      case 'warning':
        if (this.time >= t.warning) {
          // The fracture runs across the slope above the rider; the slab is the whole pocket.
          this.crownS = s - t.crownAbove;
          if (this.chasing) this.runout += this.triggerS - this.crownS; // (it stops at a fixed place)
          this.halfWidth = this.chasing ? CHASE.half : 26 + (this.sp ? this.sp.danger * 4 : 8);
          this.frontS = this.crownS;
          this.frontV = t.v0;
          this.enter('sliding');
          this.released = true;
        }
        break;
      case 'sliding': {
        const most = this.chasing ? Math.max(CHASE.slow, Math.min(t.vMax, CHASE.v + CHASE.pull * (s - this.frontS - CHASE.gap))) : t.vMax;
        this.frontV = Math.min(most, this.frontV + t.accel * dt);
        this.frontS += this.frontV * dt;
        if (this.chasing) {
          if (this.frontS >= s) { this.caught = true; this.enter('escaped'); }
          else if (this.frontS >= this.crownS + this.runout) this.enter('escaped');
          break;
        }
        const outside = Math.abs(l - this.centreL) > this.halfWidth + t.margin;
        if (outside) { this.escape = 'flank'; this.enter('escaped'); this.out = true; }
        else if (this.frontS >= s) { this.enter('caught'); this.caught = true; this.depth = 0.35; }
        else if (this.frontS >= this.crownS + this.runout) { this.escape = 'outran'; this.enter('escaped'); this.out = true; }
        break;
      }
      case 'escaped':
        // Out of it: the debris runs on past to its run-out (drawn, no longer a threat).
        if (this.frontS < this.crownS + this.runout) { this.frontV = Math.min(t.vMax, this.frontV + t.accel * dt); this.frontS += this.frontV * dt; }
        break;
      case 'caught': {
        // The flow drags the rider under; only hard, sustained strokes keep them up (break-even ~0.57).
        this.depth = Math.max(0, Math.min(1, this.depth + (0.4 - 0.7 * Math.max(0, Math.min(1, effort))) * dt));
        if (this.time >= t.swimSeconds) {
          if (this.depth < 0.5) { this.escape = 'surfaced'; this.enter('surfaced'); }
          else { this.escape = 'buried'; this.enter('buried'); this.onBuried?.(s, l); }
          this.out = true;
        }
        break;
      }
      default: break;
    }
  }

  /** The debris front's distance above the rider, m (negative once it has passed). */
  get gap(): number {
    return this.riderS - this.frontS;
  }

  /** What the result card says about the slide ('' if none happened). */
  debrief(): { text: string; concept: Concept } | null {
    if (!this.escape || !this.line || !this.sp) return null;
    const p = this.line.profile, sp = this.sp;
    const loaded = sp.loaded[p.aspect] ?? false;
    const cause = `You triggered a ${sp.problem} on a ${Math.round(p.steepestDeg)}° ${SECTOR_NAMES[p.aspect]}-facing slope${loaded ? ' (a loaded aspect)' : ''}${p.convexity > 0.35 ? ' at a rollover' : ''}.`;
    switch (this.escape) {
      case 'flank': return { text: `${cause} Cutting out to the side was right.`, concept: 'escape routes' };
      case 'outran': return { text: `${cause} You outran it straight down: lucky. Cut out to the flank instead.`, concept: 'escape routes' };
      case 'surfaced': return { text: `${cause} Caught, but you swam to the top.`, concept: p.trap !== 'none' ? 'terrain traps' : 'escape routes' };
      default: return { text: `${cause} Buried${p.trap !== 'none' ? `: the ${p.trap} below made it deep` : ''}.`, concept: p.trap !== 'none' ? 'terrain traps' : loaded ? 'aspect and wind loading' : '30 degree rule' };
    }
  }

  private enter(ph: SlidePhase): void {
    this.phase = ph;
    this.time = 0;
  }
}

/**
 * The swim, read the same from every input: 0..1 effort. VR: how fast the hands stroke (m/s);
 * pad: how fast the left stick swings side to side; keyboard: alternating left / right presses.
 * Each is normalised so a vigorous effort on any of them reads about the same.
 */
export class SwimMeter {
  effort = 0;
  private avg = 0;
  private lx = NaN; private ly = 0; private lz = 0;
  private rx = NaN; private ry = 0; private rz = 0;
  private stickWas = 0;
  private keyWas = 0;

  reset(): void {
    this.effort = this.avg = 0;
    this.lx = this.rx = NaN;
    this.stickWas = this.keyWas = 0;
  }

  /** VR: tracked hand positions (any consistent frame), or null when lost. */
  hands(dt: number, l: { x: number; y: number; z: number } | null, r: { x: number; y: number; z: number } | null): number {
    let v = 0;
    if (l) { if (!Number.isNaN(this.lx)) v += Math.hypot(l.x - this.lx, l.y - this.ly, l.z - this.lz) / dt; this.lx = l.x; this.ly = l.y; this.lz = l.z; }
    if (r) { if (!Number.isNaN(this.rx)) v += Math.hypot(r.x - this.rx, r.y - this.ry, r.z - this.rz) / dt; this.rx = r.x; this.ry = r.y; this.rz = r.z; }
    // Two hands stroking at ~1.5 m/s each is a hard swim.
    return this.feed(dt, v / 3);
  }

  /** Pad: left stick x (-1..1); swinging it end to end ~3 times a second is a hard swim. */
  stick(dt: number, x: number): number {
    const v = Math.abs(x - this.stickWas) / dt;
    this.stickWas = x;
    return this.feed(dt, v / 6);
  }

  /** Keyboard: -1 left key, +1 right key, 0 neither; alternating ~3 times a second is a hard swim. */
  keys(dt: number, dir: number): number {
    if (dir !== 0) this.keyWas = dir;
    return this.stick(dt, this.keyWas);
  }

  private feed(dt: number, raw: number): number {
    // Averaged over ~0.8 s so a stroke cycle reads as steady effort (a flick is one big sample); a slow window, so stick or key flicks average out like strokes.
    this.avg += (raw - this.avg) * Math.min(1, dt / 0.8);
    this.effort = Math.min(1, this.avg);
    return this.effort;
  }
}

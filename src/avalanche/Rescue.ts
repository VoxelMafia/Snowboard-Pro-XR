/**
 * Avalanche stage 3: companion rescue. Your riding partner dropped in behind you and the slab took
 * them; you got out. Now it is on you, the way the pro courses teach it, step by step:
 *
 *   lastSeen -> signal (S-pattern until the beacon picks them up, ~50 m)
 *   -> coarse (follow the arrow along the flux line) -> fine (under 10 m: slow; under 3 m: beacon
 *   low, bracket for the lowest reading, mark it) -> probe (spiral at 25 cm, perpendicular to the
 *   slope, until a strike) -> dig (downhill of the probe, conveyor belt, airway first) -> done.
 *
 * All in fall-line coordinates (s down the line, l across; both metres). Pure and allocation-free
 * per step: the host feeds the walker's (s, l), a fresh press and a dig effort (DigMeter), and
 * reads the beacon, the step and one-shot cues back. The clock runs compressed (CLOCK_SCALE game
 * seconds per real second): burial survival falls off a cliff after ~15 minutes.
 */

export type RescueStep = 'lastSeen' | 'signal' | 'coarse' | 'fine' | 'probe' | 'dig' | 'done';
export type RescueOutcome = 'saved' | 'injured' | 'lost';

/** Game seconds per real second. */
export const CLOCK_SCALE = 4;
/** First signal: a real 3-antenna beacon picks a transmitter up at roughly this range, m. */
export const BEACON_RANGE = 50;
/** Probe spiral spacing, m. */
export const PROBE_STEP = 0.25;
/** A probe within this of the buried body (horizontally) strikes it, m. */
export const STRIKE_RADIUS = 0.25;
/** The beacon must read under this to mark the lowest point and start probing, m. */
export const MARK_UNDER = 3;
/** Past this many game minutes the dig ends as a recovery, not a rescue. */
export const LOST_AFTER_MIN = 45;

/** The buried transmitter: where, how deep (m) and which way its antenna lies (rad in the s-l plane). */
export interface Burial {
  s: number;
  l: number;
  depth: number;
  axis: number;
}

export interface BeaconReading {
  /** Signal in range. */
  live: boolean;
  /** The display's distance, m (along the flux line, so it reads long off the antenna's axis). */
  distance: number;
  /** Unit arrow in (s, l): the way the flux line runs toward the transmitter. */
  ds: number;
  dl: number;
}

/**
 * A crude 3-antenna transceiver: the buried beacon is a magnetic dipole; the receiver points along
 * the field line through it (so the approach curves, as on a real search) and turns field strength
 * into a distance. Allocation-free: writes `out`.
 */
export function readBeacon(b: Burial, s: number, l: number, out: BeaconReading): BeaconReading {
  // Receiver relative to the transmitter, metres: (s, l, up). The beacon is held ~1 m above the snow.
  const rs = s - b.s, rl = l - b.l, ru = b.depth + 0.15;
  const r = Math.hypot(rs, rl, ru);
  const ms = Math.cos(b.axis), ml = Math.sin(b.axis);
  const c = (ms * rs + ml * rl) / r;
  // Dipole field direction: 3 (m.r) r - m.
  let bs = 3 * c * (rs / r) - ms, bl = 3 * c * (rl / r) - ml;
  // Distance from strength: |B| ~ sqrt(1 + 3c^2) / r^3; calibrated to read r on the antenna's axis.
  out.distance = r * Math.cbrt(2 / Math.sqrt(1 + 3 * c * c));
  out.live = out.distance <= BEACON_RANGE;
  // The field line runs both ways: show the way that leads in.
  if (bs * -rs + bl * -rl < 0) { bs = -bs; bl = -bl; }
  let n = Math.hypot(bs, bl);
  if (n < 1e-6) { bs = -rs; bl = -rl; n = Math.hypot(bs, bl) || 1; }
  out.ds = bs / n;
  out.dl = bl / n;
  return out;
}

/** The k-th probe point of an Archimedean spiral at PROBE_STEP spacing round (cs, cl). */
export function spiralPoint(k: number, cs: number, cl: number, out: Float64Array): Float64Array {
  // Arc length k*step along r = step * theta / 2pi: theta ~ sqrt(4 pi k).
  const th = Math.sqrt(4 * Math.PI * k);
  const r = (PROBE_STEP * th) / (2 * Math.PI);
  out[0] = cs + r * Math.cos(th);
  out[1] = cl + r * Math.sin(th);
  return out;
}

/** Probes before the spiral gives up (about 3 m out): re-bracket. */
export const SPIRAL_MAX = 460;

/** Shovel work to expose the airway, in full-effort real seconds: a hole 1.5x as long downhill as it is deep. */
export function digWork(depth: number): number {
  return 6 + 14 * depth * depth;
}

/** How it ends, by the game clock at the moment the airway is clear. */
export function outcomeAt(minutes: number): RescueOutcome {
  return minutes <= 15 ? 'saved' : minutes <= 35 ? 'injured' : 'lost';
}

/** One short line per step: what to do, and why (what a pro course would tell you). */
export const STEP_TEXT: Record<RescueStep, { title: string; why: string }> = {
  lastSeen: { title: 'Mark the last-seen point', why: 'They are almost always below it, in the flow line. It shrinks the search area.' },
  signal: { title: 'Beacon to SEARCH. Zig-zag the debris', why: 'Lanes no wider than 40 m, below the last-seen point, until a signal shows (~50 m).' },
  coarse: { title: 'Follow the arrow', why: 'The arrow follows the flux line: the path curves. Trust it, move fast while the numbers drop.' },
  fine: { title: 'Slow down. Under 3 m: beacon low, bracket', why: 'Hold it on the snow, cross the spot, mark the lowest reading. The arrow lies this close.' },
  probe: { title: 'Probe in a spiral, 25 cm apart', why: 'Straight down into the slope. A soft, giving strike is a body; hard is ground or rock.' },
  dig: { title: 'Dig downhill of the probe', why: 'Start 1.5x the depth below it, throw snow sideways (conveyor belt), clear the airway first.' },
  done: { title: '', why: '' },
};

const WORST = { search: 60, probe: 20, dig: 40 };

export class Rescue {
  step: RescueStep = 'done';
  /** Real seconds since the burial. */
  real = 0;
  readonly burial: Burial = { s: 0, l: 0, depth: 1, axis: 0 };
  /** Last-seen point (s, l). */
  seenS = 0;
  seenL = 0;
  readonly beacon: BeaconReading = { live: false, distance: Infinity, ds: 0, dl: 0 };
  /** Lowest reading seen in the fine search. */
  lowest = Infinity;
  /** Probe spiral centre and progress. */
  probeS = 0;
  probeL = 0;
  probes = 0;
  /** Where the last probe went in (s, l). */
  readonly lastProbe = new Float64Array(2);
  /** 0..1 of the dig done. */
  dug = 0;
  outcome: RescueOutcome | null = null;
  /** Real seconds spent per phase. */
  tSearch = 0;
  tProbe = 0;
  tDig = 0;
  /** A short nudge for a press that did nothing ('' none), shown on the panel for a moment. */
  nudge = '';
  nudgeTime = 0;
  /** One-shot cues for the frame they happen. */
  beep = false;
  strike = false;
  scoop = false;
  found = false;
  private beepClock = 0;
  private scoopWork = 0;

  get active(): boolean {
    return this.step !== 'done';
  }

  /** Game minutes on the clock. */
  get minutes(): number {
    return (this.real * CLOCK_SCALE) / 60;
  }

  /** Start: the partner is buried at `b`, last seen at (seenS, seenL). */
  begin(b: Burial, seenS: number, seenL: number): void {
    Object.assign(this.burial, b);
    this.seenS = seenS;
    this.seenL = seenL;
    this.step = 'lastSeen';
    this.real = this.tSearch = this.tProbe = this.tDig = 0;
    this.lowest = Infinity;
    this.probes = 0;
    this.dug = 0;
    this.outcome = null;
    this.nudge = '';
    this.beepClock = this.scoopWork = 0;
  }

  cancel(): void {
    this.step = 'done';
  }

  /** One step: the walker at (s, l), `press` a fresh action press, `effort` 0..1 the dig (DigMeter). */
  update(dt: number, s: number, l: number, press: boolean, effort: number): void {
    this.beep = this.strike = this.scoop = this.found = false;
    if (this.step === 'done') return;
    this.real += dt;
    this.nudgeTime = Math.max(0, this.nudgeTime - dt);
    if (this.nudgeTime === 0) this.nudge = '';
    if (this.step !== 'lastSeen') readBeacon(this.burial, s, l, this.beacon);
    else this.beacon.live = false;
    // The beacon beeps faster the closer it reads.
    if (this.beacon.live && this.step !== 'dig') {
      this.beepClock -= dt;
      if (this.beepClock <= 0) { this.beep = true; this.beepClock = Math.max(0.12, Math.min(1.1, this.beacon.distance / 25)); }
    }
    switch (this.step) {
      case 'lastSeen':
        if (press) this.step = 'signal';
        break;
      case 'signal':
        this.tSearch += dt;
        if (this.beacon.live) this.step = 'coarse';
        break;
      case 'coarse':
        this.tSearch += dt;
        if (!this.beacon.live) this.step = 'signal';
        else if (this.beacon.distance < 10) this.step = 'fine';
        break;
      case 'fine': {
        this.tSearch += dt;
        const d = this.beacon.distance;
        if (d > 12) { this.step = 'coarse'; this.lowest = Infinity; break; }
        if (d < 3) this.lowest = Math.min(this.lowest, d);
        if (press) {
          if (d < MARK_UNDER) { this.probeS = s; this.probeL = l; this.probes = 0; this.step = 'probe'; }
          else this.say('Closer: mark under 3 m');
        }
        break;
      }
      case 'probe':
        this.tProbe += dt;
        if (press) {
          spiralPoint(this.probes++, this.probeS, this.probeL, this.lastProbe);
          const h = Math.hypot(this.lastProbe[0]! - this.burial.s, this.lastProbe[1]! - this.burial.l);
          if (h <= STRIKE_RADIUS) { this.strike = true; this.step = 'dig'; this.scoopWork = 0; }
          else if (this.probes >= SPIRAL_MAX) { this.step = 'fine'; this.lowest = Infinity; this.say('No strike: bracket again'); }
        }
        break;
      case 'dig': {
        this.tDig += dt;
        const e = Math.max(0, Math.min(1, effort));
        this.dug = Math.min(1, this.dug + (e * dt) / digWork(this.burial.depth));
        this.scoopWork += e * dt;
        if (this.scoopWork >= 0.7) { this.scoopWork -= 0.7; this.scoop = true; }
        if (this.dug >= 1) this.finish(outcomeAt(this.minutes));
        break;
      }
      default: break;
    }
    if (this.active && this.minutes >= LOST_AFTER_MIN) this.finish('lost');
  }

  /** What the result card says, and the one lesson to take home. */
  debrief(): string {
    if (!this.outcome) return '';
    const mm = (t: number): string => { const g = Math.round(t * CLOCK_SCALE); return `${Math.floor(g / 60)}:${String(g % 60).padStart(2, '0')}`; };
    const head = this.outcome === 'saved' ? 'Your partner is out and breathing.'
      : this.outcome === 'injured' ? 'Your partner is alive, but hypothermic and hurt.'
      : 'Too late: your partner did not make it.';
    // The lesson: the phase that cost the most against what a trained team manages.
    const over = { search: this.tSearch / WORST.search, probe: this.tProbe / WORST.probe, dig: this.tDig / WORST.dig };
    const worst = over.search >= over.probe && over.search >= over.dig ? 'search' : over.probe >= over.dig ? 'probe' : 'dig';
    const lesson = worst === 'search' ? 'Lesson: S-pattern from the last-seen point, then follow the arrow fast and slow down only under 10 m.'
      : worst === 'probe' ? 'Lesson: bracket tight at the lowest reading, then a 25 cm spiral finds them in a few probes.'
      : 'Lesson: dig from downhill, 1.5x the depth below the probe, and move snow sideways like a conveyor belt.';
    return `${head} Found in ${mm(this.real)} (search ${mm(this.tSearch)}, probe ${mm(this.tProbe)}, dig ${mm(this.tDig)}), ${this.burial.depth.toFixed(1)} m deep. ${lesson} Ride steep slopes one at a time.`;
  }

  private finish(o: RescueOutcome): void {
    this.outcome = o;
    this.found = true;
    this.step = 'done';
  }

  private say(t: string): void {
    this.nudge = t;
    this.nudgeTime = 2;
  }
}

/** Where the slide buried the partner, from the slab (seeded): deep in the deposit, below the last-seen point. */
export function planBurial(crownS: number, centreL: number, halfWidth: number, runout: number, rnd: () => number): { burial: Burial; seenS: number; seenL: number } {
  const seenS = crownS + 18 + rnd() * 25;
  const seenL = centreL + (rnd() * 2 - 1) * halfWidth * 0.5;
  return {
    seenS,
    seenL,
    burial: {
      // Carried 35-90 m on from where they went under, into the thick of the deposit.
      s: Math.min(crownS + runout * 0.95, seenS + 35 + rnd() * 55),
      l: seenL + (rnd() * 2 - 1) * 10,
      depth: 0.7 + rnd() * 1.1,
      axis: rnd() * Math.PI,
    },
  };
}

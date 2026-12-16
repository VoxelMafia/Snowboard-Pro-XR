import type { BailReason, EventBus, GameEvents, LandingEvent } from '../core/EventBus';
import type { Feature, FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';

export interface Callout {
  /** e.g. "BS 360 Indy", "50-50 box", "Big air". */
  trick: string;
  /** STOMP / SKETCHY / BAIL, plus SWEET SPOT / KNUCKLE / FLAT notes. */
  verdict: string;
  points: number;
  time: number;
}

const BAIL_TEXT: Record<BailReason, string> = {
  edgeCatch: 'Caught an edge',
  impact: 'Landed too hard',
  underRotated: 'Landed sideways',
  overFlipped: 'Landed on your head',
  grabbing: 'Still grabbing at touchdown',
  railBalance: 'Fell off the rail',
  balance: 'Lost balance',
  caseKnuckle: 'Cased the knuckle',
  tree: 'Hit a tree',
  rock: 'Hit a rock',
  obstacle: 'Hit an obstacle',
  sink: 'Sank in the water',
  avalanche: 'Buried by the avalanche',
};

/**
 * Turns physics events into named tricks, landing verdicts, points and the flow multiplier.
 * Pure listener: it never changes the simulation, so it can't break determinism.
 */
export class TrickTracker {
  /** Banked score. Tricks first build a combo; it banks when the chain ends, and a bail loses it. */
  score = 0;
  /** Tricks in the current chain, and their points so far (before the chain multiplier). */
  combo = 0;
  comboPoints = 0;
  /** Seconds left to land the next trick before the chain banks. */
  comboTimer = 0;
  /** Seconds on the snow allowed between tricks to keep a chain alive. */
  comboWindow = 3;
  flow = 1;
  tricks = 0;
  last: Callout | null = null;
  bailText: string | null = null;
  private readonly scratch: Feature[] = [];
  private readonly loc = new Float64Array(2);
  /** Rail tricks since the last landing, in order: a chain of them (and a hop to the next log) is one line. */
  private readonly railParts: string[] = [];
  private railKind = '';
  /** Turn made getting on, rad, and whether the board left the rail lying across it. */
  private railOn = 0;
  private railAcross = false;

  constructor(
    bus: EventBus<GameEvents>,
    private readonly spline: SlopeSpline,
    private readonly features: FeaturePlacer | null,
  ) {
    bus.on('land', (e) => this.onLand(e));
    bus.on('railLock', (e) => {
      const name = e.trick ?? (e.style === 'fiftyFifty' ? '50-50' : 'Boardslide');
      // Square onto a slide is the trick itself; three quarters and more (or a half onto a 50-50) is a spin on.
      const turn = e.spinOn ?? 0, quarters = Math.round(Math.abs(turn) / (Math.PI / 2));
      const spun = quarters >= (e.style === 'boardslide' ? 3 : 2);
      this.railParts.push(spun ? `${turn > 0 ? 'BS' : 'FS'} ${quarters * 90} on ${name}` : name);
      this.railKind = e.kind;
      this.railOn = turn;
      this.railPoints += 50 + (spun ? quarters * 100 : 0) + (name === '50-50' ? 0 : 75);
    });
    bus.on('railTrick', (e) => {
      this.railParts.push(e.trick);
      this.railPoints += 100;
    });
    // Scored on the landing that follows (a rail you fall off doesn't count).
    bus.on('railExit', (e) => {
      this.railAcross = e.style === 'boardslide';
      this.railPoints += Math.round(e.distance * 25);
    });
    bus.on('edgeSave', (e) => {
      // Pulling a wobble back from the brink is worth a little, and keeps a chain alive.
      const points = Math.round((40 + 60 * e.peak) * this.flow);
      this.addToCombo(points);
      if (this.last && e.time - this.last.time < 1.2) return; // don't stomp on a fresh trick callout
      this.last = { trick: 'Edge save', verdict: e.peak > 0.85 ? 'CLUTCH' : 'SAVED', points, time: e.time };
    });
    bus.on('bail', (e) => {
      this.bailText = BAIL_TEXT[e.reason];
      this.combo = 0; // a bail loses the unbanked chain
      this.comboPoints = 0;
      this.comboTimer = 0;
      this.clearRail();
      this.last = { trick: BAIL_TEXT[e.reason], verdict: 'BAIL', points: 0, time: e.time };
    });
  }

  private railPoints = 0;
  private clearRail(): void {
    this.railParts.length = 0;
    this.railPoints = 0;
    this.railAcross = false;
  }

  /** Call on every frame (or step) to decay flow while not carving cleanly. */
  update(dt: number, carving: boolean): void {
    if (carving) this.flow = Math.min(8, this.flow + dt * 0.05);
    if (this.combo > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.bank();
    }
  }

  /** Chain multiplier: x1, x2, x3 ... capped at x10. */
  get comboMultiplier(): number {
    return Math.min(10, Math.max(1, this.combo));
  }

  /** Bank the running chain into the score now (also called at run end). */
  bank(): void {
    this.score += this.comboPoints * this.comboMultiplier;
    this.combo = 0;
    this.comboPoints = 0;
    this.comboTimer = 0;
  }

  private addToCombo(points: number): void {
    this.combo++;
    this.comboPoints += points;
    this.comboTimer = this.comboWindow;
  }

  reset(): void {
    this.score = 0;
    this.flow = 1;
    this.tricks = 0;
    this.last = null;
    this.bailText = null;
    this.clearRail();
    this.combo = 0;
    this.comboPoints = 0;
    this.comboTimer = 0;
  }

  /**
   * Name the rotation: spins in 180s, flips by direction, and the classic off-axis combos
   * (backflip + spin = Cork, the single 540 a Rodeo; frontflip + spin = Misty).
   */
  static rotationName(spin: number, flip: number): string {
    const halves = Math.round(Math.abs(spin) / Math.PI);
    const flips = Math.round(Math.abs(flip) / (2 * Math.PI));
    if (flips === 0) return TrickTracker.spinName(spin);
    const mult = flips === 1 ? '' : flips === 2 ? 'Double ' : flips === 3 ? 'Triple ' : `${flips}x `;
    const back = flip > 0;
    if (halves < 2) return flips === 1 ? (back ? 'Backflip' : 'Frontflip') : `${mult}${back ? 'backflip' : 'frontflip'}`;
    const name = back ? (flips === 1 && halves === 3 ? 'Rodeo' : 'Cork') : 'Misty';
    return `${spin > 0 ? 'BS' : 'FS'} ${mult}${name} ${halves * 180}`;
  }

  /** Spin name in 180s, e.g. 'BS 360'. Positive (counter-clockwise from above) = backside for regular. */
  static spinName(rotation: number): string {
    const halves = Math.round(Math.abs(rotation) / Math.PI);
    if (halves === 0) return '';
    return `${rotation > 0 ? 'BS' : 'FS'} ${halves * 180}`;
  }

  private onLand(e: LandingEvent): void {
    if (e.grade === 'bail') return;
    const parts: string[] = [];
    let points = 0;
    // Back or front goes by the line of travel; physics counts it against the board's nose, which trails riding switch.
    const flip = (e.flip ?? 0) * (e.switchTakeoff ? -1 : 1);
    let rot = TrickTracker.rotationName(e.rotation, flip);
    if (this.railParts.length) {
      parts.push(`${this.railParts.join(' to ')} ${this.railKind}`);
      points += this.railPoints;
      // Off a slide the board has a quarter turn to make up: 270 and 450 out. Against the way it came on: a pretzel.
      if (this.railAcross && Math.abs(flip) < Math.PI) {
        const quarters = Math.round((Math.abs(e.rotation) / (Math.PI / 2) - 1) / 2) * 2 + 1;
        const pretzel = Math.abs(this.railOn) > 0.8 && this.railOn * e.rotation < 0;
        rot = quarters < 3 ? '' : `${pretzel ? 'Pretzel ' : ''}${e.rotation > 0 ? 'BS' : 'FS'} ${quarters * 90} out`;
      }
      this.clearRail();
    }
    if (rot) {
      parts.push(rot);
      points += Math.round(Math.abs(e.rotation) / Math.PI) * 200 + Math.round(Math.abs(flip) / (2 * Math.PI)) * 500;
    }
    if (e.grabTime > 0.2) {
      // Held longer and tweaked harder (leaning right into it) both pay.
      const tweak = e.grabTweak ?? 0;
      parts.push(`${tweak > 0.8 ? 'Tweaked ' : ''}${e.grabKind || 'Indy'}`);
      points += Math.round((100 + e.grabTime * 200) * (1 + tweak));
    }
    if (!parts.length) parts.push(e.airTime > 1 ? 'Big air' : 'Air');
    if (e.switchTakeoff) {
      // A frontside spin from switch has its own name: a Cab.
      if (parts[0]!.startsWith('FS ') && parts[0] === rot) parts[0] = `Cab ${rot.slice(3)}`;
      else parts.unshift('Switch');
      points = Math.round(points * 1.25);
    }
    points += Math.round(e.airTime * 120);

    let verdict = e.grade === 'stomp' ? 'STOMP' : 'SKETCHY';
    const zone = this.zoneAt(e.x, e.z);
    if (zone === 'sweet') { verdict += ' · SWEET SPOT'; points = Math.round(points * 1.5); }
    else if (zone === 'knuckle') verdict += ' · KNUCKLE';
    else if (zone === 'flat') verdict += ' · FLAT';
    if (this.stashAt(e.x, e.z)) { verdict += ' · STASH'; points *= 2; }
    if (e.switchLanding) parts.push('(switch)');

    if (e.grade === 'stomp') this.flow = Math.min(8, this.flow + 0.5);
    else { this.flow = Math.max(1, this.flow - 1); points = Math.round(points * 0.5); }
    points = Math.round(points * this.flow);
    this.addToCombo(points);
    this.tricks++;
    if (this.combo > 1) verdict += ` · x${this.comboMultiplier} COMBO`;
    this.last = { trick: parts.join(' '), verdict, points, time: e.time };
  }

  /** True if (x, z) is on a hidden stash (a reward for exploring the glades). */
  private stashAt(x: number, z: number): boolean {
    if (!this.features) return false;
    this.spline.project(x, z, 0, this.loc);
    return this.features.stashAt(this.loc[0]!, this.loc[1]!) !== null;
  }

  private zoneAt(x: number, z: number): string | null {
    if (!this.features) return null;
    this.spline.project(x, z, 0, this.loc);
    const s = this.loc[0]!, l = this.loc[1]!;
    for (const f of this.features.featuresIn(s - 1, s + 1, this.scratch, l, l)) {
      if (Math.abs(l - f.lateral) > f.width / 2 + 2) continue;
      const zone = this.features.landingZone(f, s);
      if (zone) return zone;
    }
    return null;
  }
}

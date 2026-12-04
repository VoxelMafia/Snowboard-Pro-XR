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
  grabbing: 'Still grabbing at touchdown',
  railBalance: 'Fell off the rail',
  caseKnuckle: 'Cased the knuckle',
  tree: 'Hit a tree',
};

/**
 * Turns physics events into named tricks, landing verdicts, points and the flow multiplier.
 * Pure listener: it never changes the simulation, so it can't break determinism.
 */
export class TrickTracker {
  score = 0;
  flow = 1;
  tricks = 0;
  last: Callout | null = null;
  bailText: string | null = null;
  private readonly scratch: Feature[] = [];
  private readonly loc = new Float64Array(2);
  private railLabel = '';
  private pendingRail = '';

  constructor(
    bus: EventBus<GameEvents>,
    private readonly spline: SlopeSpline,
    private readonly features: FeaturePlacer | null,
  ) {
    bus.on('land', (e) => this.onLand(e));
    bus.on('railLock', (e) => {
      this.railLabel = `${e.style === 'fiftyFifty' ? '50-50' : 'Boardslide'} ${e.kind}`;
    });
    bus.on('railExit', (e) => {
      // Scored on the landing that follows (a rail you fall off doesn't count).
      this.pendingRail = `${this.railLabel}`;
      this.railPoints = Math.round(50 + e.distance * 25);
    });
    bus.on('edgeSave', (e) => {
      // Pulling a wobble back from the brink is worth a little, and keeps the flow going.
      const points = Math.round((40 + 60 * e.peak) * this.flow);
      this.score += points;
      if (this.last && e.time - this.last.time < 1.2) return; // don't stomp on a fresh trick callout
      this.last = { trick: 'Edge save', verdict: e.peak > 0.85 ? 'CLUTCH' : 'SAVED', points, time: e.time };
    });
    bus.on('bail', (e) => {
      this.bailText = BAIL_TEXT[e.reason];
      this.last = { trick: BAIL_TEXT[e.reason], verdict: 'BAIL', points: 0, time: e.time };
    });
  }

  private railPoints = 0;

  /** Call on every frame (or step) to decay flow while not carving cleanly. */
  update(dt: number, carving: boolean): void {
    if (carving) this.flow = Math.min(8, this.flow + dt * 0.05);
  }

  reset(): void {
    this.score = 0;
    this.flow = 1;
    this.tricks = 0;
    this.last = null;
    this.bailText = null;
    this.pendingRail = '';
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
    if (this.pendingRail) {
      parts.push(this.pendingRail);
      points += this.railPoints;
      this.pendingRail = '';
    }
    const spin = TrickTracker.spinName(e.rotation);
    if (spin) { parts.push(spin); points += Math.round(Math.abs(e.rotation) / Math.PI) * 200; }
    if (e.grabTime > 0.2) { parts.push('Indy'); points += Math.round(100 + e.grabTime * 150); }
    if (!parts.length) parts.push(e.airTime > 1 ? 'Big air' : 'Air');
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
    this.score += points;
    this.tricks++;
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

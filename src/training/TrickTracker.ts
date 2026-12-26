import type { BailReason, EventBus, GameEvents, LandingEvent } from '../core/EventBus';
import type { Feature, FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { STUNTS } from '../physics/Stunts';
import { COMBO, Combo, POINTS, butterPoints, linePoints, stuntPoints, superPoints, trickPoints, type TrickFacts } from '../score/Scoring';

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
  boardOff: 'Board still in your hands at touchdown',
};

/** Flow at which the energy is full. */
export const FLOW_FULL = 3;

/**
 * Turns physics events into named tricks, landing verdicts, points and the flow multiplier.
 * Pure listener: it never changes the simulation, so it can't break determinism.
 */
export class TrickTracker {
  /** Banked score. Tricks first build a combo; it banks when the chain ends, and a bail loses it. */
  score = 0;
  /** The chain being built: its tricks, their points before the multiplier, and the seconds left on the snow before it banks. */
  readonly chain = new Combo();
  get combo(): number { return this.chain.links; }
  get comboPoints(): number { return this.chain.points; }
  get comboTimer(): number { return this.chain.timer; }
  /** Seconds on the snow allowed between a landing and the next take-off to keep a chain alive. */
  readonly comboWindow = COMBO.window;
  /** How cleanly the rider has been riding (carving and stomps raise it). Shown in the debug panel; the points don't depend on it. */
  flow = 1;
  /** The flow as energy, 0..1: full after about four clean landings. It lights the board and the jacket and opens the biggest moves. */
  get energy(): number { return Math.min(1, (this.flow - 1) / (FLOW_FULL - 1)); }
  /** Perfect slams since the last landing. */
  private slams = 0;
  /** A trick was named and counted (`last`); a chain was banked for `points`; a chain was lost in a crash. */
  onTrick: ((c: Callout) => void) | null = null;
  onBank: ((points: number, links: number) => void) | null = null;
  onDrop: (() => void) | null = null;
  /** In the air, on a rail, seconds into a butter: the chain's clock stands still. */
  private inAir = false;
  private onRail = false;
  private butterTime = 0;
  /** Game time as far as this listener knows it: the last event's, carried on by update(). */
  private clock = 0;
  private readonly facts: TrickFacts = { halves: 0, flips: 0, grabTime: 0, tweak: 0, airTime: 0, switchTakeoff: false, switchLanding: false, rail: 0, stomped: true, sweetSpot: false, stash: false };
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
  /**
   * Lines of pieces since the last landing: the line being ridden (0 = none), the piece last left,
   * whether it has been ridden from its first piece without a miss, and what that has earned so far.
   */
  private line = 0;
  private linePiece = -1;
  private lineClean = false;
  private linesWhole = 0;
  private lineTransfers = 0;

  constructor(
    bus: EventBus<GameEvents>,
    private readonly spline: SlopeSpline,
    private readonly features: FeaturePlacer | null,
  ) {
    bus.on('land', (e) => { this.inAir = this.onRail = false; this.clock = e.time; this.onLand(e); });
    bus.on('takeoff', (e) => { this.inAir = true; this.clock = e.time; });
    bus.on('railLock', (e) => {
      this.onRail = true;
      this.inAir = false;
      const name = e.trick ?? (e.style === 'fiftyFifty' ? '50-50' : 'Boardslide');
      // Square onto a slide is the trick itself; three quarters and more (or a half onto a 50-50) is a spin on.
      const turn = e.spinOn ?? 0, quarters = Math.round(Math.abs(turn) / (Math.PI / 2));
      const spun = quarters >= (e.style === 'boardslide' ? 3 : 2);
      const line = e.line ?? 0, piece = e.piece ?? 0;
      // The next piece of the same line (after a hop over a gap) carries the same trick on: it is not named again.
      const carriesOn = line !== 0 && line === this.line && !spun && this.railParts.length > 0 && this.railParts[this.railParts.length - 1] === name;
      // Flipped on the way onto it (a hop from rail to rail): named in front of what it came down in.
      const flips = e.flips ?? 0;
      const flipName = flips === 0 ? '' : `${Math.abs(flips) > 1 ? (Math.abs(flips) === 2 ? 'Double ' : 'Triple ') : ''}${flips > 0 ? 'Backflip' : 'Frontflip'} `;
      // A super move held on the way on belongs to the rail: "Superman to Skyscraper".
      if (e.superKind) { this.railParts.push(e.superKind); this.railPoints += superPoints(e.superKind, e.superTime ?? 0); }
      if (!carriesOn || flips !== 0) this.railParts.push(flipName + (spun ? `${turn * TrickTracker.stance > 0 ? 'FS' : 'BS'} ${quarters * 90} on ${name}` : flips !== 0 ? `to ${name}` : name));
      if (line !== this.line) {
        // Onto another line with no snow touched since the last one: a transfer.
        if (line !== 0 && this.line !== 0) this.lineTransfers++;
        this.line = line;
        this.lineClean = piece === 0;
      } else if (line !== 0 && piece !== this.linePiece + 1 && piece !== this.linePiece) this.lineClean = false; // a piece was missed (hopped off and back onto the same one is no miss)
      this.linePiece = piece;
      this.railKind = e.kind;
      this.railOn = turn;
      this.railPoints += POINTS.railOn + (spun ? quarters * POINTS.railSpinQuarter : 0) + (name === '50-50' ? 0 : POINTS.railAcross) + Math.abs(flips) * POINTS.railFlip;
    });
    bus.on('railTrick', (e) => {
      // (the same stunt again is not named again; its pay is counted when it ends)
      if (e.stunt) { if (!this.railParts.includes(e.trick)) this.railParts.push(e.trick); return; }
      this.railParts.push(e.trick);
      this.railPoints += POINTS.railChange;
    });
    bus.on('strapIn', (e) => { if (e.perfect) this.slams++; });
    bus.on('stuntEnd', (e) => {
      const bit = 1 << STUNTS.indexOf(e.kind);
      this.railPoints += stuntPoints(e.kind, e.held, (this.stuntsDone & bit) !== 0);
      this.stuntsDone |= bit;
    });
    // Scored on the landing that follows (a rail you fall off doesn't count).
    bus.on('railExit', (e) => {
      this.railAcross = e.style === 'boardslide';
      this.onRail = false;
      this.inAir = true; // until the landing that follows
      this.railPoints += Math.round(e.distance * POINTS.railMetre);
      if (e.line && e.line === this.line) {
        this.linePiece = e.piece ?? 0;
        // Off the far end of the last piece, every piece ridden: the whole line.
        if (this.lineClean && e.end && this.linePiece === (e.pieces ?? 1) - 1) this.linesWhole++;
        if (!e.end) this.lineClean = false; // hopped off early: the rest of this piece was not ridden
      }
    });
    bus.on('edgeSave', (e) => {
      // Pulling a wobble back from the brink is worth a little, and keeps a chain alive.
      const points = this.chain.add('Edge save', Math.round(POINTS.edgeSave + POINTS.edgeSaveClose * e.peak));
      if (this.last && e.time - this.last.time < 1.2) return; // don't stomp on a fresh trick callout
      this.say('Edge save', e.peak > 0.85 ? 'CLUTCH' : 'SAVED', points, e.time);
    });
    bus.on('bail', (e) => {
      this.bailText = e.ice ? 'Hit a block of ice' : BAIL_TEXT[e.reason];
      const had = this.chain.links > 0;
      this.chain.drop(); // a bail loses the unbanked chain
      this.flow = 1;
      this.slams = 0;
      this.inAir = this.onRail = false;
      this.butterTime = 0;
      this.clock = e.time;
      this.clearRail();
      this.say(this.bailText, 'BAIL', 0, e.time);
      if (had) this.onDrop?.();
    });
  }

  private railPoints = 0;
  /** Stunts already paid since the last landing, a bit each (by STUNTS). */
  private stuntsDone = 0;
  private clearRail(): void {
    this.railParts.length = 0;
    this.railPoints = 0;
    this.stuntsDone = 0;
    this.railAcross = false;
    this.line = 0;
    this.linePiece = -1;
    this.lineClean = false;
    this.linesWhole = this.lineTransfers = 0;
  }

  /**
   * Call on every step while the rider is up. `butter`: 0..1 how much the board is pressed onto one
   * end in a thrown slide (SnowboardPhysics.butter). Nothing is allocated here unless a trick ends.
   */
  update(dt: number, carving: boolean, butter = 0): void {
    this.clock += dt;
    if (carving) this.flow = Math.min(8, this.flow + dt * 0.05);
    if (butter > 0.5 && !this.inAir && !this.onRail) this.butterTime += dt;
    else if (this.butterTime > 0) {
      const points = butterPoints(this.butterTime);
      this.butterTime = 0;
      if (points > 0) {
        this.tricks++;
        this.say('Butter', '', this.chain.add('Butter', points), this.clock);
      }
    }
    if (this.chain.tick(dt, this.inAir || this.onRail || this.butterTime > 0)) this.bank();
  }

  /** Chain multiplier: the number of different tricks in the chain, capped at x10. */
  get comboMultiplier(): number {
    return this.chain.multiplier;
  }

  /** Bank the running chain into the score now. */
  bank(): void {
    const links = this.chain.links;
    if (links === 0) return;
    const points = this.chain.bank();
    this.score += points;
    this.onBank?.(points, links);
  }

  private say(trick: string, verdict: string, points: number, time: number): void {
    this.last = { trick, verdict, points, time };
    this.onTrick?.(this.last);
  }

  reset(): void {
    this.score = 0;
    this.flow = 1;
    this.tricks = 0;
    this.last = null;
    this.bailText = null;
    this.slams = 0;
    this.clearRail();
    this.chain.reset();
    this.inAir = this.onRail = false;
    this.butterTime = 0;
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
    return `${spin * TrickTracker.stance > 0 ? 'FS' : 'BS'} ${mult}${name} ${halves * 180}`;
  }

  /** +1 regular (left foot leads, chest to the right of the nose), -1 goofy. Decides which way round is frontside. */
  static stance = 1;

  /**
   * Spin name in 180s, e.g. 'FS 360'. Frontside is the way that turns the chest down the hill first:
   * for a regular rider counter-clockwise seen from above (positive, a turn to the left), for a goofy
   * rider clockwise. Riding switch it is the other way round (the caller mirrors the angle).
   */
  static spinName(rotation: number): string {
    const halves = Math.round(Math.abs(rotation) / Math.PI);
    if (halves === 0) return '';
    return `${rotation * TrickTracker.stance > 0 ? 'FS' : 'BS'} ${halves * 180}`;
  }

  private onLand(e: LandingEvent): void {
    if (e.grade === 'bail') { this.slams = 0; return; }
    const parts: string[] = [];
    // Back or front (flip) and frontside or backside (spin) go by the line of travel; physics counts both
    // against the board's nose, which trails riding switch.
    const way = e.switchTakeoff ? -1 : 1;
    const flip = (e.flip ?? 0) * way, spin = e.rotation * way;
    let rot = TrickTracker.rotationName(spin, flip);
    const f = this.facts;
    f.rail = 0;
    if (this.railParts.length) {
      parts.push(`${this.railParts.join(' to ')} ${this.railKind}`);
      if (this.linesWhole > 0) parts.push(this.lineTransfers > 0 ? 'full line transfer' : 'full line');
      else if (this.lineTransfers > 0) parts.push('line transfer');
      f.rail = this.railPoints + linePoints(this.linesWhole, this.lineTransfers);
      // Off a slide the board has a quarter turn to make up: 270 and 450 out. Against the way it came on: a pretzel.
      if (this.railAcross && Math.abs(flip) < Math.PI) {
        const quarters = Math.round((Math.abs(e.rotation) / (Math.PI / 2) - 1) / 2) * 2 + 1;
        const pretzel = Math.abs(this.railOn) > 0.8 && this.railOn * e.rotation < 0;
        rot = quarters < 3 ? '' : `${pretzel ? 'Pretzel ' : ''}${spin * TrickTracker.stance > 0 ? 'FS' : 'BS'} ${quarters * 90} out`;
      }
      this.clearRail();
    }
    f.halves = rot ? Math.round(Math.abs(e.rotation) / Math.PI) : 0;
    f.flips = rot ? Math.round(Math.abs(flip) / (2 * Math.PI)) : 0;
    // A frontside spin from switch has its own name: a Cab. Everything else from switch says so.
    const cab = e.switchTakeoff && rot.startsWith('FS ');
    if (rot) parts.push(cab ? `Cab ${rot.slice(3)}` : rot);
    f.grabTime = 0;
    f.tweak = e.grabTweak ?? 0;
    if (e.grabTime > 0.2) {
      // Held longer and tweaked harder (leaning right into it) both pay.
      parts.push(`${f.tweak > 0.8 ? 'Tweaked ' : ''}${e.grabKind || 'Indy'}`);
      f.grabTime = e.grabTime;
    }
    // Feet out of the bindings: named first, "One-foot BS 360 Indy", "Board-off Backflip".
    f.superKind = e.superKind ?? '';
    f.superTime = e.superTime ?? 0;
    if (f.superKind) parts.unshift(f.superKind);
    if (!parts.length) parts.push(e.airTime > 1 ? 'Big air' : 'Air');
    else if (parts.length === 1 && f.superKind) parts.push(e.airTime > 1 ? 'Big air' : 'Air');
    if (e.switchTakeoff && !cab) parts.unshift('Switch');
    f.airTime = e.airTime;
    f.slams = this.slams;
    this.slams = 0;
    f.switchTakeoff = e.switchTakeoff;
    f.switchLanding = e.switchLanding;
    f.stomped = e.grade === 'stomp';

    let verdict = f.stomped ? 'STOMP' : 'SKETCHY';
    const zone = this.zoneAt(e.x, e.z);
    f.sweetSpot = zone === 'sweet';
    if (f.slams > 0) verdict += ' · PERFECT SLAM';
    if (zone === 'sweet') verdict += ' · SWEET SPOT';
    else if (zone === 'knuckle') verdict += ' · KNUCKLE';
    else if (zone === 'flat') verdict += ' · FLAT';
    f.stash = this.stashAt(e.x, e.z);
    if (f.stash) verdict += ' · STASH';
    if (e.switchLanding) parts.push('(switch)');

    this.flow = f.stomped ? Math.min(8, this.flow + 0.5) : Math.max(1, this.flow - 1);
    const trick = parts.join(' ');
    // Done again and again a trick is worth less: what it counted for is what is shown.
    const points = this.chain.add(trick, trickPoints(f));
    this.tricks++;
    if (this.chain.multiplier > 1) verdict += ` · x${this.chain.multiplier} COMBO`;
    this.say(trick, verdict, points, e.time);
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

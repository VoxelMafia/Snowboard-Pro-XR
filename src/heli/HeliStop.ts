import { STOP_SPEED, STOP_TIME, type RiderSignals } from '../progress/CarRun';
import { LOT_DEPTH, LOT_SPACING, ROAD_HALF, ROAD_SPACING, type Lot, type PassRoads } from '../progress/Roads';

/** The helicopter waits in a pull-out of a pass road at least this far ahead when it is chosen: it lands long before the rider is there (m). */
export const AHEAD = 650;
/** Every so many roads one has a helicopter: about every two kilometres. */
export const EVERY = 2;
/** Stopped this close to it means: get in (m). */
export const REACH = 17;
/** Closer to the road than this the helicopter stays where it is, however far to the side the rider goes (m). */
const SETTLED = 420;
/** The rider's line may lead this far past the pull-out before it moves over to a nearer one (m). */
const ASIDE = 170;
/** A step in l this big is a ridge crossed: every face counts its own from its middle (m). */
const RIDGE = 5000;
/** It lands on snow that rises or falls no more than this within seven metres: about ten degrees (m). */
export const FLAT = 1.2;
/** Steeper than this (about twenty degrees) even at the best place: not on this road (m). */
const STEEP = 2.5;
/** Pull-outs looked at, from the one nearest the rider's line outward. */
const PLACES = [0, 1, -1, 2, -2];

/**
 * Where the helicopter waits on the mountain, and when the rider has stopped beside it (as at the
 * car). Riding past skips it: it lifts off and waits at the next road but one. Which pull-out goes
 * only by the road and the rider's line, so friends who ride together find it in the same place.
 */
export class HeliStop {
  /** The pull-out it waits in, or is on its way to. */
  lot: Lot | null = null;
  private still = 0;
  /** Roads up to this one are behind, or had their helicopter. */
  private last = -Infinity;
  /** Roads before this one are too steep to land on. */
  private from = -Infinity;
  /** The rider's line the place was picked for; whether the snow there has still to be looked at, and when next. */
  private line = 0;
  private looking = false;
  private pause = 0;

  /** `open`: is the ground at (s, l) a face of the mountain (not a ridge, where no road runs)? */
  constructor(private readonly roads: Pick<PassRoads, 'origin' | 'roadS' | 'lotNear'>, private readonly open: (s: number, l: number) => boolean = () => true,
    /** How far the snow rises or falls round (s, l), metres; NaN while it is not known yet. */ private readonly rise: (s: number, l: number) => number = () => 0) {}

  /** A new run: it waits ahead of there. */
  begin(): void {
    this.lot = null;
    this.still = 0;
    this.last = this.from = -Infinity;
  }

  /** The rider got out again and rides on: the next one waits further down. */
  next(): void {
    if (this.lot) this.last = this.lot.road;
    this.lot = null;
    this.still = 0;
  }

  /** The middle of the pull-out and the road before it, down the fall line: where it sets down. */
  static padS(lot: Lot): number { return lot.roadS + (LOT_DEPTH - ROAD_HALF) / 2 + 1.5; }

  /** Feed the rider each step. carRoad: the road the car waits on. True once, when the rider has stopped beside it. */
  update(dt: number, r: RiderSignals, carRoad: number | null): boolean {
    // (over a ridge, onto another face: it waits on this one)
    if (this.lot && Math.abs(this.lot.l - r.l) > RIDGE) { this.lot = null; this.from = -Infinity; }
    if (!this.lot) this.choose(r, carRoad);
    const lot = this.lot;
    if (!lot) return false;
    const ahead = HeliStop.padS(lot) - r.s;
    if (ahead < -60) { this.next(); return false; }
    if (ahead > SETTLED) {
      if (Math.abs(r.l - this.line) > ASIDE) { this.line = r.l; this.looking = true; this.pause = 0; }
      if (this.looking && (this.pause -= dt) <= 0) { this.pause = 0.2; this.look(lot.road); }
    }
    const beside = Math.hypot(ahead, lot.l - r.l) < REACH;
    this.still = beside && r.grounded && !r.crashed && r.speed < STOP_SPEED ? this.still + dt : 0;
    if (this.still < STOP_TIME) return false;
    this.still = 0;
    return true;
  }

  private choose(r: RiderSignals, carRoad: number | null): void {
    let n = Math.ceil((r.s + AHEAD - this.roads.origin) / ROAD_SPACING);
    // (roads wind: make sure of the distance where the rider's line crosses it)
    while (this.roads.roadS(n, r.l) - r.s < AHEAD) n++;
    n = Math.max(n, this.last + EVERY, this.from);
    if (n === carRoad) n++;
    this.lot = this.lotOn(n, r.l);
    this.line = r.l;
    this.looking = true;
    this.pause = 0;
  }

  /** The nearest flat pull-out of that road, or a slightly steeper one closer by; if all are steep it is another road. */
  private look(road: number): void {
    let best: Lot | null = null, least = Infinity;
    const near = this.lotOn(road, this.line);
    if (near) for (const k of PLACES) {
      const lot = this.roads.lotNear(road, near.l + k * LOT_SPACING), s = HeliStop.padS(lot);
      if (!this.open(s, lot.l)) continue;
      const rise = this.rise(s, lot.l);
      if (rise !== rise) return; // (the snow is still being made: asked again soon)
      const cost = Math.max(0, rise - FLAT) + 0.4 * Math.abs(k);
      if (rise < STEEP && cost < least) { best = lot; least = cost; }
      if (rise <= FLAT) break;
    }
    this.looking = false;
    if (!best) this.from = road + 1;
    this.lot = best;
  }

  /** The pull-out of that road nearest to l out on the face, or null: the face is too narrow there. */
  private lotOn(road: number, l: number): Lot | null {
    for (let i = 0; i < 20; i++) {
      const lot = this.roads.lotNear(road, l + (i & 1 ? 1 : -1) * ((i + 1) >> 1) * 150);
      if (this.open(HeliStop.padS(lot), lot.l)) return lot;
    }
    return null;
  }
}

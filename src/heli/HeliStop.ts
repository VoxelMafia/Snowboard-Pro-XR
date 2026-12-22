import { STOP_SPEED, STOP_TIME, type RiderSignals } from '../progress/CarRun';
import { LOT_DEPTH, ROAD_HALF, ROAD_SPACING, type Lot, type PassRoads } from '../progress/Roads';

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

  /** `open`: is the ground at (s, l) a face of the mountain (not a ridge, where no road runs)? */
  constructor(private readonly roads: Pick<PassRoads, 'origin' | 'roadS' | 'lotNear'>, private readonly open: (s: number, l: number) => boolean = () => true) {}

  /** A new run: it waits ahead of there. */
  begin(): void {
    this.lot = null;
    this.still = 0;
    this.last = -Infinity;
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
    if (this.lot && Math.abs(this.lot.l - r.l) > RIDGE) this.lot = null;
    if (!this.lot) this.choose(r, carRoad);
    const lot = this.lot;
    if (!lot) return false;
    const ahead = HeliStop.padS(lot) - r.s;
    if (ahead < -60) { this.next(); return false; }
    if (ahead > SETTLED && Math.abs(r.l - lot.l) > ASIDE) this.lot = this.lotOn(lot.road, r.l) ?? lot;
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
    n = Math.max(n, this.last + EVERY);
    if (n === carRoad) n++;
    this.lot = this.lotOn(n, r.l);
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

import { Rng } from '../core/Rng';
import { overRidge } from './BestRun';
import { MARKS_KM } from './Progress';
import { LOT_DEPTH, LOT_HALF, ROAD_HALF, ROAD_SPACING, type Lot, type PassRoads } from './Roads';

export interface CarStop {
  /** Index into MARKS_KM. */
  markIndex: number;
  markKm: number;
  /** Road the car waits on. */
  road: number;
  /** The pull-out the car is parked in this run (chosen as the rider gets near, so it wanders). */
  lot: Lot | null;
}

export interface RiderSignals {
  s: number;
  l: number;
  /** m/s */
  speed: number;
  grounded: boolean;
  crashed: boolean;
}

/** How far sideways from the rider's line the car may park, metres (each way). */
export const WANDER = 240;
/** The car's pull-out is picked once the rider is this close above its road, metres. */
export const CHOOSE_AHEAD = 2400;
/** Stopped means slower than this, m/s... */
export const STOP_SPEED = 2.2;
/** ...for this long, seconds. */
export const STOP_TIME = 0.6;

/**
 * One run's car stops. Near each mark of the ladder (2, 4, 8, 12, 16, 21, 42 km from where the run
 * began) the car waits in a pull-out on a pass road. Which pull-out changes every run: it is
 * picked, at random, a little to either side of the rider's line as they come within sight of the
 * road. Coming to a stop in that pull-out saves the run; riding across or around it (or missing it)
 * carries on to the next mark.
 */
export class CarRun {
  stops: CarStop[] = [];
  /** Index of the stop the rider is heading for (stops.length once all are behind). */
  next = 0;
  /** The stop where this run was saved, or null. */
  saved: CarStop | null = null;
  /** Seconds the rider has been stopped inside the pull-out. */
  private still = 0;
  private rng = new Rng(1);
  startS = 0;

  /** `open`: is the ground at (s, l) a face (not a ridge, where no road runs)? */
  constructor(private readonly roads: PassRoads, private readonly open: (s: number, l: number) => boolean = () => true) {}

  /** A new run from (s, l). `runSeed` varies per run so the car wanders. */
  begin(startS: number, startL: number, runSeed: number): void {
    this.startS = startS;
    this.rng = new Rng(runSeed);
    this.stops = [];
    this.next = 0;
    this.saved = null;
    this.still = 0;
    let prev = this.roads.nearestRoad(startS);
    for (let i = 0; i < MARKS_KM.length; i++) {
      const km = MARKS_KM[i]!;
      // The first road at or past the mark (a road straight under the start does not count).
      let n = Math.ceil((startS + km * 1000 - this.roads.origin - 60) / ROAD_SPACING);
      if (n <= prev) n = prev + 1;
      prev = n;
      this.stops.push({ markIndex: i, markKm: km, road: n, lot: null });
    }
    this.place(startS, startL);
  }

  /** The stop the rider is heading for, if any. */
  get current(): CarStop | null {
    return this.saved ?? this.stops[this.next] ?? null;
  }

  /** Pick the pull-out for the next stop once it is within sight. */
  private place(s: number, l: number): void {
    const st = this.stops[this.next];
    if (!st) return;
    // (over a ridge, onto another face: the car waits on this one)
    if (st.lot && !this.saved && overRidge(st.lot.l, l)) st.lot = null;
    if (st.lot) return;
    if (this.roads.roadS(st.road, l) - s > CHOOSE_AHEAD) return;
    const want = l + (this.rng.next() * 2 - 1) * WANDER;
    let lot = this.roads.lotNear(st.road, want);
    // Never on a ridge: the nearest place out on the face.
    for (let i = 1; i < 40 && !this.open(lot.carS, lot.l); i++) lot = this.roads.lotNear(st.road, want + (i & 1 ? 1 : -1) * ((i + 1) >> 1) * 150);
    st.lot = lot;
  }

  /** True if (s, l) is inside the stop's pull-out (shelf plus a little margin). */
  inLot(stop: CarStop, s: number, l: number): boolean {
    const lot = stop.lot;
    if (!lot) return false;
    if (Math.abs(l - lot.l) > LOT_HALF + 6) return false;
    const u = s - this.roads.roadS(stop.road, l);
    return u > -ROAD_HALF - 2 && u < ROAD_HALF + LOT_DEPTH + 3;
  }

  /**
   * Feed the rider each step. Returns the stop when the run is saved there (once), else null.
   */
  update(dt: number, r: RiderSignals): CarStop | null {
    if (this.saved || r.crashed) { this.still = 0; return null; }
    this.place(r.s, r.l);
    const st = this.stops[this.next];
    if (!st) return null;
    if (st.lot && this.inLot(st, r.s, r.l) && r.grounded && r.speed < STOP_SPEED) {
      this.still += dt;
      if (this.still >= STOP_TIME) { this.saved = st; return st; }
    } else this.still = 0;
    // Gone past this road (across or around the pull-out, or far off to the side): on to the next mark.
    if (r.s > this.roads.roadS(st.road, r.l) + ROAD_HALF + LOT_DEPTH + 40) {
      this.next++;
      this.still = 0;
      this.place(r.s, r.l);
    }
    return null;
  }
}

import { Quaternion, Vector3 } from 'three';
import { hash2 } from '../core/Rng';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { SledDrive } from './SledDrive';
import type { MountainWorld } from './SledWorld';
import { sledLook, type SledLook } from './SledFleet';

/** One snowmobile that stands somewhere with nobody on it. */
export class ParkedSled {
  readonly at = new Vector3();
  readonly q = new Quaternion();
  yaw = 0;
  readonly look: SledLook = sledLook();
  /** It stands there (false: this place in the list is free). */
  here = false;
  /** Set down on the fine snow (the coarse snow it was first put on may lie a little higher or lower). */
  settled = false;
  /** Whom it was left by: 0 nobody (it belongs to its place on the mountain), else 1 + a friend's slot, or ME. */
  by = 0;
}
export const ME = 99;

/** One waits about every this many metres down the mountain, in every lane of it. */
const EVERY = 520;
/** How far ahead of the rider places are looked for, and how near one may still turn up (never in view). */
const FAR = 620, NEAR = 170;
/** Rows of places down the mountain and lanes beside each other that are kept, and how many left behind by riders. */
const ROWS = 3, LANES = 3, LEFT = 8;
/** Something left further away than this is not waited for any more, and one of the mountain's own gives its place in the list to the next, m. */
const GONE = 900, PAST = 450;

/**
 * Where snowmobiles stand waiting: beside the piste or on an open shoulder every few hundred metres, the
 * same places for everybody (they follow from the mountain, nothing is sent), one by the summit; and
 * those that somebody drove and left. Nothing is allocated while riding.
 */
export class SledPark {
  /** The mountain's own first, then the one by the start, then those left behind. */
  readonly all: readonly ParkedSled[] = Array.from({ length: ROWS * LANES + 1 + LEFT }, () => new ParkedSled());
  /** Which place on the mountain each of the first is for, and what is known: the next of its spots to try, or done. */
  private readonly key = new Float64Array(ROWS * LANES).fill(NaN);
  private readonly tries = new Int8Array(ROWS * LANES);
  /** Places whose sled was taken: empty until the next run. */
  private readonly taken = new Float64Array(16).fill(NaN);
  private takenAt = 0;
  private next = 0;
  private readonly probe: SledDrive;
  private readonly xz = new Float64Array(2);
  /** The one by the start still has to find its spot: where the start is. */
  private startS = NaN;
  private startL = 0;
  private startTry = 0;

  constructor(private readonly world: MountainWorld, private readonly features: FeaturePlacer, private readonly spline: SlopeSpline, private readonly seed: number) {
    this.probe = new SledDrive(world);
  }

  /** A new run from (s, l): the mountain's sleds are all back in their places (yours too), and one stands by the start. */
  begin(s: number, l: number): void {
    this.taken.fill(NaN);
    this.key.fill(NaN);
    for (let i = 0; i < this.all.length; i++) if (i <= ROWS * LANES || this.all[i]!.by === ME) this.all[i]!.here = false;
    this.startS = s; this.startL = l; this.startTry = 0;
  }

  /** None at all (a track, the calm ride). */
  clear(): void {
    this.begin(NaN, 0);
    for (const p of this.all) p.here = false;
  }

  /** Once a frame: look for the places ahead of the rider at (s, l), a spot a frame. */
  update(s: number, l: number, x: number, z: number): void {
    const { all, features: f } = this;
    if (this.startS === this.startS) this.byStart();
    const first = Math.floor((s - 60) / EVERY), mid = f.bandOf(l), n = ROWS * LANES, i = (this.next = (this.next + 1) % n);
    // Each row and lane has its slot in the list, so one that stays in reach keeps it.
    const row = first + ((((i % ROWS) - first) % ROWS) + ROWS) % ROWS, j = Math.floor(i / ROWS), lane = mid - 1 + ((((j - (mid - 1)) % LANES) + LANES) % LANES), p = all[i]!, key = row * 4096 + lane;
    // (one that can still be seen stays, whichever lane the rider is in by now)
    if (this.key[i] !== key && !(p.here && Math.hypot(p.at.x - x, p.at.z - z) < PAST)) {
      this.key[i] = key; this.tries[i] = 0; p.here = false;
      for (const t of this.taken) if (t === key) this.tries[i] = -1;
    }
    if (!p.here && this.key[i] === key && this.tries[i]! >= 0) this.search(p, row, lane, i, s, l);
    for (let k = 0; k < all.length; k++) {
      const o = all[k]!;
      if (!o.here) continue;
      const d = Math.hypot(o.at.x - x, o.at.z - z);
      if (k > n && d > GONE) o.here = false;
      else if (!o.settled && d < 140 && this.world.ready(o.at.x, o.at.z)) this.settle(o);
    }
  }

  private search(p: ParkedSled, row: number, lane: number, i: number, s: number, l: number): void {
    const f = this.features, h = hash2(hash2(this.seed ^ 0x51ed, row), lane * 64 + this.tries[i]!), a = (h & 1023) / 1023, b = ((h >>> 10) & 1023) / 1023, side = (h >>> 20) & 1 ? 1 : -1;
    const at = row * EVERY + 60 + a * (EVERY - 120), wild = f.isFreeride(lane), beside = wild ? f.bandCenter(lane) + side * b * 34 : f.corridorCenter(at, lane) + side * (f.corridorHalf(at) + 2.5 + b * 5);
    if (at < 40) { this.tries[i] = -1; return; }
    const far = Math.hypot(at - s, beside - l);
    if (far > FAR) return;
    if (!this.known(at, beside)) return;
    if (!this.fits(at, beside, 9)) { this.tries[i] = this.tries[i]! < 13 ? this.tries[i]! + 1 : -1; return; }
    // The first that will do is the place, for everybody. Known too late, it may not turn up before the rider's eyes.
    if (far < NEAR) { this.tries[i] = -1; return; }
    this.stand(p, at, beside, (h >>> 21) / 2048 * 2.4 - 1.2 + (side > 0 ? 1.57 : -1.57), 1 + ((h >>> 12) % 5));
  }

  private byStart(): void {
    const t = this.startTry, s = this.startS + SPOTS[t]![0], l = this.startL + SPOTS[t]![1], p = this.all[ROWS * LANES]!;
    if (!this.known(s, l)) return;
    if (this.fits(s, l, 2.5)) { this.stand(p, s, l, l > this.startL ? 0.9 : -0.9, 0); this.startS = NaN; } else if (++this.startTry >= SPOTS.length) this.startS = NaN;
  }

  private known(s: number, l: number): boolean {
    if (!this.world.laid(s, l)) return false;
    this.spline.toWorldXZ(s, l, this.xz);
    const h = this.world.height(this.xz[0]!, this.xz[1]!, 1e6);
    return h === h;
  }

  /** Open, nearly flat snow with room round it, off everybody's line. */
  private fits(s: number, l: number, clear: number): boolean {
    const f = this.features, w = this.world;
    if (f.nearFeature(s, l, clear) || f.inLiftLine(s, l) || f.waterAt(s, l) > 0.05 || f.tunnels.onSystem(s, l, 9) || f.iceAt(s, l) > 0.3 || f.rockFaceAt(s, l) > 0.1) return false;
    this.spline.toWorldXZ(s, l, this.xz);
    const x = this.xz[0]!, z = this.xz[1]!, y = w.height(x, z, 1e6);
    if (f.solidAt(x, z, 1.8, y + 0.6)) return false;
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3, px = x + Math.sin(a) * 2.6, pz = z + Math.cos(a) * 2.6, h = w.height(px, pz, 1e6);
      if (!(Math.abs(h - y) < 1.25) || f.solidAt(px, pz, 1.4, h + 0.6)) return false;
    }
    return true;
  }

  private stand(p: ParkedSled, s: number, l: number, off: number, tint: number): void {
    const h = this.spline.heading(s, l);
    this.spline.toWorldXZ(s, l, this.xz);
    p.at.set(this.xz[0]!, 0, this.xz[1]!);
    p.at.y = this.world.height(p.at.x, p.at.z, 1e6);
    p.yaw = Math.atan2(-Math.sin(h), Math.cos(h)) + off;
    p.look.tint = tint; p.look.steer = off * 0.25; p.look.lamps = p.look.brake = p.look.squash = p.look.roll = 0;
    p.by = 0; p.here = true;
    this.settle(p);
    p.settled = false;
  }

  /** On its skis and its track, as the snow there has it. */
  private settle(p: ParkedSled): void {
    this.probe.place(p.at.x, p.at.y, p.at.z, p.yaw);
    p.at.copy(this.probe.position); p.q.copy(this.probe.q);
    p.settled = true;
  }

  /** The nearest that stands within `reach` of (x, y, z), or null. */
  nearest(x: number, y: number, z: number, reach: number): ParkedSled | null {
    let best: ParkedSled | null = null, d = reach;
    for (const p of this.all) {
      if (!p.here || Math.abs(p.at.y - y) > 4) continue;
      const off = Math.hypot(p.at.x - x, p.at.z - z);
      if (off < d) { best = p; d = off; }
    }
    return best;
  }

  /** Somebody drives it now. */
  take(p: ParkedSled): void {
    p.here = false;
    const i = this.all.indexOf(p);
    if (i < ROWS * LANES) { this.taken[this.takenAt] = this.key[i]!; this.takenAt = (this.takenAt + 1) % this.taken.length; this.tries[i] = -1; }
  }

  /** Somebody (`by`) got off it here: it stays. */
  leave(by: number, at: Vector3, q: Quaternion, yaw: number, look: SledLook): ParkedSled {
    // Their own last one first, then a free place, else the oldest.
    let p = this.all.find((o, i) => i > ROWS * LANES && o.here && o.by === by) ?? null;
    for (let i = ROWS * LANES + 1; !p && i < this.all.length; i++) if (!this.all[i]!.here) p = this.all[i]!;
    p ??= this.all[ROWS * LANES + 1]!;
    p.at.copy(at); p.q.copy(q); p.yaw = yaw; p.by = by; p.here = p.settled = true;
    Object.assign(p.look, look);
    p.look.lamps = p.look.brake = p.look.squash = 0;
    return p;
  }

  /** Is a body of radius r at (x, z) in one of them? */
  hits(x: number, z: number, r: number): boolean {
    for (const p of this.all) {
      if (!p.here || Math.abs(p.at.x - x) > 3 || Math.abs(p.at.z - z) > 3) continue;
      const s = Math.sin(p.yaw), c = Math.cos(p.yaw), dx = x - p.at.x, dz = z - p.at.z;
      if (Math.abs(dx * c - dz * s) < 0.5 + r && Math.abs(dx * s + dz * c) < 1.5 + r) return true;
    }
    return false;
  }
}

/** Beside the start, tried in turn: metres down the hill and across it. Clear of the eight who may stand there side by side. */
const SPOTS: readonly (readonly [number, number])[] = [[6, 15.5], [6, -13], [11, 16], [11, -14], [16, 12], [16, -12], [3, 19], [3, -17], [22, 9], [22, -9], [28, 14], [28, -14]];

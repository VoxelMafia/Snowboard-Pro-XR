import type * as THREE from 'three';
import type { Campaign } from '../campaign/Campaign';
import { trackIndex, trackNo, TRACKS } from '../campaign/Tracks';
import { MapProfile } from '../map/MapShape';
import { MountainPicture, type Place } from '../map/MountainPicture';
import type { Spot, WhereSource } from '../menu/WhereTo';
import { MARKS_KM, type HeliPeak, type Progress } from '../progress/Progress';
import { characterOf } from '../terrain/FaceCharacter';
import { faceLine, faceOf } from '../campaign/Region';
import type { World } from '../terrain/MountainWorld';

/** What each kind of side is called; a side without a character of its own yet goes by where it lies. */
const NAMES: Readonly<Record<string, string>> = { glacier: 'Glacier', canyon: 'Canyon', forest: 'Forest' };
const PLAIN = ['Sunset powder', 'Left side', 'Back side', 'Right side'] as const;
/** About how long a track is, metres. */
const LONG = 1450;
/** The sides from left to right as one walks round in front of them: today's in the middle. */
const ROUND = [2, 1, 0, 3] as const;

export interface MapHooks {
  /** Where the rider is on the mountain, null when not out there. */
  rider(): Place | null;
  /** Ride free from this peak. */
  peak(p: HeliPeak): void;
}

/**
 * The menu's "Where to?": the picture of the mountain, and on it every track with its medals and locks and every peak
 * with the car stop that opens it, straight from the campaign and the rider's progress.
 */
export class MountainMap implements WhereSource {
  readonly picture: MountainPicture;
  readonly sides = ROUND.map((side) => ({ side, name: NAMES[characterOf(side) ?? ''] ?? PLAIN[side]! }));
  onMove: (() => void) | null = null;
  private readonly at = new Map<string, Place & { side: number }>();
  private shown = false;
  private flying = false;

  constructor(world: World, private readonly seed: number, private readonly lite: boolean, private readonly campaign: Campaign, private readonly progress: Progress, private readonly hooks: MapHooks) {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.picture = new MountainPicture(new MapProfile(world.spline), world.shape!.faces.map((f) => f.heading), world.shape!.faces.map((_, i) => characterOf(i)), calm, lite);
    this.picture.onMove = () => this.onMove?.();
    for (const p of progress.peaks) this.at.set(p.id, { s: p.s, l: p.l, side: faceOf(p.l) });
    for (const d of TRACKS) this.at.set(d.id, { s: d.at, l: faceLine(d.face, d.off), side: d.face });
  }

  get side(): number { return this.picture.side; }
  get turning(): boolean { return this.picture.turning; }
  ready(side: number): boolean { return this.picture.ready(side); }
  look(side: number): void { this.picture.look(side); }
  drag(by: number): void { if (by === 0) this.picture.release(); else this.picture.dragged = by; }
  mark(id: string | null): void { this.picture.mark(id); }

  /** The next track's line onto the snow, one a frame: a track not ridden yet takes a moment to lay out. */
  private line(): void {
    const d = TRACKS[this.lined];
    if (!d) return;
    this.lined++;
    const t = trackNo(trackIndex(d.id))!;
    this.picture.route({ id: d.id, side: d.face, from: { s: t.start, l: t.centre }, to: { s: t.finish, l: t.centre }, hue: d.hue, dim: this.campaign.locked(d) !== '' });
  }
  private lined = 0;

  spots(): readonly Spot[] {
    const { campaign, progress } = this, guest = campaign.canPick ? '' : 'The host picks where the room rides.';
    const tracks = campaign.list().map((c, i): Spot => ({ id: c.id, kind: 'track', side: TRACKS[i]!.face, name: c.name, line: c.highlight, medal: c.medal, ...(c.best ? { best: c.best } : {}), locked: c.locked || guest, here: campaign.current === c.id }));
    const peaks = progress.peaks.map((p): Spot => ({ id: p.id, kind: 'peak', side: faceOf(p.l), name: p.name, line: p.blurb,
      locked: progress.unlocked(p) ? (campaign.current ? guest : '') : `Ride ${MARKS_KM[p.level - 1]} km to the car and stop there.`, here: !campaign.current && progress.peak === p }));
    return [...peaks, ...tracks];
  }

  room(left: number, top: number, right: number, bottom: number): void {
    const places = this.sides.map(() => [] as Place[]);
    for (const [id, p] of this.at) { places[p.side]!.push(p); if (trackIndex(id) >= 0) places[p.side]!.push({ s: p.s + LONG, l: p.l }); }
    this.picture.hold(places, [left, top, right, bottom]);
  }

  screen(id: string, out: { x: number; y: number }): void { const p = this.at.get(id)!; this.picture.screen(p, p.side, out); }
  rider(out: { x: number; y: number }): boolean {
    const p = this.hooks.rider();
    if (!p || faceOf(p.l) !== this.side) return false;
    this.picture.screen(p, this.side, out);
    return out.x > 0 && out.x < 1 && out.y > 0 && out.y < 0.97;
  }

  /** Fly in on it, then ride: a track the campaign's way, a peak as after a car stop. `pick` does the track. */
  go(id: string, pick: (id: string) => void = (t) => this.campaign.pick(t)): boolean {
    const p = this.progress.peaks.find((q) => q.id === id), at = this.at.get(id);
    if (!at || this.flying || (p && !this.progress.unlocked(p))) return false;
    this.flying = true;
    // (whoever leaves the page on the way there stays)
    setTimeout(() => { this.flying = false; if (!this.shown) return; if (p) this.hooks.peak(p); else pick(id); }, this.picture.fly(at) * 1000);
    return true;
  }

  /** Once a frame while the menu is up. `on`: the page is the one chosen, `inside`: and open. True when the picture is this map's. */
  frame(dt: number, aspect: number, on: boolean, inside: boolean): boolean {
    if (!on) { this.shown = false; return false; }
    if (!this.shown) {
      this.shown = true;
      const { campaign } = this, rider = this.hooks.rider(), track = TRACKS[trackIndex(campaign.current)];
      this.lined = 0; // (locks may have opened since)
      this.picture.look(track ? track.face : rider ? faceOf(rider.l) : 0);
      this.picture.prepare(this.seed, this.lite ? 90 : 150, this.lite ? 110 : 190);
      if (!inside) this.room(0.42, 0.12, 0.95, 0.9);
      this.onMove?.();
    }
    this.line();
    this.picture.update(dt, aspect, !inside);
    return true;
  }

  render(renderer: THREE.WebGLRenderer): void { this.picture.render(renderer); }
}

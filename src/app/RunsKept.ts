import * as THREE from 'three';
import type { Campaign } from '../campaign/Campaign';
import { trialName, trialsFrom } from '../dream/Trials';
import { browserStore } from '../flow/DreamPolicy';
import type { LivingWorld } from '../living/LivingWorld';
import { forgetAllTracks, forgetOldTracks } from '../living/TrackMemory';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import { BestRun, forgetAllRuns, forgetOldRuns, KEY } from '../progress/BestRun';
import { LastRun, type Spot } from '../progress/LastRun';
import { groundPrint } from '../campaign/OpenDare';
import type { PassRoads } from '../progress/Roads';
import type { BestTrack } from '../render/BestTrack';
import { GRAB_KINDS } from '../render/CrewModel';
import { GhostRiders } from '../render/GhostRiders';
import type { TrailMap } from '../render/TrailMap';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { TrickTracker } from '../training/TrickTracker';
import type { QualityProfile } from '../vr/QualityProfile';
import { trackKey, type Dares } from './Dares';
import type { Rivalry } from './Rivalry';
import type { MedalGhosts } from '../campaign/MedalGhosts';
import type { Ride } from './Ride';
import { runsFrom } from './WhichMountain';

export interface RunsKeptDeps {
  params: URLSearchParams; seed: number; quality: QualityProfile; spline: SlopeSpline; terrain: ChunkGenerator; features: FeaturePlacer; roads: PassRoads;
  scene: THREE.Scene; camera: THREE.Camera; trailMap: TrailMap; physics: SnowboardPhysics; ride: Ride;
  /** The mountain with every face; `asBefore`: where its snow is still that of the old slope. */
  shape: { asBefore(s: number, l: number): boolean } | null;
  bestTrack: BestTrack;
  /** A tool rides: its runs are not kept. */
  toolRides: boolean;
  /** The rider is on the board and rides it themself: not flying, driving, walking, up a lift, or watching the dream line. */
  onBoard: () => boolean;
  // Made later than this:
  tricks: () => TrickTracker; campaign: () => Campaign; dares: () => Dares; rivalry: () => Rivalry; medalGhosts: () => MedalGhosts; living: () => LivingWorld | null; rememberRide: () => boolean;
}

/** The best runs from each start and on each track: kept, and there again as ghosts and as a track in the snow. */
export function makeRunsKept(deps: RunsKeptDeps) {
  const { params, seed, quality, spline, terrain, features, roads, scene, camera, trailMap, physics, ride, shape, bestTrack, toolRides, tricks, campaign, dares, rivalry, medalGhosts, living, rememberRide, onBoard } = deps;
  try { forgetOldRuns(localStorage); forgetOldTracks(localStorage); } catch { /* no storage: nothing kept anyway */ }
  const bestRun = new BestRun(browserStore());
  /** Every kept best run rides along as a ghost, waiting with the rider at the start; the few nearest in sight are drawn. */
  const ghosts = new GhostRiders(spline, terrain, quality.name === 'desktop');
  ghosts.builtSnow = (s, l) => {
    if (!terrain.ask(s, l)) return NaN;
    // (built up, with a landing or without, a giant whose lip was lowered, a landing dug less deep, or a road that was opened below a jump)
    const f = features.kickerAt(s, l);
    return (f && (f.land || f.grown || f.sculpt)) || features.softAt(s, l) || roads.changed(s, l) ? terrain.heightLocal(s, l) : NaN;
  };
  ghosts.open = (s, l, y) => {
    if (!features.tunnels.caveAt(s, l) || !terrain.ask(s, l)) return false;
    const h = terrain.heightLocal(s, l);
    return y > h - 1 && features.tunnels.cutAway(s, l, h);
  };
  // The headset's crew is a lighter cut of the same body: buckles, laces and folds nobody sees at their distance.
  void ghosts.dress();
  ghosts.view = camera;
  ghosts.floor = (s, l, y) => (features.tunnels.onSystem(s, l) ? features.tunnels.floorUnder(s, l, y + 1.5, terrain.heightLocal(s, l)) : NaN);
  scene.add(ghosts.group);
  /** What the free mountain's kept runs from `at` go by, as a number; null: trial snow that a friend's page does not have. */
  const openPrint = (at: Spot): number | null => (trialName(trialsFrom(params)) ? null : groundPrint(KEY + runsFrom(seed, !!shape, { s: 0, l: at.l }).replace(/\..*$/, '')));
  const lastRun = new LastRun(browserStore(), (r) => r.ground === (r.track === null ? openPrint(r.start) : dares().print(r.track)));
  /** The ride just ridden is kept; `ground`: that of the ride that begins at `at` on the free mountain. */
  const follow = (at: Spot, score: number): void => { const ground = openPrint(at); if (ground === null || toolRides && !params.has('count')) lastRun.start = null; else lastRun.begin(at, null, ground, score); };
  const rideSample = { s: 0, l: 0, down: false, time: 0, y: 0, yaw: 0, flip: 0, edge: 0, rail: 0, grab: 0, crashed: false };
  /** Puts the ghosts of the ride that has begun at its start (again, once the medals' runs are there). */
  let gather = (): void => {};
  return {
    bestRun, ghosts, lastRun, openPrint,
    /** The medals' runs have been fetched: on a track whose start the rider still stands at, their ghosts come up too. */
    medalsHere(): void { if (ghosts.waiting) gather(); },
    /** The run so far: if it is one of the best, and as the last one ridden. */
    keep(): void {
      lastRun.stop(campaign().track ? campaign().ghostScore(tricks().score) : undefined);
      if (!ride.jumped && !toolRides) bestRun.keep(campaign().ghostScore(tricks().score));
      if (!ride.jumped && rememberRide()) living()?.memory?.keep();
    },
    /** A run begins at `at`: what is to beat from there comes along. */
    begin(at: { s: number; l: number }): void {
      const track = campaign().track ? campaign().current! : null;
      const run = track ? trackKey(track) : runsFrom(seed, !!shape, at) + trialName(trialsFrom(params));
      // (runs from before the mountain had every face come along where its snow is still the same)
      const earlier = shape && !track ? { key: runsFrom(seed, false, at), fits: (s: number, l: number) => shape.asBefore(s, l) } : null;
      const toBeat = bestRun.begin(run, earlier, track ? dares().print(track) : undefined);
      living()?.begin(run, earlier);
      // (a friend's run from a link rides alone, in place of one's own)
      const rival = campaign().dared, open = track || campaign().party.online ? null : dares().begin(at);
      if (track) lastRun.begin(at, track, dares().print(track)); else follow(at, 0);
      rivalry().begin(open, at);
      bestTrack.show(rival?.run ?? open?.run ?? toBeat[0] ?? null);
      trailMap.clear(); // fresh snow: no track of the last run lies ahead of anyone
      // (a friend's points are to be beaten, not their time: that ghost waits for the rider; on a track the medals' own ghosts ride along)
      gather = () => {
        const guests = open ? [{ run: open.run, name: open.name, strict: false }] : rival ? [{ run: rival.run, name: rival.name, strict: true }] : track ? medalGhosts().of(track) : [];
        // (among the medals only one's very best: nobody else without a name)
        ghosts.show(open || rival ? [] : guests.length > 0 ? toBeat.slice(0, 1) : toBeat, at.s, at.l, guests);
      };
      gather();
    },
    /** Once a picture while the run is on: where the rider is and what they do. */
    record(): void {
      const s = physics.state;
      rideSample.s = ride.s;
      rideSample.l = ride.l;
      rideSample.down = s.grounded && !s.rail && !s.crashed;
      rideSample.crashed = s.crashed;
      rideSample.time = s.time;
      rideSample.y = s.position.y + physics.sinkDistance - spline.y(ride.s);
      rideSample.yaw = Math.atan2(s.forward.x, -s.forward.z);
      rideSample.flip = s.flipAngle;
      rideSample.edge = s.edgeAngle;
      rideSample.grab = s.grabKind ? GRAB_KINDS.indexOf(s.grabKind) + 1 : 0;
      rideSample.rail = s.rail ? (s.rail.style === 'boardslide' ? 2 : 1) : 0;
      if (!ride.jumped) bestRun.record(rideSample);
      if (!onBoard()) return;
      const { score } = tricks();
      // (at the top of a lift, off the snowmobile, beside a friend, over a ridge: another ride begins there)
      if (!campaign().track && lastRun.leapt(rideSample)) { lastRun.stop(); follow({ s: ride.s, l: ride.l }, score); }
      lastRun.record(rideSample, score);
    },
    /** Settings > Reset ghosts: every kept run and remembered track goes; scores and progress stay. */
    forget(): void {
      try { forgetAllRuns(localStorage); forgetAllTracks(localStorage); } catch { /* no storage: nothing kept */ }
      bestRun.forget();
      lastRun.forget();
      const memory = living()?.memory;
      if (memory) memory.lines = [];
      gather = () => {};
      ghosts.show([], ride.start.s, ride.start.l);
      bestTrack.show(null);
      trailMap.clear();
    },
  };
}

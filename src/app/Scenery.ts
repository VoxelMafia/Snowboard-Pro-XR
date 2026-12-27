import * as THREE from 'three';
import type { Campaign } from '../campaign/Campaign';
import type { EventBus } from '../core/EventBus';
import { browserStore } from '../flow/DreamPolicy';
import type { RunFlow } from '../flow/RunFlow';
import { HeliBoard } from '../heli/HeliBoard';
import { HeliScene } from '../heli/HeliScene';
import { HeliStop } from '../heli/HeliStop';
import { turnWheels } from '../lifts/LiftKit';
import { LiftRide } from '../lifts/LiftRide';
import { ChairLift } from '../living/ChairLift';
import type { DayCycle } from '../living/DayCycle';
import { DreamMoments } from '../living/DreamMoments';
import { Gondola } from '../living/Gondola';
import { type DeckGround, LiftRails, type LiftRailSource } from '../living/LiftRails';
import { LivingWorld } from '../living/LivingWorld';
import type { LiftView, Woods } from '../living/Ropeway';
import { Vehicles } from '../living/Vehicles';
import type { Room } from '../net/Room';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { CarSave } from '../progress/CarSave';
import { Aurora } from '../render/Aurora';
import type { BestTrack } from '../render/BestTrack';
import { SUN_DIR } from '../render/Environment';
import type { FriendRiders } from '../render/FriendRiders';
import type { GhostRiders } from '../render/GhostRiders';
import { IceWallView } from '../render/IceWallView';
import type { RiderTracks } from '../render/RiderTracks';
import { TunnelProps } from '../render/TunnelProps';
import type { SledPark } from '../sled/SledPark';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import { BAND, type FeaturePlacer } from '../terrain/FeaturePlacer';
import type { GroundSample } from '../terrain/Ground';
import type { MountainClient } from '../terrain/MountainClient';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { treeTop } from '../terrain/TreeCrowns';
import { TunnelRails } from '../terrain/TunnelRails';
import type { QualityProfile } from '../vr/QualityProfile';
import type { Buildings } from './Buildings';
import type { Ride } from './Ride';

export interface SceneryDeps {
  params: URLSearchParams; quality: QualityProfile;
  /** The menu is on (no helicopter without it), and the game is played by touch. */
  useMenu: boolean; touch: boolean;
  scene: THREE.Scene; camera: THREE.PerspectiveCamera; renderer: THREE.WebGLRenderer; origin: THREE.Vector3;
  spline: SlopeSpline; features: FeaturePlacer; terrain: ChunkGenerator; rideGround: DeckGround; buildings: Buildings; mountains: readonly MountainClient[];
  /** The mountain with every face, not only the old slope. */
  whole: boolean;
  physics: SnowboardPhysics; ride: Ride; carSave: CarSave; campaign: Campaign; bus: EventBus; day: DayCycle | null;
  room: Room; friends: FriendRiders; ghosts: GhostRiders; bestTrack: BestTrack; riderTracks: RiderTracks;
  /** This ride's track is kept for later runs. */
  rememberRide: boolean;
  /** Is the snow drawn at a spot already? */
  drawnAt: (s: number, l: number) => boolean;
  // Made later than this:
  flow: () => RunFlow; sledPark: () => SledPark | null;
  /** The slope under the rider, and how much snow the board pushed loose a frame ago. */
  normal: () => THREE.Vector3; sluff: () => number;
  buzz: (strength: number, time: number) => void;
}

/**
 * What lives on the mountain beside the ride: running snow and answering trees, snowmobiles and snowcat, the helicopter
 * behind the menu, chairlift and gondola, tunnel lamps, walls of ice, northern lights and shooting stars.
 */
export function makeScenery(deps: SceneryDeps) {
  const {
    params, quality, useMenu, touch, scene, camera, renderer, origin, spline, features, terrain, rideGround, buildings, mountains, whole,
    physics, ride, carSave, campaign, bus, day, room, friends, ghosts, bestTrack, riderTracks, rememberRide, drawnAt, flow, sledPark, normal, sluff, buzz,
  } = deps;
  const travel = ride.travel;
  // The living mountain: sluff the rider's turns set running, trees and lips that answer, tracks of earlier runs
  // (?living=0 all off; ?sluff=0, ?react=0, ?remember=0 one part off; ?remember=1 also remembers tool rides).
  const living = params.get('living') === '0' ? null : new LivingWorld({
    ground: terrain, world: { toWorldXZ: (a, l, out) => spline.toWorldXZ(a, l, out), ground: terrain, features },
    sunDir: SUN_DIR, light: quality.name !== 'desktop', store: browserStore(),
    mark: (x0, z0, x1, z1, half, depth) => riderTracks.mark(x0, z0, x1, z1, half, depth),
    sluff: params.get('sluff') !== '0', reactions: params.get('react') !== '0', memory: params.get('remember') !== '0',
  });
  if (living) scene.add(living.group);
  /**
   * The next jump the rider is lined up for between fromS and toS (lip s, the gap flown over, lateral), for
   * the heli that crosses under it. Only sections already laid out are looked at: asking never builds one.
   */
  function nextJump(fromS: number, toS: number, l: number, out: { lipS: number; passS: number; l: number }): boolean {
    const b = features.bandOf(l);
    for (let k = Math.floor(fromS / features.sectionLength); k <= Math.floor(toS / features.sectionLength); k++) {
      if (!features.sectionReady(k, b)) continue;
      const list = features.kickers(k, b);
      for (let i = 0; i < list.length; i++) {
        const f = list[i]!, lip = f.s + f.inRun;
        if (lip < fromS || lip > toS || Math.abs(f.lateral - l) > Math.max(12, f.width)) continue;
        out.lipS = lip; out.passS = lip + Math.min(14, Math.max(6, f.landing * 0.3)); out.l = f.lateral;
        return true;
      }
    }
    return false;
  }
  // Snowmobiles, a snowcat and a heli far off the line: scenery that moves (?vehicles=0 off).
  const vehicles = params.get('vehicles') === '0' ? null
    : new Vehicles(terrain, spline, (s) => features.corridorCenter(s), living ? living.puffs : null, quality.name !== 'desktop', params.get('vehicledemo') === '1', nextJump);
  if (vehicles) scene.add(vehicles.group);
  // The helicopter hovering behind the menu, and the crew that gets out of it (?heli=0 off).
  const heliLoc = new Float64Array(2);
  const heliGround: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };
  const snowAt = (x: number, z: number): number => {
    // Round the rider the snow is always there; further off it is asked for, never made at once.
    heliGround.ifReady = Math.abs(x - physics.state.position.x) + Math.abs(z - physics.state.position.z) > 150;
    return terrain.sample(x, z, heliGround).height;
  };
  /** How far the snow rises or falls within the helicopter's reach of (s, l), m; NaN: not known yet. */
  const riseRound = (s: number, l: number): number => {
    spline.toWorldXZ(s, l, heliLoc);
    const x = heliLoc[0]!, z = heliLoc[1]!, y = snowAt(x, z);
    let most = 0;
    for (let i = 0; i < 8; i++) most += Math.max(0, Math.abs(snowAt(x + 7 * Math.cos(i * Math.PI / 4), z + 7 * Math.sin(i * Math.PI / 4)) - y) - most);
    return most;
  };
  const heli = !useMenu || params.get('heli') === '0' ? null
    : new HeliScene(snowAt, (x, z) => spline.y(spline.project(x, z, ride.s + 600, heliLoc)[0]!), ghosts, living ? living.puffs : null, quality.name === 'desktop');
  if (heli) scene.add(heli.group);
  /** Where it waits on the way down; stopping beside it opens the menu there. */
  const heliStop = heli ? new HeliStop(carSave.roads, (s, l) => spline.open(s, l, 40), riseRound) : null;
  /** The menu in the headset. */
  const heliBoard = heli ? new HeliBoard() : null;
  if (heliBoard) scene.add(heliBoard.mesh);
  // A working chairlift up the fall line (?lifts=0 off), and a gondola that runs up the fall line
  // beside the rider's line between a valley and a summit station (?gondola=0 off).
  const chairLift = params.get('lifts') === '0' ? null
    : new ChairLift(terrain, spline, (s) => features.corridorCenter(s), quality.name !== 'desktop', params.get('vehicledemo') === '1');
  if (chairLift) scene.add(chairLift.group);
  const gondola = params.get('gondola') === '0' ? null
    : new Gondola(terrain, spline, (s) => features.corridorCenter(s), quality.name !== 'desktop', params.get('vehicledemo') === '1');
  if (gondola) scene.add(gondola.group);
  /** Their stations and towers stand clear of the trees, and their ropes pass over the tops. */
  const woods: Woods = {
    ready: (s0, s1, l0, l1) => !mountains[0] || mountains[0].woods(s0, s1, l0, l1),
    each: (s0, s1, l0, l1, tree) => {
      const L = features.sectionLength;
      for (let k = Math.max(1, Math.floor(s0 / L)); k <= Math.floor(s1 / L); k++) for (let b = features.bandOf(l0); b <= features.bandOf(l1); b++) {
        const list = features.trees(k, b);
        for (let i = 0; i < list.length; i++) { const t = list[i]!; if (t.s > s0 && t.s < s1 && t.l > l0 && t.l < l1) tree(t.s, t.l, treeTop(t)); }
      }
    },
  };
  if (chairLift) chairLift.way.woods = woods;
  if (gondola) gondola.way.woods = woods;
  /** Up on either of them: stop on the valley station's deck (src/lifts/LiftRide). */
  const liftRide = new LiftRide([...(chairLift ? [{ way: chairLift.way, chair: true }] : []), ...(gondola ? [{ way: gondola.way, chair: false }] : [])], touch);
  const liftView: LiftView = { x: 0, y: 0, z: 0, night: 0, height: 1080, fov: 60 };
  // Both lifts can be ridden: ropes and roof edges to grind (LiftRails), decks and roofs to stand on, all of it solid (Buildings).
  {
    const lifts: LiftRailSource[] = [];
    if (chairLift) lifts.push(chairLift.way);
    if (gondola) lifts.push(gondola.way);
    if (lifts.length > 0) features.setExtraRails(new LiftRails(features.extraRailProvider, lifts));
    const ways = rideGround.sources = [...(chairLift ? [chairLift.way] : []), ...(gondola ? [gondola.way] : [])];
    buildings.add(...ways);
    if (carSave.view) buildings.add(carSave.view);
  }
  // The tunnels: grind rails down their routes, beacons at the mouths, coloured lamps inside.
  const tunnelRails = new TunnelRails(features.extraRailProvider, features.tunnels, spline, (s, l) => terrain.ask(s, l));
  features.setExtraRails(tunnelRails);
  // The best run's old track is drawn on the open snow: not where that run went through a tunnel under it.
  bestTrack.under = (s, l, y) => !features.tunnels.onSystem(s, l, 2) ? false
    : terrain.ask(s, l) ? y + spline.y(s) < terrain.heightLocal(s, l) - 1 : null;
  const tunnelProps = new TunnelProps(features.tunnels, tunnelRails, terrain, spline, quality.name === 'desktop');
  if (mountains[0]) { const thread = mountains[0]; tunnelProps.laidOut = (s0, s1, l0, l1) => thread.laidOut(s0, s1, l0, l1); }
  tunnelProps.drawn = (s, l) => drawnAt(s, l);
  scene.add(tunnelProps.group);
  // The glacier's walls of ice and the canyon's of black rock (only the mountain with every face has them).
  const iceView = whole ? new IceWallView({ walls: (k, b) => features.iceWalls(k, b), ready: (k, b) => !features.walled(features.bandCenter(b)) || features.sectionReady(k, b) }, terrain, spline,
    { desktop: quality.name === 'desktop', shadows: quality.name === 'desktop', sectionLength: features.sectionLength, band: BAND }) : null;
  if (iceView) scene.add(iceView.group);
  if (params.has('debug')) Object.assign(window, { __lifts: chairLift, __gondola: gondola, __vehicles: vehicles });
  // Northern lights after dark (?aurora=0 off).
  const aurora = params.get('aurora') === '0' ? null : new Aurora(SUN_DIR);
  if (aurora) scene.add(aurora.mesh);
  if (params.has('debug')) (window as unknown as { __aurora: unknown }).__aurora = aurora;
  const auroraAt = new THREE.Vector3();
  // Shooting stars after dark (?moments=0 off). The glitter after a long air is off: Darius took it out.
  const moments = params.get('moments') === '0' ? null : new DreamMoments(quality.name !== 'desktop' ? 160 : 320);
  if (moments) scene.add(moments.group);
  if (params.has('debug')) (window as unknown as { __moments: unknown }).__moments = moments;
  if (params.has('debug')) (window as unknown as { __vehicles: unknown }).__vehicles = vehicles;
  if (params.has('debug')) (window as unknown as { __living: unknown }).__living = living;
  const livingRider = { x: 0, y: 0, z: 0, vx: 0, vz: 0, s: 0, l: 0, riding: false, under: false, flying: false, turn: 0, nx: 0, ny: 1, nz: 0 };
  const evTreeDump = { strength: 0 };
  let sluffBuzz = 0;
  const livingDemo = params.get('livingdemo') === '1';
  let livingDemoIn = 0;

  return {
    living, vehicles, heli, heliStop, heliBoard, liftRide, tunnelProps, iceView,
    /** All of it that stands under the open sky (Game.outside). */
    outside: [living?.group, vehicles?.group, heli?.group, chairLift?.group, gondola?.group, iceView?.group],

    frame(dt: number, now: number, onSled: boolean, underWay: boolean): void {
      const s = physics.state;
      // (none on a track: it is the same every ride, and a sled across a jump would not be fair)
      if (vehicles) vehicles.group.visible = !campaign.track;
      if (!campaign.track && !ride.calm) sledPark()?.update(ride.s, ride.l, s.position.x, s.position.z);
      if (!campaign.track) vehicles?.frame(dt, ride.s, ride.l, origin, performance.now() * 0.001,
        !s.grounded && !s.crashed && !s.rail, Math.hypot(s.velocity.x, s.velocity.z));
      liftView.x = s.position.x; liftView.y = s.position.y; liftView.z = s.position.z; liftView.night = day ? day.night : 0;
      liftView.height = renderer.getContext().drawingBufferHeight; liftView.fov = camera.fov;
      turnWheels(dt, liftView.night);
      if (room.count > 0) liftRide.showFriends(friends.at, (k) => room.friends[k] !== null && friends.shown(k) >= 0.5);
      chairLift?.frame(dt, ride.s, ride.l, origin, liftView);
      gondola?.frame(dt, ride.s, ride.l, origin, liftView);
      camera.getWorldPosition(auroraAt);
      if (aurora && day) aurora.frame(now * 0.001, day.night, auroraAt);
      if (moments) {
        moments.setView(renderer.getContext().drawingBufferHeight, camera.fov);
        const fly = false;
        moments.frame(dt, s.position.x - origin.x, s.position.y - origin.y, s.position.z - origin.z, s.velocity.x, s.velocity.z, fly, day ? day.night : 0, auroraAt.x, auroraAt.y, auroraAt.z);
      }
      if (living) {
        const lr = livingRider, state = flow().state, onRun = state === 'run' || state === 'dream';
        lr.x = s.position.x; lr.y = s.position.y; lr.z = s.position.z; lr.vx = s.velocity.x; lr.vz = s.velocity.z;
        lr.s = ride.s; lr.l = ride.l;
        lr.riding = s.grounded && !onSled && !s.rail && !s.crashed && !s.holding && !ride.over && onRun;
        lr.under = ride.inTunnel;
        lr.flying = !s.grounded && !s.crashed && onRun;
        lr.turn = sluff(); // (as the board cut the snow a frame ago)
        lr.nx = normal().x; lr.ny = normal().y; lr.nz = normal().z;
        if (day) living.lightFrom(day);
        // ?livingdemo=1 (screenshots): snow set running just ahead of the rider and a tree letting go beside the line.
        if (livingDemo && lr.riding) {
          living.sluff?.feed(dt * 3, lr.x + travel.x * 16 + travel.z * 5, lr.z + travel.z * 16 - travel.x * 5, lr.vx, lr.vz, 1, lr.nx, Math.min(lr.ny, 0.8), lr.nz);
          if ((livingDemoIn -= dt) <= 0) { livingDemoIn = 1.2; living.reactions?.dump(ride.s + 20, ride.l - 4, 1, false, 1); }
        }
        living.frame(dt, lr, origin, underWay && rememberRide && !ride.jumped);
        // Running snow that catches a slow rider shoves them along, and is felt before it is seen.
        const sl = living.sluff;
        if (sl) {
          if (lr.riding && sl.push.lengthSq() > 0) s.velocity.addScaledVector(sl.push, dt);
          sluffBuzz -= dt;
          if (sl.chasing > 0.08 && sluffBuzz <= 0) { sluffBuzz = 0.1; buzz(0.12 + 0.5 * sl.chasing, 0.1); }
        }
        const tr = living.reactions;
        if (tr && tr.dumped > 0) { evTreeDump.strength = tr.dumped; bus.emit('treeDump', evTreeDump); buzz(0.15 + 0.3 * tr.dumped, 0.08); }
      }
    },
  };
}

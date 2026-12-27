import * as THREE from 'three';
import type { Campaign } from '../campaign/Campaign';
import { hintFor, type StartHint } from '../campaign/StartHint';
import type { EventBus } from '../core/EventBus';
import type { GameLoop } from '../core/GameLoop';
import type { SlabRelease } from '../avalanche/SlabRelease';
import type { GetUpWorld } from '../flow/GetUp';
import type { RunFlow } from '../flow/RunFlow';
import type { OnFoot } from '../foot/OnFoot';
import type { HeliRide } from '../heli/HeliRide';
import type { LiftRide } from '../lifts/LiftRide';
import type { GameMenu } from '../menu/GameMenu';
import { arrival, besideFriend, bump, standBeside, type CrewWorld } from '../net/Crew';
import { Doing, still } from '../net/Motion';
import type { Room } from '../net/Room';
import type { createInput } from '../physics/Biomechanics';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { ChaseCamera } from '../render/ChaseCamera';
import { GRAB_KINDS, freeShape, freeTurn } from '../render/CrewModel';
import type { FriendRiders } from '../render/FriendRiders';
import type { TerrainRenderer } from '../render/TerrainRenderer';
import type { TrailMap } from '../render/TrailMap';
import type { Competition } from '../score/Competition';
import { LOCK } from '../sled/SledDrive';
import type { SledRide } from '../sled/SledRide';
import type { GroundSample } from '../terrain/Ground';
import type { MountainClient } from '../terrain/MountainClient';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { SnowRibbon } from '../terrain/SnowRibbon';
import type { TrickTracker } from '../training/TrickTracker';
import type { Comfort } from '../vr/Comfort';
import { yawOf } from '../vr/Stance';
import type { XRMode } from '../vr/XRMode';
import type { Ride } from './Ride';

/** What the friends in the room need of the game; names match main.ts. */
export interface FriendsDeps {
  room: Room; friends: FriendRiders; campaign: Campaign; startHint: StartHint; competition: Competition; menu: GameMenu;
  physics: SnowboardPhysics; input: ReturnType<typeof createInput>; tricks: TrickTracker; flow: RunFlow; loop: GameLoop; bus: EventBus; ride: Ride;
  heliRide: HeliRide; liftRide: LiftRide; sledRide: SledRide | null; foot: OnFoot;
  camera: THREE.PerspectiveCamera; chase: ChaseCamera; origin: THREE.Vector3; xr: XRMode; comfort: Comfort;
  spline: SlopeSpline; terrainView: TerrainRenderer; mountains: readonly MountainClient[]; getUpWorld: GetUpWorld; getUpGs: GroundSample;
  trailToe: SnowRibbon; trailHeel: SnowRibbon; trailMap: TrailMap; lastTrail: THREE.Vector3;
  /** The rider and the board as drawn this frame, before a stunt takes the board into the hands. */
  renderPos: THREE.Vector3; rodeP: THREE.Vector3; rodeQ: THREE.Quaternion;
  /** How far the own-eyes view opens the board under the rider, rad. */
  boardOpen: () => number;
  /** The start spot last stood on (Room.spot). */
  placedSpot: () => number;
  slide: () => SlabRelease;
  rescueHeld: () => boolean; driving: () => boolean;
  offSled: () => void; leaveLift: () => void; keepBest: () => void; markStep: () => void;
  boardFriend: (slot: number) => void;
}

/** Friends in the room: what is sent to them, riders solid to each other, and the jump to the next one. */
export function makeFriends(deps: FriendsDeps) {
  const {
    room, friends, campaign, startHint, competition, menu, physics, input, tricks, flow, loop, bus, ride, heliRide, liftRide, sledRide, foot,
    camera, chase, origin, xr, comfort, spline, terrainView, mountains, getUpWorld, getUpGs, trailToe, trailHeel, trailMap, lastTrail,
    renderPos, rodeP, rodeQ, boardOpen, placedSpot, slide, rescueHeld, driving, offSled, leaveLift, keepBest, markStep, boardFriend,
  } = deps;
  const mine = still();
  const mineQ = new THREE.Quaternion();
  const crewWorld: CrewWorld = { ...getUpWorld, heading: (s, l) => spline.heading(s, l), project: (x, z, hint, out) => spline.project(x, z, hint, out) };
  const landing = arrival();
  let jumpAsked = false;
  /** How long the jump asked for has waited for the snow at the friend's place, s. */
  let jumpWait = 0;
  /** Once that snow stands: how much longer it waits for what is laid out round it, s. */
  let jumpLeft = 0;
  const jumpSL = new Float64Array(2);
  /** The friend jumped to last (slot), so that the next press goes to the next one. */
  let jumpedTo = -1;
  let bumpQuiet = 0;
  const evBump = { cause: 'tree' as const, strength: 0, time: 0 };
  const boardP = new THREE.Vector3(), boardOpenQ = new THREE.Quaternion();
  const friendLens = new THREE.Vector3();
  /** Tell the friends where the board is (as drawn, before anything only this view adds) and draw them. `now`: the frame's own clock, which the ride runs by. */
  function updateRoom(dt: number, now: number): void {
    loop.keepUp = room.count > 0;
    friends.update(dt, now, room.friends, physics.state.position, origin, friendLens.setFromMatrixPosition(camera.matrixWorld).add(origin));
    // A start spot given (or given back): over to it, as long as you still stand at the start.
    if (flow.state === 'hold' && placedSpot() !== room.spot) flow.restart();
    const fast = campaign.track && ride.calm ? (ride.easy ? '\nThis first ride stays slow. After it, tracks are faster.' : '\nTracks are faster than the calm ride.') : '';
    const hint = hintFor(campaign.current), standing = physics.state.holding && flow.state === 'hold';
    startHint.update(dt, xr.active || menu.open ? '' : hint, standing);
    const more = hint && standing && xr.active ? `\n${hint}.${fast}` : fast;
    if (room.state !== 'in') { xr.crewLine = more; return; }
    const s = physics.state, pace = physics.speed > 0.5 ? physics.pace / physics.speed : 1;
    if (s.crashed) {
      boardP.copy(renderPos).add(physics.ragdoll.boardPos).sub(s.position);
      mineQ.copy(physics.ragdoll.boardQ);
    } else {
      boardP.copy(rodeP);
      // The own-eyes view opens the board under the rider: not how it rides.
      mineQ.copy(rodeQ).multiply(boardOpenQ.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, -boardOpen()));
      const round = freeTurn(physics.bindings.stunt);
      if (round !== 0) mineQ.multiply(boardOpenQ.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, round));
    }
    mine.x = boardP.x + origin.x; mine.y = boardP.y + origin.y; mine.z = boardP.z + origin.z;
    mine.qx = mineQ.x; mine.qy = mineQ.y; mine.qz = mineQ.z; mine.qw = mineQ.w;
    mine.vx = s.velocity.x * pace; mine.vy = s.velocity.y * (s.grounded ? pace : 1); mine.vz = s.velocity.z * pace;
    mine.rush = pace;
    mine.edge = s.edgeAngle / physics.cfg.maxEdgeAngle;
    mine.crouch = input.compression;
    mine.doing = heliRide.active ? (heliRide.guest ? Doing.Aboard : Doing.Flying) : s.crashed ? Doing.Fallen : s.holding ? Doing.Standing : s.rail ? Doing.Rail : s.grounded ? Doing.Riding : Doing.Air;
    mine.grab = heliRide.guest ? heliRide.berth : s.grabKind ? GRAB_KINDS.indexOf(s.grabKind) + 1 : 0;
    mine.slide = s.rail?.style === 'boardslide';
    mine.free = heliRide.active || liftRide.active || foot.active || s.crashed ? 0 : freeShape(physics.bindings);
    if (driving()) {
      const d = sledRide!.drive;
      mine.doing = Doing.Sledding; mine.edge = d.steer / LOCK; mine.crouch = Math.max(0, d.squash) / 0.14; mine.grab = sledRide!.look.tint; mine.slide = sledRide!.look.brake > 0;
      mine.rush = 1; mine.free = 0; mine.vx = s.velocity.x; mine.vy = s.velocity.y; mine.vz = s.velocity.z;
    }
    if (liftRide.active) liftRide.fillMotion(mine);
    const count = campaign.track ? Math.ceil(campaign.party.count) : 0;
    if (s.holding) xr.crewLine = more + (count > 0 ? `\nEverybody drops in together in ${count}.` : room.count ? `\nRoom ${room.code}, ${room.count + 1} riders. Raise one hand to jump to a friend.` : `\nRoom ${room.code}, waiting for friends.`);
    // The dream is ridden alone, somewhere else.
    if (foot.active) foot.fillMotion(mine);
    if (!flow.dreaming) room.send(mine, now);
    else if (flow.state === 'dream') flow.skip();
  }

  /** Riders are solid to each other: a soft shove, never a fall. */
  function touchFriends(dt: number): void {
    bumpQuiet = Math.max(0, bumpQuiet - dt);
    const s = physics.state;
    // (in a race everybody rides through everybody)
    if (campaign.track?.def.scoring === 'race') return;
    if (room.count === 0 || s.holding || s.crashed || s.rail || flow.state !== 'run') return;
    for (let k = 0; k < room.friends.length; k++) {
      if (!room.friends[k] || friends.shown(k) < 0.5) continue;
      const hit = bump(s, friends.at[k]!, dt);
      if (hit < 0.5 || bumpQuiet > 0) continue;
      bumpQuiet = 0.6;
      evBump.strength = Math.min(1, hit / 8);
      evBump.time = s.time;
      bus.emit('stumble', evBump);
    }
  }

  /** J, Select or a raised hand: to the next friend, on the diagonal behind them, at their speed. */
  function jumpToFriend(dt: number): void {
    const to = room.after(jumpedTo);
    if (!to || menu.open || flow.dreaming || ride.over || slide().swimming || rescueHeld() || (xr.active && !xr.riding)) { jumpAsked = false; jumpWait = 0; return; }
    // Fallen: on your feet first.
    if (flow.state === 'crash') { flow.askUp(); return; }
    const f = friends.at[to.slot]!;
    // Not before the snow stands where they ride: till then a tunnel there has no walls and no way out. A
    // slow machine takes seconds over it; what is laid out round it may take a little longer still.
    if (f.doing < Doing.Flying || f.doing === Doing.Sledding) {
      spline.project(f.x, f.z, ride.s, jumpSL);
      const s = jumpSL[0]!, l = jumpSL[1]!, thread = mountains[0], before = jumpWait;
      thread?.aim(s, l);
      const snow = terrainView.there(s, l);
      if (!snow) jumpLeft = 0.7; else jumpLeft -= dt;
      if ((!snow || (thread && !thread.there(s, l) && jumpLeft > 0)) && (jumpWait += dt) < 6) {
        if (before <= 0.4 && jumpWait > 0.4) competition.call(`On the way to ${to.name}`);
        return;
      }
    }
    jumpWait = 0;
    jumpAsked = false;
    jumpedTo = to.slot;
    offSled();
    leaveLift();
    foot.end();
    keepBest();
    ride.jumped = true;
    // Flying: onto the skid beside them, if there is room.
    if (f.doing === Doing.Flying || f.doing === Doing.Aboard) { boardFriend(to.slot); return; }
    if (heliRide.active) return;
    campaign.spoil();
    const from = ride.s, others = friends.at.filter((_, k) => k !== to.slot && room.friends[k]);
    if (f.doing === Doing.Standing) {
      // Waiting at their start: stand beside them.
      const time = physics.state.time, at = standBeside(crewWorld, f, others, ride.s, getUpGs, landing);
      physics.resetEdgeHold(at.x, at.z, at.dirX, at.dirZ);
      physics.state.time = time;
    } else {
      const at = besideFriend(crewWorld, f, others, ride.s, getUpGs, landing);
      physics.getUp(at.x, at.z, at.dirX, at.dirZ, at.speed, f.rush, at.y);
    }
    ride.s = landing.s;
    ride.l = landing.l;
    ride.look = yawOf(landing.dirX, landing.dirZ);
    // Ridden metres only: the leap itself doesn't count.
    ride.fromS += ride.s - from;
    if (slide().phase !== 'none') slide().reset();
    markStep();
    tricks.bailText = null;
    trailToe.break();
    trailHeel.break();
    trailMap.lift();
    lastTrail.set(Infinity, 0, 0);
    chase.reset();
    comfort.reset(ride.look);
    if (xr.active) comfort.blink();
  }

  return {
    /** Once a frame, with the rider and the board in their places. */
    update: updateRoom,
    /** Once a step. */
    touch: touchFriends,
    /** The jump to the next friend is asked for. */
    ask(): void { jumpAsked = true; },
    /** Once a frame: there, as soon as the snow stands. */
    jump(dt: number): void { if (jumpAsked) jumpToFriend(dt); },
  };
}

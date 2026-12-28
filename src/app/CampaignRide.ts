import * as THREE from 'three';
import type { SoundSystem } from '../audio/SoundSystem';
import { trackAddress } from '../dream/Trials';
import { Campaign, type Card } from '../campaign/Campaign';
import type { CampaignPlacer } from '../campaign/CampaignPlacer';
import { LineOfDay } from '../campaign/LineOfDay';
import { PipeAir } from '../campaign/PipeAir';
import { LocalBook } from '../campaign/ScoreBook';
import { TrackMarks } from '../campaign/TrackMarks';
import type { EventBus } from '../core/EventBus';
import { browserStore } from '../flow/DreamPolicy';
import type { RunFlow } from '../flow/RunFlow';
import type { Screensaver } from '../flow/Screensaver';
import type { OnFoot } from '../foot/OnFoot';
import { RoomGames, type GameRider } from '../games/RoomGames';
import type { HeliRide } from '../heli/HeliRide';
import type { GamepadPlay } from '../input/GamepadInput';
import type { LiftRide } from '../lifts/LiftRide';
import type { GameMenu } from '../menu/GameMenu';
import type { Room } from '../net/Room';
import type { SolidSource } from '../physics/Solids';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { CarSave } from '../progress/CarSave';
import { carPoints } from '../progress/Level';
import type { HeliPeak } from '../progress/Progress';
import type { FriendRiders } from '../render/FriendRiders';
import type { Competition, Words } from '../score/Competition';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { TrickTracker } from '../training/TrickTracker';
import type { Comfort } from '../vr/Comfort';
import type { XRMode } from '../vr/XRMode';
import { Arrival } from './Arrival';
import type { Ride } from './Ride';

export interface CampaignRideDeps {
  params: URLSearchParams; tooling: boolean; room: Room; friends: FriendRiders; competition: Competition; sound: SoundSystem; bus: EventBus; tricks: TrickTracker;
  physics: SnowboardPhysics; ride: Ride; menu: GameMenu; xr: XRMode; comfort: Comfort; carSave: CarSave; renderer: THREE.WebGLRenderer; scene: THREE.Scene; origin: THREE.Vector3;
  spline: SlopeSpline; terrain: ChunkGenerator; features: CampaignPlacer; foot: OnFoot; saver: Screensaver;
  mountains: readonly { there(s: number, l: number): boolean }[];
  /** On the board and rolling, turned so far off the fall line. */
  backOnBoard(turn: number, speed: number): void;
  /** The rider picked a place of their own: no dream first. */
  placePicked(): void;
  // Made later than this:
  flow: () => RunFlow; heliRide: () => HeliRide; liftRide: () => LiftRide; padPlay: () => GamepadPlay; result: (card: Card | null) => void;
  /** What the corner says on the free mountain, if anything but the points (a friend's ride to beat). */
  words: () => Words | null;
}

/** The campaign as it is ridden: its tracks (src/campaign), the line of the day, friends' mini games, and the way to a place. */
export function makeCampaignRide(deps: CampaignRideDeps) {
  const {
    params, tooling, room, friends, competition, sound, bus, tricks, physics, ride, menu, xr, comfort, carSave, renderer, scene, origin,
    spline, terrain, features, foot, saver, mountains, backOnBoard, placePicked, flow, heliRide, liftRide, padPlay, result, words,
  } = deps;
  const lineOfDay = new LineOfDay(browserStore());
  // The campaign (src/campaign): tracks that never change on the flanks of the mountain, alone or with the room.
  const scoreBook = new LocalBook(browserStore());
  const bigWords = (text: string, small = ''): void => { competition.call(text, small); if (text.length === 1 || text === 'Go!') sound.playOneShot('takeoff', text === 'Go!' ? 0.5 : 0.3, text === 'Go!' ? 1.6 : 1, 3200); };
  const friendLoc = new Float64Array(2);
  const campaign: Campaign = new Campaign(room, scoreBook, {
    say: bigWords,
    lift: () => backOnBoard(0, 8),
    restart: () => goingTo.then(() => { if (flow().restart() && xr.active) comfort.blink(); }),
    ride: () => goingTo.then(() => { if (menu.open) { menu.hide(); menu.onPlay?.(); } }),
    result,
    counted: (track, value, seconds) => lineOfDay.finished(track, value, seconds),
    friendAt: (slot) => { const p = friends.at[slot]; return p ? spline.project(p.x, p.z, ride.s, friendLoc)[0]! : 0; },
    place: () => (flow().state === 'run' ? { s: ride.s, l: ride.l } : null),
    flying: () => heliRide().active,
    more: () => carPoints(carSave.progress.data),
    elsewhere: (id) => {
      const to = trackAddress(location.search, id);
      if (to) location.search = to;
      return to !== null;
    },
  });
  carSave.progress.trackPoints = () => scoreBook.points;
  // Mini games by chance while friends ride the free mountain together (src/games).
  const games = new RoomGames(room, campaign.party, tricks, bus, {
    say: bigWords, ride: () => campaign.hooks.ride(), prize: (won) => competition.prize(won), at: () => physics.state.position,
    tick: () => { sound.playOneShot('takeoff', 0.25, 1.3, 3200); if (xr.active) xr.haptics.warn(renderer.xr.getSession(), 0.35, 0.05); else padPlay().pulse(0.3, 0.2, 0.06); },
  });
  const gameRider: GameRider = { riding: false, under: false, grounded: true, rail: false, crashed: false };
  /** The peak picked on the mountain map, until the rider stands on it. */
  let headed: { s: number; l: number } | null = null;
  /** To a track's start and back: the mountain thread lays it out before the rider is there. */
  const goingTo = new Arrival(() => { const at = campaign.bound ?? headed; return !at || !mountains[0] || mountains[0].there(at.s, at.l); });
  campaign.allOpen = params.has('unlock');
  const trackMarks = new TrackMarks(spline, features);
  scene.add(trackMarks.group);
  const trackSample = { s: 0, l: 0, holding: false, grounded: false, onRail: false, crashed: false, score: 0 }, trackLoc = new Float64Array(2), pipeAir = new PipeAir(spline, terrain);
  return {
    campaign, scoreBook, lineOfDay, games, goingTo, bigWords,
    /** The masts of the start and the finish, solid. */
    marks: trackMarks as SolidSource,
    /** Another go from the top: alone at once, on a track with friends when they are in. */
    again: (): boolean => campaign.again() || flow().restart(),
    /** A run begins, on a track or on the free mountain. */
    begin(): void {
      trackMarks.show(campaign.track);
      competition.over = campaign.track ? campaign : null;
      campaign.begin();
    },
    /** One step of the ride: where on the track the rider is. */
    step(dt: number, fallen: boolean): void {
      const state = flow().state;
      if (!campaign.track || !(state === 'hold' || state === 'run' || state === 'crash')) return;
      const st = physics.state;
      trackSample.holding = st.holding; trackSample.grounded = st.grounded; trackSample.onRail = st.rail !== null; trackSample.crashed = fallen; trackSample.score = tricks.score;
      spline.project(st.position.x, st.position.z, ride.s, trackLoc);
      trackSample.s = trackLoc[0]!; trackSample.l = trackLoc[1]!;
      // (a combo ridden over the finish line counts: there is no more snow to end it on)
      if (trackSample.s >= campaign.track.finish && !fallen && !campaign.done) { tricks.bank(); trackSample.score = tricks.score; }
      if (!st.grounded && !st.crashed) pipeAir.step(dt, campaign.track, trackSample.s, trackSample.l, st.position.y, st.velocity);
      campaign.scripted = (tooling && !params.has('count')) || saver.on; // (?count: the autopilot's runs count, for tests)
      campaign.step(dt, trackSample);
    },
    /** Once a picture: standings, the friends' games, the way to a place, the track's marks. */
    frame(dt: number): void {
      const s = physics.state, state = flow().state;
      campaign.frame(dt, competition.comboText);
      gameRider.under = state === 'run' || state === 'crash';
      gameRider.riding = (gameRider.under || state === 'hold') && !foot.active && !heliRide().active && !liftRide().active;
      gameRider.grounded = s.grounded; gameRider.rail = !!s.rail; gameRider.crashed = s.crashed;
      games.frame(dt, !campaign.track, gameRider);
      if (!campaign.track) competition.over = games.words ?? words();
      goingTo.frame();
      trackMarks.update(origin);
    },
    /** Free from a peak's top: from the mountain map, or the helicopter's board in the headset. */
    rideFrom(p: HeliPeak): void {
      carSave.progress.pickPeak(p.id);
      ride.dropAt = null;
      campaign.leave();
      headed = p;
      placePicked();
      goingTo.then(() => { headed = null; if (flow().restart() && xr.active) comfort.blink(); });
      goingTo.then(() => { if (menu.open) { menu.hide(); menu.onPlay?.(); } });
    },
    /** To a place a friend's link names: every run begins there until another start is picked. */
    startAt(at: { s: number; l: number }): void {
      ride.dropAt = headed = at;
      campaign.leave();
      placePicked();
      goingTo.then(() => { headed = null; flow().restart(); });
    },
    /** The track the page was opened with, and the menu's list of them. */
    open(): void {
      campaign.open(params.has('today') ? lineOfDay.track.id : params.get('track'));
      goingTo.frame(true); // (the start picture is still up: the place is laid out behind it)
      menu.setTracks(campaign, lineOfDay);
    },
  };
}

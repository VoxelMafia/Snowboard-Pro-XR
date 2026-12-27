import { bootsOf, setBoardGlow, makeGroundGlow, placeGroundGlow } from './render/BoardModel';
import { Headlamp } from './render/Headlamp';
import { markStage, safeLevel, watchCanvas } from './core/ConsoleBoot';
import { warmBehind, warmScene, type Warming } from './render/WarmShaders';
import { loading, type Ready } from './app/Loading';
import * as THREE from 'three';
import { Radio, stationAfter } from './audio/Radio';
import { SoundSystem } from './audio/SoundSystem';
import { EventBus } from './core/EventBus';
import { GameLoop } from './core/GameLoop';
import { Telemetry } from './debug/Telemetry';
import { Autopilot } from './input/Autopilot';
import { AutoPop } from './input/AutoPop';
import { DesktopController } from './input/DesktopController';
import { RideHints, type Hand, type HintRide } from './input/RideHints';
import { GamepadPlay, PAD } from './input/GamepadInput';
import { TouchControls, wantsTouch } from './input/TouchControls';
import { VirtualTestDriver } from './input/VirtualTestDriver';
import type { InputSource } from './input/InputSource';
import { createInput } from './physics/Biomechanics';
import { ARCADE_PHYSICS, SnowboardPhysics } from './physics/SnowboardPhysics';
import { snowOn } from './render/SnowedOn';
import { shadeContact } from './render/ContactShade';
import { Environment, PALETTE, SKY_LOOK, SUN_DIR } from './render/Environment';
import { DayCycle } from './living/DayCycle';
import { SunSide } from './app/SunSide';
import { SUN_HOME } from './render/Sun';
import { Weather } from './living/Weather';
import { TimePicker } from './living/TimePicker';
import { LivingWorld } from './living/LivingWorld';
import { Vehicles } from './living/Vehicles';
import { ChairLift } from './living/ChairLift';
import { Gondola } from './living/Gondola';
import { LiftRide } from './lifts/LiftRide';
import type { Woods } from './living/Ropeway';
import { treeTop } from './terrain/TreeCrowns';
import type { LiftView } from './living/Ropeway';
import { turnWheels } from './lifts/LiftKit';
import { DeckGround, LiftRails, type LiftRailSource } from './living/LiftRails';
import { FALLEN, RIDER, Solids, type Body } from './physics/Solids';
import { RailMasts } from './terrain/RailMasts';
import { Aurora } from './render/Aurora';
import { DreamMoments } from './living/DreamMoments';
import { PostFX } from './render/PostFX';
import { bindBestTrack, bindTrailMap, setSnowDetail } from './render/SnowMaterial';
import { TrailMap, boardCut } from './render/TrailMap';
import { RiderTracks } from './render/RiderTracks';
import { WaterWake } from './render/WaterWake';
import { markSummit } from './render/SummitMarks';
import { BestTrack } from './render/BestTrack';
import { GHOSTS, GhostRiders } from './render/GhostRiders';
import { GRAB_KINDS, freeShape, freeTurn } from './render/CrewModel';
import { BestRun, forgetAllRuns, forgetOldRuns } from './progress/BestRun';
import { exportRuns } from './progress/ExportRuns';
import { Wardrobe } from './progress/Ladder';
import { carPoints } from './progress/Level';
import { Dress } from './render/Dress';
import { deviceStorage, SaveDesk } from './app/SaveDesk';
import { forgetAllTracks, forgetOldTracks } from './living/TrackMemory';
import { arrival, besideFriend, bump, standBeside, startSpot, type CrewWorld } from './net/Crew';
import { Doing, still } from './net/Motion';
import { PeerNetwork } from './net/PeerNetwork';
import { Room } from './net/Room';
import { cleanCode } from './net/RoomCode';
import { HeliBoard, type Line } from './heli/HeliBoard';
import { HeliScene } from './heli/HeliScene';
import { HeliStop } from './heli/HeliStop';
import { Framing } from './menu/Framing';
import { GameMenu } from './menu/GameMenu';
import { DreamCamera, SaverPage, Screensaver, watchInput } from './flow/Screensaver';
import './flow/screensaver.css';
import { RoomGames, type GameRider } from './games/RoomGames';
import { Competition, points } from './score/Competition';
import { ScoreHud } from './score/ScoreHud';
import { TrickWords } from './score/TrickWords';
import { uiAfterPress, viewAfterPress } from './score/ViewCycle';
import { Settings } from './menu/Settings';
import { FriendRiders } from './render/FriendRiders';
import { QuietThree } from './render/QuietThree';
import { PowderPatch } from './render/PowderPatch';
import { ResortProps } from './render/ResortProps';
import { setModelDetail } from './render/Models';
import { Snowfall } from './render/Snowfall';
import { SnowSpray } from './render/SnowSpray';
import { FLOW_GLOW } from './render/Fabric';
import { MomentCue } from './render/MomentCue';
import { GrindFx } from './render/GrindFx';
import { AirAttitude } from './render/AirAttitude';
import { FirstPersonRig } from './render/FirstPersonRig';
import { TrickView, parseTrickCam } from './render/TrickView';
import { ChaseCamera, CLOSE_CHASE, DEFAULT_CHASE } from './render/ChaseCamera';
import { TubeCamera } from './render/TubeCamera';
import { createRiderTrack, poseFromInput, RiderModel, type RiderPose } from './render/RiderModel';
import { swingCloth } from './render/ClothSwing';
import { RiderShadow } from './render/RiderShadow';
import { easeLean } from './render/RidingLean';
import { trackToBoard } from './vr/AvatarTracking';
import { RailRenderer } from './render/RailRenderer';
import { KickerRenderer } from './render/KickerRenderer';
import { TerrainRenderer } from './render/TerrainRenderer';
import { TrickTracker } from './training/TrickTracker';
import { ChunkGenerator } from './terrain/ChunkGenerator';
import { BAND, SPAWN_L, SPAWN_S } from './terrain/FeaturePlacer';
import { sectionsRound, START_SEED } from './terrain/StartSections';
import startSections from 'virtual:start-sections';
import { findDrop, JUMP_MOST } from './heli/Flight';
import { HeliRide } from './heli/HeliRide';
import { flightWorld } from './heli/FlightWorld';
import type { Target } from './heli/Flight';
import { TreeCrowns } from './terrain/TreeCrowns';
import type { GroundSample } from './terrain/Ground';
import { MountainClient } from './terrain/MountainClient';
import { MountainAir } from './app/MountainAir';
import { lookThrough, treesMakeWay } from './render/SeeThrough';
import { SnowRibbon } from './terrain/SnowRibbon';
import { Comfort, DEFAULT_COMFORT } from './vr/Comfort';
import { ComfortOverlay } from './vr/ComfortOverlay';
import { CALM_START } from './vr/CalmStart';
import { GlideCamera, glideYaw } from './vr/GlideCamera';
import { FIRST_SECONDS, VrRidePolicy, easySpeed, rideButton } from './vr/VrRide';
import './vr/vr.css';
import { PHONE, pickQuality } from './vr/QualityProfile';
import { FramePace } from './render/FramePace';
import type { GazeFrame } from './input/GazeSteer';
import { wrapAngle, yawOf } from './vr/Stance';
import { browserStore, DreamPolicy } from './flow/DreamPolicy';
import { findDreamSpot } from './flow/DreamSpot';
import { DreamVeil } from './flow/DreamVeil';
import { getUpSpot, type GetUpWorld } from './flow/GetUp';
import { Wedged, wayOut } from './flow/Wedged';
import { distanceRidden, RunFlow } from './flow/RunFlow';
import { LOCK } from './sled/SledDrive';
import { SledFleet } from './sled/SledFleet';
import { SledInput } from './sled/SledInput';
import { SledPark, type ParkedSled } from './sled/SledPark';
import { SledRide } from './sled/SledRide';
import { TO_RIDER } from './sled/SledSeat';
import { SledTraffic } from './sled/SledTraffic';
import { mountainWorld } from './sled/SledWorld';
import { FLY_BUTTON, XRMode } from './vr/XRMode';
import { XRSessionManager } from './vr/XRSessionManager';
import { Arrival } from './app/Arrival';
import { ResultCard } from './score/ResultCard';
import { Campaign } from './campaign/Campaign';
import { behindGap, GapWatch } from './campaign/DeepGaps';
import { campaignWorld } from './campaign/CampaignPlacer';
import { LineOfDay } from './campaign/LineOfDay';
import { LocalBook } from './campaign/ScoreBook';
import { PipeAir } from './campaign/PipeAir';
import { trackNo, TRACKS } from './campaign/Tracks';
import { hintFor, StartHint } from './campaign/StartHint';
import { TrackMarks } from './campaign/TrackMarks';
import { CarSave } from './progress/CarSave';
import { type HeliPeak, MARKS_KM } from './progress/Progress';
import { MountainMap } from './app/MountainMap';
import { SummitDecision } from './avalanche/SummitDecision';
import { AvalancheUi } from './avalanche/AvalancheUi';
import { SlabRelease, SwimMeter } from './avalanche/SlabRelease';
import { Rescue, planBurial } from './avalanche/Rescue';
import { RescueView } from './avalanche/RescueView';
import { Rng } from './core/Rng';
import { AvalancheFx, FX_DESKTOP, FX_QUEST } from './avalanche/AvalancheFx';
import { lineAt } from './avalanche/LineChoice';
import { makeSnowpack } from './avalanche/Snowpack';
import { ZoneRisk, slideEndsRun, zoneTrigger, avalancheModes, SECTION, BAND_W } from './avalanche/ZoneRisk';
import { triggerChance } from './avalanche/SlabRelease';
import { freeZoneOf } from './terrain/FreerideDesigner';
import { findPad } from './input/GamepadInput';
import { Crosshair } from './foot/Crosshair';
import { OnFoot } from './foot/OnFoot';
import { buildMountainViews } from './app/MountainViews';
import { roomAddress, runsFrom, wholeMountain } from './app/WhichMountain';
import { TunnelProps } from './render/TunnelProps';
import { IceWallView } from './render/IceWallView';
import { iceWallPush } from './terrain/IceWallPush';
import { tunnelWalls } from './terrain/TunnelWalls';
import { TunnelRails } from './terrain/TunnelRails';
import { stableShadows } from './render/StableShadows';

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') ?? 1337) >>> 0;
const autopilotMode = params.has('autopilot');
const virtualDriverMode = params.has('virtualDriver');
/** Opened by a tool, at a place or in a mode of its own: no menu, no dream. */
const tooling = autopilotMode || virtualDriverMode || params.has('start') || params.has('lat');
/** The menu comes first (?menu=0 and tools go straight to the snow). */
const useMenu = !tooling && params.get('menu') !== '0';
const settings = new Settings(browserStore());
// Automatic jump on ledges, cliff lips and kicker take-offs (?autojump=0 turns it off; scripted drivers ride without it).
const autoPop = new AutoPop();
autoPop.cleanAir = !autopilotMode && !virtualDriverMode;
/** The headset's calm ride is on (see VrRide): slower, no jumps thrown in, the rider watched from behind. */
let calmRide = false;
/**
 * This run is held at an easy speed: every calm ride, but on a track only the first minute in a headset
 * (no gap can be jumped at 10 m/s). Settled at the start, so a run never gets faster on the way.
 */
let easy = false;
const eased = (): boolean => calmRide && easy;
const setAutoPop = (): void => { autoPop.enabled = autoPop.cleanAir && !eased() && (params.has('autojump') ? params.get('autojump') !== '0' : settings.now.autoJump); };
setAutoPop();
/** Render budget: ?quality=quest previews the standalone-headset profile on desktop. */
// ?emulate=1 stands in for a Quest 3, so it gets the Quest picture too (a desktop browser would otherwise pick the desktop one).
const quality = pickQuality(params.get('quality') ?? (params.get('emulate') ? 'quest' : settings.now.graphics), true);
/** The dream run that opens a visit: ?dream=1 forces it, ?dream=0 turns it off. It is ridden alone: never from a room. */
const dreamOverride = (): boolean | null => (room.state !== 'off' || campaign.track ? false : params.has('dream') ? params.get('dream') !== '0' : settings.now.dream ? null : false);
const dreamPolicy = new DreamPolicy(browserStore());

// --- Simulation -----------------------------------------------------------------------------
/** ?mountain=1: the slope stood round one summit, falling away in every direction (MountainShape). Else the slope as it was. */
const world = campaignWorld(seed, wholeMountain(params));
const { spline, features } = world;
// Pass roads with road gaps, the wandering car that saves the run, and heli-drop peaks (src/progress).
const carSave = new CarSave(seed, spline, features, browserStore(), SPAWN_S);
const decorate = (c: Parameters<typeof features.decorate>[0], g: Parameters<typeof features.decorate>[1]): void => { features.decorate(c, g); carSave.decorate(c, g); world.finish(c, g); };
const decorateSteps = function* (c: Parameters<typeof decorate>[0], g: Parameters<typeof decorate>[1]): Generator<void> { yield* features.decorateSteps(c, g); yield* carSave.decorateSteps(c, g); world.finish(c, g); };
const terrain = new ChunkGenerator(spline, { seed, decorate, decorateSteps, surfaceAt: (s, l) => features.surfaceAt(s, l), lipAt: (s, l) => features.lipAt(s, l), softLipAt: (s, l) => features.softLipAt(s, l), seam: world.shape,
  depthAt: (s, l) => features.snowDepth(s, l),
  floorUnder: (s, l, y, h) => features.tunnels.floorUnder(s, l, y, h, terrainHeight), tubeSnow: (s, l) => features.tubeSnow(s, l),
});
function terrainHeight(s: number, l: number): number { return terrain.heightLocal(s, l); }
/** The real run and every restart begin on the summit, where the mountain is easiest; it gets wilder with distance.
 * (?start= / ?lat= begin elsewhere for testing. The wild terrain far down belongs to the dream run that opens a visit.) */
const startS = Number(params.get('start') ?? SPAWN_S);
const startL = Number(params.get('lat') ?? SPAWN_L);
/** Where the current run began: the home summit, a heli peak, or a tool's ?start / ?lat. */
let runStart = { s: startS, l: startL };
const bus = new EventBus();
const sound = new SoundSystem(bus);
if (virtualDriverMode) sound.muted = true;
sound.volume = settings.now.sound;
// Synthwave radio: a live stream beside the game's own sound (off in tools). M mutes both.
const radio = new Radio();
const setRadio = (): void => { radio.volume = settings.now.music; radio.tune(settings.now.radio && !tooling, settings.now.station); };
setRadio();
addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code === 'KeyM') radio.muted = sound.muted;
  else if (e.code === 'KeyN') settings.set('station', stationAfter(settings.now.station, 1));
  else if (e.code === 'KeyB') settings.set('radio', !settings.now.radio);
});
/** The snow, with the lift terminals' decks to ride on laid over it (sources set once the lifts exist). */
const rideGround = new DeckGround(terrain);
/** What is built on the mountain and nobody passes through: stations, towers, the old ropeway, the car (sources set once they exist). */
const built = rideGround.solids = new Solids();
const masts = new RailMasts(features);
const physics = new SnowboardPhysics(rideGround, ARCADE_PHYSICS, bus, features, features);
const input = createInput();
const desktop = new DesktopController();
/** Phones and tablets: a pad drawn on the glass, read as the pad (?touch=1 shows it anywhere). */
const touch = !tooling && wantsTouch(params) ? new TouchControls() : null;
const virtualDriver = virtualDriverMode ? new VirtualTestDriver(physics, spline, features, bus, terrain) : null;
const flatSource: InputSource = virtualDriver ?? (autopilotMode ? new Autopilot(physics, spline, features) : desktop);
let source: InputSource = flatSource;
/** The dream line: left alone at the menu, the game rides by itself until anything is touched (?screensaver=<seconds>, 0 = never). */
const saver = new Screensaver(Math.max(0, Number(params.get('screensaver') ?? 25) || 0));
const saverCam = new DreamCamera();
const saverPage = new SaverPage();
let saverPilot: Autopilot | null = null;
let saverStuck = 0;
let saverLines = 0;
const framing = new Framing();
watchInput(saver);
/** Filled in place every frame for the HUD and the sound mix: the ride loop allocates nothing. */
const hudData = { edgeDeg: 0, speedKmh: 0, flow: 0, carving: false } as Parameters<typeof rig.hud.update>[1];
const audioState = {} as Parameters<typeof sound.update>[0];
const debugCallouts = params.has('debug');
const tricks = new TrickTracker(bus, spline, features);
// Every ride is a competition: points from the first drop-in to the end of the visit, alone or in a room.
const competition = new Competition(tricks, browserStore());
/** Points, trick names and the leaderboard on screen: ?score=0 or 1 wins over the setting. */
const scoreParam = params.has('score') ? params.get('score') !== '0' : null;
/** Shown right now: starts as the address or the setting says, and the view button turns it on and off while riding. */
let scoreOn = scoreParam ?? settings.now.scores;
const scoreHud = virtualDriverMode ? null : new ScoreHud(competition);
/** ?scorequads=1 shows the headset's quads on the flat screen too (for checking them without a headset). */
const scoreQuads = params.get('scorequads') === '1';

// --- Renderer ---------------------------------------------------------------------------------
/** A phone's graphics chip is a fraction of a headset's: no shadow pass, no edge smoothing, smaller snow-track map, lighter snowfall. */
const phone = quality === PHONE;
const renderer = new THREE.WebGLRenderer({ antialias: safeLevel < 1 && !phone, powerPreference: 'high-performance', stencil: true }); // stencil: PowderPatch
renderer.setPixelRatio(Math.min(devicePixelRatio, quality.pixelRatioCap) * [1, 0.75, 0.75, 0.5][safeLevel]!);
watchCanvas(renderer.domElement);
markStage('making the renderer');
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = safeLevel < 1 && !phone;
renderer.shadowMap.type = THREE.PCFShadowMap;
stableShadows(); // (soft shadow edges without a per-pixel noise grid, the same in both eyes)
// A frame is several render calls (the rider's own shadow, then the picture): counted whole, emptied in renderFrame.
renderer.info.autoReset = false;
const quiet = new QuietThree(renderer);
document.body.appendChild(renderer.domElement);
// (under the loading screen of index.html, unseen until there is a mountain on it)
renderer.domElement.style.cssText += 'position:relative;opacity:0';

const scene = new THREE.Scene();
// First person is a wide action-cam lens (?fov= to tune); the headset sets its own optics.
const camera = new THREE.PerspectiveCamera(Number(params.get('fov') ?? settings.now.fov), innerWidth / innerHeight, 0.05, 6000);
if (scoreHud) camera.add(scoreHud.group);
const env = new Environment(scene, seed, quality.shadowMapSize, quality.shadowExtent, quality.rangeSegments, quality.name !== 'desktop');
if (phone) env.forPhone();
env.topY = terrain.heightLocal(SPAWN_S, SPAWN_L) + 2; // descent is measured from the peak, wherever the ride starts
// One day per 24 km of mountain, morning to morning, always perfect weather (?day=0 keeps golden hour, ?time=0..1 holds an hour).
const day = params.get('day') === '0' ? null
  : new DayCycle({ sunDir: SUN_DIR, sunHome: SUN_HOME, sun: env.sun, fill: env.fill, fog: (scene.fog as THREE.FogExp2).color, palette: PALETTE, sky: SKY_LOOK, range: env.range });
/** Each side of the mountain has the sun over its way down. */
const sunSide = world.shape ? new SunSide(world.shape, env, day) : null;
const headlamp = new Headlamp(scene);
const groundGlow = makeGroundGlow();
scene.add(groundGlow);
const glowGround: GroundSample = { heightOnly: false, height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };
const glowAt = new THREE.Vector3(), glowNose = new THREE.Vector3();
const lampAt = new THREE.Vector3(), lampQ = new THREE.Quaternion();
const dayHeld = params.has('time') ? Number(params.get('time')) : -1;
// Desktop: HDR bloom + grade. XR and the Quest profile render straight to the display.
const post = quality.name === 'desktop' ? new PostFX(renderer, scene, camera, SUN_DIR) : null;
setSnowDetail(quality.name === 'desktop');
setModelDetail(quality.name === 'desktop');
treesMakeWay(phone || quality.name === 'desktop');
// Board tracks cut into the snow (sampled by the snow shader).
const trailMap = new TrailMap(quality.name === 'desktop' ? 1024 : phone ? 256 : 512, 64);
bindTrailMap(trailMap);
// The highest-scoring run from this start stays in the snow as an older, half-filled track.
const bestTrack = new BestTrack();
bindBestTrack(bestTrack);
try { forgetOldRuns(localStorage); forgetOldTracks(localStorage); } catch { /* no storage: nothing kept anyway */ }
const bestRun = new BestRun(browserStore());
/** Every kept best run rides along as a ghost, waiting with the rider at the start; the few nearest in sight are drawn. */
const ghosts = new GhostRiders(spline, terrain, quality.name === 'desktop');
ghosts.builtSnow = (s, l) => (terrain.ask(s, l) && features.kickerAt(s, l)?.land ? terrain.heightLocal(s, l) : NaN);
// The headset's crew is a lighter cut of the same body: buckles, laces and folds nobody sees at their distance.
void ghosts.dress();
ghosts.view = camera;
ghosts.floor = (s, l, y) => (features.tunnels.onSystem(s, l) ? features.tunnels.floorUnder(s, l, y + 1.5, terrain.heightLocal(s, l)) : NaN);
scene.add(ghosts.group);
// Riding with friends (src/net): up to eight in a room, joined by a code or ?room=CODE.
const room = new Room(new PeerNetwork(), seed, undefined, world.shape !== null);
const friends = new FriendRiders(ghosts, quality.name === 'desktop');
scene.add(friends.group);
room.onOtherMountain = (other, code, faces) => {
  const to = roomAddress(location.search, other, faces, code);
  if (to) location.search = to;
  return to !== null;
};
addEventListener('pagehide', () => room.leave());
const rideSample = { s: 0, l: 0, down: false, time: 0, y: 0, yaw: 0, flip: 0, edge: 0, rail: 0, grab: 0, crashed: false };
let rideTime = 0;
/** This run jumped to a friend: not one line down the mountain any more, so it can't be the best one. */
let runJumped = false;
const keepBest = (): void => { if (!runJumped && !autopilotMode && !virtualDriverMode) bestRun.keep(campaign.ghostScore(tricks.score)); if (!runJumped && rememberRide) living?.memory?.keep(); };
// Closing the page or taking the headset off mid-run must not lose it.
addEventListener('pagehide', keepBest);
document.addEventListener('visibilitychange', () => { if (document.hidden) keepBest(); });
const resort = new ResortProps({}, quality.name === 'desktop');
scene.add(resort.group);
const snowfall = new Snowfall(scene, quality.name === 'desktop' ? 12000 : phone ? 900 : 3200);
// Bluebird most of the time, a snow shower every few minutes, clear at sunset (?weather=0 off, ?storm=0..1 holds it).
const weather = params.get('weather') === '0' ? null
  : new Weather({ sky: SKY_LOOK, fog: scene.fog as THREE.FogExp2, sun: env.sun, fill: env.fill, snowfall }, seed, params.has('storm') ? Number(params.get('storm')) : -1);
const spray = new SnowSpray(scene, quality.name === 'desktop' ? 12000 : 700);
const grindFx = new GrindFx(scene, quality.name === 'desktop' ? 360 : 180);
/** The button moment of a big slam (src/physics/SlamMoment.ts): its glowing button, and time holding its breath for it. */
const moment = physics.bindings.moment, momentCue = new MomentCue(moment), cueAt = new THREE.Vector3();
scene.add(momentCue.group);
momentCue.warm((t) => renderer.initTexture(t));
desktop.pad.moment = desktop.keys.moment = moment;
if (touch) touch.moment = moment;
/** Flow as it is drawn on the board and the jacket, eased; its flare as it fills up. ?flow=1 rides with it always full (for pictures and practice). */
let flowShown = 0, flowFlare = 0, flowFull = false;
const flowFree = params.get('flow') === '1';
/** Slow motion while it shows: only alone, never in a headset (time that is not your own is what makes ill). */
const SLOW = 0.45;
/** How deep and loose the snow is under the board, 0 (ice/groomer) .. 1 (bottomless powder). */
const POWDER: Record<string, number> = { powder: 1, crud: 0.55, windcrust: 0.15, ice: 0, groomer: 0.05 };
let pendingLand = 0;
/** The boots hit the bindings out of a stunt since the last frame. */
let slammed = 0;
/** The board as it rides, before a stunt takes it into the hands: what friends are sent. */
const rodeP = new THREE.Vector3(), rodeQ = new THREE.Quaternion();
/** A slash throws one face shot, and the next only after the board has run straight again. */
let slashReady = true;
let sprayHeld = false;
/** Smoothed nose-up pitch of the board planing in powder, rad. */
let plane = 0;
/** How far the drawn board is raised from its buried physics position to the snow surface, and how deep it is then drawn (eased), m. */
let lifted = 0, drawnDepth = 0;
const eyePos = new THREE.Vector3();
const { terrainView, powderPatch, farTerrain, farView, wholeTerrain, wholeView, mountains, railView, kickerView } = buildMountainViews({
  scene, params, seed, quality, safeLevel, world, spline, features, terrain, trailMap, carSave, decorate, decorateSteps,
  laid: seed === START_SEED && world.shape && params.get('laid') !== '0' ? startSections : '',
});
const mountainAir = world.shape ? new MountainAir(scene, env, camera, params.get('orbit')) : null;
const rig = new FirstPersonRig(camera);
// The first-person view turns with spins and flips (menu: View in spins and flips; ?trickcam=full|spins|off wins).
const trickView = new TrickView();
rig.lookPitch = Number(params.get('pitch') ?? rig.lookPitch);
rig.lookYaw = Number(params.get('yaw') ?? rig.lookYaw);
scene.add(rig.root);
// Third-person (default on desktop): a visible procedurally posed rider plus a chase camera.
// C steps through own eyes and from behind, each first with a clear screen and then with the points (ViewCycle).
// In VR third person is a comfort 'drone' view (see XRRig).
const riderModel = new RiderModel(quality.name === 'quest' ? 0.65 : 1);
rig.board.add(riderModel.root);
// The rider's own sharp sun shadow: arms, hood and folds shade the clothes, seen from outside and from their own eyes.
const ownShade = safeLevel < 1 ? new RiderShadow(quality.name === 'quest' ? 512 : 1024, quality.riderShadowCell) : null, ownShadeAt = new THREE.Vector3();
if (ownShade) { rig.pov.castInto(ownShade); void riderModel.ready.then(() => riderModel.castInto(ownShade)); }
const riderPose: RiderPose = { edge: 0, foreAft: 0, compression: 0, windup: 0, grab: 0, air: false };
const feetOut: [number, number] = [0, 0];
// Near and calm, with a bird's-eye view of the landing in big airs. ?camera=classic: the wide one from before.
const chase = new ChaseCamera(params.get('camera') === 'classic' ? DEFAULT_CHASE : CLOSE_CHASE);
if (quality.name !== 'desktop' && !phone) chase.cfg.throughTrees = false;
const trickSide = new THREE.Vector3();
const HEEL_GRABS = new Set(['Method', 'Melon', 'Stalefish', 'Roast beef']);
const riderTrack = createRiderTrack();
const firstPersonParent = camera.parent!;
let firstPersonFov = camera.fov;
// First person is the desktop riding view; ?view=third remains available for follow-cam runs.
let view: 'first' | 'third' = (params.get('view') ?? settings.now.view) === 'third' ? 'third' : 'first';
/** The view to ride in once the menu closes. */
let playView = view;
let wasXR = false;
let desktopView = view;
const camGround: GroundSample = { heightOnly: true, height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };
const groundAt = (x: number, z: number): number => terrain.sample(x + origin.x, z + origin.z, camGround).height - origin.y;
/** Chase camera: is this render-space point inside a boulder or outcrop? (it rises over those; for walls see chase.walls) */
const rockAt = (x: number, y: number, z: number): boolean => features.obstacleAt(x + origin.x, z + origin.z, 0.7, y + origin.y) === 'rock';
const crowns = new TreeCrowns({ project: (x, z, h, out) => spline.project(x, z, h, out), heightAt: (s, l) => terrain.heightLocal(s, l), features });
chase.crowns = (x, y, z) => crowns.inside(x + origin.x, y + origin.y, z + origin.z);
chase.walls = {
  on: (p) => features.inWall(p.x + origin.x, p.z + origin.z, 0.1, p.y + origin.y) || built.hits(p.x + origin.x, p.z + origin.z, 0.2, p.y + origin.y),
  off: (p, radius, out) => features.wallPush(p.x + origin.x, p.z + origin.z, radius, p.y + origin.y, out),
};
/** The names of tricks stand on the mountain, and so do the points of a combo (?bankword=0: only the names). */
const trickWords = scoreHud ? new TrickWords(competition, { spline, terrain, features, crowns }, quality.name === 'desktop', phone ? 1.2 : 1, params.get('bankword') !== '0') : null;
if (trickWords) scene.add(trickWords.group);
const wordFrame = { on: false, physics, s: 0, l: 0, tunnel: false, origin: new THREE.Vector3(), camera, view: 0, night: 0 };
function applyView(): void {
  if (xr.active) return; // the XR rig owns the camera while in a session
  if (view === 'third') scene.add(camera);
  else {
    firstPersonParent.add(camera);
    camera.fov = firstPersonFov;
    camera.updateProjectionMatrix();
  }
  chase.reset();
}
function toggleView(): void {
  if (menu.open) return;
  view = view === 'third' ? 'first' : 'third';
  if (pointerLocked) aimLook();
  if (xr.active) { comfort.blink(); xr.rig.resetDrone(); }
  applyView();
}
/** The view button: C, Y on the pad, the view key on a phone. */
function pressView(): void {
  if (menu.open) return;
  if (viewAfterPress(view, scoreOn) !== view) toggleView();
  scoreOn = uiAfterPress(scoreOn);
  settings.set('scores', scoreOn); // remembered for the next visit
}
addEventListener('keydown', (e) => { if (e.code === 'KeyC' && !e.repeat) pressView(); });
const trailToe = new SnowRibbon();
const trailHeel = new SnowRibbon();
scene.add(trailToe.mesh, trailHeel.mesh);
// Tracks are now cut into the snow itself; the cyan ribbons stay available as an accent.
trailToe.mesh.visible = trailHeel.mesh.visible = false;
const telemetry = new Telemetry(renderer);
const comfort = new Comfort();
const overlay = new ComfortOverlay(camera);
addEventListener('keydown', (e) => { if (e.code === 'KeyV') comfort.settings.vignette = !comfort.settings.vignette; });

// --- VR: session, body input, calibration, safety ------------------------------------------
const xr = new XRMode(renderer, camera, rig.hud, quality, () => { sound.wake(); radio.wake(); source = xr.input; delete input.flip; delete input.spin; beginSitting(); }, () => {
  source = flatSource;
  setCalm(false);
  sound.volume = settings.now.sound;
  if (useMenu) { flow.begin(false); openMenu(); } else beginSitting();
});
scene.add(xr.rig.dolly);
if (ownShade) xr.rig.body.castInto(ownShade);
carSave.bindHeadset(xr.manager.head);
/** Calm or full, chosen on the page or on the stop card in the headset; the first ride of all is one calm minute. */
const vrRide = new VrRidePolicy(browserStore(), params.get('vrride'));
const glide = new GlideCamera(), glideAt = new THREE.Vector3();
const glideGround = (x: number, z: number): number => terrain.sample(x, z, camGround).height;
/** Seconds ridden of the first calm minute. */
let minute = 0;
function setCalm(on: boolean): void {
  calmRide = xr.calm = on;
  xr.rig.glide = on ? glideAt : null;
  // Calm: the view turns slowly and late, never faster than a tenth of a full turn in two seconds.
  comfort.settings.yawSmoothing = on ? 1.6 : DEFAULT_COMFORT.yawSmoothing;
  comfort.settings.maxYawRate = on ? 0.3 : DEFAULT_COMFORT.maxYawRate;
  setAutoPop();
  glide.snap();
}
xr.onBegin = () => {
  setCalm(vrRide.ride === 'calm');
  minute = 0;
  if (wasXR) view = calmRide ? 'third' : 'first';
  flow.begin(false); // the start is built while the player gets settled
};
xr.onChoice = (what) => {
  if (what === 'leave') { void xr.manager.current?.end(); return; }
  if (what !== 'on') { vrRide.ride = what; xr.recalibrate(); return; }
  xr.resume();
  // On from a standstill: a view that starts at speed out of the dark is the worst jolt there is.
  const s = physics.state;
  if (!xr.riding || atHeli || runOver || flow.state !== 'run' || foot.active || s.crashed || s.holding || rescueHeld()) return;
  const y = s.position.y;
  getUpSpot(getUpWorld, riderS, riderL, 0, getUpGs, getUpAt, y);
  const h = spline.heading(getUpAt[0]!, getUpAt[1]!);
  spline.toWorldXZ(getUpAt[0]!, getUpAt[1]!, getUpXZ);
  physics.resetEdgeHold(getUpXZ[0]!, getUpXZ[1]!, Math.sin(h), -Math.cos(h), y);
  physics.state.time = rideTime;
  markStep();
  tricks.reset();
  trailToe.break();
  trailHeel.break();
  lastTrail.set(Infinity, 0, 0);
  comfort.reset(yawOf(Math.sin(h), -Math.cos(h)));
  glide.snap();
};
if (params.get('emulate')) {
  // Dev only: emulate a Quest 3 (Meta IWER) so the XR path can be exercised without a headset.
  const { XRDevice, metaQuest3 } = await import('iwer');
  const device = new XRDevice(metaQuest3);
  device.installRuntime({ forceInstall: true });
  (window as unknown as { __xrdevice: unknown }).__xrdevice = device;
}
const vrButton = await xr.manager.makeButton();
/** VR on a PC draws with shaders of its own (no PostFX there): they are made behind the menu, before anyone can enter. */
let vrShaders: (() => void) | null = null;
if (post && XRSessionManager.onPC && !vrButton.hidden) xr.manager.prepare(new Promise<void>((go) => { vrShaders = go; }).then(() => warmBehind(renderer, scene, camera)));
vrButton.prepend(rideButton(vrRide));
const menu = new GameMenu(room, settings, browserStore(), vrButton, competition);
if (!useMenu) { document.body.appendChild(vrButton); Object.assign(vrButton.style, { position: 'fixed', bottom: '20px', left: '20px', zIndex: '20' }); }

// --- Floating origin: render space = world - origin, re-centred every 1 km. ---------------
const origin = new THREE.Vector3();
const ORIGIN_RADIUS = 1000;

// --- Off the board: walking and snowballs (src/foot) -------------------------------------------
/** The snowmobiles that stand waiting on the mountain (src/sled); made with the rest of them below. */
let sledPark: SledPark | null = null;
const foot = new OnFoot({
  ground: rideGround, world: { ground: rideGround, obstacleAt: (x, z, r, at) => features.solidAt(x, z, r, at) ?? (sledPark?.hits(x, z, r) || built.hits(x, z, r, at) ? 'obstacle' : null) }, room, friendAt: friends.at, friendShown: (k) => friends.shown(k),
  splash: (at, size) => spray.land(at, size, 0.6), isDown: (code) => desktop.isDown(code),
  feel: (kind, at, k) => {
    if (kind === 'step') { trailMap.crater(at.x, at.z, 0.14, 0.3 + 0.2 * k, at.y); sound.playOneShot('landStomp', 0.05 + 0.05 * k, 1.7, 1400); return; }
    if (kind === 'splash') { trailMap.crater(at.x, at.z, 0.3, 0.5, at.y); sound.playOneShot('landStomp', 0.12 * k + 0.04, 1.5, 2200); return; }
    if (kind === 'hit') { sound.playOneShot('landStomp', 0.25 + 0.35 * k, 1.15, 3000); return; }
    // The throw: a whoosh, and the arm's effort in the hands.
    sound.playOneShot('takeoff', 0.18 + 0.22 * k, 1.35 + 0.2 * k, 4200);
    if (xr.active) xr.haptics.warn(renderer.xr.getSession(), 0.2 + 0.3 * k, 0.05); else padPlay.pulse(0.25 + 0.35 * k, 0, 0.06);
  },
  scored: (slot, how) => {
    // A hit: called out like a trick, marked on the crosshair, and felt; a headshot the loudest.
    const name = slot >= 0 ? room.friends[slot]?.name ?? 'Friend' : 'Snowman';
    hitCall.trick = how === 'head' ? `HEADSHOT ${name}!` : how === 'down' ? `${name} down!` : `Hit ${name}! One more`;
    hitCall.verdict = how === 'head' ? 'BONK' : how === 'down' ? 'DOWN' : 'HIT';
    hitCall.time = physics.state.time;
    tricks.onTrick?.(hitCall);
    crosshair.flash(how, name.toUpperCase());
    if (how === 'head') sound.playOneShot('landStomp', 0.6, 2.1, 5000);
    const k = how === 'hit' ? 0.6 : 1;
    if (xr.active) xr.haptics.warn(renderer.xr.getSession(), 0.7 * k, 0.12 * k); else padPlay.pulse(0.6 * k, 0.35 * k, 0.12 * k);
  },
  stung: () => {
    // One hit taken: a jolt, a stagger, and a warning.
    hitCall.trick = 'Hit! One more and you go down';
    hitCall.verdict = 'OUCH';
    hitCall.time = physics.state.time;
    tricks.onTrick?.(hitCall);
    sound.playOneShot('landStomp', 0.5, 0.9, 2600);
    if (xr.active) xr.haptics.warn(renderer.xr.getSession(), 0.8, 0.15); else padPlay.pulse(0.8, 0.6, 0.15);
  },
});
const lineOfDay = new LineOfDay(browserStore());
// The campaign (src/campaign): tracks that never change on the flanks of the mountain, alone or with the room.
const scoreBook = new LocalBook(browserStore());
const bigWords = (text: string, small = ''): void => { competition.call(text, small); if (text.length === 1 || text === 'Go!') sound.playOneShot('takeoff', text === 'Go!' ? 0.5 : 0.3, text === 'Go!' ? 1.6 : 1, 3200); };
const campaign = new Campaign(room, scoreBook, {
  say: bigWords,
  lift: () => backOnBoard(0, 8),
  restart: () => goingTo.then(() => { if (flow.restart() && xr.active) comfort.blink(); }),
  ride: () => goingTo.then(() => { if (menu.open) { menu.hide(); menu.onPlay?.(); } }),
  result: (card) => {
    if (!card) { if (!runOver) resultCard.hide(); return; }
    keepBest();
    if (!virtualDriverMode) resultCard.show({ ...card, over: card.name, note: [card.earned, card.next].filter(Boolean).join('\n') });
    if (xr.active) xr.showResult(`${card.name}  ·  ${card.title}`, [[card.main, card.stats].filter(Boolean).join('  ·  '), card.board.split('\n').slice(0, 3).join('\n'), card.earned].filter(Boolean).join('\n'));
  },
  counted: (track, value, seconds) => lineOfDay.finished(track, value, seconds),
  friendAt: (slot) => { const p = friends.at[slot]; return p ? spline.project(p.x, p.z, riderS, friendLoc)[0]! : 0; },
  place: () => (flow.state === 'run' ? { s: riderS, l: riderL } : null),
  flying: () => heliRide.active,
  more: () => carPoints(carSave.progress.data),
});
carSave.progress.trackPoints = () => scoreBook.points;
// What the levels bring: jackets, boards, snow trails (progress/Ladder). Chosen in the menu, worn in every view.
const wardrobe = new Wardrobe(browserStore(), () => campaign.rider);
wardrobe.allOpen = params.has('unlock');
const dress = new Dress(wardrobe, riderModel, rig.board, spray);
wardrobe.onChange = () => dress.update();
dress.update();
menu.setLooks(wardrobe, (kind) => { if (kind === 'trail') spray.land(renderPos, 7, 1); });
// Mini games by chance while friends ride the free mountain together (src/games).
const games = new RoomGames(room, campaign.party, tricks, bus, {
  say: bigWords, ride: () => campaign.hooks.ride(), prize: (won) => competition.prize(won), at: () => physics.state.position,
  tick: () => { sound.playOneShot('takeoff', 0.25, 1.3, 3200); if (xr.active) xr.haptics.warn(renderer.xr.getSession(), 0.35, 0.05); else padPlay.pulse(0.3, 0.2, 0.06); },
});
const gameRider: GameRider = { riding: false, under: false, grounded: true, rail: false, crashed: false };
const friendLoc = new Float64Array(2);
const startHint = new StartHint();
const gapWatch = new GapWatch(), wedged = new Wedged();
/** To a track's start and back: the mountain thread lays it out before the rider is there. */
/** The peak picked on the mountain map, until the rider stands on it. */
let headed: { s: number; l: number } | null = null;
const goingTo = new Arrival(() => { const at = campaign.bound ?? headed; return !at || !mountains[0] || mountains[0].there(at.s, at.l); });
campaign.allOpen = params.has('unlock');
const trackMarks = new TrackMarks(spline, features);
scene.add(trackMarks.group);
// The time of day, picked at the start before the drop (T, D-pad up, Y/B in the headset, the menu).
// In a room only the host picks; the hour goes to everyone. The day then runs on with the distance.
const timePick = new TimePicker();
let timeSentAt = 0;
{
  const snowballs = room.onData;
  room.onData = (f, d) => { if (!campaign.party.hear(f, d) && !games.hear(f, d) && !(f.minds && timePick.hear(d))) snowballs?.(f, d); };
}
const canPickTime = (): boolean => (room.state !== 'in' || room.host) && !campaign.track;
const pickTime = (by = 1): void => {
  if (!canPickTime() || runOver || flow.state !== 'hold' || !physics.state.holding) return;
  timePick.step(by);
  if (room.state === 'in') room.broadcast(timePick.message());
};
addEventListener('keydown', (e) => { if (e.code === 'KeyT' && !e.repeat) pickTime(); });
menu.onTime = pickTime;
menu.timeOfDay(timePick.name, '');
menu.onRestart = () => { flow.restart(); };
// Settings > Reset ghosts: every kept run and remembered track goes; scores and progress stay.
menu.onResetGhosts = () => {
  try { forgetAllRuns(localStorage); forgetAllTracks(localStorage); } catch { /* no storage: nothing kept */ }
  bestRun.forget();
  if (living?.memory) living.memory.lines = [];
  ghosts.show([], runStart.s, runStart.l);
  bestTrack.show(null);
  trailMap.clear();
};
// Settings > Export ghosts: every kept run as a file, the one being ridden included.
menu.onExportGhosts = () => { keepBest(); return exportRuns(); };
// Settings > Save code: medals, level and best runs, to take along to another device.
menu.setSave(new SaveDesk(browserStore(), deviceStorage(), { book: scoreBook, car: carSave.progress, scores: competition, runs: bestRun, looks: wardrobe, name: () => room.name, keep: keepBest }));

const crosshair = new Crosshair();
const lookDir = new THREE.Vector3(), lookPos = new THREE.Vector3();
const hitCall = { trick: '', verdict: 'HIT', points: 0, time: 0 };
scene.add(foot.mesh, foot.body, foot.arc, foot.snowmen.mesh, foot.snowmen.noses);
foot.onHit = (vx, vy, vz, head) => {
  const s = physics.state;
  if (s.crashed || runOver || menu.open || liftRide.active || flow.dreaming || rescueHeld() || (flow.state !== 'run' && flow.state !== 'hold')) return;
  if (driving()) {
    // Off the snowmobile, which rolls on without a rider.
    const p = s.position, n = sledRide!.nose, speed = physics.speed;
    offSled();
    physics.reset(p.x, p.z, n.x, n.z, speed);
    markStep();
  }
  if (foot.active) {
    // Down where you walked: the fall begins from the snow under your feet.
    const w = foot.walker;
    physics.reset(w.x, w.z, w.fz, -w.fx, 0, true, w.y);
    foot.end();
    markStep();
  }
  // Knocked over the way the ball flew.
  const m = Math.hypot(vx, vz) || 1;
  // A headshot lifts you off your feet: the comedy is in the flight.
  const shove = head ? 5.5 : 3;
  s.velocity.x += (vx / m) * shove; s.velocity.z += (vz / m) * shove; s.velocity.y += head ? 3 : 1;
  physics.knockDown('impact');
  tricks.bailText = head ? 'Headshot! Bonk' : 'Snowballed';
};
/** U, D-pad down, the boot key, a hand at the bindings: off the board when standing still, and on again anywhere. */
function toggleFoot(): void {
  const s = physics.state;
  if (foot.active) {
    const w = foot.walker, h = spline.heading(riderS, riderL);
    physics.resetEdgeHold(w.x, w.z, Math.sin(h), -Math.cos(h), w.y);
    physics.state.time = rideTime;
    foot.end();
    markStep();
    desktop.setDropIn(false);
    if (xr.active) comfort.blink();
    return;
  }
  if (s.crashed || s.rail || !s.grounded || physics.speed > 1.5 || runOver || flow.dreaming || rescueHeld() || saver.on || (flow.state !== 'run' && flow.state !== 'hold')) return;
  foot.unstrap(rig.board, riderModel.root, s.position, xr.active ? yawOf(travel.x, travel.z) : desktopGazeYaw);
  if (xr.active) comfort.blink();
}

// --- Run state ----------------------------------------------------------------------------
const loc = new Float64Array(2);
let riderS = 0;
const ownCut = { depth: 0, halfWidth: 0, bank: 0, sluff: 0 };
/** Everyone else's tracks in the snow: slot k ghost k, from FRIEND_TRACKS on the friends in the room. */
const FRIEND_TRACKS = GHOSTS, trackAt = new Float64Array(2);
const riderTracks = new RiderTracks((x, z) => {
  spline.project(x, z, riderS, trackAt);
  return POWDER[features.surfaceAt(trackAt[0]!, trackAt[1]!)] ?? 0;
}, origin, FRIEND_TRACKS + 7);
trailMap.carry(riderTracks);
// Each kicker's crew left its tracks round it: cut in with everyone's (they stay in the snow with them).
kickerView.mark = (x0, z0, x1, z1, w, d, h) => riderTracks.mark(x0, z0, x1, z1, w, d, h);
ghosts.tracks = riderTracks;
friends.tracks = riderTracks;
friends.firstTrack = FRIEND_TRACKS;
// Ripple trails on open water behind everyone who skims a pond (slot 0 you, then RiderTracks' riders). ?wake=0 turns it off.
const wakeAt = new Float64Array(2), wakeGs: GroundSample = { heightOnly: true, height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };
const wake = params.get('wake') === '0' ? null : new WaterWake((x, z) => {
  spline.project(x, z, riderS, wakeAt);
  return features.waterAt(wakeAt[0]!, wakeAt[1]!) > 0.5;
}, (x, z) => terrain.sample(x, z, wakeGs).height, quality.name === 'desktop' ? 192 : 96, FRIEND_TRACKS + 8);
if (wake) { scene.add(wake.mesh); riderTracks.wake = wake; }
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
  : new HeliScene(snowAt, (x, z) => spline.y(spline.project(x, z, riderS + 600, heliLoc)[0]!), ghosts, living ? living.puffs : null, quality.name === 'desktop');
if (heli) scene.add(heli.group);
/** Where it waits on the way down; stopping beside it opens the menu there. */
const heliStop = heli ? new HeliStop(carSave.roads, (s, l) => spline.open(s, l, 40), riseRound) : null;
/** The menu in the headset. */
const heliBoard = heli ? new HeliBoard() : null;
if (heliBoard) scene.add(heliBoard.mesh);
/** Stopped at the helicopter: the ride waits, whatever is chosen. */
let atHeli = false;
/** The pull-out it was last sent to. */
let heliLot: HeliStop['lot'] = null;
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
const liftRide = new LiftRide([...(chairLift ? [{ way: chairLift.way, chair: true }] : []), ...(gondola ? [{ way: gondola.way, chair: false }] : [])], !!touch);
const liftView: LiftView = { x: 0, y: 0, z: 0, night: 0, height: 1080, fov: 60 };
// Both lifts can be ridden: ropes and roof edges to grind (LiftRails), decks and roofs to stand on, all of it solid (Solids).
{
  const lifts: LiftRailSource[] = [];
  if (chairLift) lifts.push(chairLift.way);
  if (gondola) lifts.push(gondola.way);
  if (lifts.length > 0) features.setExtraRails(new LiftRails(features.extraRailProvider, lifts));
  const ways = rideGround.sources = [...(chairLift ? [chairLift.way] : []), ...(gondola ? [gondola.way] : [])];
  built.sources = [...ways, masts, trackMarks, ...(carSave.view ? [carSave.view] : [])];
}
// The tunnels: grind rails down their routes, beacons at the mouths, coloured lamps inside.
const tunnelRails = new TunnelRails(features.extraRailProvider, features.tunnels, spline, (s, l) => terrain.ask(s, l));
features.setExtraRails(tunnelRails);
// The best run's old track is drawn on the open snow: not where that run went through a tunnel under it.
bestTrack.under = (s, l, y) => !features.tunnels.onSystem(s, l, 2) ? false
  : terrain.ask(s, l) ? y + spline.y(s) < terrain.heightLocal(s, l) - 1 : null;
const tunnelProps = new TunnelProps(features.tunnels, tunnelRails, terrain, spline, quality.name === 'desktop');
if (mountains[0]) { const thread = mountains[0]; tunnelProps.laidOut = (s0, s1, l0, l1) => thread.laidOut(s0, s1, l0, l1); }
tunnelProps.drawn = (s, l) => terrainView.drawnAt(s, l);
scene.add(tunnelProps.group);
// The glacier's walls of ice and the canyon's of black rock (only the mountain with every face has them).
const iceView = world.shape ? new IceWallView({ walls: (k, b) => features.iceWalls(k, b), ready: (k, b) => !features.walled(features.bandCenter(b)) || features.sectionReady(k, b) }, terrain, spline,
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
const rememberRide = params.get('remember') === '1' || !(autopilotMode || virtualDriverMode);
const evTreeDump = { strength: 0 }, evLipBreak = { time: 0 };
let sluffBuzz = 0;
const livingDemo = params.get('livingdemo') === '1';
let livingDemoIn = 0;
/** Where this run began, so the result can show the distance ridden rather than the position on the mountain. */
let runStartS = 0;
let riderL = 0;
/** Mouse gaze target in world yaw coordinates (yawOf convention). */
let desktopGazeYaw = 0;
let pointerLocked = false;
let runOver = false;
let runOverAt = 0;
const prevPos = new THREE.Vector3();
// The board as of the previous physics step: the picture is drawn between two steps, so its heading,
// edge and depth in the snow have to be blended like its position, or it judders against the body.
const prevForward = new THREE.Vector3(0, 0, -1), drawnForward = new THREE.Vector3(0, 0, -1);
let prevEdge = 0, prevBuried = 0, prevFlip = 0, prevSkew = 0;
const attitude = new AirAttitude();
function markStep(): void {
  prevPos.copy(physics.state.position);
  prevForward.copy(physics.state.forward);
  prevEdge = physics.state.edgeAngle;
  prevFlip = physics.state.flipAngle;
  prevSkew = physics.skew;
  prevBuried = physics.sinkDistance;
}
const controlToe = new THREE.Vector3();
const gazeFrame: GazeFrame = { gazeYaw: 0, travelYaw: 0, boardYaw: 0, forwardSign: 1, slip: 0, lateralSpeed: 0, speed: 0 };
const gs: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };
// Tunnels (src/terrain/Tunnels): their walls and vault push the rider back into the tube (never a
// crash), and inside it gets dark, so the neon board and the headlamp come on by themselves.
let tunnelDark = 0;
/** Under a spur (in its tube): the chase camera stays down in the tube with the rider, not up on the spur. */
let riderInTunnel = false;
const tubeCam = new TubeCamera(features.tunnels, spline, terrain, origin);
const chaseGround = (x: number, z: number): number => tubeCam.ground(x, z, groundAt(x, z));

const resultCard = new ResultCard();
if (virtualDriverMode) {
  telemetry.el.hidden = true;
  rig.hud.showStats = false;
  rig.hud.mesh.visible = false;
  vrButton.hidden = true;
}

/** Put the rider at (s, lateral): rolling at `speed` down the fall line, or (speed < 0) standing in the heel-edge hold. */
function placeRider(atS: number, atL: number, speed: number): void {
  offSled();
  leaveLift();
  foot.end();
  const w = new Float64Array(2);
  spline.toWorldXZ(atS, atL, w);
  const h = spline.heading(atS, atL);
  desktopGazeYaw = yawOf(Math.sin(h), -Math.cos(h));
  if (speed >= 0) physics.reset(w[0]!, w[1]!, Math.sin(h), -Math.cos(h), speed);
  else physics.resetEdgeHold(w[0]!, w[1]!, Math.sin(h), -Math.cos(h));
  riderS = runStartS = atS;
  riderL = atL; // (the mountain is built round here before the first step of the ride)
  markStep();
  origin.set(Math.round(w[0]!), Math.round(physics.state.position.y), Math.round(w[1]!));
  terrainView.setOrigin(origin);
  farView?.setOrigin(origin);
  wholeView?.setOrigin(origin);
  railView.setOrigin(origin);
  kickerView.setOrigin(origin);
  tunnelProps.setOrigin(origin);
  iceView?.setOrigin(origin);
  comfort.reset(yawOf(Math.sin(h), -Math.cos(h)));
  glide.snap();
  trailToe.break();
  trailHeel.break();
  tricks.reset();
  chase.reset();
  lastTrail.set(Infinity, 0, 0);
  runOver = false;
  resultCard.hide();
  loop.restart();
}

// The sitting: an optional dream run on the wildest face, waking on the summit for the real one-life run.
const veil = new DreamVeil();
// Avalanche stage 1: the summit bulletin, the guided line choice and the debrief (?avy=0 turns it off).
const briefing = avalancheModes(params).briefing;
const avyDay = 0;
let zoneWas = -1;
/** Risk flags on the zones (created with the slope world below; the first sitting may run before it). */
let zoneRisk: ZoneRisk | null = null;
const avalanche = params.get('avy') === '1' || !(autopilotMode || virtualDriverMode || params.has('start') || params.has('lat') || params.get('avy') === '0');
const avyUi = new AvalancheUi();
const summit = new SummitDecision({
  toWorldXZ: (s, l, out) => spline.toWorldXZ(s, l, out),
  ground: terrain,
  zoneAt: (s, l) => freeZoneOf(features, Math.floor(s / features.sectionLength), features.bandOf(l)),
}, seed, avyUi);
scene.add(avyUi.group);
/** The committed line's start: drop in on the next physics step. */
let dropNext = false;
const summitPointer = { mouse: null as { x: number; y: number } | null, stickX: 0, pad: false, vr: false, commit: false, held: false };
let sittings = 0;
/** The helicopter you fly to your own start (src/heli). H, X at the start, or X in the left hand. */
const heliRide = new HeliRide({
  world: flightWorld(wholeTerrain ? [terrain, farTerrain, wholeTerrain] : [terrain, farTerrain], features, spline), scene, puffs: living ? living.puffs : null, desktop: quality.name === 'desktop', touch: !!touch, tiles: terrainView,
  friends: friends.at, here: (k) => !!room.friends[k] && friends.shown(k) > 0.1, audio: () => sound.out,
  spot: (k) => (k < 0 ? room.spot : room.friends[k]?.spot ?? -1),
  // One helicopter: the one from the menu, while you fly it.
  ...(heli ? { lend: () => heli.release().model, giveBack: () => heli.clear() } : {}),
});
friends.settle = () => heliRide.settle(rig.board.position, origin);
/** The snowmobiles: those waiting on the mountain, the one you drive, your friends' and the working ones (src/sled; ?sled=0 off). */
const sledWorld = mountainWorld(wholeTerrain ? [terrain, farTerrain, wholeTerrain] : [terrain, farTerrain], features, spline, !!world.shape, (x, z, r) => sledPark?.hits(x, z, r) ?? false);
if (params.get('sled') !== '0') sledPark = new SledPark(sledWorld, features, spline, seed);
const sledFleet = new SledFleet(quality.name === 'desktop'), sledTraffic = vehicles ? new SledTraffic(4, ghosts, quality.name === 'desktop') : null;
if (vehicles && sledTraffic) vehicles.sledOut = (i, x, y, z, turn, yaw, speed, dt, out) => sledTraffic.put(i, x, y, z, turn, yaw, speed, dt, out);
const sledRide = sledPark ? new SledRide({
  world: sledWorld, park: sledPark, fleet: sledFleet, traffic: sledTraffic, scene, puffs: living ? living.puffs : null, desktop: quality.name === 'desktop', touch: !!touch,
  friends: friends.at, here: (k) => !!room.friends[k] && friends.shown(k) > 0.1,
  mark: (x0, z0, x1, z1, w, d, h) => riderTracks.mark(x0, z0, x1, z1, w, d, h),
  bump: (k) => { if (xr.active) xr.haptics.warn(renderer.xr.getSession(), 0.3 + 0.6 * k, 0.12); else padPlay.pulse(0.3 + 0.6 * k, 0.2 + 0.4 * k, 0.12); },
}) : null;
/** The view to go back to after the drive, where on the mountain it began, and the key that is still held. */
let sledView = view, sledFromS = 0, sledHeld = true;
/** Off the helicopter: the snowmobiles stay where they are, though a new run begins. */
let sledsStay = false;
const sledAt = new THREE.Vector3();
/** Where the last flight ended: runs start there until the helicopter is taken again or a start is picked. */
let dropAt: { s: number; l: number } | null = null;
/** The view to go back to after the jump. */
let heliView = view;
const dropV = new THREE.Vector3(), dropP = new THREE.Vector3(), dropF = new THREE.Vector3(), dropXZ = { x: 0, z: 0 };
let heliHeld = true;
/** Off the helicopter, the hands still on its controls: a stick held to fly forward is no front flip. */
let flightHands = false;
const keyDown = (code: string): boolean => desktop.isDown(code);
const getUpWorld: GetUpWorld = { toWorldXZ: (s, l, out) => spline.toWorldXZ(s, l, out), obstacleAt: (x, z, r, at) => features.solidAt(x, z, r, at) ?? (sledPark?.hits(x, z, r) || built.hits(x, z, r, at) ? 'obstacle' : null), ground: terrain };
/** Does the rider stand or lie on something built, a deck or a roof? They get up there, not in the snow beside it. */
function onBuilt(): boolean {
  const p = physics.state.position;
  builtGs.probeY = p.y + 1;
  return p.y > terrain.sample(p.x, p.z, builtGs).height + 0.4 && rideGround.sample(p.x, p.z, builtGs).height > p.y - 0.6 && built.hits(p.x, p.z, 0);
}
const builtGs: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer', heightOnly: true };
/** Which way the rider was going when they fell, yaw. */
let fallYaw = 0;
/** The start spot last stood on (Room.spot). */
let placedSpot = 0;
const getUpAt = new Float64Array(3), getUpXZ = new Float64Array(2);
const getUpGs: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };
const flow = new RunFlow({
  startDream: () => {
    const spot = findDreamSpot(features, terrain);
    carSave.idle();
    sledPark?.clear();
    placeRider(spot.s, spot.l, spot.speed);
    veil.hint(dreamPolicy.canSkip ? 'Enter to wake up' : '');
  },
  // Riders start standing on the heel edge across the fall line; the attract-mode autopilot just rolls in.
  startSummit: () => {
    if (flow.dreamEnd) dreamPolicy.markSeen();
    veil.hint('');
    // In the headset too: stopped across the fall line, facing down it, until the rider steps into their stance.
    // The run starts on the peak picked at the car (the helicopter), else the home summit.
    // Tools (?start / ?lat, autopilot, virtual driver) start where they ask, with no car unless ?car.
    const placed = params.has('start') || params.has('lat');
    const told = placed || autopilotMode || virtualDriverMode, own = campaign.startPoint();
    // (the calm ride has its own gentle start, wherever the helicopter was left before)
    const at = campaign.track ? own! : calmRide && !told ? CALM_START : own ?? dropAt ?? (told ? { s: startS, l: startL } : carSave.startPoint());
    const run = campaign.track ? `track.${campaign.current}` : runsFrom(seed, !!world.shape, at);
    heliRide.end();
    leaveLift();
    runStart = at;
    keepBest(); // the run left behind, before its score is cleared
    runJumped = false;
    atHeli = false;
    heliStop?.begin();
    // (runs from before the mountain had every face come along where its snow is still the same)
    const shape = world.shape, earlier = shape && !campaign.track ? { key: runsFrom(seed, false, at), fits: (s: number, l: number) => shape.asBefore(s, l) } : null;
    const toBeat = bestRun.begin(run, earlier);
    living?.begin(run, earlier);
    bestTrack.show(toBeat[0] ?? null);
    trailMap.clear(); // fresh snow: no track of the last run lies ahead of anyone
    ghosts.show(toBeat, at.s, at.l);
    // In a room every rider has a start spot of their own, side by side across the hill.
    placedSpot = room.spot;
    if (at.s === SPAWN_S && at.l === SPAWN_L) markSummit(riderTracks, (s, l, out) => spline.toWorldXZ(s, l, out), at.s, at.l);
    offSled();
    if (campaign.track || calmRide) sledPark?.clear(); else if (!sledsStay) { sledRide?.forget(); sledPark?.begin(at.s, at.l); }
    placeRider(at.s, startSpot(getUpWorld, at.s, at.l, room.spot, getUpGs), autopilotMode || virtualDriverMode ? 6 : -1);
    if (flatSource instanceof Autopilot) { flatSource.line = campaign.track ? (s) => campaign.run!.middle(s) : null; flatSource.stylish = autoPop.cleanAir = campaign.track !== null; setAutoPop(); }
    trackMarks.show(campaign.track);
    timePick.own = campaign.track?.def.day ?? -1;
    if (weather) weather.own = campaign.track ? campaign.track.def.snow ?? 0 : -1;
    competition.over = campaign.track ? campaign : null;
    campaign.begin();
    easy = !campaign.track || vrRide.firstMinute;
    setAutoPop();
    if (campaign.track || ((placed || autopilotMode || virtualDriverMode) && !params.has('car')) || calmRide) carSave.idle(); else carSave.beginRun(at.s, at.l);
    // Always the same day on the mountain: every run from a peak meets the same snow and the same slides.
    if (avalanche) {
      const day = avyDay;
      zoneRisk?.setDay(makeSnowpack(seed, day));
      // The guided go/no-go briefing only with ?brief=1: freeride play just drops in.
      const p = physics.state.position;
      if (briefing) summit.begin(day, at.s, at.l, features.bandCenter(features.bandOf(at.l)), p.x, p.z);
    }
  },
  getUp: () => {
    // Flow without stops: back on the board swinging halfway into the fall line, so the rider slides straight back into the line.
    backOnBoard(wrapAngle(spline.heading(riderS, riderL) + fallYaw) * -INTO_LINE, getUpSpeed(physics.crash.speed));
    if (xr.active) dreamPolicy.markVrRunDone();
  },
  showResult: () => {
    if (xr.active) dreamPolicy.markVrRunDone(); // a calibrated VR run completed: the dream may now be offered there
    loop.endRun('bail');
  },
});
/** On the board and rolling where the rider is (or at `there`: s, l, angle), turned so far off the fall line. */
function backOnBoard(turn: number, speed: number, there: Float64Array | null = null): void {
  offSled();
  foot.end();
  let y = there ? Infinity : physics.state.position.y;
  const at = there ?? getUpAt;
  if (!there) { if (onBuilt()) { at[0] = riderS; at[1] = riderL; at[2] = turn; } else getUpSpot(getUpWorld, riderS, riderL, turn, getUpGs, getUpAt, y); }
  campaign.rescue(at);
  // (riding freely: out of a track's gorge one stands up behind it, as on the track itself)
  if (!campaign.track) { const on = behindGap(at[0]!, at[1]!, terrainHeight); if (on > at[0]!) { at[0] = on; y = Infinity; } }
  const h = spline.heading(at[0]!, at[1]!) + at[2]!;
  spline.toWorldXZ(at[0]!, at[1]!, getUpXZ);
  physics.getUp(getUpXZ[0]!, getUpXZ[1]!, Math.sin(h), -Math.cos(h), eased() ? Math.min(speed, 4) : speed, 1, y);
  markStep();
  tricks.bailText = null;
  desktopGazeYaw = yawOf(Math.sin(h), -Math.cos(h));
  trailToe.break();
  trailHeel.break();
  lastTrail.set(Infinity, 0, 0);
  // Headset: the view goes dark and opens again looking down the hill.
  if (xr.active) { comfort.reset(desktopGazeYaw); comfort.blink(); glide.snap(); }
}
/** Start (or, on entering or leaving VR, re-start) from the top: the dream only ever opens the first run of a visit. */
function beginSitting(): void {
  dropAt = null;
  flow.begin(dreamPolicy.shouldDream({
    override: dreamOverride(), tooling, vr: xr.active, firstRun: sittings++ === 0,
  }));
}

// Click the canvas to capture the mouse; Escape releases it. The first click also swings the board
// downhill from the standing start. Mouse motion sets gaze in world space, in both views.
const canvas = renderer.domElement;
/** Behind the rider nobody looks about: there the board follows the mouse almost at once. */
const EYES_FREE = desktop.gaze.freeLook, BEHIND_FREE = 0.09;
/**
 * The look starts where the picture points now: from the rider's own eyes that is desktopGazeYaw already. (Read back
 * from the last frame's rig.lookYaw it was wrong by a quarter turn when a track was picked in the middle of a ride:
 * the board already stood across the new start, the look was still the old ride's, and the rider set off sideways.)
 */
function aimLook(): void {
  if (view === 'first') return;
  const v = physics.state.velocity;
  desktopGazeYaw = v.lengthSq() > 0.25 ? yawOf(v.x, v.z) : fallYawAt(riderS, riderL);
}
canvas.addEventListener('click', () => {
  if (summit.active) summitPointer.commit = true;
  if (!xr.active && !pointerLocked && (view === 'first' || !summit.active)) canvas.requestPointerLock();
  // After a restart the mouse is still captured: the same click drops in again (not while walking: it throws).
  else if (pointerLocked && physics.state.holding && !foot.active) desktop.setDropIn(true);
});
document.addEventListener('pointerlockchange', () => {
  pointerLocked = document.pointerLockElement === canvas;
  if (pointerLocked) {
    if (!foot.active || view === 'first') aimLook();
    desktop.setDropIn(physics.state.holding);
  } else {
    desktop.setDropIn(false);
    desktop.setGaze(null);
    // Esc lets the mouse go: that calls the menu.
    callMenu();
  }
});
canvas.addEventListener('mousemove', (e) => {
  summitPointer.mouse = pointerLocked ? null : { x: (e.clientX / innerWidth) * 2 - 1, y: -(e.clientY / innerHeight) * 2 + 1 };
  summitPointer.pad = false;
  if (!pointerLocked || xr.active) return;
  desktopGazeYaw = wrapAngle(desktopGazeYaw - e.movementX * 0.0024 * settings.now.mouse);
  if (foot.active) foot.tilt(-e.movementY * 0.0018 * settings.now.mouse);
  else rig.lookPitch = Math.max(-0.25, Math.min(1.15, rig.lookPitch + e.movementY * 0.0018 * settings.now.mouse));
});

// A fall plays out until the body lies still, then the rider is quickly back on the board and the run goes on
// (the unbanked tricks are lost). Only an avalanche burial ends the run (slideEndsRun), in every mode.
// VR blinks over to the level drone view and watches the fall from there: no tumbling view.
bus.on('bail', () => {
  const v = physics.state.velocity, f = physics.state.forward;
  fallYaw = v.x * v.x + v.z * v.z > 1 ? yawOf(v.x, v.z) : yawOf(f.x, f.z);
  if (xr.active && !(calmRide && view === 'third')) { comfort.blink(); xr.rig.resetDrone(); } // (the calm view just glides to a stop)
});
bus.on('stumble', (e) => riderModel.stumble(e.strength));
bus.on('takeoff', (e) => {
  trailToe.break(); trailHeel.break(); trailMap.lift();
  // Off a lip at speed: a piece of it breaks away and falls with the rider.
  const st = physics.state;
  if (living?.reactions && e.fromLip && physics.speed > 6) {
    living.reactions.lip(st.position.x, st.position.y, st.position.z, st.velocity.x, st.velocity.z);
    evLipBreak.time = e.time;
    bus.emit('lipBreak', evLipBreak);
  }
});
// Out of a stunt: the board is hammered back on under the feet, and the snow lying on it flies.
bus.on('strapIn', (e) => { if (e.from !== 'Flamingo') { slammed = e.perfect ? 2 : 1; rig.thump(); } });
bus.on('rockTouch', (e) => {
  const st = physics.state;
  living?.reactions?.rock(st.position.x, st.position.y, st.position.z, st.velocity.x, st.velocity.z, e.strength);
});
bus.on('dropIn', () => riderModel.kick(0.5));
bus.on('edgeSave', () => riderModel.kick(0.35));
bus.on('land', (e) => {
  riderModel.land(e.impactSpeed);
  pendingLand = Math.max(pendingLand, 1 + e.impactSpeed);
  living?.reactions?.land(riderS, riderL, e.impactSpeed, physics.state.velocity.x, physics.state.velocity.z);
});
// The headset controllers feel what the pad feels (RideHaptics): no landing thump, one hit for a real fall.
bus.on('bail', () => { if (xr.active) xr.haptics.hit(renderer.xr.getSession()); });
bus.on('rockTouch', (e) => { if (xr.active) xr.haptics.warn(renderer.xr.getSession(), e.strength, 0.15); });
// Xbox pad on the flat screen: menu buttons and rumble (?rumble=0 turns the rumble off).
const padPlay = new GamepadPlay(desktop.pad, bus, physics);

// --- The helicopter: from the start up into the air, and down to wherever you want to ride (src/heli) ---
/** Not in the calm VR ride: flying is the strongest motion in the game. Nor off a track the room rides together. */
function canFly(): boolean { return !calmRide && !(campaign.track && room.count > 0) && (atHeli || flow.state === 'hold' && physics.state.holding) && !runOver && !summit.active && !foot.active && !liftRide.active && !saver.on; }
/** Aboard, standing on the snow beside the rider's start: it lifts off by itself, then it is yours. `target`: where the flight is meant to go (a track's start). */
function takeHeli(target: Target | null = null): void {
  if (heliRide.active || !canFly()) return;
  // From a track's start back to the mountain: it was left there to ride the track.
  campaign.fly();
  goingTo.frame(true);
  if (!flow.fly()) return;
  const p = physics.state.position;
  // The menu's hovers close by, is just climbing away, or the rider stopped at it: onto its skid, and it goes on from there.
  // (already far up and away: it is fetched, and lifts off beside the rider as ever)
  const lent = heli && (atHeli || heli.state === 'hover' || heli.state === 'leave') ? heli.release() : null, at = lent?.position;
  if (lent && at && Math.hypot(at.x - p.x, at.y - p.y, at.z - p.z) < 40) heliRide.board(at.x, at.y, at.z, wrapAngle(lent.yaw + Math.PI), lent.model.power, target);
  else heliRide.board(p.x, p.y, p.z, desktopGazeYaw, 0.35, target);
  atHeli = false;
  aboard();
}
function boardFriend(slot: number): void {
  if (heliRide.active && heliRide.guest) return;
  if (heliRide.active) heliRide.end();
  if (heliRide.boardFriend(slot) && flow.fly()) aboard(); else heliRide.end();
}
function aboard(): void {
  const s = physics.state;
  s.holding = s.grounded = s.crashed = false;
  s.rail = null;
  s.edgeAngle = 0;
  heliRide.step(0, s.position, s.velocity);
  s.forward.copy(heliRide.nose);
  markStep();
  trailToe.break(); trailHeel.break(); trailMap.lift();
  tricks.bailText = null;
  comfort.reset(yawOf(heliRide.nose.x, heliRide.nose.z));
  heliHeld = true;
  if (xr.active) { comfort.blink(); return; }
  // From outside, whatever the riding view is: you see where you fly. (C still changes it.)
  heliView = view;
  if (view !== 'third') { view = 'third'; applyView(); }
}
/** Off the skid: a fresh run begins in the air. */
function jumpOff(): void {
  const s = physics.state, down = heliRide.flight.downhillAt(s.position.x, s.position.z);
  dropP.copy(s.position); dropV.copy(s.velocity); dropF.copy(heliRide.nose);
  // R starts again from the snow below. (Let go high over woods or a wall: from the nearest open place.)
  const w = heliRide.flight.world, high = s.position.y - w.height(s.position.x, s.position.z) > JUMP_MOST;
  const at = high && findDrop(w, dropP.x, dropP.z, dropXZ) && w.ready(dropXZ.x, dropXZ.z) ? dropXZ : dropP;
  spline.project(at.x, at.z, riderS, loc);
  dropAt = { s: Math.max(0, loc[0]!), l: loc[1]! };
  const from = view;
  sledsStay = true;
  flow.begin(false);
  sledsStay = false;
  // The first ride from here is not the same line from the same start as the next ones: only those are kept.
  runJumped = true;
  // A push off the skid: out to the right, clear of its tip, and a little down the hill.
  dropV.x -= dropF.z * 2.4; dropV.z += dropF.x * 2.4;
  if (down === down) { dropV.x -= Math.sin(down) * 1.6; dropV.z -= Math.cos(down) * 1.6; }
  dropV.y += 0.6;
  physics.dropFrom(dropP, dropF, dropV);
  flightHands = !xr.active;
  markStep();
  desktop.setDropIn(false);
  desktopGazeYaw = yawOf(dropV.x, dropV.z);
  comfort.reset(desktopGazeYaw);
  if (xr.active) comfort.blink();
  else if (from === 'third' && heliView !== 'third') { view = heliView; applyView(); }
}
// --- Up again on the gondola or the chairlift (src/lifts/LiftRide) ---
const liftOff = new THREE.Vector4(), liftV = new THREE.Vector3(), liftF = new THREE.Vector3();
let liftFromS = 0, viewBeforeLift: 'first' | 'third' = 'third';
/** Free to be taken along: riding the mountain for yourself. (Not in the calm VR ride, whose view stays close to the snow.) */
function canLift(): boolean {
  return flow.state === 'run' && !runOver && !campaign.track && !calmRide && !menu.open && !saver.on && !foot.active && !heliRide.active && !driving() && !summit.active && slide.phase === 'none' && !rescueHeld()
    && !autopilotMode && !virtualDriverMode && !physics.state.crashed && !physics.state.rail && physics.state.grounded && !(xr.active && (!xr.riding || xr.stopped || xr.paused));
}
/** Set down somewhere else at once, behind a blink: nothing may follow from where the rider was. */
function liftBlink(yaw: number): void {
  markStep();
  trailToe.break(); trailHeel.break(); trailMap.lift();
  lastTrail.set(Infinity, 0, 0);
  tricks.bailText = null;
  chase.reset();
  desktopGazeYaw = yaw;
  comfort.reset(yaw);
  comfort.blink();
}
/** Once a frame, after the ride's own controls: the way on, and while aboard the two buttons. True while aboard (nothing else listens then). */
function updateLift(dt: number, raised: boolean): boolean {
  const s = physics.state;
  if (!liftRide.active) {
    if (!liftRide.offer(dt, canLift(), s.position, physics.speed, xr.active)) return false;
    // (a line with a ride up in it is no best run)
    keepBest();
    runJumped = true;
    liftFromS = riderS;
    viewBeforeLift = view;
    if (!xr.active && view !== 'third') { view = 'third'; applyView(); }
    placeOnLift();
    liftBlink(yawOf(liftRide.ahead.x, liftRide.ahead.z) - 0.62);
    return true;
  }
  if (xr.active) {
    xrButtonsWas = xr.manager.status.buttons;
    if (xr.stopped) { liftRide.input.reset(); return true; }
    liftRide.input.headset(renderer.xr.getSession(), 0, 0, raised);
  } else liftRide.input.flat(keyDown, 0);
  liftRide.tell(xr.active);
  if (liftRide.jumps) jumpOffLift();
  else if (desktop.isDown('KeyR') || padPlay.restart) flow.restart();
  return true;
}
function placeOnLift(): void {
  const s = physics.state;
  s.position.copy(liftRide.at);
  s.velocity.copy(liftRide.velocity);
  // The board lies across, toes ahead.
  s.forward.crossVectors(THREE.Object3D.DEFAULT_UP, liftRide.ahead).normalize();
  s.holding = s.grounded = s.crashed = false;
  s.rail = null;
  s.edgeAngle = 0;
  markStep();
}
/** Before the frame's rider is placed: along with the carrier, and off at the top. */
function carryLift(dt: number): void {
  if (flow.state !== 'run') { leaveLift(); return; }
  const waits = goingTo.waiting || menu.open && room.count === 0 || xr.active && (!xr.riding || xr.stopped || xr.paused);
  if (!liftRide.carry(waits ? 0 : dt)) { placeOnLift(); return; }
  liftRide.end(liftOff);
  // Rolling off onto the ramp.
  physics.getUp(liftOff.x, liftOff.y, liftOff.z, liftOff.w, 3.2);
  afterLift();
  liftBlink(yawOf(liftOff.z, liftOff.w));
}
/** Off a chair on its way: down the hill, clear of the rope. */
function jumpOffLift(): void {
  liftF.copy(liftRide.ahead).negate();
  liftV.copy(liftRide.velocity).multiplyScalar(0.3).addScaledVector(liftF, 4);
  liftV.x += liftRide.ahead.z * 2; liftV.z -= liftRide.ahead.x * 2;
  liftV.y = 0.4;
  liftRide.end();
  const time = physics.state.time;
  physics.dropFrom(physics.state.position, liftF, liftV);
  physics.state.time = time;
  flightHands = !xr.active;
  afterLift();
  liftBlink(yawOf(liftV.x, liftV.z));
}
/** Whatever ends the ride up: off it, wherever the rider is put next. */
function leaveLift(): void { if (liftRide.active) { liftRide.end(); afterLift(); } }
function afterLift(): void {
  const s = physics.state;
  spline.project(s.position.x, s.position.z, riderS, loc);
  // Ridden metres only: the way up does not count against them.
  runStartS += Math.max(0, loc[0]!) - liftFromS;
  if (!xr.active && viewBeforeLift !== 'third' && view === 'third') { view = viewBeforeLift; applyView(); }
}
// --- The snowmobile: on to one that stands waiting, over the mountain, and off it again (src/sled) ---
function driving(): boolean { return sledRide !== null && sledRide.active; }
/** Not in the calm VR ride (it is as strong a motion as flying) nor on a track, nor while a slide runs. */
function canDrive(): boolean {
  const s = physics.state;
  return !calmRide && !campaign.track && !atHeli && !runOver && !menu.open && !saver.on && !summit.active && !flow.dreaming && !heliRide.active && !liftRide.active && !rescueHeld()
    && (flow.state === 'run' || flow.state === 'hold') && (slide.phase === 'none' || slide.phase === 'armed') && (foot.active || (!s.crashed && !s.rail && s.grounded && physics.speed < 5));
}
/** The one within reach, or null. */
function sledNear(): ParkedSled | null {
  if (!sledRide || !canDrive()) return null;
  if (foot.active) return sledRide.near(foot.walker.x, renderPos.y + origin.y, foot.walker.z);
  const p = physics.state.position;
  return sledRide.near(p.x, p.y, p.z);
}
function takeSled(p: ParkedSled): void {
  if (!sledRide) return;
  const s = physics.state, time = s.time;
  tricks.bank();
  keepBest();
  runJumped = true; // (the way driven is no line to ride against)
  if (slide.phase === 'armed') slide.reset();
  if (!xr.active) sledRide.cut(camera, origin);
  sledRide.take(p, rig.board, riderModel.root, renderPos, origin, xr.active);
  foot.end();
  sledFromS = riderS;
  const n = sledRide.nose;
  physics.resetEdgeHold(p.at.x, p.at.z, n.x, n.z, p.at.y);
  s.time = time;
  s.holding = false;
  s.edgeAngle = 0;
  s.position.copy(sledRide.drive.position);
  s.forward.copy(n);
  markStep();
  desktop.setDropIn(false);
  trailToe.break(); trailHeel.break(); trailMap.lift();
  tricks.bailText = null;
  desktopGazeYaw = yawOf(n.x, n.z);
  comfort.reset(desktopGazeYaw);
  sledView = view;
  if (xr.active) comfort.blink();
  else if (view !== 'third') { view = 'third'; applyView(); }
}
/** Whatever ends it: the rider is off it, wherever they are put next. */
function offSled(): void {
  if (!sledRide?.active) return;
  if (!xr.active) sledRide.cut(camera, origin);
  sledRide.end(origin, xr.active);
  runStartS += riderS - sledFromS; // (ridden metres only)
  sledHeld = heliHeld = true;
  if (!xr.active && view === 'third' && sledView !== 'third') { view = sledView; applyView(); } else chase.reset();
}
/** Stopped and off: beside it on the board, on the edge, looking down the hill. */
function leaveSled(): void {
  const s = physics.state, time = s.time;
  sledRide!.offAt(sledAt);
  offSled();
  const h = spline.heading(riderS, riderL);
  physics.resetEdgeHold(sledAt.x, sledAt.z, Math.sin(h), -Math.cos(h), sledAt.y);
  s.time = time;
  markStep();
  desktop.setDropIn(false);
  desktopGazeYaw = yawOf(Math.sin(h), -Math.cos(h));
  comfort.reset(desktopGazeYaw);
  if (xr.active) comfort.blink();
}
/** Once a frame: the hands on the bar. True while driving (nothing else listens then). */
function updateSled(): boolean {
  if (!sledRide || heliRide.active) return false;
  const session = xr.active ? renderer.xr.getSession() : null, bare = xr.active && SledInput.bare(session);
  // H, X on the pad, a click of the left stick in the headset; with bare hands both down at the boots.
  const held = xr.active ? xr.riding && !xr.stopped && (xr.manager.status.buttons & FLY_BUTTON) !== 0 : desktop.isDown('KeyH') || (findPad()?.buttons[2]?.pressed ?? false);
  const fresh = held && !sledHeld;
  sledHeld = held;
  if (!sledRide.active) {
    const near = sledNear();
    sledOffer = near !== null;
    if (near) sledRide.input.device = bare ? 'barehands' : xr.active ? 'headset' : desktop.pad.engaged ? 'pad' : 'keys';
    if (!near || !(fresh || (bare && foot.takeToggle(frameDt, xr.input.body)))) return false;
    takeSled(near);
    heliHeld = true;
    xrButtonsWas = xr.manager.status.buttons;
    return true;
  }
  sledOffer = false;
  heliHeld = true;
  xrButtonsWas = xr.active ? xr.manager.status.buttons : 0;
  if (xr.stopped) { sledRide.input.release(); return true; }
  if (foot.takeToggle(frameDt, xr.active ? xr.input.body : null) || fresh) sledRide.askOff();
  const yaw = yawOf(sledRide.nose.x, sledRide.nose.z);
  if (xr.active) {
    camera.getWorldDirection(lookDir);
    sledRide.input.headset(session, wrapAngle(yawOf(lookDir.x, lookDir.z) - yaw), Math.asin(Math.max(-1, Math.min(1, lookDir.y))), sledRide.drive.speed);
  } else {
    // The caught mouse looks ahead of the nose, never far from it; the hands take the look along.
    sledRide.input.flat(keyDown, pointerLocked ? wrapAngle(desktopGazeYaw - yaw) : 0);
    if (!pointerLocked || sledRide.input.turned) desktopGazeYaw = yaw;
    else desktopGazeYaw = yaw + Math.max(-1.1, Math.min(1.1, wrapAngle(desktopGazeYaw - yaw)));
  }
  if (desktop.isDown('KeyR') || padPlay.restart) flow.restart();
  return true;
}
let sledOffer = false, frameDt = 0;

/** Nothing asked of the rider in the air. */
function letHang(i: typeof input): void {
  i.edge = i.foreAft = i.pop = i.windup = i.grab = i.compression = 0;
  if (i.flip !== undefined) i.flip = 0;
  if (i.spin !== undefined) i.spin = 0;
  if (i.style !== undefined) i.style = 0;
  if (i.feet !== undefined) i.feet = 0;
}
/** Once a frame: the hands on the controls. True while flying (nothing else listens then). */
function updateFlight(raised: boolean): boolean {
  if (!heliRide.active) {
    // H, X, or a click of the left stick in the headset (A and X stop everything there),
    // not before the countdown is over: its end begins the run anew. (A click during it is kept until then.)
    const held = xr.active ? xr.riding && !xr.stopped && (xr.manager.status.buttons & FLY_BUTTON) !== 0 : desktop.isDown('KeyH') || (findPad()?.buttons[2]?.pressed ?? false);
    const fresh = held && !heliHeld;
    heliHeld = held;
    const kept = xr.flySoon && xr.riding && !xr.stopped;
    if (fresh || kept && canFly()) { xr.flySoon = false; takeHeli(); }
    else if (kept && flow.state === 'run') xr.flySoon = false; // (off on the board before it could)
    heliRide.offer(!xr.active && !campaign.track && canFly() && !touch && !sledOffer && flow.time > 1.5 && flow.time < 9);
    return heliRide.active;
  }
  const yaw = yawOf(heliRide.nose.x, heliRide.nose.z);
  heliRide.flight.model.gentle = xr.active;
  // Everything stands still: what is pressed now answers the stop card, not the helicopter.
  if (xr.stopped) { heliRide.input.reset(); heliRide.flight.model.still(); xrButtonsWas = xr.manager.status.buttons; return true; }
  if (xr.active) {
    camera.getWorldDirection(lookDir);
    heliRide.input.headset(renderer.xr.getSession(), wrapAngle(yawOf(lookDir.x, lookDir.z) - yaw), Math.asin(Math.max(-1, Math.min(1, lookDir.y))), raised);
    xrButtonsWas = xr.manager.status.buttons;
    if (heliRide.blind) comfort.blink();
  } else {
    heliRide.input.flat((code) => desktop.isDown(code), pointerLocked ? wrapAngle(desktopGazeYaw - yaw) : 0);
    // The caught mouse looks ahead of the nose, never far from it; the hands take the look along.
    if (!pointerLocked || heliRide.input.turned) desktopGazeYaw = yaw;
    else desktopGazeYaw = yaw + Math.max(-1.2, Math.min(1.2, wrapAngle(desktopGazeYaw - yaw)));
    comfort.fade = heliRide.blind ? 1 : comfort.fade;
  }
  // R / Menu: back to where the last run began.
  if (desktop.isDown('KeyR') || padPlay.restart) flow.restart();
  return true;
}
padPlay.gain = Number(params.get('rumble') ?? settings.now.rumble);

const heliRider = { s: 0, l: 0, speed: 0, grounded: false, crashed: false };
let boardOpen = 0;
let wasHolding = false;
const holdDown = new THREE.Vector3(0, 0, -1);
const rideNormal = new THREE.Vector3(0, 1, 0), airUp = new THREE.Vector3(0, 1, 0), railUp = new THREE.Vector3(0, 1, 0);
const toeAxis = new THREE.Vector3();
const boardOpenQ = new THREE.Quaternion();
/** Headset drone view: metres behind the rider in a fall and while riding, and above the rider's head. */
const FALL_BACK = 4.5, RIDE_BACK = xr.rig.droneBack, RIDE_UP = xr.rig.droneUp;
/** The sound is turned down while everything stands still. */
let hushed = false;
/** World yaw of straight down the mountain at s. */
function fallYawAt(s: number, l: number): number { const h = spline.heading(s, l); return yawOf(Math.sin(h), -Math.cos(h)); }
/** Controller buttons down last frame (XRStatus.buttons). */
let xrButtonsWas = 0;
/** How far a get-up turns from the way the fall went toward the fall line (0 = keep it, 1 = straight down). */
const INTO_LINE = 0.55;
/** Speed back on the board, m/s: most of the speed the fall began at is kept, so the line rolls on instead of starting from a stand. */
function getUpSpeed(fallSpeed: number): number { return Math.max(8, Math.min(15, fallSpeed * 0.7)); }
const trackSample = { s: 0, l: 0, holding: false, grounded: false, onRail: false, crashed: false, score: 0 }, trackLoc = new Float64Array(2), pipeAir = new PipeAir(spline, terrain);
const flowSignals = { crashed: false, settled: false, lying: false, crashTime: 0, holding: false, fatal: false };
const loop = new GameLoop({
  // After a hitch at most 6 steps are caught up: 30 at once made the next frame late as well.
  // A phone catches up to 15. Where every frame is that slow the loop allows more by itself: the ride keeps real time on any device.
  maxFrameTime: phone ? 0.125 : 0.05,
  step: (dt) => {
    // VR: hold the run while calibrating or while safety has paused it.
    if (xr.active && (!xr.riding || xr.paused || xr.stopped)) return;
    if (goingTo.waiting) return;
    // Behind the menu the rider waits: standing always, riding only when alone (friends ride on, and so do you).
    if (atHeli || menu.open && !saver.on && (room.count === 0 || physics.state.holding)) return;
    markStep();
    if (liftRide.active) return;
    if (heliRide.active) {
      if (heliRide.step(dt, physics.state.position, physics.state.velocity)) jumpOff();
      else { physics.state.forward.copy(heliRide.nose); if (heliRide.blind) markStep(); }
      return;
    }
    if (driving()) {
      const st = physics.state;
      const off = sledRide!.step(dt, st.position, st.velocity);
      vehicles?.pushRider(sledRide!.drive.position, sledRide!.drive.velocity);
      meetBuildings(dt, sledRide!.drive, SLED);
      st.forward.copy(sledRide!.nose);
      st.time += dt; // (the ghosts ride on)
      riderInTunnel = sledWorld.inTunnel;
      if (!world.shape || !mountains[0] || mountains[0].failed) features.tunnels.warmAhead(riderS, riderL);
      flowSignals.crashed = flowSignals.settled = flowSignals.lying = flowSignals.holding = flowSignals.fatal = false;
      flow.update(dt, flowSignals);
      if (off) leaveSled();
      return;
    }
    sledRide?.roll(dt);
    // On foot in a rescue, or walking about: the board is off, the walker is moved per frame.
    if (rescueHeld() || foot.active) return;
    const fallen = physics.state.crashed;
    if (!fallen) {
      if (source === desktop && pointerLocked) {
        const st = physics.state;
        const direction = st.velocity.lengthSq() > 0.25 ? st.velocity : st.forward;
        const forwardSign = st.velocity.dot(st.forward) < 0 ? -1 : 1;
        physics.toeDirection(controlToe);
        gazeFrame.travelYaw = yawOf(direction.x, direction.z);
        desktop.gaze.freeLook = view === 'first' ? EYES_FREE : BEHIND_FREE;
        // Turning by key the look goes along; behind the rider also in the air, where nothing is steered.
        const along = desktop.keys.steering ? 4 : view === 'third' && !st.grounded && st.airTime > 0.2 ? 6 : 0;
        if (view === 'third' && st.holding) desktopGazeYaw = fallYawAt(riderS, riderL);
        else if (along > 0) desktopGazeYaw = wrapAngle(desktopGazeYaw + wrapAngle(gazeFrame.travelYaw - desktopGazeYaw) * (1 - Math.exp(-along * dt)));
        // A neck only turns so far from the board: the view stops there and the board is dragged round after it.
        if (!st.holding) {
          const off = wrapAngle(desktopGazeYaw - gazeFrame.travelYaw), lim = desktop.gaze.maxLook;
          if (Math.abs(off) > lim) desktopGazeYaw = wrapAngle(gazeFrame.travelYaw + Math.sign(off) * lim);
        }
        gazeFrame.gazeYaw = desktopGazeYaw;
        gazeFrame.boardYaw = yawOf(st.forward.x * forwardSign, st.forward.z * forwardSign);
        gazeFrame.forwardSign = forwardSign;
        gazeFrame.slip = st.grounded ? physics.lastSlip : 0;
        gazeFrame.lateralSpeed = st.velocity.dot(controlToe);
        gazeFrame.speed = physics.speed;
        desktop.setGaze(st.holding ? null : gazeFrame);
      } else desktop.setGaze(null);
      source.sample(dt, input);
      if (menu.open && !saver.on) input.edge = input.foreAft = input.pop = input.windup = input.grab = input.compression = 0;
      if (flightHands) {
        flightHands = !xr.active && !physics.state.grounded && heliRide.input.stillFlying(keyDown);
        if (flightHands) letHang(input);
      }
      // Headset start: stepping the lead foot forward into the riding stance drops in.
      if (xr.active && physics.state.holding) xr.holdInput(input);
      // Choosing a line: no drop-in until one is committed (a drop-in attempt is the commit).
      summit.gateInput(input);
      campaign.gate(input, physics.state.holding);
      if (dropNext && physics.state.holding) input.pop = 1;
      dropNext = false;
      if (autoPop.cleanAir) autoPop.apply(dt, physics.state, rideGround, input);
    }
    physics.step(input, dt);
    if (eased() && !physics.state.crashed) easySpeed(physics.state.velocity, vrRide.topSpeed, dt);
    // Sleds, the snowcat and the set-down heli are solid: put back outside, carried along if they move into you.
    if (!physics.state.crashed && !physics.state.rail) {
      if (!campaign.track) { vehicles?.pushRider(physics.state.position, physics.state.velocity); sledRide?.pushRider(physics.state.position, physics.state.velocity); }
      heli?.push(physics.state.position, physics.state.velocity);
    }
    riderInTunnel = tunnelWalls(features.tunnels, spline, terrainHeight, physics.solid, riderS);
    if (world.shape && !riderInTunnel) iceWallPush(features, spline, terrainHeight, physics.solid, riderS);
    if (!physics.state.rail) meetBuildings(dt, physics.solid, physics.state.crashed ? FALLEN : RIDER);
    // (on the mountain with every face its own thread lays them out, all of them)
    if (!world.shape || !mountains[0] || mountains[0].failed) features.tunnels.warmAhead(riderS, riderL);
    touchFriends(dt);
    if (!physics.state.holding) desktop.setDropIn(false);
    telemetry.step();
    // Frontside and backside go by which foot leads.
    TrickTracker.stance = xr.active && xr.input.stance.side !== 'regular' ? -1 : 1;
    if (!fallen) tricks.update(dt, physics.lastCarving, physics.butter);
    physics.bindings.charged = tricks.energy >= 1 || flowFree;
    if (campaign.track && (flow.state === 'hold' || flow.state === 'run' || flow.state === 'crash')) {
      const st = physics.state;
      trackSample.holding = st.holding; trackSample.grounded = st.grounded; trackSample.onRail = st.rail !== null; trackSample.crashed = fallen; trackSample.score = tricks.score;
      spline.project(st.position.x, st.position.z, riderS, trackLoc);
      trackSample.s = trackLoc[0]!; trackSample.l = trackLoc[1]!;
      // (a combo ridden over the finish line counts: there is no more snow to end it on)
      if (trackSample.s >= campaign.track.finish && !fallen && !campaign.done) { tricks.bank(); trackSample.score = tricks.score; }
      if (!st.grounded && !st.crashed) pipeAir.step(dt, campaign.track, trackSample.s, trackSample.l, st.position.y, st.velocity);
      campaign.scripted = (tooling && !params.has('count')) || saver.on; // (?count: the autopilot's runs count, for tests)
      campaign.step(dt, trackSample);
    }
    if (!campaign.track && flow.state === 'run' && gapWatch.step(dt, riderS, riderL, physics.state.grounded && !physics.state.rail && !fallen, terrainHeight)) backOnBoard(0, 8);
    // (in a tunnel there is a way on, and no roof to be put on)
    else if (!campaign.track && flow.state === 'run' && wedged.step(dt, riderS, riderL, physics.shoving && !fallen && !riderInTunnel) && wayOut(getUpWorld, riderS, riderL, getUpGs, getUpAt)) backOnBoard(getUpAt[2]!, 8, getUpAt);
    // Pulled in and stopped at the car: the run is saved (and ends without a fall).
    if (flow.state === 'run' && carSave.step(dt, riderS, riderL, physics.speed, physics.state.grounded, fallen)) loop.endRun('quit');
    // Stopped beside the waiting helicopter: the menu opens there.
    if (heliStop && !campaign.track && !calmRide && flow.state === 'run' && !menu.open && !saver.on && slide.phase === 'none') {
      heliRider.s = riderS; heliRider.l = riderL; heliRider.speed = physics.speed; heliRider.grounded = physics.state.grounded; heliRider.crashed = fallen;
      if (heliStop.update(dt, heliRider, carSave.active ? carSave.run.current?.road ?? null : null)) stopAtHeli();
    }
    // Dream -> summit -> run; after a fall, a short beat once the rider has come to rest, then the result.
    const k = physics.crash;
    flowSignals.crashed = fallen;
    flowSignals.settled = k.settled;
    flowSignals.lying = physics.state.grounded && k.slideSpeed < 1;
    flowSignals.crashTime = k.time;
    flowSignals.holding = physics.state.holding;
    flowSignals.fatal = slideEndsRun(slide.phase) || virtualDriverMode;
    // Caught in a slide: the run waits for the swim (on top, ride on; buried, the fall plays out).
    if (!slide.swimming) flow.update(dt, flowSignals);
  },
  render: (a) => renderFrame(a),
  onRunEnd: () => {
    runOver = true;
    keepBest();
    runOverAt = performance.now();
    if (carSave.runEnded(xr.active)) {
      // Saved at the car: its own card (marks, level, heli peaks) replaces the result line.
      if (xr.active) { comfort.resume(); xr.showResult('Run saved', 'Look at a peak, raise a hand to fly'); }
      return;
    }
    competition.update(room, 1);
    const ended = { title: tricks.bailText ?? 'Run over', stats: `${points(distanceRidden(riderS, runStartS))} m  ·  ${points(tricks.score)} points`, board: competition.summary(), note: avyDebrief() };
    if (!virtualDriverMode) resultCard.show(ended);
    // In the headset the page can't be seen: the card floats in front of the rider and the view comes back.
    if (xr.active) { comfort.resume(); xr.showResult(ended.title, [ended.stats, ended.board, ended.note].filter(Boolean).join('\n')); }
    trailToe.break();
    trailHeel.break();
  },
});

// --- Per-frame (render) ----------------------------------------------------------------------
const renderPos = new THREE.Vector3();
const travel = new THREE.Vector3();
const side = new THREE.Vector3();
const trailP = new THREE.Vector3();
const focus = new THREE.Vector3();
let lastTrail = new THREE.Vector3(Infinity, 0, 0);
let lastNow = performance.now(), frameNow = lastNow;

function renderFrame(alpha: number): void {
  const now = performance.now();
  // The displayed frame's own clock, the one the physics runs by. The wall clock also counts how late in its
  // frame the code got going, which made everything following the rider tremble by a centimetre or two.
  const dt = Math.min(0.1, Math.max(0, frameNow - lastNow) / 1000);
  lastNow = frameNow;
  frameDt = dt;
  const s = physics.state;
  if (liftRide.active) carryLift(dt);

  spline.project(s.position.x, s.position.z, riderS, loc);
  riderS = Math.max(0, loc[0]!);
  riderL = loc[1]!;
  const underWay = !runOver && (flow.state === 'run' || flow.state === 'crash');
  const rideDt = Math.max(0, s.time - rideTime);
  rideTime = s.time;
  if (underWay) {
    rideSample.s = riderS;
    rideSample.l = riderL;
    rideSample.down = s.grounded && !s.rail && !s.crashed;
    rideSample.crashed = s.crashed;
    rideSample.time = s.time;
    rideSample.y = s.position.y + physics.sinkDistance - spline.y(riderS);
    rideSample.yaw = Math.atan2(s.forward.x, -s.forward.z);
    rideSample.flip = s.flipAngle;
    rideSample.edge = s.edgeAngle;
    rideSample.grab = s.grabKind ? GRAB_KINDS.indexOf(s.grabKind) + 1 : 0;
    rideSample.rail = s.rail ? (s.rail.style === 'boardslide' ? 2 : 1) : 0;
    if (!runJumped) bestRun.record(rideSample);
  }
  // The best line lies behind the best ghost as it rides it, and nowhere without one (in a room, or a line kept untimed).
  bestTrack.update(riderS, room.count === 0 ? ghosts.lineEnd() : -Infinity);
  // Well behind what anything still asks about (an avalanche's crown, zones just ridden through): a
  // chunk dropped too early is generated again on every frame that samples it.
  terrain.evictBefore(riderS - 640, riderL, 2400);
  farTerrain.evictBefore(riderS - 640, riderL, 3200);

  // Floating origin re-centre.
  if (Math.abs(s.position.x - origin.x) > ORIGIN_RADIUS || Math.abs(s.position.z - origin.z) > ORIGIN_RADIUS ||
      Math.abs(s.position.y - origin.y) > ORIGIN_RADIUS) {
    const nx = Math.round(s.position.x), ny = Math.round(s.position.y), nz = Math.round(s.position.z);
    trailToe.shift(nx - origin.x, ny - origin.y, nz - origin.z);
    trailHeel.shift(nx - origin.x, ny - origin.y, nz - origin.z);
    spray.shift(nx - origin.x, ny - origin.y, nz - origin.z);
    grindFx.shift(nx - origin.x, ny - origin.y, nz - origin.z);
    chase.shift(nx - origin.x, ny - origin.y, nz - origin.z);
    trailMap.shift(nx - origin.x, nz - origin.z, ny - origin.y);
    lastTrail.x -= nx - origin.x; lastTrail.y -= ny - origin.y; lastTrail.z -= nz - origin.z;
    origin.set(nx, ny, nz);
    terrainView.setOrigin(origin);
    farView?.setOrigin(origin);
    wholeView?.setOrigin(origin);
    railView.setOrigin(origin);
    kickerView.setOrigin(origin);
    tunnelProps.setOrigin(origin);
    iceView?.setOrigin(origin);
  }
  ghosts.update(dt, underWay ? rideDt : 0, riderS, origin, room.count === 0 && (underWay || (flow.state === 'hold' && !runOver)), underWay);
  resort.stream(features, spline, terrain, riderS, riderL, origin);
  for (let i = 0; i < mountains.length; i++) mountains[i]!.follow(riderS, riderL);
  terrain.prefetch(riderS, riderL);
  terrainView.update(riderS, riderL);
  farView?.update(riderS, riderL);
  wholeView?.update(riderS, riderL);
  if (wholeTerrain?.source) wholeTerrain.prefetchRound(riderS, riderL); // (what the helicopter flies by where nothing finer is made)
  railView.aloft = heliRide.active;
  railView.update(riderS, riderL);
  kickerView.update(riderS, riderL);
  tunnelProps.update(riderS, riderL);
  iceView?.update(riderS, riderL);
  carSave.frame(dt, riderS, riderL, origin, xr.active);

  renderPos.lerpVectors(prevPos, s.position, alpha).sub(origin);
  const aloft = heliRide.active || liftRide.active, onSled = driving(), borne = aloft || onSled;
  gs.ifReady = glowGround.ifReady = camGround.ifReady = borne; // (it flies faster than the snow under it may be made: never wait for it)
  gs.probeY ??= s.position.y + 1.5;
  rideGround.sample(s.position.x, s.position.z, gs); // (a deck or a roof they ride on is no powder)
  // (not made yet: as high as the coarser rings have it, never an unknown that would end up in the haze or the camera)
  if (aloft && gs.height !== gs.height) { const h = heliRide.flight.world.height(s.position.x, s.position.z); gs.height = h === h ? h : s.position.y - 40; gs.normal.set(0, 1, 0); }
  if (onSled && gs.height !== gs.height) { gs.height = s.position.y; gs.normal.copy(sledRide!.drive.up); }
  if (borne) travel.copy(liftRide.active ? liftRide.ahead : aloft ? heliRide.nose : sledRide!.nose);
  else if (s.velocity.lengthSq() > 0.25) travel.copy(s.velocity).normalize();
  else if (!s.crashed) travel.copy(s.forward); // (a fallen board points anywhere: keep looking the way the fall went)
  // Powder surfing: physics rides the board deep inside the loose snow, which would draw it (and
  // the rider's shins) under the surface. The drawn board planes instead: at speed it floats up to
  // just under the surface, tail down, nose up over the powder. Standing still it settles in.
  const loose = s.grounded && !s.crashed ? POWDER[gs.surface] ?? 0 : 0;
  const buried = physics.sinkDistance;
  const planing = Math.min(1, Math.max(0, (physics.speed - 1) / 6));
  // From the rider's own eyes (headset, desktop first person) the board has to be seen, and so has
  // how deep the snow is: there the track is cut around the board itself (see the trail cut below)
  // and the board rides down in that trough, the snow standing shin high beside it. (Sunk into
  // uncut snow it was hidden but for the tip of the nose: "is the board so small?")
  const ownEyes = xr.active || view === 'first';
  // How deep it rides is the physics' own float now: up with speed and with the weight back, down
  // into it when slow, nose-heavy or thrown across in a slash (then back up like a cork).
  // It lies on the floor of its own track, light straight on and deep in a turn (ownCut, as cut a frame ago), or the snow
  // closes over it: seen from behind only the tail stuck out after a landing.
  const drawnSink = Math.min(buried, ownEyes ? Math.min(0.3 - 0.08 * planing, 0.03 + 0.8 * ownCut.depth) : Math.min(0.6 - 0.42 * planing + 0.3 * physics.slash, Math.max(0, 0.65 * ownCut.depth - 0.05)));
  // The nose lifts as it planes, further with the weight on the back foot.
  const backFoot = s.grounded ? Math.max(0, -input.foreAft * (s.velocity.dot(s.forward) < 0 ? -1 : 1)) : 0;
  const planeWant = buried > 0 ? (0.05 + 0.09 * loose) * planing + 0.12 * loose * backFoot * Math.min(1, physics.speed / 5) : 0;
  plane += (planeWant - plane) * Math.min(1, dt * (planeWant > plane ? 3 : 6));
  // (Own eyes: the view goes down with the board, so it settles in gently.)
  // (On a rail the board stands on the rail's top at once: eased out of the powder over half a
  // second it was drawn sunk through the rail for the first part of the grind.)
  drawnDepth += ((loose > 0.3 ? drawnSink : 0) - drawnDepth) * Math.min(1, dt * (s.rail ? 30 : ownEyes ? 3 : 8));
  // Back up to the surface by exactly what physics sank it, then down by the eased drawn depth: the
  // board leaves and meets the snow without a jump.
  // (A fall is drawn where the body lies.)
  lifted = s.crashed ? lifted * Math.max(0, 1 - dt * 8) : prevBuried + (buried - prevBuried) * alpha;
  renderPos.y += lifted - drawnDepth;
  // Driving: where they stand on the snowmobile. (Getting on and off they are eased over.)
  if (onSled) sledRide!.seat(alpha, origin, renderPos);
  sledRide?.hopping(dt, renderPos, origin);
  // Walking: everything that follows the rider follows the walker (the board is laid back where it was left, see park).
  if (foot.active) foot.place(renderPos, xr.active ? null : travel, origin);

  const firstPersonDesktop = !xr.active && view === 'first';
  if (firstPersonDesktop) {
    // Keep the mouse's world-space gaze fixed while the slope and board turn underneath it.
    rig.lookYaw = -wrapAngle(desktopGazeYaw - yawOf(travel.x, travel.z));
  }

  // Standing in the start hold the board lies across the hill; the rider (and the headset's view)
  // faces down the fall line, over the toes.
  if (s.holding) holdDown.crossVectors(s.forward, gs.normal).setY(0).normalize();
  const viewDir = s.holding && xr.active ? holdDown : travel;
  // The headset's view holds still through a fall, and goes dark just before the rider is up again.
  if (xr.active && s.crashed && flow.upIn < 0.5) comfort.endRun();
  const viewYaw = yawOf(viewDir.x, viewDir.z);
  if (!xr.stopped) comfort.update(dt, s.crashed ? comfort.yaw : calmRide ? glideYaw(fallYawAt(riderS, riderL), viewYaw) : viewYaw, physics.pace);
  // The whiteout between dream and summit: a page overlay on desktop, the comfort fade in the headset.
  if (xr.active) comfort.fade = Math.max(comfort.fade, flow.veil);
  else if (flow.dreaming) comfort.fade = 0; // waking is white, never the dark of a real fall
  veil.update(xr.active ? 0 : flow.veil, flow.state === 'dream' && !xr.active);
  overlay.update(comfort.vignette, Math.max(comfort.fade, xr.veil));
  // The legs soak the small stuff: the drawn board follows the snow's tilt a beat behind instead of
  // snapping to every ripple. It lies on the same eased slope the physics rides; in the air it only
  // turns over to meet the landing, spread over the time that is left, not to every shape passing far below.
  const riding = s.grounded && !s.rail && !s.holding;
  const flying = !s.grounded && !s.rail && !s.crashed && !borne;
  if (flying) {
    // A rider in the air stands up against gravity, not against the hill passing below: off a steep
    // face a spin turned about the slope's own normal looked tipped half over, like a cork nobody
    // threw. The body's axis comes upright over the first moments of the flight and leans back onto
    // the landing only as the snow comes up.
    const ttl = physics.timeToLand, k = Math.max(0, Math.min(1, 1 - (ttl - 0.12) / 0.45)), meet = 0.25 + 0.75 * k * k * (3 - 2 * k);
    airUp.set(gs.normal.x * meet, 1 - meet + gs.normal.y * meet, gs.normal.z * meet).normalize();
    rideNormal.lerp(airUp, Math.min(1, dt * Math.min(9, Math.max(3, 1.6 / Math.max(0.05, ttl))))).normalize();
  } else if (s.rail) {
    // On a rail the board stands on the rail, not on the snow under it: its base faces straight up
    // off the rail's own slope (no roll from the hill's side tilt) and it lies along or square across
    // the rail in that plane. (Turned about the world's vertical, a boardslide on a steep rail kept
    // the rail's pitch along the board, nose dipping through the rail; and the snow's tilt rolled it.)
    const d = s.rail.rail.dir;
    railUp.set(-d.x * d.y, 1 - d.y * d.y, -d.z * d.y).normalize();
    rideNormal.lerp(railUp, Math.min(1, dt * 28)).normalize();
  } else rideNormal.lerp(riding ? physics.rideNormal : gs.normal, Math.min(1, dt * (s.holding ? 60 : riding || s.rail ? 28 : Math.min(8, Math.max(0.7, 1.5 / Math.max(0.05, physics.timeToLand)))))).normalize();
  if (aloft) rideNormal.copy(liftRide.active ? liftRide.up : heliRide.lean()); else if (onSled) rideNormal.copy(sledRide!.up);
  drawnForward.lerpVectors(prevForward, s.forward, alpha).normalize();
  if (s.rail) {
    // Along the rail (d) or square across it (level, perpendicular), by its heading seen from above:
    // no part of the board dips into the rail.
    const d = s.rail.rail.dir, dh = Math.hypot(d.x, d.z) || 1;
    const along = (drawnForward.x * d.x + drawnForward.z * d.z) / dh, across = (drawnForward.x * d.z - drawnForward.z * d.x) / dh;
    drawnForward.set(along * d.x + across * d.z / dh, along * d.y, along * d.z - across * d.x / dh).normalize();
  }
  // A board that came down turned skids onto its line over a few tenths (drawn only, see physics.skew).
  if (prevSkew !== 0 || physics.skew !== 0) drawnForward.applyAxisAngle(rideNormal, prevSkew + (physics.skew - prevSkew) * alpha);
  // (The flip count starts again from nothing on the snow: between the last step in the air and the
  // first on the ground that is no turn at all, not a whole flip run backwards in one frame.)
  const flipStep = s.flipAngle - prevFlip;
  attitude.update(dt, flying, drawnForward, rideNormal, physics.takeoffForward, prevFlip + (flipStep - Math.round(flipStep / (2 * Math.PI)) * 2 * Math.PI) * alpha, physics.spinRate, physics.timeToLand);
  // How far the slope itself tips the rider toward the toes: on a steep face the drawn lean eases off.
  toeAxis.crossVectors(attitude.forward, rideNormal);
  const drawnEdge = s.rail ? 0 : easeLean((prevEdge + (s.edgeAngle - prevEdge) * alpha) * attitude.edge, -Math.atan2(toeAxis.y, Math.max(0.2, rideNormal.y)));
  rig.update(dt, renderPos, foot.active ? foot.nose : attitude.forward, rideNormal, travel, foot.active || onSled ? 0 : drawnEdge, onSled ? 0.1 : input.compression, onSled ? 0 : physics.chatter, !s.grounded && !s.rail, physics.speed);
  // First person: the rider faces down the line, so a board drawn along it lies under
  // them like a pair of skis. A snowboarder stands sideways: the drawn board (and the feet and
  // legs that follow its bindings) is turned diagonal under the body, lead foot ahead, a little
  // squarer to the line on the heel edge and a little more along it on the toe edge. The other
  // way round when the tail leads. Only the picture turns: the ride and the snow it marks do not.
  {
    // The same on the desktop's first-person view: one game, whichever way it is played.
    const open = view === 'first' && !s.crashed && !borne ? xr.input.tune.v.boardOpen * (Math.PI / 180) : 0;
    const lead = (xr.input.stance.side === 'regular' ? 1 : -1) * (s.velocity.dot(s.forward) < 0 ? -1 : 1);
    const edge = s.grounded ? Math.max(-1, Math.min(1, s.edgeAngle / physics.cfg.maxEdgeAngle)) : 0;
    // In the hold the board really is across the hill. Dropping in, physics swings it to 30 degrees
    // off the fall line at once: the drawn board starts from where it lay and turns in smoothly.
    const want = open > 0 && !s.holding ? lead * Math.max(0, open - edge * 0.2) : 0;
    if (wasHolding && !s.holding && open > 0) boardOpen = lead * (Math.PI / 3);
    wasHolding = s.holding;
    boardOpen += (want - boardOpen) * Math.min(1, dt * (s.holding ? 8 : 2.5 + 2.5 * Math.min(1, physics.speed / 8)));
    if (onSled) boardOpen = 0;
    if (Math.abs(boardOpen) > 1e-4) rig.board.quaternion.multiply(boardOpenQ.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, boardOpen));
  }
  // The rider's frame goes with the snowmobile, the board itself lies on its rack.
  if (onSled) { rig.board.position.copy(renderPos); rig.board.quaternion.copy(sledRide!.q).multiply(TO_RIDER); }
  sledRide?.turning(rig.board.quaternion);
  if (!s.crashed && !onSled) rig.applyFlip(attitude.flip, 0.9, attitude.axis);
  trickView.mode = parseTrickCam(params.get('trickcam')) ?? settings.now.trickCam;
  if (calmRide) trickView.mode = 'off'; // the calm ride never turns the view with a trick
  // In VR the body itself turns the view through spins (input.turn): only flips are added there.
  trickView.update(dt, flying && !s.crashed, s.spinAngle, s.crashed ? 0 : attitude.flip, attitude.axis, xr.active);
  if (!xr.active && view === 'first') rig.turnView(trickView);
  updateRoom(dt, frameNow);
  competition.update(room, dt);
  campaign.frame(dt, competition.comboText);
  gameRider.under = flow.state === 'run' || flow.state === 'crash';
  gameRider.riding = (gameRider.under || flow.state === 'hold') && !foot.active && !heliRide.active && !liftRide.active;
  gameRider.grounded = s.grounded; gameRider.rail = !!s.rail; gameRider.crashed = s.crashed;
  games.frame(dt, !campaign.track, gameRider);
  if (!campaign.track) competition.over = games.words;
  goingTo.frame();
  trackMarks.update(origin);
  if (scoreHud) {
    const on = scoreOn && !menu.open && !flow.dreaming;
    scoreHud.update(now / 1000, on && !xr.active, on && (xr.active || scoreQuads));
    wordFrame.on = scoreParam !== false && settings.now.words && !menu.open && !flow.dreaming; // (part of the mountain: in the clear view too)
    wordFrame.s = riderS; wordFrame.l = riderL; wordFrame.tunnel = riderInTunnel; wordFrame.origin.copy(origin);
    wordFrame.view = xr.active ? 0 : Math.tan((camera.fov * Math.PI) / 360) * camera.aspect;
    wordFrame.night = Math.max(day ? day.night : 0, tunnelDark);
  }
  // Powder: the tail stays down in the snow and the nose surfs up over the surface.
  swingCloth(dt, s.velocity.x, s.velocity.y, s.velocity.z); // hem and hood, in either view
  if (!onSled) rig.applyPress((view === 'third' ? riderModel.press : 0) - plane);
  // Grab tweak: the drawn board turns against the rider (boned legs, a method kicked up behind the back).
  if (view === 'third' && !onSled) riderModel.tweakBoard(rig.board);
  // A fall: the board goes wherever the tumbling body takes it. The view stays on the eased point
  // under the body, so it follows the fall without being thrown around by it.
  if (s.crashed) {
    rig.board.position.copy(renderPos).add(physics.ragdoll.boardPos).sub(s.position);
    rig.board.quaternion.copy(physics.ragdoll.boardQ);
  }
  // VR: hold both hands above the head (or press C) to switch views, with a comfort blink.
  if (xr.active && xr.rig.toggleRequested) {
    xr.rig.toggleRequested = false;
    view = view === 'third' ? 'first' : 'third';
    comfort.blink();
    xr.rig.resetDrone();
  }
  // VR starts in first person (body-tracked riding); desktop goes back to its own view afterwards.
  if (xr.active !== wasXR) {
    wasXR = xr.active;
    if (wasXR) { menu.hide(); framing.update(0, camera, 0, true); desktopView = view; view = calmRide || params.get('view') === 'third' ? 'third' : 'first'; }
    else { view = desktopView; applyView(); }
  }
  const third = view === 'third' || (xr.active && s.crashed);
  // Depth starts where the first thing can be: 5 cm before a player's own eyes, a hand's length before the camera behind
  // the rider. Five times as many depths are then left for the far mountains, whose ridges flickered through each other.
  const near = third && !xr.active && !(heli && heli.view > 0) ? 0.25 : 0.05;
  if (camera.near !== near && !params.has('orbit')) { camera.near = near; camera.updateProjectionMatrix(); }
  if (xr.active) {
    xr.rig.thirdPerson = third;
    // A fall is watched from further back, so the body is in view, and from above the slope behind it.
    xr.rig.droneBack = s.crashed ? FALL_BACK : RIDE_BACK;
    xr.rig.droneUp = s.crashed
      ? Math.max(RIDE_UP, groundAt(renderPos.x + Math.sin(comfort.yaw) * FALL_BACK, renderPos.z + Math.cos(comfort.yaw) * FALL_BACK) - renderPos.y)
      : RIDE_UP;
  }
  // First person shows the rider's own mittens, red sleeves, jacket and legs over the board.
  rig.pov.setVisible(firstPersonDesktop);
  riderModel.root.visible = third;
  // (seen from the helicopter, the rider has a body in either view)
  if (heli && heli.view > 0.15) { rig.pov.setVisible(false); riderModel.root.visible = true; }
  rodeP.copy(rig.board.position); rodeQ.copy(rig.board.quaternion);
  rig.grips = onSled ? sledRide!.grips : null;
  if (firstPersonDesktop) rig.updatePov(dt, travel, !s.grounded && !s.rail, input.grab, s.grabKind ?? '', physics.bindings);
  // Following behind, the camera flies through the snow the board has just thrown: thin it out near the lens and over the rider.
  spray.setChaseView(third ? renderPos : null);
  if (third) {
    riderPose.track = xr.active && !calmRide && !s.crashed && !onSled ? trackToBoard(xr.input.stance, xr.input.body, riderTrack) : null;
    poseFromInput(input, !s.grounded, riderPose, physics.speed, physics.wobble);
    riderPose.body = physics.body;
    riderPose.chatter = physics.chatter;
    riderPose.crash = s.crashed ? physics.crash : null;
    riderPose.rag = s.crashed ? physics.ragdoll : null;
    riderPose.grabKind = s.grabKind;
    // Super moves: which feet are out of their bindings, and the board up in the hands.
    feetOut[0] = physics.bindings.front; feetOut[1] = physics.bindings.back;
    riderPose.feetOut = feetOut;
    riderPose.boardOff = physics.bindings.board;
    riderPose.superLook = physics.bindings.look;
    riderPose.stunt = foot.active || aloft ? null : physics.bindings.stunt;
    if (physics.bindings.stunt.active) { feetOut[0] = feetOut[1] = riderPose.boardOff = riderPose.grab = riderPose.foreAft = riderPose.windup = 0; riderPose.grabKind = ''; }
    riderPose.holding = s.holding;
    riderPose.switchStance = s.switchStance;
    riderPose.sink = physics.sink;
    riderPose.edgeAngle = drawnEdge;
    riderPose.spinRate = physics.spinRate;
    riderPose.airStyle = physics.airStyle;
    riderPose.landIn = physics.timeToLand;
    if (foot.active) { riderPose.holding = false; riderPose.edgeAngle = riderPose.edge = riderPose.foreAft = riderPose.windup = riderPose.grab = 0; riderPose.sink = 0; riderPose.air = false; riderPose.speed = 0; riderPose.compression = 0; riderPose.body = null; riderPose.boardOff = 0; }
    riderPose.drive = onSled ? sledRide!.pose : null;
    if (onSled) riderPose.body = null;
    if (borne) { riderPose.holding = riderPose.air = false; riderPose.speed = 0; riderPose.compression = 0.12; riderPose.edgeAngle = riderPose.edge = riderPose.foreAft = riderPose.windup = riderPose.grab = 0; riderPose.sink = 0; }
    riderPose.sit = liftRide.active ? 1 : 0;
    riderPose.landYaw = Math.atan2(drawnForward.z * s.velocity.x - drawnForward.x * s.velocity.z, drawnForward.x * s.velocity.x + drawnForward.z * s.velocity.z);
    riderPose.flipAngle = attitude.flip;
    riderPose.rail = s.rail?.style ?? null;
    riderPose.railLean = s.rail?.lean ?? 0;
    // Boardslide travel along the toe axis (toe = forward x up): + = toe side leading.
    riderPose.railDir = s.rail ? Math.sign(s.velocity.z * s.forward.x - s.velocity.x * s.forward.z) : 0;
    riderPose.walk = foot.active ? foot.gait(dt) : null;
    riderModel.update(dt, riderPose);
    riderModel.stuntBoard(rig.board);
    riderModel.placeBoots(rig.board, bootsOf(rig.board));
    if (xr.active) xr.haptics.air(renderer.xr.getSession(), !s.grounded && !s.crashed && !s.rail, s.spinAngle);
  }
  if (third && !xr.active && liftRide.active) liftRide.follow(camera, pointerLocked ? desktopGazeYaw : NaN, origin, groundAt);
  else if (third && !xr.active && aloft) heliRide.follow(camera, dt, origin, groundAt);
  if (third && !xr.active && onSled) sledRide!.follow(camera, dt, origin, chaseGround, pointerLocked ? wrapAngle(desktopGazeYaw - yawOf(travel.x, travel.z)) : 0);
  if (third && !xr.active && !borne) {
    chase.flat = xr.active; // a headset keeps its horizon level and its height steady
    chase.gaze = pointerLocked && source === desktop && s.grounded && !s.holding && !s.crashed ? wrapAngle(desktopGazeYaw - yawOf(travel.x, travel.z)) : 0;
    tubeCam.at(riderS, riderL, renderPos.y, riderInTunnel);
    chase.noAirView = riderInTunnel || s.crashed || foot.active; chase.film = saver.on;
    chase.update(dt * loop.rate, camera, renderPos, // (in slow motion the camera slows with the ride)
      travel, physics.pace, chaseGround, !s.grounded && !s.rail,
      physics.jolt > 0 ? physics.joltStrength * Math.min(1, physics.jolt * 5) : 0, rockAt,
      // In the start hold the rider faces down the hill over the toe edge: the camera waits behind their back.
      s.holding && !foot.active ? physics.toeDirection(controlToe) : undefined,
      // A held grab swings the camera round to the side it shows best from: heel-edge grabs from behind the back.
      s.grabKind ? input.grab : 0, trickSide.crossVectors(s.forward, THREE.Object3D.DEFAULT_UP).multiplyScalar(HEEL_GRABS.has(s.grabKind) ? -1 : 1));
  }
  if (third && !xr.active && !foot.active && !aloft && (riderInTunnel || features.tunnels.overTube(riderS, riderL, 10))) tubeCam.keep(camera, renderPos, dt);
  if (third && !xr.active && !borne) { heliRide.handOver(camera, dt, origin); sledRide?.handOver(camera, dt, origin); }
  if (third && !xr.active && foot.active) foot.follow(camera, renderPos, dt, groundAt);
  {
    const slow = moment.open && !xr.active && room.count === 0 ? SLOW : 1;
    loop.rate += (slow - loop.rate) * Math.min(1, dt * (slow < 1 ? 14 : 9));
    if (slow === 1 && loop.rate > 0.98) loop.rate = 1;
    const eye = xr.active ? xr.manager.head : camera;
    eye.updateMatrixWorld();
    rig.board.getWorldPosition(cueAt);
    momentCue.update(dt, xr.active ? 'xr' : touch ? 'touch' : desktop.pad.engaged ? 'pad' : 'keys', camera, eye, cueAt);
    if (touch) { touch.spotX = momentCue.x * innerWidth; touch.spotY = momentCue.y * innerHeight; }
  }
  lookThrough(third && !xr.active && !aloft && chase.cfg.throughTrees ? camera.position : null, renderPos);
  trickWords?.update(dt, wordFrame); // (with the camera in its place)
  updateHeli(dt);
  if (calmRide && !xr.stopped) {
    glide.update(dt, renderPos.x + origin.x, renderPos.z + origin.z, s.velocity.x, s.velocity.z, comfort.yaw, xr.input.stance.headHeight, glideGround);
    glideAt.set(glide.x - origin.x, glide.y - origin.y, glide.z - origin.z);
    if (vrRide.firstMinute && xr.riding && !xr.paused && !s.holding && physics.speed > 1 && (minute += dt) > FIRST_SECONDS) { vrRide.minuteDone(); xr.stop('minute'); }
  }
  if (xr.active && xr.stopped !== hushed) { hushed = xr.stopped; sound.volume = settings.now.sound * (hushed ? 0.12 : 1); }
  if (xr.active) xr.rig.update(renderPos, comfort.yaw, xr.input.stance, xr.input.body, dt, rig.bindings(view === 'first' && trickView.turning));
  if (xr.active && view === 'first' && !foot.active) rig.stuntInHands(dt, physics.bindings.stunt, xr.rig.body);
  // VR flips: the whole player space turns over about the rider's hips, with the board.
  if (xr.active && view === 'first' && trickView.turning) {
    const d = xr.rig.dolly;
    d.position.sub(rig.overAt).applyQuaternion(trickView.q).add(rig.overAt);
    d.quaternion.premultiply(trickView.q);
  }
  xr.holding = s.holding && !s.crashed && !runOver && !campaign.done; // (stopped below a track's finish is no new start)
  hudData.edgeDeg = (s.edgeAngle * 180) / Math.PI;
  hudData.speedKmh = physics.pace * 3.6;
  hudData.flow = tricks.flow;
  hudData.carving = physics.lastCarving;
  // A clean screen while riding: trick, air and points callouts only show with ?debug (scoring still runs).
  const callout = debugCallouts ? tricks.last : null;
  hudData.trick = callout ? callout.trick : undefined;
  hudData.verdict = callout ? callout.verdict : undefined;
  hudData.points = callout ? callout.points : undefined;
  hudData.calloutAge = callout ? s.time - callout.time : undefined;
  rig.hud.update(dt, hudData);

  // Twin carve trails from the two edges, glowing brighter on a clean carve.
  if (s.grounded && !onSled && !runOver && !s.crashed && renderPos.distanceToSquared(lastTrail) > 0.09) {
    side.crossVectors(s.forward, gs.normal).normalize();
    const glow = physics.lastCarving ? 0.6 + Math.min(0.4, Math.abs(s.edgeAngle)) : 0.25;
    trailP.copy(renderPos).addScaledVector(gs.normal, 0.06);
    trailToe.push(trailP.addScaledVector(side, 0.16), side, glow, now / 1000);
    trailP.addScaledVector(side, -0.32);
    trailHeel.push(trailP, side, glow, now / 1000);
    lastTrail.copy(renderPos);
  }
  // Snow spray: a sheet off the edge while carving, a puff on landing.
  if (s.crashed && s.grounded && physics.crash.slideSpeed > 1) {
    // The fall: a body ploughing through the snow throws up a cloud until it stops.
    side.crossVectors(s.forward, gs.normal).normalize();
    spray.plow(renderPos, travel, side, physics.crash.slideSpeed * 1.5, 0.8, dt, 1);
    if (physics.crash.time < 0.1) {
      spray.land(renderPos, 2 + physics.crash.speed * 0.5, POWDER[gs.surface] ?? 0);
      trailMap.crater(renderPos.x, renderPos.z, 0.8, 0.9, renderPos.y);
    }
  } else if (s.grounded && !onSled && !runOver && !s.holding && !foot.active) {
    const speed = s.velocity.length();
    const edge = Math.abs(s.edgeAngle);
    const skid = Math.abs(Math.sin(physics.lastSlip));
    // (A slash in deep snow throws its wall of snow whatever the speed.)
    const strength = Math.max(Math.min(1, Math.max(Math.max(0, edge - 0.14) * 1.6, skid * 1.15)) * Math.min(1, speed / 11), speed > 1 ? physics.slash : 0);
    if (strength > 0.02) {
      const spraySign = Math.abs(s.edgeAngle) > 0.06 ? -Math.sign(s.edgeAngle) : 1;
      side.crossVectors(s.forward, gs.normal).normalize().multiplyScalar(spraySign);
      spray.carve(renderPos, side, s.forward, speed, strength, dt, POWDER[gs.surface] ?? 0, skid);
      // Face shot: once per slash, as it bites.
      if (physics.slash > 0.6 && slashReady && (POWDER[gs.surface] ?? 0) > 0.3) {
        slashReady = false;
        spray.faceShot(renderPos, s.velocity, side, physics.slash);
      }
    }
    const deep = POWDER[gs.surface] ?? 0;
    if (deep > 0.3 && speed > 2) {
      side.crossVectors(s.forward, gs.normal).normalize();
      spray.plow(renderPos, s.forward, side, speed, deep, dt);
      // Bow wave: powder peeling off both sides of the planing nose.
      trailP.copy(renderPos).addScaledVector(s.forward, 0.62);
      trailP.y += drawnSink + 0.04;
      spray.bow(trailP, s.forward, side, speed, deep * Math.min(1, plane / 0.1), dt, physics.slash);
    }
    if (pendingLand > 0) {
      spray.land(renderPos, pendingLand, deep > 0.3 ? deep : 0);
      // A landing punches a bowl into loose snow, wider and deeper the harder it hits.
      if (deep > 0.3) trailMap.crater(renderPos.x, renderPos.z, 0.5 + Math.min(0.5, pendingLand * 0.05), Math.min(1, 0.4 + pendingLand * 0.06), renderPos.y);
    }
  }
  if (physics.slash < 0.4) slashReady = true;
  // Standing (at the start, or up again after a fall) the board throws nothing, and the cloud the
  // ride or the fall left in the air is gone: it hung in front of a rider standing still.
  if (s.holding && !sprayHeld) spray.clear();
  sprayHeld = s.holding;
  if (!s.crashed) snowOn(dt, POWDER[gs.surface] ?? 0, physics.speed, !s.grounded, pendingLand);
  pendingLand = 0;
  if (wake) {
    if (s.grounded && !foot.active) wake.feed(0, s.position.x, s.position.z, s.forward.x, s.forward.z); else wake.lift(0);
    wake.update(dt, origin);
  }
  if (slammed > 0) { spray.land(trailP.copy(renderPos), slammed > 1 ? 15 : 9, slammed > 1 ? 1 : 0.7); slammed = 0; if (s.rail) grindFx.burst(renderPos, s.rail.rail.dir, s.rail.speed, s.rail.rail.surface); }
  spray.update(dt, gs.normal, s.velocity);
  // Sliding a rail: sparks off steel, snow and bark dust off wood, from under the board.
  if (s.rail) grindFx.grind(renderPos, s.rail.rail.dir, s.rail.speed, s.rail.rail.surface, s.rail.style === 'boardslide' || Math.abs(s.rail.touch) > 0.3 ? 1 : 0.3, dt);
  grindFx.update(dt);
  vehicles?.setNight(day ? day.night : 0);
  {
    // How dark it is round the rider: deep in a tunnel, as dark as night (eased, so no flicker).
    tunnelDark += ((aloft ? 0 : features.tunnels.darkAt(riderS, riderL, s.position.y + 1, terrain.heightLocal(riderS, riderL))) - tunnelDark) * Math.min(1, dt * 4);
    camGround.probeY = glowGround.probeY = gs.probeY = s.position.y + 1.5;
  }
  const dark = Math.max(day ? day.night : 0, tunnelDark);
  // Flow is energy: every clean trick lights the board and the jacket a little more, full it breathes, a fall puts it out.
  const energy = flowFree ? 1 : tricks.energy, lit = energy * energy * (3 - 2 * energy);
  if (energy === 1 && flowShown < 0.97 && !flowFull) { flowFull = true; flowFlare = 1; } else if (energy < 0.9) flowFull = false;
  flowFlare = Math.max(0, flowFlare - dt / 0.8);
  flowShown += (lit - flowShown) * Math.min(1, dt * (lit < flowShown ? 6 : 2.5));
  const flowNow = flowShown * (1 + (flowFull ? 0.12 * Math.sin(now * 0.0045) : 0)) + flowFlare * 0.6;
  setBoardGlow(menu.dressing ? 1 : dark, flowNow); // (chosen by its glow, whatever the hour)
  FLOW_GLOW.value = flowNow;
  if (onSled) groundGlow.visible = false; // (the board lies on the rack)
  if (groundGlow.visible) {
    rig.board.getWorldPosition(glowAt);
    glowNose.set(0, 0, -1).transformDirection(rig.board.matrixWorld);
    terrain.sample(glowAt.x + origin.x, glowAt.z + origin.z, glowGround);
    placeGroundGlow(groundGlow, glowAt, glowNose, glowGround.height - origin.y, glowGround.normal);
  }
  if (view === 'third') riderModel.getEyePose(lampAt, lampQ);
  else { const eye = xr.active ? xr.manager.head : camera; eye.getWorldPosition(lampAt); eye.getWorldQuaternion(lampQ); }
  headlamp.update(lampAt, lampQ, view === 'third' ? 1 : -1, dark);
  // (none on a track: it is the same every ride, and a sled across a jump would not be fair)
  if (vehicles) vehicles.group.visible = !campaign.track;
  if (!campaign.track && !calmRide) sledPark?.update(riderS, riderL, s.position.x, s.position.z);
  if (!campaign.track) vehicles?.frame(dt, riderS, riderL, origin, performance.now() * 0.001,
    !s.grounded && !s.crashed && !s.rail, Math.hypot(s.velocity.x, s.velocity.z));
  liftView.x = s.position.x; liftView.y = s.position.y; liftView.z = s.position.z; liftView.night = day ? day.night : 0;
  liftView.height = renderer.getContext().drawingBufferHeight; liftView.fov = camera.fov;
  turnWheels(dt, liftView.night);
  if (room.count > 0) liftRide.showFriends(friends.at, (k) => room.friends[k] !== null && friends.shown(k) >= 0.5);
  chairLift?.frame(dt, riderS, riderL, origin, liftView);
  gondola?.frame(dt, riderS, riderL, origin, liftView);
  camera.getWorldPosition(auroraAt);
  if (aurora && day) aurora.frame(now * 0.001, day.night, auroraAt);
  if (moments) {
    moments.setView(renderer.getContext().drawingBufferHeight, camera.fov);
    const fly = false;
    moments.frame(dt, s.position.x - origin.x, s.position.y - origin.y, s.position.z - origin.z, s.velocity.x, s.velocity.z, fly, day ? day.night : 0, auroraAt.x, auroraAt.y, auroraAt.z);
  }
  if (living) {
    const lr = livingRider, onRun = flow.state === 'run' || flow.state === 'dream';
    lr.x = s.position.x; lr.y = s.position.y; lr.z = s.position.z; lr.vx = s.velocity.x; lr.vz = s.velocity.z;
    lr.s = riderS; lr.l = riderL;
    lr.riding = s.grounded && !onSled && !s.rail && !s.crashed && !s.holding && !runOver && onRun;
    lr.under = riderInTunnel;
    lr.flying = !s.grounded && !s.crashed && onRun;
    lr.turn = ownCut.sluff; // (as the board cut the snow a frame ago)
    lr.nx = gs.normal.x; lr.ny = gs.normal.y; lr.nz = gs.normal.z;
    if (day) living.lightFrom(day);
    // ?livingdemo=1 (screenshots): snow set running just ahead of the rider and a tree letting go beside the line.
    if (livingDemo && lr.riding) {
      living.sluff?.feed(dt * 3, lr.x + travel.x * 16 + travel.z * 5, lr.z + travel.z * 16 - travel.x * 5, lr.vx, lr.vz, 1, lr.nx, Math.min(lr.ny, 0.8), lr.nz);
      if ((livingDemoIn -= dt) <= 0) { livingDemoIn = 1.2; living.reactions?.dump(riderS + 20, riderL - 4, 1, false, 1); }
    }
    living.frame(dt, lr, origin, underWay && rememberRide && !runJumped);
    // Running snow that catches a slow rider shoves them along, and is felt before it is seen.
    const sl = living.sluff;
    if (sl) {
      if (lr.riding && sl.push.lengthSq() > 0) s.velocity.addScaledVector(sl.push, dt);
      sluffBuzz -= dt;
      if (sl.chasing > 0.08 && sluffBuzz <= 0) { sluffBuzz = 0.1; avyBuzz(0.12 + 0.5 * sl.chasing, 0.1); }
    }
    const tr = living.reactions;
    if (tr && tr.dumped > 0) { evTreeDump.strength = tr.dumped; bus.emit('treeDump', evTreeDump); avyBuzz(0.15 + 0.3 * tr.dumped, 0.08); }
  }
  if (onSled) shadeContact(sledRide!.at, sledRide!.q, sledRide!.high ? 0.5 : 1);
  else shadeContact(rig.board.position, rig.board.quaternion, foot.active || s.crashed ? 0 : 1);
  // Cut the board's track: wider when skidding sideways, nothing while airborne.
  // (Walking: the walker is no board, and cuts no trench. In a tunnel or cave the track is cut too:
  // the map keeps the height of the snow it lies on, so it shows on the tube's floor only, never on
  // the spur's top over it.)
  if (onSled) {
    // The track's own wide groove, right behind it.
    const d = sledRide!.drive, n = sledRide!.nose, at = sledRide!.at;
    if (d.air) trailMap.lift();
    trailMap.update(renderer, at.x - n.x * 0.9, at.z - n.z * 0.9, n.x, n.z, d.air || Math.abs(d.speed) < 0.2 ? 0 : 0.3 + 0.6 * d.loose, 0.21, 0.45, dt, 0, 0.35 * d.loose * Math.min(1, Math.abs(d.speed) / 12),
      at.y, -gs.normal.x / Math.max(0.2, gs.normal.y), -gs.normal.z / Math.max(0.2, gs.normal.y));
  } else if (s.grounded && !runOver && !foot.active) {
    const speed = s.velocity.length();
    side.crossVectors(s.forward, gs.normal).normalize();
    const slip = speed > 0.5 ? Math.abs(s.velocity.dot(side)) / speed : 0;
    const deep = POWDER[gs.surface] ?? 0;
    // The trench is real geometry near the rider. In deep snow it opens just ahead of the nose, and the
    // board is seen riding down in it: opened behind the board, the slope hid all of it but the tail,
    // and the rider seemed to float in front of that. On firm snow it opens behind.
    const down = deep > 0.3 ? 1 : 0;
    const back = speed <= 0.5 ? 0 : (0.2 + 0.35 * (1 - slip)) * (1 - down) - 0.8 * (1 - slip) * down;
    boardCut(ownCut, s.edgeAngle, slip, speed, deep, s.crashed);
    trailMap.update(renderer, renderPos.x - travel.x * back, renderPos.z - travel.z * back, s.forward.x, s.forward.z,
      ownCut.depth, ownCut.halfWidth, s.crashed ? 0.5 : 0.45, dt, ownCut.bank, ownCut.sluff,
      renderPos.y, -gs.normal.x / Math.max(0.2, gs.normal.y), -gs.normal.z / Math.max(0.2, gs.normal.y));
  } else {
    trailMap.lift();
    trailMap.update(renderer, renderPos.x, renderPos.z, s.forward.x, s.forward.z, 0, 0.18, 0.45, dt, 0, 0, renderPos.y);
  }
  if (powderPatch) {
    camera.getWorldPosition(eyePos);
    // (the patch re-lays the plain grid near the rider: near a tunnel it would close its mouths, and
    // in one it lies on the roof over the rider, its track drawn up there: off in a tube too)
    powderPatch.hidden = aloft || riderInTunnel || features.tunnels.overTube(riderS, riderL, 14);
    powderPatch.update(riderS, riderL, renderPos.x, renderPos.z, origin, eyePos);
  }
  trailToe.update(now / 1000);
  trailHeel.update(now / 1000);

  focus.copy(renderPos).addScaledVector(travel, 15);
  timePick.update(dt);
  if (day) day.start = timePick.start;
  if (day) { if (dayHeld >= 0) day.set(dayHeld % 1); else day.ride(Math.max(0, riderS - (campaign.track?.start ?? SPAWN_S))); }
  if (mountainAir) {
    mountainAir.update(origin, gs.height, now / 1000);
    farView?.hideUnder(mountainAir.covered);
    wholeView?.hideUnder(mountainAir.covered);
    if (weather) weather.thin = mountainAir.thin; else (scene.fog as THREE.FogExp2).density = 0.00085 * mountainAir.thin;
  }
  camera.getWorldPosition(trailP);
  sunSide?.update(trailP.x + origin.x, trailP.z + origin.z, dt);
  env.update(trailP, focus);
  weather?.update(now / 1000, day ? day.phase : -1, day ? day.get('sunI') : 3.6, day ? day.get('fillI') : 0.85);
  mountainAir?.light();
  snowfall.rider(renderPos, travel);
  snowfall.update(trailP, now / 1000);
  const a = audioState;
  a.speed = physics.pace; a.grounded = s.grounded; a.holding = s.holding; a.crashed = s.crashed;
  a.crashSlideSpeed = physics.crash.slideSpeed; a.runOver = runOver; a.edgeAngle = s.edgeAngle;
  a.slipAngle = physics.lastSlip; a.carving = physics.lastCarving; a.surface = gs.surface;
  a.chatter = physics.chatter; a.wobble = physics.wobble; a.rail = s.rail ? s.rail.rail.kind : null; a.veil = flow.veil;
  if (onSled) { a.edgeAngle = a.slipAngle = a.chatter = a.wobble = 0; a.carving = false; }
  sound.update(a);

  heliRide.frame(dt, rig.board.position, origin, camera.getWorldPosition(eyePos), day ? day.night : 0, xr.active);
  sledRide?.frame(dt, alpha, origin, camera.getWorldPosition(eyePos), camera.getWorldDirection(lookDir), Math.max(day ? day.night : 0, tunnelDark), xr.active, sledOffer && !menu.open, !!campaign.track);
  xr.note = liftRide.note ?? heliRide.note ?? sledRide?.note ?? null;
  // Snowballs fly in every game in the room; the board lies where it was left.
  foot.setMe(room.state === 'in' && (flow.state === 'run' || flow.state === 'hold') && !s.crashed, s.position.x, s.position.y, s.position.z, s.velocity.x, s.velocity.y, s.velocity.z);
  foot.frame(dt, origin);
  if (foot.active) foot.park(rig.board, origin);
  renderer.info.reset();
  if (post) post.dream = flow.state === 'dream' ? 1 : 0;
  ownShade?.draw(renderer, (riderModel.root.visible ? riderModel : xr.active ? xr.rig.body : rig.pov).centre(ownShadeAt), SUN_DIR);
  if (mountainMap?.frame(dt, camera.aspect, menu.onMap && !saver.on && !xr.active, menu.inMap)) mountainMap.render(renderer);
  else if (post && !xr.active) post.render(dt);
  else renderer.render(scene, camera);
  heli?.giveBack(camera);
  updateBoard(dt);
  telemetry.frame(dt);
  pace?.frame(now, !xr.active);

  if (runOver && (autopilotMode || virtualDriverMode) && now - runOverAt > 1500) flow.restart();
  updateSummit(dt);
  updateSlide(dt);
  watchRocks(dt);
  updateRescue(dt);
  xr.holdResult = carSave.card.visible;
  teachRide(dt);
  // The pad: Y swaps the view, and picking it up moves to the chase camera it is made for.
  touch?.grabIs(onSled ? 'OFF' : sledOffer ? 'SLED' : heliRide.active || liftRide.active ? 'SKIP' : canFly() && !campaign.track ? 'HELI' : 'GRAB');
  touch?.frame(dt, !menu.open && !xr.active && source === desktop, room.state === 'in', !heliRide.active && !physics.state.grounded && !physics.state.holding);
  padPlay.frame(dt, !xr.active && source === desktop);
  if (padPlay.takeView()) pressView();
  // D-pad: the radio dial (in the menu the D-pad moves between the buttons).
  const dial = padPlay.takeRadio();
  const atStart = flow.state === 'hold' && s.holding && !runOver;
  // At the start D-pad up picks the hour; on the way down it is the radio on / off.
  if (dial === 2 && atStart && !menu.open) pickTime();
  else if (dial !== 0 && !menu.open) { if (dial === 2) settings.set('radio', !settings.now.radio); else if (dial === 3) headlamp.toggle(); else settings.set('station', stationAfter(settings.now.station, dial)); }
  const jump = padPlay.takeFriend(), hail = xr.takeHail();
  if (jump || (hail && !heliRide.active && !liftRide.active)) jumpAsked = true;
  if (jumpAsked) jumpToFriend(dt);
  updateSaver(dt, now);
  if (menu.open) {
    crosshair.show(false);
    heliRide.offer(false);
    sledRide?.input.release();
    sledOffer = false;
    menu.timeOfDay(timePick.name, campaign.track ? 'track' : !canPickTime() ? 'host' : atStart ? '' : 'riding');
    if (!saver.on && !saver.padQuiet) menu.pad();
    return;
  }
  if (updateSled()) { crosshair.show(false); heliRide.offer(false); return; }
  if (updateFlight(hail) || updateLift(dt, hail)) return;
  if (foot.takeToggle(dt, xr.active ? xr.input.body : null)) toggleFoot();
  crosshair.show(foot.active && !xr.active);
  if (foot.active) {
    if (xr.active) {
      camera.getWorldDirection(trailP);
      foot.walkHeadset(dt, xr.input.body, yawOf(trailP.x, trailP.z), xr.manager.status.stickX, xr.manager.status.stickY, xr.rig.dolly);
    } else {
      foot.setLook(camera.getWorldPosition(lookPos), camera.getWorldDirection(lookDir), origin);
      desktopGazeYaw = foot.walkFlat(dt, desktopGazeYaw, pointerLocked);
    }
  }
  if (s.holding && padPlay.skip) callMenu();
  if (padPlay.takeFirstUse() && view === 'first' && !params.has('view') && !xr.active) toggleView();
  const pressUp = desktop.isDown('Enter') || padPlay.up;
  // Up from a fall: any pad or controller button pressed anew, not one still held from the ride (keys and clicks: see getUpKey).
  const xrButtons = xr.active ? xr.manager.status.buttons : 0;
  const xrNew = xrButtons & ~xrButtonsWas;
  if (padPlay.pressed || xrNew !== 0) flow.askUp();
  // Headset: left stick click = headlamp on / off, right stick click = next radio station (strapping in and out is the reach gesture).
  if (xrNew & (1 << 3)) headlamp.toggle();
  // Headset at the start: Y (left) or B (right) picks the hour.
  if (xrNew & ((1 << 5) | (1 << 13)) && atStart) pickTime();
  // The host tells newcomers the hour too, every two seconds while in a room.
  if (room.state === 'in' && room.host && now - timeSentAt > 2000) { timeSentAt = now; room.broadcast(timePick.message()); }
  if (xrNew & (1 << 11) && !menu.open) settings.set('station', stationAfter(settings.now.station, 1));
  xrButtonsWas = xrButtons;
  // R / Menu: a new run from the summit, at any time.
  if (runOver || campaign.done ? desktop.isDown('KeyR') || pressUp || padPlay.restart : flow.state !== 'hold' && !rescueHeld() && (desktop.isDown('KeyR') || padPlay.restart)) rideAgain();
  // No keyboard in the headset: a raised hand, a pinch or a trigger on the result card.
  if (xr.takeRestart() && !campaign.again() && flow.restart()) comfort.blink(); // (waiting for the room: nobody is moved yet)
  // A dream already seen can be left early.
  if (flow.state === 'dream' && dreamPolicy.canSkip && (desktop.isDown('Enter') || desktop.isDown('Escape') || padPlay.skip)) flow.skip();
}

// Debug handle for scripted ride checks (?debug only).
if (params.has('debug')) (window as unknown as { __sim: unknown }).__sim = { physics, input, tricks, virtualDriver };
// Phones (?debug shows these, first because a phone has room for a few lines only): the resolution step, and how much of each frame is the page's own work, ms (the rest is the graphics chip).
telemetry.watch('pace', () => (pace ? `${pace.level} = ${pace.ratio().toFixed(2)} px (${Math.round(pace.fps)} fps)` : '-'));
telemetry.watch('cpuMs', () => Math.round(cpuMs * 10) / 10);
telemetry.watch('effort', () => `${physics.effort.power.toFixed(1)} W/kg, squat ${Math.round(physics.effort.squat * 100)}%, ${Math.round(physics.effort.turnsPerMinute)} turns/min, ${physics.effort.kcal(75).toFixed(1)} kcal`);
telemetry.watch('speedKmh', () => Math.round(physics.pace * 3.6));
telemetry.watch('edgeDeg', () => Math.round((physics.state.edgeAngle * 180) / Math.PI));
telemetry.watch('slipDeg', () => Math.round((physics.lastSlip * 180) / Math.PI));
telemetry.watch('carving', () => physics.lastCarving);
telemetry.watch('pitchDeg', () => Math.round((spline.pitch(riderS) * 180) / Math.PI));
telemetry.watch('s', () => Math.round(riderS));
telemetry.watch('lateral', () => Math.round(riderL * 10) / 10);
telemetry.watch('chunks', () => terrain.cachedChunks);
telemetry.watch('rebuilds', () => terrainView.rebuilds);
telemetry.watch('input', () => source.name);
if (virtualDriver) telemetry.watch('gazeErrorDeg', () => Math.round(virtualDriver.gazeErrorDeg));
telemetry.watch('score', () => tricks.score);
telemetry.watch('car', () => carSave.describe(riderS, riderL));
telemetry.watch('flow', () => Math.round(tricks.flow * 10) / 10);
telemetry.watch('lastTrick', () => (tricks.last ? `${tricks.last.trick} ${tricks.last.verdict}` : '-'));
telemetry.watch('quality', () => (phone ? 'phone' : quality.name));
// Budgets are per eye: without multiview, renderer.info sums both XR views.
telemetry.watch('budget', () => {
  const views = xr.active ? 2 : 1;
  const t = telemetry.snapshot.triangles / views, c = telemetry.snapshot.drawCalls / views;
  return t <= quality.maxTriangles && c <= quality.maxDrawCalls ? `ok (${Math.round(t / 1000)}k tris, ${Math.round(c)} calls per view)` : `OVER (${Math.round(t / 1000)}k, ${Math.round(c)})`;
});
telemetry.watch('xr', () => (xr.active ? `${xr.riding ? 'riding' : 'calibrating'} ${xr.manager.status.frameRate ?? '?'}Hz body=${xr.manager.status.bodyTracking} hands=${xr.manager.status.handTracking}` : 'off'));
telemetry.watch('safety', () => xr.safety.state.level);
// On-headset diagnostics (?diag, grip squeeze, or arms crossed while standing still): what the page overlay can't show in VR.
xr.diagInfo = () => [
  `${renderer.info.render.calls} calls  ${Math.round(renderer.info.render.triangles / 1000)}k tris (both eyes + shadows)`,
  `${view} person  ${Math.round(physics.pace * 3.6)} km/h  ${source.name}`,
];
telemetry.watch('vignette', () => Math.round(comfort.vignette * 100) / 100);
telemetry.watch('air', () => (physics.state.rail ? 'rail' : physics.state.grounded ? 'ground' : 'air'));
telemetry.watch('audio', () => sound.state);
telemetry.watch('radio', () => radio.state);

applyView();
// The menu stands over the summit, where the rider waits; Play begins the visit.
menu.canFly = canFly;
if (useMenu) { flow.begin(false); openMenu(); } else beginSitting();
let lastXRT = -1;
let cpuMs = 0;
const animate = (t: number, frame?: XRFrame): void => {
  if (frame && xr.active) {
    const state = physics.state;
    const direction = state.holding ? holdDown : physics.speed > 0.5 ? state.velocity : state.forward;
    const forwardSign = state.velocity.dot(state.forward) < 0 ? -1 : 1;
    physics.toeDirection(controlToe);
    xr.input.onRail = !!state.rail;
    xr.frame(frame, lastXRT < 0 ? 1 / 90 : Math.min(0.1, (t - lastXRT) / 1000), yawOf(direction.x, direction.z), forwardSign,
      state.grounded ? physics.lastSlip : 0, state.velocity.dot(controlToe), yawOf(state.forward.x * forwardSign, state.forward.z * forwardSign), physics.speed, state.grounded && !state.rail);
    lastXRT = t;
  }
  quiet.update();
  const c0 = performance.now();
  frameNow = t;
  loop.frame(t / 1000);
  cpuMs += (performance.now() - c0 - cpuMs) * 0.05;
};
// Every shadow caster without a depth material of its own shares one inside three, which then looks up
// another shader each time the caster changes between plain, instanced and skinned: many times a frame.
const depthMats = new Map<string, THREE.MeshDepthMaterial>();
scene.traverse((o) => {
  const m = o as THREE.InstancedMesh;
  const kind = m.isInstancedMesh ? (m.instanceColor ? 'instanced, coloured' : 'instanced') : (o as THREE.SkinnedMesh).isSkinnedMesh ? 'skinned' : '';
  if (!kind || !m.castShadow || m.customDepthMaterial) return;
  if (!depthMats.has(kind)) depthMats.set(kind, new THREE.MeshDepthMaterial());
  m.customDepthMaterial = depthMats.get(kind)!;
});
// Shaders first: a material compiled when it first comes into view (the first birch, the first
// boulder) freezes the ride for a tenth of a second or more. The browser compiles them side by side
// here; if a driver is slow about it the game starts anyway. The mountain is built in the meantime.
markStage('building the mountain and its shaders');
loading.mark('code');
/**
 * The park and backcountry sections round the start, one a tick, nearest first, while this thread only
 * waits on the mountain. Else the first frame lays them all out at once for the rails, tunnels and
 * kickers it draws: half a second and more frozen as the game appears. True once all are there.
 */
const layOutStart = (): boolean => {
  // (the kickers' reach: what KickerRenderer lays out, two sections an update, once the game runs)
  const { k0, k1, b0, b1 } = sectionsRound(features, riderS, riderL, (quality.nearAhead + Math.max(0, quality.farAhead)) * terrain.chunkLength, quality.name === 'desktop' ? 800 : 400), bc = features.bandOf(riderL);
  for (let d = 0; d <= k1 - k0 + Math.max(bc - b0, b1 - bc); d++) for (let k = k0; k <= Math.min(k1, k0 + d); k++) {
    const db = d - (k - k0);
    for (let i = 0; i < 2; i++) {
      const b = i === 0 ? bc - db : bc + db;
      if (b < b0 || b > b1 || (i === 1 && db === 0) || features.sectionReady(k, b)) continue;
      features.section(k, b);
      return false;
    }
  }
  return true;
};
/** What the loading screen shows. */
const ready: Ready = { shaders: 0, snow: 0, laid: 0 };
loading.tell(ready);
let laid = 0; // (the tracks too, one a tick: else the first pick stops to lay them all out)
const prebuild = setInterval(() => { if (laid < TRACKS.length) trackNo(laid++); terrain.prefetch(riderS, riderL); terrainView.update(riderS, riderL); farView?.update(riderS, riderL); wholeView?.update(riderS, riderL); layOutStart(); ready.snow = terrainView.built; ready.laid = laid / TRACKS.length; loading.tell(ready); }, 0);
let shadersLit: Promise<void>;
const snowFirst = [terrainView.group, ...(powderPatch ? [powderPatch.mesh] : []), ...(farView ? [farView.group] : []), ...(wholeView ? [wholeView.group] : [])];
const warm = (first: readonly THREE.Object3D[], all = true, on: Warming = {}): Promise<void> => (post ? post.warm(first, all, on) : warmScene(renderer, scene, camera, null, first, all, on));
const later = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
// (the first frame stands still until the snow's shaders are there, so they are waited for, however long; the rest is left out of the picture until it is ready)
const snowLit = new Promise<void>((first) => { shadersLit = warm(snowFirst, true, { first, tell: (done) => { ready.shaders = done; } }); });
// (the clothes come over the net, after the round above has begun: a round of their own)
const clothesLit = riderModel.ready.then(() => Promise.all([warm([riderModel.root], false), ownShade?.warm(renderer)]));
sound.prepare();
void snowLit.then(() => loading.mark('snow shaders'));
void Promise.race([Promise.all([shadersLit!, clothesLit, trailMap.warm(renderer), ownShade?.warm(renderer)]).then(() => loading.mark('all shaders')), Promise.all([snowLit, later(6000)]), later(15000)])
  .catch(() => undefined)
  // (and the near snow round the rider: else the first frames show the coarse ring, the kickers soft
  // mounds without their walls and lines, and the rider sunk into it, until the near tiles land; and
  // every section laid out: else the first second of the ride stutters with it)
  .then(() => new Promise<void>((done) => {
    ready.shaders = 1;
    loading.mark('shaders waited for');
    const until = performance.now() + 8000;
    const wait = (): void => {
      let ready = true; // (an error here must not leave the start picture standing for ever: the game shows it, or rides on)
      try { const c = terrainView.covered; ready = c.y > c.x && layOutStart(); } catch (e) { console.error(e); }
      if (terrainView.covered.y > terrainView.covered.x) loading.mark('snow');
      if (ready || performance.now() > until) done(); else setTimeout(wait, 20);
    };
    wait();
  }))
  .then(() => {
    clearInterval(prebuild);
    loading.mark('laid out');
    // (Without the menu's helicopter, one of your own: built behind the start picture, or the ride stands still for a tenth of a second while it is.)
    const mine = heli ? null : heliRide.prepare();
    framing.update(0, camera, menu.rider, true); // (beside the menu from the first picture on, as in the one of the loading screen)
    renderer.setAnimationLoop(animate);
    // Two frames on, the first one is on the screen: the loading screen gives way to the live mountain.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      renderer.domElement.style.opacity = '1';
      loading.mark('live');
      loading.done();
    }));
    markStage('the first frames');
    setTimeout(() => markStage('ok'), 20000);
    if (vrShaders) setTimeout(vrShaders, 2500);
    // Its shaders in good time too, but not before the first pictures: they take longer.
    if (mine) setTimeout(() => void warm([mine], false).catch(() => undefined), 2500);
  });
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  if (pace) pace.fit(); else renderer.setSize(innerWidth, innerHeight);
  post?.setSize(innerWidth, innerHeight, renderer.getPixelRatio());
});
/** Phones: as sharp as the frame rate, and with it the answer to the thumbs, allows (?pace=0..6). */
const pace = quality === PHONE || params.has('pace') ? new FramePace(renderer, () => renderer.setSize(innerWidth, innerHeight), params.get('pace')) : null;

// Debug handle for automated screenshots / soak checks.
carSave.onLaunch = () => { if (flow.restart() && xr.active) comfort.blink(); };
(window as unknown as { __game: unknown }).__game = { campaign, games, origin, sound, foot, room, competition, spray, friends, menu, trickWords, saver, heli, heliStop, heliBoard, heliRide, sledRide, sledPark, takeSled, takeHeli, renderer, bestTrack, ghosts, carSave, physics, spline, features, terrain, terrainView, farView, wholeView, world, railView, kickerView, iceView, tricks, scene, camera, xr, comfort, quality, chase, riderModel, flow, dreamPolicy, setView: (v: 'first' | 'third') => { view = v; applyView(); } };

// --- Friends in the room -----------------------------------------------------------------------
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
/** A snowmobile and its driver, as walls meet them. */
const SLED: Body = { r: 0.9, low: 0.5, high: 1.7 };
/** Out of whatever is built there again. A hard hit is heard and felt like any other knock; it is never a fall. */
function meetBuildings(dt: number, body: { position: THREE.Vector3; velocity: THREE.Vector3 }, size: Body): void {
  masts.look(body.position.x, body.position.z);
  const hit = built.push(body, size);
  builtQuiet = Math.max(0, builtQuiet - dt);
  if (hit < 2.5 || builtQuiet > 0) return;
  builtQuiet = 0.6;
  evBump.strength = Math.min(1, hit / 14);
  evBump.time = physics.state.time;
  bus.emit('stumble', evBump);
}
let builtQuiet = 0;
const evBump = { cause: 'tree' as const, strength: 0, time: 0 };
addEventListener('keydown', (e) => { if (e.code === 'Escape' && !e.repeat && !pointerLocked && !(flow.state === 'dream' && dreamPolicy.canSkip)) callMenu(); });
/** Up from a fall: any key pressed anew, but for the menu (Esc) and a new run (R), or a click. */
function getUpKey(e: KeyboardEvent): void {
  if (!e.repeat && !menu.open && e.code !== 'Escape' && e.code !== 'KeyR') flow.askUp();
}
addEventListener('keydown', getUpKey);
canvas.addEventListener('mousedown', () => { flow.askUp(); foot.click(); });
if (touch) {
  desktop.pad.eitherFoot = true;
  touch.onTouch = () => flow.askUp();
  touch.onMenu = () => { if (flow.state === 'dream' && dreamPolicy.canSkip) flow.skip(); else callMenu(); };
}
addEventListener('keydown', (e) => { if (e.code === 'KeyJ' && !e.repeat) jumpAsked = true; });

const friendLens = new THREE.Vector3();
/** Tell the friends where the board is (as drawn, before anything only this view adds) and draw them. `now`: the frame's own clock, which the ride runs by. */
function updateRoom(dt: number, now: number): void {
  loop.keepUp = room.count > 0;
  friends.update(dt, now, room.friends, physics.state.position, origin, friendLens.setFromMatrixPosition(camera.matrixWorld).add(origin));
  // A start spot given (or given back): over to it, as long as you still stand at the start.
  if (flow.state === 'hold' && placedSpot !== room.spot) flow.restart();
  const fast = campaign.track && calmRide ? (easy ? '\nThis first ride stays slow. After it, tracks are faster.' : '\nTracks are faster than the calm ride.') : '';
  const hint = hintFor(campaign.current), standing = physics.state.holding && flow.state === 'hold';
  startHint.update(dt, xr.active || menu.open ? '' : hint, standing);
  const more = hint && standing && xr.active ? `\n${hint}.${fast}` : fast;
  if (room.state !== 'in') { xr.crewLine = more; return; }
  const s = physics.state, pace = physics.speed > 0.5 ? physics.pace / physics.speed : 1;
  if (s.crashed) {
    trailP.copy(renderPos).add(physics.ragdoll.boardPos).sub(s.position);
    mineQ.copy(physics.ragdoll.boardQ);
  } else {
    trailP.copy(rodeP);
    // The own-eyes view opens the board under the rider: not how it rides.
    mineQ.copy(rodeQ).multiply(boardOpenQ.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, -boardOpen));
    const round = freeTurn(physics.bindings.stunt);
    if (round !== 0) mineQ.multiply(boardOpenQ.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, round));
  }
  mine.x = trailP.x + origin.x; mine.y = trailP.y + origin.y; mine.z = trailP.z + origin.z;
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
  if (!to || menu.open || flow.dreaming || runOver || slide.swimming || rescueHeld() || (xr.active && !xr.riding)) { jumpAsked = false; jumpWait = 0; return; }
  // Fallen: on your feet first.
  if (flow.state === 'crash') { flow.askUp(); return; }
  const f = friends.at[to.slot]!;
  // Not before the snow stands where they ride: till then a tunnel there has no walls and no way out. A
  // slow machine takes seconds over it; what is laid out round it may take a little longer still.
  if (f.doing < Doing.Flying || f.doing === Doing.Sledding) {
    spline.project(f.x, f.z, riderS, jumpSL);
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
  runJumped = true;
  // Flying: onto the skid beside them, if there is room.
  if (f.doing === Doing.Flying || f.doing === Doing.Aboard) { boardFriend(to.slot); return; }
  if (heliRide.active) return;
  campaign.spoil();
  const from = riderS, others = friends.at.filter((_, k) => k !== to.slot && room.friends[k]);
  if (f.doing === Doing.Standing) {
    // Waiting at their start: stand beside them.
    const time = physics.state.time, at = standBeside(crewWorld, f, others, riderS, getUpGs, landing);
    physics.resetEdgeHold(at.x, at.z, at.dirX, at.dirZ);
    physics.state.time = time;
  } else {
    const at = besideFriend(crewWorld, f, others, riderS, getUpGs, landing);
    physics.getUp(at.x, at.z, at.dirX, at.dirZ, at.speed, f.rush, at.y);
  }
  riderS = landing.s;
  riderL = landing.l;
  desktopGazeYaw = yawOf(landing.dirX, landing.dirZ);
  // Ridden metres only: the leap itself doesn't count.
  runStartS += riderS - from;
  if (slide.phase !== 'none') slide.reset();
  markStep();
  tricks.bailText = null;
  trailToe.break();
  trailHeel.break();
  trailMap.lift();
  lastTrail.set(Infinity, 0, 0);
  chase.reset();
  comfort.reset(desktopGazeYaw);
  if (xr.active) comfort.blink();
}

// --- The dream line ------------------------------------------------------------------------------
/** The scripted rider takes the board: nothing it rides is scored, kept or saved at the car. */
function saverRide(): void {
  runJumped = true;
  competition.paused = true;
  carSave.idle();
  saverPilot = new Autopilot(physics, spline, features);
  saverPilot.stylish = true;
  // Each line is ridden a little differently: another turn rhythm, the tricks in another order.
  saverPilot.targetSpeed = 16;
  saverPilot.period = 2.6 + ((saverLines % 3) - 1) * 0.3;
  saverPilot.trickN = saverLines * 3;
  saverLines++;
  source = saverPilot;
  saverStuck = 0;
}
/** The board is given back: on the summit, standing, as the game was left. (Into the headset: that start has already placed the rider.) */
function saverDone(): void {
  if (source === saverPilot) source = flatSource;
  saverPilot = null;
  saverCam.end(chase);
  saverPage.film(false);
  competition.paused = false;
  delete input.flip;
  delete input.spin;
  input.spot = 0;
  if (!xr.active) flow.restart();
}
/** The first ride's hints for whatever is in the player's hands (not in the headset). */
const rideHints = tooling && !params.has('hints') ? null : new RideHints(browserStore());
const doing: HintRide = { calm: false, steered: false, jumped: false, turned: false, grabbed: false, braked: false };
let steerTime = 0, crouchedAgo = 1, hand: Hand = 'keys';
function teachRide(dt: number): void {
  if (!rideHints) return;
  const pad = desktop.pad, looks = Math.abs(desktop.gaze.value) > 0.15, was = hand;
  if (touch && (!pad.pad || pad.pad === touch.pad)) hand = 'touch';
  else if (pad.engaged || padPlay.pressed) hand = 'pad'; // (Ride pressed in the menu with it counts too)
  else if (looks || desktop.keys.steering || desktop.isDown('Space')) hand = 'keys';
  if (hand !== was) steerTime = 0;
  const s = physics.state, air = !s.grounded && !s.rail && !s.holding && !s.crashed;
  const mine = !menu.open && !xr.active && source === desktop && flow.state === 'run' && !heliRide.active && !foot.active && !driving() && !sledOffer && !liftRide.speaks;
  const held = hand === 'keys' ? desktop.keys.pad : pad.pad, b = held?.buttons;
  if (mine && s.grounded && (hand === 'keys' ? looks || desktop.keys.steering : Math.abs(held?.axes[0] ?? 0) > 0.3)) steerTime += dt;
  doing.calm = mine && s.grounded && physics.speed > 2 && !startHint.on && !touch?.covered;
  doing.steered = steerTime > 0.8;
  crouchedAgo = mine && s.grounded && Math.max(b?.[PAD.A]?.value ?? 0, b?.[PAD.RT]?.value ?? 0) > 0.35 ? 0 : crouchedAgo + dt;
  doing.jumped = mine && air && crouchedAgo < 0.3;
  doing.turned = mine && air && (Math.abs(input.spin ?? 0) > 0.5 || Math.abs(input.flip ?? 0) > 0.5);
  doing.grabbed = mine && air && s.grabTime > 0.15;
  doing.braked = mine && (b?.[PAD.LT]?.value ?? 0) > 0.5;
  rideHints.update(dt, doing, hand, pad.pad?.id);
  touch?.ask(rideHints.asks);
}
/** Once a frame: begin the dream line when the menu is left alone at the start, film it, and give the board back at the first touch. */
function updateSaver(dt: number, now: number): void {
  const s = physics.state, pad = findPad();
  let busy = false;
  if (pad) {
    for (let i = 0; i < pad.buttons.length && !busy; i++) busy = pad.buttons[i]?.pressed ?? false;
    for (let i = 0; i < pad.axes.length && !busy; i++) busy = Math.abs(pad.axes[i] ?? 0) > 0.35;
  }
  saver.pad(busy);
  const waiting = flow.state === 'hold' && s.holding && !runOver && !summit.active && !foot.active;
  // Left standing at the start after Play: the menu comes back, and the dream line with it.
  if (saver.due && waiting && useMenu && !menu.open && !xr.active && room.state === 'off') {
    if (pointerLocked) document.exitPointerLock();
    callMenu();
  }
  const can = useMenu && menu.open && !xr.active && room.state === 'off';
  const change = saver.update(dt, saver.on ? can : can && waiting && menu.idle);
  if (change === 'start') {
    saverRide();
    saverPage.film(true);
    saverCam.begin(chase);
  } else if (change === 'stop') saverDone();
  if (!saver.on) return;
  saverCam.update(dt, chase, !s.grounded && !s.rail);
  // A line that has ended (buried, or stopped dead somewhere) or run long begins again from the top.
  saverStuck = !s.crashed && !s.holding && physics.speed < 0.6 ? saverStuck + dt : 0;
  if ((runOver && now - runOverAt > 1500) || saverStuck > 5 || saver.time > SAVER_LINE) {
    if (flow.restart()) { saverRide(); saver.time = 0; }
  }
}
/** Seconds one dream line runs before the next begins from the summit. */
const SAVER_LINE = 150;

// --- The helicopter behind the menu ---------------------------------------------------------------
/** It hovers beside the start while the menu is up there, and climbs away as the ride begins. */
function updateHeli(dt: number): void {
  if (!heli) return;
  const s = physics.state, here = flow.state === 'hold' && s.holding && !runOver && !foot.active;
  if (menu.open && (here || atHeli) && !saver.on && !xr.active) {
    heli.portrait = !menu.dressing ? '' : menu.dressing === 'jacket' ? 'front' : 'back';
    if (heli.state === 'lent') heliRide.giveBack(); // (still on its way after a flight)
    if (atHeli) heli.open(); else if (!heli.on) heli.arrive(s.position.x, s.position.z, yawDown(riderS, riderL));
    heli.aim(menu.page === 'today' || menu.page === 'map' ? 'tracks' : menu.page);
  } else if (heli.on) heli.leave(xr.active || saver.on);
  // The ride went on somewhere else: the dream run, the dream line, a new run from the top.
  if (heli.state !== 'off' && (flow.state === 'dream' || saver.on || (heli.view > 0 && Math.hypot(s.position.x - heli.spot.x, s.position.z - heli.spot.z) > 400))) heli.clear();
  // On to where it waits next.
  const lot = heliStop?.lot ?? null;
  if (lot && lot !== heliLot && heli.state !== 'hover') {
    const at = HeliStop.padS(lot);
    spline.toWorldXZ(at, lot.l, heliXZ);
    if (heli.send(heliXZ[0]!, heliXZ[1]!, yawDown(at, lot.l), s.position)) heliLot = lot;
  } else if (!lot) heliLot = null;
  heli.update(dt, origin, day ? day.night : 0, camera.aspect, s.position);
  if (!xr.active) heli.lead(camera);
  framing.update(dt, camera, menu.rider, xr.active);
}
const heliXZ = new Float64Array(2);
/** The rider has stopped beside it. */
function stopAtHeli(): void {
  atHeli = true;
  if (!xr.active) { callMenu(); if (pointerLocked) document.exitPointerLock(); return; }
  xr.choosing = true;
  xr.takeChoice();
  comfort.resume();
  showBoard();
}
/** Back on the board where the rider stopped, rolling; the helicopter flies on ahead. */
function leaveHeli(): void {
  if (!atHeli) return;
  atHeli = false;
  heliStop?.next();
  backOnBoard(0, 8);
}
function closeBoard(): void {
  heliBoard?.hide();
  xr.choosing = false;
}
/** After the picture is drawn: only then the camera is where the head is. */
function updateBoard(dt: number): void {
  if (!heliBoard?.open) return;
  if (!xr.active || !atHeli) { closeBoard(); return; }
  heliBoard.look(camera, dt);
  if (xr.takeChoice()) heliBoard.take();
}
/** The headset's menu: the ride goes on, or somewhere else. */
function showBoard(at = 0): void {
  const now = settings.now, tracks = menu.trackSource, lines: Line[] = [
    { text: 'Keep riding', run: () => { closeBoard(); leaveHeli(); } },
    { text: 'Fly the helicopter', run: () => { closeBoard(); takeHeli(); } },
    { text: 'New run from the summit', run: () => { closeBoard(); if (flow.restart()) comfort.blink(); } },
  ];
  if (tracks) lines.push({ text: 'Tracks', run: showTracks });
  if (world.shape) lines.push({ text: 'Peaks', run: showPeaks });
  const radioAt = lines.length;
  lines.push({ text: 'Radio', value: now.radio ? 'On' : 'Off', run: () => { settings.set('radio', !settings.now.radio); showBoard(radioAt); } });
  lines.push({ text: 'Points while riding', value: now.scores ? 'On' : 'Off', run: () => { settings.set('scores', !settings.now.scores); showBoard(radioAt + 1); } });
  heliBoard?.show('Helicopter', lines, camera, at);
}
function showTracks(): void {
  const t = menu.trackSource;
  if (!t) return;
  const lines: Line[] = t.list().map((c) => ({ text: c.name, value: c.locked || c.best || '', ...(t.canPick && !c.locked ? { run: () => { closeBoard(); t.pick(c.id); leaveHeli(); } } : {}) }));
  if (t.canPick) lines.push({ text: 'Free ride', run: () => { closeBoard(); t.pick(null); leaveHeli(); } });
  lines.push({ text: 'Back', run: () => showBoard() });
  heliBoard?.show('Tracks', lines, camera, lines.findIndex((l) => l.run));
}
/** The peaks of the mountain map, for the headset. */
function showPeaks(): void {
  const { progress } = carSave;
  const lines: Line[] = progress.peaks.map((p) => ({ text: p.name, value: progress.unlocked(p) ? '' : `Car at ${MARKS_KM[p.level - 1]} km`, ...(progress.unlocked(p) ? { run: () => { closeBoard(); rideFrom(p); leaveHeli(); } } : {}) }));
  lines.push({ text: 'Back', run: () => showBoard() });
  heliBoard?.show('Where to?', lines, camera, 0);
}
/** The way down the hill at (s, l), as a turn from +z. */
function yawDown(s: number, l: number): number {
  const a = spline.toWorldXZ(s, l, new Float64Array(2)), b = spline.toWorldXZ(s + 5, l, new Float64Array(2));
  return Math.atan2(b[0]! - a[0]!, b[1]! - a[1]!);
}

// --- The menu -----------------------------------------------------------------------------------
/** The menu called back while riding or waiting (Esc, the mouse let go, B on the pad at the start). */
function callMenu(): void {
  if (!useMenu || menu.open || xr.active) return;
  playView = view;
  openMenu();
}
/** Up over the live mountain, the rider seen from behind. */
function openMenu(): void {
  view = 'third';
  applyView();
  desktop.letGo();
  menu.show(room.state === 'in' ? 'friends' : 'ride', !(flow.state === 'hold' && physics.state.holding));
}
/** Another go from the top: alone at once, on a track with friends when they are in. */
const rideAgain = (): boolean => campaign.again() || flow.restart();
/** Out of the menu, by whichever entry: full screen on a phone, sound (only a press may start it), the riding view. */
function outOfMenu(): void {
  touch?.goFull();
  sound.wake();
  radio.wake();
  view = playView;
  applyView();
}
menu.onFly = () => {
  outOfMenu();
  sittings++; // (a visit that begins in the air has no dream)
  takeHeli();
};
menu.onPlay = () => {
  outOfMenu();
  // The visit's first Play, where the dream run may come first. After that the menu only covers a ride going on.
  if (sittings === 0) beginSitting(); else leaveHeli();
  // (Refused right after Esc let the mouse go: a click on the snow takes it.)
  if (!touch && (view === 'first' || !summit.active)) void Promise.resolve(canvas.requestPointerLock()).catch(() => undefined);
  if (physics.state.holding) desktop.setDropIn(true);
  campaign.play();
};
/** Free from a peak's top: from the mountain map, or the helicopter's board in the headset. */
function rideFrom(p: HeliPeak): void {
  carSave.progress.pickPeak(p.id);
  dropAt = null;
  campaign.leave();
  headed = p;
  sittings++; // (who picks a place wants that one: no dream first)
  goingTo.then(() => { headed = null; if (flow.restart() && xr.active) comfort.blink(); });
  goingTo.then(() => { if (menu.open) { menu.hide(); menu.onPlay?.(); } });
}
const mountainMap = world.shape && useMenu ? new MountainMap(world, seed, quality.name !== 'desktop', campaign, carSave.progress, { rider: () => (flow.state === 'run' && !flow.dreaming ? { s: riderS, l: riderL } : null), peak: rideFrom }) : null;
campaign.open(params.has('today') ? lineOfDay.track.id : params.get('track'));
goingTo.frame(true); // (the start picture is still up: the place is laid out behind it)
menu.setTracks(campaign, lineOfDay);
if (mountainMap) menu.setMap(mountainMap);
menu.setGames(games);
settings.onChange = (what) => {
  if (what === 'view') playView = settings.now.view;
  else if (what === 'scores') scoreOn = settings.now.scores;
  else if (what === 'sound') sound.volume = settings.now.sound;
  else if (what === 'radio' || what === 'station' || what === 'music') setRadio();
  else if (what === 'fov' && !params.has('fov')) firstPersonFov = settings.now.fov;
  else if (what === 'autoJump') setAutoPop();
  else if (what === 'rumble' && !params.has('rumble')) padPlay.gain = settings.now.rumble;
};
if (useMenu && cleanCode(params.get('room'))) menu.join(params.get('room')!);

/** The summit go/no-go per frame: hover from gaze / mouse / stick, commit, then drop in on the chosen line. */
function updateSummit(dt: number): void {
  if (flow.state !== 'hold' || !summit.active) { summit.ui.hide(); return; }
  const pad = xr.active ? null : findPad();
  const a = pad?.buttons[0]?.pressed ?? false;
  const stickX = pad?.axes[0] ?? 0;
  if (a || Math.abs(stickX) > 0.35) summitPointer.pad = true;
  const enter = desktop.isDown('Enter');
  summitPointer.stickX = summitPointer.pad ? stickX : 0;
  summitPointer.vr = xr.active;
  summitPointer.held = a || enter;
  const line = summit.frame(dt, camera, summitPointer);
  summitPointer.commit = false;
  if (!line) return;
  // Onto the chosen line's start (on whichever peak this run began), and straight in.
  placeRider(runStart.s, line.lateral, -1);
  dropNext = true;
  if (xr.active) comfort.blink();
}

// --- Avalanche stage 2: the slab the rider can trigger, the chase and the swim ------------------
const slide = new SlabRelease();
const swim = new SwimMeter();
const slopeAt = new Float64Array(2);
const slopeWorld = {
  toWorldXZ: (a: number, l: number, out: Float64Array) => spline.toWorldXZ(a, l, out),
  ground: terrain,
  // (asked where it will be read: beside a ridge the same place has its address on the next face)
  ask: (a: number, l: number) => { spline.toWorldXZ(a, l, slopeAt); spline.project(slopeAt[0]!, slopeAt[1]!, a, slopeAt); return terrain.ask(slopeAt[0]!, slopeAt[1]!); },
  zoneAt: (a: number, l: number) => freeZoneOf(features, Math.floor(a / features.sectionLength), features.bandOf(l)),
};
// No markers on the mountain in play (?flags=1 shows the debug flag poles).
zoneRisk = new ZoneRisk(slopeWorld, (b) => features.isFreeride(b), params.get('flags') === '1');
zoneRisk.setDay(makeSnowpack(seed, avyDay));
if (zoneRisk.mesh) scene.add(zoneRisk.mesh);
const avyFx = new AvalancheFx(slopeWorld, quality.name === 'desktop' ? FX_DESKTOP : FX_QUEST);
avyFx.attachVeil(camera);
const avyEye = new THREE.Vector3();
scene.add(avyFx.group);
/** ?slide=1: a slab breaks ~25 m after every drop-in (testing and screenshots). */
const forceSlide = params.get('slide') === '1' || params.get('rescue') === '1';
const evWhumpf = { strength: 1 };
const evSlab = { width: 0 };
/** At the drop-in (the flow entering 'run'): will this line slide today? */
let slideFlowWas = '';
function armSlide(): void {
  zoneWas = -1;
  const z = campaign.track?.zones.find((x) => x.kind === 'slide');
  if (z && !eased()) { slide.chase(z.s0, campaign.run!.middle(z.s0), z.s1); return; }
  if (!briefing && !forceSlide) { slide.reset(); return; }
  const line = summit.chosen;
  if (!line && !forceSlide) { slide.reset(); return; }
  const sp = summit.snowpack ?? makeSnowpack(seed, 0);
  slide.arm(line ?? lineAt(slopeWorld, sp, riderS, riderL), sp, seed, riderS, forceSlide);
}

/** Result card text: the go/no-go call and, if the slope went, what happened in the slide. */
function avyDebrief(): string {
  // Freeride: no lesson card (the briefing and its debrief only with ?brief=1).
  if (!briefing) {
    // Buried: the card says what happened; no lesson outside the guided mode.
    const d = slideEndsRun(slide.phase) ? slide.debrief() : null;
    return [d?.text ?? '', rescue.debrief()].filter(Boolean).join('\n');
  }
  const d = slide.debrief();
  return [summit.debriefText(), d ? `${d.text} Lesson: ${d.concept}.` : '', rescue.debrief()].filter(Boolean).join('\n');
}

/** Danger close by: the same deep, soft rumble on the pad and on the headset controllers. */
function avyBuzz(strength: number, seconds: number): void {
  if (xr.active) xr.haptics.warn(renderer.xr.getSession(), strength, seconds);
  else padPlay.warn(strength, seconds);
}

/** Rocks in the line ahead are felt before they are hit: looked for a few times a second, half a second down the line. */
let rockWatch = 0;
const rockLoc = new Float64Array(2);
function watchRocks(dt: number): void {
  if ((rockWatch -= dt) > 0) return;
  rockWatch = 0.12;
  const s = physics.state;
  if (!s.grounded || s.holding || s.crashed || driving() || physics.speed < 5 || flow.state !== 'run') return;
  // (the physics runs in world space: no `origin` here, or the warning looks a kilometre off after a kilometre)
  const x = s.position.x + s.velocity.x * 0.5, z = s.position.z + s.velocity.z * 0.5;
  // (trees and snow there may not be made yet: felt a moment later then, never waited for)
  spline.project(x, z, riderS, rockLoc);
  if (!terrain.ask(rockLoc[0]!, rockLoc[1]!) || !features.planted(rockLoc[0]!, rockLoc[1]!)) return;
  if (features.obstacleAt(x, z, 2.5, s.position.y + s.velocity.y * 0.5) === 'rock') avyBuzz(0.3, 0.15);
}

function updateSlide(dt: number): void {
  if (flow.state === 'hold' && slide.phase !== 'none') slide.reset();
  if (flow.state === 'run' && slideFlowWas !== 'run' && slideFlowWas !== 'crash' && !driving()) armSlide(); // (getting up from a fall is the same run)
  // Freeride: riding into a zone rolls its release from the zone's risk and the slope under the board.
  if (flow.state === 'run' && !briefing && !forceSlide && !campaign.track && !calmRide && !driving() && zoneRisk?.snowpack && (slide.phase === 'none' || (slide.phase === 'armed' && slide.triggerS === Infinity))) {
    const k = Math.floor(riderS / SECTION), b = Math.round(riderL / BAND_W), key = k * 4096 + b;
    if (key !== zoneWas && features.isFreeride(b)) {
      // The roll waits until the zone is rated and the snow under the line is there (a few frames):
      // rating it on the spot made whole chunks of snow at once and stalled the frame.
      const level = zoneRisk.peek(k, b);
      if (level === undefined) zoneRisk.prefetch(riderS - SECTION, riderL);
      else if (zoneRisk.lineReady(riderS, riderL)) {
        zoneWas = key;
        const line = zoneRisk.lineHere(riderS, riderL);
        const at = zoneTrigger(line, level, seed, avyDay, k, b, riderS, triggerChance);
        if (at < Infinity) slide.armAt(line, zoneRisk.snowpack, at);
      }
    }
  }
  if (zoneRisk?.mesh && (avalanche || forceSlide)) zoneRisk.update(riderS, riderL, origin);
  else if (zoneRisk && flow.state === 'run' && avalanche && !briefing && !forceSlide) {
    const k = Math.floor(riderS / SECTION), b = Math.round(riderL / BAND_W);
    const here = features.isFreeride(b) ? zoneRisk.peek(k, b) : undefined;
    // Rate the zone you are in first, then the one ahead, a slice per frame.
    zoneRisk.prefetch(here === undefined ? riderS - SECTION : riderS, riderL);
  }
  slideFlowWas = flow.state;
  if (slide.phase === 'none') { avyFx.update(dt, slide, origin, camera.getWorldPosition(avyEye)); return; }
  let effort = 0;
  if (slide.swimming) {
    if (xr.active) effort = swim.hands(dt, xr.input.body.left, xr.input.body.right);
    else {
      // Keys, else the pad or the touch stick (the same pad stand-in): fast side to side is a stroke.
      const key = desktop.isDown('KeyA') || desktop.isDown('ArrowLeft') ? -1 : desktop.isDown('KeyD') || desktop.isDown('ArrowRight') ? 1 : 0;
      effort = swim.stick(dt, key !== 0 ? key : findPad()?.axes[0] ?? 0);
    }
  }
  slide.update(dt, riderS, riderL, effort);
  // Out of it and the debris long stopped: over, so the next risky zone can go too (not just one slide a run).
  if (slide.settled && !briefing && !forceSlide && !partnerRides) { slide.reset(); return; }
  if (slide.whumpf) { bus.emit('whumpf', evWhumpf); avyBuzz(0.9, 0.35); }
  if (slide.released) { evSlab.width = slide.halfWidth * 2; bus.emit('slabRelease', evSlab); avyBuzz(1, 0.6); }
  if (slide.phase === 'sliding' && slide.gap < 25) avyBuzz(Math.max(0.2, 1 - slide.gap / 25) * 0.6, 0.1);
  if (slide.caught) { swim.reset(); physics.knockDown('avalanche'); }
  // ?rescue=1: skip the chase, the slide has already run and stopped.
  if (slide.released && rescueDebug) { slide.phase = 'escaped'; slide.escape = 'flank'; slide.frontS = slide.crownS + slide.runout; slide.out = true; }
  // You got out; your partner, dropping in behind you, did not.
  if (slide.out && slide.phase === 'escaped' && partnerRides) rescuePending = true;
  if (slide.swimming) avyBuzz(0.3 + 0.5 * slide.depth, 0.1);
  if (slide.out && slide.phase === 'surfaced') {
    // On top: back on the board where the debris let go, rolling down the fall line.
    const p = physics.state.position, h = spline.heading(riderS, riderL);
    physics.reset(p.x, p.z, Math.sin(h), -Math.cos(h), 6);
    tricks.bailText = null;
    if (xr.active) comfort.resume();
  }
  avyFx.update(dt, slide, origin, camera.getWorldPosition(avyEye));
}
if (params.has('debug') || forceSlide) (window as unknown as { __avy: unknown }).__avy = { slide, avyFx, swim };

// --- Avalanche stage 3: companion rescue (beacon, probe, shovel) -----------------------------
// Your partner drops in after you; when the slab goes and you get out, they are caught and buried.
// ?partner=0 rides alone; ?rescue=1 starts a rescue straight away on a fresh debris field.
const rescue = new Rescue();
const rescueView = new RescueView();
scene.add(rescueView.group);
rescueView.attachScreen(camera);
const rescueDebug = params.get('rescue') === '1';
// Off in freeride play: only ?rescue=1 (or ?partner=1) brings the partner and the rescue.
const partnerRides = avalancheModes(params).partner;
let rescuePending = false;
/** Seconds the outcome stays up before the result card. */
let rescueOutro = -1;
const walkerXZ = new Float64Array(2);
const rescueP = new THREE.Vector3();
const rescueQ = new THREE.Vector3();
const rescueLoc = new Float64Array(2);
const rescueGs: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'powder' };
const evBeep = { distance: 0 };
const evStrike = { depth: 0 };
const evDig = { effort: 0 };
const evFound: { outcome: 'saved' | 'injured' | 'lost'; minutes: number } = { outcome: 'saved', minutes: 0 };
const rescueSwim = new SwimMeter();
let rescueYaw = 0;
let pressWas = true;

function rescueHeld(): boolean {
  return rescue.active || rescueOutro >= 0;
}

/** (s, l) on the snow, world space. */
function rescueWorld(a: number, l: number, out: THREE.Vector3): THREE.Vector3 {
  spline.toWorldXZ(a, l, walkerXZ);
  return out.set(walkerXZ[0]!, terrain.sample(walkerXZ[0]!, walkerXZ[1]!, rescueGs).height, walkerXZ[1]!);
}

/** A fresh action press from any input: Space / Enter, pad A, a controller trigger. */
function rescuePress(): boolean {
  let down = desktop.isDown('Space') || desktop.isDown('Enter');
  const pad = xr.active ? null : findPad();
  if (pad?.buttons[0]?.pressed) down = true;
  const session = xr.active ? renderer.xr.getSession() : null;
  if (session) for (const src of session.inputSources) if ((src.gamepad?.buttons[0]?.value ?? 0) > 0.8) down = true;
  const fresh = down && !pressWas;
  pressWas = down;
  return fresh;
}

function beginRescue(): void {
  const rng = new Rng(seed ^ 0x5e5c).fork(Math.round(slide.crownS));
  const plan = planBurial(slide.crownS, slide.centreL, slide.halfWidth, slide.runout, () => rng.next());
  rescue.begin(plan.burial, plan.seenS, plan.seenL);
  // Off the board, on foot at the flank of the debris on your side, level with the last-seen point.
  const side = riderL >= slide.centreL ? 1 : -1;
  spline.toWorldXZ(plan.seenS + 6, slide.centreL + side * (slide.halfWidth + 4), walkerXZ);
  const h = spline.heading(plan.seenS, plan.seenL);
  physics.reset(walkerXZ[0]!, walkerXZ[1]!, Math.sin(h), -Math.cos(h), 0);
  markStep();
  rescueYaw = desktopGazeYaw = yawOf(Math.sin(h), -Math.cos(h));
  rescueSwim.reset();
  pressWas = true;
  tricks.bailText = 'Avalanche rescue';
  if (xr.active) comfort.blink();
}

function updateRescue(dt: number): void {
  if (rescuePending && !rescue.active && slide.frontS >= slide.crownS + slide.runout - 0.5) {
    rescuePending = false;
    beginRescue();
  }
  if (!rescue.active && rescueOutro < 0) { if (!rescue.outcome) rescueView.hide(); return; }
  if (rescueOutro >= 0) {
    rescueOutro += dt;
    rescueView.update(rescue, origin, rescueWorld, 0);
    if (rescueOutro > 3.5) { rescueOutro = -1; rescueView.hide(); loop.endRun('quit'); }
    return;
  }
  const st = physics.state;
  // Facing: the head in the headset, the mouse / arrows / stick on the screen.
  const pad = xr.active ? null : findPad();
  let fwd = 0, turn = 0, strafe = 0;
  if (desktop.isDown('KeyW') || desktop.isDown('ArrowUp')) fwd += 1;
  if (desktop.isDown('KeyS') || desktop.isDown('ArrowDown')) fwd -= 1;
  const digging = rescue.step === 'dig';
  if (!digging) {
    if (desktop.isDown('KeyA') || desktop.isDown('ArrowLeft')) turn += 1;
    if (desktop.isDown('KeyD') || desktop.isDown('ArrowRight')) turn -= 1;
  }
  if (pad) {
    const ly = pad.axes[1] ?? 0, lx = pad.axes[0] ?? 0, rx = pad.axes[2] ?? 0;
    if (Math.abs(ly) > 0.2) fwd = -ly;
    if (!digging && Math.abs(lx) > 0.25) turn = -lx;
    if (Math.abs(rx) > 0.25) turn = -rx;
  }
  if (xr.active) {
    camera.getWorldDirection(rescueP);
    rescueYaw = yawOf(rescueP.x, rescueP.z);
    const sx = xr.manager.status.stickX, sy = xr.manager.status.stickY;
    if (Math.abs(sy) > 0.2) fwd = -sy;
    if (Math.abs(sx) > 0.2) strafe = sx;
  } else {
    desktopGazeYaw = wrapAngle(desktopGazeYaw + turn * 1.8 * dt);
    rescueYaw = desktopGazeYaw;
  }
  // On foot over the debris: half running, half sliding, ~2.8 m/s; slower backwards and while the beacon reads close (the fine search).
  if (!digging && rescue.step !== 'probe' && (fwd !== 0 || strafe !== 0)) {
    const speed = (rescue.step === 'fine' ? 0.8 : 2.8) * (fwd < 0 ? 0.6 : 1);
    const fx = -Math.sin(rescueYaw), fz = -Math.cos(rescueYaw);
    const nx = st.position.x + (fx * fwd - fz * strafe) * speed * dt;
    const nz = st.position.z + (fz * fwd + fx * strafe) * speed * dt;
    physics.reset(nx, nz, fx, fz, 0);
  } else physics.reset(st.position.x, st.position.z, -Math.sin(rescueYaw), -Math.cos(rescueYaw), 0);
  markStep();
  spline.project(st.position.x, st.position.z, riderS, rescueLoc);
  // The dig: the same metered work from every input.
  let effort = 0;
  if (digging) {
    if (xr.active) effort = rescueSwim.hands(dt, xr.input.body.left, xr.input.body.right);
    else if (pad && ((pad.buttons[6]?.value ?? 0) > 0.1 || (pad.buttons[7]?.value ?? 0) > 0.1)) effort = rescueSwim.stick(dt, (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0));
    else effort = rescueSwim.keys(dt, desktop.isDown('KeyA') || desktop.isDown('ArrowLeft') ? -1 : desktop.isDown('KeyD') || desktop.isDown('ArrowRight') ? 1 : 0);
  }
  rescue.update(dt, rescueLoc[0]!, rescueLoc[1]!, rescuePress(), effort);
  if (rescue.beep) { evBeep.distance = rescue.beacon.distance; bus.emit('beaconBeep', evBeep); }
  if (rescue.strike) { evStrike.depth = rescue.burial.depth; bus.emit('probeStrike', evStrike); avyBuzz(0.5, 0.25); }
  if (rescue.scoop) { evDig.effort = effort; bus.emit('shovelDig', evDig); avyBuzz(0.25, 0.06); }
  if (rescue.found) {
    evFound.outcome = rescue.outcome ?? 'lost';
    evFound.minutes = rescue.minutes;
    bus.emit('partnerFound', evFound);
    try {
      const k = 'avy.rescues', log = JSON.parse(localStorage.getItem(k) ?? '[]') as unknown[];
      log.push({ outcome: evFound.outcome, minutes: Math.round(evFound.minutes * 10) / 10, depth: rescue.burial.depth });
      localStorage.setItem(k, JSON.stringify(log.slice(-50)));
    } catch { /* private mode: no record */ }
    rescueOutro = 0;
  }
  // The beacon arrow, relative to where you face.
  let arrow = 0;
  if (rescue.beacon.live) {
    rescueWorld(rescueLoc[0]!, rescueLoc[1]!, rescueP);
    rescueWorld(rescueLoc[0]! + rescue.beacon.ds, rescueLoc[1]! + rescue.beacon.dl, rescueQ);
    arrow = wrapAngle(yawOf(rescueQ.x - rescueP.x, rescueQ.z - rescueP.z) - rescueYaw);
  }
  if (xr.active) rescueView.attachHand(xr.rig.dolly, xr.input.body.left, xr.input.body.head);
  else if (rescueView.beacon.mesh.parent !== camera) rescueView.attachScreen(camera);
  rescueView.update(rescue, origin, rescueWorld, arrow);
}
if (params.has('debug') || forceSlide) (window as unknown as { __rescue: unknown }).__rescue = { rescue, rescueView };

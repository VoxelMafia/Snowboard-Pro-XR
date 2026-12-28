import { makeGroundGlow } from './render/BoardModel';
import { Headlamp } from './render/Headlamp';
import { markStage, safeLevel, watchCanvas } from './core/ConsoleBoot';
import { warmBehind, warmScene } from './render/WarmShaders';
import * as THREE from 'three';
import { DESKTOP } from './app/Desktop';
import { Radio, stationAfter } from './audio/Radio';
import { SoundSystem } from './audio/SoundSystem';
import { EventBus } from './core/EventBus';
import { GameLoop } from './core/GameLoop';
import { Telemetry } from './debug/Telemetry';
import { Autopilot } from './input/Autopilot';
import { AutoPop } from './input/AutoPop';
import { SetupCarve } from './input/SetupCarve';
import { DesktopController } from './input/DesktopController';
import { GamepadPlay } from './input/GamepadInput';
import { TouchControls, wantsTouch } from './input/TouchControls';
import { VirtualTestDriver } from './input/VirtualTestDriver';
import type { InputSource } from './input/InputSource';
import { createInput } from './physics/Biomechanics';
import { ARCADE_PHYSICS, OLD_TURNS, SnowboardPhysics } from './physics/SnowboardPhysics';
import { shadeContact } from './render/ContactShade';
import { Environment, PALETTE, SKY_LOOK, SUN_DIR } from './render/Environment';
import { DayCycle } from './living/DayCycle';
import { SunSide } from './app/SunSide';
import { SUN_HOME } from './render/Sun';
import { Weather } from './living/Weather';
import { TimePicker } from './living/TimePicker';
import { DeckGround } from './living/LiftRails';
import { PostFX } from './render/PostFX';
import { bindBestTrack, bindTrailMap, setSnowDetail } from './render/SnowMaterial';
import { TrailMap } from './render/TrailMap';
import { RiderTracks } from './render/RiderTracks';
import { WaterWake } from './render/WaterWake';
import { markSummit } from './render/SummitMarks';
import { GHOSTS, GhostRiders } from './render/GhostRiders';
import { exportRuns } from './progress/ExportRuns';
import { Wardrobe } from './progress/Ladder';
import { Dress } from './render/Dress';
import { deviceStorage, SaveDesk } from './app/SaveDesk';
import { startSpot } from './net/Crew';
import { PeerNetwork } from './net/PeerNetwork';
import { Room } from './net/Room';
import { cleanCode } from './net/RoomCode';
import { Framing } from './menu/Framing';
import { GameMenu } from './menu/GameMenu';
import { DreamCamera, SaverPage, Screensaver, watchInput } from './flow/Screensaver';
import './flow/screensaver.css';
import { Competition, points } from './score/Competition';
import { ScoreHud } from './score/ScoreHud';
import { TrickWords } from './score/TrickWords';
import { uiAfterPress, viewAfterPress } from './score/ViewCycle';
import { Settings } from './menu/Settings';
import { FriendRiders } from './render/FriendRiders';
import { QuietThree } from './render/QuietThree';
import { ResortProps } from './render/ResortProps';
import { setModelDetail } from './render/Models';
import { Snowfall } from './render/Snowfall';
import { SnowSpray } from './render/SnowSpray';
import { MomentCue } from './render/MomentCue';
import { GrindFx } from './render/GrindFx';
import { FirstPersonRig } from './render/FirstPersonRig';
import { TrickView, parseTrickCam } from './render/TrickView';
import { ChaseCamera, CLOSE_CHASE, DEFAULT_CHASE } from './render/ChaseCamera';
import { RiderModel } from './render/RiderModel';
import { swingCloth } from './render/ClothSwing';
import { RiderShadow } from './render/RiderShadow';
import { TrickTracker } from './training/TrickTracker';
import { ChunkGenerator } from './terrain/ChunkGenerator';
import { SPAWN_L, SPAWN_S } from './terrain/FeaturePlacer';
import { START_SEED } from './terrain/StartSections';
import startSections from 'virtual:start-sections';
import { HeliRide } from './heli/HeliRide';
import { flightWorld } from './heli/FlightWorld';
import { TreeCrowns } from './terrain/TreeCrowns';
import type { GroundSample } from './terrain/Ground';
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
import { wrapAngle, yawOf } from './vr/Stance';
import { browserStore, DreamPolicy } from './flow/DreamPolicy';
import { findDreamSpot } from './flow/DreamSpot';
import { DreamVeil } from './flow/DreamVeil';
import { getUpSpot, type GetUpWorld } from './flow/GetUp';
import { Pinned, Sunk, Wedged, wayOut } from './flow/Wedged';
import { RunFlow } from './flow/RunFlow';
import { SledFleet } from './sled/SledFleet';
import { SledPark } from './sled/SledPark';
import { SledRide } from './sled/SledRide';
import { SledTraffic } from './sled/SledTraffic';
import { mountainWorld } from './sled/SledWorld';
import { XRMode } from './vr/XRMode';
import { XRSessionManager } from './vr/XRSessionManager';
import { makeGlow } from './app/Glow';
import { makeLooking } from './app/Looking';
import { makeRiderPosed } from './app/RiderPosed';
import { LastStep, makeBoardDrawn } from './app/BoardDrawn';
import { makeCameras } from './app/Cameras';
import { makeBuildings } from './app/Buildings';
import { makeScenery } from './app/Scenery';
import { makeFoot, makeWalking } from './app/Walking';
import { makeSnowThrown, POWDER } from './app/SnowThrown';
import { makeAvalanches } from './app/Avalanches';
import { makeDriving } from './app/Driving';
import { makeLiftUp } from './app/LiftUp';
import { makeDreamLine } from './app/DreamLine';
import { makeFriends } from './app/Friends';
import { makeTeaching } from './app/Teaching';
import { watchRide } from './app/Watches';
import { Ride } from './app/Ride';
import { startGame } from './app/Start';
import { makeCampaignRide } from './app/CampaignRide';
import { builtAt, DARE, Dares } from './app/Dares';
import { copyQuietly } from './app/PassOn';
import { Rivalry } from './app/Rivalry';
import { StopLine } from './app/StopLine';
import { makeResults } from './app/Results';
import { makeRunsKept } from './app/RunsKept';
import { BestTrack } from './render/BestTrack';
import { extraFiles, Extras } from './app/Extras';
import { makeFlying } from './app/Flying';
import type { Game } from './app/Game';
import { makeHeliMenu } from './app/HeliMenu';
import { behindGap, GapWatch } from './campaign/DeepGaps';
import { MedalGhosts } from './campaign/MedalGhosts';
import type { Track } from './campaign/TrackBuilder';
import { campaignWorld } from './campaign/CampaignPlacer';
import { meetAddress, trialsFrom } from './dream/Trials';
import { StartHint } from './campaign/StartHint';
import { CarSave } from './progress/CarSave';
import { MountainMap } from './app/MountainMap';
import { SummitDecision } from './avalanche/SummitDecision';
import { AvalancheUi } from './avalanche/AvalancheUi';
import { makeSnowpack } from './avalanche/Snowpack';
import { type ZoneRisk, slideEndsRun, avalancheModes } from './avalanche/ZoneRisk';
import { freeZoneOf } from './terrain/FreerideDesigner';
import { findPad } from './input/GamepadInput';
import { Crosshair } from './foot/Crosshair';
import { buildMountainViews } from './app/MountainViews';
import { roomAddress, wholeMountain } from './app/WhichMountain';
import { iceWallPush } from './terrain/IceWallPush';
import { RockWalls } from './terrain/RockWalls';
import { tunnelWalls } from './terrain/TunnelWalls';
import { stableShadows } from './render/StableShadows';
import { OfflineApp, VERSION, newestVersion, setOff } from './app/Offline';

await newestVersion(); // (may load the page again with a newer one, now or until settle() below)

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
/** Spins and flips are wound up in the crouch and thrown from the take-off (?throw=0: driven in the air, as before). */
const throws = params.get('throw') !== '0', setupCarve = new SetupCarve();
/** Strong turns: quicker onto the edge, tighter and harder at speed (?turns=0: as they were before). */
const strongTurns = params.get('turns') !== '0';
autoPop.cleanAir = !autopilotMode && !virtualDriverMode;
/** Where the rider is and how the ride stands: all that the parts of the game share about it. */
const ride = new Ride();
const eased = (): boolean => ride.calm && ride.easy;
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
const world = campaignWorld(seed, wholeMountain(params), trialsFrom(params));
const { spline, features } = world;
// Pass roads with road gaps, the wandering car that saves the run, and heli-drop peaks (src/progress).
const carSave = new CarSave(seed, spline, features, browserStore(), SPAWN_S);
const decorate = (c: Parameters<typeof features.decorate>[0], g: Parameters<typeof features.decorate>[1]): void => { features.decorate(c, g); carSave.decorate(c, g); world.finish(c, g); };
const decorateSteps = function* (c: Parameters<typeof decorate>[0], g: Parameters<typeof decorate>[1]): Generator<void> { yield* features.decorateSteps(c, g); yield* carSave.decorateSteps(c, g); world.finish(c, g); };
const terrain = new ChunkGenerator(spline, { seed, decorate, decorateSteps, wedgeAt: features.kickerWedge, surfaceAt: (s, l) => features.surfaceAt(s, l), lipAt: (s, l) => features.lipAt(s, l), softLipAt: (s, l) => features.softLipAt(s, l), seam: world.shape,
  depthAt: (s, l) => features.snowDepth(s, l),
  floorUnder: (s, l, y, h) => features.tunnels.floorUnder(s, l, y, h, terrainHeight), tubeSnow: (s, l) => features.tubeSnow(s, l),
});
function terrainHeight(s: number, l: number): number { return terrain.heightLocal(s, l); }
/** The real run and every restart begin on the summit, where the mountain is easiest; it gets wilder with distance.
 * (?start= / ?lat= begin elsewhere for testing. The wild terrain far down belongs to the dream run that opens a visit.) */
const startS = Number(params.get('start') ?? SPAWN_S);
const startL = Number(params.get('lat') ?? SPAWN_L);
ride.start = { s: startS, l: startL };
const bus = new EventBus();
const sound = new SoundSystem(bus);
if (virtualDriverMode) sound.muted = true;
sound.volume = settings.now.sound;
// Synthwave radio: a live stream beside the game's own sound (off in tools). M mutes both.
const radio = new Radio();
const setRadio = (): void => { radio.volume = settings.now.music; radio.tune(settings.now.radio && !tooling && !DESKTOP, settings.now.station); };
setRadio();
addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code === 'KeyM') radio.muted = sound.muted;
  else if (e.code === 'KeyN') settings.set('station', stationAfter(settings.now.station, 1));
  else if (e.code === 'KeyB') settings.set('radio', !settings.now.radio);
});
/** The snow, with the lift terminals' decks to ride on laid over it (sources set once the lifts exist). */
const rideGround = new DeckGround(terrain);
const physics = new SnowboardPhysics(rideGround, strongTurns ? ARCADE_PHYSICS : OLD_TURNS, bus, features, features);
const rockWalls = rideGround.rock = physics.ragdoll.rock = new RockWalls(features, spline, (s, l) => terrain.heightLocal(s, l));
const buildings = makeBuildings({ rideGround, terrain, features, physics, bus });
const input = createInput();
const desktop = new DesktopController();
desktop.throws = throws;
desktop.strongTurns = strongTurns;
/** Phones and tablets: a pad drawn on the glass, read as the pad (?touch=1 shows it anywhere). */
const touch = !tooling && wantsTouch(params) ? new TouchControls() : null;
const virtualDriver = virtualDriverMode ? new VirtualTestDriver(physics, spline, features, bus, terrain) : null;
const flatSource: InputSource = virtualDriver ?? (autopilotMode ? new Autopilot(physics, spline, features) : desktop);
let source: InputSource = flatSource;
/** The dream line: left alone at the menu, the game rides by itself until anything is touched (?screensaver=<seconds>, 0 = never). */
const saver = new Screensaver(Math.max(0, Number(params.get('screensaver') ?? 25) || 0));
const saverCam = new DreamCamera();
const saverPage = new SaverPage();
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
const env = new Environment(scene, seed, quality.shadowMapSize, quality.shadowExtent, quality.rangeSegments, quality.name !== 'desktop', true);
if (phone) env.forPhone();
env.topY = terrain.heightLocal(SPAWN_S, SPAWN_L) + 2; // descent is measured from the peak, wherever the ride starts
// One day per 24 km of mountain, morning to morning, always perfect weather (?day=0 keeps golden hour, ?time=0..1 holds an hour).
const day = params.get('day') === '0' ? null
  : new DayCycle({ sunDir: SUN_DIR, sunHome: SUN_HOME, sun: env.sun, fill: env.fill, fog: (scene.fog as THREE.FogExp2).color, palette: PALETTE, sky: SKY_LOOK, range: env.range });
ride.day = day;
/** Each side of the mountain has the sun over its way down. */
const sunSide = world.shape ? new SunSide(world.shape, spline, env, day) : null;
const headlamp = new Headlamp(scene);
const groundGlow = makeGroundGlow();
scene.add(groundGlow);
const glowGround: GroundSample = { heightOnly: false, height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };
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
const { terrainView, powderPatch, farTerrain, farView, wholeTerrain, wholeView, mountains, railView, kickerView } = buildMountainViews({
  scene, params, seed, quality, safeLevel, world, spline, features, terrain, trailMap, decorate, decorateSteps,
  laid: seed === START_SEED && world.shape && !trialsFrom(params).winds && params.get('laid') !== '0' ? startSections : '',
});
const mountainAir = world.shape ? new MountainAir(scene, env, camera, params.get('orbit')) : null;
// The snow's shaders are what a first visit waits for longest: asked for here, the driver makes them while the rest of the
// game is put together (app/Start asks again with everything else, and finds them under way). Only once all that is written
// into them is set (the tracks above, and MountainAir adds the sea of clouds): asked for sooner they would be other shaders,
// made for nothing. Whatever they do not need comes after them: every moment before this one makes a first visit longer.
{
  const snow = [terrainView.group, ...(powderPatch ? [powderPatch.mesh] : []), ...(farView ? [farView.group] : []), ...(wholeView ? [wholeView.group] : [])], on = { hide: false, atOnce: true };
  void (post ? post.warm(snow, false, on) : warmScene(renderer, scene, camera, null, snow, false, on)).catch(console.error);
  performance.mark('start: snow asked');
}
env.raise();
carSave.attach(scene, terrain, quality.name === 'desktop');
// The best runs from each start, kept as ghosts and as a track in the snow (app/RunsKept).
const runs = makeRunsKept({
  params, seed, quality, spline, terrain, features, roads: carSave.roads, scene, camera, trailMap, physics, ride, shape: world.shape, bestTrack, toolRides: autopilotMode || virtualDriverMode,
  tricks: () => tricks, campaign: () => campaign, dares: () => dares, rivalry: () => rivalry, medalGhosts: () => medalGhosts, living: () => living, rememberRide: () => rememberRide,
  onBoard: () => !(foot.active || heliRide.active || liftRide.active || driving() || saver.on),
});
const { bestRun, ghosts, keep: keepBest } = runs;
// Riding with friends (src/net): up to eight in a room, joined by a code or ?room=CODE.
const room = new Room(new PeerNetwork(), seed, undefined, world.shape !== null);
const friends = new FriendRiders(ghosts, quality.name === 'desktop');
scene.add(friends.group);
room.onOtherMountain = (other, code, faces) => {
  const to = roomAddress(location.search, other, faces, code);
  if (to) location.search = to;
  return to !== null;
};
room.elsewhere = (code) => {
  const to = meetAddress(location.search, code);
  if (to) location.search = to;
  return to !== null;
};
room.version = VERSION;
/** The game kept on this device: rides without a connection, and newer versions fetched beside it. */
const app = new OfflineApp();
room.onNewerGame = async (code, wanted) => {
  if (!await app.fetchNewer() || !wanted()) return false;
  const to = new URLSearchParams(location.search);
  to.set('room', code);
  if (`?${to}` === location.search) location.reload(); else location.search = `?${to}`;
  return true;
};
addEventListener('pagehide', () => room.leave());
let rideTime = 0;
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
const grindFx = new GrindFx(scene, quality.name === 'desktop' ? 640 : 280);
/** The button moment of a big slam (src/physics/SlamMoment.ts): its glowing button, and time holding its breath for it. */
const moment = physics.bindings.moment, momentCue = new MomentCue(moment);
scene.add(momentCue.group);
momentCue.warm((t) => renderer.initTexture(t));
desktop.pad.moment = desktop.keys.moment = moment;
if (touch) touch.moment = moment;
const flowFree = params.get('flow') === '1';
const eyePos = new THREE.Vector3(), lookFrom = new THREE.Matrix4();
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
// Near and calm, with a bird's-eye view of the landing in big airs. ?camera=classic: the wide one from before.
const chase = new ChaseCamera(params.get('camera') === 'classic' ? DEFAULT_CHASE : CLOSE_CHASE);
if (quality.name !== 'desktop' && !phone) chase.cfg.throughTrees = false;
const firstPersonParent = camera.parent!;
let firstPersonFov = camera.fov;
// First person is the desktop riding view; ?view=third remains available for follow-cam runs.
ride.view = (params.get('view') ?? settings.now.view) === 'third' ? 'third' : 'first';
/** The view to ride in once the menu closes. */
let playView = ride.view;
let wasXR = false;
let desktopView = ride.view;
const camGround: GroundSample = { heightOnly: true, height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };
const groundAt = (x: number, z: number): number => terrain.sample(x + origin.x, z + origin.z, camGround).height - origin.y;
/** Chase camera: is this render-space point inside a boulder or outcrop? (it rises over those; for walls see chase.walls) */
const rockAt = (x: number, y: number, z: number): boolean => features.obstacleAt(x + origin.x, z + origin.z, 0.7, y + origin.y) === 'rock';
const crowns = new TreeCrowns({ project: (x, z, h, out) => spline.project(x, z, h, out), heightAt: (s, l) => terrain.heightLocal(s, l), features });
chase.crowns = (x, y, z) => crowns.inside(x + origin.x, y + origin.y, z + origin.z);
chase.walls = {
  on: (p) => features.inWall(p.x + origin.x, p.z + origin.z, 0.1, p.y + origin.y) || buildings.hits(p.x + origin.x, p.z + origin.z, 0.2, p.y + origin.y),
  off: (p, radius, out) => features.wallPush(p.x + origin.x, p.z + origin.z, radius, p.y + origin.y, out),
};
/** The names of tricks stand on the mountain, and so do the points of a combo (?bankword=0: only the names). */
const trickWords = scoreHud ? new TrickWords(competition, { spline, terrain, features, crowns }, quality.name === 'desktop', phone ? 1.2 : 1, params.get('bankword') !== '0') : null;
if (trickWords) scene.add(trickWords.group);
const wordFrame = { on: false, physics, s: 0, l: 0, tunnel: false, origin: new THREE.Vector3(), camera, view: 0, night: 0 };
function applyView(): void {
  if (xr.active) return; // the XR rig owns the camera while in a session
  if (ride.view === 'third') scene.add(camera);
  else {
    firstPersonParent.add(camera);
    camera.fov = firstPersonFov;
    camera.updateProjectionMatrix();
  }
  chase.reset();
}
function toggleView(): void {
  if (menu.open) return;
  ride.view = ride.view === 'third' ? 'first' : 'third';
  if (ride.mouse) aimLook();
  if (xr.active) { comfort.blink(); xr.rig.resetDrone(); }
  applyView();
}
/** The view button: C, Y on the pad, the view key on a phone. */
function pressView(): void {
  if (menu.open) return;
  if (viewAfterPress(ride.view, scoreOn) !== ride.view) toggleView();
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
xr.input.throws = throws;
xr.input.strong = strongTurns;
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
  ride.calm = xr.calm = on;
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
  if (wasXR) ride.view = ride.calm ? 'third' : 'first';
  flow.begin(false); // the start is built while the player gets settled
};
xr.onChoice = (what) => {
  if (what === 'dare') {
    const later = 'It waits in the menu, for when you take the headset off.';
    xr.tell('Your run is saved', later);
    void copyLast().then((said) => { if (said) xr.tell(said, `Paste it to your friend.\n${later}`); });
    return;
  }
  if (what === 'leave') { void xr.manager.current?.end(); return; }
  if (what !== 'on') { vrRide.ride = what; xr.recalibrate(); return; }
  xr.resume();
  // On from a standstill: a view that starts at speed out of the dark is the worst jolt there is.
  const s = physics.state;
  if (!xr.riding || ride.atHeli || ride.over || flow.state !== 'run' || foot.active || s.crashed || s.holding || avalanches.held()) return;
  const y = s.position.y;
  getUpSpot(getUpWorld, ride.s, ride.l, 0, getUpGs, getUpAt, y);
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
menu.setApp(app);
document.addEventListener('visibilitychange', () => { if (!document.hidden && menu.open) app.look(); });
if (!useMenu) { document.body.appendChild(vrButton); Object.assign(vrButton.style, { position: 'fixed', bottom: '20px', left: '20px', zIndex: '20' }); }

// --- Floating origin: render space = world - origin, re-centred every 1 km. ---------------
const origin = new THREE.Vector3();
const ORIGIN_RADIUS = 1000;

// --- Off the board: walking and snowballs (src/foot) -------------------------------------------
/** The snowmobiles that stand waiting on the mountain (src/sled); made with the rest of them below. */
let sledPark: SledPark | null = null;
const foot = makeFoot({
  rideGround, buildings, features, room, friends, spray, desktop, trailMap, sound, xr, renderer, physics, tricks, sledPark: () => sledPark, padPlay: () => padPlay, crosshair: () => crosshair,
});
// The campaign as it is ridden, and friends' mini games (app/CampaignRide).
const tracks = makeCampaignRide({
  params, tooling, room, friends, competition, sound, bus, tricks, physics, ride, menu, xr, comfort, carSave, renderer, scene, origin, spline, terrain, features, foot, saver, mountains,
  backOnBoard, placePicked: () => { sittings++; }, // (who picks a place wants that one: no dream first)
  flow: () => flow, heliRide: () => heliRide, liftRide: () => liftRide, padPlay: () => padPlay, result: (card) => results.track(card), words: () => rivalry.words,
});
const { campaign, scoreBook, lineOfDay, games, goingTo, bigWords, again: rideAgain, rideFrom } = tracks;
// "Beat my run": the best run on a track as a link, and the one this page was opened with (app/Dares).
const trackGround = { y: (s: number): number => spline.y(s), over: (t: Track, s: number, l: number): number => features.over(t, s, l) };
const dares = new Dares(campaign, bestRun, trackGround, () => room.name, builtAt(),
  { seed, faces: world.shape !== null, print: runs.openPrint, go: tracks.startAt }, runs.lastRun);
// A ghost for every medal of a track, riding the way that earns it.
const medalGhosts = new MedalGhosts(trackGround);
void medalGhosts.load().then(runs.medalsHere);
// Whoever stops, wherever that is, can send the ride before to a friend; and a friend's ride is there to be beaten.
const rivalry = new Rivalry(runs.lastRun, { say: bigWords, bank: () => { tricks.bank(); runs.lastRun.count(tricks.score); }, result: (card) => results.rival(card) });
const stopLine = new StopLine(dares, keepBest, !!touch);
/** The link on the clipboard, from inside the headset. (No box to copy it from can be seen in there: where the browser won't, it waits in the menu.) */
const copyLast = async (): Promise<string> => { const link = dares.last(); return link && await copyQuietly(link.url) ? 'Link copied' : ''; };
xr.offer = () => { keepBest(); return dares.fresh ? { text: DARE, about: `This run: ${dares.own!.title}, saved.` } : null; };
buildings.add(tracks.marks);
// What the levels bring: jackets, boards, snow trails (progress/Ladder). Chosen in the menu, worn in every view.
const wardrobe = new Wardrobe(browserStore(), () => campaign.rider);
wardrobe.allOpen = params.has('unlock');
const dress = new Dress(wardrobe, riderModel, rig.board, spray);
wardrobe.onChange = () => dress.update();
dress.update();
menu.setLooks(wardrobe, (kind) => { if (kind === 'trail') spray.land(renderPos, 7, 1); });
const startHint = new StartHint();
const gapWatch = new GapWatch(), wedged = new Wedged(), pinned = new Pinned(), sunk = new Sunk();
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
  if (!canPickTime() || ride.over || flow.state !== 'hold' || !physics.state.holding) return;
  timePick.step(by);
  if (room.state === 'in') room.broadcast(timePick.message());
};
addEventListener('keydown', (e) => { if (e.code === 'KeyT' && !e.repeat) pickTime(); });
menu.onTime = pickTime;
menu.timeOfDay(timePick.name, '');
menu.onRestart = () => { flow.restart(); };
menu.onResetGhosts = runs.forget;
// Settings > Export ghosts: every kept run as a file, the one being ridden included.
menu.onExportGhosts = () => { keepBest(); return exportRuns(); };
// Settings > Save code: medals, level and best runs, to take along to another device.
menu.setSave(new SaveDesk(browserStore(), deviceStorage(), { book: scoreBook, car: carSave.progress, scores: competition, runs: bestRun, looks: wardrobe, name: () => room.name, keep: keepBest }));

const crosshair = new Crosshair();
const lookDir = new THREE.Vector3();
scene.add(foot.mesh, foot.body, foot.arc, foot.snowmen.mesh, foot.snowmen.noses);
const { toggleFoot, updateFoot, ...walking } = makeWalking({
  foot, ride, physics, spline, tricks, menu, liftRide: () => liftRide, sledRide: () => sledRide, flow: () => flow, saver, xr, comfort, rig, riderModel, desktop, camera, origin,
  driving: () => driving(), offSled: () => offSled(), markStep, rescueHeld: () => avalanches.held(), rideTime: () => rideTime,
});

// --- Run state ----------------------------------------------------------------------------
const loc = new Float64Array(2);
/** Everyone else's tracks in the snow: slot k ghost k, from FRIEND_TRACKS on the friends in the room. */
const FRIEND_TRACKS = GHOSTS, trackAt = new Float64Array(2);
const riderTracks = new RiderTracks((x, z) => {
  spline.project(x, z, ride.s, trackAt);
  return POWDER[features.surfaceAt(trackAt[0]!, trackAt[1]!)] ?? 0;
}, origin, FRIEND_TRACKS + 7);
trailMap.carry(riderTracks);
// Each kicker's crew left its tracks round it: cut in with everyone's (they stay in the snow with them).
kickerView.mark = (x0, z0, x1, z1, w, d, h) => riderTracks.mark(x0, z0, x1, z1, w, d, h);
ghosts.tracks = riderTracks;
friends.tracks = riderTracks;
friends.firstTrack = FRIEND_TRACKS;
friends.snow = foot.snow;
// Ripple trails on open water behind everyone who skims a pond (slot 0 you, then RiderTracks' riders). ?wake=0 turns it off.
const wakeAt = new Float64Array(2), wakeGs: GroundSample = { heightOnly: true, height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };
const wake = params.get('wake') === '0' ? null : new WaterWake((x, z) => {
  spline.project(x, z, ride.s, wakeAt);
  return features.waterAt(wakeAt[0]!, wakeAt[1]!) > 0.5;
}, (x, z) => terrain.sample(x, z, wakeGs).height, quality.name === 'desktop' ? 192 : 96, FRIEND_TRACKS + 8);
if (wake) { scene.add(wake.mesh); riderTracks.wake = wake; }
const rememberRide = params.get('remember') === '1' || !(autopilotMode || virtualDriverMode);
const { living, vehicles, heli, heliStop, heliBoard, liftRide, tunnelProps, iceView, ...scenery } = makeScenery({
  params, quality, useMenu, touch: !!touch, scene, camera, renderer, origin, spline, features, terrain, rideGround, buildings, mountains, whole: !!world.shape,
  physics, ride, carSave, campaign, room, friends, ghosts, bestTrack, riderTracks, bus, day, rememberRide, drawnAt: (s, l) => terrainView.drawnAt(s, l),
  flow: () => flow, sledPark: () => sledPark, normal: () => gs.normal, sluff: () => thrown.cut.sluff, buzz: (strength, time) => avalanches.buzz(strength, time),
});
const evLipBreak = { time: 0 };
/** The last physics step, for the picture between two steps (src/app/BoardDrawn). */
const last = new LastStep(physics), prevPos = last.pos;
function markStep(): void { last.mark(); }
const controlToe = new THREE.Vector3();
const gs: GroundSample = { height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };

const results = makeResults({
  ride, carSave, competition, room, tricks, dares, xr, comfort, trailToe, trailHeel, shown: !virtualDriverMode, keepBest, debrief: () => avalanches.debrief(),
});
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
  ride.look = yawOf(Math.sin(h), -Math.cos(h));
  if (speed >= 0) physics.reset(w[0]!, w[1]!, Math.sin(h), -Math.cos(h), speed);
  else physics.resetEdgeHold(w[0]!, w[1]!, Math.sin(h), -Math.cos(h));
  ride.s = ride.fromS = atS;
  ride.l = atL; // (the mountain is built round here before the first step of the ride)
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
  ride.over = false;
  results.hide();
  loop.restart();
  extras.placed(atS, atL);
}

// The sitting: an optional dream run on the wildest face, waking on the summit for the real one-life run.
const veil = new DreamVeil();
// Avalanche stage 1: the summit bulletin, the guided line choice and the debrief (?avy=0 turns it off).
const briefing = avalancheModes(params).briefing;
const avyDay = 0;
/** Risk flags on the zones (avalanches.zoneRisk, made at the end of this file; the first sitting begins before it). */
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
const keyDown = (code: string): boolean => desktop.isDown(code);
const getUpWorld: GetUpWorld = { toWorldXZ: (s, l, out) => spline.toWorldXZ(s, l, out), obstacleAt: (x, z, r, at) => features.solidAt(x, z, r, at) ?? (sledPark?.hits(x, z, r) || buildings.hits(x, z, r, at) ? 'obstacle' : null), ground: terrain };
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
    const at = campaign.track ? own! : ride.calm && !told && !(ride.dropAt && dares.begin(ride.dropAt)) ? CALM_START : own ?? ride.dropAt ?? (told ? { s: startS, l: startL } : carSave.startPoint());
    heliRide.end();
    leaveLift();
    ride.start = at;
    keepBest(); // the run left behind, before its score is cleared
    ride.jumped = false;
    ride.atHeli = false;
    heliStop?.begin();
    runs.begin(at);
    // In a room every rider has a start spot of their own, side by side across the hill.
    placedSpot = room.spot;
    if (at.s === SPAWN_S && at.l === SPAWN_L) markSummit(riderTracks, (s, l, out) => spline.toWorldXZ(s, l, out), at.s, at.l);
    offSled();
    if (campaign.track || ride.calm) sledPark?.clear(); else if (!pilot.jumping) { sledRide?.forget(); sledPark?.begin(at.s, at.l); }
    placeRider(at.s, startSpot(getUpWorld, at.s, at.l, room.spot, getUpGs), autopilotMode || virtualDriverMode ? 6 : -1);
    if (flatSource instanceof Autopilot) { flatSource.line = campaign.track ? (s) => campaign.run!.middle(s) : null; flatSource.stylish = autoPop.cleanAir = campaign.track !== null; setAutoPop(); }
    timePick.own = campaign.track?.def.day ?? -1;
    if (weather) weather.own = campaign.track ? campaign.track.def.snow ?? 0 : -1;
    tracks.begin();
    ride.easy = !campaign.track || vrRide.firstMinute;
    setAutoPop();
    if (campaign.track || ((placed || autopilotMode || virtualDriverMode) && !params.has('car')) || ride.calm) carSave.idle(); else carSave.beginRun(at.s, at.l);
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
    backOnBoard(wrapAngle(spline.heading(ride.s, ride.l) + fallYaw) * -INTO_LINE, getUpSpeed(physics.crash.speed));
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
  if (!there) { if (buildings.under()) { at[0] = ride.s; at[1] = ride.l; at[2] = turn; } else getUpSpot(getUpWorld, ride.s, ride.l, turn, getUpGs, getUpAt, y); }
  campaign.rescue(at);
  // (riding freely: out of a track's gorge one stands up behind it, as on the track itself)
  if (!campaign.track) { const on = behindGap(at[0]!, at[1]!, terrainHeight); if (on > at[0]!) { at[0] = on; y = Infinity; } }
  const h = spline.heading(at[0]!, at[1]!) + at[2]!;
  spline.toWorldXZ(at[0]!, at[1]!, getUpXZ);
  physics.getUp(getUpXZ[0]!, getUpXZ[1]!, Math.sin(h), -Math.cos(h), eased() ? Math.min(speed, 4) : speed, 1, y);
  markStep();
  tricks.bailText = null;
  ride.look = yawOf(Math.sin(h), -Math.cos(h));
  trailToe.break();
  trailHeel.break();
  lastTrail.set(Infinity, 0, 0);
  // Headset: the view goes dark and opens again looking the way the board now points (among trees: into the gap), never turning in sight.
  if (xr.active) { comfort.reset(ride.look); comfort.blink(); glide.snap(); xr.input.gotUp(); }
}
/** Start (or, on entering or leaving VR, re-start) from the top: the dream only ever opens the first run of a visit. */
function beginSitting(): void {
  if (ride.dropAt && !dares.begin(ride.dropAt)) ride.dropAt = null; // (a friend's ride to beat waits at its own start, in the headset too)
  flow.begin(dreamPolicy.shouldDream({
    override: dreamOverride(), tooling, vr: xr.active, firstRun: sittings++ === 0,
  }));
}

const canvas = renderer.domElement;
const { aimLook, ...looking } = makeLooking({ ride, physics, desktop, xr, summit, summitPointer, settings, foot, rig, canvas, controlToe, fallYawAt, callMenu });

// A fall plays out until the body lies still, then the rider is quickly back on the board and the run goes on
// (the unbanked tricks are lost). Only an avalanche burial ends the run (slideEndsRun), in every mode.
// VR blinks over to the level drone view and watches the fall from there: no tumbling view.
bus.on('bail', () => {
  const v = physics.state.velocity, f = physics.state.forward;
  fallYaw = v.x * v.x + v.z * v.z > 1 ? yawOf(v.x, v.z) : yawOf(f.x, f.z);
  if (xr.active && !(ride.calm && ride.view === 'third')) { comfort.blink(); xr.rig.resetDrone(); } // (the calm view just glides to a stop)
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
bus.on('strapIn', (e) => { if (e.from !== 'Flamingo') { thrown.slam(e.perfect); rig.thump(); } });
bus.on('rockTouch', (e) => {
  const st = physics.state;
  living?.reactions?.rock(st.position.x, st.position.y, st.position.z, st.velocity.x, st.velocity.z, e.strength);
});
bus.on('dropIn', () => riderModel.kick(0.5));
bus.on('edgeSave', () => riderModel.kick(0.35));
bus.on('land', (e) => {
  riderModel.land(e.impactSpeed);
  thrown.landed(e.impactSpeed);
  living?.reactions?.land(ride.s, ride.l, e.impactSpeed, physics.state.velocity.x, physics.state.velocity.z);
});
// The headset controllers feel what the pad feels (RideHaptics): no landing thump, one hit for a real fall.
bus.on('bail', () => { if (xr.active) xr.haptics.hit(renderer.xr.getSession()); });
bus.on('rockTouch', (e) => { if (xr.active) xr.haptics.warn(renderer.xr.getSession(), e.strength, 0.15); });
// Xbox pad on the flat screen: menu buttons and rumble (?rumble=0 turns the rumble off).
const padPlay = new GamepadPlay(desktop.pad, bus, physics);

// --- The helicopter: from the start up into the air, and down to wherever you want to ride (app/Flying) ---
const pilot = makeFlying({
  ride, physics, desktop, padPlay, touch, spline, camera, renderer, xr, comfort, tricks, campaign, room, foot, saver, summit, flow, goingTo, heli, heliRide, liftRide,
  trailToe, trailHeel, trailMap, markStep, applyView,
});
// --- Carried along: the snowmobile (src/app/Driving), and up again on the gondola or the chairlift (src/app/LiftUp) ---
const cutTracks = (): void => { trailToe.break(); trailHeel.break(); trailMap.lift(); };
const { driving, takeSled, offSled, leaveSled, updateSled } = makeDriving({
  ride, sledRide, physics, flow, spline, tricks, campaign, menu, saver, foot, heliRide, liftRide, summit, xr, renderer, camera, origin, chase, comfort, rig, riderModel, desktop, padPlay,
  slide: () => avalanches.slide, rescueHeld: () => avalanches.held(), keyDown, keepBest, markStep, applyView, cutTracks,
});
const { updateLift, carryLift, leaveLift } = makeLiftUp({
  ride, liftRide, physics, flow, spline, tricks, campaign, room, menu, saver, foot, heliRide, summit, goingTo, xr, renderer, chase, comfort, desktop, padPlay,
  scripted: autopilotMode || virtualDriverMode, driving, slide: () => avalanches.slide, rescueHeld: () => avalanches.held(), keyDown, keepBest, markStep, applyView, cutTracks, forgetTrail: () => { lastTrail.set(Infinity, 0, 0); },
});

padPlay.gain = Number(params.get('rumble') ?? settings.now.rumble);

const heliRider = { s: 0, l: 0, speed: 0, grounded: false, crashed: false };
/** The sound is turned down while everything stands still. */
let hushed = false;
/** World yaw of straight down the mountain at s. */
function fallYawAt(s: number, l: number): number { const h = spline.heading(s, l); return yawOf(Math.sin(h), -Math.cos(h)); }
/** How far a get-up turns from the way the fall went toward the fall line (0 = keep it, 1 = straight down). */
const INTO_LINE = 0.55;
/** Speed back on the board, m/s: most of the speed the fall began at is kept, so the line rolls on instead of starting from a stand. */
function getUpSpeed(fallSpeed: number): number { return Math.max(8, Math.min(15, fallSpeed * 0.7)); }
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
    if (ride.atHeli || menu.open && !saver.on && (room.count === 0 || physics.state.holding)) return;
    markStep();
    if (liftRide.active) return;
    if (heliRide.active) {
      if (heliRide.step(dt, physics.state.position, physics.state.velocity)) pilot.jumpOff();
      else { physics.state.forward.copy(heliRide.nose); if (heliRide.blind) markStep(); }
      return;
    }
    if (driving()) {
      const st = physics.state;
      const off = sledRide!.step(dt, st.position, st.velocity);
      vehicles?.pushRider(sledRide!.drive.position, sledRide!.drive.velocity);
      buildings.meetSled(dt, sledRide!.drive);
      st.forward.copy(sledRide!.nose);
      st.time += dt; // (the ghosts ride on)
      ride.inTunnel = sledWorld.inTunnel;
      if (!world.shape || !mountains[0] || mountains[0].failed) features.tunnels.warmAhead(ride.s, ride.l);
      flowSignals.crashed = flowSignals.settled = flowSignals.lying = flowSignals.holding = flowSignals.fatal = false;
      flow.update(dt, flowSignals);
      if (off) leaveSled();
      return;
    }
    sledRide?.roll(dt);
    // On foot in a rescue, or walking about: the board is off, the walker is moved per frame.
    if (avalanches.held() || foot.active) return;
    const fallen = physics.state.crashed;
    if (!fallen) {
      if (source === desktop && ride.mouse) looking.steer(dt);
      else desktop.setGaze(null);
      source.sample(dt, input);
      if (menu.open && !saver.on) input.edge = input.foreAft = input.pop = input.windup = input.grab = input.compression = 0;
      if (ride.flightHands) {
        ride.flightHands = !xr.active && !physics.state.grounded && heliRide.input.stillFlying(keyDown);
        if (ride.flightHands) pilot.letHang(input);
      }
      // Headset start: stepping the lead foot forward into the riding stance drops in.
      if (xr.active && physics.state.holding) xr.holdInput(input);
      // Choosing a line: no drop-in until one is committed (a drop-in attempt is the commit).
      summit.gateInput(input);
      campaign.gate(input, physics.state.holding);
      if (dropNext && physics.state.holding) input.pop = 1;
      dropNext = false;
      setupCarve.apply(dt, physics.state, input);
      if (autoPop.cleanAir) autoPop.apply(dt, physics.state, rideGround, input);
    }
    physics.step(input, dt);
    if (eased() && !physics.state.crashed) easySpeed(physics.state.velocity, vrRide.topSpeed, dt);
    // Sleds, the snowcat and the set-down heli are solid: put back outside, carried along if they move into you.
    if (!physics.state.crashed && !physics.state.rail) {
      if (!campaign.track) { vehicles?.pushRider(physics.state.position, physics.state.velocity); sledRide?.pushRider(physics.state.position, physics.state.velocity); }
      heli?.push(physics.state.position, physics.state.velocity);
    }
    ride.inTunnel = tunnelWalls(features.tunnels, spline, terrainHeight, physics.solid, ride.s);
    let held = false;
    if (world.shape && !ride.inTunnel) { held = pinned.step(dt, iceWallPush(features, spline, terrainHeight, physics.solid, ride.s), physics.speed, physics.state); rockWalls.hold(physics, ride.s); held ||= rockWalls.held; }
    buildings.meetRider(dt);
    extras.step(dt);
    // (on the mountain with every face its own thread lays them out, all of them)
    if (!world.shape || !mountains[0] || mountains[0].failed) features.tunnels.warmAhead(ride.s, ride.l);
    crew.touch(dt);
    if (!physics.state.holding) desktop.setDropIn(false);
    telemetry.step();
    // Frontside and backside go by which foot leads.
    TrickTracker.stance = xr.active && xr.input.stance.side !== 'regular' ? -1 : 1;
    if (!fallen) tricks.update(dt, physics.lastCarving, physics.butter);
    physics.bindings.charged = tricks.energy >= 1 || flowFree;
    tracks.step(dt, fallen);
    if (!campaign.track && flow.state === 'run' && gapWatch.step(dt, ride.s, ride.l, physics.state.grounded && !physics.state.rail && !fallen, terrainHeight)) backOnBoard(0, 8);
    else if (!campaign.track && flow.state === 'run' && !ride.inTunnel && sunk.step(dt, ride.s, ride.l, physics.state, terrainHeight) && wayOut(getUpWorld, ride.s, ride.l, getUpGs, getUpAt)) backOnBoard(getUpAt[2]!, 8, getUpAt);
    // (in a tunnel there is a way on, and no roof to be put on)
    else if (!campaign.track && flow.state === 'run' && wedged.step(dt, ride.s, ride.l, (physics.shoving || physics.atRock || held) && !fallen && !ride.inTunnel, physics.atRock || held) && wayOut(getUpWorld, ride.s, ride.l, getUpGs, getUpAt)) backOnBoard(getUpAt[2]!, 8, getUpAt);
    // Pulled in and stopped at the car: the run is saved (and ends without a fall).
    if (flow.state === 'run' && carSave.step(dt, ride.s, ride.l, physics.speed, physics.state.grounded, fallen)) loop.endRun('quit');
    // Stopped beside the waiting helicopter: the menu opens there.
    if (heliStop && !campaign.track && !ride.calm && flow.state === 'run' && !menu.open && !saver.on && avalanches.slide.phase === 'none') {
      heliRider.s = ride.s; heliRider.l = ride.l; heliRider.speed = physics.speed; heliRider.grounded = physics.state.grounded; heliRider.crashed = fallen;
      if (heliStop.update(dt, heliRider, carSave.active ? carSave.run.current?.road ?? null : null)) heliMenu.stop();
    }
    // Dream -> summit -> run; after a fall, a short beat once the rider has come to rest, then the result.
    const k = physics.crash;
    flowSignals.crashed = fallen;
    flowSignals.settled = k.settled;
    flowSignals.lying = physics.state.grounded && k.slideSpeed < 1;
    flowSignals.crashTime = k.time;
    flowSignals.holding = physics.state.holding;
    flowSignals.fatal = slideEndsRun(avalanches.slide.phase) || virtualDriverMode;
    // Caught in a slide: the run waits for the swim (on top, ride on; buried, the fall plays out).
    if (!avalanches.slide.swimming) flow.update(dt, flowSignals);
  },
  render: (a) => renderFrame(a),
  onRunEnd: results.runOver,
});

// --- Per-frame (render) ----------------------------------------------------------------------
const renderPos = ride.at, travel = ride.travel;
const trailP = new THREE.Vector3();
const focus = new THREE.Vector3();
const lastTrail = new THREE.Vector3(Infinity, 0, 0);
let lastNow = performance.now(), frameNow = lastNow;

const thrown = makeSnowThrown({ ride, physics, features, foot, sledRide, renderer, camera, origin, gs, spray, grindFx, trailMap, trailToe, trailHeel, lastTrail, wake, powderPatch, stoneUnder: (s, l, y) => terrainView.stoneUnder(s, l, y) });
const glow = makeGlow({ ride, tricks, menu, xr, camera, origin, terrain, board: rig.board, riderModel, groundGlow, glowGround, headlamp, always: flowFree });
const drawn = makeBoardDrawn({ ride, last, physics, input, xr, gs, rig, riderModel, foot, liftRide, heliRide, sledRide, cut: thrown.cut });
const cameras = makeCameras({
  ride, physics, input, features, spline, terrain, xr, camera, chase, loop, moment, momentCue, desktop, touch, source: () => source, board: rig.board,
  foot, liftRide, heliRide, sledRide, saver, heli, room, comfort, origin, groundAt, rockAt, controlToe, orbit: params.has('orbit'),
});
const posed = makeRiderPosed({ ride, physics, input, xr, renderer, riderModel, board: rig.board, foot, liftRide, sledRide });

function renderFrame(alpha: number): void {
  const now = performance.now();
  // The displayed frame's own clock, the one the physics runs by. The wall clock also counts how late in its
  // frame the code got going, which made everything following the rider tremble by a centimetre or two.
  const dt = Math.min(0.1, Math.max(0, frameNow - lastNow) / 1000);
  lastNow = frameNow;
  const s = physics.state;
  if (liftRide.active) carryLift(dt);

  spline.project(s.position.x, s.position.z, ride.s, loc);
  ride.s = Math.max(0, loc[0]!);
  ride.l = loc[1]!;
  const underWay = !ride.over && (flow.state === 'run' || flow.state === 'crash');
  const rideDt = Math.max(0, s.time - rideTime);
  rideTime = s.time;
  if (underWay) { runs.record(); rivalry.frame(ride.s, competition.comboText); }
  // The best line lies behind the best ghost as it rides it, and nowhere without one (in a room, or a line kept untimed).
  bestTrack.update(ride.s, room.count === 0 ? ghosts.lineEnd() : -Infinity);
  // Well behind what anything still asks about (an avalanche's crown, zones just ridden through): a
  // chunk dropped too early is generated again on every frame that samples it.
  terrain.evictBefore(ride.s - 640, ride.l, 2400);
  farTerrain.evictBefore(ride.s - 640, ride.l, 3200);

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
  ghosts.update(dt, underWay ? rideDt : 0, ride.s, origin, room.count === 0 && (underWay || (flow.state === 'hold' && !ride.over)), underWay);
  resort.stream(features, spline, terrain, ride.s, ride.l, origin);
  for (let i = 0; i < mountains.length; i++) mountains[i]!.follow(ride.s, ride.l);
  terrain.prefetch(ride.s, ride.l);
  terrainView.update(ride.s, ride.l);
  farView?.update(ride.s, ride.l);
  wholeView?.update(ride.s, ride.l);
  if (wholeTerrain?.source) wholeTerrain.prefetchRound(ride.s, ride.l); // (what the helicopter flies by where nothing finer is made)
  railView.aloft = heliRide.active;
  railView.update(ride.s, ride.l);
  kickerView.update(ride.s, ride.l);
  tunnelProps.update(ride.s, ride.l);
  iceView?.update(ride.s, ride.l);
  carSave.frame(dt, ride.s, ride.l, origin, xr.active);

  renderPos.lerpVectors(prevPos, s.position, alpha).sub(origin);
  const aloft = heliRide.active || liftRide.active, onSled = driving(), borne = aloft || onSled;
  gs.ifReady = glowGround.ifReady = camGround.ifReady = borne; // (it flies faster than the snow under it may be made: never wait for it)
  gs.probeY = s.position.y + 1.5;
  rideGround.sample(s.position.x, s.position.z, gs); // (a deck or a roof they ride on is no powder)
  // (not made yet: as high as the coarser rings have it, never an unknown that would end up in the haze or the camera)
  if (aloft && gs.height !== gs.height) { const h = heliRide.flight.world.height(s.position.x, s.position.z); gs.height = h === h ? h : s.position.y - 40; gs.normal.set(0, 1, 0); }
  if (onSled && gs.height !== gs.height) { gs.height = s.position.y; gs.normal.copy(sledRide!.drive.up); }
  if (borne) travel.copy(liftRide.active ? liftRide.ahead : aloft ? heliRide.nose : sledRide!.nose);
  else if (s.velocity.lengthSq() > 0.25) travel.copy(s.velocity).normalize();
  else if (!s.crashed) travel.copy(s.forward); // (a fallen board points anywhere: keep looking the way the fall went)
  drawn.surf(dt, alpha);
  // Driving: where they stand on the snowmobile. (Getting on and off they are eased over.)
  if (onSled) sledRide!.seat(alpha, origin, renderPos);
  sledRide?.hopping(dt, renderPos, origin);
  // Walking: everything that follows the rider follows the walker (the board is laid back where it was left, see park).
  if (foot.active) foot.place(renderPos, xr.active ? null : travel, origin);

  const firstPersonDesktop = !xr.active && ride.view === 'first';
  if (firstPersonDesktop) {
    // Keep the mouse's world-space gaze fixed while the slope and board turn underneath it.
    rig.lookYaw = -wrapAngle(ride.look - yawOf(travel.x, travel.z));
  }

  // Standing in the start hold the board lies across the hill; the rider (and the headset's view)
  // faces down the fall line, over the toes.
  if (s.holding) drawn.holdDown.crossVectors(s.forward, gs.normal).setY(0).normalize();
  const viewDir = s.holding && xr.active ? drawn.holdDown : travel;
  // The headset's view holds still through a fall, and goes dark just before the rider is up again.
  if (xr.active && s.crashed && flow.upIn < 0.5) comfort.endRun();
  const viewYaw = yawOf(viewDir.x, viewDir.z);
  if (!xr.stopped) comfort.update(dt, s.crashed ? comfort.yaw : ride.calm ? glideYaw(fallYawAt(ride.s, ride.l), viewYaw) : viewYaw, physics.pace);
  // The whiteout between dream and summit: a page overlay on desktop, the comfort fade in the headset.
  if (xr.active) comfort.fade = Math.max(comfort.fade, flow.veil);
  else if (flow.dreaming) comfort.fade = 0; // waking is white, never the dark of a real fall
  veil.update(xr.active ? 0 : flow.veil, flow.state === 'dream' && !xr.active);
  overlay.update(comfort.vignette, Math.max(comfort.fade, xr.veil));
  const flying = !s.grounded && !s.rail && !s.crashed && !borne;
  drawn.lay(dt, alpha, flying, aloft, onSled);
  trickView.mode = parseTrickCam(params.get('trickcam')) ?? settings.now.trickCam;
  if (ride.calm) trickView.mode = 'off'; // the calm ride never turns the view with a trick
  // In VR the body itself turns the view through spins (input.turn): only flips are added there. (Thrown, the body stays and the view goes round.)
  trickView.update(dt, flying && !s.crashed, s.spinAngle, s.crashed ? 0 : drawn.attitude.flip, drawn.attitude.axis, xr.active && !input.thrown);
  if (!xr.active && ride.view === 'first') rig.turnView(trickView);
  crew.update(dt, frameNow);
  competition.update(room, dt);
  tracks.frame(dt);
  if (scoreHud) {
    const on = scoreOn && !menu.open && !flow.dreaming;
    scoreHud.update(now / 1000, on && !xr.active, on && (xr.active || scoreQuads));
    wordFrame.on = scoreParam !== false && settings.now.words && !menu.open && !flow.dreaming; // (part of the mountain: in the clear view too)
    wordFrame.s = ride.s; wordFrame.l = ride.l; wordFrame.tunnel = ride.inTunnel; wordFrame.origin.copy(origin);
    wordFrame.view = xr.active ? 0 : Math.tan((camera.fov * Math.PI) / 360) * camera.aspect;
    wordFrame.night = ride.dark;
  }
  if (foot.active) swingCloth(dt, foot.walker.vx, 0, foot.walker.vz);
  else swingCloth(dt, s.velocity.x, s.velocity.y, s.velocity.z); // hem and hood, in either view
  drawn.bend(onSled);
  // VR: hold both hands above the head (or press C) to switch views, with a comfort blink.
  if (xr.active && xr.rig.toggleRequested) {
    xr.rig.toggleRequested = false;
    ride.view = ride.view === 'third' ? 'first' : 'third';
    comfort.blink();
    xr.rig.resetDrone();
  }
  // VR starts in first person (body-tracked riding); desktop goes back to its own view afterwards.
  if (xr.active !== wasXR) {
    wasXR = xr.active;
    if (wasXR) { menu.hide(); framing.update(0, camera, 0, true); desktopView = ride.view; ride.view = ride.calm || params.get('view') === 'third' ? 'third' : 'first'; }
    else { ride.view = desktopView; applyView(); }
  }
  const third = ride.view === 'third' || (xr.active && s.crashed);
  cameras.lens(third);
  // First person shows the rider's own mittens, red sleeves, jacket and legs over the board.
  rig.pov.setVisible(firstPersonDesktop);
  riderModel.root.visible = third;
  // (seen from the helicopter, the rider has a body in either view)
  if (heli && heli.view > 0.15) { rig.pov.setVisible(false); riderModel.root.visible = true; }
  drawn.rodeP.copy(rig.board.position); drawn.rodeQ.copy(rig.board.quaternion);
  rig.grips = onSled ? sledRide!.grips : null;
  const walk = walking.stride(dt);
  if (firstPersonDesktop && walk) rig.walkPov(dt, walk, foot.body, ride.look, foot.pitch);
  else if (firstPersonDesktop) rig.updatePov(dt, travel, !s.grounded && !s.rail, input.grab, s.grabKind ?? '', physics.bindings);
  // Following behind, the camera flies through the snow the board has just thrown: thin it out near the lens and over the rider.
  spray.setChaseView(third ? renderPos : null);
  if (third) {
    posed.frame(dt, drawn.edge, drawn.attitude.flip, drawn.forward, aloft, onSled, walk);
  }
  cameras.frame(dt, third, aloft, onSled);
  lookThrough(third && !xr.active && !aloft && chase.cfg.throughTrees ? camera.position : null, renderPos);
  trickWords?.update(dt, wordFrame); // (with the camera in its place)
  heliMenu.update(dt);
  if (ride.calm && !xr.stopped) {
    glide.update(dt, renderPos.x + origin.x, renderPos.z + origin.z, s.velocity.x, s.velocity.z, comfort.yaw, xr.input.stance.headHeight, glideGround);
    glideAt.set(glide.x - origin.x, glide.y - origin.y, glide.z - origin.z);
    if (vrRide.firstMinute && xr.riding && !xr.paused && !s.holding && physics.speed > 1 && (minute += dt) > FIRST_SECONDS) { vrRide.minuteDone(); xr.stop('minute'); }
  }
  if (xr.active && xr.stopped !== hushed) { hushed = xr.stopped; sound.volume = settings.now.sound * (hushed ? 0.12 : 1); }
  if (xr.active) xr.rig.update(renderPos, comfort.yaw, xr.input.stance, xr.input.body, dt, walk ? foot.soles : rig.bindings(ride.view === 'first' && trickView.turning), walk ? foot.hips : null);
  if (xr.active && ride.view === 'first' && !foot.active) rig.stuntInHands(dt, physics.bindings.stunt, xr.rig.body);
  // VR flips: the whole player space turns over about the rider's hips, with the board.
  if (xr.active && ride.view === 'first' && trickView.turning) {
    const d = xr.rig.dolly;
    d.position.sub(rig.overAt).applyQuaternion(trickView.q).add(rig.overAt);
    d.quaternion.premultiply(trickView.q);
  }
  xr.holding = s.holding && !s.crashed && !ride.over && !campaign.done; // (stopped below a track's finish is no new start)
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

  thrown.spray(dt, now, onSled, drawn.sink, drawn.plane);
  vehicles?.setNight(day ? day.night : 0);
  {
    // How dark it is round the rider: deep in a tunnel, as dark as night (eased, so no flicker).
    ride.tunnelDark += ((aloft ? 0 : features.tunnels.darkAt(ride.s, ride.l, s.position.y + 1, terrain.heightLocal(ride.s, ride.l))) - ride.tunnelDark) * Math.min(1, dt * 4);
    camGround.probeY = glowGround.probeY = gs.probeY = s.position.y + 1.5;
  }
  glow.frame(dt, now, onSled);
  scenery.frame(dt, now, onSled, underWay);
  if (onSled) shadeContact(sledRide!.at, sledRide!.q, sledRide!.high ? 0.5 : 1);
  else shadeContact(rig.board.position, rig.board.quaternion, foot.active || s.crashed ? 0 : 1);
  thrown.tracks(dt, now, aloft, onSled);

  focus.copy(renderPos).addScaledVector(travel, 15);
  timePick.update(dt);
  if (day) day.start = timePick.start;
  if (day) { if (dayHeld >= 0) day.set(dayHeld % 1); else day.ride(Math.max(0, ride.s - (campaign.track?.start ?? SPAWN_S))); }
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
  snowfall.under = ride.tunnelDark;
  snowfall.rider(renderPos, travel);
  snowfall.update(trailP, now / 1000);
  const a = audioState;
  a.speed = physics.pace; a.grounded = s.grounded; a.holding = s.holding; a.crashed = s.crashed;
  a.crashSlideSpeed = physics.crash.slideSpeed; a.runOver = ride.over; a.edgeAngle = s.edgeAngle;
  a.slipAngle = physics.lastSlip; a.carving = physics.lastCarving; a.surface = gs.surface;
  a.chatter = physics.chatter; a.wobble = physics.wobble; a.rail = s.rail ? s.rail.rail.kind : null;
  if (s.rail) { a.railSurface = s.rail.rail.surface; a.railSpeed = s.rail.speed; a.railAcross = Math.max(Math.abs(Math.sin(s.rail.yaw)), Math.abs(s.rail.touch) * 1.6); }
  a.veil = flow.veil;
  if (onSled) { a.edgeAngle = a.slipAngle = a.chatter = a.wobble = 0; a.carving = false; }
  sound.update(a);

  heliRide.frame(dt, rig.board.position, origin, camera.getWorldPosition(eyePos), day ? day.night : 0, xr.active);
  sledRide?.frame(dt, alpha, origin, camera.getWorldPosition(eyePos), camera.getWorldDirection(lookDir), ride.dark, xr.active, ride.sledOffer && !menu.open, !!campaign.track);
  xr.note = liftRide.note ?? heliRide.note ?? sledRide?.note ?? null;
  // Snowballs fly in every game in the room; the board lies where it was left.
  foot.setMe(room.state === 'in' && (flow.state === 'run' || flow.state === 'hold') && !s.crashed, s.position.x, s.position.y, s.position.z, s.velocity.x, s.velocity.y, s.velocity.z);
  walking.frame(dt, walk);
  extras.frame(dt);
  // Headset: far trees and the track's fine snow only where the picture is. In a session that is the camera of both
  // eyes: three has the head's place for this picture already, in the rig's space (its place in the world it works out
  // as it draws, a frame late for a head that turns fast).
  const eyes = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera, under = camera.parent;
  if (eyes === camera) { camera.updateWorldMatrix(true, false); lookFrom.copy(camera.matrixWorld); }
  else if (under) { under.updateWorldMatrix(true, false); lookFrom.multiplyMatrices(under.matrixWorld, eyes.matrix); }
  else lookFrom.copy(eyes.matrix);
  terrainView.look(lookFrom, eyes.projectionMatrix);
  powderPatch?.look(lookFrom, eyes.projectionMatrix);
  renderer.info.reset();
  if (post) post.dream = flow.state === 'dream' ? 1 : 0;
  ownShade?.draw(renderer, (riderModel.root.visible ? riderModel : xr.active ? xr.rig.body : rig.pov).centre(ownShadeAt), SUN_DIR);
  if (mountainMap?.frame(dt, camera.aspect, menu.onMap && !saver.on && !xr.active, menu.inMap)) mountainMap.render(renderer);
  else if (post && !xr.active) post.render(dt);
  else renderer.render(scene, camera);
  heli?.giveBack(camera);
  heliMenu.afterPicture(dt);
  telemetry.frame(dt);
  pace?.frame(now, !xr.active);

  if (ride.over && (autopilotMode || virtualDriverMode) && now - ride.overAt > 1500) flow.restart();
  updateSummit(dt);
  avalanches.update(dt);
  xr.holdResult = carSave.card.visible;
  teaching.update(dt);
  // The pad: Y swaps the view, and picking it up moves to the chase camera it is made for.
  touch?.grabIs(onSled ? 'OFF' : ride.sledOffer ? 'SLED' : heliRide.active || liftRide.active ? 'SKIP' : pilot.canFly() && !campaign.track ? 'HELI' : 'GRAB');
  touch?.frame(dt, !menu.open && !xr.active && source === desktop, room.state === 'in', !heliRide.active && !physics.state.grounded && !physics.state.holding);
  padPlay.frame(dt, !xr.active && source === desktop);
  if (padPlay.takeView()) pressView();
  // D-pad: the radio dial (in the menu the D-pad moves between the buttons).
  const dial = padPlay.takeRadio();
  const atStart = flow.state === 'hold' && s.holding && !ride.over;
  // At the start D-pad up picks the hour; on the way down it is the radio on / off.
  if (dial === 2 && atStart && !menu.open) pickTime();
  else if (dial !== 0 && !menu.open) { if (dial === 2) settings.set('radio', !settings.now.radio); else if (dial === 3) headlamp.toggle(); else settings.set('station', stationAfter(settings.now.station, dial)); }
  const jump = padPlay.takeFriend(), hail = xr.takeHail();
  if (jump || (hail && !heliRide.active && !liftRide.active)) crew.ask();
  crew.jump(dt);
  dreamLine.update(dt, now);
  stopLine.update(dt, !menu.open && !xr.active && !saver.on && !startHint.on && !campaign.done && !rivalry.done && !ride.atHeli && s.grounded && !s.crashed && !foot.active && !heliRide.active && !liftRide.active && !driving()
    && (atStart || !ride.over && flow.state === 'run' && physics.speed < 0.6));
  if (menu.open) {
    crosshair.show(false);
    heliRide.offer(false);
    sledRide?.input.release();
    ride.sledOffer = false;
    menu.timeOfDay(timePick.name, campaign.track ? 'track' : !canPickTime() ? 'host' : atStart ? '' : 'riding');
    if (!saver.on && !saver.padQuiet) menu.pad();
    return;
  }
  if (updateSled(dt)) { crosshair.show(false); heliRide.offer(false); return; }
  if (pilot.update(hail) || updateLift(dt, hail)) return;
  if (foot.takeToggle(dt, xr.active ? xr.input.body : null)) toggleFoot();
  crosshair.show(foot.active && !xr.active);
  updateFoot(dt);
  if (s.holding && padPlay.skip) callMenu();
  if (padPlay.takeFirstUse() && ride.view === 'first' && !params.has('view') && !xr.active) toggleView();
  const pressUp = desktop.isDown('Enter') || padPlay.up;
  // Up from a fall: any pad or controller button pressed anew, not one still held from the ride (keys and clicks: see getUpKey).
  const xrButtons = xr.active ? xr.manager.status.buttons : 0;
  const xrNew = xrButtons & ~ride.xrButtonsWas;
  if (padPlay.pressed || xrNew !== 0) flow.askUp();
  // Headset: left stick click = headlamp on / off, right stick click = next radio station (strapping in and out is the reach gesture).
  if (xrNew & (1 << 3)) headlamp.toggle();
  // Headset at the start: Y (left) or B (right) picks the hour.
  if (xrNew & ((1 << 5) | (1 << 13)) && atStart) pickTime();
  // The host tells newcomers the hour too, every two seconds while in a room.
  if (room.state === 'in' && room.host && now - timeSentAt > 2000) { timeSentAt = now; room.broadcast(timePick.message()); }
  if (xrNew & (1 << 11) && !menu.open) settings.set('station', stationAfter(settings.now.station, 1));
  ride.xrButtonsWas = xrButtons;
  // R / Menu: a new run from the summit, at any time.
  if (ride.over || campaign.done || rivalry.done ? desktop.isDown('KeyR') || pressUp || padPlay.restart : flow.state !== 'hold' && !avalanches.held() && (desktop.isDown('KeyR') || padPlay.restart)) rideAgain();
  // No keyboard in the headset: a raised hand, a pinch or a trigger on the result card.
  if (xr.takeRestart() && !campaign.again() && flow.restart()) comfort.blink(); // (waiting for the room: nobody is moved yet)
  // A dream already seen can be left early.
  if (flow.state === 'dream' && dreamPolicy.canSkip && (desktop.isDown('Enter') || desktop.isDown('Escape') || padPlay.skip)) flow.skip();
}

// Debug handle for scripted ride checks (?debug only).
if (params.has('debug')) (window as unknown as { __sim: unknown }).__sim = { physics, input, tricks, virtualDriver };
watchRide({ telemetry, renderer, quality, phone, physics, spline, terrain, terrainView, tricks, carSave, ride, virtualDriver, source: () => source, xr, comfort, sound, radio, pace: () => pace, cpuMs: () => cpuMs });

/** What features hooked in from outside this file see of the game (src/app/Game.ts). */
const game: Game = {
  params, seed, quality, settings, tooling, world, spline, features, terrain, bus, physics, tricks, flow, foot, competition, campaign, room,
  renderer, scene, camera, origin, xr, menu, sound, ride, say: bigWords, feel: (strength, seconds) => avalanches.buzz(strength, seconds),
  ground: { material: terrainView.material, thread: mountains[0] ?? null },
  outside: [terrainView.group, farView?.group, wholeView?.group, kickerView.group, railView.group, mountainAir?.sea, ...env.far, resort.group, snowfall.points, ...scenery.outside],
};
// (before the shaders are warmed and the first run begins)
const extras = new Extras(extraFiles(), game);

applyView();
// The menu stands over the summit, where the rider waits; Play begins the visit.
menu.canFly = pilot.canFly;
if (useMenu) { flow.begin(false); openMenu(); } else beginSitting();
let lastXRT = -1;
let cpuMs = 0;
const animate = (t: number, frame?: XRFrame): void => {
  if (frame && xr.active) {
    const state = physics.state;
    const direction = state.holding ? drawn.holdDown : physics.speed > 0.5 ? state.velocity : state.forward;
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
// --- The start: shaders made and the place laid out behind the loading screen, then the first picture (app/Start) ---
startGame({
  renderer, scene, camera, post, quality, terrain, terrainView, powderPatch, farView, wholeView, features, trailMap, ownShade, riderModel,
  ride, sound, menu, framing, heliRide, heli: !!heli, vrShaders, app, animate,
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
(window as unknown as { __game: unknown }).__game = { rockWalls, powderPatch, extras: extras.on, ride, lastRun: runs.lastRun, campaign, games, origin, sound, foot, room, competition, spray, friends, menu, trickWords, saver, heli, heliStop, heliBoard, heliRide, sledRide, sledPark, takeSled, takeHeli: pilot.take, renderer, bestTrack, ghosts, carSave, physics, spline, features, terrain, terrainView, farView, wholeView, world, railView, kickerView, iceView, tricks, scene, camera, xr, comfort, quality, chase, riderModel, flow, dreamPolicy, setView: (v: 'first' | 'third') => { ride.view = v; applyView(); } };

// --- Friends in the room -----------------------------------------------------------------------
const crew = makeFriends({
  room, friends, campaign, startHint, competition, menu, physics, input, tricks, flow, loop, bus, ride, heliRide, liftRide, sledRide, foot,
  camera, chase, origin, xr, comfort, spline, terrainView, mountains, getUpWorld, getUpGs, trailToe, trailHeel, trailMap, lastTrail,
  renderPos, rodeP: drawn.rodeP, rodeQ: drawn.rodeQ, boardOpen: () => drawn.open, placedSpot: () => placedSpot, slide: () => avalanches.slide,
  rescueHeld: () => avalanches.held(), driving, offSled, leaveLift, keepBest, markStep, boardFriend: pilot.boardFriend,
});
addEventListener('keydown', (e) => { if (e.code === 'Escape' && !e.repeat && !ride.mouse && !(flow.state === 'dream' && dreamPolicy.canSkip)) callMenu(); });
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
addEventListener('keydown', (e) => { if (e.code === 'KeyJ' && !e.repeat) crew.ask(); });

// --- The dream line ------------------------------------------------------------------------------
const dreamLine = makeDreamLine({
  saver, saverCam, saverPage, chase, physics, spline, features, input, flow, ride, competition, carSave, summit, foot, room, menu, xr, useMenu,
  flatSource, source: () => source, setSource: (who) => { source = who; }, callMenu,
});
const teaching = makeTeaching({ params, tooling, desktop, touch, padPlay, source: () => source, physics, input, flow, ride, menu, xr, heliRide, liftRide, foot, startHint, driving });

// --- The helicopter behind the menu (app/HeliMenu) --------------------------------------------------
const heliMenu = makeHeliMenu({
  ride, physics, spline, world, camera, xr, comfort, settings, menu, framing, saver, foot, flow, origin, day, carSave, heli, heliRide, heliStop, heliBoard,
  takeHeli: pilot.take, backOnBoard, callMenu, rideFrom, dares, keepBest, copyLast,
});
// --- The menu -----------------------------------------------------------------------------------
/** The menu called back while riding or waiting (Esc, the mouse let go, B on the pad at the start). */
function callMenu(): void {
  if (!useMenu || menu.open || xr.active) return;
  playView = ride.view;
  openMenu();
}
/** Up over the live mountain, the rider seen from behind. */
function openMenu(): void {
  ride.view = 'third';
  applyView();
  desktop.letGo();
  keepBest(); // (stopped: the ride so far can be sent to a friend)
  menu.show(room.state === 'in' ? 'friends' : 'ride', !(flow.state === 'hold' && physics.state.holding));
  app.look();
}
/** Out of the menu, by whichever entry: full screen on a phone, sound (only a press may start it), the riding view. */
function outOfMenu(): void {
  setOff();
  touch?.goFull();
  sound.wake();
  radio.wake();
  ride.view = playView;
  applyView();
}
menu.onFly = () => {
  outOfMenu();
  sittings++; // (a visit that begins in the air has no dream)
  pilot.take();
};
menu.onPlay = () => {
  outOfMenu();
  // The visit's first Play, where the dream run may come first. After that the menu only covers a ride going on.
  if (sittings === 0) beginSitting(); else heliMenu.leave();
  // (Refused right after Esc let the mouse go: a click on the snow takes it.)
  if (!touch && (ride.view === 'first' || !summit.active)) void Promise.resolve(canvas.requestPointerLock()).catch(() => undefined);
  if (physics.state.holding) desktop.setDropIn(true);
  campaign.play();
};
const mountainMap = world.shape && useMenu ? new MountainMap(world, seed, quality.name !== 'desktop', campaign, carSave.progress, { rider: () => (flow.state === 'run' && !flow.dreaming ? { s: ride.s, l: ride.l } : null), peak: rideFrom }) : null;
tracks.open();
dares.arrive(params.has('room'));
goingTo.frame(true); // (to the link's track the same way: behind the start picture)
menu.setDares(dares);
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
else if (useMenu && params.has('host')) menu.openRoom();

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
  placeRider(ride.start.s, line.lateral, -1);
  dropNext = true;
  if (xr.active) comfort.blink();
}

// --- Avalanches: the slab, the chase, the swim and the rescue (src/app/Avalanches) ---------------
const avalanches = makeAvalanches({
  params, seed, quality, scene, camera, origin, renderer, xr, comfort, desktop, padPlay, bus, spline, features, terrain, physics, tricks, flow, campaign, summit, ride,
  day: avyDay, briefing, avalanche, eased, driving, markStep, endRun: () => loop.endRun('quit'),
});
zoneRisk = avalanches.zoneRisk;

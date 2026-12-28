import * as THREE from 'three';
import type { HoloHud } from '../render/HoloHud';
import { BodyInput } from './BodyInput';
import { CalmDeck } from './CalmDeck';
import { ChoiceCard, type Choice } from './ChoiceCard';
import { EdgeHaptics } from './Haptics';
import { FramePacer } from './FramePacer';
import { Panel } from './Panel';
import type { QualityProfile } from './QualityProfile';
import { RideRecorder } from './RideRecorder';
import { SafetyMonitor } from './Safety';
import { StanceCalibrator, stanceAxes, wrapAngle, yawOf, type StanceSide } from './Stance';
import { usable, type TrackedHand } from './PoseMapper';
import { XRRig } from './XRRig';
import { XRSessionManager } from './XRSessionManager';

type Phase = 'off' | 'hold' | 'countdown' | 'riding';

/** What the player can answer on the stop card. */
export type StopChoice = 'on' | 'calm' | 'full' | 'dare' | 'leave';
/** Why the ride stopped: they asked, the system menu came up or the headset came off, or the first minute is over. */
export type StopWhy = 'asked' | 'away' | 'minute';

/** A hand this near the eyes is reaching for the headset, metres (a wrist: the palm is then on the visor). */
const AT_HEADSET = 0.24;
/** A and X, one bit each (XRStatus.buttons). */
const STOP_BUTTONS = (1 << 4) | (1 << 12);
/** The click of the left stick: takes the helicopter. */
export const FLY_BUTTON = 1 << 3;

/** What a hand-raise gesture needs: one hand up at eye level, the other clearly lower (or not tracked). */
type Hand = { x: number; y: number; z: number } | null;
export function oneHandUp(headY: number, l: Hand, r: Hand): 'left' | 'right' | null {
  // Eye level, not overhead: headset cameras lose a hand held straight above the head.
  const up = (h: Hand) => !!h && h.y > headY - 0.05;
  const down = (h: Hand) => !h || h.y < headY - 0.25;
  if (up(l) && down(r)) return 'left';
  if (up(r) && down(l)) return 'right';
  return null;
}

/**
 * Everything VR-specific in one place: session, body input, stance calibration (Regular/Goofy by
 * raising the front hand, then a still hold), the start hint, the result card with a no-keyboard
 * restart, safety checks, on-headset diagnostics, and the player-space rig.
 */
export class XRMode {
  readonly manager: XRSessionManager;
  readonly input = new BodyInput();
  readonly safety = new SafetyMonitor();
  /** The edge and the slip, felt through the controllers. */
  readonly haptics = new EdgeHaptics();
  /** The last minutes of riding, frame by frame, for offline replay and tuning (Save ride button after VR). */
  readonly recorder = new RideRecorder();
  /** The calm ride: sitting, facing forward, the rider watched from behind (see VrRide). The game sets it in onBegin. */
  calm = false;
  /** A session (or a change of ride) begins, before calibration: the game picks the ride and where it starts. */
  onBegin: (() => void) | null = null;
  /** The answer on the stop card. Until resume() or recalibrate() the world stays still and dark. */
  onChoice: ((what: StopChoice) => void) | null = null;
  /** Everything stands still: the ride is held and the world is dark, only the platform and a card are there. */
  stopped = false;
  /** How dark the world is, 0..1: down at once on a stop, back up slowly. */
  veil = 0;
  readonly card = new ChoiceCard<StopChoice>();
  /** The ride just stopped can be sent to a friend: what that answer says, and a line about the ride. */
  offer: (() => { text: string; about: string } | null) | null = null;
  private readonly deck = new CalmDeck();
  /** The left stick was clicked during the countdown: the helicopter, as soon as it is over (a second click takes it back). The game clears it. */
  flySoon = false;
  private flyWas = true;
  private handNear = 0;
  private stopButtons = 0;
  private readonly rec = { travelYaw: 0, boardYaw: 0, frameYaw: 0, forwardSign: 1, slip: 0, lateralSpeed: 0, speed: 0, grounded: true };
  private stickHeld = 0;
  private wasHolding = false;
  private holdTime = 0;
  private stepTime = 0;
  private turnTime = 0;
  private holdX = 0;
  private holdZ = 0;
  private dropRequested = false;
  readonly rig: XRRig;
  private readonly calibrator = new StanceCalibrator();
  private readonly panel = new Panel();
  private readonly diagPanel = new Panel(0.62, 0.36, 720);
  private phase: Phase = 'off';
  private side: StanceSide = 'regular';
  private okTimer = 0;
  private countdown = 0;
  private holdFrames = 0;
  private hipFrames = 0;
  /** True while safety has paused the run. */
  paused = false;
  /** Set by the game each frame: the rider is standing in the start hold (shows how to drop in). */
  holding = false;
  /** Set once when the rider asks for a new run from the result card; the game clears it by calling takeRestart(). */
  private restartRequested = false;
  private result: { title: string; stats: string; time: number; gesture: number } | null = null;
  /** Shown under the start hint: the room you are in ('' when riding alone). */
  crewLine = '';
  /** Something else to say on the floating panel (how to fly the helicopter), or null. */
  note: { title: string; body: string } | null = null;
  /** One hand held up while riding or waiting at the start (the jump to a friend), seconds; -1 = done, until it comes down. */
  private hail = 0;
  private hailed = false;
  /** On-headset diagnostics panel (?diag, a controller grip squeeze, or arms crossed while standing still). */
  diag = typeof location !== 'undefined' && new URLSearchParams(location.search).has('diag');
  /** Extra lines for the diagnostics panel from the game (render stats, view, quality). */
  diagInfo: (() => string[]) | null = null;
  private diagGesture = 0;
  private diagAcc = 1;
  /** Late frames, hitches and the render size that holds the refresh rate (headset profile only). */
  readonly pacer = new FramePacer();
  private pacedHz = 0;
  /** Automatic render size on the headset; ?autores=0 switches it off (full size always). */
  autoRes = typeof location === 'undefined' || new URLSearchParams(location.search).get('autores') !== '0';
  private fpsFrames = 0;
  private fpsTime = 0;
  private fpsWorst = 0;
  private fps = 0;
  private worstMs = 0;
  private readonly panelTarget = new THREE.Vector3();
  private readonly diagTarget = new THREE.Vector3();

  constructor(
    renderer: THREE.WebGLRenderer,
    camera: THREE.Camera,
    hud: HoloHud,
    private readonly profile: QualityProfile,
    private readonly onReady: () => void,
    onExit: () => void,
  ) {
    this.manager = new XRSessionManager(renderer, profile, () => this.begin(), () => {
      this.phase = 'off';
      this.result = null;
      this.panel.hide();
      this.diagPanel.hide();
      this.card.close();
      this.deck.hide();
      this.stopped = false;
      this.veil = 0;
      this.rig.exit(this.camera, this.hud);
      this.recorder.sessionEnded();
      onExit();
    });
    // A controller trigger or a hand pinch also restarts from the result card; a grip squeeze toggles diagnostics.
    this.manager.onSelect = () => {
      if (this.stopped) this.card.press();
      else if (this.choosing) this.chosen = true;
      else if (this.result && this.result.time > 0.5) this.restartRequested = true;
    };
    this.manager.onAway = () => this.stop('away');
    this.manager.onSqueeze = () => { this.diag = !this.diag; };
    this.rig = new XRRig();
    this.camera = camera;
    this.hud = hud;
    this.rig.dolly.add(this.manager.head, this.panel.mesh, this.diagPanel.mesh, this.deck.mesh, this.card.panel.mesh);
    this.diagPanel.mesh.renderOrder = 49;
    if (typeof window !== 'undefined') (window as unknown as { __tune: unknown }).__tune = this.input.tune;
    this.recorder.attach(this.input);
  }

  get active(): boolean {
    return this.phase !== 'off';
  }

  get riding(): boolean {
    return this.phase === 'riding';
  }

  private readonly camera: THREE.Camera;
  private readonly hud: HoloHud;

  private begin(): void {
    this.rig.enter(this.camera, this.hud);
    this.recalibrate();
  }

  /** From the still hold on: a new session, or the other kind of ride (which is sat in another way). */
  recalibrate(): void {
    this.phase = 'hold';
    this.flySoon = false;
    this.onBegin?.();
    this.input.calm = this.calm;
    this.stopped = false;
    this.card.close();
    this.input.lookNeutral = NaN;
    this.side = this.manager.side; // picked on the page with the Enter VR button
    this.holdFrames = this.hipFrames = 0;
    this.result = null;
    this.restartRequested = false;
    this.paused = false;
    this.calibrator.reset();
  }

  private countdownHint(): string {
    if (this.calm) return CALM_HINT;
    if (this.flySoon) return FLY_HINT;
    return this.manager.status.inputKind === 'controllers' ? `${LEAN_HINT}\n${FLY_OFFER}` : LEAN_HINT;
  }

  /** Stop everything, now: the ride is held and the world goes dark and still, whatever was going on. */
  stop(why: StopWhy): void {
    if (this.phase === 'off' || this.stopped) return;
    this.stopped = true;
    this.flySoon = false;
    this.handNear = 0;
    this.panel.hide();
    const other: Choice<StopChoice> = this.calm ? { key: 'full', text: 'Full ride, through my own eyes' } : { key: 'calm', text: 'Calm ride, from behind the rider' };
    const leave: Choice<StopChoice> = { key: 'leave', text: 'Leave VR' };
    if (why === 'minute') this.card.show('That was your first minute', 'Queasy? Leave now and come back in an hour or more.\nFeeling good? Ride on. Look at an answer to choose.', [{ key: 'on', text: 'Ride on, calm' }, other, leave]);
    else {
      const own = this.offer?.() ?? null, on: Choice<StopChoice> = { key: 'on', text: 'Ride on' };
      this.answers = [on, other, leave];
      this.card.show('Stopped', `${own?.about ?? 'Nothing moves until you say so. Take your time.'}\nLook at an answer to choose it.`, own ? [on, { key: 'dare', text: own.text }, other, leave] : this.answers);
    }
  }
  private answers: Choice<StopChoice>[] = [];

  /** Still stopped: this instead of the last words on the card, over the same answers. */
  tell(title: string, body: string): void { if (this.stopped) this.card.show(title, body, this.answers); }

  /** On with the ride: the light comes back slowly. */
  resume(): void {
    this.stopped = false;
    this.card.close();
  }

  /** The run is over: show the result card in the headset until the rider asks for another run. */
  showResult(title: string, stats: string): void {
    this.result = { title, stats, time: 0, gesture: 0 };
  }

  /** True once after the rider asked for a new run (hand raise, pinch or trigger). */
  takeRestart(): boolean {
    if (!this.restartRequested) return false;
    this.restartRequested = false;
    this.result = null;
    this.panel.hide();
    // The next run starts rolling straight down the line: take the gaze now as "straight ahead".
    const ax = stanceAxes(this.input.stance, this.axes);
    this.input.calibrateSteering(yawOf(ax.nx, ax.nz));
    return true;
  }

  /** A board of choices is up (the helicopter's): a trigger, a pinch or a raised hand takes the line picked. */
  choosing = false;
  private chosen = false;
  private choiceHand = 0;
  /** True once after such a gesture. */
  takeChoice(): boolean { const c = this.chosen; this.chosen = false; return c; }

  /** True once after the rider raised one hand and held it up for a second. */
  takeHail(): boolean { const h = this.hailed; this.hailed = false; return h; }

  /** Call every XR frame before the game loop advances. */
  frame(frame: XRFrame, dt: number, travelYaw = this.input.viewYaw, forwardSign = 1, slip = 0, lateralSpeed = 0, boardYaw = travelYaw, speed = 10, grounded = true): void {
    this.fpsFrames++;
    this.fpsTime += dt;
    this.fpsWorst = Math.max(this.fpsWorst, dt);
    if (this.fpsTime >= 1) {
      this.fps = this.fpsFrames / this.fpsTime;
      this.worstMs = this.fpsWorst * 1000;
      this.fpsFrames = this.fpsTime = this.fpsWorst = 0;
    }
    const hz = this.manager.status.frameRate ?? 90;
    if (hz !== this.pacedHz) { this.pacer.reset(hz, this.pacedHz > hz); this.pacedHz = hz; }
    // Calibration and prompts stand still: only frames of the ride are judged.
    if (this.phase === 'riding' && !this.paused) {
      this.pacer.update(dt);
      if (this.profile.name === 'quest' && this.autoRes) {
        this.manager.viewportScale = this.pacer.scale;
        if (this.pacer.wantsLowerRate) { this.pacer.wantsLowerRate = false; this.manager.lowerFrameRate(); }
      } else this.manager.viewportScale = 1;
      this.recorder.renderScale = this.manager.viewportScale;
    }
    const body = this.input.body;
    if (!this.manager.readBody(frame, this.input.stance, body)) return;
    const h = body.head;
    this.watchStop(dt, h, body.left, body.right);
    this.veil = this.stopped ? Math.min(1, this.veil + dt / 0.12) : Math.max(0, this.veil - dt / 0.8);
    if (this.stopped || (this.calm && this.phase !== 'hold')) this.deck.show(this.phase === 'hold' ? h.x : this.input.stance.cx, this.phase === 'hold' ? h.z : this.input.stance.cz, this.phase === 'hold' ? h.y : this.input.stance.headHeight, this.stopped);
    else this.deck.hide();
    if (this.stopped) {
      const said = this.card.update(dt, h);
      if (said) this.onChoice?.(said);
      return;
    }
    // Keep prompts floating 1.4 m in front of the face at eye height (in player space).
    this.panelTarget.set(h.x + h.fx * 1.4, h.y - 0.1, h.z + h.fz * 1.4);
    this.panel.mesh.position.lerp(this.panelTarget, Math.min(1, dt * 3));
    this.panel.mesh.lookAt(this.rig.dolly.localToWorld(this.headWorld.set(h.x, h.y, h.z)));
    this.updateDiag(dt);

    if (this.phase === 'hold') {
      this.holdFrames++;
      if (body.hips) this.hipFrames++;
      const st = this.calibrator.push(dt, h.x, h.y, h.z, h.fx, h.fz, this.side, body.hips?.y);
      if (this.calm) this.panel.show('Calm ride', `Sit down and face forward, relaxed and upright.\n${STOP_HINT}\nHold still.`, this.calibrator.progress);
      else this.panel.show(`Stance: ${this.side === 'regular' ? 'Regular' : 'Goofy'}`, `Sit sideways like on your board, relaxed and upright.\nLook straight ahead: the slope runs to your ${this.side === 'regular' ? 'LEFT' : 'RIGHT'}.\nHold still.`, this.calibrator.progress);
      if (st) {
        // Decide once which signal steers: tracked hips if the headset really delivered them during
        // the hold, otherwise head and hands. Never switched mid-run (the two read differently).
        this.input.useHips = !FORCE_HEAD && this.hipFrames > this.holdFrames * 0.8;
        // Eyes well below standing height: the rider is sitting. A seated pelvis doesn't move, so
        // steering comes from the head and upper body whatever the headset reports for the hips.
        this.input.seated = SEATED ?? st.headHeight < 1.35;
        // Calm: they face down the line, so the board's nose is where they look and its toes are off to one side.
        if (this.calm) { st.toeYaw = wrapAngle(st.toeYaw - (this.side === 'regular' ? 1 : -1) * Math.PI / 2); this.input.useHips = false; }
        if (!this.input.useHips) st.hipHeight = st.headHeight * 0.53;
        // The rider sits sideways on the board like a snowboarder: the chest (the gaze during the
        // hold) faces the toe edge, the nose of the board and the fall line are over the lead
        // shoulder. The room is then turned so that the mountain falls away to that side.
        this.input.stance = st;
        if (this.calm) this.veil = 1; // the room turns to the slope now: in the dark, then the light comes up
        this.countdown = COUNTDOWN;
        this.phase = 'countdown';
        this.flyWas = true;
        // The countdown doubles as the reach measurement: how far this rider leans to each side.
        this.input.lean.reset();
        this.input.lean.beginRange();
        this.panel.show(`Starting in ${COUNTDOWN}`, this.countdownHint());
      }
      return;
    }
    if (this.phase === 'countdown') {
      this.countdown = Math.max(0, this.countdown - dt);
      const click = (this.manager.status.buttons & FLY_BUTTON) !== 0;
      if (click && !this.flyWas && !this.calm) this.flySoon = !this.flySoon;
      this.flyWas = click;
      if (this.countdown > 0) {
        this.input.lean.observe(this.input.leanOffset());
        this.input.observeLook(dt);
        // The slope is already shown where this rider will look down it.
        this.rig.lineYaw = this.input.viewYaw;
        this.panel.show(`Starting in ${Math.ceil(this.countdown)}`, this.countdownHint(), 1 - this.countdown / COUNTDOWN);
      } else {
        this.input.lean.endRange(this.input.seated);
        // The calibrated stance is sideways to the board. Record the actual local travel heading
        // after the countdown so neutral gaze never starts with a permanent edge command.
        this.input.calibrateSteering(travelYaw - this.rig.dolly.rotation.y);
        this.phase = 'riding';
        this.panel.hide();
        this.onReady();
      }
      return;
    }
    if (this.phase === 'riding') {
      if (this.holding) this.result = null; // a new run has begun (however it was started)
      this.input.freeLook = this.manager.status.bothTriggersHeld;
      this.input.autoGrab = this.manager.status.bothTriggersHeld;
      // Head pose is in the XR room frame; transform the game's world heading back through the
      // player-space dolly before comparing the two directions.
      // How the gloves sit on hands that hold controllers (tunable on the headset).
      const tv = this.input.tune.v;
      this.rig.gloveTilt = tv.gloveTilt * (Math.PI / 180);
      this.rig.gloveRoll = tv.gloveRoll * (Math.PI / 180);
      this.rig.glovePitch = tv.glovePitch * (Math.PI / 180);
      this.rig.lineYaw = this.input.viewYaw;
      this.rig.reversed = this.input.reversed;
      if (this.settleTime > 0 && !this.holding) {
        // The board is under the rider where they now stand, and standing there is not a lean.
        this.settleTime -= dt;
        const st = this.input.stance, k = Math.min(1, dt * 8);
        st.cx += (h.x - st.cx) * k;
        st.cz += (h.z - st.cz) * k;
      }
      this.input.onFrame(dt, travelYaw - this.rig.dolly.rotation.y, forwardSign, slip, lateralSpeed, boardYaw - this.rig.dolly.rotation.y, speed, this.rig.dolly.rotation.y, grounded);
      const live = !this.paused && !this.result && !this.holding && !this.choosing;
      if (this.holding && !this.wasHolding) this.recorder.run++;
      this.watchStart(dt, h, body.left, body.right);
      this.wasHolding = this.holding;
      const hand = oneHandUp(h.y, body.left, body.right) !== null;
      // (a hand still up from the ride has to come down first)
      if (!this.choosing) this.choiceHand = -1;
      else if (!hand) this.choiceHand = 0;
      else if (this.choiceHand >= 0 && (this.choiceHand += dt) > 0.5) { this.choiceHand = -1; this.chosen = true; }
      if (this.paused || this.result || !hand) this.hail = 0;
      else if (this.choosing) this.hail = -1;
      else if (this.hail >= 0 && (this.hail += dt) > 1) { this.hail = -1; this.hailed = true; }
      if (!this.paused && !this.result) {
        const r = this.rec, yaw = this.rig.dolly.rotation.y;
        r.travelYaw = travelYaw - yaw; r.boardYaw = boardYaw - yaw; r.frameYaw = yaw; r.forwardSign = forwardSign;
        r.slip = slip; r.lateralSpeed = lateralSpeed; r.speed = speed; r.grounded = grounded;
        this.recorder.push(dt, this.input, r);
      }
      this.haptics.update(dt, this.manager.current, live ? this.input.latest.edge : 0, speed, slip, live && grounded, this.input.tune.v.rumble);
      const s = this.safety.update(this.input.mapper.status.drift, this.input.jumping, h, this.manager.boundary, this.input.seated);
      if (s.level === 'pause') { this.paused = true; this.okTimer = 0; }
      else if (this.paused) { this.okTimer += dt; if (this.okTimer > 1) this.paused = false; }
      if (s.message) this.panel.show(s.level === 'pause' ? 'Paused' : 'Careful', s.message, -1, true);
      else if (this.result) this.updateResult(dt, h.y, body.left, body.right);
      else if (this.holding) {
        const lead = this.input.stance.side === 'regular' ? 'LEFT' : 'RIGHT';
        // (bare hands have no stick to click)
        const more = `${this.manager.status.inputKind === 'controllers' ? `\n${HELI_HINT}` : ''}\n${STOP_HINT}${this.crewLine}`;
        if (this.calm) this.panel.show('Ready when you are', `Lean forward a little to start.\nLook left or right, or lean, and the rider turns.\n${STOP_HINT}${this.crewLine}`);
        else this.panel.show('Ready to drop in', this.input.seated
          ? `Lean toward your ${lead} side to start.\nLook where you want to go: the board follows your eyes.\nLean forward (toes) or back (heels) to carve harder.\nDuck + up = ollie.${more}`
          : `Face down the hill. Step your ${lead} foot forward\ninto your riding stance to start.\nLook where you want to go: the board follows your eyes.${more}`, this.input.seated ? -1 : Math.min(1, this.holdTime));
      } else if (this.note) this.panel.show(this.note.title, this.note.body);
      else this.panel.hide();
    }
  }

  /**
   * Stopping has to work without thinking or looking for a button: a hand on the headset, which is where
   * a hand goes by itself when the ride gets too much, or A / X on a controller. While stopped, A / X answer.
   */
  private watchStop(dt: number, h: { x: number; y: number; z: number }, l: TrackedHand | null, r: TrackedHand | null): void {
    const near = (p: TrackedHand | null): boolean => { const u = usable(p); return !!u && Math.hypot(u.x - h.x, u.y - h.y, u.z - h.z) < AT_HEADSET; };
    this.handNear = near(l) || near(r) ? this.handNear + dt : 0;
    const buttons = this.manager.status.buttons & STOP_BUTTONS, pressed = (buttons & ~this.stopButtons) !== 0;
    this.stopButtons = buttons;
    if (this.stopped) { if (pressed) this.card.press(); }
    else if (pressed || this.handNear > 0.1) this.stop('asked');
  }

  /** True once when the rider has stepped out of the start hold into their riding stance. */
  private settleTime = 0;
  /**
   * The start hold in the headset, for the physics input: a standing rider's weight along the board
   * and a twist of the body do not swing the board (facing down the hill reads as weight on the
   * tail, which used to turn the tail downhill and drop them in switch before they had stepped);
   * the step into the stance is the drop. Seated riders still lean toward the lead side.
   */
  holdInput(input: { foreAft: number; windup: number; pop: number }): void {
    if (!this.input.seated) input.foreAft = input.windup = 0;
    if (this.takeDrop()) input.pop = 1;
  }
  takeDrop(): boolean {
    const d = this.dropRequested;
    this.dropRequested = false;
    // The step has moved them off the calibrated spot: for a moment, where they come to rest is the new centre.
    if (d) this.settleTime = 0.8;
    return d;
  }

  /**
   * The start: the rider stands stopped, square to the fall line (which is drawn where they look),
   * the board across it under them. Putting the lead foot forward into the riding stance starts the
   * run. The headset sees no feet, so the step is read from what it does to the rest of the body:
   * the head comes forward down the line with the step, and the shoulders turn from square to the
   * line toward the toe side. Either, held for a moment, is the step; standing and looking about is not.
   */
  private watchStart(dt: number, h: { x: number; z: number }, l: TrackedHand | null, r: TrackedHand | null): void {
    if (!this.holding || this.paused || this.result) { this.holdTime = 0; this.stepTime = this.turnTime = 0; this.dropRequested = false; return; }
    this.holdTime += dt;
    // Where they look while they stand facing down the hill is "straight ahead" for the ride.
    this.input.observeLook(dt);
    // Where they stand: taken at the start, then following slowly so a drift on the spot is not a step.
    const k = this.holdTime < 0.8 ? 1 : Math.min(1, dt / 5);
    this.holdX += (h.x - this.holdX) * k;
    this.holdZ += (h.z - this.holdZ) * k;
    // The board lies under the rider where they really stand, not where they stood at calibration.
    if (!this.input.seated) { this.input.stance.cx = this.holdX; this.input.stance.cz = this.holdZ; }
    if (this.holdTime < 1) return;
    const line = this.input.viewYaw, side = this.input.stance.side === 'regular' ? 1 : -1;
    const ahead = (h.x - this.holdX) * -Math.sin(line) + (h.z - this.holdZ) * -Math.cos(line);
    this.stepTime = ahead > 0.13 ? this.stepTime + dt : 0;
    let turned = false;
    const a = usable(l), b = usable(r);
    if (a && b && Math.hypot(b.x - a.x, b.z - a.z) > 0.3) {
      // The chest faces square off the line between the hands; in the stance it has turned to the toe side.
      const chest = yawOf(b.z - a.z, -(b.x - a.x));
      turned = -side * wrapAngle(chest - line) > 32 * (Math.PI / 180);
    }
    this.turnTime = turned ? this.turnTime + dt : 0;
    if (this.stepTime > 0.15 || this.turnTime > 0.35) { this.input.calibrateSteering(); this.dropRequested = true; this.holdTime = 0; this.stepTime = this.turnTime = 0; }
  }

  /** True while another card (the car save's heli peak pick) owns the result: no auto-restart. */
  holdResult = false;

  /** Result card: raise one hand (or pinch / pull a trigger) to ride again; with no hands tracked it restarts by itself. */
  private updateResult(dt: number, headY: number, l: Hand, r: Hand): void {
    const res = this.result!;
    res.time += dt;
    const armed = res.time > 0.5; // hands are still flailing from the fall
    res.gesture = armed && oneHandUp(headY, l, r) ? res.gesture + dt : 0;
    // Same way in as the first run: a countdown, nothing to do but look down the line. A raised
    // hand (or a pinch / trigger, see onSelect) skips the wait.
    const AUTO = 5;
    // The save card's heli peak pick owns the restart (it flies the rider): no countdown under it.
    if (this.holdResult) { res.time = 0; this.panel.hide(); return; }
    if (resultRestarts(res.time, res.gesture, this.holdResult, AUTO)) this.restartRequested = true;
    this.panel.show(res.title, `${res.stats}\nNext run in ${Math.max(1, Math.ceil(AUTO - res.time))}\nLook toward the line you want to ride.`, res.time / AUTO);
  }

  private readonly axes = { tx: 0, tz: 0, nx: 0, nz: 0 };

  /** Diagnostics: a small panel low and to the side of the view, refreshed four times a second. */
  private updateDiag(dt: number): void {
    const b = this.input.body;
    const h = b.head;
    // Hidden toggle without controllers: arms crossed (wrists swapped sides) for 1.5 s while standing still.
    const idle = this.phase !== 'riding' || this.holding || !!this.result;
    const rx = -h.fz, rz = h.fx; // the head's right
    const crossed = idle && !!b.left && !!b.right && (b.right.x - b.left.x) * rx + (b.right.z - b.left.z) * rz < -0.1 &&
      b.left.y < h.y - 0.15 && b.right.y < h.y - 0.15;
    if (crossed) {
      this.diagGesture += dt;
      if (this.diagGesture > 1.5) { this.diag = !this.diag; this.diagGesture = -2; }
    } else if (this.diagGesture > 0) this.diagGesture = 0;
    else this.diagGesture = Math.min(0, this.diagGesture + dt);

    if (!this.diag) { this.diagPanel.hide(); this.stickHeld = 0; return; }
    // Tuning in the headset: thumbstick up/down picks a value, left/right changes it (with repeat).
    const st = this.manager.status;
    const sx = Math.abs(st.stickX) > 0.6 ? Math.sign(st.stickX) : 0;
    const sy = Math.abs(st.stickY) > 0.6 ? Math.sign(st.stickY) : 0;
    if (sx === 0 && sy === 0) this.stickHeld = 0;
    else {
      if (this.stickHeld === 0 || this.stickHeld > 0.45) {
        if (sy !== 0 && Math.abs(st.stickY) >= Math.abs(st.stickX)) this.input.tune.nudge(sy, 0);
        else this.input.tune.nudge(0, sx);
        this.diagAcc = 1;
        if (this.stickHeld > 0.45) this.stickHeld = 0.33; // repeat about 8 times a second
      }
      this.stickHeld += dt;
    }
    // Down and to the left of where the rider looks, so it never covers the line ahead.
    this.diagTarget.set(h.x + h.fx * 1.1 - rx * 0.55, h.y - 0.45, h.z + h.fz * 1.1 - rz * 0.55);
    this.diagPanel.mesh.position.lerp(this.diagTarget, Math.min(1, dt * 3));
    this.diagPanel.mesh.lookAt(this.rig.dolly.localToWorld(this.headWorld.set(h.x, h.y, h.z)));
    this.diagAcc += dt;
    if (this.diagAcc < 0.25 && this.diagPanel.mesh.visible) return;
    this.diagAcc = 0;
    this.diagPanel.showLines(this.diagLines());
  }

  /** The diagnostics read-out as text (also used by the desktop telemetry overlay and tests). */
  diagLines(): string[] {
    const st = this.manager.status;
    const inp = this.input;
    const m = inp.mapper.status;
    const s = inp.stance;
    const f = (v: number, d = 2) => (v >= 0 ? '+' : '') + v.toFixed(d);
    const tracking = this.phase !== 'riding' ? `calibrating (hips ${this.holdFrames ? Math.round((100 * this.hipFrames) / this.holdFrames) : 0}%)`
      : inp.useHips ? `BODY hips${m.source === 'head' ? ' (dropout)' : ''}` : `HEAD+hands${st.bodyTracking ? ' (hips unusable)' : ''}`;
    const lines = [
      `${this.fps.toFixed(0)} fps  worst ${this.worstMs.toFixed(0)} ms  target ${st.frameRate ?? '?'} Hz`,
      `late ${this.pacer.droppedLastSecond}/s  total ${this.pacer.dropped}  hitches ${this.pacer.hitches}  size ${Math.round(this.manager.viewportScale * 100)}%${this.manager.viewportScaling === false ? ' (fixed: no scaling here)' : ''}`,
      `steer: ${tracking}`,
      `granted: body ${st.bodyTracking ? 'yes' : 'no'}  hands ${st.handTracking ? 'yes' : 'no'}  input ${st.inputKind}`,
      `stance ${s.side}  head ${s.headHeight.toFixed(2)}  hips ${s.hipHeight.toFixed(2)}  yaw ${Math.round((s.toeYaw * 180) / Math.PI)}`,
      `edge ${f(inp.latest.edge)}  fore ${f(inp.latest.foreAft)}  crouch ${inp.latest.compression.toFixed(2)}`,
      `lean ${f(inp.leanAmount)} (raw ${f(inp.lean.raw)})  gaze ${f(inp.headSteerAmount)}  ${inp.rideSign < 0 ? 'SWITCH' : 'nose first'}`,
      `reach toe ${inp.lean.rangeToe ? inp.lean.rangeToe.toFixed(2) : 'default'}  heel ${inp.lean.rangeHeel ? inp.lean.rangeHeel.toFixed(2) : 'default'}  centre ${f(inp.lean.neutral)} m`,
      `shoulder ${Math.round(inp.shoulder * 57.3)} deg (trust ${inp.shoulderTrust.toFixed(1)})  open ${inp.open.toFixed(2)}  snake ${f(inp.snakeEdge)}  line ${Math.round(inp.intent * 57.3)} deg`,
      inp.ownSpin
        ? `trick: own turn ${(inp.trick.turn * 180 / Math.PI).toFixed(0)} deg${inp.reversed ? '  (turned round)' : ''}  flip ${f(inp.trick.foreAft)}  grab ${inp.trick.grab}`
        : `trick: wind ${f(inp.trick.windup)}  spin ${inp.trick.spinDir > 0 ? 'left' : inp.trick.spinDir < 0 ? 'right' : '-'}  spot ${inp.trick.spot.toFixed(1)}  flip ${f(inp.trick.foreAft)}  grab ${inp.trick.grab}`,
      `${inp.tune.line()}  [stick]`,
      `ride log: ${Math.round(this.recorder.duration)} s recorded (Save ride on the page after VR)`,
      `${inp.seated ? 'SEATED' : 'standing'}  drift ${m.drift.toFixed(2)} m  rise ${f(m.rise)} m  safety ${this.safety.state.level}${st.bounded ? '  guardian' : ''}`,
      `assist ${inp.assist.toFixed(2)}  ${this.profile.name}`,
      `both triggers ${st.bothTriggersHeld ? 'held: free look + edge grab' : 'released'}`,
    ];
    if (this.diagInfo) lines.push(...this.diagInfo());
    return lines;
  }

  private readonly headWorld = new THREE.Vector3();
}

/** Seconds between the still hold and the start: time to lean both ways and settle over the lead shoulder. */
const COUNTDOWN = 5;

/** Full ride only: the calm one never flies (canFly in main.ts). */
const HELI_HINT = 'Helicopter: click the left stick. In the air, B jumps out, Y skips the flight.';
const FLY_OFFER = 'Or click the left stick to take the helicopter.';
const FLY_HINT = 'You take the helicopter.\nClick the left stick again to start on the snow instead.';
/** How to stop, said before every ride. */
const STOP_HINT = 'To stop at any moment: put a hand on your headset, or press A or X.';

const CALM_HINT = `Lean right and left as far as feels good, then sit up straight\nand look down the slope, where you want to ride.\n${STOP_HINT}`;

const LEAN_HINT = 'Now lean forward (toes) and back (heels) as far as feels good.\nThen centre yourself, front shoulder down the hill,\nand look over it to where you want to ride: that look is straight ahead.';

/** ?seated=1 / ?seated=0 overrides the sitting detection (eye height under 1.35 m at calibration). */
const SEATED = typeof location === 'undefined' ? null : (() => { const v = new URLSearchParams(location.search).get('seated'); return v === null ? null : v !== '0'; })();

/** ?track=head forces the head-and-hands fallback even when the headset offers body tracking. */
const FORCE_HEAD = typeof location !== 'undefined' && new URLSearchParams(location.search).get('track') === 'head';

/** Result card: restart on a held raised hand or after `auto` seconds, never while the result is held. */
export function resultRestarts(time: number, gesture: number, held: boolean, auto = 5): boolean {
  return !held && (gesture > 0.7 || time > auto);
}

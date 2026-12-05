import { Biomechanics, DEFAULT_BIOMECH, createInput, type BodyPose, type RiderInputState } from '../physics/Biomechanics';
import { GazeSteer, type GazeFrame } from '../input/GazeSteer';
import type { InputSource } from '../input/InputSource';
import { PoseMapper, emptyBody, type TrackedBody, type TrackedHand } from './PoseMapper';
import { LeanSteer } from './LeanSteer';
import { defaultStance, toStance, wrapAngle, yawOf, type Stance } from './Stance';
import { Tuning } from './Tuning';

const DEG = Math.PI / 180;
/** Skid angle held with the shoulders fully open and scrub = 1. */
const SCRUB_ANGLE = 24 * DEG;
/** Width of the soft start of the gaze pull beyond the free-look cone. */
const EASE = 5 * DEG;
/** Eyes to neck pivot, metres. */
const NECK = 0.09;
/** The speed check only works with some speed under the board. */
const grip = (speed: number): number => Math.max(0, Math.min(1, (speed - 2) / 4));

/**
 * "Shadow snowboarding" input: the rider's real body drives the board. The XR layer fills `body`
 * once per displayed frame; the pose is mapped and differentiated at that rate (so pop velocity is
 * measured between real samples), and the 120 Hz physics reads the latest intent.
 */
export class BodyInput implements InputSource {
  readonly name = 'body';
  readonly body: TrackedBody = emptyBody();
  stance: Stance = defaultStance();
  readonly mapper = new PoseMapper();
  readonly bio = new Biomechanics({ ...DEFAULT_BIOMECH });
  /** Every steering number, adjustable in the headset (see Tuning). */
  readonly tune = new Tuning();
  /** Lean drives the edge (head-and-upper-body steering; tracked hips keep their own mapping). */
  readonly lean = new LeanSteer();
  private readonly headP = { x: 0, y: 0, z: 0 };
  /**
   * +1 nose leading, -1 switch, as the steering sees it. The room always faces down the line of
   * travel, so "lean right" has to mean "turn right" whichever end of the board leads: the lean is
   * mirrored onto the other edge when riding switch. It only changes over once the board is really
   * running the other way, never in the middle of a slash with the board across the hill.
   */
  rideSign = 1;
  private signTimer = 0;
  private readonly pose: BodyPose = { hipX: 0, hipY: 0.95, hipZ: 0, hipTilt: 0, twist: 0, standingHipHeight: 0.95, handToBoard: Infinity };
  /** The latest mapped intent (read by diagnostics). */
  readonly latest: RiderInputState = createInput();
  private pendingPop = 0;
  /** Physical jump cap: head this far above standing height means the feet left the floor. */
  jumpCap = 0.1;
  /** True while the rider is physically jumping (pop is suppressed and a warning shown). */
  jumping = false;
  /** Holding both Quest controller triggers disables head-yaw steering for free look. */
  freeLook = false;
  /** Hand-reach grab activation is enabled only while both controller triggers are held. */
  autoGrab = false;
  private crouchWindow = 0;
  /** Head direction steers: the gap between the gaze and the line of travel becomes an edge command. */
  readonly gaze = new GazeSteer();
  private readonly gazeFrame: GazeFrame = { gazeYaw: 0, travelYaw: 0, boardYaw: 0, forwardSign: 1, slip: 0, lateralSpeed: 0, speed: 0 };
  /**
   * The shoulder line, from the rear hand to the lead hand (controllers or tracked hands), as a
   * yaw away from the board's nose, rad (+ = opened to the left). Lead shoulder pointing down the
   * board = 0 = the fast, closed stance.
   */
  shoulder = 0;
  /** 0..1 how far the shoulder line can be trusted right now (both hands tracked and apart). */
  shoulderTrust = 0;
  /** 0..1 how far the shoulders are opened away from the line: scrubs speed (see Tuning.scrub). */
  open = 0;
  /** Where the rider's head and shoulders point, as a yaw away from the board's nose, rad (+ = left). */
  intent = 0;
  /** Gaze gap that requests a full carve. */
  get headFullTurn(): number { return this.gaze.fullTurn; }
  /** Head turn from the line of travel that is still just looking around. */
  get headFreeLook(): number { return this.gaze.freeLook; }
  /**
   * Balance assist 0..1 handed to the physics: how much the body finds the balanced lean by itself.
   * A living-room floor can't push back like a carve, so VR gets a gentle helping hand by default
   * (?assist=0..1 overrides it: 0 = all on the rider, 1 = as forgiving as the keyboard).
   */
  assist = defaultAssist();
  /** Steer from tracked hips (true) or from head and hands (false). Decided at calibration, fixed for the session. */
  get useHips(): boolean { return this.mapper.useHips; }
  set useHips(on: boolean) { this.mapper.useHips = on; }
  /** Sitting down: steer from the head and upper body only (see PoseMapper.seated). */
  get seated(): boolean { return this.mapper.seated; }
  set seated(on: boolean) { this.mapper.seated = on; if (on) this.mapper.useHips = false; }
  get headSteerAmount(): number { return this.gaze.value; }

  /** Retained as a calibration hook for XR setup. */
  calibrateSteering(travelYaw = yawOf(this.body.head.fx, this.body.head.fz)): void {
    this.gaze.reset();
    this.rideSign = 1;
    this.signTimer = 0;
    this.snake = this.snakeEdge = 0;
    this.twistPrev = NaN;
    void travelYaw;
    // "Straight ahead" is wherever this rider holds the head when looking down the line over the
    // lead shoulder: taken now, if it is a believable over-the-shoulder look, else Tuning.look.
    const side = this.stance.side === 'regular' ? 1 : -1;
    const turn = wrapAngle(yawOf(this.body.head.fx, this.body.head.fz) - this.stance.toeYaw) * side;
    this.lookNeutral = turn > 20 * DEG && turn < 95 * DEG ? turn : this.tune.v.look * DEG;
  }

  /**
   * Call once per XR frame; travelYaw is the board's current direction across the snow, boardYaw
   * the direction its leading end points (both in the same frame as the tracked head, which itself
   * sits at world yaw frameYaw).
   */
  onFrame(dt: number, travelYaw = this.noseYaw, forwardSign = 1, slip = 0, lateralSpeed = 0, boardYaw = travelYaw, speed = 10, frameYaw = 0, grounded = true): void {
    const t = this.tune.v;
    const sdt = Math.max(1e-3, dt);
    // A turned head swings the headset round the neck (about 9 cm): take that out, or looking over
    // the shoulder would read as leaning onto the heels and the front foot.
    const hd = this.body.head;
    const tAx = this.stanceToe();
    const rawX = hd.x, rawZ = hd.z;
    const leanX = this.leanOffset();
    hd.x += NECK * (tAx.tx - hd.fx);
    hd.z += NECK * (tAx.tz - hd.fz);
    this.mapper.map(this.stance, this.body, this.pose);
    if (this.seated) {
      // Sitting, a crouch is a duck of the head and an ollie is coming back up fast: both are much
      // smaller movements than standing legs make, so they get their own (tunable) scale.
      const c = this.bio.cfg;
      c.compressionDepth = (t.crouch * 0.85) / Math.max(0.3, this.stance.hipHeight);
      c.popThresholdVelocity = t.pop * 0.85;
      c.popFullVelocity = t.pop * 0.85 * 2.4;
    }
    this.bio.map(this.pose, sdt, this.latest);
    const h = this.body.head;
    if (this.mapper.status.source === 'head') {
      // Lean drives the edge: sideways travel of the head and upper body, plus a share of its tilt.
      const ax = this.stanceToe();
      const tilt = h.ux === undefined || h.uz === undefined ? 0 : Math.asin(Math.max(-1, Math.min(1, h.ux * ax.tx + h.uz * ax.tz)));
      this.latest.edge = this.lean.update(sdt, leanX, tilt, this.tune, this.seated);
    }
    // Which end leads: follow the board once it is running that way with little skid for a moment.
    if (forwardSign * this.rideSign < 0 && slip < 45 * DEG && speed > 1) {
      this.signTimer += dt;
      if (this.signTimer > 0.25) { this.rideSign = forwardSign < 0 ? -1 : 1; this.signTimer = 0; }
    } else this.signTimer = 0;
    // The physics board has its toe edge on the right of the nose. A goofy rider's toes are on the
    // other side of the line, so their lean goes onto the opposite edge: leaning toward the chest
    // then still turns toward the chest, for both stances and for both ends of the board leading.
    this.latest.edge *= this.rideSign * (this.stance.side === 'regular' ? 1 : -1);
    const leanEdge = this.latest.edge;
    hd.x = rawX; hd.z = rawZ;

    // The head picks the line: the gaze only pulls beyond the free-look cone, with less authority
    // than the lean, and never against it. (In a hard lean turn the room lags the board, so a head
    // held still falls behind the line of travel; that must not read as "steer back".)
    this.gaze.freeLook = t.free * DEG;
    this.gaze.fullTurn = t.full * DEG;
    const f = this.gazeFrame;
    // The rider sits sideways on the board, chest to the toe edge, and looks down the line over
    // the lead shoulder. A head turned `look` degrees toward the nose is "straight ahead"; the neck
    // has little left beyond that, so turning further counts for more.
    const side = this.stance.side === 'regular' ? 1 : -1;
    const noseYaw = this.stance.toeYaw + side * Math.PI / 2;
    const headTurn = wrapAngle(yawOf(h.fx, h.fz) - this.stance.toeYaw) * side;
    if (Number.isNaN(this.lookNeutral)) this.lookNeutral = t.look * DEG;
    // Everyone carries the head a little differently over the shoulder, and it shifts through a
    // session. While the board runs roughly straight the "straight ahead" angle follows the rider
    // slowly, so no habit of posture ever becomes a constant pull to one side.
    if (t.lookAdapt > 0 && grounded && Math.abs(leanEdge) < 0.2 && speed > 3 && !this.freeLook) {
      const to = Math.max(20 * DEG, Math.min(95 * DEG, headTurn));
      this.lookNeutral += (to - this.lookNeutral) * Math.min(1, dt / t.lookAdapt);
    }
    let turn = headTurn - this.lookNeutral;
    if (turn > 0) turn *= t.over;
    const headLine = side * turn;
    // The shoulder line: rear hand to lead hand. Pointing the lead shoulder down the board is the
    // closed, fast stance; opening the shoulders leads the board round and scrubs speed.
    const lead = side > 0 ? this.body.left : this.body.right;
    const rear = side > 0 ? this.body.right : this.body.left;
    let trusted = false;
    if (lead && rear) {
      const dx = lead.x - rear.x, dz = lead.z - rear.z;
      if (Math.hypot(dx, dz) > 0.25) {
        const sh = wrapAngle(yawOf(dx, dz) - noseYaw);
        // Hands crossed or behind the back are not a shoulder line.
        if (Math.abs(sh) < 100 * DEG) {
          trusted = true;
          // Hands just found: take the line as it is (no swing in from zero).
          if (this.shoulderTrust <= 0) this.shoulder = sh;
          else this.shoulder += (sh - this.shoulder) * Math.min(1, dt * 30);
        }
      }
    }
    this.shoulderTrust = Math.max(0, Math.min(1, this.shoulderTrust + (trusted ? dt : -dt) / 0.3));
    // Snake: like a snakeboard, a quick twist of the upper body throws the board onto its edge at
    // once, and twisting back throws it onto the other. Only the fast part of the twist counts
    // (it fades in a third of a second), so rhythm makes short linked turns while slowly opening
    // the shoulders or looking around does nothing here. Shoulders when tracked, else the head.
    const byShoulder = this.shoulderTrust >= 1;
    const twistNow = byShoulder ? this.shoulder : headLine * 0.35;
    // Changing the source (hands found or lost) is not a twist.
    if (Number.isNaN(this.twistPrev) || this.freeLook || byShoulder !== this.twistByShoulder) this.twistPrev = twistNow;
    this.twistByShoulder = byShoulder;
    const dTwist = Math.max(-0.5, Math.min(0.5, wrapAngle(twistNow - this.twistPrev)));
    this.twistPrev = twistNow;
    this.snake = (this.snake + dTwist) * Math.exp(-dt / 0.35);
    const sn = Math.max(-1, Math.min(1, this.snake / (t.snakeDeg * DEG)));
    // Left twist = left turn: the same edge the gaze would ask for.
    this.snakeEdge = -sn * Math.abs(sn) * t.snake * this.rideSign * grip(speed + 2);
    const sw = t.shoulder * this.shoulderTrust;
    this.intent = Math.max(-110 * DEG, Math.min(110 * DEG, headLine + this.shoulder * sw));
    // Only shoulders opened on purpose brake: relaxed hands a little off the line never do.
    const openBy = Math.max(0, Math.abs(this.shoulder) - 35 * DEG) / (40 * DEG);
    this.open = Math.min(1, openBy) * this.shoulderTrust;
    let gap = wrapAngle(noseYaw + this.intent - travelYaw);
    const bodyEdge = Math.max(-1, Math.min(1, leanEdge + this.snakeEdge));
    // Past the cone the pull eases in over the first few degrees: no step where steering begins.
    const past = Math.max(0, Math.abs(gap) - this.gaze.freeLook);
    const beyond = (past < EASE ? (past * past) / (2 * EASE) : past - EASE / 2) * t.gaze;
    const pull = -Math.sign(gap) * this.rideSign; // edge sign the gaze would ask for
    const against = bodyEdge * pull < 0 ? Math.min(1, Math.max(0, (Math.abs(bodyEdge) - 0.08) / 0.17)) : 0;
    gap = Math.sign(gap) * (Math.min(Math.abs(gap), this.gaze.freeLook) + beyond * (1 - against));
    f.gazeYaw = travelYaw + gap;
    // Opened shoulders hold the board a little across the line (a skid angle, not a spin): the
    // further open, the more speed it scrubs. Closed shoulders leave the board alone.
    if (this.open > 0 && slip < 60 * DEG) {
      const want = Math.sign(this.shoulder) * this.open * t.scrub * SCRUB_ANGLE;
      const skid = wrapAngle(boardYaw - travelYaw);
      const p = -Math.max(-1, Math.min(1, (want - skid) / (12 * DEG))) * 0.5 * grip(speed) * Math.min(1, this.open * 4);
      // Builds over half a second: a quick wind-up before a lip does not skid the board, braking does.
      this.scrubPivot += (p - this.scrubPivot) * Math.min(1, dt * 2);
    } else this.scrubPivot *= Math.exp(-dt * 6);
    f.travelYaw = travelYaw;
    f.boardYaw = boardYaw;
    f.forwardSign = this.rideSign;
    f.slip = slip;
    f.lateralSpeed = lateralSpeed;
    f.speed = speed;
    f.frameYaw = frameYaw;
    if (this.freeLook) this.gaze.release(dt);
    else this.latest.edge = Math.max(-1, Math.min(1, bodyEdge + this.gaze.update(dt, f, bodyEdge)));
    if (!this.autoGrab) this.latest.grab = 0;
    this.tricks(dt, grounded, (headTurn - this.lookNeutral) * side, lead, rear);
    this.jumping = this.mapper.status.rise > this.jumpCap;
    // Safety: an ollie comes from extending out of a crouch, never from leaving the floor. So a pop
    // only counts if the rider was crouched a moment ago, and never while the head is above the cap.
    if (this.latest.compression > 0.3) this.crouchWindow = 0.35;
    else this.crouchWindow = Math.max(0, this.crouchWindow - dt);
    // Coming back up out of an absorbed landing is not an ollie either.
    this.landGuard = Math.max(0, this.landGuard - dt);
    if (this.jumping || this.crouchWindow <= 0 || this.landGuard > 0) this.latest.pop = 0;
    if (this.latest.pop > 0) this.pendingPop = Math.max(this.pendingPop, this.latest.pop);
  }

  /** What the trick layer hands to the physics this frame (see tricks()). */
  readonly trick = { windup: 0, foreAft: 0, compression: 0, grab: 0, spot: 0, spinDir: 0, air: 0 };
  private readonly grabP = { x: 0, y: 0, z: 0 };

  private windTime = 0;
  private landGuard = 0;
  private backTime = 0;
  private grabHold = 0;

  /**
   * Tricks from the body, phase by phase, the way a rider does them:
   *   wind up   shoulders twisted well round into the spin on the way to the lip (the hands show
   *             it). It is a move, not a posture: shoulders held open for long (braking) unload;
   *   pop       that twist at take-off (own ollie or the auto jump) becomes the spin;
   *   spin      the head leads: while it is turned into the spin the rotation keeps going;
   *   flip      head thrown back = backflip, held until over the top; a hard lean along the
   *             board flips too; the body tucks by itself while flipping;
   *   grab      a hand reached down to the board, in the air only;
   *   spot      head back on the line (looking for the landing): the spin eases off and the
   *             board squares up to the nearest clean landing. A wind-up without a head lead is
   *             therefore a 180;
   *   absorb    ducking at touchdown is the crouch the physics already rewards.
   * headOff: head yaw away from "straight down the line", rad, + = left.
   */
  private tricks(dt: number, grounded: boolean, headOff: number, lead: TrackedHand | null, rear: TrackedHand | null): void {
    const t = this.tune.v, k = this.trick;
    // Wind-up: only a clear twist counts, so steering with the shoulders never loads a spin.
    let w: number;
    if (this.mapper.status.source === 'head') {
      w = this.shoulderTrust >= 1 ? Math.sign(this.shoulder) * Math.min(1, Math.max(0, Math.abs(this.shoulder) - t.wind * DEG) / (t.windSpan * DEG)) : 0;
      this.windTime = w !== 0 ? this.windTime + dt : 0;
      w *= Math.max(0, Math.min(1, (t.windHold - this.windTime) / 0.3));
    } else {
      const b = this.latest.windup;
      w = Math.sign(b) * Math.max(0, Math.abs(b) - 0.65) / 0.35;
    }
    k.foreAft = this.latest.foreAft;
    k.compression = this.latest.compression;
    k.grab = this.autoGrab ? this.latest.grab : 0;
    if (grounded) {
      if (k.air > 0.15) this.landGuard = 0.4;
      this.backTime = 0;
      this.grabHold = 0;
      k.air = 0;
      k.windup = w;
      k.spinDir = Math.abs(w) > 0.05 ? Math.sign(w) : 0;
      k.spot = 0;
      return;
    }
    k.air += dt;
    // The head leads the rotation (+ = left, like the spin). Without it the rider is looking for
    // the landing: after a moment's commitment the spin is eased off and the board squared up.
    const into = headOff * k.spinDir > t.headLead * DEG;
    k.windup = into ? k.spinDir : 0;
    const spotting = k.air > t.spotDelay && !into;
    k.spot = Math.max(0, Math.min(1, k.spot + (spotting ? dt : -dt) / 0.25));

    // Flips. A lean along the board has to be a real throw (the physics starts a flip at 0.45).
    const fa = this.latest.foreAft, a = Math.abs(fa);
    let flip = Math.sign(fa) * (a > 0.55 ? Math.min(1, 0.45 + ((a - 0.55) / 0.25) * 0.55) : (a * 0.45) / 0.55 * 0.95);
    const pitch = Math.asin(Math.max(-1, Math.min(1, this.body.head.fy ?? 0)));
    // Head thrown back: backflip. It has to stay back for a moment, a glance at the sky is not one.
    this.backTime = pitch > t.flipPitch * DEG ? this.backTime + dt : 0;
    if (this.backTime > 0.1) flip = -1;
    k.foreAft = flip;
    if (Math.abs(flip) > 0.45) k.compression = Math.max(k.compression, 0.7); // tuck: a flip needs the speed

    // Grab: a hand reached down beside the board. Only in the air, so it can never trip a turn.
    // Reaching that far down, a bare hand often leaves the headset cameras' sight: a grab that was
    // on stays on for a moment while its hand is lost, instead of dropping the instant it is.
    if (k.air > 0.08 && (this.reaches(lead, t.grabY) || this.reaches(rear, t.grabY))) { k.grab = 1; this.grabHold = 0.6; }
    else if (this.grabHold > 0 && (!lead || !rear)) { k.grab = 1; this.grabHold -= dt; }
    else this.grabHold = 0;
  }

  private reaches(hand: TrackedHand | null, below: number): boolean {
    if (!hand || hand.y > below) return false;
    const p = toStance(this.stance, hand.x, hand.y, hand.z, this.grabP);
    return Math.abs(p.x) < 0.6 && Math.abs(p.z) < 1.1;
  }

  /** Room yaw of the board's nose: a quarter turn from the chest, toward the lead foot. */
  get noseYaw(): number { return this.stance.toeYaw + (this.stance.side === 'regular' ? 1 : -1) * Math.PI / 2; }

  /** Head turn toward the nose that counts as looking straight down the line, rad (starts at Tuning.look, then follows the rider). */
  lookNeutral = NaN;
  /** Fast part of the upper-body twist, rad, and the edge it adds (snakeboard-style quick turns). */
  snake = 0;
  snakeEdge = 0;
  private twistPrev = NaN;
  private twistByShoulder = false;
  private scrubPivot = 0;
  private readonly toeAx = { tx: 0, tz: 0 };
  private stanceToe(): { tx: number; tz: number } {
    this.toeAx.tx = -Math.sin(this.stance.toeYaw);
    this.toeAx.tz = -Math.cos(this.stance.toeYaw);
    return this.toeAx;
  }

  /**
   * Head offset along the toe axis from the calibrated centre, metres, with the swing of the
   * headset round the neck taken out (so turning the head is not a lean). Calibration measures
   * the rider's reach with the same number the steering uses.
   */
  leanOffset(): number {
    const h = this.body.head, ax = this.stanceToe();
    const p = toStance(this.stance, h.x + NECK * (ax.tx - h.fx), h.y, h.z + NECK * (ax.tz - h.fz), this.headP);
    return p.x;
  }

  /** The lean share of the edge command (before the gaze), for diagnostics. */
  get leanAmount(): number { return this.lean.value * this.rideSign * (this.stance.side === 'regular' ? 1 : -1); }

  sample(_dt: number, out: RiderInputState): void {
    const k = this.trick;
    out.edge = this.latest.edge;
    out.foreAft = k.foreAft;
    out.compression = k.compression;
    out.windup = k.windup;
    // Opened shoulders swing the board across the line a little: a speed check. Closed = full speed.
    out.pivot = this.freeLook ? 0 : this.scrubPivot;
    out.grab = k.grab;
    out.spot = k.spot;
    out.assist = this.assist;
    // Deliver a pop exactly once to the physics, even if several physics steps share one frame.
    out.pop = this.pendingPop;
    this.pendingPop = 0;
  }

}

function defaultAssist(): number {
  const p = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('assist') : null;
  const v = p === null || p === '' ? NaN : Number(p);
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.6;
}

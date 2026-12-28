import type { StuntKind } from '../physics/Stunts';
import { Biomechanics, DEFAULT_BIOMECH, createInput, type BodyPose, type RiderInputState } from '../physics/Biomechanics';
import { GazeSteer, type GazeFrame } from '../input/GazeSteer';
import type { InputSource } from '../input/InputSource';
import { STOP_ACROSS, stopThrow } from '../input/StopLaw';
import { PoseMapper, emptyBody, usable, type TrackedBody, type TrackedHand } from './PoseMapper';
import { LeanSteer } from './LeanSteer';
import { defaultStance, toStance, wrapAngle, yawOf, type Stance } from './Stance';
import { Tuning } from './Tuning';

const DEG = Math.PI / 180;
/** Skid angle held with the shoulders fully open and scrub = 1. */
const SCRUB_ANGLE = 24 * DEG;
/** Fast shoulder twist (the part that fades in a third of a second) that throws a slash. */
const SLASH_TWIST = 32 * DEG;
/** Look this far off the line of travel starts the full brake; it is full on 20 degrees further. */
const BRAKE_LOOK = 70 * DEG;
/** Width of the soft start of the gaze pull beyond the free-look cone. */
const EASE = 2 * DEG;
/** How fast the line of travel may move in the room when the rider turns round, rad/s. */
const LINE_RATE = 150 * DEG;
/** How long after getting up a head turned off the line does not steer yet, s (see gotUp). */
const RISING = 0.8;
/** Eyes to neck pivot, metres. */
const NECK = 0.09;
/** The speed check only works with some speed under the board. */
const grip = (speed: number): number => Math.max(0, Math.min(1, (speed - 2) / 4));

/**
 * Thrown rotation: how far the shoulders come round (from where the coil starts to count, over this much more) for the
 * hardest throw, the same for a head alone (it also just looks about), and how long after take-off the body may still swing through, s.
 */
const SWING = 20 * DEG, SWING_FULL = 55 * DEG, HEAD_SWING = 40 * DEG, SWING_AIR = 0.42;
/** A hand coming down this fast hammers the board on, m/s. */
const STRIKE = 1.6;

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
  /**
   * The calm ride (VrRide): the player sits facing down the line, not sideways to it, so leaning right
   * and looking right both go right. Hands rest where they like and mean nothing, and there are no
   * tricks: looking up at the sky in a jump must not start a backflip.
   */
  calm = false;
  /** Hand-reach grab activation is enabled only while both controller triggers are held. */
  autoGrab = false;
  private crouchWindow = 0;
  /** The same for a throw: a coil outlasts the crouch a little longer, legs and shoulders are never quite together. */
  private coilWindow = 0;
  /** Head direction steers: the gap between the gaze and the line of travel becomes an edge command. */
  readonly gaze = new GazeSteer();
  private readonly gazeFrame: GazeFrame = { gazeYaw: 0, travelYaw: 0, boardYaw: 0, forwardSign: 1, slip: 0, lateralSpeed: 0, speed: 0 };
  /**
   * The shoulder line, from the rear hand to the lead hand (controllers or tracked hands), as a
   * yaw away from where this rider usually carries it, rad (+ = opened to the left). 0 = their
   * own relaxed riding stance, the fast one.
   */
  shoulder = 0;
  /** The hands line as measured, and the rider's own habit it is read against (NaN until seen). */
  private shoulderRaw = 0;
  private shoulderNeutral = NaN;
  private foreBase = 0;
  private linePrev = NaN;
  private headPrev = NaN;
  private bodyStep = 0;
  private turnRaw = 0;
  /**
   * The air spin is the rider's own turn (Tuning.bodySpin: 1 = when standing, 2 = always, 0 =
   * never). Otherwise, as for a rider sitting on a chair that does not turn, a wind-up spins.
   */
  get ownSpin(): boolean {
    if (this.throws) return false;
    const m = this.tune.v.bodySpin;
    return !this.calm && this.mapper.status.source === 'head' && (m >= 1.5 || (m >= 0.5 && !this.seated));
  }
  /**
   * Spins and flips are thrown (RiderInputState.thrown): crouched, the shoulders coil up against the spin; coming up
   * they swing round into it, and how far and fast they do is the throw. The room does not have to be turned round in.
   */
  throws = false;
  /**
   * Strong turns, the normal ones (off: OLD_TURNS in the physics, ?turns=0): the look and the lean reach the edge quicker. How far to look for a full
   * turn stays the rider's own setting, and the calm ride stays calm.
   */
  strong = true;
  /** The shoulders' swing of the last moment, rad, + = left (without hands the head's), and the hardest since take-off. */
  private swing = 0;
  private revTime = 0;
  private handsSeen = false;
  /** The rider has turned round: wherever they come down is their new centre. */
  private resettle = false;
  /** The rider stands turned round in the room (after a real 180): chest toward the heel side of the calibration. */
  reversed = false;
  private edgeOut = 0;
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

  /**
   * Room yaw that is "straight ahead" for this rider: where they look when they ride straight
   * (over the lead shoulder; over the other one when they stand turned round after a 180).
   */
  get lineYaw(): number { return Number.isNaN(this.lineNow) ? this.lineTarget() : this.lineNow; }

  /**
   * Room yaw the line of travel is drawn along (XRRig turns the player space to it). With
   * Tuning.aim = 1 it is lineYaw, which makes the steering literal: the middle of the view is
   * where the board is heading. With 0 it is the board's own line under the feet.
   */
  get viewYaw(): number {
    const nose = this.noseYaw;
    return nose + wrapAngle(this.lineYaw - nose) * this.tune.v.aim;
  }

  /**
   * Back on the board after a fall: the view has just opened on the way ahead, and a head still turned to where the fall was
   * watched from is no steering. It counts again once it has come round to the line, at the latest after RISING s.
   */
  gotUp(): void { this.rising = RISING; }
  private rising = 0;

  private lineNow = NaN;
  private lineTarget(): number {
    const side = this.stance.side === 'regular' ? 1 : -1;
    const look = Number.isNaN(this.lookNeutral) ? this.lookUsual : this.lookNeutral;
    return this.stance.toeYaw + side * (this.reversed ? Math.PI - look : look);
  }

  /** Head turn from the toe side to "straight ahead" before anything better is known: the calm rider faces the nose. */
  private get lookUsual(): number { return this.calm ? Math.PI / 2 : this.tune.v.look * DEG; }

  private lookSeen = NaN;
  /** Call every frame of the countdown: where the rider is looking while waiting to drop in. */
  observeLook(dt: number): void {
    const side = this.stance.side === 'regular' ? 1 : -1;
    const turn = wrapAngle(yawOf(this.body.head.fx, this.body.head.fz) - this.stance.toeYaw) * side;
    this.lookSeen = Number.isNaN(this.lookSeen) ? turn : this.lookSeen + (turn - this.lookSeen) * Math.min(1, dt / 0.6);
  }

  /** Start of a run: forget the last one, and take "straight ahead" from where the rider is looking. */
  calibrateSteering(_travelYaw?: number): void {
    // Where the line was drawn until now (the countdown shows it at the usual place): it moves
    // to the newly found one over the first moment of the run instead of jumping there.
    const before = this.lineYaw;
    this.gaze.reset();
    this.rising = 0;
    this.steerLine = NaN;
    this.rideSign = 1;
    this.signTimer = 0;
    this.snake = this.snakeEdge = 0;
    this.twistPrev = NaN;
    this.shoulderNeutral = NaN;
    this.shoulderTrust = 0;
    this.shoulder = this.shoulderRaw = 0;
    this.foreBase = 0;
    this.edgeOut = 0;
    this.reversed = false;
    this.linePrev = this.headPrev = NaN;
    this.turnRaw = 0;
    this.revTime = 0;
    this.resettle = false;
    this.lineNow = NaN;
    // "Straight ahead" is wherever this rider holds the head when looking down the line over the
    // lead shoulder: settled over the countdown when that was watched, else what the last run
    // found, else right now. Only a believable look down the board counts; else Tuning.look.
    const side = this.stance.side === 'regular' ? 1 : -1;
    const now = wrapAngle(yawOf(this.body.head.fx, this.body.head.fz) - this.stance.toeYaw) * side;
    const turn = !Number.isNaN(this.lookSeen) ? this.lookSeen : !Number.isNaN(this.lookNeutral) ? this.lookNeutral : now;
    this.lookSeen = NaN;
    this.lookNeutral = turn > (this.calm ? 60 : 20) * DEG && turn < (this.calm ? 120 : 100) * DEG ? turn : this.lookUsual;
    this.lineNow = before;
  }

  /**
   * Call once per XR frame; travelYaw is the board's current direction across the snow, boardYaw
   * the direction its leading end points (both in the same frame as the tracked head, which itself
   * sits at world yaw frameYaw).
   */
  onFrame(dt: number, travelYaw = this.viewYaw, forwardSign = 1, slip = 0, lateralSpeed = 0, boardYaw = travelYaw, speed = 10, frameYaw = 0, grounded = true): void {
    const t = this.tune.v;
    const sdt = Math.max(1e-3, dt);
    // A turned head swings the headset round the neck (about 9 cm): take that out, or looking over
    // the shoulder would read as leaning onto the heels and the front foot.
    const hd = this.body.head;
    const tAx = this.chestAxis();
    const rawX = hd.x, rawZ = hd.z;
    const leanX = this.leanOffset();
    // (Turned round in the room after a 180, the chest faces the other way.)
    const rv = this.reversed ? -1 : 1;
    hd.x += NECK * (rv * tAx.tx - hd.fx);
    hd.z += NECK * (rv * tAx.tz - hd.fz);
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
      if (this.resettle && grounded) { this.lean.settle(leanX); this.resettle = false; this.foreBase = this.latest.foreAft * rv; }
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
    // The lean is the feel of a turn (its weight), the gaze is the wheel: the lean gets its share.
    const leanEdge = this.latest.edge * t.leanShare;
    hd.x = rawX; hd.z = rawZ;
    // Standing in a room nobody stays on the spot: where the rider's weight sits along the board is
    // read against where it has been lately, so drifting a step toward the nose is not a nose press.
    if (this.mapper.status.source === 'head') {
      this.latest.foreAft *= rv;
      // Sitting, nobody drifts along the board: a clear lean toward the nose is meant (the charge) and is held.
      if (grounded && speed > 3 && t.recentre > 0 && (!this.seated || Math.abs(this.latest.foreAft - this.foreBase) < 0.25)) this.foreBase += (this.latest.foreAft - this.foreBase) * Math.min(1, dt / (t.recentre * 1.5));
      this.latest.foreAft = Math.max(-1, Math.min(1, this.latest.foreAft - this.foreBase));
    }

    // Look where you go. The line of travel is drawn where the rider looks when riding straight
    // (see lineYaw), so the head's direction against it is the steering, read literally: what is in
    // the middle of the view is where the board heads, a small cone round it is free to look in.
    // (Calm: a wider cone to look about in, and a gentler pull beyond it.)
    this.gaze.freeLook = (this.calm ? Math.max(10, t.free) : t.free) * DEG;
    this.gaze.fullTurn = (this.calm ? Math.max(50, t.full) : t.full) * DEG;
    const quick = this.strong && !this.calm;
    this.gaze.rate = t.gazeRate * (quick ? 1.2 : 1);
    this.gaze.lead = t.gazeLead;
    const f = this.gazeFrame;
    const side = this.stance.side === 'regular' ? 1 : -1;
    const noseYaw = this.stance.toeYaw + side * Math.PI / 2;
    if (Number.isNaN(this.lookNeutral)) this.lookNeutral = this.lookUsual;
    // The line moves in the room only when the rider turns round (a 180): eased, never a jump.
    const lineTo = this.lineTarget();
    if (Number.isNaN(this.lineNow)) this.lineNow = lineTo;
    else this.lineNow = wrapAngle(this.lineNow + Math.max(-LINE_RATE * dt, Math.min(LINE_RATE * dt, wrapAngle(lineTo - this.lineNow))));
    const lineYaw = this.lineNow;
    const headLine = wrapAngle(yawOf(h.fx, h.fz) - lineYaw);
    this.rising = Math.abs(headLine) < this.gaze.freeLook ? 0 : Math.max(0, this.rising - dt);
    const looking = this.freeLook || this.rising > 0;
    // Riding more or less straight, "straight ahead" slowly settles on where this rider really
    // holds the head (far too slowly to be seen as the world turning).
    // A head held a few degrees off is a habit and fades; a look further off is steering and stays.
    const habit = Math.min(1, Math.max(0, (20 * DEG - Math.abs(headLine)) / (14 * DEG)));
    if (t.lookAdapt > 0 && grounded && speed > 3 && !this.freeLook && habit > 0) {
      const to = this.lookNeutral + side * (this.reversed ? -1 : 1) * headLine * habit * Math.min(1, dt / t.lookAdapt);
      this.lookNeutral = Math.max((this.calm ? 65 : 25) * DEG, Math.min((this.calm ? 115 : 100) * DEG, to));
    }
    // The shoulder line: rear hand to lead hand. Everyone carries the hands differently (a rear
    // hand held in front of the chest reads as 40 degrees "open"), so it counts against the
    // rider's own habit, which is followed slowly: only a change of the shoulders is a command.
    const lead = this.calm ? null : usable(side > 0 ? this.body.left : this.body.right);
    const rear = this.calm ? null : usable(side > 0 ? this.body.right : this.body.left);
    let trusted = false;
    let line = NaN;
    if (lead && rear) {
      const dx = lead.x - rear.x, dz = lead.z - rear.z;
      if (Math.hypot(dx, dz) > 0.25) line = yawOf(dx, dz);
    }
    // How far the body turned this frame. The head leads a turn and the arms trail it (on a real
    // ride the head showed 140 degrees where the hands showed 95), so with both seen the body is
    // taken as half way between; without hands it is the head. In the air this is what turns the
    // board, see tricks().
    const headYaw = yawOf(h.fx, h.fz);
    let step = Number.isNaN(this.headPrev) ? 0 : wrapAngle(headYaw - this.headPrev);
    // In the air the head alone leads (Darius: "in the air the board always follows the movement from the head").
    this.headStep = Math.max(-0.6, Math.min(0.6, step));
    this.lineStep = !Number.isNaN(line) && !Number.isNaN(this.linePrev) ? Math.max(-0.6, Math.min(0.6, wrapAngle(line - this.linePrev))) : NaN;
    if (!Number.isNaN(line) && !Number.isNaN(this.linePrev)) step = (step + wrapAngle(line - this.linePrev)) / 2;
    this.linePrev = line;
    this.headPrev = headYaw;
    this.bodyStep = Math.max(-0.6, Math.min(0.6, step));
    // No hands to tell: a head turned further from the chest than a neck and a twist of the
    // trunk go means the rider has turned round (see also the landing in tricks()).
    this.handsSeen = !Number.isNaN(line);
    if (this.calm) this.reversed = false;
    else if (Number.isNaN(line)) {
      const neck = wrapAngle(headYaw - this.stance.toeYaw - (this.reversed ? Math.PI : 0));
      this.revTime = Math.abs(neck) > 155 * DEG ? this.revTime + dt : 0;
      if (this.revTime > 0.5) { this.reversed = !this.reversed; this.revTime = 0; this.foreBase = -this.foreBase; this.resettle = true; }
    } else this.revTime = 0;
    if (!Number.isNaN(line)) {
      let sh = wrapAngle(line - noseYaw);
      // After a real 180 the rider stands the other way round in the room (and rides switch): the
      // shoulders are then read against the board's other end.
      const was = this.reversed;
      if (Math.abs(sh) > 115 * DEG) this.reversed = true;
      else if (Math.abs(sh) < 65 * DEG) this.reversed = false;
      if (was !== this.reversed) { this.shoulderTrust = 0; this.foreBase = -this.foreBase; this.resettle = true; }
      if (this.reversed) sh = wrapAngle(sh - Math.PI);
      // Hands crossed or behind the back are not a shoulder line.
      if (Math.abs(sh) < 100 * DEG) {
        trusted = true;
        // Hands just found: take the line as it is (no swing in from zero), and as the habit.
        if (this.shoulderTrust <= 0) {
          this.shoulderRaw = sh;
          if (Number.isNaN(this.shoulderNeutral)) this.shoulderNeutral = Math.max(-60 * DEG, Math.min(60 * DEG, sh));
        } else this.shoulderRaw += wrapAngle(sh - this.shoulderRaw) * Math.min(1, dt * 30);
      }
    }
    this.shoulderTrust = Math.max(0, Math.min(1, this.shoulderTrust + (trusted ? dt : -dt) / 0.3));
    if (Number.isNaN(this.shoulderNeutral)) this.shoulder = 0;
    else {
      if (trusted && grounded && speed > 3 && t.shoulderAdapt > 0) {
        const to = Math.max(-60 * DEG, Math.min(60 * DEG, this.shoulderRaw));
        this.shoulderNeutral += (to - this.shoulderNeutral) * Math.min(1, dt / t.shoulderAdapt);
      }
      this.shoulder = wrapAngle(this.shoulderRaw - this.shoulderNeutral);
    }
    // Snake: like a snakeboard, a quick twist of the upper body throws the board onto its edge at
    // once, and twisting back throws it onto the other. Only the fast part of the twist counts
    // (it fades in a third of a second), so rhythm makes short linked turns while slowly opening
    // the shoulders or looking around does nothing here. Shoulders when tracked, else the head.
    const byShoulder = this.shoulderTrust >= 1;
    const twistNow = byShoulder ? this.shoulderRaw : headLine * 0.35;
    // Changing the source (hands found or lost) is not a twist.
    if (Number.isNaN(this.twistPrev) || looking || byShoulder !== this.twistByShoulder) this.twistPrev = twistNow;
    this.twistByShoulder = byShoulder;
    const dTwist = Math.max(-0.5, Math.min(0.5, wrapAngle(twistNow - this.twistPrev)));
    this.twistPrev = twistNow;
    this.snake = (this.snake + dTwist) * Math.exp(-dt / 0.35);
    const sn = Math.max(-1, Math.min(1, this.snake / (t.snakeDeg * DEG)));
    // Left twist = left turn: the same edge the gaze would ask for.
    this.snakeEdge = -sn * Math.abs(sn) * t.snake * this.rideSign * grip(speed + 2);
    const sw = t.shoulder * this.shoulderTrust;
    // Look ahead, not at your feet: the look steers by where it meets the snow down the line. Tipped
    // steeply down (at the board and the boots, 55 to 70 degrees under the horizon on any slope) it
    // stops counting, and the steering stays where it was until the eyes come back up.
    const downLook = -Math.asin(Math.max(-1, Math.min(1, h.fy ?? 0)));
    this.lookAhead = Math.max(0, Math.min(1, (70 * DEG - downLook) / (15 * DEG)));
    if (Number.isNaN(this.steerLine) || this.lookAhead >= 1) this.steerLine = headLine;
    else this.steerLine += wrapAngle(headLine - this.steerLine) * this.lookAhead * Math.min(1, dt * 8);
    this.intent = Math.max(-110 * DEG, Math.min(110 * DEG, this.steerLine + this.shoulder * sw));
    // Only shoulders opened on purpose brake: relaxed hands a little off the line never do.
    // Shoulders that turn with the look are the turn itself, never a brake: only what they open
    // beyond where the head is looking counts (a big look drags the whole upper body round with it).
    const withLook = Math.max(0, headLine * Math.sign(this.shoulder));
    const openBy = Math.max(0, Math.abs(this.shoulder) - withLook - 35 * DEG) / (40 * DEG);
    this.open = Math.min(1, openBy) * this.shoulderTrust;
    if (this.throws && this.latest.compression > 0.3) this.open = 0; // coiled up for a throw, not braking
    const bodyEdge = Math.max(-1, Math.min(1, leanEdge + this.snakeEdge));
    // The view trails the board through a turn (comfort smoothing), so the line of travel runs
    // ahead of the middle of the view. While the lean is carrying that turn the trailing is not
    // counted as "looking the other way": a carve on the body alone holds with the head still.
    const lag = wrapAngle(travelYaw - this.viewYaw);
    const carried = -Math.sign(lag) * this.rideSign * bodyEdge > 0 ? Math.min(1, Math.max(0, (Math.abs(bodyEdge) - 0.05) / 0.15)) : 0;
    let gap = wrapAngle(this.intent - lag * (1 - carried));
    // Past the cone the pull eases in over the first degrees: no step where steering begins.
    const past = Math.max(0, Math.abs(gap) - this.gaze.freeLook);
    const beyond = (past < EASE ? (past * past) / (2 * EASE) : past - EASE / 2) * t.gaze;
    gap = Math.sign(gap) * (Math.min(Math.abs(gap), this.gaze.freeLook) + beyond);
    f.gazeYaw = travelYaw + gap;
    // Opened shoulders hold the board a little across the line (a skid angle, not a spin): the
    // further open, the more speed it scrubs. Closed shoulders leave the board alone.
    // Opened hard (well past a speed check) it is the full brake: the board swings right across the
    // line onto its uphill edge, a hockey stop, and the physics holds it still once it has stopped.
    // Full brake (standing or seated): look right across the slope, far past any steering look, and
    // keep looking. The board is thrown across the line onto its uphill edge, a hockey stop, and the
    // physics holds it still once it has stopped. A glance does nothing.
    const style = !this.seated && grounded && !this.freeLook;
    const across = grounded && !looking && this.lookAhead >= 1 ? Math.min(1, Math.max(0, (Math.abs(gap) - (this.braking > 0 ? BRAKE_LOOK - 20 * DEG : BRAKE_LOOK)) / (20 * DEG))) : 0;
    this.brakeTime = across > 0 ? this.brakeTime + dt : 0;
    const hard = this.brakeTime > 0.25 ? Math.max(across, this.braking > 0 ? 0.5 : 0) : 0;
    this.braking = hard;
    if (hard > 0) {
      const want = Math.sign(gap) * STOP_ACROSS;
      const skid = wrapAngle(boardYaw - travelYaw);
      // Thrown across fast and kept pushed there, or the slide ends by itself (the shared stop law).
      this.scrubPivot += (-stopThrow(want - skid) - this.scrubPivot) * Math.min(1, dt * 14);
    } else if (this.open > 0 && slip < 60 * DEG) {
      const want = Math.sign(this.shoulder) * this.open * t.scrub * SCRUB_ANGLE;
      const skid = wrapAngle(boardYaw - travelYaw);
      const p = -Math.max(-1, Math.min(1, (want - skid) / (12 * DEG))) * 0.5 * grip(speed) * Math.min(1, this.open * 4);
      // Builds over half a second: a quick wind-up before a lip does not skid the board, braking does.
      this.scrubPivot += (p - this.scrubPivot) * Math.min(1, dt * 2);
    } else this.scrubPivot *= Math.exp(-dt * 6);
    // Slash: in a turn, the shoulders thrown fast further into it kick the tail out into a short slide; the
    // physics brings it back onto the line. Butter: pressed over the nose or the tail, a twist of
    // the shoulders spins the board on that end.
    if (style && hard <= 0 && this.shoulderTrust >= 1 && Math.abs(this.snake) > SLASH_TWIST && this.carveTime > 0.4 && gap * this.snake > 0 && this.slashTime <= 0 && this.slashRest <= 0) {
      this.slashTime = 0.28;
      this.slashRest = 0.9;
      this.slashDir = Math.sign(this.snake);
    }
    // Only out of a turn already being ridden: a twist that starts the turn (or winds up for a lip) is no slash.
    this.carveTime = grounded && Math.abs(this.edgeOut) > 0.3 ? this.carveTime + dt : 0;
    this.slashTime = Math.max(0, this.slashTime - dt);
    this.slashRest = Math.max(0, this.slashRest - dt);
    const pressedEnd = style && Math.abs(this.latest.foreAft) > 0.6 && this.shoulderTrust >= 1;
    const butterTwist = pressedEnd ? Math.sign(this.shoulder) * Math.min(1, Math.max(0, Math.abs(this.shoulder) - 15 * DEG) / (30 * DEG)) : 0;
    this.stylePivot = this.slashTime > 0 ? -this.slashDir * 0.9 : -butterTwist;
    f.travelYaw = travelYaw;
    f.boardYaw = boardYaw;
    f.forwardSign = this.rideSign;
    f.slip = slip;
    f.lateralSpeed = lateralSpeed;
    f.speed = speed;
    f.frameYaw = frameYaw;
    // In the air there is nothing to steer: the look starts afresh when the board is down again.
    if (looking || !grounded) this.gaze.release(dt);
    else {
      this.latest.edge = Math.max(-1, Math.min(1, bodyEdge + this.gaze.update(dt, f, bodyEdge)));
      // Looking right across the slope is a stop, not a turn: a strong turn would have come half round to the look before the brake is on.
      if (quick && hard === 0) this.latest.edge *= 1 - across;
      // Full brake: the uphill edge, whichever way the board was swung.
      if (hard > 0 && Math.abs(lateralSpeed) > 0.4) this.latest.edge += (-Math.sign(lateralSpeed) * 0.9 - this.latest.edge) * hard;
    }
    // Tension: the edge the board gets holds steady through the small stuff (a body is never
    // still) and still snaps over at once on a real move. In the air the board lies flat and
    // quiet; the edge comes back in as it touches down.
    const want = grounded ? this.latest.edge : 0;
    const move = Math.abs(want - this.edgeOut);
    const calm = 30 - 26 * t.hold;
    const snap = quick ? 40 : 34;
    const rate = grounded ? calm + (snap - calm) * Math.min(1, move / (quick ? 0.25 : 0.3)) : 14;
    this.edgeOut += (want - this.edgeOut) * Math.min(1, dt * rate);
    if (!this.autoGrab) this.latest.grab = 0;
    this.tricks(dt, grounded, headLine, lead, rear);
    this.jumping = this.mapper.status.rise > this.jumpCap;
    // Safety: an ollie comes from extending out of a crouch, never from leaving the floor. So a pop
    // only counts if the rider was crouched a moment ago, and never while the head is above the cap.
    if (this.latest.compression > 0.3) { this.crouchWindow = 0.35; this.coilWindow = 0.5; }
    else { this.crouchWindow = Math.max(0, this.crouchWindow - dt); this.coilWindow = Math.max(0, this.coilWindow - dt); }
    // Coming back up out of an absorbed landing is not an ollie either.
    this.landGuard = Math.max(0, this.landGuard - dt);
    if (this.jumping || this.crouchWindow <= 0 || this.landGuard > 0) this.latest.pop = 0;
    if (this.latest.pop > 0) this.pendingPop = Math.max(this.pendingPop, this.latest.pop);
  }

  /** What the trick layer hands to the physics this frame (see tricks()). */
  readonly trick = { windup: 0, foreAft: 0, compression: 0, grab: 0, spot: 0, spinDir: 0, air: 0, turn: 0, feet: 0, flip: 0 };
  /** This air a hand has had the board (lead, rear): pulled back up, it takes that foot out of its binding. */
  private hadLead = false;
  private hadRear = false;
  /** Seconds a hard blow downward still counts for the board hammered on, and where the hands were last. */
  private strikeLeft = 0;
  private readonly handWas = [NaN, NaN];
  /** The stunt the hands ask for (Stunts.ts): feet are out as long as it lasts. */
  private stunt: StuntKind = '';
  /** Seconds the hands have been neither here nor there since they last asked for it. */
  private stuntLost = 0;
  /** Slammed shut: nothing starts again before the hands have come up from the board. */
  private stuntShut = false;
  private readonly grabP = { x: 0, y: 0, z: 0 };

  /** On a rail or a log: the shoulders turn the board on it, the weight along the board presses nose or tail. */
  onRail = false;
  /** Whole turns the board makes beyond the rider's own, rad: turning round while tucked, the same momentum spins it faster. */
  private extraTurn = 0;
  private ownTurn = 0;
  /** This air began on a rail. */
  private offRail = false;
  private windTime = 0;
  private landGuard = 0;
  private backTime = 0;
  private headStep = 0;
  /** 0..1 full brake asked for (shoulders opened hard). */
  braking = 0;
  private brakeTime = 0;
  private carveTime = 0;
  private slashTime = 0;
  private slashRest = 0;
  private slashDir = 0;
  private stylePivot = 0;
  /** Head turn the steering goes by (held while the rider looks down at the board), and 0..1 how much the look counts. */
  private steerLine = NaN;
  lookAhead = 1;
  private lineStep = NaN;
  private headTurn = 0;
  private handTurn = 0;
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
   *   absorb    standing up for the snow and ducking as it arrives: the legs soak the landing up.
   * headOff: head yaw away from "straight down the line", rad, + = left.
   */
  private tricks(dt: number, grounded: boolean, headOff: number, lead: TrackedHand | null, rear: TrackedHand | null): void {
    const t = this.tune.v, k = this.trick;
    this.blow(dt, 0, lead);
    this.blow(dt, 1, rear);
    this.strikeLeft = Math.max(0, this.strikeLeft - dt);
    // Wind-up: only a clear twist counts, so steering with the shoulders never loads a spin.
    let w: number;
    // The rider's own turn drives the spin (standing play): no wind-up, no spin that runs by itself.
    const own = this.ownSpin;
    const step = Number.isNaN(this.lineStep) ? this.headStep : this.lineStep;
    this.swing = (this.swing + step) * Math.exp(-dt / 0.3);
    if (this.throws) w = this.thrownNow();
    else if (own) w = 0;
    else if (this.mapper.status.source === 'head') {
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
      // The board went round with the rider: after an odd number of half turns they stand the
      // other way round in the room. The hands show that by themselves; without them, this does.
      if (k.air > 0 && own && !this.handsSeen && Math.abs(Math.round(k.turn / Math.PI)) % 2 === 1) {
        this.reversed = !this.reversed;
        this.foreBase = -this.foreBase;
        this.resettle = true;
      }
      this.backTime = 0;
      this.grabHold = 0;
      this.hadLead = this.hadRear = false;
      k.feet = 0;
      this.stunt = '';
      this.stuntShut = false;
      k.air = k.flip = 0;
      k.windup = w;
      k.spinDir = Math.abs(w) > 0.05 ? Math.sign(w) : 0;
      k.spot = 0;
      k.turn = 0;
      this.extraTurn = 0;
      this.offRail = false;
      // A turn begun on the way up the lip counts: the last moment before take-off is kept.
      this.turnRaw = (this.turnRaw + this.bodyStep) * Math.exp(-dt / 0.3);
      return;
    }
    k.air += dt;
    if (own) {
      // Turn 180 and the board turns 180. A jump turn in a room comes up short of what it felt
      // like (measured on a real ride: head 140 degrees, hands 95, meant as a 180), and arms and
      // head move about in any air. So between clean landings (nose or tail down the line, every
      // half turn) the board does not follow degree for degree: the first part of a half turn
      // leaves it alone, and once the rider is clearly going round it goes all the way.
      // The head leads and the board goes with it. When the head stops early to spot the landing
      // while the body keeps turning, the body (the hands' line) carries the rest: whichever is further round.
      if (k.air <= dt * 1.5) { this.headTurn = this.handTurn = this.turnRaw; this.ownTurn = 0; }
      const was = this.turnRaw;
      this.headTurn += this.headStep;
      this.handTurn += Number.isNaN(this.lineStep) ? this.headStep : this.lineStep;
      this.turnRaw = Math.abs(this.headTurn) >= Math.abs(this.handTurn) ? this.headTurn : this.handTurn;
      // On a rail every quarter turn is a place to be. Off one, standing across it still, the board comes back straight.
      if (this.onRail) this.offRail = true;
      const unit = this.onRail ? Math.PI / 2 : Math.PI;
      const halves = Math.abs(this.turnRaw) / unit, whole = Math.floor(halves), part = halves - whole;
      const x = Math.max(0, Math.min(1, this.offRail && !this.onRail ? (part - 0.55) / 0.3 : (part - 0.2) / 0.4));
      const snapped = x * x * (3 - 2 * x);
      const to = Math.sign(this.turnRaw) * (whole + part + (snapped - part) * Math.min(1, t.spinSnap)) * unit;
      // Small is fast: knees pulled up or a hand on the board while going round, and the board gets ahead
      // of the body by whole turns (a real 360 tucked is a 1080). Opened up, it settles on the next whole
      // one, so it always comes down the way the rider stands in the room.
      const step = (this.turnRaw - was) / Math.max(1e-3, dt);
      const small = Math.max(k.grab, (this.latest.compression - 0.45) / 0.35);
      if (small > 0 && Math.abs(step) > 90 * DEG && Math.abs(this.turnRaw) > 40 * DEG && !this.onRail) this.extraTurn += step * dt * t.tuckSpin * Math.min(1, small);
      else {
        const d = Math.round(this.extraTurn / (2 * Math.PI)) * 2 * Math.PI - this.extraTurn;
        this.extraTurn += Math.sign(d) * Math.min(Math.abs(d), 7 * dt);
      }
      this.ownTurn += (to - this.ownTurn) * Math.min(1, dt * 25);
      k.turn = this.ownTurn + this.extraTurn;
    }
    if (this.onRail) {
      k.windup = w;
      k.spinDir = Math.abs(w) > 0.05 ? Math.sign(w) : 0;
      k.spot = 0;
      k.foreAft = this.latest.foreAft;
      this.backTime = 0;
      this.railHands(dt, lead, rear);
      return;
    }
    if (this.throws) {
      // Only the moment of the take-off counts; after it the throw turns by itself, and the look is free to find the landing.
      const open = k.air < SWING_AIR, sw = Math.abs(this.swing) > (this.shoulderTrust >= 1 ? SWING : HEAD_SWING);
      k.windup = open && sw ? w : 0;
      k.spot = 0;
    }
    // The head leads the rotation (+ = left, like the spin). Without it the rider is looking for
    // the landing: after a moment's commitment the spin is eased off and the board squared up.
    const into = !own && headOff * k.spinDir > t.headLead * DEG;
    if (!this.throws) k.windup = into ? k.spinDir : 0;
    const spotting = !own && !this.throws && k.air > t.spotDelay && !into;
    k.spot = Math.max(0, Math.min(1, k.spot + (spotting ? dt : -dt) / 0.25));

    // Flips. A lean along the board has to be a real throw (the physics starts a flip at 0.45).
    const fa = this.latest.foreAft, a = Math.abs(fa);
    let flip = Math.sign(fa) * (a > 0.55 ? Math.min(1, 0.45 + ((a - 0.55) / 0.25) * 0.55) : (a * 0.45) / 0.55 * 0.95);
    // Turning round moves the head about on its own: while the rider spins, a lean is no flip.
    if (own && Math.abs(this.turnRaw) > 25 * DEG) flip = 0;
    const pitch = Math.asin(Math.max(-1, Math.min(1, this.body.head.fy ?? 0)));
    // Head thrown back: backflip. It has to stay back for a moment, a glance at the sky is not one.
    // The flip follows the head: the further back it goes the faster the board comes over, and
    // looking forward again stops driving it, so the board settles level for the landing.
    // Not on a ripple hop, and not while the rider is turning round (that moves the head about too).
    const back = (pitch / DEG - t.flipPitch) / 10;
    const mayFlip = k.air > 0.08 && !(own && Math.abs(this.turnRaw) > 25 * DEG);
    this.backTime = back > 0 && mayFlip ? this.backTime + dt : 0;
    if (this.backTime > 0.1) flip = -(0.6 + 0.4 * Math.min(1, back));
    // Thrown: the head goes back (or the weight over the nose) at the take-off, and the flip goes round by itself.
    k.flip = this.throws && k.air < SWING_AIR + 0.05 && Math.abs(flip) > 0.45 ? -flip : 0;
    if (this.throws) flip = 0;
    // Not flipping, the board lies level in the air: weight moving about does not rock it.
    k.foreAft = Math.abs(flip) > 0.45 ? flip : 0;
    if (Math.abs(flip) > 0.45) k.compression = Math.max(k.compression, 0.7); // tuck: a flip needs the speed

    // Grab: a hand reached down beside the board. Only in the air, so it can never trip a turn.
    // Reaching that far down, a bare hand often leaves the headset cameras' sight: a grab that was
    // on stays on for a moment while its hand is lost, instead of dropping the instant it is.
    if (k.air > 0.08 && (this.reaches(lead, t.grabY) || this.reaches(rear, t.grabY))) { k.grab = 1; this.grabHold = 0.6; }
    else if (this.grabHold > 0 && (!lead || !rear)) { k.grab = 1; this.grabHold -= dt; }
    else this.grabHold = 0;

    // Super moves: grab the board, then pull that hand back up past the knees and the foot on that
    // side comes out of its binding (lead hand = leading foot). One hand up and the other still on
    // the board: both feet out, the board held under you (no-footer). Both hands up: the board comes
    // up with them (board-off). Back down to the board, or near the snow, the feet strap in.
    const downL = k.air > 0.08 && this.reaches(lead, t.grabY), downR = k.air > 0.08 && this.reaches(rear, t.grabY);
    if (downL) this.hadLead = true;
    if (downR) this.hadRear = true;
    const lift = t.grabY + t.superLift;
    const upL = this.hadLead && !!lead && lead.y > lift, upR = this.hadRear && !!rear && rear.y > lift;
    k.feet = upL && upR ? 3 : (upL && downR) || (upR && downL) ? 3 : upL ? 1 : upR ? 2 : 0;
    // (A hand lifted with the board in it is not grabbing it at the board any more.)
    if (upL && upR) k.grab = 0;
    // Both hands up with the board, held level: overhead. One hand high and one low, the way a guitar hangs: it is played.
    const slant = upL && upR ? Math.abs(lead!.y - rear!.y) : 0;
    this.stunt = slant > (this.stunt === 'Headliner' ? 0.1 : 0.25) ? 'Headliner' : '';
  }

  /**
   * Stunts on a rail: reach both hands down to the board and you stand on them. From there one hand pulled up brings
   * the board out in it, both bring it up as a guitar; hands back down hard, or simply back to riding, slam it on.
   */
  private railHands(dt: number, lead: TrackedHand | null, rear: TrackedHand | null): void {
    const t = this.tune.v, k = this.trick, lift = t.grabY + t.superLift;
    const downL = this.reaches(lead, t.grabY), downR = this.reaches(rear, t.grabY), was = this.stunt;
    const upL = !!lead && lead.y > lift, upR = !!rear && rear.y > lift, seen = !!lead && !!rear;
    let now: StuntKind = '';
    if (this.stuntShut) { if (seen && !downL && !downR) this.stuntShut = false; }
    else if (was === 'Headliner') now = (upL || upR) && !(downL || downR) ? was : '';
    else if (downL && downR) now = was === 'Lighthouse' ? '' : 'Skyscraper';
    else if (was !== '' && upL && upR) now = 'Headliner';
    else if (was !== '' && ((upL && downR) || (upR && downL))) now = 'Lighthouse';
    // On the way from one to the next, or out of the cameras' sight for a moment, it goes on.
    this.stuntLost = now !== '' ? 0 : this.stuntLost + dt;
    if (now === '' && was !== '' && (was === 'Skyscraper' || !seen) && this.stuntLost < (seen ? 0.35 : 0.6)) now = was;
    if (now === '' && was !== '') this.stuntShut = true;
    this.stunt = now;
    k.feet = now === '' ? 0 : 3;
    // Coming back up from the board is no jump off the rail.
    if (now !== '' || was !== '') this.landGuard = 0.5;
  }

  /**
   * The throw as it stands, -1..1, + = left. Swinging through on the way up it is that swing; crouched and still it
   * is the coil, which goes the other way when it is let go. Standing tall there is none: looking and steering turn the shoulders too.
   */
  private thrownNow(): number {
    if (this.coilWindow <= 0 && this.latest.compression <= 0.3 && this.trick.air === 0) return 0;
    const seen = this.shoulderTrust >= 1, from = seen ? SWING : HEAD_SWING;
    const by = Math.abs(this.swing) > from ? this.swing : seen && Math.abs(this.shoulder) > SWING ? -this.shoulder : 0;
    return by === 0 ? 0 : Math.sign(by) * Math.min(1, (Math.abs(by) - from) / SWING_FULL + 0.15);
  }

  /** A hand coming down fast: the board being hammered on under the feet. */
  private blow(dt: number, i: 0 | 1, hand: TrackedHand | null): void {
    const y = hand ? hand.y : NaN, was = this.handWas[i]!;
    this.handWas[i] = y;
    const fall = (was - y) / Math.max(1e-3, dt);
    // (faster than any arm: a hand found again somewhere else)
    if (fall > STRIKE && fall < 12) this.strikeLeft = 0.25;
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

  /** Where the chest faces: over the toes, or down the line in the calm ride. */
  private chestAxis(): { tx: number; tz: number } {
    const a = this.stanceToe();
    if (this.calm) { const yaw = this.noseYaw; a.tx = -Math.sin(yaw); a.tz = -Math.cos(yaw); }
    return a;
  }

  /**
   * Head offset along the toe axis from the calibrated centre, metres, with the swing of the
   * headset round the neck taken out (so turning the head is not a lean). Calibration measures
   * the rider's reach with the same number the steering uses.
   */
  leanOffset(): number {
    const h = this.body.head, ax = this.chestAxis(), rv = this.reversed ? -1 : 1;
    const p = toStance(this.stance, h.x + NECK * (rv * ax.tx - h.fx), h.y, h.z + NECK * (rv * ax.tz - h.fz), this.headP);
    return p.x;
  }

  /** The edge the board is given: lean and look together, held steady, flat in the air. */
  get edgeCommand(): number { return this.edgeOut; }

  /** The lean share of the edge command (before the gaze), for diagnostics. */
  get leanAmount(): number { return this.lean.value * this.rideSign * (this.stance.side === 'regular' ? 1 : -1); }

  sample(_dt: number, out: RiderInputState): void {
    const k = this.trick;
    out.edge = this.edgeOut;
    out.foreAft = k.foreAft;
    out.compression = k.compression;
    out.windup = k.windup;
    // Opened shoulders swing the board across the line a little: a speed check. Closed = full speed.
    out.pivot = this.freeLook ? 0 : Math.max(-2, Math.min(2, this.scrubPivot + this.stylePivot));
    out.grab = k.grab;
    out.feet = k.feet;
    out.stunt = this.stunt;
    out.strike = this.strikeLeft > 0;
    out.spot = k.spot;
    // Stretched out tall = laid out in the air (crouched = tucked, through the compression).
    out.style = this.latest.style ?? 0;
    if (this.ownSpin) out.turn = k.turn;
    else delete out.turn;
    out.thrown = this.throws && !this.calm;
    if (out.thrown) out.flip = k.flip;
    else delete out.flip;
    out.assist = this.assist;
    // Deliver a pop exactly once to the physics, even if several physics steps share one frame.
    out.pop = this.pendingPop;
    this.pendingPop = 0;
    if (this.calm) {
      out.pop = out.windup = out.grab = out.feet = 0;
      out.stunt = '';
      out.strike = false;
      if (this.trick.air > 0) out.foreAft = 0;
    }
  }

}

function defaultAssist(): number {
  const p = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('assist') : null;
  const v = p === null || p === '' ? NaN : Number(p);
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.6;
}

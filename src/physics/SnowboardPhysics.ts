import { Vector3 } from 'three';
import type { BailReason, EventBus, GameEvents, GrabKind, LandingEvent } from '../core/EventBus';
import type { Ground, GroundSample } from '../terrain/Ground';
import { type BlockFaces, type BlockMeeting, meetBlock, STANDS } from '../terrain/SeracBlock';
import type { RiderInputState } from './Biomechanics';
import { Bindings } from './Bindings';
import type { StuntKind } from './Stunts';
import { LINE_FALL, LINE_STIFFNESS, type Rail, type RailProvider } from './Rails';
import { Effort } from './Effort';
import { FEET, Ragdoll } from './Ragdoll';
import { railTrickName, type RailPose } from './RailTricks';
import { DEFAULT_BODY, RiderBody } from './RiderBody';
import { SURFACES } from './SurfaceModel';

/**
 * Snow that stands this much higher after a step than the rider was going, m, and this many times as much as they went, is a wall
 * and nobody rides up it: the side of a crack, the foot of a bank of 80 degrees. (The steepest pipe there is: 0.3 m, 1.8 times.)
 */
const WALL_UP = 0.45, WALL_STEEP = 2.5;
/** Crazy tubes are solid from just above the ground lock window up to the rider's head (top above the board base, m); beside one the rider is eased out within BUMP_SOFT and held BUMP_HARD clear. In the canyon, where it is hit, it lets the rider out again at BUMP_OUT, m/s. */
/** Speed a perfect slam gives, m/s, over half a second. */
const PERFECT_PUSH = 2;
/** Rail butter: full stick spins the board round on the rail at this rate (rad/s, a 360 in a second); below RAIL_BUTTER_DEAD the stick does nothing. */
const RAIL_BUTTER_RATE = 2 * Math.PI, RAIL_BUTTER_DEAD = 0.2;
/**
 * Rail hops (from Darius: jump up off a rail and land on it again, like on waves, with flips):
 * the most a pop off a rail lifts (m, full charge; a tap ~40 %), how long the rail just left stays out
 * of reach while the rider rises (s, of leftRailTime's 0.35), and how far from right way up (rad) a flip
 * may still land on a rail.
 */
const RAIL_HOP = 1.8, RAIL_HOP_BLOCK = 0.3, RAIL_FLIP_SLOP = (50 * Math.PI) / 180;
/**
 * Thrown rotation (RiderInputState.thrown): seconds after take-off in which the body can still add to it, how much
 * the arms can trim it in the air (share of its speed), the most a carve into the lip adds (rad/s), and the hardest
 * a flip can be thrown to get round in a short flight (times flipRate).
 */
const THROW_OPEN = 0.5, THROW_TRIM = 0.2, CARVE_THROW = 0.6, FLIP_HARDEST = 1.8;
/** Of a hit on a wall of rock: how much is rubbed away along it, how much thrown back, what an edge caught with the shoulder takes, and how much more than a boulder it needs for a fall (seen from afar, a wall is met with the arms up). */
const STONE_RUBS = 0.35, STONE_BOUNCE = 0.15, STONE_CLIPS = 0.25, STONE_FALL = 1.25;
const TUBE_POP = 0.75, BUMP_LOW = 0.36, BUMP_HIGH = 1.9, BUMP_SOFT = 0.9, BUMP_HARD = 0.4, BUMP_OUT = 6;
/** Who meets an avalanche fence at no more than this angle scrapes along it. */
const SCRAPES = (40 * Math.PI) / 180;
/** The most a board that runs off a built lip is turned up to the way the lip points, rise per metre. */
const LIP_LATE = 0.3;
/** Snow this far under the board's path one metre on is an edge, not a roll: it is flown off, m. */
const EDGE = 1.2;
const DEG = Math.PI / 180;

/** Slowest a board planes across open water, m/s (pond-skim riders hit it far faster). */
const SKIM_SPEED = 6;

export interface PhysicsConfig {
  gravity: number;
  /** Board sidecut radius, metres (typical 7-8 m). */
  sidecutRadius: number;
  maxEdgeAngle: number;
  /** Edge angle slew rate, rad/s. */
  edgeRate: number;
  /** Below this |edge| the board is considered flat-based, rad. */
  flatEdge: number;
  /** Edge angle by which the sidecut has fully bitten, rad. Below it the turn builds in progressively. */
  edgeBite: number;
  /** Slip angle (rad) up to which an engaged edge carves cleanly (scaled by surface grip). */
  carveSlip: number;
  /** Lateral grip at zero edge, in g. Max carve acceleration = g * grip * (gripBase + tan(edge)). */
  gripBase: number;
  /** Air drag coefficient k in a = k*v^2 (0.5*rho*CdA/m). */
  drag: number;
  /** Max ollie height at pop = 1, metres. */
  ollieHeight: number;
  /** Lateral (cross-board) speed needed for an edge catch, m/s. */
  catchLateralSpeed: number;
  /** Leading edge counts as "dropped" when edge*sign(lateral) > -catchEdgeTolerance, rad. */
  catchEdgeTolerance: number;
  /** Seconds after leaving a lip during which a pop still fires (coyote time). */
  coyoteTime: number;
  /** Leg travel used for pumping, metres. */
  legRange: number;
  /** Board pivot rate on the snow from upper-body counter-rotation, rad/s at windup = 1. */
  pivotRate: number;
  /** Spin rate at windup = 1, standing tall, rad/s. */
  maxSpinRate: number;
  /** In-air yaw adjustment rate from windup (after take-off), rad/s. */
  airYawControl: number;
  /** Fraction of moment of inertia removed at full tuck. */
  tuckInertiaDrop: number;
  /** Fraction of moment of inertia added laid out long (input.style -1): turns that much slower. */
  layInertia: number;
  /** Airtime below which touchdown is treated as continuous ground contact, s. */
  minAirTime: number;
  /** Impact speed into the surface that always bails, m/s. */
  bailImpact: number;
  /** Impact speed above which a landing is at best sketchy, m/s. */
  stompImpact: number;
  /** Board-vs-travel misalignment that bails / makes a landing sketchy, rad. */
  bailMisalign: number;
  stompMisalign: number;
  /** Rail balance: inverted-pendulum stiffness (g/L), correction gain, damping, fall angle. */
  railStiffness: number;
  railControl: number;
  railDamping: number;
  railFallAngle: number;
  /** Seconds the edge-catch condition must persist before it bails; inside it the rider wobbles and can save it. */
  catchGrace: number;
  /** Max yaw rate (rad/s) the landing assist uses to square the board to travel just before touchdown. */
  landingAssistRate: number;
  /** Look-ahead (s) before predicted touchdown in which the landing assist acts. */
  landingAssistWindow: number;
  /** Fraction by which full compression (bent knees) raises the impact a landing can absorb. */
  absorbGain: number;
  /** How much faster (rad/s) the board may yaw than the travel when a carve washes out. */
  washYaw: number;
  /** Max board yaw rate in a skidded turn, rad/s. */
  skidTurnRate: number;
  /** Arcade flip rate at full fore/aft lean in the air, rad/s (tuck speeds it up). */
  flipRate: number;
  /** |fore/aft| below which the air lean does not start a flip. */
  flipDeadzone: number;
  /** Flip angle away from upright (mod 360) that still lands, rad. */
  flipLandTolerance: number;
  /** How fast a turn can build or fade on the snow, rad/s^2. */
  yawSlew: number;
  /** Speed-squared drag of a board sunk in deep snow, 1/m at full sink (what makes powder slow). */
  powderDrag: number;
  /** Edge hold in deep snow relative to the surface table (1 = as tabled; higher = powder banks hold a carve). */
  powderGrip: number;
  /** How many times its own weight the board stays sucked to rough snow over a crest before it flies (legs soaking the bump). */
  crestHold: number;
  /** Drop (m) below the board's path that still counts as snow to ride down, not a ledge to fly off. */
  ledgeDrop: number;
  /** 1 = a carve asked past its grip settles into a steady drift at the slip limit instead of breaking into a skid and back. */
  driftHold: number;
  /** Seconds of flight the legs simply follow: a crest whose air would be shorter than this is ridden over, board on the snow (0 = off). */
  hopFollow: number;
  /**
   * 1 = the turn's shape follows the speed: the board never asks for more turn than its edge can hold,
   * so the same command is a wide clean arc when fast (constant side force, radius grows with speed squared)
   * and the nose stays on the line of travel. 0 = the sidecut radius is asked for at any speed.
   */
  speedShape: number;
  /** Share of the sidecut radius taken off when nearly stopped, fading out by 10 m/s: tight turns when slow. */
  slowTighten: number;
  /**
   * Seconds a deliberate board pivot (slash, butter) keeps the edges from catching, and in which the
   * board swings back onto the line of travel by itself once the pivot is let go (0 = off).
   */
  slideGrace: number;
  /** Share of the snow's running drag that is left (base friction, ploughing, powder sink): below 1 the board glides and holds speed. */
  snowDrag: number;
  /**
   * Charging: share of all drag (snow and air) that weight toward the leading end takes away, so leaning
   * forward rides faster. Full from 40 % of the lean, the same for the stick and the body (0 = off).
   */
  leanGlide: number;
  /** 0..1 how much a light lean is carried into a committed carve (full lean is unchanged): the board sets its own edge. */
  carveAssist: number;
  /** How quickly the board rolls onto its edge, 1/s: the edge eases in and settles like a body leaning over, never faster than edgeRate (0 = straight slew at edgeRate). */
  edgeEase: number;
  /** How firmly a board that is not being slid on purpose swings its nose back onto the line of travel, 1/s (0 = off). */
  noseFollow: number;
  /**
   * Glued to the snow: the board leaves it only over a real lip, where the ground falls this far (m)
   * below its line within 2.5 m, or by a pop. Rollers and ripples are ridden at any speed (0 = off).
   */
  glue: number;
  /**
   * Metres of travel over which the board takes on a change in the slope under it (0 = at once).
   * A board is a metre and a half of flexing wood under bent knees: it bridges the snow's small
   * facets, so neither the ride nor the picture shakes with them.
   */
  soak: number;
  /**
   * How heavy the rider flies (times gravity) off a lip they did not jump from: they stay low and get
   * back to the snow (fading out over a real drop, 2 to 5 m up). Their own ollie, a grab, a spin or a flip floats as always (1 = no difference).
   */
  airHold: number;
  /**
   * Strength of the legs, m/s^2: the deceleration they hold while bending. Open legs that start to
   * bend as the snow arrives work over their whole travel, and deep snow gives way under the board,
   * so the same drop lands softer. Adds to what `stompImpact` takes by itself (0 = off).
   */
  legWork: number;
  /**
   * Strong turns: how much more side force a board driven deep onto its edge takes than its grip says (0 = none,
   * 0.7 = 1.7 times). It comes in with the edge angle, so a light steer stays the calm correction it was.
   */
  carveForce: number;
  /** How quickly that force builds up in a held turn, 1/s: a turn begins softly and closes as the rider leans into it. */
  carveBuild: number;
  /** How fast the body falls into the turn and comes over to the other side, 1/s. */
  bodyLean: number;
  /** Gentle help onto rails and logs, metres: how far beside one the board still finds it and is eased onto its line (0 = only what it really touches). */
  railAssist: number;
  /** The same help onto a line of pieces (Rail.line) when coming down out of the air, metres. A piece on its own keeps `railAssist`. */
  railLineAssist: number;
  /** On a line the board never slides slower than it got on; where the line runs downhill it gains this much besides, m/s^2. */
  railLineGain: number;
  /** A line carries the rider no faster than this, m/s (unless they got on faster): off its end on a steep glade they leave at a speed they can still steer through the trees. */
  railLineMax: number;
  /** Speed square into a rock face that the rider still rides out, m/s; harder is a crash. */
  rockImpact: number;
  /**
   * How much faster than the forces say the snow runs by under a cruising board, 0 = not at all. The
   * balance, the turns and above all the take-off speed stay what they are, so every jump keeps its
   * height, length and landing while the riding between them is quicker.
   */
  rush: number;
}

export const DEFAULT_PHYSICS: PhysicsConfig = {
  gravity: 9.81,
  sidecutRadius: 9.3,
  maxEdgeAngle: 60 * DEG,
  edgeRate: 4,
  flatEdge: 2 * DEG,
  edgeBite: 14 * DEG,
  carveSlip: 6 * DEG,
  gripBase: 0.5,
  drag: 0.003,
  ollieHeight: 0.6,
  catchLateralSpeed: 1.2,
  catchEdgeTolerance: 3 * DEG,
  coyoteTime: 0.12,
  legRange: 0.35,
  pivotRate: 2.2,
  // (430 deg/s standing open, 615 tucked right up: a 1440 wants about two and a half seconds of air, as it does for the pros.)
  maxSpinRate: 2 * Math.PI * 1.2,
  tuckInertiaDrop: 0.3,
  layInertia: 0.6,
  airYawControl: 1.5,
  minAirTime: 0.15,
  bailImpact: 9,
  stompImpact: 5,
  bailMisalign: 38 * DEG,
  stompMisalign: 14 * DEG,
  railStiffness: 5.5,
  railControl: 9,
  railDamping: 1.2,
  railFallAngle: 0.6,
  catchGrace: 0.15,
  landingAssistRate: 2.6,
  landingAssistWindow: 0.3,
  absorbGain: 0.4,
  washYaw: 0.5,
  skidTurnRate: 1.6,
  flipRate: 2 * Math.PI * 0.85,
  flipDeadzone: 0.45,
  flipLandTolerance: 40 * DEG,
  yawSlew: 14,
  powderDrag: 0.018,
  powderGrip: 1,
  crestHold: 1.35,
  ledgeDrop: 0.45,
  driftHold: 0,
  hopFollow: 0,
  speedShape: 0,
  slowTighten: 0,
  slideGrace: 0,
  snowDrag: 1,
  leanGlide: 0,
  carveAssist: 0,
  edgeEase: 0,
  noseFollow: 0,
  glue: 0,
  soak: 0,
  airHold: 1,
  legWork: 0,
  carveForce: 0,
  carveBuild: 5,
  bodyLean: 10,
  railAssist: 0,
  railLineAssist: 0,
  railLineGain: 0.6,
  railLineMax: 16,
  rockImpact: 6,
  rush: 0,
};

/**
 * What the game itself rides on: the same board, with more room for error. Edges catch later and
 * give longer to save them, landings may come down harder and more crossed-up, and the last moment
 * of an air squares the board up more firmly. A run ends on a real mistake, not a small one.
 */
export const ARCADE_PHYSICS: PhysicsConfig = {
  ...DEFAULT_PHYSICS,
  catchLateralSpeed: 1.8,
  catchGrace: 0.3,
  // A big drop is the point of a freeride face: only a truly flat, hard slam ends the run.
  bailImpact: 15,
  stompImpact: 9,
  stompMisalign: 20 * DEG,
  bailMisalign: 50 * DEG,
  flipLandTolerance: 52 * DEG,
  landingAssistRate: 3.6,
  landingAssistWindow: 0.4,
  // Flow: the board answers at once, holds the turn it is given and keeps its speed.
  // Edge to edge in a quarter of a second instead of half, and the turn bites from a small lean.
  // Snappier still: edge to edge in about a fifth of a second for quick short turns.
  edgeRate: 10,
  edgeBite: 10 * DEG,
  yawSlew: 18,
  // Powder that planes: fast on the open face, and its banks hold a carve like a surfed wave.
  powderDrag: 0.01,
  powderGrip: 1.3,
  // The nose stays on the line of travel: even an over-asked carve drifts only a few degrees.
  carveSlip: 5 * DEG,
  driftHold: 1,
  // The legs soak the small stuff: the board stays on the snow over ripples and only flies off real lips,
  // and a hop shorter than this is ridden through as if it never left.
  // Real lift-off is v^2*kappa > g: the legs soak up to twice their weight over a crest, no more, so a fast
  // roller throws you like it would on a real slope. Hops under 0.3 s are still ridden through.
  crestHold: 2.0,
  ledgeDrop: 0.6,
  minAirTime: 0.24,
  hopFollow: 0.3,
  // Turn shape follows speed: a small command is a wide fast arc at speed and a tight turn when slow.
  speedShape: 1,
  // Full stick carves tighter: a deeper edge, and a slow turn closes up much more.
  maxEdgeAngle: 66 * DEG,
  slowTighten: 0.6,
  // Slashes and butters: throw the board across the line on purpose and it slides, sprays and comes back.
  slideGrace: 0.6,
  // Glide: the snow lets the board run, so the mountain streams past and a cruise stays fast.
  snowDrag: 0.6,
  // Lean forward to charge: about a fifth more top speed with the weight toward the nose.
  leanGlide: 0.35,
  // Auto carve: a light lean already sets a real edge, so linked carves need little input.
  carveAssist: 0.3,
  // The board rolls over like a rider leaning in: it eases onto the edge and settles there
  // (in about a third of a second; at 11 it took 0.4 s and a correction always came late).
  edgeEase: 20,
  // Strong turns (Darius 2026-12-27: "turning more direct, more responsive, more powerful, faster, stronger turns").
  // Racers and hard carvers stand about 3 g; the board held under 2, so at 70 km/h a turn took over a second to come round.
  // 3 g and all of it at once was "too less fluent and too strong too nervous"; about 2.4 g that builds up through the
  // turn: "turns are good now" (12-28).
  carveForce: 0.35,
  carveBuild: 3.5,
  bodyLean: 11,
  // Left alone the nose comes back onto the line of travel, so a turn never ends in a sideways scrub.
  noseFollow: 7,
  // Legs' reach (m): snow that falls away faster than a free fall from the board's line, by more than
  // this, is an air (a roller at speed, a lip, a drop). Ripples stay ridden. (Was 3 m: rollers never flew.)
  glue: 0.45,
  soak: 1.2,
  airHold: 2,
  // A physical rider with a little help: knees bent into the landing soak it up, a log ahead draws the board
  // onto its line, and rock is there to be tapped and slid, not to end the run at a touch.
  legWork: 75,
  railAssist: 0.35,
  railLineAssist: 0.8,
  rockImpact: 8,
  rush: 0.35,
};

/** The turns as they were until 2026-12-28 (?turns=0): lighter, wider and a little later. */
export const OLD_TURNS: PhysicsConfig = {
  ...ARCADE_PHYSICS,
  carveForce: DEFAULT_PHYSICS.carveForce,
  carveBuild: DEFAULT_PHYSICS.carveBuild,
  bodyLean: DEFAULT_PHYSICS.bodyLean,
  edgeRate: 10,
  edgeEase: 18,
  yawSlew: 24,
};

/** Physical carve radius for an edge angle: R = R_sc * cos(theta). Monotonically decreasing on (0, 90 deg). */
export function carveRadius(sidecutRadius: number, edgeAngle: number): number {
  return sidecutRadius * Math.cos(Math.abs(edgeAngle));
}

/** Take-off normal velocity needed to reach `height` under `g`. */
export function popVelocity(g: number, height: number): number {
  return Math.sqrt(2 * g * height);
}

export type RailStyle = 'fiftyFifty' | 'boardslide';

/** Solid obstacles (tree trunks). */
export interface ObstacleProvider {
  hitObstacle(x: number, z: number, radius: number): boolean;
  /** What a disc at (x, z) touches, given the rider's height y (so flying over a rock or a low tree clears it). */
  obstacleAt?(x: number, z: number, radius: number, y?: number): 'tree' | 'rock' | 'obstacle' | null;
  /** The rock behind obstacleAt's last 'rock'. With it rocks are solid bodies to ride over, not a wall. */
  readonly touchedRock?: RockBody;
}

/** A rock as the board meets it: a dome of `radius` round (x, z) that tops out at height `top` (world). */
export interface RockBody { x: number; z: number; radius: number; top: number; /** Glacier ice, not granite. */ ice?: boolean; /** A tree's stump. */ wood?: boolean; /** A cut block instead of a dome: its faces (terrain/SeracBlock). */ block?: BlockFaces | null }

export interface RailContact {
  rail: Rail;
  /** Distance along the rail from a, metres. */
  along: number;
  /** Signed speed along rail.dir, m/s. */
  speed: number;
  style: RailStyle;
  /** Balance lean angle (rad) and rate; |lean| > railFallAngle bails. */
  lean: number;
  leanRate: number;
  entryAlong: number;
  /** Speed the board got on with, m/s (a line never slides slower), and metres slid on the pieces before this one. */
  entrySpeed: number;
  carried: number;
  /** Board turned from the rail's direction, rad (+ = left), and the quarter turn it is settling into. */
  yaw: number;
  yawTo: number;
  /** Where the rail touches the board, metres from its centre (+ = toward the nose). */
  touch: number;
  /** Still easing onto the line: offset to the side (+ = right of the rail) and above it, metres. */
  side: number;
  above: number;
  /** See RailPose. */
  leadOver: boolean;
  crossed: boolean;
  /** What the board is doing on it now ("Lipslide"). */
  trick: string;
}

export interface BoardState {
  position: Vector3;
  velocity: Vector3;
  /** Unit board nose direction, kept tangent to the ground while grounded. */
  forward: Vector3;
  /** Edge angle, rad. + = toeside edge down, - = heelside edge down. */
  edgeAngle: number;
  grounded: boolean;
  crashed: boolean;
  crashReason: BailReason | null;
  time: number;
  /** Seconds since last ground/rail contact. */
  airTime: number;
  /** Spin angular momentum per unit inertia at full extension (rad/s); actual rate depends on tuck. */
  spinMomentum: number;
  /** Yaw rotated during the current air, rad. */
  spinAngle: number;
  grabTime: number;
  /** Flip (pitch) rotated during the current air, rad; + = backflip (nose up and over). */
  flipAngle: number;
  /** Current grab while grabbing, else ''. */
  grabKind: GrabKind | '';
  /** Riding switch: the board's nose is the rider's tail (toggled by switch landings). */
  switchStance: boolean;
  /** Start of run: standing on the heel edge across the fall line, not moving, until the rider turns a board end downhill. */
  holding: boolean;
  rail: RailContact | null;
}

/**
 * Which resting angle a turn is brought to, as the angle still to go (signed like the turn). They lie
 * `every` rad apart, the nearest `off` ahead. It is the one nearest to where the turn would be at the
 * snow (`ttl` s away) or would come to rest before it, slowed at `soft` rad/s^2 (opening up does no
 * more); `keep` = not slowed at all. `v` is the rate now, `u` the rate thrown, `held` the one picked before (NaN = none).
 * One too close to stop on without a jolt (`hard`) is passed for the next, if the air lasts; one out of reach is given up for the one before.
 */
function restAhead(off: number, every: number, dir: number, v: number, u: number, ttl: number, soft: number, hard: number, keep: boolean, held: number): number {
  let left = held === held
    ? off + every * Math.round((held - off) / every)
    : keep
      // (Kept going to the snow, it is only ever slowed onto the last landing it reaches, never hurried to the next.)
      ? dir * (dir * off + every * Math.floor((u * ttl + 0.15 - dir * off) / every))
      : off + every * Math.round((dir * (u > soft * ttl ? u * ttl - 0.5 * soft * ttl * ttl : (u * u) / (2 * soft)) - off) / every);
  // A turn is not wound back to a landing it has passed while it is still going fast enough to come
  // round to the next by itself: it goes on. Only a little past, or too slow for the next, it comes back.
  if (!keep && left * dir < -0.35 && left * dir + every <= v * ttl * 1.1) left += dir * every;
  const d = left * dir;
  const lo = v > hard * ttl ? v * ttl - 0.5 * hard * ttl * ttl : (v * v) / (2 * hard), hi = Math.max(v, u * 0.8) * ttl + 7.5 * ttl * ttl;
  // (A whole turn more is never added: a flip let go late is stopped as hard as it takes.)
  if (every < 4 && d >= 0 && d < (v * v) / 110 && d + every <= v * ttl + 0.25) left += dir * every;
  else if (d > hi + 0.25 && d - every >= lo - 0.6) left -= dir * every;
  return left;
}

/**
 * How the turn rate has to change (rad/s^2) to run out on a resting angle `left` ahead: slowed evenly so
 * that it comes to rest there, or meets the snow on it still turning if that comes first. Close to it the
 * turn is eased on; a little past it the board only drifts back, it never springs. `calm` = only squaring up.
 */
function easeOnto(left: number, rate: number, ttl: number, hard: number, calm: boolean, fill: number): number {
  const dir = Math.sign(rate) || Math.sign(left) || 1, v = Math.abs(rate), d = left * dir;
  if (d < 0.1 || v < 0.8) {
    const lim = d < 0 || calm ? 1.3 : Math.max(3, v);
    return Math.max(-hard, Math.min(hard, (Math.max(-lim, Math.min(lim, left * 6)) - rate) * 9));
  }
  // Paced to fill what is left of the flight, the way a rider opens up and floats the rest round: it
  // meets the snow just as it comes onto the line, instead of whipping there and hanging straight.
  // (Too close to float onto: braked as hard as it takes.)
  // (`fill` = the share of the time left that it takes: a flip has to be round with room to spare.)
  const T = Math.max(0.08, ttl * fill), w = d / T;
  return dir * Math.max(-Math.min(hard, Math.max(40, (1.5 * (v - w)) / T)), Math.min(25, (w - v) * 6));
}

/** Trying to get going without getting anywhere for this long (s), the rider shoves the board along this hard (m/s2). */
const BOGGED = 0.7, SHOVE = 3.5, REST = 1;

/**
 * Deterministic, allocation-free board model run at a fixed timestep.
 * Frame convention: toe direction = forward x normal (the board's "right").
 */
export class SnowboardPhysics {
  readonly state: BoardState = {
    position: new Vector3(),
    velocity: new Vector3(),
    forward: new Vector3(0, 0, -1),
    edgeAngle: 0,
    grounded: true,
    crashed: false,
    crashReason: null,
    time: 0,
    airTime: 0,
    spinMomentum: 0,
    spinAngle: 0,
    grabTime: 0,
    flipAngle: 0,
    grabKind: '',
    switchStance: false,
    holding: false,
    rail: null,
  };
  /** Diagnostics from the last step. */
  lastSlip = 0;
  lastYawRate = 0;
  lastCarving = false;
  /** Pump acceleration applied on the last ground step (m/s^2, + = gained speed). */
  lastPump = 0;
  /** Current spin rate (rad/s). */
  spinRate = 0;
  /** How fast the spin rate itself is changing (rad/s^2). A turn is taken up and let go, never switched on or off. */
  private spinPull = 0;
  /** The landing the rider has picked out, as a spin angle (NaN = not looking for one). */
  private spotAim = NaN;
  /** The same for the flip: how fast its rate is changing, and the upright it is running out on. */
  private flipPull = 0;
  private flipAim = NaN;
  /** The turn rate that had been thrown when the landing was picked: a spin let go early still gets going first. */
  private spotRate = 0;
  /** A rail or log is close by (as of the last step). */
  private railBy = false;
  /**
   * Drawn only (rad about the snow's normal): the board comes down turned as it was and skids onto its
   * line, carrying on a moment if it was still turning. The board the forces see is on its line at once.
   */
  skew = 0;
  private skewRate = 0;
  /** Flip angular momentum per unit inertia at full extension (rad/s, + = backflip), and what the crouch has stored of it. */
  private flipMomentum = 0;
  private groundFlip = 0;
  /** How fast the flip is turning now, rad/s; how small the body is folded, 0..1 (eased); seconds until the snow. */
  private flipSpeed = 0;
  private tuck = 0;
  /** How far the body is laid out long, 0..1, eased like the tuck. */
  private lay = 0;
  timeToLand = 1;
  /** Pace over the snow now against `speed` (see cfg.rush), eased. */
  private rush = 1;
  /** Knees bending for the landing: seconds that still counts, how bent they were when it began, how far they have gone. */
  private bendTime = 0;
  private bendFrom = 0;
  private bendNow = 0;
  /** Where the board left the snow (which side of a log the rider came from). */
  private readonly takeoffPos = new Vector3();
  /** Board still swinging back from across a rail to the line of travel, rad. */
  private squareLeft = 0;
  private swivelReady = false;
  private trickTime = 0;
  private leftRail = -1;
  /** The rail being lined up with, and the side the rider came at it from, before any help. */
  private easeRail = -1;
  private easeSide = 0;
  private leftRailTime = 0;
  private rockRest = 0;
  /** The boulder the board last slid on (no ice, no stump): when (state.time), and the way out of it. */
  readonly stone = { time: -1, normal: new Vector3(0, 1, 0) };
  /** Stopped by a wall of rock: the level way past its nearer end, as whoever holds the rider off it sees it (terrain/RockWalls); zero where there is none, or nothing stops them. */
  readonly pastRock = new Vector3();
  /** Which side of the way they look a rider steers to, 1 right, -1 left, 0 neither. */
  steers = 0;
  private readonly railPose: RailPose = { across: false, touch: 0, leadOver: true, crossed: true };
  private readonly evRock: GameEvents['rockTouch'] = { strength: 0, speed: 0, time: 0 };
  private readonly evRailTrick: GameEvents['railTrick'] = { trick: '', time: 0, stunt: '' };
  private readonly evStuntEnd: GameEvents['stuntEnd'] = { kind: '', held: 0, time: 0 };
  private readonly evStrapIn: GameEvents['strapIn'] = { from: '', perfect: false, time: 0 };
  /** How much of the rider's own turn (RiderInputState.turn) the board has followed this air. */
  private turnDone = 0;
  /** 0..1 how close the rider is to catching an edge (for wobble animation, rumble, sound). */
  wobble = 0;
  /** 0..1 how far the board has sunk into deep snow (0 on firm snow / planing on top). */
  sink = 0;
  /** The flip as it met the snow (angle, rate), for a fall that starts from it. */
  private landFlip = 0;
  private landFlipRate = 0;
  private landFlipAt = -1;
  /** Deep snow: 0..1 how hard the board is being slashed across its line (for the spray), and 0..1 how far it is up and planing. */
  slash = 0;
  float = 0;
  /** Metres the deck sits below the snow surface (the sink solver stores a 0..1 fraction). */
  /** How far under the snow surface the board is riding, metres. */
  get sinkDistance(): number {
    return Math.max(0, this.gs.depth ?? 0) * Math.max(0, Math.min(1, this.sink));
  }
  /** Seconds left of the post-landing jolt, and its strength 0..1 (camera shake / rumble hook). */
  jolt = 0;
  joltStrength = 0;
  /** The rider's centre of mass on spring legs: lean, tip, fore/aft weight, leg load, `body.com` offset. */
  readonly body: RiderBody;
  /** 0..1 how hard the edge is driven into a strong turn (cfg.carveForce); the snow flies further for it. */
  drive = 0;
  /** The same without regard to speed: how far the turn's force has built up. */
  private press = 0;
  /** How hard the rider's legs are working (workout / training read-out). */
  readonly effort = new Effort();
  /** 0..1 edge chatter: a hard-loaded edge skipping on ice or crust (sound, rumble and model hook). */
  chatter = 0;
  private lastKappa = 0;
  /**
   * The fall after a bail. `throwToe`/`throwNose`: unit direction the body is thrown in the board
   * frame (+toe side / +nose). `strength` 0..1 from the speed and kind of hit. `tumble`: radians
   * rolled so far; `slideSpeed` m/s now; `settled` once the rider has come to rest.
   */
  readonly crash = {
    active: false, settled: false, time: 0, reason: null as BailReason | null,
    speed: 0, strength: 0, throwToe: 0, throwNose: 0, slideSpeed: 0, tumble: 0,
  };
  /** The falling body itself (board, torso, head, hands), simulated while `crash.active`. */
  readonly ragdoll = new Ragdoll();
  private readonly ragThrow = { spin: 0, brake: 0, trip: false, push: 0, lean: 0, fore: 0, height: 1 };
  private stumbleCooldown = 0;
  private edgeVel = 0;
  /** The slope as the board feels it (cfg.soak): two easing passes over the snow's own normal. */
  private readonly soakA = new Vector3(0, 1, 0);
  private readonly soakB = new Vector3(0, 1, 0);
  private soaking = false;
  /** Seconds spent too slow on open water (a skim that stalls sinks). */
  private waterStall = 0;
  /** A rail butter going on: how far round it has spun (rad), and the last 180 called out. */
  private railButter = 0;
  private railButterSaid = 0;
  /** Seconds left of a deliberate slide (slash or butter), and 0..1 how much of it is a butter (pressed on one end). */
  sliding = 0;
  butter = 0;
  private skidding = false;
  private yawBoard = 0;
  private yawTravel = 0;
  private readonly evStumble: GameEvents['stumble'] = { cause: 'tree', strength: 0, time: 0 };
  private catchTimer = 0;
  private wobblePeak = 0;
  private readonly evSave = { peak: 0, speed: 0, time: 0 };

  private readonly gs: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer' };
  private readonly gsAhead: GroundSample = { heightOnly: true, ahead: true, height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer' };
  private readonly toe = new Vector3();
  private readonly prevNormal = new Vector3(0, 1, 0);
  /** Normal of the last surface we were on (lip normal for coyote pops). */
  private readonly lastGroundNormal = new Vector3(0, 1, 0);
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  /** Which way the board pointed as it left the snow. */
  readonly takeoffForward = new Vector3();
  private prevCompression = 0;
  private popUsed = false;
  /** The snow's own normal under the board, before the legs smooth it (`soak`). */
  private readonly bareNormal = new Vector3(0, 1, 0);
  private readonly lipGs: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'groomer', heightOnly: true };
  /** This air is the rider's own: jumped, or used for a trick. */
  private ownAir = false;
  private groundWindup = 0;
  /** Thrown rotation (RiderInputState.thrown): this air is one; it has been measured to the flight; it left the lip without a pop. */
  private throwing = false;
  private planned = false;
  private throwFromLip = false;
  /** What was thrown, before it was measured, rad/s; how long the flight is, s; and the landings it is on its way to, as angles (NaN = none yet). */
  private thrownSpin = 0;
  private thrownFlip = 0;
  private throwAir = 0;
  /** How hard the body will be to turn once it is in the shape the rider asks for now. */
  private shapeGoal = 1;
  private throwSpin = NaN;
  private throwFlip = NaN;
  /** How fast the line was turning on the snow, rad/s (+ = left): a carve into the lip. */
  private carveTurn = 0;
  private railContact: RailContact | null = null;
  private readonly evEdge = { speed: 0, time: 0 };
  private readonly evLand: LandingEvent = {
    grade: 'stomp', impactSpeed: 0, misalignment: 0, rotation: 0, airTime: 0, grabTime: 0, switchLanding: false,
    switchTakeoff: false, flip: 0, grabKind: '', grabTweak: 0, x: 0, z: 0, time: 0,
  };
  private takeoffSwitch = false;
  /** Seconds held per grab kind this air. */
  private readonly grabTimes = new Map<GrabKind, number>();
  /** Super moves: the feet out of the bindings in the air (and the board up in the hands). */
  readonly bindings = new Bindings();
  private grabTweak = 0;
  private readonly evTake = { time: 0, fromLip: false, popped: false };
  private readonly evBail: GameEvents['bail'] = { reason: 'impact', ice: false, time: 0 };
  private readonly evRailLock: GameEvents['railLock'] = { kind: 'rail', style: 'fiftyFifty', time: 0 };
  private readonly evRailExit: GameEvents['railExit'] = { kind: 'rail', style: 'fiftyFifty', distance: 0, time: 0 };

  constructor(
    private readonly ground: Ground,
    readonly cfg: PhysicsConfig = DEFAULT_PHYSICS,
    private readonly bus?: EventBus<GameEvents>,
    private readonly rails?: RailProvider,
    private readonly obstacles?: ObstacleProvider,
  ) {
    // (Legs that ride a stronger turn also stand up to it: the push that would tip the rider out of it grows with the force.)
    this.body = new RiderBody({ ...DEFAULT_BODY, leanRate: cfg.bodyLean, resist: DEFAULT_BODY.resist * (1 + 1.6 * cfg.carveForce) });
  }

  /** Place the board on the ground at (x, z) with a horizontal heading and speed along it. */
  reset(x: number, z: number, forwardX: number, forwardZ: number, speed: number, fresh = true, y = Infinity): void {
    const s = this.state;
    this.bindings.reset();
    this.kickOn = 0;
    // (at height y: in a tunnel its floor; left out, the snow on top)
    this.gs.probeY = y < Infinity ? y + 1 : undefined;
    this.ground.sample(x, z, this.gs);
    s.position.set(x, this.gs.height, z);
    this.sink = 0;
    s.forward.set(forwardX, 0, forwardZ);
    this.projectOnPlane(s.forward, this.gs.normal).normalize();
    s.velocity.copy(s.forward).multiplyScalar(speed);
    s.edgeAngle = 0;
    this.edgeVel = this.press = this.drive = 0;
    this.soaking = false;
    s.grounded = true;
    s.crashed = false;
    s.crashReason = null;
    s.time = 0;
    s.airTime = 0;
    s.spinMomentum = 0;
    s.spinAngle = 0;
    s.grabTime = 0;
    s.flipAngle = 0;
    s.grabKind = '';
    s.switchStance = false;
    this.rush = 1;
    s.holding = false;
    this.dropTime = -10;
    s.rail = null;
    this.railContact = null;
    this.prevNormal.copy(this.gs.normal);
    this.lastGroundNormal.copy(this.gs.normal);
    this.prevCompression = 0;
    this.popUsed = false;
    this.spinRate = this.spinPull = this.flipPull = this.skew = this.skewRate = 0;
    this.spotAim = this.flipAim = NaN;
    this.catchTimer = 0;
    this.wobblePeak = this.bogged = 0;
    this.pressing = false;
    this.wobble = 0;
    this.jolt = 0;
    this.body.reset();
    if (fresh) this.effort.reset();
    this.chatter = 0;
    this.lastKappa = 0;
    this.crash.active = this.crash.settled = false;
    this.crash.time = this.crash.tumble = this.crash.slideSpeed = 0;
    this.stumbleCooldown = 0;
    this.waterStall = 0;
    this.sliding = this.butter = 0;
    this.skidding = false;
    this.yawBoard = this.yawTravel = 0;
    this.throwing = false;
    this.flipMomentum = this.groundFlip = this.squareLeft = this.turnDone = 0;
    this.bendTime = this.bendFrom = this.bendNow = 0;
    this.leftRailTime = this.rockRest = 0;
    this.stone.time = -1;
    this.dropped = false;
  }

  /** Back on the board after a fall, rolling: the run (its clock and the work done) goes on. */
  getUp(x: number, z: number, forwardX: number, forwardZ: number, speed: number, rush = 1, y = Infinity): void {
    const time = this.state.time;
    this.reset(x, z, forwardX, forwardZ, speed, false, y);
    // Laid flat onto a side slope the heading turns away downhill, up to 20 degrees: here it stays the one asked for, seen from above.
    const s = this.state, n = this.gs.normal;
    s.forward.set(forwardX, -(n.x * forwardX + n.z * forwardZ) / Math.max(0.2, n.y), forwardZ).normalize();
    s.velocity.copy(s.forward).multiplyScalar(speed);
    this.rush = rush;
    this.state.time = time;
  }

  /**
   * Start the run the way a rider does: standing still on the heel edge, facing down the fall line
   * with the board across it. Turning the nose downhill (lean forward / W, or twist) drops in
   * regular; turning the tail downhill drops in switch.
   */
  resetEdgeHold(x: number, z: number, fallX: number, fallZ: number, y = Infinity): void {
    this.reset(x, z, 1, 0, 0, true, y);
    const s = this.state;
    const n = this.gs.normal;
    // Toe edge faces downhill: forward = up x fall (toe = forward x normal).
    this.tmp.set(fallX, 0, fallZ).normalize();
    s.forward.crossVectors(this.up, this.tmp);
    this.projectOnPlane(s.forward, n).normalize();
    s.velocity.set(0, 0, 0);
    s.edgeAngle = -0.5;
    s.holding = true;
    this.holdYaw = 0;
  }

  /** How long the rider has tried to get going without getting anywhere, s. */
  private bogged = 0;
  /** Stopped by a wall of rock and trying to go on. */
  get atRock(): boolean { return this.pressing && !this.state.crashed && !this.state.holding; }
  private pressing = false;
  /** The rider tries to get going and gets nowhere: about to shove the board along, at it, or taking a breath from it. */
  get shoving(): boolean { return this.bogged !== 0 && !this.state.crashed && !this.state.holding; }

  /** In the air off a helicopter: however long the fall, how hard it comes down alone is no crash. */
  private dropped = false;

  /** Off a helicopter's skid: in the air at `at` (over snow that is there), the board along `forward`, moving at `velocity`. */
  dropFrom(at: Vector3, forward: Vector3, velocity: Vector3): void {
    this.reset(at.x, at.z, forward.x, forward.z, 0);
    const s = this.state;
    s.position.copy(at);
    s.forward.copy(forward);
    this.leaveGround(this.stillInput, false);
    s.velocity.copy(velocity);
    // (stepping off is no ollie: a jump button still held does nothing)
    this.popUsed = this.ownAir = this.dropped = true;
    this.timeToLand = this.fallTime();
  }

  private readonly stillInput: RiderInputState = { edge: 0, foreAft: 0, compression: 0, pop: 0, windup: 0, grab: 0 };
  private holdYaw = 0;
  private readonly holdInput: RiderInputState = { edge: -0.5, foreAft: 0, compression: 0, pop: 0, windup: 0, grab: 0 };
  private readonly evDrop = { switchStance: false, time: 0 };
  /** When the board last came to a full stop on its edge (state.time). */
  readonly evStop = { time: -1 };
  private dropTime = -10;

  private stepHold(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    this.ground.sample(s.position.x, s.position.z, this.gs);
    const n = this.gs.normal;
    // (it stays as deep in the snow as it stopped, and rides on from there: at a new start that is right on top)
    s.position.y = this.gs.height - this.sinkDistance;
    s.velocity.set(0, 0, 0);
    s.edgeAngle += (-0.5 - s.edgeAngle) * Math.min(1, dt * 6); // the heel edge holds
    // Standing on the heel edge: the body sits back over it, balanced against the slope.
    this.holdInput.foreAft = input.foreAft;
    this.holdInput.compression = input.compression;
    this.body.update(this.holdInput, dt, false, 0, 1, 0, c.gravity);
    this.body.load = 1;
    // Turn the board: weight toward the nose (or a twist) swings the nose downhill, toward the tail swings the tail.
    const turn = Math.max(-1, Math.min(1, input.foreAft + input.windup));
    if (Math.abs(turn) > 0.15) {
      // Lean toward the nose swings the nose toward the toe side, i.e. downhill.
      const a = -turn * c.pivotRate * 0.5 * dt;
      s.forward.applyAxisAngle(n, a);
      this.holdYaw -= a;
    }
    this.projectOnPlane(s.forward, n).normalize();
    if (Math.abs(this.holdYaw) < 25 * DEG && !(input.pop > 0)) return;
    // Drop in down whichever end now points downhill.
    s.holding = false;
    this.toe.crossVectors(s.forward, n).normalize();
    const down = this.tmp.set(0, -1, 0);
    this.projectOnPlane(down, n);
    // Regular unless the tail was deliberately swung downhill: a pop from the square hold has the board
    // exactly across the fall line, where the sign of this dot product is only terrain noise.
    const noseDown = this.holdYaw > -25 * DEG || s.forward.dot(down) >= 0;
    s.switchStance = !noseDown;
    // Commit to the drop: swing the leading end to 30 deg off the fall line so the ride starts
    // straight away instead of creeping across the slope.
    this.tmp2.copy(down).normalize();
    const lead = this.tmp.copy(s.forward).multiplyScalar(noseDown ? 1 : -1);
    const side = Math.sign(lead.dot(this.toe)) || 1;
    // Fall line rotated 30 deg back toward the side the leading end came from.
    lead.copy(this.tmp2).applyAxisAngle(n, 30 * DEG);
    if (lead.dot(this.toe) * side < 0) lead.copy(this.tmp2).applyAxisAngle(n, -30 * DEG);
    s.forward.copy(lead).multiplyScalar(noseDown ? 1 : -1);
    this.projectOnPlane(s.forward, n).normalize();
    s.velocity.copy(s.forward).multiplyScalar(noseDown ? 3 : -3);
    s.edgeAngle = 0;
    this.prevNormal.copy(n);
    this.dropTime = s.time;
    this.evDrop.switchStance = s.switchStance;
    this.evDrop.time = s.time;
    this.bus?.emit('dropIn', this.evDrop);
  }

  /** Floating-origin support: shift everything by -offset (terrain must rebase by the same offset). */
  rebase(offset: Vector3): void {
    this.state.position.sub(offset);
    this.takeoffPos.sub(offset);
    if (this.crash.active) this.ragdoll.rebase(offset);
  }

  step(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    s.time += dt;
    // The ground is read at the rider's height: in a tunnel it is the tube's floor, not the spur's top.
    this.gs.probeY = this.gsAhead.probeY = s.position.y + 1;
    if (this.jolt > 0) this.jolt = Math.max(0, this.jolt - dt);
    if (this.stumbleCooldown > 0) this.stumbleCooldown -= dt;
    if (this.leftRailTime > 0) this.leftRailTime -= dt;
    if (this.rockRest > 0) this.rockRest -= dt;
    if (this.skew !== 0 || this.skewRate !== 0) {
      const w = 12;
      this.skewRate += (-2 * w * this.skewRate - w * w * this.skew) * dt;
      this.skew += this.skewRate * dt;
      if (s.crashed || !s.grounded || (Math.abs(this.skew) < 1e-3 && Math.abs(this.skewRate) < 0.02)) this.skew = this.skewRate = 0;
    }
    if (s.crashed) { this.kickOn = 0; this.stepCrash(dt); return; }
    if (input.strike) this.bindings.moment.strike();
    if (this.kickOn > 0 && (s.grounded || s.rail)) this.pushOn(dt);

    // Edge angle slews toward rider intent.
    const lean = Math.max(-1, Math.min(1, input.edge));
    const target = lean * (1 + c.carveAssist * (1 - Math.abs(lean))) * c.maxEdgeAngle;
    if (c.edgeEase > 0) {
      // A critically damped roll: no instant start, no hard stop at the commanded angle.
      const w = c.edgeEase;
      this.edgeVel += (w * w * (target - s.edgeAngle) - 2 * w * this.edgeVel) * dt;
      this.edgeVel = Math.max(-c.edgeRate, Math.min(c.edgeRate, this.edgeVel));
      s.edgeAngle = Math.max(-c.maxEdgeAngle, Math.min(c.maxEdgeAngle, s.edgeAngle + this.edgeVel * dt));
    } else {
      const maxDelta = c.edgeRate * dt;
      s.edgeAngle += Math.max(-maxDelta, Math.min(maxDelta, target - s.edgeAngle));
    }

    if (s.holding || s.rail || !s.grounded) this.soaking = false;
    if (s.holding) { this.stepHold(input, dt); return; }
    this.effort.update(input, this.body, c.gravity, dt);
    if (!s.grounded) this.chatter = Math.max(0, this.chatter - dt * 6);
    if (s.rail) this.stepRail(input, dt);
    else if (s.grounded) this.stepGround(input, dt);
    else this.stepAir(input, dt);

    if (!s.crashed && !s.rail) this.tryRailLock(input, dt);
    if (!s.crashed && !s.rail) this.bumpTubes(dt);
    // Trees: a trunk at board/body height ends the run (skipped while flying well above the snow).
    if (!s.crashed && !s.rail && this.obstacles && (s.grounded || s.position.y - this.gs.height < 4)) {
      // Height-aware where the provider supports it: you can fly over a boulder or a small tree,
      // and the bail names what was actually hit (tree, rock or resort furniture).
      const o = this.obstacles, px = s.position.x, pz = s.position.z, py = s.position.y;
      const graze = o.obstacleAt ? o.obstacleAt(px, pz, 0.3, py) : o.hitObstacle(px, pz, 0.3) ? 'tree' : null;
      if (graze === 'rock' && o.touchedRock) this.touchRock(o.touchedRock, input, dt);
      else if (graze) {
        // Square into the trunk ends the run; clipping it with a shoulder is a stumble to ride out.
        const square = o.obstacleAt ? o.obstacleAt(px, pz, 0.1, py) : o.hitObstacle(px, pz, 0.1) ? 'tree' : null;
        if (square) {
          s.velocity.multiplyScalar(0.3);
          this.bail(square);
        } else if (this.stumbleCooldown <= 0) {
          s.velocity.multiplyScalar(0.75);
          this.stumble(graze, this.body.lean + this.body.tip >= 0 ? 1 : -1, 0.8);
          this.stumbleCooldown = 0.8;
        }
      }
    }
    // Open water holds a board only while it planes: below skimming speed it sinks.
    if (!s.crashed && s.grounded && !s.rail && this.gs.surface === 'water') {
      const planing = Math.hypot(s.velocity.x, s.velocity.z) > SKIM_SPEED;
      this.waterStall = planing ? 0 : this.waterStall + dt;
      if (this.waterStall > 0.35) { s.velocity.multiplyScalar(0.2); this.bail('sink'); }
    } else this.waterStall = 0;
    this.prevCompression = input.compression;
  }

  // ---------------------------------------------------------------------------------------------
  // Ground
  // ---------------------------------------------------------------------------------------------

  /** Would a pop of `up` m/s along n touch the snow again in its first tenth of a second? */
  private popBlocked(n: Vector3, up: number, dt: number): boolean {
    const { position: p, velocity: v } = this.state;
    for (let t = dt; t < 0.12; t += dt) {
      const y = p.y + (v.y + n.y * up) * t - (this.cfg.gravity * t * t) / 2;
      if (y < this.ground.sample(p.x + (v.x + n.x * up) * t, p.z + (v.z + n.z * up) * t, this.lipGs).height) return true;
    }
    return false;
  }

  private stepGround(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    const g = c.gravity;
    this.ground.sample(s.position.x, s.position.z, this.gs);
    this.bareNormal.copy(this.gs.normal);
    if (c.soak > 0) {
      if (this.soaking) this.gs.normal.copy(this.soakB);
      else { this.soakA.copy(this.gs.normal); this.soakB.copy(this.gs.normal); this.soaking = true; }
    }
    const n = this.gs.normal;
    const surf = SURFACES[this.gs.surface];
    const grip = this.gs.surface === 'powder' ? Math.min(1, surf.grip * c.powderGrip) : surf.grip;
    this.lastGroundNormal.copy(n);
    // Only wind-up held while on the snow loads a spin (in-air squaring input must not carry over).
    this.groundWindup = input.windup;
    this.groundFlip = input.flip ?? 0;
    this.carveTurn = this.yawTravel;

    this.projectOnPlane(s.forward, n).normalize();
    this.toe.crossVectors(s.forward, n).normalize();

    // Ollie: impulse along the surface normal.
    if (input.pop > 0) {
      this.leaveGround(input, false);
      const up = popVelocity(g, c.ollieHeight * Math.min(1, input.pop));
      // The normal the legs feel lags behind on a ramp that bends up, so a pop could touch the last of the lip
      // again: a landing on the edge itself, which took up to all the speed. Only then it leaves along the
      // snow the board stands on.
      if (this.popBlocked(n, up, dt)) s.velocity.addScaledVector(this.bareNormal, Math.max(0, -s.velocity.dot(this.bareNormal)));
      s.velocity.addScaledVector(n, up);
      this.popUsed = true;
      this.evTake.popped = true;
      this.bus?.emit('takeoff', this.evTake);
      this.stepAir(input, dt);
      return;
    }

    // Gravity tangential component; normal load for friction.
    const gn = g * n.y;
    s.velocity.y -= g * dt;
    this.projectOnPlane(s.velocity, n);

    // Pivot: upper-body counter-rotation twists the board on the snow (how riders speed-check).
    const pivot = input.pivot ?? input.windup;
    // Pressed onto the nose or the tail the board spins freely on that end: a butter.
    const pressed = Math.min(1, Math.max(0, (Math.abs(this.body.fore / this.body.cfg.foreRange) - 0.5) / 0.3));
    if (pivot !== 0) s.forward.applyAxisAngle(n, -pivot * c.pivotRate * (1 + (c.slideGrace > 0 ? pressed : 0)) * dt);
    // A slide thrown on purpose: the edges do not catch, and once it is let go the nearer end of the
    // board swings back down the line of travel.
    this.sliding = c.slideGrace > 0 && Math.abs(pivot) > 0.3 ? c.slideGrace : Math.max(0, this.sliding - dt);
    this.butter = this.sliding > 0 ? pressed : 0;
    if (this.sliding > 0 && Math.abs(pivot) <= 0.3) {
      const sp = s.velocity.length();
      if (sp > 1.5) {
        this.toe.crossVectors(s.forward, n).normalize();
        const along = s.velocity.dot(s.forward) / sp, across = s.velocity.dot(this.toe) / sp;
        // Signed angle from the nearer board end to the travel direction, about the normal.
        const ang = Math.atan2(across * Math.sign(along || 1), Math.abs(along));
        s.forward.applyAxisAngle(n, -Math.sign(ang) * Math.min(Math.abs(ang), 5 * dt));
      }
    }
    this.toe.crossVectors(s.forward, n).normalize();

    // Never stuck: almost stopped on a slope, the rider lets the leading end swing down the fall
    // line (and on the flat, weight toward the leading end shuffles the board along).
    this.steers = Math.abs(input.edge) > 0.3 ? Math.sign(input.edge) * (s.switchStance ? -1 : 1) : 0;
    const crawl = s.velocity.length(), against = s.time - this.stone.time < 0.25 && this.stone.normal.y === 0;
    // Full stop: a board braked sideways on its edge, or ridden round until it points up the hill,
    // comes to rest and stays there on that edge (the start hold) until the rider drops in again.
    if (c.slideGrace > 0 && crawl < (this.sliding > 0 ? 1.8 : 0.6) && s.time - this.dropTime > 1.5 && Math.abs(s.edgeAngle) > c.flatEdge) {
      this.tmp.set(0, -1, 0);
      this.projectOnPlane(this.tmp, n);
      const braking = this.sliding > 0 && (Math.abs(pivot) > 0.3 || Math.abs(input.edge) > 0.6);
      const uphill = !against && crawl < 0.6 && Math.abs(input.edge) > 0.3 && this.tmp.length() > 0.05 && s.velocity.dot(this.tmp) <= 0;
      if (braking || uphill) {
        s.velocity.set(0, 0, 0);
        s.holding = true;
        this.holdYaw = 0;
        this.sliding = this.butter = 0;
        this.yawBoard = this.yawTravel = 0;
        this.evStop.time = s.time;
        return;
      }
    }
    // Bogged down: come to a stop in a dip of the deep snow, a rider who leans or steers to get going
    // shoves the board out of it, the way they steer, up over its rim.
    const shoving = (Math.abs(input.foreAft) > 0.15 || Math.abs(input.edge) > 0.3) && !(this.sliding > 0 && Math.abs(pivot) > 0.3) && crawl < (this.bogged > BOGGED ? 3 : 0.8);
    this.pressing = against && crawl < 1 && (Math.abs(input.foreAft) > 0.15 || Math.abs(input.edge) > 0.3);
    this.bogged = shoving ? Math.min(BOGGED + 0.8, this.bogged + dt) : this.bogged < 0 ? Math.min(0, this.bogged + dt) : Math.max(0, this.bogged - 2 * dt);
    // (shoving as hard as they can and not moving: they let the board fall away downhill for a moment)
    if (this.bogged >= BOGGED + 0.8 && crawl < 0.2) this.bogged = -REST;
    const shove = Math.max(0, this.bogged - BOGGED) / 0.8;
    if (crawl < (shove > 0 ? 3 : 2) && !(this.sliding > 0 && Math.abs(pivot) > 0.3)) {
      const ease = Math.max(0, 1 - crawl / 2);
      const lf = s.velocity.dot(s.forward) < -0.2 || (crawl < 0.2 && s.switchStance) ? -1 : 1;
      this.tmp.set(0, -1, 0);
      this.projectOnPlane(this.tmp, n); // downhill, length = sin(slope)
      // (stopped by rock below them: along it, to the side they steer or the one that falls away, not on into it)
      // (stopped by rock below them and trying to go on: round it, by the side they steer to or the nearer one)
      const round = against && shoving && this.pastRock.x * this.pastRock.x + this.pastRock.z * this.pastRock.z > 0;
      if (round) { this.tmp.copy(this.pastRock).multiplyScalar(0.5); this.projectOnPlane(this.tmp, n); }
      const steep = this.tmp.length();
      if (steep > 0.05) {
        const turn = this.tmp.dot(this.toe) * lf / steep; // sin of the angle from the leading end to the fall line
        const ahead = this.tmp.dot(s.forward) * lf;
        s.forward.applyAxisAngle(n, -lf * (ahead < 0 && Math.abs(turn) < 0.2 ? 1 : turn) * (round ? 3 : 1.6 * (1 - shove)) * ease * dt);
        this.toe.crossVectors(s.forward, n).normalize();
      }
      if (shove > 0 && !round && Math.abs(input.edge) > 0.1) {
        s.forward.applyAxisAngle(n, -lf * input.edge * 1.5 * shove * dt);
        this.toe.crossVectors(s.forward, n).normalize();
      }
      const push = input.foreAft * lf;
      if (push > 0.3) s.velocity.addScaledVector(s.forward, lf * push * 2.2 * ease * dt);
      if (shove > 0) s.velocity.addScaledVector(s.forward, lf * SHOVE * shove * Math.max(0, 1 - crawl / 3) * dt);
    }

    const vf = s.velocity.dot(s.forward);
    const vl = s.velocity.dot(this.toe);
    // Switch is just which end leads: riding tail-first is switch, from a 180, a turn-around or the drop-in.
    if (Math.abs(vf) > 1.5) s.switchStance = vf < 0;
    const speed = s.velocity.length();
    const slip = speed > 0.3 ? Math.atan2(Math.abs(vl), Math.abs(vf)) : 0;
    this.lastSlip = slip;

    // Edge catch: sliding sideways onto a flat base or onto the leading (downhill) edge.
    // A clean edge-to-edge transition or a slight wash-out (low slip) never catches, even at speed.
    // Fully sideways (slip > 25 deg) still catches at once; for the borderline cases a short grace window turns an instant catch into a wobble the rider can still save by
    // setting the uphill edge (or by the skid scrubbing the sideways speed away).
    // Deep snow has no hard edge to trip over: you bog down or wash out instead of catching.
    // Sideways force of the snow on the board (per unit mass, along toe): what the body must balance against.
    let fToe = 0;
    const body = this.body;
    // Weight toward the leading end (+) or the trailing end (-); riding switch flips it by itself.
    const lead = Math.max(-1, Math.min(1, body.fore / body.cfg.foreRange)) * (vf < 0 ? -1 : 1);
    // Edge grip follows the load on the board (unweighted over a crest it lets go, pressed into a
    // trough it bites), eases as the rider tips, and a tail-weighted board holds the end of a turn.
    // A low stance (knees bent, mass close to the board) holds an edge better than standing tall.
    const low = Math.max(0, Math.min(1, input.compression));
    const gripLoad = Math.max(0.6, Math.min(1.4, body.load)) * (1 - 0.4 * body.tipping) * (1 + 0.15 * Math.max(0, -lead)) * (0.82 + 0.4 * low);
    const catching = this.sliding <= 0 && this.sink < 0.05 && Math.abs(vl) > c.catchLateralSpeed && slip > 20 * DEG && s.edgeAngle * Math.sign(vl) > -c.catchEdgeTolerance;
    if (catching) {
      // Chatter: the wrong edge skips across the snow, bleeding sideways speed (and some speed).
      const bleed = Math.min(Math.abs(vl), 0.6 * surf.skid * gn * dt) * Math.sign(vl);
      s.velocity.addScaledVector(this.toe, -bleed);
      fToe -= bleed / dt;
    }
    this.catchTimer = catching ? this.catchTimer + dt : Math.max(0, this.catchTimer - dt * 2);
    const catchWobble = Math.min(1, this.catchTimer / c.catchGrace);
    this.wobble = Math.max(catchWobble, body.tipping);
    this.wobblePeak = Math.max(this.wobblePeak, catchWobble);
    if (this.catchTimer === 0 && this.wobblePeak > 0) {
      if (this.wobblePeak > 0.5) {
        this.evSave.peak = this.wobblePeak;
        this.evSave.speed = speed;
        this.evSave.time = s.time;
        this.bus?.emit('edgeSave', this.evSave);
      }
      this.wobblePeak = 0;
    }
    if (catching && (this.catchTimer > c.catchGrace || slip > 30 * DEG)) {
      this.evEdge.speed = speed;
      this.evEdge.time = s.time;
      this.bus?.emit('edgeCatch', this.evEdge);
      this.bail('edgeCatch');
      return;
    }

    const edged = Math.abs(s.edgeAngle) > c.flatEdge;
    // A board only just tipped off its base hardly turns: the sidecut bites in progressively as the
    // edge angle builds, so a small lean is a small correction and not a full-rate turn.
    const biteT = Math.min(1, Math.abs(s.edgeAngle) / c.edgeBite);
    const bite = biteT * biteT * (3 - 2 * biteT);
    // Driven deep onto its edge the board takes more than its grip says (carveForce).
    const deepT = Math.max(0, Math.min(1, (Math.abs(s.edgeAngle) - 0.05) / 0.7));
    // It builds up through the turn, and is let go of quicker than it came.
    const deep = c.carveForce > 0 ? deepT * deepT * (3 - 2 * deepT) : 0;
    this.press += (deep - this.press) * Math.min(1, dt * (deep > this.press ? c.carveBuild : 12));
    this.drive = this.press * Math.min(1, speed / 10);
    const force = 1 + c.carveForce * this.press;
    let decel = (surf.base * gn + surf.plough * speed * speed + this.deepSnow(lead, speed, dt, slip)) * c.snowDrag + c.drag * speed * speed;
    // Charging: weight toward the leading end, low over the nose, lets the board run.
    decel *= 1 - c.leanGlide * Math.max(0, Math.min(1, lead / 0.4));
    this.lastCarving = false;
    this.lastYawRate = 0;
    // Carve or skid, with hysteresis so a turn riding right at the limit doesn't flicker between the two.
    const slipLimit = c.carveSlip * grip * (1 - 0.3 * lead);
    this.skidding = slip > slipLimit * (this.skidding ? 0.9 : 1.1);
    let yawB = 0, yawV = 0; // signed board and travel turn rates wanted this step
    let chatterNow = 0;
    if (edged && !this.skidding) {
      // Carve: the board turns on its sidecut. Velocity follows only as far as edge grip allows
      // (a = g * grip * (base + tan(edge))); beyond that the carve washes out into a skid.
      const sgn = -Math.sign(s.edgeAngle) * Math.sign(vf || 1); // toe edge turns toward the toe side
      // Weight on the nose makes it bite and tightens the arc (turn-in); weight back lets it run wider.
      const tight = 1 - c.slowTighten * Math.max(0, 1 - speed / 10);
      let boardYaw = (Math.abs(vf) / (carveRadius(c.sidecutRadius, s.edgeAngle) * tight)) * (1 + 0.25 * lead) * bite;
      const maxLat = g * grip * gripLoad * (c.gripBase * bite + Math.tan(Math.abs(s.edgeAngle))) * force;
      // Speed-shaped: at speed the board asks only for the arc its edge holds, so it carves clean instead of drifting.
      if (c.speedShape > 0 && speed > 0.1) boardYaw = Math.min(boardYaw, (maxLat / speed) * (1 + (1 - c.speedShape) * 4));
      const velYaw = speed > 0.1 ? Math.min(boardYaw, maxLat / speed) : boardYaw;
      // The engaged edge holds against the sidehill pull of gravity (within grip).
      const sidehill = -g * this.toe.y; // gravity component along the toe axis
      const hold = Math.max(-maxLat, Math.min(maxLat, sidehill));
      s.velocity.addScaledVector(this.toe, -hold * dt);
      fToe += Math.sign(s.edgeAngle) * velYaw * speed - hold;
      // Past grip the board only out-turns the carve a little (a smooth, drifting wash-out the rider
      // can feel and correct) instead of whipping round on its sidecut and spinning out.
      // With driftHold the wash fades as the slip nears its limit, so an over-asked carve settles into a
      // steady drift there instead of breaking into a skid and catching again several times a second.
      const room = c.driftHold > 0 ? Math.max(0, 1 - (slip / Math.max(slipLimit, 1e-3)) * c.driftHold) : 1;
      const yaw = Math.min(boardYaw, velYaw + c.washYaw * (1 + 0.8 * lead) * room); // a light tail steps out further
      yawB = sgn * yaw;
      yawV = sgn * velYaw;
      this.lastCarving = velYaw >= boardYaw;
      // Asking a hard, slick surface for more than the edge has: it skips and chatters, and each
      // skip lets go of a little of the turn.
      const asked = (boardYaw * speed) / Math.max(maxLat, 1e-3);
      chatterNow = grip < 0.7 ? Math.max(0, Math.min(1, (asked - 1) * 0.8)) * Math.min(1, speed / 8) * (1 - this.sink) : 0;
      if (chatterNow > 0) yawV *= 1 - 0.12 * chatterNow * (0.5 + 0.5 * Math.sin(s.time * 75));
    } else {
      // Skidded turn: an engaged edge still steers. The board turns at a steady rate and the edge
      // drags the travel round behind it as far as grip allows, so steering never just cuts out.
      if (edged && speed > 1) {
        const sgn = -Math.sign(s.edgeAngle) * Math.sign(vf || 1);
        // ...easing off as the slip grows, so a hard skid settles at a controllable ~30 deg drift.
        // A weighted nose with a light tail pivots faster; sitting back slows the pivot.
        const want = Math.min(Math.abs(vf) / carveRadius(c.sidecutRadius, s.edgeAngle), c.skidTurnRate) * Math.max(0, 1 - slip / (35 * DEG)) * (1 + 0.4 * lead) * bite;
        const maxLat = g * grip * gripLoad * (c.gripBase * bite + Math.tan(Math.abs(s.edgeAngle))) * force;
        const velYaw = Math.min(want, (0.8 * maxLat) / speed);
        // (With the nose following the travel, the board does not out-turn it here either.)
        yawB = sgn * (c.noseFollow > 0 && this.sliding <= 0 ? velYaw : want);
        yawV = sgn * velYaw;
        fToe += Math.sign(s.edgeAngle) * velYaw * speed;
      }
      // Not thrown sideways on purpose, the board weathervanes: its leading end swings back onto the
      // line of travel, so letting a turn go (or a sidehill pulling the travel away) never leaves it
      // scrubbing sideways.
      let scrubbed = slip;
      if (c.noseFollow > 0 && this.sliding <= 0 && speed > 2) {
        const ang = Math.atan2((vl / speed) * Math.sign(vf || 1), Math.abs(vf) / speed);
        yawB -= Math.max(-3, Math.min(3, ang * c.noseFollow));
        // A board coming back into line runs on its base, not across it.
        scrubbed = Math.max(0, slip - slipLimit) * 0.5;
      }
      // Skid: kinetic friction grows with slip angle...
      // A thrown slide with the edge dug in is a brake (a hockey stop); pressed flat on one end it is a butter and runs free.
      const dig = this.sliding > 0 ? 0.9 * Math.min(1, Math.abs(s.edgeAngle) / (c.maxEdgeAngle * 0.6)) * (1 - this.butter) : 0;
      decel += surf.skid * gn * Math.sin(scrubbed) * (1 - 0.65 * this.butter) * (1 + dig);
      // ...and the base/edge scrubs cross-board velocity, so a skid straightens out over time.
      const scrub = Math.min(Math.abs(vl), surf.skid * gn * dt) * Math.sign(vl);
      s.velocity.addScaledVector(this.toe, -scrub);
      fToe -= scrub / dt;
    }

    // The turn builds and fades over a few hundredths of a second instead of switching: no snap as
    // the edge crosses flat or a carve breaks into a skid.
    this.chatter += (chatterNow - this.chatter) * Math.min(1, dt * 10);
    const slew = c.yawSlew * dt;
    this.yawBoard += Math.max(-slew, Math.min(slew, yawB - this.yawBoard));
    this.yawTravel += Math.max(-slew, Math.min(slew, yawV - this.yawTravel));
    s.forward.applyAxisAngle(n, this.yawBoard * dt);
    s.velocity.applyAxisAngle(n, this.yawTravel * dt);
    this.lastYawRate = Math.abs(this.yawBoard);

    // Balance: the centre of mass has to sit on the line of that push, or the rider tips over.
    if (body.update(input, dt, true, fToe, gn, speed * speed * this.lastKappa, g)) {
      // (nobody tips over who leans on the rock they stand against)
      if (against && speed < 3) body.tip = body.tipRate = 0;
      else { this.bail('balance'); return; }
    }

    // Pumping: extending through a trough / absorbing over a crest adds speed (v * kappa * leg speed).
    const travelSpeed = Math.max(speed, 0.5);
    this.tmp.copy(s.velocity).divideScalar(travelSpeed);
    const kappa = -this.tmp2.subVectors(n, this.prevNormal).dot(this.tmp) / (travelSpeed * this.rush * dt); // + concave
    const legSpeed = -((input.compression - this.prevCompression) / dt) * c.legRange; // + extending
    this.lastPump = Math.max(-4, Math.min(4, travelSpeed * kappa * legSpeed));
    decel -= this.lastPump;
    this.prevNormal.copy(n);
    this.lastKappa = kappa;

    if (speed > 1e-6) {
      const newSpeed = Math.max(0, speed - decel * dt);
      s.velocity.multiplyScalar(newSpeed / speed);
    }

    // Integrate along the old tangent plane, then see whether the ground fell away (lip / crest).
    if (c.rush > 0) {
      // Full by about 35 km/h; less on top at the speeds a steep face gives anyway.
      const x = Math.max(0, Math.min(1, (speed - 3) / 7));
      const want = 1 + c.rush * x * x * (3 - 2 * x) * (1 - 0.5 * Math.max(0, Math.min(1, (speed - 18) / 12)));
      this.rush += (want - this.rush) * Math.min(1, dt * 2.5);
    }
    const roofed = this.gs.roofed === true;
    s.position.addScaledVector(s.velocity, dt * this.rush);
    this.ground.sample(s.position.x, s.position.z, this.gs);
    // (from a tunnel's floor out onto the snow beside its mouth is no wall)
    const up = this.gs.height - this.sinkDistance - s.position.y;
    if (up > WALL_UP && !roofed && !this.gs.roofed && up > WALL_STEEP * speed * this.rush * dt) { this.snowWall(dt); return; }
    // Compare the deck's unsunk snow-surface height for lip detection, while its visible position
    // stays submerged by the amount computed from the powder's depth and planing speed.
    const gap = s.position.y + this.sinkDistance - this.gs.height;
    // Leave the snow when the surface curves away faster than gravity can hold us (v^2 * kappa > g_n),
    // or at a sharp lip where the new surface drops below our path.
    // Let the legs and flex soak ordinary groomer ripple; release only on a real lip or a
    // genuinely sharp convex transition, instead of hopping at every sampled normal change.
    const groomer = this.gs.surface === 'groomer';
    const flyOff = -kappa * speed * speed > gn * (groomer ? Math.max(1.8, c.crestHold) : c.crestHold) && speed > 4;
    // A ledge whose drop exceeds what one step of travel could follow always launches.
    const ledge = gap > (groomer ? 1.6 : c.ledgeDrop) + speed * this.rush * dt * 0.7;
    let fly = (gap > -0.005 && s.velocity.dot(this.gs.normal) > 0.25) || (flyOff && gap > 0) || ledge;
    if (fly && c.hopFollow > 0 && !ledge && this.followsHop(c.hopFollow) && this.ground.builtLip?.(s.position.x, s.position.z) !== true) fly = false;
    if (fly && c.glue > 0 && !ledge && !this.lipAhead(c.glue)) fly = false;
    if (fly) {
      this.leaveGround(input, true);
      // Legs off the lip: extending through it adds pop, sucking the knees up keeps the board low.
      s.velocity.addScaledVector(this.lastGroundNormal, Math.max(-1, Math.min(1.2, body.legSpeed * 0.5)));
      this.evTake.popped = false;
      this.bus?.emit('takeoff', this.evTake);
      return;
    }
    s.position.y = this.gs.height - this.sinkDistance;
    if (c.soak > 0) {
      const k = 1 - Math.exp(-Math.max(speed, 2) * dt / c.soak);
      this.soakA.lerp(this.gs.normal, k).normalize();
      this.gs.normal.copy(this.soakB.lerp(this.soakA, k).normalize());
    }
    this.projectOnPlane(s.velocity, this.gs.normal);
  }

  /**
   * The step just taken went into a wall of snow or ice (its slope in this.gs): it is taken back, and with it the speed into the
   * wall. What went along it stays. Harder than legs and body can take it is a fall.
   */
  private snowWall(dt: number): void {
    const s = this.state, v = s.velocity, n = this.gs.normal, flat = Math.hypot(n.x, n.z) || 1, nx = n.x / flat, nz = n.z / flat, into = -(v.x * nx + v.z * nz);
    s.position.addScaledVector(v, -dt * this.rush);
    this.ground.sample(s.position.x, s.position.z, this.gs);
    s.position.y = this.gs.height - this.sinkDistance;
    this.soaking = false;
    if (into > 0) { v.x += nx * into; v.z += nz * into; }
    this.projectOnPlane(v, this.gs.normal);
    if (into > this.cfg.rockImpact * STONE_FALL) this.bail('impact');
  }

  /** The slope under the board as it is being ridden (see cfg.soak): what the drawn board lies on. */
  get rideNormal(): Vector3 { return this.gs.normal; }

  /**
   * Deep powder: the board sinks until speed and a back-foot lean make it plane. Sunk, it ploughs
   * (speed bleeds off fast on flats), and weight on the nose submarines it. Returns extra decel.
   */
  private deepSnow(lead: number, speed: number, dt: number, slip: number): number {
    const depth = this.gs.surface === 'glacier' ? 0 : this.gs.depth ?? (this.gs.surface === 'powder' ? 0.6 : 0); // (nothing to sink into on the ice)
    if (depth < 0.1) {
      this.sink = Math.max(0, this.sink - dt * 3);
      this.slash = this.float = 0;
      return 0;
    }
    const d = Math.min(1, depth / 0.8);
    // Planing: lift grows with speed^2; leaning back raises the nose and lifts much earlier.
    const back = Math.max(0, -lead);
    const lift = Math.min(1, (speed * speed) / (110 * d) * (1 + 1.5 * back));
    // A slash: the board thrown across its line digs its rail in and throws the snow up, the more the
    // further across it is, and comes back up as it is let run again.
    // (A carve's few degrees of drift are not a slash and cost nothing.)
    const across = Math.max(0, Math.min(1, (Math.sin(Math.min(Math.PI / 2, slip)) - 0.2) * 1.7)) * Math.min(1, speed / 6);
    this.slash += (across - this.slash) * Math.min(1, dt * (across > this.slash ? 10 : 3));
    this.float += (lift * (1 - 0.6 * this.slash) - this.float) * Math.min(1, dt * 3);
    // Standing it settles right in; at speed it floats up until only a hand of snow is over the deck
    // (never hovering on top). Weight on the nose buries it, a slash drops the rail into the snow.
    const target = Math.max(0.2, Math.min(1, d * (1 - 0.8 * lift) + Math.max(0, lead) * 0.5 * d + 0.4 * d * this.slash));
    // (Down into it at once, back up out of it like a cork: slower.)
    this.sink += (target - this.sink) * Math.min(1, dt * (target > this.sink ? 7 : 2.5));
    // Sunk and slow it ploughs; floating it runs free; across its line the snow piles up against it.
    // (Up and planing it costs what it always did: the float is not a speed boost, only the bog is new.)
    return Math.max(0.325, this.sink * (0.35 + 0.5 * this.sink)) + this.cfg.powderDrag * speed * speed * Math.max(0.65, this.sink) + this.slash * d * Math.min(speed, 20) * 0.22;
  }

  /**
   * Would flying from here be back on the snow within `t` seconds? Then it is a ripple, not a jump:
   * the legs reach down and the board stays on the snow (no lost steering, no landing thump).
   */
  private followsHop(t: number): boolean {
    const s = this.state, g = this.cfg.gravity;
    const h = 0.5 * t;
    for (let i = 1; i <= 2; i++) {
      const tt = h * i;
      this.ground.sample(s.position.x + s.velocity.x * tt, s.position.z + s.velocity.z * tt, this.gsAhead);
      const y = s.position.y + this.sinkDistance + s.velocity.y * tt - 0.5 * g * tt * tt;
      // Still clear of the snow by more than the legs can reach at either point: a real air.
      if (y - this.gsAhead.height > (i === 2 ? 0.05 : 0.35)) return false;
    }
    return true;
  }

  /**
   * Is the snow ahead a lip (a kicker's end, a ledge, a cliff edge) and not just a roller? Judged by
   * shape alone, whatever the speed: how far the ground falls below the board's line a few metres on.
   * `sharp` is the legs' reach: the fall below the free-fall path at 2.5 m that counts (at 5 m, 1.5 times that).
   */
  private lipAhead(sharp: number): boolean {
    // (A ramp or wind lip that throws upward counts at half the fall: it was built to fly off.)
    const s = this.state;
    const vh = Math.hypot(s.velocity.x, s.velocity.z);
    if (vh < 1) return false;
    if (this.ground.builtLip?.(s.position.x, s.position.z)) return true;
    const dx = s.velocity.x / vh, dz = s.velocity.z / vh, rise = s.velocity.y / vh;
    const y = s.position.y + this.sinkDistance;
    // An edge: no legs reach down a wall, however fast (the reach below did from 27 m/s on, and the board ran down a 3 m drop in four steps).
    if (y + rise - this.ground.sample(s.position.x + dx, s.position.z + dz, this.gsAhead).height > EDGE) return true;
    const h14 = this.ground.sample(s.position.x - dx * 14, s.position.z - dz * 14, this.gsAhead).height;
    const h8 = this.ground.sample(s.position.x - dx * 8, s.position.z - dz * 8, this.gsAhead).height;
    if (rise > 0 || rise - (h8 - h14) / 6 > 0.3) sharp *= 0.5;
    const reach = sharp * (1 + (vh / 10) * (vh / 10));
    for (let i = 1; i <= 2; i++) {
      const d = 2.5 * i;
      this.ground.sample(s.position.x + dx * d, s.position.z + dz * d, this.gsAhead);
      // The ground must fall away faster than the rider would fall anyway (a free fall of d / vh seconds):
      // that is when a real rider leaves the snow, so a fast roller throws and a slow one is ridden.
      const t = d / vh;
      // (Fast, a rider sucks the knees up over a knuckle like a pro absorbs a roller: the reach grows with speed.)
      if (y + rise * d - this.gsAhead.height > reach * (i === 1 ? 1 : 1.5) + 0.5 * this.cfg.gravity * t * t) return true;
    }
    return false;
  }

  /**
   * Run off a built lip, the board leaves the way its last metre points. The legs take on a bend in the snow a little
   * late (cfg.soak), so without this it left a kicker up to 13 degrees flatter than the kicker was shaped. The speed stays.
   */
  private alongLip(): void {
    const { position: p, velocity: v } = this.state, vh = Math.hypot(v.x, v.z);
    if (vh < 1) return;
    const dx = v.x / vh, dz = v.z / vh;
    // The steepest metre of the last two and a bit: the board may already hang over the edge. (Never far from the way it
    // goes: whoever comes across a kicker from its side is not thrown up along the wall.)
    const h = this.behind, own = v.y / vh;
    let rise = own;
    for (let i = 0; i < h.length; i++) {
      h[i] = this.ground.sample(p.x - dx * i * 0.25, p.z - dz * i * 0.25, this.lipGs).height;
      if (i >= 4) rise = Math.max(rise, h[i - 4]! - h[i]!);
    }
    rise = Math.min(rise, own + LIP_LATE);
    const k = v.length() / Math.hypot(1, rise);
    v.set(dx * k, rise * k, dz * k);
  }
  /** The snow's height every quarter metre back from the board (alongLip). */
  private readonly behind = new Float64Array(10);

  private leaveGround(input: RiderInputState, fromLip: boolean): void {
    const s = this.state;
    // Take-off starts at the top of the snow layer, not from the board's submerged resting point.
    // Restore the compressed powder surface before the impulse, then let the deck plane again on landing.
    s.position.y += this.sinkDistance;
    this.sink = 0;
    // The turn rate is kept: a hop over a ripple comes back down still turning (cleared on a real landing).
    this.skidding = false;
    s.grounded = false;
    s.airTime = 0;
    s.spinAngle = 0;
    s.grabTime = 0;
    s.flipAngle = 0;
    s.grabKind = '';
    this.grabTimes.clear();
    this.grabTweak = 0;
    this.takeoffSwitch = s.switchStance;
    this.popUsed = false;
    // (off a lip that was built to be flown the air is the rider's own as well: with their weight doubled they were
    // pulled back down onto the kicker's landing right behind the lip. A campaign track's landings are laid out for that weight.)
    const built = this.ground.builtLip?.(s.position.x, s.position.z) === true;
    if (built && fromLip) this.alongLip();
    this.ownAir = built || (input.pop > 0 && !input.autoPop) || Math.abs(input.windup) > 0.3;
    // Wind-up released at take-off becomes spin momentum. Rolling off a lip without popping only
    // carries a little of it (a speed-check pivot shouldn't launch an accidental 180); popping
    // (here or in coyote time) commits the full spin.
    this.throwing = input.thrown === true && input.turn === undefined;
    const kept = fromLip && !this.throwing ? 0.3 : 1; // (a throw off a lip without a pop is weighed by its flight: planThrow)
    s.spinMomentum = this.groundWindup * this.cfg.maxSpinRate * kept;
    this.flipMomentum = this.groundFlip * this.cfg.flipRate * kept;
    // A carve held off the lip goes on turning in the air: it is part of the throw.
    if (this.throwing && this.carveTurn * s.spinMomentum > 0) s.spinMomentum += Math.max(-CARVE_THROW, Math.min(CARVE_THROW, this.carveTurn));
    this.thrownSpin = s.spinMomentum;
    this.thrownFlip = this.flipMomentum;
    this.planned = false;
    this.throwFromLip = fromLip;
    this.throwSpin = this.throwFlip = NaN;
    this.squareLeft = 0;
    this.spinPull = this.flipPull = 0;
    this.spotAim = this.flipAim = NaN;
    this.tuck = this.tuckOf(input);
    this.lay = 0;
    // A rotation is set on the lip: the board leaves it already turning, a quarter of the way to its speed.
    this.spinRate = (0.25 * s.spinMomentum) / this.inertia();
    this.flipSpeed = (0.25 * this.flipMomentum) / this.inertia();
    this.turnDone = 0;
    this.bendTime = this.bendNow = 0;
    this.takeoffPos.copy(s.position);
    this.takeoffForward.copy(s.forward);
    this.evTake.time = s.time;
    this.evTake.fromLip = fromLip;
  }

  // ---------------------------------------------------------------------------------------------
  // Air
  // ---------------------------------------------------------------------------------------------

  private stepAir(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    s.airTime += dt;

    // Coyote time: a pop shortly after rolling off the lip still counts, along the lip normal.
    if (input.pop > 0 && !this.popUsed && s.airTime <= c.coyoteTime) {
      const vn = s.velocity.dot(this.lastGroundNormal);
      const boost = popVelocity(c.gravity, c.ollieHeight * Math.min(1, input.pop));
      s.velocity.addScaledVector(this.lastGroundNormal, Math.max(0, boost - Math.max(0, vn) * 0.5));
      this.popUsed = true;
      if (!input.autoPop) this.ownAir = true;
      const w = input.windup !== 0 ? input.windup : this.groundWindup;
      if (Math.abs(w * c.maxSpinRate) > Math.abs(s.spinMomentum)) s.spinMomentum = w * c.maxSpinRate;
      const f = input.flip || this.groundFlip;
      if (Math.abs(f * c.flipRate) > Math.abs(this.flipMomentum)) this.flipMomentum = f * c.flipRate;
    }

    // A rider tracked in a room turns for real: the board follows that turn one to one (the input
    // layer has already settled it toward clean landings) and no momentum spin runs beside it.
    const bodyTurn = input.turn;
    let bodyStep = 0;
    if (bodyTurn !== undefined) {
      const lim = c.maxSpinRate * 3 * dt;
      bodyStep = Math.max(-lim, Math.min(lim, bodyTurn - this.turnDone));
      this.turnDone += bodyStep;
      s.spinMomentum = 0;
      if (bodyStep !== 0) {
        s.forward.applyAxisAngle(this.up, bodyStep);
        s.spinAngle += bodyStep;
      }
    }

    // Off a rail with the board across it: it swings back onto the line of travel.
    if (this.squareLeft !== 0) {
      const a = Math.sign(this.squareLeft) * Math.min(Math.abs(this.squareLeft), 7 * dt);
      s.forward.applyAxisAngle(this.up, a);
      this.squareLeft -= a;
    }

    // Asked for in mid-air: arms and shoulders throw the board round, less than a wound-up take-off gives.
    if (this.throwing) this.takeThrow(input);
    else if (input.spin && bodyTurn === undefined) {
      const want = input.spin * c.maxSpinRate * 0.75;
      if (s.spinMomentum * Math.sign(want) < Math.abs(want)) s.spinMomentum += Math.sign(want) * Math.min(12 * dt, Math.abs(want - s.spinMomentum));
    }

    // Spin: conserved angular momentum; tucking lowers inertia and speeds the rotation.
    // The arms and legs take a moment to fold in or open out, so the turn speeds up and slows down smoothly.
    this.tuck += (this.tuckOf(input) - this.tuck) * Math.min(1, dt * 4.5);
    this.lay += (Math.max(0, Math.min(1, -(input.style ?? 0))) - this.lay) * Math.min(1, dt * 6);
    const inertia = this.inertia();
    if (this.throwing) this.shapeGoal = this.inertiaOf(this.tuckOf(input), Math.max(0, Math.min(1, -(input.style ?? 0))));
    this.timeToLand = this.fallTime();
    if (this.throwing && !this.planned) this.planThrow();
    if (bodyTurn !== undefined) this.spinRate = dt > 0 ? bodyStep / dt : 0;
    else {
      if (this.throwing ? !this.turnThrown(inertia, dt) : !this.spotLanding(input.spot ?? 0, inertia, dt)) {
        // The shoulders start the turn and the board follows; plus a little counter-rotation to square up.
        // It is taken up over about a third of a second, gently at first, and overshoots a touch as the board whips round.
        const want = s.spinMomentum / inertia + (this.throwing ? 0 : input.windup * c.airYawControl);
        this.spotAim = NaN;
        this.pullSpin(Math.max(-70, Math.min(70, (want - this.spinRate) * 9)), dt);
      }
      if (this.spinRate !== 0) {
        s.forward.applyAxisAngle(this.up, this.spinRate * dt);
        s.spinAngle += this.spinRate * dt;
      }
    }
    if (input.grab > 0.5) {
      s.grabTime += dt;
      s.grabKind = SnowboardPhysics.grabKindFor(input, s.switchStance, Math.abs(this.spinRate) > 4);
      this.grabTimes.set(s.grabKind, (this.grabTimes.get(s.grabKind) ?? 0) + dt);
      if (s.grabTime > 0.15) this.grabTweak = Math.max(this.grabTweak, Math.abs(input.edge), Math.abs(input.foreAft), Math.abs(input.windup));
    } else s.grabKind = '';
    // (Both feet out, the stick picks by up and down as it is pushed, whichever end leads: up the Superman, down the guitar.)
    const pick = input.grab > 0.5 && Math.abs(input.edge) <= 0.35 ? input.foreAft : 0;
    this.bindings.step(input.feet ?? 0, input.grab > 0.5, s.airTime, this.timeToLand, dt, pick > 0.5, pick < -0.5 || input.stunt === 'Headliner', s.switchStance);
    this.sayStunt();
    this.stepFlip(input, dt);
    this.landingAssist(input, dt);
    this.readyLegs(input, dt);
    this.body.update(input, dt, false, 0, 1, 0, c.gravity);
    this.wobble = this.body.tipping;

    if (input.grab > 0.5 || Math.abs(this.spinRate) > 1.5 || Math.abs(s.flipAngle) > 0.3) this.ownAir = true;
    // Staying low only helps near the snow: over a real drop the fall is the mountain's, no harder than it is.
    const near = Math.max(0, Math.min(1, (5 - (s.position.y - this.gs.height)) / 3));
    s.velocity.y -= c.gravity * (this.ownAir ? 1 : 1 + (c.airHold - 1) * near) * dt;
    // A compact tuck has lower drag, but the rider and board still lose speed to air. Without
    // this term repeated terrain hops become gravity-only free-fall and reach impossible speeds.
    const airSpeed = s.velocity.length();
    // At ordinary jump speeds preserve the measured pop/flight arc. Aero drag ramps in above
    // 18 m/s, where a full rider+board silhouette noticeably slows a tuck or broad glide.
    const airDrag = Math.max(0, 0.012 * (airSpeed * airSpeed - 18 * 18));
    if (s.airTime > dt * 1.1 && airSpeed > 0 && airDrag > 0)
      s.velocity.multiplyScalar(Math.max(0, 1 - airDrag * dt / airSpeed));
    s.position.addScaledVector(s.velocity, dt);
    if (this.rush > 1.001) {
      // The extra pace runs out over the lip instead of stopping at it.
      this.rush += (1 - this.rush) * Math.min(1, dt * 8);
      s.position.x += s.velocity.x * (this.rush - 1) * dt;
      s.position.z += s.velocity.z * (this.rush - 1) * dt;
    }
    this.ground.sample(s.position.x, s.position.z, this.gs);
    if (s.position.y <= this.gs.height) this.touchDown(input);
  }

  /**
   * Seconds until the board meets the snow: where it is flying to, not where it is. A steep face falls
   * away under a flight (the snow straight below says "a third of a second" all the way down), a bank
   * comes up to meet one.
   */
  private fallTime(): number {
    const s = this.state, g = this.cfg.gravity, vy = s.velocity.y;
    const h0 = Math.max(0, s.position.y - this.ground.sample(s.position.x, s.position.z, this.gsAhead).height);
    let t = (vy + Math.sqrt(vy * vy + 2 * g * h0)) / g;
    for (let i = 0; i < 2 && t > 0.05; i++) {
      const clear = s.position.y + (vy - 0.5 * g * t) * t - this.ground.sample(s.position.x + s.velocity.x * t, s.position.z + s.velocity.z * t, this.gsAhead).height;
      if (clear > 0.02) { const v = vy - g * t; t += (v + Math.sqrt(v * v + 2 * g * clear)) / g; }
      else if (clear < -0.02) t *= h0 / (h0 - clear);
      else break;
    }
    return t;
  }

  /** The spin rate changes by `pull` (rad/s^2), which itself comes on and goes off over a few hundredths. */
  private pullSpin(pull: number, dt: number): void {
    this.spinPull += (pull - this.spinPull) * Math.min(1, dt * 22);
    this.spinRate += this.spinPull * dt;
  }

  /**
   * Spotting the landing: the rider opens up, and the turn already going carries the board on to the
   * next clean landing (either end down the line of travel) and runs out just there. It keeps turning
   * the same way and slows evenly; it never stops dead or springs back. True when it took the spin over.
   */
  private spotLanding(spot: number, inertia: number, dt: number): boolean {
    const s = this.state;
    const ttl = this.timeToLand, v = Math.abs(this.spinRate);
    // With the snow close every rider looks for the landing, whatever the hands are still asking for
    // (Not beside a log or rail: there a board thrown a quarter round is on its way onto it.)
    const keep = spot <= 0;
    if (keep && ttl < this.cfg.landingAssistWindow * 1.1 && v > 1.5 && (!this.railBy || Math.abs(s.spinAngle) > 1.9)) spot = 1;
    if (spot <= 0 || s.airTime <= this.cfg.minAirTime) return false;
    const ang = this.offLine(ttl);
    if (ang !== ang) { s.spinMomentum *= Math.exp(-spot * 7 * dt); return false; }
    const dir = Math.sign(this.spinRate) || Math.sign(ang) || 1;
    // Opening up slows a turn only so fast (`soft`, more the wider the rider opens); `hard` is fighting it.
    const soft = 14 + 26 * Math.min(1, spot), hard = 90;
    if (this.spotAim !== this.spotAim) this.spotRate = Math.max(v, this.spinRate * s.spinMomentum >= 0 ? Math.abs(s.spinMomentum / inertia) : 0);
    const u = this.spotRate;
    const left = restAhead(ang, Math.PI, dir, v, u, ttl, soft, hard, keep, this.spotAim - s.spinAngle);
    this.spotAim = s.spinAngle + left;
    // (A board that was never spun is only squared up, slowly: that is no trick.)
    if (v < 0.9 * u && v < (left * dir) / Math.max(0.08, ttl * 0.9) && left * dir > (u * u) / (2 * soft) + 0.3) {
      // Let go early: what was thrown is still taken up, as far as the turn needs it to come round.
      this.pullSpin(Math.max(-70, Math.min(70, (dir * u - this.spinRate) * 9)), dt);
      return true;
    }
    // Let go, the turn is not run up to full speed, stopped at the next half and left to hang: it goes
    // on round at the one even pace that brings it onto the landing as the snow arrives.
    this.pullSpin(easeOnto(left, this.spinRate, ttl, hard, Math.abs(s.spinAngle) < 0.6 && v < 1.4, keep ? 0.92 : 0.9), dt);
    s.spinMomentum = this.spinRate * inertia;
    return true;
  }

  /** How far the nose is from the line to land on, rad (NaN without one): the line the board will run along once the slope has taken the fall out of it. */
  private offLine(ttl: number): number {
    const s = this.state, fh = Math.hypot(s.forward.x, s.forward.z);
    const n = this.gsAhead.normal, vy = s.velocity.y - this.cfg.gravity * ttl, vn = s.velocity.x * n.x + vy * n.y + s.velocity.z * n.z;
    const vx = s.velocity.x - vn * n.x, vz = s.velocity.z - vn * n.z, vh = Math.hypot(vx, vz);
    if (vh <= 2 || fh < 1e-3 || Math.hypot(s.velocity.x, s.velocity.z) <= 2) return NaN;
    return Math.atan2((s.forward.z * vx - s.forward.x * vz) / (fh * vh), (s.forward.x * vx + s.forward.z * vz) / (fh * vh));
  }

  /**
   * The first moment of the air still belongs to the take-off: a pop a touch late, or a body still swinging
   * through (a headset). It can add to the throw, never turn it round; after that there is nothing to push against.
   */
  private takeThrow(input: RiderInputState): void {
    const s = this.state, c = this.cfg;
    if (s.airTime > THROW_OPEN) return;
    const spin = input.windup * c.maxSpinRate, flip = (input.flip ?? 0) * c.flipRate;
    if (input.pop > 0) { this.throwFromLip = false; this.planned = false; }
    if (Math.abs(spin) > Math.abs(this.thrownSpin) + 0.2 && spin * this.thrownSpin >= 0) { this.thrownSpin = spin; this.planned = false; }
    if (Math.abs(flip) > Math.abs(this.thrownFlip) + 0.2 && flip * this.thrownFlip >= 0) { this.thrownFlip = flip; this.planned = false; }
  }

  /**
   * A rider throws a trick to fit the jump ahead. The wind-up says how hard; the flight says which clean landing that
   * comes nearest to, and the throw is measured to it, as far as a body has it in it. What is left over or missing
   * after that is the rider's to win back by tucking up or laying out.
   */
  private planThrow(): void {
    const s = this.state, c = this.cfg, T = this.flightTime();
    this.planned = true;
    this.throwAir = s.airTime + T;
    s.spinMomentum = this.thrownSpin;
    this.flipMomentum = this.thrownFlip;
    this.throwSpin = this.throwFlip = NaN;
    if (this.throwFromLip && T < 0.5) { s.spinMomentum = this.flipMomentum = 0; } // skipping over a bump while wound up: nothing is let go yet
    const u = Math.abs(s.spinMomentum), v = Math.abs(this.flipMomentum), start = s.airTime < 0.05;
    if (u > 0) {
      const dir = Math.sign(s.spinMomentum), off = this.offLine(T);
      if (off === off) {
        const left = this.nearest(off, this.halfTurn(u * T), dir, u * T);
        this.throwSpin = s.spinAngle + left;
        if (left * dir > 0.3) s.spinMomentum *= Math.max(0.8, Math.min(1.3, (left * dir) / (T * 0.92 * u)));
      }
      if (start) this.spinRate = 0.5 * s.spinMomentum;
    }
    if (v > 0) {
      const dir = Math.sign(this.flipMomentum), one = 2 * Math.PI, done = s.flipAngle * dir;
      let turns = Math.round((v * T * 0.95 + done) / one);
      // Half a flip is no trick: thrown hard enough, it goes all the way round if the air is there for it at all.
      if (turns === 0 && v > 0.25 * c.flipRate) turns = 1;
      const need = (turns * one - done) / (T * 0.88);
      if (turns === 0 || need > c.flipRate * FLIP_HARDEST) { this.flipMomentum = 0; if (start) this.flipSpeed = 0; }
      else {
        this.throwFlip = dir * turns * one;
        this.flipMomentum = dir * Math.max(0.7 * v, need);
        if (start) this.flipSpeed = 0.5 * this.flipMomentum;
      }
    }
  }

  /** Seconds until the snow, looked for all along the flight: right behind a lip the quick guess (fallTime) still sees the ramp. Once a take-off. */
  private flightTime(): number {
    const s = this.state, g = this.cfg.gravity, v = s.velocity;
    let was = Math.max(0, s.position.y - this.ground.sample(s.position.x, s.position.z, this.gsAhead).height);
    for (let t = 0.1; t < 6; t += 0.1) {
      const clear = s.position.y + (v.y - 0.5 * g * t) * t - this.ground.sample(s.position.x + v.x * t, s.position.z + v.z * t, this.gsAhead).height;
      if (clear <= 0) return Math.max(0.05, t - (0.1 * clear) / Math.min(-1e-3, clear - was));
      was = clear;
    }
    return 6;
  }

  /** Seconds left of a thrown flight: what was seen at the take-off, and from half way on what the eyes say now. */
  private get throwLeft(): number { return this.state.airTime < this.throwAir * 0.5 ? this.throwAir - this.state.airTime : this.timeToLand; }

  /** Another landing is only gone for in mid-flight: once the crouch of the take-off has opened, and before the snow is close. */
  private mayRetarget(ttl: number): boolean { return this.state.airTime > THROW_OPEN && ttl > this.cfg.landingAssistWindow; }

  /** Between clean landings: half a turn, beside a log or rail a quarter for a small throw. */
  private halfTurn(turn: number): number { return this.railBy && turn < 1.9 ? Math.PI / 2 : Math.PI; }

  /** Of the places to rest `off` + any number of `every`, the one ahead that is nearest to `turn` more in direction `dir`. */
  private nearest(off: number, every: number, dir: number, turn: number): number {
    let left = dir * off + every * Math.round((turn - dir * off) / every);
    if (left < -0.35) left += every;
    return dir * left;
  }

  /** The thrown spin, running on by itself. Tucked it turns faster, laid out slower; the arms trim the last bit onto the landing. False = nothing was thrown. */
  private turnThrown(inertia: number, dt: number): boolean {
    const s = this.state, ttl = this.throwLeft;
    if (s.spinMomentum === 0) return false;
    const off = this.offLine(ttl);
    if (off !== off) return false;
    const dir = Math.sign(s.spinMomentum), u = Math.abs(s.spinMomentum) / inertia, goes = (Math.abs(s.spinMomentum) / this.shapeGoal) * ttl, every = this.halfTurn(Math.abs(s.spinAngle) + goes);
    // The landing picked is kept (it moves only with the line) until the turn clearly goes for another one.
    let left = this.throwSpin === this.throwSpin ? off + every * Math.round((this.throwSpin - s.spinAngle - off) / every) : NaN;
    if (!(left === left) || (this.mayRetarget(ttl) && Math.abs(goes - dir * left) > 0.62 * every)) left = this.nearest(off, every, dir, goes);
    this.throwSpin = s.spinAngle + left;
    this.pullSpin(this.thrownPull(left, dir, u, this.spinRate, ttl, 0.92), dt);
    return true;
  }

  /** How a thrown turn's rate changes, rad/s^2: up to what was thrown, trimmed a little toward the landing, and run out onto it as the snow comes. */
  private thrownPull(left: number, dir: number, u: number, rate: number, ttl: number, fill: number): number {
    if (ttl < this.cfg.landingAssistWindow || left * dir <= 0) return easeOnto(left, rate, ttl, 90, false, fill);
    const want = dir * Math.max(u * (1 - THROW_TRIM), Math.min(u * (1 + THROW_TRIM), (left * dir) / (ttl * fill)));
    return Math.max(-90, Math.min(90, (want - rate) * (this.state.airTime < 0.3 ? 14 : 9)));
  }

  /**
   * Just before touchdown, ease the board toward the nearest of regular/switch along the travel
   * direction (what a rider does by spotting the landing). It only helps the last few degrees of
   * a nearly-complete rotation: a spin left far short still lands sideways.
   */
  private landingAssist(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    if (s.airTime < c.minAirTime || input.grab > 0.5 || (input.turn === undefined && this.spotAim === this.spotAim)) return; // (spotting already brings it round)
    const vh = Math.hypot(s.velocity.x, s.velocity.z);
    if (vh < 2) return;
    const tHit = this.timeToLand;
    const powderDepth = this.landsSoft ? Math.min(1, (this.gs.depth ?? 0) / 0.65) : 0;
    const assistWindow = c.landingAssistWindow + powderDepth * 0.12;
    if (tHit > assistWindow) return;
    const fh = Math.hypot(s.forward.x, s.forward.z);
    if (fh < 1e-3) return;
    const dot = (s.forward.x * s.velocity.x + s.forward.z * s.velocity.z) / (fh * vh);
    const cross = (s.forward.z * s.velocity.x - s.forward.x * s.velocity.z) / (fh * vh);
    // Signed angle to the nearest of forward/backward travel.
    let ang = Math.atan2(cross, dot);
    if (ang > Math.PI / 2) ang -= Math.PI;
    else if (ang < -Math.PI / 2) ang += Math.PI;
    if (Math.abs(ang) > 55 * DEG) return; // too far round: no rescue
    // Spinning against the correction: stop helping so it can't fight a deliberate rotation mid-spin.
    if (this.spinRate * ang < 0 && Math.abs(this.spinRate) > 3) return;
    // Keep correction subtle on hardpack and a little stronger in deep powder, where a slightly
    // late landing is absorbed. The rider still controls the spin; powder only softens the save.
    const assistRate = Math.min(c.landingAssistRate, 1.25 + powderDepth * 1.35);
    const turn = Math.sign(ang) * Math.min(Math.abs(ang), assistRate * dt);
    s.forward.applyAxisAngle(this.up, turn);
    s.spinAngle += turn;
  }

  /**
   * Which grab the hands are on, from where the rider leans while grabbing (body: where the hips
   * and shoulders go as the hand reaches; keys/stick: direction held with grab).
   *   centre: Indy         toe lean: Mute      heel lean: Melon
   *   heel lean all the way, not spinning: Method (the melon pulled up behind the back)
   *   toe + twist: Roast beef
   *   nose lean: Nose grab, + toe: Japan, + heel: Crail
   *   tail lean: Tail grab, + heel: Stalefish
   */
  static grabKindFor(input: RiderInputState, switchStance = false, spinning = false): GrabKind {
    const fa = switchStance ? -input.foreAft : input.foreAft;
    const toe = input.edge > 0.35, heel = input.edge < -0.35;
    if (fa > 0.5) return toe ? 'Japan' : heel ? 'Crail' : 'Nose grab';
    if (fa < -0.5) return heel ? 'Stalefish' : 'Tail grab';
    if (heel) return spinning || input.edge > -0.75 ? 'Melon' : 'Method';
    if (toe) return input.windup > 0.4 ? 'Roast beef' : 'Mute';
    return 'Indy';
  }

  /** How small the rider makes themself, 0..1: knees pulled up, or folded over a grab, they turn faster. */
  private tuckOf(input: RiderInputState): number {
    return Math.max(0, Math.min(1, Math.max(input.compression, input.style ?? 0, input.grab > 0.5 ? 0.8 : 0)));
  }

  /** How hard the body is to turn against standing neutral: tucked up small it is less, laid out long more. */
  private inertia(): number { return this.inertiaOf(this.tuck, this.lay); }
  private inertiaOf(tuck: number, lay: number): number {
    return (1 - this.cfg.tuckInertiaDrop * tuck * (1 - lay)) * (1 + this.cfg.layInertia * lay);
  }

  /** The body's shape in the air for the picture, -1 = laid out long .. +1 = tucked up small (eased). 0 on the snow. */
  get airStyle(): number {
    const s = this.state;
    return s.grounded || s.rail || s.crashed ? 0 : this.tuck * (1 - this.lay) - this.lay;
  }

  /** Legs opened for the snow and bent as it arrives: remembered for the landing. Knees already pulled up have little travel left to give. */
  private readyLegs(input: RiderInputState, dt: number): void {
    const k = Math.max(0, Math.min(1, input.compression));
    const rate = (k - this.prevCompression) / dt;
    this.bendTime = Math.max(0, this.bendTime - dt);
    if (rate > 0.8) {
      if (this.bendTime <= 0) this.bendFrom = this.prevCompression;
      this.bendNow = k - this.bendFrom;
      this.bendTime = 0.35;
    } else if (rate < -0.8) this.bendTime = 0;
  }

  /** Lands as softly as powder: powder itself, and the ice cliffs that stand in it (they slide, they do not hurt more). */
  private get landsSoft(): boolean { return this.gs.surface === 'powder' || this.gs.surface === 'glacier'; }

  /** Impact (m/s) that still stomps here: the standing legs, plus the work of knees bending into it and of the snow giving way. */
  private stompLimit(): number {
    const c = this.cfg;
    const legs = this.bendTime > 0 && this.bendNow > 0.1 ? (1 - this.bendFrom) * (this.body.cfg.legTravel + 0.1) : 0;
    const snow = this.landsSoft ? Math.min(0.5, (this.gs.depth ?? 0) * 0.6) : 0;
    return Math.sqrt(c.stompImpact * c.stompImpact + 2 * c.legWork * (legs + snow));
  }

  /**
   * Flips are angular momentum like the spin: asked for by `flip` (stored in the crouch, kept going
   * in the air) or by leaning back or forward along the board, faster when tucked or grabbing.
   * Let go and the rider opens up, and the flip eases to the nearest upright.
   * In VR this is the head thrown back or the hips over the feet; on a keyboard, S/W in the air.
   */
  private stepFlip(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    if (s.airTime < 0.1 && this.flipMomentum === 0 && this.flipSpeed === 0) return;
    if (this.throwing && this.flipMomentum !== 0) {
      const dir = Math.sign(this.flipMomentum), u = Math.abs(this.flipMomentum) / this.inertia(), ttl = this.throwLeft, one = 2 * Math.PI, goes = (Math.abs(this.flipMomentum) / this.shapeGoal) * ttl;
      let left = this.throwFlip - s.flipAngle;
      if (this.mayRetarget(ttl) && Math.abs(goes - dir * left) > 0.62 * one) left = this.nearest(-s.flipAngle, one, dir, goes);
      this.throwFlip = s.flipAngle + left;
      this.flipPull += (this.thrownPull(left, dir, u, this.flipSpeed, ttl, 0.88) - this.flipPull) * Math.min(1, dt * 22);
      this.flipSpeed += this.flipPull * dt;
      s.flipAngle += this.flipSpeed * dt;
      return;
    }
    // Without a flip input of its own the lean flips (back = backflip, +), except while it picks the grab.
    const own = input.flip !== undefined || this.throwing;
    const ask = this.throwing ? 0 : own ? input.flip! : input.grab > 0.5 ? 0 : -input.foreAft;
    const dead = own ? 0.15 : c.flipDeadzone;
    if (Math.abs(ask) > dead) {
      const want = Math.sign(ask) * Math.min(1, (Math.abs(ask) - dead) / (1 - dead)) * c.flipRate;
      this.flipMomentum += (want - this.flipMomentum) * Math.min(1, dt * 20);
    } else if (own || input.grab <= 0.5) this.flipMomentum = 0;
    let pull: number;
    if (this.flipMomentum !== 0) {
      // Taken up like a spin: gently at first, round in about a third of a second.
      this.flipAim = NaN;
      pull = Math.max(-60, Math.min(60, (this.flipMomentum / this.inertia() - this.flipSpeed) * 9));
    } else {
      // Opened up: what is left of the flip carries on to the next upright and runs out there.
      const v = Math.abs(this.flipSpeed), ttl = this.timeToLand;
      const dir = Math.sign(this.flipSpeed) || 1;
      if (this.flipAim !== this.flipAim) {
        // Past a good quarter of the way over there is no coming back: it goes on round to upright.
        const done = (((s.flipAngle * dir) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        if (done > 1.75) this.flipAim = s.flipAngle + dir * (2 * Math.PI - done);
      }
      const left = restAhead(-s.flipAngle, 2 * Math.PI, dir, v, v, ttl, 40, 90, false, this.flipAim - s.flipAngle);
      this.flipAim = s.flipAngle + left;
      pull = easeOnto(left, this.flipSpeed, ttl, 90, false, 0.6);
    }
    this.flipPull += (pull - this.flipPull) * Math.min(1, dt * 22);
    this.flipSpeed += this.flipPull * dt;
    if (this.flipMomentum === 0) {
      if (Math.abs(this.flipSpeed) < 0.02 && Math.abs(s.flipAngle - Math.round(s.flipAngle / (2 * Math.PI)) * 2 * Math.PI) < 0.005) {
        this.flipSpeed = 0;
        s.flipAngle = Math.round(s.flipAngle / (2 * Math.PI)) * 2 * Math.PI;
      }
    }
    s.flipAngle += this.flipSpeed * dt;
  }

  private touchDown(input: RiderInputState): void {
    const s = this.state;
    const c = this.cfg;
    const n = this.gs.normal;
    s.position.y = this.gs.height - this.sinkDistance;
    const vn = s.velocity.dot(n);
    s.velocity.addScaledVector(n, -vn);
    s.grounded = true;
    this.prevNormal.copy(n);
    // A board that was spun keeps the heading it was turned to and lies down on the slope along it.
    // (Dropped straight onto the slope, one turned half round comes out pointing somewhere else on a face ridden across.)
    if (Math.abs(s.spinAngle) > 0.6 && n.y > 0.2) s.forward.y = -(n.x * s.forward.x + n.z * s.forward.z) / n.y;
    else this.projectOnPlane(s.forward, n);
    s.forward.normalize();
    const air = s.airTime, turning = this.spinRate, dropped = this.dropped;
    this.dropped = false;
    s.airTime = 0;
    this.spinRate = this.spinPull = this.flipPull = 0;
    this.spotAim = this.flipAim = NaN;
    s.spinMomentum = 0;
    if (air < c.minAirTime) { s.flipAngle = 0; this.body.land(-vn * 0.5, input.assist); return; } // micro-hop over a crest: just keep riding
    this.yawBoard = this.yawTravel = 0;

    const speed = s.velocity.length();
    const along = speed > 0.5 ? Math.abs(s.forward.dot(s.velocity)) / speed : 1;
    const misalign = Math.acos(Math.min(1, along));
    const impact = -vn;
    const e = this.evLand;
    e.impactSpeed = impact;
    e.misalignment = misalign;
    e.rotation = s.spinAngle;
    e.airTime = air;
    e.grabTime = s.grabTime;
    e.switchLanding = s.forward.dot(this.takeoffForward) < 0;
    e.switchTakeoff = this.takeoffSwitch;
    e.flip = s.flipAngle;
    let best = 0;
    e.grabKind = '';
    for (const [k, t] of this.grabTimes) if (t > best) { best = t; e.grabKind = k; }
    e.grabTweak = this.grabTweak;
    // Feet still out of the bindings: late on one foot rides away sketchy, a board still in the hands falls.
    const strap = this.bindings.touchdown();
    this.bindings.bestInto(e);
    this.bindings.ground();
    const flipLeft = s.flipAngle - Math.round(s.flipAngle / (2 * Math.PI)) * 2 * Math.PI;
    const flipOff = Math.abs(flipLeft);
    const powderDepth = this.landsSoft ? Math.min(1, (this.gs.depth ?? 0) / 0.65) : 0;
    // Where the weight comes down along the board: the hips' shift plus whatever flip is left over
    // (short of a backflip = on the tail). In the travel frame: + = on the leading end.
    const weight = (this.body.fore / this.body.cfg.foreRange) * 0.6 * (s.forward.dot(s.velocity) < 0 ? -1 : 1) - Math.sin(flipLeft) * 1.3 * (this.takeoffForward.dot(s.velocity) < 0 ? -1 : 1);
    e.weight = weight;
    this.landFlip = s.flipAngle;
    this.landFlipRate = this.flipSpeed;
    this.landFlipAt = s.time;
    s.flipAngle = 0;
    s.grabKind = '';
    e.x = s.position.x;
    e.z = s.position.z;
    e.time = s.time;

    let reason: BailReason | null = null;
    if (strap === 'fall') reason = 'boardOff';
    else if (input.grab > 0.5) reason = 'grabbing';
    else if (flipOff > c.flipLandTolerance) reason = 'overFlipped';
    // A short hop that comes down crossed up skids out (sketchy) instead of slamming.
    // Well short of the rotation slams; a little short (within 12 deg of the limit) is a stumble to ride out.
    // Without a spin there is nothing to under-rotate: a drop that bends the line is ridden out.
    else if (misalign > c.bailMisalign + (12 + powderDepth * 10) * DEG && !(air < 0.3 && misalign < 70 * DEG) && !(c.airHold > 1 && Math.abs(s.spinAngle) < 0.5)) reason = 'underRotated';
    // Weight right off the end of the board on a real landing: looped out or over the nose.
    else if (Math.abs(weight) > 1.25 && impact > 2.5 && !this.landsSoft) reason = 'balance';
    else if (!dropped && impact > c.bailImpact * (this.landsSoft ? 1.5 : 1) * (1 + c.absorbGain * Math.max(0, Math.min(1, input.compression)))) reason = 'impact';
    if (reason) {
      e.grade = 'bail';
      this.bus?.emit('land', e);
      this.bail(reason);
      return;
    }
    const offCentre = Math.abs(weight) > 0.5;
    const hard = impact > this.stompLimit();
    e.grade = hard || misalign > c.stompMisalign + powderDepth * 8 * DEG || offCentre || strap === 'late' ? 'sketchy' : 'stomp';
    // Sketchy scrubs speed; landing on the tail alone squirts the board out ahead instead.
    if (e.grade === 'sketchy' && !(offCentre && weight < 0 && !hard && misalign <= c.stompMisalign)) s.velocity.multiplyScalar(0.85);
    this.body.land(impact, input.assist);
    if (misalign > c.bailMisalign && air >= 0.3) {
      s.velocity.multiplyScalar(0.8);
      this.toe.crossVectors(s.forward, n);
      this.stumble('underRotated', Math.sign(s.velocity.dot(this.toe)) || 1, 0.9);
    }
    this.joltStrength = Math.min(1, impact / c.bailImpact + (e.grade === 'sketchy' ? 0.25 : 0));
    this.jolt = 0.25 + 0.2 * this.joltStrength;
    // Re-align the board with travel so a clean landing rides away straight.
    this.skewRate = Math.max(-7, Math.min(7, turning));
    if (misalign < 70 * DEG || (c.airHold > 1 && Math.abs(e.rotation) < 0.5)) {
      this.tmp.copy(s.velocity).normalize();
      if (s.forward.dot(this.tmp) < 0) this.tmp.negate();
      if (speed > 0.5) {
        this.skew = Math.atan2(this.tmp.z * s.forward.x - this.tmp.x * s.forward.z, this.tmp.x * s.forward.x + this.tmp.z * s.forward.z);
        s.forward.copy(this.tmp);
      }
    }
    this.bus?.emit('land', e);
  }

  // ---------------------------------------------------------------------------------------------
  // Rails & boxes
  // ---------------------------------------------------------------------------------------------

  private tryRailLock(input: RiderInputState, dt: number): void {
    if (!this.rails) return;
    const s = this.state, help = this.cfg.railAssist;
    const list = this.rails.near(s.position.x, s.position.z);
    this.railBy = list.length > 0;
    for (let i = 0; i < list.length; i++) {
      const r = list[i]!;
      if (this.leftRailTime > 0 && r.id === this.leftRail) {
        // Just left it: not back onto it on the way up, but hopped off it, the board comes down on it again.
        const dh = Math.hypot(r.dir.x, r.dir.z) || 1;
        const vRel = s.velocity.y - (r.dir.y / dh) * ((s.velocity.x * r.dir.x + s.velocity.z * r.dir.z) / dh);
        if (this.leftRailTime > RAIL_HOP_BLOCK || vRel > -0.3) continue;
      }
      // Halfway through a flip there is no landing on a rail: the board comes down on it only right way up.
      if (!s.grounded && Math.abs(s.flipAngle - Math.round(s.flipAngle / (2 * Math.PI)) * 2 * Math.PI) > RAIL_FLIP_SLOP) continue;
      // Must be travelling along the rail.
      const vh = Math.hypot(s.velocity.x, s.velocity.z);
      if (vh < 1) continue;
      const dirH = Math.hypot(r.dir.x, r.dir.z);
      const dx = r.dir.x / dirH, dz = r.dir.z / dirH;
      const cosTravel = (s.velocity.x * dx + s.velocity.z * dz) / vh;
      if (Math.abs(cosTravel) < Math.cos(40 * DEG)) continue;
      // How far along the rail, and how far beside its line (+ = right of it).
      const px = s.position.x - r.a.x, pz = s.position.z - r.a.z;
      const along = (px * dx + pz * dz) / dirH;
      const side = -px * dz + pz * dx;
      // A line is a bigger target from the air than one trunk: the board finds it from further to the side.
      const reach = r.line !== 0 && !s.grounded ? Math.max(help, this.cfg.railLineAssist) : help;
      if (help > 0 && cosTravel > 0.9) this.easeToRail(r, along, side, dx, dz, vh, input, dt);
      if (along < 0.2 || along > r.length - 0.3) continue;
      // (In deep snow the board rides below the surface; it comes up onto the rail from the snow's level.)
      const dy = s.position.y + (s.grounded ? this.sinkDistance : 0) - (r.a.y + r.dir.y * along);
      // (from the air a line is found from further below and above too: a transfer across a gap
      // comes in on the last rail's line, which the next one need not continue exactly)
      const air = r.line !== 0 && !s.grounded;
      // (a tube or a trunk a little above the board pops the rider up onto it: under it at knee height, the
      // board takes it instead of the shins going through it)
      if (dy < (air ? -0.7 : r.solid || r.thick > 0 ? -TUBE_POP : -0.45) || dy > (air ? 0.6 : 0.35)) continue;
      // The board reaches as far to the side as it lies across: its edges when straight, nose and tail when turned.
      const across = Math.abs(-s.forward.x * dz + s.forward.z * dx);
      if (Math.abs(side) > Math.max(r.capture, 0.6 * across) + reach) continue;
      this.lockRail(r, along, side, dx, dz, input);
      return;
    }
  }

  /**
   * A crazy tube is solid steel: a rider passing under it at body height (its top between the knees
   * and the head) is turned aside around it, never drawn riding through it. Within 0.9 m of its line
   * the rider is eased out sideways, and held at least 0.4 m clear. Higher up the rider cruises under
   * it; lower down the board meets it (a lock, or an ollie over).
   * A fallen trunk raised off the snow turns a rider aside the same way, by as much more as it is thicker, and so does an avalanche fence.
   * In the canyon nothing eases anybody round either: who rides into it hits it (Rail.bare).
   */
  private bumpTubes(dt: number): void {
    if (!this.rails) return;
    const s = this.state;
    const list = this.rails.near(s.position.x, s.position.z);
    const base = s.position.y + (s.grounded ? this.sinkDistance : 0);
    for (let i = 0; i < list.length; i++) {
      const r = list[i]!;
      if (!r.solid && r.thick === 0) continue;
      const dirH = Math.hypot(r.dir.x, r.dir.z);
      if (dirH < 1e-6) continue;
      const dx = r.dir.x / dirH, dz = r.dir.z / dirH;
      const px = s.position.x - r.a.x, pz = s.position.z - r.a.z;
      const alongH = px * dx + pz * dz, lenH = r.length * dirH;
      if (alongH < -0.15 || alongH > lenH + 0.15) continue;
      const h = r.a.y + r.dir.y * Math.max(0, Math.min(r.length, alongH / dirH)) - base;
      // (whoever rides along a trunk no higher than the knees gets up onto it: see tryRailLock)
      const vh = Math.hypot(s.velocity.x, s.velocity.z), onto = r.thick > 0 && Math.abs(s.velocity.x * dx + s.velocity.z * dz) >= vh * Math.cos(40 * DEG);
      if (h < (onto ? TUBE_POP : BUMP_LOW) || h > BUMP_HIGH + r.thick) continue;
      const side = -px * dz + pz * dx, d = Math.abs(side), hard = BUMP_HARD + r.thick, soft = r.bare ? hard : BUMP_SOFT + r.thick;
      if (d >= soft) continue;
      // (dead on its line: out to the side the rider is already heading for)
      const vSide = -s.velocity.x * dz + s.velocity.z * dx;
      const sgn = d > 0.01 ? Math.sign(side) : vSide !== 0 ? Math.sign(vSide) : 1;
      if (r.bare) {
        const out = sgn * Math.min(hard - d, (BUMP_OUT + Math.abs(vSide)) * dt);
        s.position.x -= dz * out; s.position.z += dx * out;
        const sparks = this.stone.time;
        if (vSide * sgn < 0) {
          // (a fence slants down the slope: met at a slant the board scrapes along its beams, and only met squarely it is hit like rock)
          const slant = r.surface === 'metal' && !r.solid && Math.abs(vSide) < vh * Math.sin(SCRAPES);
          if (slant) this.scrape(-dz * sgn, dx * sgn, -vSide * sgn); else this.struck(-dz * sgn, dx * sgn, -vSide * sgn, false);
        }
        if (r.surface === 'wood') this.stone.time = sparks;
        if (s.crashed) return;
        continue;
      }
      // Turned aside: the sideways speed builds the deeper in, and never toward the tube.
      const want = sgn * (soft - d) * 6;
      const dv = sgn > 0 ? Math.max(0, Math.min(want - vSide, 40 * dt)) : Math.min(0, Math.max(want - vSide, -40 * dt));
      s.velocity.x -= dz * dv;
      s.velocity.z += dx * dv;
      if (d < hard) {
        let corr = sgn * hard - side;
        // (come down on it from the air: eased out of a trunk, not set down beside it in one step)
        if (r.thick > 0) { const most = (12 + Math.abs(vSide)) * dt; corr = Math.max(-most, Math.min(most, corr)); }
        s.position.x -= dz * corr;
        s.position.z += dx * corr;
      }
    }
  }

  /** Lined up with a rail just ahead, the rider drifts onto its line by themself, unless they steer. */
  private easeToRail(r: Rail, along: number, side: number, dx: number, dz: number, vh: number, input: RiderInputState, dt: number): void {
    const s = this.state;
    if (this.easeRail !== r.id) { this.easeRail = r.id; this.easeSide = side; }
    const ahead = -along;
    if (ahead > Math.min(14, 2 + vh * 0.8) || along > r.length - 1 || s.position.y < r.a.y + r.dir.y * Math.max(0, along) - (r.solid ? TUBE_POP : 1.5)) return; // (never drawn in under a tube at body height)
    if (Math.abs(side) > 1.2 + this.cfg.railAssist || (s.grounded && Math.abs(input.edge) > 0.4)) return;
    // Sideways speed that closes the gap in the time that is left, and how fast the rider may change it.
    const t = Math.max(0.2, ahead / vh);
    const vSide = -s.velocity.x * dz + s.velocity.z * dx;
    const want = Math.max(-2.5, Math.min(2.5, -side / t));
    const dv = Math.max(-8 * dt, Math.min(8 * dt, want - vSide));
    s.velocity.x -= dz * dv;
    s.velocity.z += dx * dv;
    if (s.grounded) s.forward.applyAxisAngle(this.gs.normal, -dv / vh);
  }

  private lockRail(r: Rail, along: number, side: number, dx: number, dz: number, input: RiderInputState): void {
    const s = this.state;
    const rc: RailContact = this.railContact ?? {
      rail: r, along: 0, speed: 0, style: 'fiftyFifty', lean: 0, leanRate: 0, entryAlong: 0, entrySpeed: 0, carried: 0,
      yaw: 0, yawTo: 0, touch: 0, side: 0, above: 0, leadOver: true, crossed: true, trick: '',
    };
    this.railContact = rc;
    rc.rail = r;
    rc.along = rc.entryAlong = along;
    rc.speed = s.velocity.dot(r.dir);
    rc.entrySpeed = Math.abs(rc.speed);
    rc.carried = 0;
    // How far the board is turned from the rail's direction (+ = left): it settles into the nearest quarter turn.
    rc.yaw = Math.atan2(s.forward.x * dz - s.forward.z * dx, s.forward.x * dx + s.forward.z * dz);
    // A spin still turning carries on a little.
    // (What was thrown counts, also where the board has not taken all of it up yet.)
    const thrown = s.spinMomentum / this.inertia();
    rc.yawTo = Math.round((rc.yaw + (Math.abs(thrown) > Math.abs(this.spinRate) ? thrown : this.spinRate) * 0.1) / (Math.PI / 2)) * (Math.PI / 2);
    const across = Math.abs(Math.sin(rc.yawTo)) > 0.5;
    rc.style = across ? 'boardslide' : 'fiftyFifty';
    // Entering off-centre starts you leaning; the rider has to catch it.
    rc.lean = Math.max(-0.3, Math.min(0.3, side * 0.6));
    rc.leanRate = 0;
    // The side the rider came from decides which end went over: the one now pointing away from it.
    const from = this.easeRail === r.id && Math.abs(this.easeSide) > 0.12 ? this.easeSide : s.grounded ? side : -(this.takeoffPos.x - r.a.x) * dz + (this.takeoffPos.z - r.a.z) * dx;
    const leadRight = -Math.sin(rc.yaw) * (s.switchStance ? -1 : 1);
    rc.leadOver = Math.abs(from) < 0.12 || leadRight * from < 0;
    this.easeRail = -1;
    rc.touch = across ? Math.max(-0.5, Math.min(0.5, side * Math.sin(rc.yaw))) : 0;
    rc.crossed = Math.abs(rc.touch) < 0.3;
    rc.side = side - rc.touch * Math.sin(rc.yaw);
    rc.above = s.position.y - (r.a.y + r.dir.y * along);
    rc.trick = this.railName(rc);
    if (s.grounded) { this.turnDone = 0; s.spinAngle = 0; }
    this.evRailLock.spinOn = s.spinAngle;
    this.evRailLock.flips = s.grounded ? 0 : Math.round(s.flipAngle / (2 * Math.PI));
    s.position.y += this.sinkDistance;
    this.sink = 0;
    this.groundWindup = this.groundFlip = 0;
    this.trickTime = 0;
    this.swivelReady = false;
    s.rail = rc;
    this.bindings.bestInto(this.evRailLock);
    this.bindings.lock(input.feet ?? 0, input.foreAft, this.lineLeft(rc));
    s.grounded = false;
    s.airTime = 0;
    s.spinMomentum = this.flipMomentum = 0;
    s.flipAngle = 0;
    s.grabKind = '';
    this.spinRate = this.spinPull = 0;
    this.spotAim = NaN;
    this.placeOnRail(rc);
    s.velocity.copy(r.dir).multiplyScalar(rc.speed);
    this.evRailLock.kind = r.kind;
    this.evRailLock.surface = r.surface;
    this.evRailLock.style = rc.style;
    this.evRailLock.trick = rc.trick;
    this.evRailLock.time = s.time;
    this.evRailLock.line = r.line;
    this.evRailLock.piece = r.piece;
    this.evRailLock.pieces = r.pieces;
    this.bus?.emit('railLock', this.evRailLock);
  }

  private railName(rc: RailContact): string {
    const p = this.railPose;
    p.across = rc.style === 'boardslide';
    p.touch = rc.touch * (this.state.switchStance ? -1 : 1);
    p.leadOver = rc.leadOver;
    p.crossed = rc.crossed;
    return railTrickName(p);
  }

  /** Put the board where the contact has it: the rail under the touching point, the rest of the board hanging over. */
  private placeOnRail(rc: RailContact): void {
    const s = this.state, d = rc.rail.dir, h = Math.hypot(d.x, d.z);
    s.forward.copy(d).applyAxisAngle(this.up, rc.yaw).normalize();
    const off = rc.side + rc.touch * Math.sin(rc.yaw);
    s.position.copy(rc.rail.a).addScaledVector(d, rc.along);
    s.position.x -= (d.z / h) * off;
    s.position.z += (d.x / h) * off;
    s.position.y += rc.above;
  }

  /** Seconds until the board runs off the line it is on, every piece still to come counted. */
  private lineLeft(rc: RailContact): number {
    const way = rc.speed >= 0;
    let m = way ? rc.rail.length - rc.along : rc.along;
    let n = way ? rc.rail.next : rc.rail.prev;
    for (let i = 0; n && i < 40 && m < 120; i++) { m += n.length; n = way ? n.next : n.prev; }
    return m / Math.max(1, Math.abs(rc.speed));
  }

  /** The stunt asked for on a rail: one foot, or both and then where the weight and the twist go. */
  private railStunt(input: RiderInputState): StuntKind {
    const feet = (input.feet ?? 0) & 3;
    if (feet === 0) return '';
    if (feet !== 3 || (!this.bindings.charged && !this.bindings.stunt.big)) return 'Flamingo';
    if (input.stunt) return input.stunt;
    const fa = input.foreAft;
    if (fa > 0.45) return 'Lighthouse';
    if (fa < -0.45) return 'Headliner';
    return Math.abs(input.pivot ?? 0) > RAIL_BUTTER_DEAD ? 'Whirlybird' : 'Skyscraper';
  }

  /** The push out of a perfect slam, m/s still to come: along the rail or over the snow, never in mid-air (the landing was built for the speed of the jump). */
  private kickOn = 0;
  private pushOn(dt: number): void {
    const s = this.state, more = Math.min(this.kickOn, PERFECT_PUSH * dt / 0.5);
    this.kickOn -= more;
    if (s.rail) { s.rail.speed += Math.sign(s.rail.speed) * more; return; }
    const v = s.velocity.length();
    if (v > 1) s.velocity.multiplyScalar(1 + more / v);
  }

  /** Tell the rest of the game what the stunt did in this step. */
  private sayStunt(): void {
    const b = this.bindings, st = b.stunt;
    if (st.reached && b.onRail) {
      this.evRailTrick.trick = st.reached;
      this.evRailTrick.stunt = st.reached;
      this.evRailTrick.time = this.state.time;
      this.bus?.emit('railTrick', this.evRailTrick);
      this.evRailTrick.stunt = '';
    }
    if (st.ended && b.onRail) {
      this.evStuntEnd.kind = st.ended;
      this.evStuntEnd.held = st.endedHeld;
      this.evStuntEnd.time = this.state.time;
      this.bus?.emit('stuntEnd', this.evStuntEnd);
    }
    if (st.slam) {
      // The slam goes through the picture, not through the ride.
      this.joltStrength = Math.max(this.jolt > 0 ? this.joltStrength : 0, st.big ? 0.7 : 0.25);
      this.jolt = 0.3;
      this.evStrapIn.from = st.from;
      this.evStrapIn.perfect = b.moment.hit;
      if (b.moment.hit) this.kickOn = PERFECT_PUSH;
      this.evStrapIn.time = this.state.time;
      this.bus?.emit('strapIn', this.evStrapIn);
    }
  }

  private stepRail(input: RiderInputState, dt: number): void {
    const s = this.state;
    const c = this.cfg;
    const rc = s.rail!;
    let r = rc.rail;
    const quarter = Math.PI / 2;
    const onLine = r.line !== 0;
    // Slide: gravity along the rail minus kinetic friction (normal load ~ g * cos).
    const gAlong = -c.gravity * r.dir.y;
    const fric = r.friction * c.gravity * Math.sqrt(1 - r.dir.y * r.dir.y);
    const way = rc.speed < 0 ? -1 : 1;
    rc.speed += (gAlong - Math.sign(rc.speed) * fric - c.drag * rc.speed * Math.abs(rc.speed)) * dt;
    if (onLine) {
      // A line carries the rider: never slower than they got on, and a little quicker where it runs downhill.
      if (r.dir.y * way < 0) rc.speed += way * c.railLineGain * dt;
      if (Math.abs(rc.speed) < rc.entrySpeed) rc.speed = way * rc.entrySpeed;
      const cap = Math.max(c.railLineMax, rc.entrySpeed);
      if (Math.abs(rc.speed) > cap) rc.speed = way * cap;
    }
    rc.along += rc.speed * dt;
    // Over the end of a piece onto the one that carries on from it (a bend, a kink): the grind goes on.
    if (input.pop <= 0) {
      for (let n = rc.along > r.length ? r.next : rc.along < 0 ? r.prev : null; n; n = rc.along > r.length ? r.next : rc.along < 0 ? r.prev : null) {
        this.handOver(rc, n);
        r = n;
      }
    }

    // Balance: unstable inverted pendulum, corrected by hip tilt (edge input). With assist the body
    // finds most of it by itself, and the rider only has to not throw it away.
    const helped = input.assist !== undefined;
    const self = helped ? (0.6 + 0.4 * Math.max(0, Math.min(1, input.assist!))) * (rc.lean * 1.2 + rc.leanRate * 0.35) : 0;
    const acc = c.railStiffness * (onLine ? LINE_STIFFNESS : 1) * Math.sin(rc.lean) - c.railControl * (input.edge * (helped ? 0.35 : 1) + self) - c.railDamping * rc.leanRate;
    rc.leanRate += acc * dt;
    rc.lean += rc.leanRate * dt;
    if (Math.abs(rc.lean) > c.railFallAngle * (onLine ? LINE_FALL : 1)) {
      this.bail('railBalance');
      return;
    }

    // Feet out of the bindings: the handstand and the rest of them.
    const stunt = this.bindings.stunt;
    if (!stunt.active) stunt.tail = Math.cos(rc.yawTo) * (rc.speed < 0 ? -1 : 1) < 0;
    this.bindings.slide(this.railStunt(input), ((input.feet ?? 0) & 1) !== 0 ? 0 : 1, this.lineLeft(rc), dt);
    this.sayStunt();
    // With the board in the hands, or about to be, it is not lying across the rail either.
    const apart = stunt.to === 'Lighthouse' || stunt.to === 'Headliner' || stunt.from === 'Lighthouse' || stunt.from === 'Headliner';
    if (apart) { rc.yawTo = this.straightFrom(rc.yaw, rc.speed); this.railButter = 0; this.swivelReady = false; }

    // The board turns on the rail. A twist swings it a quarter turn (in the crouch it is being wound up
    // for the way off instead), and a tracked rider's own turn takes it along.
    if (Math.abs(input.windup) < 0.3) this.swivelReady = true; // one push, one quarter turn
    if (Math.abs(input.pivot ?? 0) <= RAIL_BUTTER_DEAD) this.railButter = this.railButterSaid = 0; // (a butter is counted from where it starts)
    let turning = false;
    if (input.turn !== undefined) {
      turning = Math.abs(input.turn - this.turnDone) > 0.5 * dt;
      rc.yaw += input.turn - this.turnDone;
      this.turnDone = input.turn;
      if (Math.abs(rc.yaw - rc.yawTo) > 50 * DEG) rc.yawTo = Math.round(rc.yaw / quarter) * quarter;
    } else if (Math.abs(input.pivot ?? 0) > RAIL_BUTTER_DEAD && !apart) {
      // A rail butter: pressed on the rail, the board spins round freely as far as it is held (the
      // right stick, like a butter on the snow), and settles on the nearest quarter when let go.
      const step = -(input.pivot ?? 0) * RAIL_BUTTER_RATE * dt;
      rc.yaw += step;
      rc.yawTo = Math.round(rc.yaw / quarter) * quarter;
      rc.leadOver = rc.crossed = true;
      turning = true;
      this.railButter += Math.abs(step);
      const done = Math.floor(this.railButter / Math.PI) * 180;
      if (done >= 360 && done > this.railButterSaid && !stunt.big) {
        this.railButterSaid = done;
        this.evRailTrick.trick = `Rail Butter ${done}`;
        this.evRailTrick.time = s.time;
        this.bus?.emit('railTrick', this.evRailTrick);
      }
    } else if (input.compression < 0.3 && Math.abs(input.windup) > 0.5 && this.swivelReady) {
      rc.yawTo += Math.sign(input.windup) * quarter;
      rc.leadOver = rc.crossed = true;
      this.swivelReady = false;
    }
    // Coming to the end with nothing wound up, the rider brings the board round to ride away straight.
    // (Only where the line itself ends: a piece that carries on into the next is not a way off.)
    const toEnd = (rc.speed > 0 ? r.length - rc.along : rc.along) / Math.max(1, Math.abs(rc.speed));
    const leaving = toEnd < 0.22 && !(rc.speed > 0 ? r.next : r.prev);
    // A twist still held from turning the board across is spent; a new one, or one held in the crouch, goes into the way off.
    // Thrown, it is only ever let go out of the crouch: a push without one turns the board on the rail.
    const wound = (this.swivelReady && !input.thrown) || input.compression >= 0.3 || (input.thrown && input.pop > 0) ? input.windup : 0;
    this.carveTurn = 0;
    if (leaving && input.turn === undefined && Math.abs(wound) < 0.25 && Math.abs(Math.sin(rc.yawTo)) > 0.5) rc.yawTo = this.straightFrom(rc.yaw, rc.speed);
    if (!turning) rc.yaw += (rc.yawTo - rc.yaw) * Math.min(1, dt * 12);

    // Weight toward an end moves the board until that end carries it: a press along the rail, a nose or tail slide across it.
    const across = Math.abs(Math.sin(rc.yawTo)) > 0.5;
    const rest = across && !rc.crossed ? Math.sign(rc.touch) * 0.42 : 0;
    const touchTo = stunt.big ? 0 : Math.abs(input.foreAft) > 0.45 ? Math.sign(input.foreAft) * 0.5 : rest;
    rc.touch += (touchTo - rc.touch) * Math.min(1, dt * 8);
    rc.side *= Math.exp(-dt * 14);
    rc.above *= Math.exp(-dt * 18);
    if (stunt.big) { rc.style = across ? 'boardslide' : 'fiftyFifty'; this.trickTime = 0; }
    else if (!leaving) {
      rc.style = across ? 'boardslide' : 'fiftyFifty';
      const name = this.railName(rc);
      // Held for a moment it is a trick of its own, not the board passing through on its way.
      this.trickTime = name !== rc.trick ? this.trickTime + dt : 0;
      if (this.trickTime > 0.12) {
        rc.trick = name;
        this.trickTime = 0;
        this.evRailTrick.trick = name;
        this.evRailTrick.time = s.time;
        this.bus?.emit('railTrick', this.evRailTrick);
      }
    }

    this.placeOnRail(rc);
    s.velocity.copy(r.dir).multiplyScalar(rc.speed);
    this.body.update(input, dt, false, 0, 1, 0, c.gravity);
    this.body.load = 1;

    const popOff = input.pop > 0;
    if (rc.along > r.length || rc.along < 0 || popOff) {
      this.evRailExit.kind = r.kind;
      this.evRailExit.style = Math.abs(Math.sin(rc.yaw)) > 0.7 ? 'boardslide' : 'fiftyFifty';
      this.evRailExit.distance = rc.carried + Math.abs(rc.along - rc.entryAlong);
      this.evRailExit.time = s.time;
      this.evRailExit.line = r.line;
      this.evRailExit.piece = r.piece;
      this.evRailExit.pieces = r.pieces;
      this.evRailExit.end = rc.along > r.length || rc.along < 0;
      s.rail = null;
      this.leftRail = r.id;
      this.leftRailTime = 0.35;
      // Off into the air with whatever is wound up.
      this.groundWindup = helped && input.turn === undefined ? wound : 0;
      this.groundFlip = input.flip ?? 0;
      const turned = this.turnDone;
      this.leaveGround(input, false);
      this.turnDone = turned; // a tracked turn carries on from here
      this.lastGroundNormal.set(0, 1, 0);
      if (popOff) {
        // A hop off the rail: a tap clears it, a full charge flies high enough for a flip and back down onto it.
        s.velocity.y += popVelocity(c.gravity, RAIL_HOP * Math.min(1, input.pop));
        this.popUsed = true;
      }
      const straight = this.straightFrom(rc.yaw, rc.speed);
      if (input.turn === undefined && Math.abs(s.spinMomentum) < 1.5) this.squareLeft = straight - rc.yaw;
      this.takeoffForward.copy(r.dir).applyAxisAngle(this.up, straight);
      this.bus?.emit('railExit', this.evRailExit);
    }
  }

  /**
   * The board passes from the piece it is on to the next of its line. Style, balance, speed and the
   * distance slid all carry on; what the two pieces differ by at the joint is eased out, not jumped.
   */
  private handOver(rc: RailContact, n: Rail): void {
    const r = rc.rail, fwd = n === r.next;
    const over = fwd ? rc.along - r.length : -rc.along;
    // Where the board is on the old piece and where the new one has it, in the new piece's frame.
    const na = fwd ? over : n.length - over;
    const ex = r.a.x + r.dir.x * rc.along - (n.a.x + n.dir.x * na);
    const ey = r.a.y + r.dir.y * rc.along - (n.a.y + n.dir.y * na);
    const ez = r.a.z + r.dir.z * rc.along - (n.a.z + n.dir.z * na);
    const h = Math.hypot(n.dir.x, n.dir.z);
    rc.side += (-ex * n.dir.z + ez * n.dir.x) / h;
    rc.above += ey;
    // The board keeps its heading over a bend and comes round onto the new piece (no snap).
    rc.yaw += Math.atan2(r.dir.x * n.dir.z - r.dir.z * n.dir.x, r.dir.x * n.dir.x + r.dir.z * n.dir.z);
    rc.carried += Math.abs((fwd ? r.length : 0) - rc.entryAlong);
    rc.entryAlong = fwd ? 0 : n.length;
    rc.along = na;
    rc.rail = n;
  }

  /** The yaw that puts the board along the rail again: the nearest, and from square across it the one with the rider's own end leading. */
  private straightFrom(yaw: number, speed: number): number {
    const half = yaw / Math.PI, near = Math.round(half);
    if (Math.abs(half - near) < 0.38) return near * Math.PI;
    const odd = (speed < 0) !== this.state.switchStance; // an odd half turn puts the tail along the rail
    const lo = Math.floor(half);
    return ((Math.abs(lo) % 2 === 1) === odd ? lo : lo + 1) * Math.PI;
  }

  // ---------------------------------------------------------------------------------------------
  // Rocks
  // ---------------------------------------------------------------------------------------------

  /**
   * A rock is a solid dome, not a wall: the board climbs what is below the knees, slides over the top,
   * or is turned along the flank. Only speed straight into it that legs and body cannot take is a crash.
   */
  private readonly met: BlockMeeting = { y: 0, top: 0, nx: 0, ny: 0, nz: 0, out: 0, deep: 0 };
  private touchRock(k: RockBody, input: RiderInputState, dt: number): void {
    const s = this.state, c = this.cfg;
    const vh = Math.hypot(s.velocity.x, s.velocity.z);
    const y = s.position.y + (s.grounded ? this.sinkDistance : 0);
    // Its height under the rider, its top, the way out of it, and how far that is sideways.
    let dome: number, top: number, nx: number, nz: number, up: number, out: number;
    if (k.block) {
      const m = this.met;
      if (!meetBlock(k.block, s.position.x, y, s.position.z, 0.3, 0.05, m)) return;
      dome = m.y; top = m.top; nx = m.nx; nz = m.nz; up = m.ny; out = Math.min(0.25, m.out);
    } else {
      const reach = k.radius + 0.3;
      nx = s.position.x - k.x; nz = s.position.z - k.z;
      const d = Math.hypot(nx, nz);
      if (d > 1e-3) { nx /= d; nz /= d; }
      else { nx = -s.velocity.x / Math.max(vh, 0.1); nz = -s.velocity.z / Math.max(vh, 0.1); }
      const tall = Math.max(0.05, k.top - this.gs.height);
      const x = Math.min(1, d / reach), root = Math.sqrt(Math.max(0.02, 1 - x * x));
      dome = this.gs.height + tall * root; top = k.top; up = 1 / Math.hypot(1, (tall * x) / (reach * root)); out = reach - d;
    }
    if (y > dome + 0.05) return; // flying over it
    const climb = Math.max(0, Math.min(1, (1.3 - (top - y)) / 0.7));
    const ny = Math.max(up, 0.9 * climb);
    const nh = Math.sqrt(Math.max(0, 1 - ny * ny));
    const into = -(s.velocity.x * nx * nh + s.velocity.z * nz * nh + s.velocity.y * ny);
    // Legs take a push from below far better than the body takes one from the front.
    const limit = c.rockImpact * (1 + 0.8 * ny * ny + 0.25 * Math.max(0, Math.min(1, input.compression)));
    if (into > limit) {
      s.velocity.multiplyScalar(0.3);
      this.bail('rock', !!k.ice);
      return;
    }
    if (!k.ice && !k.wood) { this.stone.time = s.time; this.stone.normal.set(nx * nh, ny, nz * nh); }
    const over = ny > STANDS;
    if (over && s.grounded) { this.leaveGround(input, true); s.spinMomentum = this.flipMomentum = this.thrownSpin = this.thrownFlip = 0; }
    if (into > 0) {
      const was = Math.atan2(s.velocity.x, s.velocity.z);
      s.velocity.x += nx * nh * into;
      s.velocity.z += nz * nh * into;
      // The edge runs along the stone, so the board comes round with the line it is turned onto.
      if (s.grounded) s.forward.applyAxisAngle(this.gs.normal, Math.atan2(s.velocity.x, s.velocity.z) - was);
      if (!s.grounded) s.velocity.y += ny * into;
      // Base and edges on stone: it scrapes off some speed, more the harder it is hit.
      const scrape = Math.max(0.5, 1 - 0.6 * dt - 0.015 * Math.max(0, into - 0.3));
      s.velocity.x *= scrape;
      s.velocity.z *= scrape;
    }
    // Out of the stone: up onto it where it can be ridden, sideways off a face.
    if (over) s.position.y += (dome - s.position.y) * Math.min(1, dt * 30);
    else { s.position.x += nx * out; s.position.z += nz * out; }
    if (this.rockRest <= 0) this.scraped(nx, nz, into / limit, vh);
    this.rockRest = 0.3;
  }

  // ---------------------------------------------------------------------------------------------

  /**
   * Into a wall of rock at `into` m/s ((nx, nz): the way out of it). Nothing is given back along the wall: the stone stops what
   * goes into it, throws a little of that back, and rubs away of the rest as much as the hit was hard. A graze scrapes, a harder
   * hit knocks the rider about, and one that legs and body cannot take is a fall.
   */
  readonly struck = (nx: number, nz: number, into: number, clip: boolean): void => {
    const s = this.state, c = this.cfg, v = this.solid.velocity;
    this.stone.time = s.time; this.stone.normal.set(nx, 0, nz);
    if (clip) {
      // An edge caught with the shoulder: it costs speed and balance once, and the ride goes on.
      if (this.rockRest <= 0) {
        const speed = Math.hypot(v.x, v.z), keep = 1 - (STONE_CLIPS * into) / speed;
        v.x *= keep; v.z *= keep;
        if (!s.crashed) this.scraped(nx, nz, into / c.rockImpact, speed);
      }
      this.rockRest = 0.3;
      return;
    }
    const tx = v.x + nx * into, tz = v.z + nz * into, along = Math.hypot(tx, tz), keep = along > 1e-6 ? Math.max(0, 1 - (STONE_RUBS * into) / along) : 0;
    const back = into > 1 ? STONE_BOUNCE * into : 0, vh = Math.hypot(v.x, v.z);
    v.x = tx * keep + nx * back; v.z = tz * keep + nz * back;
    if (s.crashed) return;
    // (on the snow what is left runs along the snow: on a steep slope down to the wall the fall itself is stopped too)
    if (s.grounded) v.y = -(this.gs.normal.x * v.x + this.gs.normal.z * v.z) / Math.max(0.2, this.gs.normal.y);
    const limit = c.rockImpact * STONE_FALL * (1 + 0.25 * Math.max(0, Math.min(1, this.prevCompression)));
    if (into > limit) { this.bail('rock'); return; }
    if (this.rockRest <= 0 && (into > 0.3 || vh > 3)) this.scraped(nx, nz, into / limit, vh);
    if (into > 0.02) this.rockRest = 0.3;
  };

  /** Along the beams of a fence, into it at `into` m/s: that is stopped, and rubs away as much of the speed along it as stone does, but knocks nobody over. */
  private scrape(nx: number, nz: number, into: number): void {
    const s = this.state, v = s.velocity, tx = v.x + nx * into, tz = v.z + nz * into, along = Math.hypot(tx, tz), keep = Math.max(0, 1 - (STONE_RUBS * into) / Math.max(along, 1e-6));
    this.stone.time = s.time; this.stone.normal.set(nx, 0, nz);
    if (this.rockRest <= 0) this.scraped(nx, nz, Math.min(0.5, into / this.cfg.rockImpact), along);
    this.rockRest = 0.3;
    v.x = tx * keep; v.z = tz * keep;
    if (s.grounded) v.y = -(this.gs.normal.x * v.x + this.gs.normal.z * v.z) / Math.max(0.2, this.gs.normal.y);
  }

  /** On stone and still riding: heard, felt, and from `hard` (1: a fall) 0.6 on it knocks the rider about. */
  private scraped(nx: number, nz: number, hard: number, speed: number): void {
    const s = this.state, e = this.evRock;
    e.strength = Math.max(0.15, Math.min(1, hard));
    e.speed = speed;
    e.time = s.time;
    this.bus?.emit('rockTouch', e);
    this.joltStrength = Math.max(this.jolt > 0 ? this.joltStrength : 0, 0.5 * e.strength);
    this.jolt = 0.25;
    if (hard <= 0.6 || this.stumbleCooldown > 0) return;
    this.toe.crossVectors(s.forward, this.gs.normal).normalize();
    this.stumble('rock', Math.sign(nx * this.toe.x + nz * this.toe.z) || 1, 0.6);
    this.stumbleCooldown = 0.8;
  }

  /** A hit or mistake the rider can still ride out: knocks the body off balance (dir: + toe side) and jolts. */
  private stumble(cause: BailReason, dir: number, strength: number): void {
    this.body.tipRate += dir * 2 * strength;
    this.joltStrength = Math.max(this.jolt > 0 ? this.joltStrength : 0, strength);
    this.jolt = 0.35;
    this.evStumble.cause = cause;
    this.evStumble.strength = strength;
    this.evStumble.time = this.state.time;
    this.bus?.emit('stumble', this.evStumble);
  }

  /**
   * After a bail the run is over but the fall plays out: the rider drops to the snow and slides,
   * ploughing to a stop. `crash` describes it for the camera, the rider model and the end screen.
   */
  private stepCrash(dt: number): void {
    const s = this.state;
    const k = this.crash;
    k.time += dt;
    if (k.settled) return;
    const r = this.ragdoll;
    r.step(dt, this.ground, this.cfg.gravity);
    // The rest of the game follows the body: a point under its centre of mass (eased, so the view
    // never takes the tumbling), its velocity, and the board's nose wherever the fall has put it.
    s.grounded = r.contact;
    s.velocity.copy(r.comVel);
    this.tmp.copy(r.com);
    this.tmp.y -= FEET;
    s.position.lerp(this.tmp, Math.min(1, dt * 12));
    s.forward.copy(r.forward);
    k.slideSpeed = r.comVel.length();
    k.tumble = r.tumble;
    this.jolt = 0;
    if (r.settled) { k.settled = true; s.velocity.set(0, 0, 0); k.slideSpeed = 0; }
  }

  /** Knocked off the board by something outside the rider (an avalanche): the normal fall plays out. */
  knockDown(reason: BailReason): void {
    if (!this.state.crashed) this.bail(reason);
  }

  private bail(reason: BailReason, ice = false): void {
    const s = this.state;
    this.bindings.reset(); // (the board is back under the feet for the get-up)
    // Which way the body is thrown, in the board frame: along its travel, or over the side it tipped to.
    const k = this.crash;
    const speed = s.velocity.length();
    this.toe.crossVectors(s.forward, this.gs.normal).normalize();
    k.throwNose = speed > 0.5 ? s.velocity.dot(s.forward) / speed : 0;
    k.throwToe = speed > 0.5 ? s.velocity.dot(this.toe) / speed : 0;
    if (reason === 'balance') k.throwToe = Math.sign(this.body.tip) || 1;
    else if (reason === 'railBalance' && s.rail) k.throwToe = Math.sign(s.rail.lean) || 1;
    k.active = true;
    k.settled = false;
    k.time = 0;
    k.tumble = 0;
    k.reason = reason;
    k.speed = k.slideSpeed = speed;
    k.strength = Math.min(1, speed / 18 + (reason === 'impact' || reason === 'tree' ? 0.4 : 0));
    this.wobble = 0;
    // Hand the rider over to the ragdoll with everything they had: speed, spin, lean, and what stopped them.
    const th = this.ragThrow;
    const hit = reason === 'impact' || reason === 'tree' || reason === 'rock' || reason === 'obstacle';
    th.spin = s.grounded ? this.yawBoard : this.spinRate;
    th.brake = hit ? 0.8 : reason === 'edgeCatch' || reason === 'balance' || reason === 'railBalance' || reason === 'avalanche' ? 0.1 : 0.45;
    th.trip = reason === 'edgeCatch';
    th.push = reason === 'balance' || reason === 'railBalance' ? k.throwToe * 2.5 : 0;
    th.lean = this.body.lean + this.body.tip;
    th.fore = this.body.fore;
    th.height = this.body.height;
    this.tmp2.copy(s.forward);
    this.projectOnPlane(this.tmp2, this.gs.normal).normalize();
    // Caught part way round a flip (on the snow or in a tree): the fall starts from there, still turning.
    const landing = s.time === this.landFlipAt;
    const flip = s.flipAngle !== 0 ? s.flipAngle : landing ? this.landFlip : 0;
    this.tmp.crossVectors(this.takeoffForward, this.up);
    const turned = Math.abs(flip) > 0.05 && this.tmp.lengthSq() > 1e-6;
    if (turned) this.tmp.normalize();
    this.ragdoll.start(s.position, this.tmp2, this.gs.normal, s.velocity, th, turned ? this.tmp : null, flip - Math.round(flip / (2 * Math.PI)) * 2 * Math.PI, s.flipAngle !== 0 ? this.flipSpeed : landing ? this.landFlipRate : 0);
    s.crashed = true;
    s.crashReason = reason;
    s.rail = null;
    this.evBail.reason = reason;
    this.evBail.ice = ice;
    this.evBail.time = s.time;
    this.bus?.emit('bail', this.evBail);
  }

  private projectOnPlane(v: Vector3, n: Vector3): Vector3 {
    return v.addScaledVector(n, -v.dot(n));
  }

  /** How fast the world goes by, m/s: what the eye, the camera and the speedometer see. */
  get pace(): number {
    return this.speed * this.rush;
  }

  /** What walls push back: the rider, or after a bail the body as it lies and tumbles (the state only follows it). */
  get solid(): { position: Vector3; velocity: Vector3 } {
    return this.state.crashed ? this.ragdoll.solid : this.state;
  }

  /** Speed the forces work with (m/s). */
  get speed(): number {
    return this.state.velocity.length();
  }

  /** Copy of the toe direction for debug/visuals (writes into out). */
  toeDirection(out: Vector3): Vector3 {
    return out.copy(this.toe);
  }
}

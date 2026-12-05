import { createInput } from '../physics/Biomechanics';
import { BodyInput } from './BodyInput';
import { decodeRide } from './RideRecorder';
import { MIN_RANGE_STANDING } from './LeanSteer';
import { wrapAngle, type Stance } from './Stance';

/** What the steering made of a recorded ride, measured over the frames on the snow at speed. */
export interface ReplayStats {
  frames: number;
  seconds: number;
  /** Seconds on the snow above 3 m/s (the frames the shares below are taken over). */
  riding: number;
  /** Share of the ride in the air. */
  air: number;
  /** Share of riding time the opened-shoulder brake was on. */
  braking: number;
  /** Share of riding time the lean alone asked for a full edge. */
  leanFull: number;
  /** Share of riding time the lean asked for the toe edge / the heel edge (0.1 or more). */
  toe: number;
  heel: number;
  /** Share of riding time the gaze and shoulders pulled clearly against the lean. */
  fighting: number;
  /** Mean line intent (gaze + shoulders) against the nose, degrees: a constant value is a posture, not steering. */
  intentBias: number;
  /** Mean hands-line angle against the nose, degrees. */
  shoulderMean: number;
  /**
   * Wiggle: how much the edge command trembles round its own half-second mean while riding (RMS,
   * in edge units), for this replay and for the edge the headset recorded. And how often the edge
   * changes side per minute of riding.
   */
  wiggle: number;
  wiggleRecorded: number;
  edgeChanges: number;
  edgeChangesRecorded: number;
  /** Mean size of the edge command while in the air (0 = the board is left flat), replayed / recorded. */
  airEdge: number;
  airEdgeRecorded: number;
  /** The furthest the rider's own body turned in one air, degrees. */
  airTurn: number;
  /** Spins (a wind-up loaded at take-off, or the body turned 150 degrees or more), flips thrown and grab time (s) in the air. */
  spins: number;
  flips: number;
  grabTime: number;
  /** Ollies the body layer popped. */
  pops: number;
  /** Share of hand samples that were the headset's "not tracked" placeholder. */
  placeholders: number;
  /** Correlation of the replayed edge with the edge recorded on the headset (1 = same steering). */
  matchesRecording: number;
}

export interface ReplayResult { stats: ReplayStats; edge: Float32Array; lean: Float32Array; open: Float32Array; t: Float32Array }

/**
 * Offline replay: run a recorded ride (RideRecorder file) through the body steering again, frame by
 * frame, with other tuning or changed code, and measure what it would have asked of the board.
 * The board's own answer is the recorded one (open loop), so this compares what the steering
 * reads into the same real movement: posture taken for steering, brakes that were never meant,
 * edges pinned at full. `prepare` can adjust the input before the first frame. The tuning is
 * today's defaults plus `tune`; `useRecordedTune` starts from the values the ride was made with.
 */
export function replayRide(bytes: Uint8Array, tune: Record<string, number> = {}, prepare?: (b: BodyInput) => void, useRecordedTune = false): ReplayResult {
  const { header, frames, width } = decodeRide(bytes);
  const col = (name: string): number => header.fields.indexOf(name);
  const F = (i: number, c: number): number => (c < 0 ? NaN : frames[i * width + c]!);
  const c = {
    t: col('t'), dt: col('dt'), hx: col('hx'), hy: col('hy'), hz: col('hz'), hfx: col('hfx'), hfz: col('hfz'), hux: col('hux'), huz: col('huz'), hfy: col('hfy'),
    lx: col('lx'), ly: col('ly'), lz: col('lz'), rx: col('rx'), ry: col('ry'), rz: col('rz'),
    travelYaw: col('travelYaw'), boardYaw: col('boardYaw'), frameYaw: col('frameYaw'), forwardSign: col('forwardSign'), slip: col('slip'),
    lateralSpeed: col('lateralSpeed'), speed: col('speed'), grounded: col('grounded'), edge: col('edge'), viewYaw: col('viewYaw'),
  };
  const b = new BodyInput();
  b.tune.reset();
  const recorded = (useRecordedTune ? header.tune ?? {} : {}) as Record<string, number>;
  for (const [k, v] of Object.entries({ ...recorded, ...tune })) if (k in b.tune.v) b.tune.set(k as never, v);
  b.stance = header.stance as Stance;
  b.seated = !!header.seated;
  b.useHips = !!header.useHips;
  const lean = header.lean as { rangeToe: number; rangeHeel: number } | undefined;
  const least = b.seated ? 0 : MIN_RANGE_STANDING;
  if (lean) { b.lean.rangeToe = lean.rangeToe > 0 ? Math.max(least, lean.rangeToe) : 0; b.lean.rangeHeel = lean.rangeHeel > 0 ? Math.max(least, lean.rangeHeel) : 0; }
  if (typeof header.lookNeutral === 'number') b.lookNeutral = header.lookNeutral;
  const n = header.frames;
  // Start the way the ride did: looking down the line as the countdown ends.
  if (n > 0) { b.body.head.x = F(0, c.hx); b.body.head.y = F(0, c.hy); b.body.head.z = F(0, c.hz); b.body.head.fx = F(0, c.hfx); b.body.head.fz = F(0, c.hfz); }
  b.calibrateSteering();
  prepare?.(b);
  const out = createInput();
  const edge = new Float32Array(n), leanOut = new Float32Array(n), open = new Float32Array(n), time = new Float32Array(n);
  const L = { x: 0, y: 0, z: 0 }, R = { x: 0, y: 0, z: 0 };
  let riding = 0, air = 0, braking = 0, leanFull = 0, toe = 0, heel = 0, fighting = 0, intent = 0, shoulder = 0, shoulderN = 0;
  let spins = 0, flips = 0, grabTime = 0, pops = 0, hands = 0, placeholders = 0, wasGrounded = true, flipping = false;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, total = 0;
  const recEdge = new Float32Array(n), ride = new Uint8Array(n);
  let airEdge = 0, airEdgeRec = 0, airTurn = 0, turnNow = 0;
  // Older rides were recorded with the line of travel drawn along the board's nose.
  const nose = b.noseYaw;
  for (let i = 0; i < n; i++) {
    const dt = F(i, c.dt), h = b.body.head;
    h.x = F(i, c.hx); h.y = F(i, c.hy); h.z = F(i, c.hz); h.fx = F(i, c.hfx); h.fz = F(i, c.hfz);
    h.ux = F(i, c.hux); h.uz = F(i, c.huz);
    if (c.hfy >= 0) h.fy = F(i, c.hfy);
    const hand = (x: number, y: number, z: number, o: { x: number; y: number; z: number }) => {
      if (Number.isNaN(x)) return null;
      hands++;
      if (isPlaceholder(x, z)) { placeholders++; return null; }
      o.x = x; o.y = y; o.z = z;
      return o;
    };
    b.body.left = hand(F(i, c.lx), F(i, c.ly), F(i, c.lz), L);
    b.body.right = hand(F(i, c.rx), F(i, c.ry), F(i, c.rz), R);
    const grounded = F(i, c.grounded) > 0.5, speed = F(i, c.speed);
    // The room the ride was recorded in had the line of travel along `was`; today's steering
    // draws it along viewYaw. Same world, same head and hands: only the reference moves.
    const was = c.viewYaw >= 0 ? F(i, c.viewYaw) : nose, view = b.viewYaw;
    b.onFrame(dt, view + wrapAngle(F(i, c.travelYaw) - was), F(i, c.forwardSign), F(i, c.slip), F(i, c.lateralSpeed), view + wrapAngle(F(i, c.boardYaw) - was), speed, F(i, c.frameYaw) + was - view, grounded);
    b.sample(dt, out);
    edge[i] = out.edge; leanOut[i] = b.leanAmount; open[i] = b.open; time[i] = F(i, c.t);
    total += dt;
    if (out.pop > 0) pops++;
    if (!grounded) {
      air += dt;
      if (wasGrounded) turnNow = 0;
      if (wasGrounded && Math.abs(b.trick.windup) > 0.5) spins++;
      const tn = Math.abs(b.trick.turn);
      if (tn >= 150 * (Math.PI / 180) && turnNow < 150 * (Math.PI / 180)) spins++;
      turnNow = Math.max(turnNow, tn);
      airTurn = Math.max(airTurn, tn);
      airEdge += Math.abs(out.edge) * dt;
      if (!Number.isNaN(F(i, c.edge))) airEdgeRec += Math.abs(F(i, c.edge)) * dt;
      if (out.grab > 0.5) grabTime += dt;
      const f = Math.abs(out.foreAft) > 0.45;
      if (f && !flipping) flips++;
      flipping = f;
    } else flipping = false;
    wasGrounded = grounded;
    recEdge[i] = F(i, c.edge);
    if (grounded && speed > 3) {
      ride[i] = 1;
      riding += dt;
      const g = b.headSteerAmount, l = b.leanAmount;
      if (Math.abs(out.pivot ?? 0) > 0.02) braking += dt;
      if (Math.abs(l) > 0.95) leanFull += dt;
      if (l > 0.1) toe += dt; else if (l < -0.1) heel += dt;
      if (l * g < 0 && Math.abs(l) > 0.2 && Math.abs(g) > 0.2) fighting += dt;
      intent += b.intent * dt;
      if (b.shoulderTrust >= 1) { shoulder += b.shoulder * dt; shoulderN += dt; }
    }
    const rec = F(i, c.edge);
    if (!Number.isNaN(rec)) { sx += rec; sy += out.edge; sxx += rec * rec; syy += out.edge * out.edge; sxy += rec * out.edge; }
  }
  const share = (v: number): number => (riding > 0 ? v / riding : 0);
  const cov = sxy / n - (sx / n) * (sy / n), vx = sxx / n - (sx / n) ** 2, vy = syy / n - (sy / n) ** 2;
  const DEG = 180 / Math.PI;
  return {
    edge, lean: leanOut, open, t: time,
    stats: {
      frames: n, seconds: total, riding, air: total > 0 ? air / total : 0,
      braking: share(braking), leanFull: share(leanFull), toe: share(toe), heel: share(heel), fighting: share(fighting),
      intentBias: share(intent) * DEG, shoulderMean: shoulderN > 0 ? (shoulder / shoulderN) * DEG : 0,
      wiggle: wiggle(edge, ride, time), wiggleRecorded: wiggle(recEdge, ride, time),
      edgeChanges: changes(edge, ride) / Math.max(1e-6, riding / 60), edgeChangesRecorded: changes(recEdge, ride) / Math.max(1e-6, riding / 60),
      airEdge: air > 0 ? airEdge / air : 0, airEdgeRecorded: air > 0 ? airEdgeRec / air : 0, airTurn: airTurn * DEG,
      spins, flips, grabTime, pops, placeholders: hands > 0 ? placeholders / hands : 0,
      matchesRecording: vx > 0 && vy > 0 ? cov / Math.sqrt(vx * vy) : 0,
    },
  };
}

/** The headset's stand-in for a hand it cannot see: parked exactly on the room's origin axis. */
export function isPlaceholder(x: number, z: number): boolean {
  return x === 0 && z === 0;
}

/** RMS of the edge about its own mean over the half second around each riding frame. */
function wiggle(edge: Float32Array, ride: Uint8Array, t: Float32Array): number {
  let sum = 0, count = 0, a = 0, b = 0, acc = 0, m = 0;
  for (let i = 0; i < edge.length; i++) {
    while (b < edge.length && t[b]! < t[i]! + 0.25) { if (ride[b] && !Number.isNaN(edge[b]!)) { acc += edge[b]!; m++; } b++; }
    while (t[a]! < t[i]! - 0.25) { if (ride[a] && !Number.isNaN(edge[a]!)) { acc -= edge[a]!; m--; } a++; }
    if (!ride[i] || Number.isNaN(edge[i]!) || m < 8) continue;
    const d = edge[i]! - acc / m;
    sum += d * d;
    count++;
  }
  return count > 0 ? Math.sqrt(sum / count) : 0;
}

/** How often the edge goes over to the other side (past 0.1 each way) on riding frames. */
function changes(edge: Float32Array, ride: Uint8Array): number {
  let last = 0, n = 0;
  for (let i = 0; i < edge.length; i++) {
    if (!ride[i]) continue;
    const s = edge[i]! > 0.1 ? 1 : edge[i]! < -0.1 ? -1 : 0;
    if (s !== 0 && s !== last) { if (last !== 0) n++; last = s; }
  }
  return n;
}

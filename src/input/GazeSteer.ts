const DEG = Math.PI / 180;
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** What the steering needs to know about the board this instant. Yaws use the yawOf convention. */
export interface GazeFrame {
  /** Where the rider is looking, world yaw. */
  gazeYaw: number;
  /** Direction the board is moving across the snow. */
  travelYaw: number;
  /** Direction the leading end of the board points (the nose, or the tail when riding switch). */
  boardYaw: number;
  /** +1 nose leading, -1 riding switch. */
  forwardSign: number;
  /** Skid angle between board and travel, rad (0 in the air). */
  slip: number;
  /** Signed speed along the toe axis, m/s. */
  lateralSpeed: number;
  speed: number;
  /**
   * World yaw of the frame the three yaws above are expressed in. The headset's room follows the
   * board round, so the turn rate has to be taken in the world; 0 (default) = already world yaws.
   */
  frameYaw?: number;
}

/**
 * The head leads the board: looking about inside a realistic cone is free, looking further than that
 * pulls the board round until the line of travel is back inside the cone. Shared by the mouse look
 * on desktop and the head direction in the headset.
 *
 * Steering on the raw gap alone swings past the gaze and weaves: the edge takes a moment to let go,
 * and a skidding board still drags the travel round after it. So the gap is measured against where
 * the line will be a moment from now (current turn rate, plus the swing still owed to the skid),
 * and while the board is sliding sideways the uphill edge is held until the skid has scrubbed off
 * instead of being flattened into an edge catch.
 */
export class GazeSteer {
  /** Gaze angle beyond the free-look cone that asks for a full carve. */
  fullTurn = 40 * DEG;
  /**
   * Half-angle of the free-look cone around the line of travel: how far the rider can look about
   * without steering (Darius, 2026-12-04: look around only within a realistic angle from the board;
   * looking further drags the board).
   */
  freeLook = 20 * DEG;
  /** Furthest the gaze can get from the line of travel: the cone plus a full-carve pull. */
  get maxLook(): number { return this.freeLook + this.fullTurn; }
  /** Look-ahead on the current turn rate, s (covers the edge release). */
  lead = 0.34;
  /** Share of the skid angle the travel still swings through once the edge lets go. */
  skidCarry = 0.6;
  /** Response rate of the command, 1/s. */
  rate = 7;
  /** Uphill edge held while a skid scrubs off: enough to clear an edge catch, too little to keep turning. */
  guardEdge = 0.075;
  /** Smoothed edge command, -1..1 (+ toe). */
  value = 0;
  private prevTravel: number | null = null;
  private turnRate = 0;

  reset(): void {
    this.value = 0;
    this.prevTravel = null;
    this.turnRate = 0;
  }

  /** Let the command fade (no gaze this frame: free look, airborne, standing). */
  release(dt: number): number {
    this.prevTravel = null;
    this.turnRate = 0;
    this.value *= Math.exp(-this.rate * dt);
    return this.value;
  }

  /** `bodyEdge`: edge the rider is already asking for by leaning, -1..1 (the catch guard counts it in). */
  update(dt: number, f: GazeFrame, bodyEdge = 0): number {
    if (dt <= 0) return this.value;
    const fs = f.forwardSign < 0 ? -1 : 1;
    const travelWorld = f.travelYaw + (f.frameYaw ?? 0);
    if (this.prevTravel !== null && f.speed > 1) {
      const r = wrap(travelWorld - this.prevTravel) / dt;
      this.turnRate += (r - this.turnRate) * Math.min(1, dt * 12);
    } else this.turnRate = 0;
    this.prevTravel = travelWorld;

    // Only a real skid carries the travel on; the few degrees of crab angle in a traverse do not.
    const skid = Math.min(1, Math.max(0, (f.slip - 4 * DEG) / (6 * DEG)));
    const carry = Math.max(-25 * DEG, Math.min(25 * DEG, wrap(f.boardYaw - f.travelYaw))) * this.skidCarry * skid;
    const ahead = Math.max(-30 * DEG, Math.min(30 * DEG, this.turnRate * this.lead + carry));
    // Inside the free-look cone the head just looks around. Only the part of the turn beyond what a
    // neck comfortably does from the board drags the board round after it.
    const gap = wrap(f.gazeYaw - f.travelYaw);
    const now = Math.sign(gap) * Math.max(0, Math.abs(gap) - this.freeLook);
    let error = now - ahead;
    // The look-ahead only ever eases a turn off early; it never asks for a turn the other way.
    if (error * now <= 0) error = 0;
    // Past the cone the command builds at once (the board's own edge bite makes small commands
    // gentle) and rounds off into a full carve.
    const raw = Math.min(1, Math.abs(error) / this.fullTurn);
    let target = -Math.sign(error) * raw * (1.5 - 0.5 * raw * raw) * fs;

    // Sliding sideways, an edge rolled flat or onto the downhill side is an edge catch. Blend toward
    // the uphill edge so the rider can ride the skid out without taking their eyes off the line.
    const risk = Math.min(1, Math.max(0, (f.slip - 10 * DEG) / (10 * DEG))) * Math.min(1, Math.abs(f.lateralSpeed) / 1.2);
    if (risk > 0) {
      const uphill = -Math.sign(f.lateralSpeed) * this.guardEdge;
      const total = bodyEdge + target;
      // Keep a turn that already loads the uphill edge harder than the guard would.
      const safe = total * Math.sign(uphill) >= Math.abs(uphill) ? total : uphill;
      target = safe * risk + total * (1 - risk) - bodyEdge;
    }
    this.value += (target - this.value) * (1 - Math.exp(-(this.rate + risk * 12) * dt));
    return this.value;
  }
}

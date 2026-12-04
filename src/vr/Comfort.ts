import { wrapAngle } from './Stance';

export interface ComfortSettings {
  /** Tunnel-vision vignette during fast turns and big accelerations. */
  vignette: boolean;
  /** Max yaw rate of the player space following the line of travel, rad/s. */
  maxYawRate: number;
  /** Time constant of the yaw follow, seconds. */
  yawSmoothing: number;
}

// No turn vignette: Darius found the mask in fast turns unpleasant and asked for it to go (2026-12-04).
export const DEFAULT_COMFORT: ComfortSettings = { vignette: false, maxYawRate: 1.6, yawSmoothing: 0.35 };

/**
 * Comfort maths, independent of rendering:
 *  - the player space only ever yaws (no pitch or roll: the horizon stays level), following the
 *    line of travel at a capped, smoothed rate; the board can spin underneath without the world
 *    spinning around the rider;
 *  - the head is never moved by the game beyond that (independent head look);
 *  - a vignette strength from yaw rate and acceleration;
 *  - the run-end transition is a fade, never a camera tumble.
 */
export class Comfort {
  yaw = 0;
  yawRate = 0;
  vignette = 0;
  /** 0 = clear, 1 = fully faded out. */
  fade = 0;
  private fading = false;
  private lastSpeed = -1;

  constructor(readonly settings: ComfortSettings = { ...DEFAULT_COMFORT }) {}

  /** Snap the follow yaw (new run). */
  reset(yaw: number): void {
    this.yaw = yaw;
    this.yawRate = 0;
    this.fading = false;
    this.fade = 0;
    this.lastSpeed = -1;
  }

  /** Comfort blink for a view cut: black now, fading back in over 0.4 s (no camera slide). */
  blink(): void {
    this.fade = 1;
  }

  /** Begin the run-end fade (called on bail). */
  endRun(): void {
    this.fading = true;
  }

  /** The fall is over: bring the view back (the result card is read with the mountain around it). */
  resume(): void {
    this.fading = false;
  }

  update(dt: number, travelYaw: number, speed: number): void {
    const s = this.settings;
    const err = wrapAngle(travelYaw - this.yaw);
    const want = err / Math.max(0.05, s.yawSmoothing);
    const rate = Math.max(-s.maxYawRate, Math.min(s.maxYawRate, want));
    this.yawRate = rate;
    this.yaw = wrapAngle(this.yaw + rate * dt);

    const accel = this.lastSpeed < 0 ? 0 : Math.abs(speed - this.lastSpeed) / Math.max(dt, 1e-3);
    this.lastSpeed = speed;
    const target = s.vignette ? Math.min(0.85, Math.max(0, (Math.abs(rate) - 0.35) * 0.6) + Math.max(0, accel - 4) * 0.05) : 0;
    // Close fast, open slowly.
    const k = target > this.vignette ? Math.min(1, dt * 8) : Math.min(1, dt * 2);
    this.vignette += (target - this.vignette) * k;

    this.fade = this.fading ? Math.min(1, this.fade + dt / 0.5) : Math.max(0, this.fade - dt / 0.4);
  }
}

import { hapticPulse } from './AvatarTracking';
import { FEEL, SpinTicks, gripGrain, warnLevel } from '../input/RideHaptics';

/**
 * The snow through the controllers, by the same law as the pad (RideHaptics): a fine grain that grows
 * as the edge digs in and the speed comes up and goes away when the board slips, a tick each half spin,
 * a deep rumble for danger and one hit for a fall. Nothing on a landing.
 * Silent without controllers (hand tracking has no actuator).
 */
export class EdgeHaptics {
  /** Last continuous rumble strength 0..1 (diagnostics, tests). */
  strength = 0;
  /** Spin ticks played so far (diagnostics, tests). */
  ticks = 0;
  private acc = 0;
  private gain = 1;
  private readonly spins = new SpinTicks();

  /** edge: -1..1 command. slip: skid angle, rad. gain: 0 = off, 1 = default. */
  update(dt: number, session: XRSession | null, edge: number, speed: number, slip: number, grounded: boolean, gain: number): void {
    this.gain = gain;
    this.strength = grounded && gain > 0 ? Math.min(1, gain * FEEL.grainVr * gripGrain(edge, speed, slip)) : 0;
    // Overlapping short pulses 30 times a second make one continuous grain.
    this.acc -= dt;
    if (this.acc <= 0 && this.strength > 0.01) {
      hapticPulse(session, this.strength, 50);
      this.acc = 1 / 30;
    }
  }

  /** Every frame: a tiny tick as each half turn of a spin completes. spinAngle: rad since take-off. */
  air(session: XRSession | null, airborne: boolean, spinAngle: number): void {
    if (!this.spins.step(airborne, spinAngle) || this.gain <= 0) return;
    this.ticks++;
    hapticPulse(session, Math.min(1, FEEL.tick * this.gain), FEEL.tickMs);
    this.acc = FEEL.tickMs / 1000; // let the tick stand alone
  }

  /** Danger close by (running snow, rock): deep and soft. strength 0..1. */
  warn(session: XRSession | null, strength: number, seconds: number): void {
    if (this.gain <= 0) return;
    hapticPulse(session, Math.min(1, warnLevel(strength) * this.gain), seconds * 1000);
    this.acc = seconds;
  }

  /** A real fall: the one hard hit. */
  hit(session: XRSession | null): void {
    if (this.gain <= 0) return;
    hapticPulse(session, Math.min(1, FEEL.hitStrong * this.gain), FEEL.hitTime * 1000);
    this.acc = FEEL.hitTime;
  }
}

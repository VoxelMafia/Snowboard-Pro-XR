import { hapticPulse } from './AvatarTracking';

const DEG = Math.PI / 180;

/**
 * The snow through the controllers: a light rumble that grows as the edge digs in and the speed
 * comes up, and short hard ticks when the board starts to slip. Stands in for the pressure under
 * the feet a living room can't give. Silent without controllers (hand tracking has no actuator).
 */
export class EdgeHaptics {
  /** Last continuous rumble strength 0..1 and whether the slip buzz is on (diagnostics, tests). */
  strength = 0;
  slipping = false;
  private acc = 0;
  private tick = 0;

  /** edge: -1..1 command. slip: skid angle, rad. gain: 0 = off, 1 = default. */
  update(dt: number, session: XRSession | null, edge: number, speed: number, slip: number, grounded: boolean, gain: number): void {
    const moving = Math.min(1, Math.max(0, (speed - 1.5) / 12));
    const e = Math.max(0, Math.abs(edge) - 0.1) / 0.9;
    this.strength = grounded && gain > 0 ? Math.min(1, gain * moving * (0.06 + 0.5 * e * Math.sqrt(e)) * (e > 0 ? 1 : 0)) : 0;
    const skid = grounded && gain > 0 ? Math.min(1, Math.max(0, (slip - 12 * DEG) / (15 * DEG))) * Math.min(1, speed / 4) : 0;
    this.slipping = skid > 0;

    // Slip: a tick every 90 ms, clearly apart from the smooth carve rumble.
    this.tick -= dt;
    if (this.slipping && this.tick <= 0) {
      hapticPulse(session, Math.min(1, gain * (0.45 + 0.55 * skid)), 30);
      this.tick = 0.09;
      this.acc = 0.035; // let the tick stand alone
      return;
    }
    // Carve: overlapping short pulses 30 times a second make one continuous rumble.
    this.acc -= dt;
    if (this.acc <= 0 && this.strength > 0.01) {
      hapticPulse(session, this.strength, 50);
      this.acc = 1 / 30;
    }
  }
}

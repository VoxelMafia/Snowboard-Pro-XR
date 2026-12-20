/**
 * The hype meter of the reel mode: how hot the clip is right now, 0..1. Tricks fill it (more for big
 * points and clean landings), speed and air keep it warm, quiet riding cools it, a crash knocks most
 * of it out. Above FIRE_ON it is on fire until it cools below FIRE_OFF (so the flames do not flicker
 * on and off at the edge). Pure numbers: the reel draws it.
 */
export const HYPE = {
  /** Every trick: this, plus points / perPoints up to maxPoints. */
  trick: 0.08, perPoints: 4000, maxPoints: 0.35,
  /** Landing: stomped counts this much, sketchy this much. */
  stomp: 1.2, sketchy: 0.6,
  /** Per second above `fast` m/s (~50 km/h): this for each m/s faster, up to speedMax. */
  fast: 14, perSpeed: 0.004, speedMax: 0.06,
  /** Per second in the air. */
  air: 0.035,
  /** Cooling per second; slower while on fire, so the fire lasts. */
  cool: 0.045, coolFire: 0.025,
  /** A crash keeps this share. */
  crash: 0.3,
  FIRE_ON: 0.85, FIRE_OFF: 0.6,
} as const;

/** The words under the meter, from cold to hot. */
export const HYPE_LEVELS = ['CHILL', 'HYPED', 'HEATING UP', 'ON FIRE'] as const;

export class Hype {
  value = 0;
  fire = false;
  /** Index into HYPE_LEVELS. */
  level = 0;

  trick(points: number, verdict: string): void {
    const land = verdict.startsWith('SKETCHY') ? HYPE.sketchy : verdict.startsWith('STOMP') ? HYPE.stomp : 1;
    this.add((HYPE.trick + Math.min(HYPE.maxPoints, Math.max(0, points) / HYPE.perPoints)) * land);
  }

  crash(): void {
    this.value *= HYPE.crash;
    this.settle();
  }

  update(dt: number, speed: number, inAir: boolean): void {
    let d = -(this.fire ? HYPE.coolFire : HYPE.cool);
    if (speed > HYPE.fast) d += Math.min(HYPE.speedMax, (speed - HYPE.fast) * HYPE.perSpeed);
    if (inAir) d += HYPE.air;
    this.add(d * dt);
  }

  reset(): void { this.value = 0; this.settle(); }

  private add(v: number): void {
    this.value = Math.min(1, Math.max(0, this.value + v));
    this.settle();
  }

  private settle(): void {
    if (this.value >= HYPE.FIRE_ON) this.fire = true;
    else if (this.value < HYPE.FIRE_OFF) this.fire = false;
    this.level = this.fire ? 3 : this.value >= 0.55 ? 2 : this.value >= 0.25 ? 1 : 0;
  }
}

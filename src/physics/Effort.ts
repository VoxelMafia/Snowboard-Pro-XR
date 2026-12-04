import type { RiderInputState } from './Biomechanics';
import type { RiderBody } from './RiderBody';

/**
 * How hard the rider's body is working, for workout and training features to read.
 * In VR the crouch is the rider's real knee bend, so this is real leg work: moving the body up
 * and down (pop, pump, absorb), holding a low stance against the load of a turn, and the rhythm
 * of edge changes. Everything is per kilogram of rider; nothing here feeds back into the ride.
 */
export class Effort {
  /** Leg power right now, W/kg (smoothed over about half a second). */
  power = 0;
  /** Leg work this run, J/kg. */
  work = 0;
  /** Average squat depth over the last ten seconds or so, 0 = standing tall, 1 = fully crouched. */
  squat = 0;
  /** Edge changes per minute over the last twenty seconds or so. */
  turnsPerMinute = 0;
  /** Edge changes this run. */
  turns = 0;
  /** 0..1 overall intensity: 0 = standing still, 1 = flat-out (about 8 W/kg of leg power). */
  intensity = 0;
  /** Seconds ridden this run (hold and falls excluded). */
  time = 0;
  private side = 0;
  private sinceTurn = 0;

  reset(): void {
    this.power = this.work = this.squat = this.turnsPerMinute = this.turns = this.intensity = this.time = 0;
    this.side = this.sinceTurn = 0;
  }

  update(input: RiderInputState, body: RiderBody, g: number, dt: number): void {
    this.time += dt;
    const depth = Math.max(0, Math.min(1, input.compression));
    // Legs carry the load on the board; in the air they only carry themselves through a tuck.
    const load = Math.max(0.3, body.load);
    // Moving the mass (concentric and eccentric both cost), plus the isometric cost of holding a
    // squat: roughly 3 W/kg in a deep one at body weight, more when a turn or a trough loads it.
    const p = load * g * Math.abs(body.legSpeed) + 3 * depth * load;
    this.work += p * dt;
    this.power += (p - this.power) * Math.min(1, dt * 2);
    this.squat += (depth - this.squat) * Math.min(1, dt / 10);
    this.intensity = Math.min(1, this.power / 8);
    // An edge change counts once the hips are clearly over the other edge.
    const s = input.edge > 0.3 ? 1 : input.edge < -0.3 ? -1 : 0;
    this.sinceTurn += dt;
    if (s !== 0 && s !== this.side) {
      if (this.side !== 0) {
        this.turns++;
        this.turnsPerMinute += (60 / Math.max(0.25, this.sinceTurn) - this.turnsPerMinute) * 0.5;
      }
      this.side = s;
      this.sinceTurn = 0;
    } else if (this.sinceTurn > 4) this.turnsPerMinute -= this.turnsPerMinute * Math.min(1, dt / 2); // the rhythm has stopped
  }

  /** Rough energy burned this run in kilocalories for a rider of `massKg` (legs at about 22% efficiency). */
  kcal(massKg: number): number {
    return (this.work * massKg) / 0.22 / 4184;
  }
}

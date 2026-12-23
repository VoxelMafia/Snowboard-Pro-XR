import type * as THREE from 'three';

/** What the weather writes to (the scene's own objects and uniforms, changed in place). */
export interface WeatherTargets {
  sky: { cloud: { value: number }; veil: { value: number }; time: { value: number } };
  fog: THREE.FogExp2;
  sun: THREE.DirectionalLight;
  fill: THREE.HemisphereLight;
  snowfall: { snow: number };
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const BASE_FOG = 0.00085;

/**
 * Dream powder-day weather. Most of the time it is bluebird: a deep dark-blue sky and a few drifting
 * ice crystals. Every few minutes a snow shower rolls through: clouds thicken, the air fills, the
 * snow builds from light to heavy and back in gusts, then it clears again (real mountain showers
 * start and stop suddenly and rarely last more than half an hour; here they are compressed to a few
 * minutes). Around sunset the sky clears so the low sun always reads.
 *
 * The weather is a pure function of the wall clock and the seed, so everyone in a room sees the same
 * sky. It adds no draw calls: it only drives uniforms of the sky dome, snowfall, fog and the lights.
 * Nothing is allocated after construction.
 */
export class Weather {
  /** 0 clear .. 1 overcast. */
  cloud = 0;
  /** 0 a few crystals .. 1 a thick powder dump. */
  snow = 0;
  /** The clear air's haze is multiplied by this (thinner where a whole mountain is to be seen). */
  thin = 1;
  private readonly off: number;
  private readonly free: number;

  constructor(private readonly to: WeatherTargets, seed: number, private hold = -1) {
    this.free = hold;
    this.off = (seed % 997) * 13.7;
  }

  /** A campaign track brings its own weather, the same on every ride, 0..1; -1 gives the sky back. */
  set own(storm: number) { this.hold = storm >= 0 ? storm : this.free; }

  /** How stormy the sky is at a moment: 0 bluebird most of the time, rising to 1 in a shower. */
  storminess(t: number): number {
    const x = t + this.off;
    // Three slow waves with unrelated periods (about 7, 3 and 1.6 minutes): the pattern never repeats.
    const n = 0.5 + 0.30 * Math.sin(x / 67) + 0.14 * Math.sin(x / 29 + 1.3) + 0.06 * Math.sin(x / 15.3 + 4.1);
    return smooth(0.58, 0.86, n);
  }

  /**
   * @param t seconds (wall clock)
   * @param phase time of day 0..1 (DayCycle.phase), or -1 without a day cycle
   * @param sunI the day's sun strength right now, fillI its sky fill (DayCycle), before weather
   */
  update(t: number, phase: number, sunI: number, fillI: number): void {
    let storm = this.hold >= 0 ? this.hold : this.storminess(t);
    // Golden hour to dusk the sky opens up: the sunset light is the show.
    if (phase >= 0 && this.hold < 0) storm *= 1 - 0.85 * smooth(0.38, 0.45, phase) * (1 - smooth(0.58, 0.63, phase));
    this.cloud = smooth(0.0, 0.7, storm);
    // Inside a shower the snow comes in gusts, light to heavy and back, every half minute or so.
    const gust = 0.65 + 0.35 * Math.sin(t / 5.1 + 0.7) * Math.sin(t / 2.3);
    this.snow = 0.08 + 0.92 * smooth(0.25, 1.0, storm) * (this.hold >= 0 ? 1 : gust);
    const to = this.to;
    to.sky.time.value = t;
    to.sky.cloud.value = this.cloud;
    to.sky.veil.value = smooth(0.15, 1.0, this.snow) * 0.85;
    to.snowfall.snow = this.snow;
    // Heavy snow: the far peaks go (visibility drops toward a few hundred metres), the sun goes soft,
    // and the sky fill rises a little so shadows never go dead flat or dark.
    to.fog.density = BASE_FOG * this.thin * (1 + 5 * this.snow * this.snow + 0.6 * this.cloud);
    to.sun.intensity = sunI * (1 - 0.55 * this.cloud);
    to.fill.intensity = fillI * (1 + 0.3 * this.cloud);
  }
}

import { describe, expect, it } from 'vitest';
import { Weather, type WeatherTargets } from '../src/living/Weather';

const targets = (): WeatherTargets => ({
  sky: { cloud: { value: 0 }, veil: { value: 0 }, time: { value: 0 } }, fog: { density: 0 }, sun: { intensity: 0 }, fill: { intensity: 0 }, snowfall: { snow: 0 },
} as unknown as WeatherTargets);

describe('weather on campaign tracks', () => {
  it('is the same on every ride, at every hour and seed, and gives the sky back after', () => {
    const a = new Weather(targets(), 1), b = new Weather(targets(), 77), free = new Weather(targets(), 1);
    a.own = b.own = 0.6;
    for (const t of [0, 100, 777, 5000]) {
      a.update(t, 0.5, 3, 1); b.update(t * 3 + 40, 0.2, 3, 1);
      expect(a.snow).toBe(b.snow);
      expect(a.cloud).toBe(b.cloud);
    }
    a.own = -1;
    for (const t of [0, 100, 777, 5000]) { a.update(t, 0.2, 3, 1); free.update(t, 0.2, 3, 1); expect(a.snow).toBe(free.snow); }
  });
});

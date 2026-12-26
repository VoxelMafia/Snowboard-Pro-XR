import { describe, expect, it } from 'vitest';
import { Bindings } from '../src/physics/Bindings';
import { EventBus, type LandingEvent } from '../src/core/EventBus';
import { TrickTracker } from '../src/training/TrickTracker';

const DT = 1 / 120;
const land = (grade: 'stomp' | 'sketchy'): LandingEvent => ({ grade, rotation: Math.PI, flip: 0, airTime: 1, grabTime: 0, grabKind: '', switchTakeoff: false, switchLanding: false, x: 0, z: 0, time: 1 } as unknown as LandingEvent);

describe('flow is energy', () => {
  it('fills with clean tricks, drops with a sketchy one and is gone after a fall', () => {
    const bus = new EventBus(), tr = new TrickTracker(bus, { project: () => new Float64Array(2) } as never, null);
    expect(tr.energy).toBe(0);
    let n = 0;
    while (tr.energy < 1 && n < 20) { bus.emit('land', land('stomp')); n++; }
    expect(n).toBeGreaterThanOrEqual(3);
    expect(n).toBeLessThanOrEqual(5);
    bus.emit('land', land('sketchy'));
    expect(tr.energy).toBeLessThan(1);
    bus.emit('bail', { reason: 'impact', time: 2 } as never);
    expect(tr.energy).toBe(0);
  });

  it('opens the guitar in the air; the moves of today are there at any time', () => {
    const air = (charged: boolean, guitar: boolean, grab: boolean, nose: boolean): string => {
      const b = new Bindings();
      b.charged = charged;
      let kind = '';
      for (let t = 0; t < 1.2; t += DT) { b.step(3, grab, t, 2.6 - t, DT, nose, guitar); if (b.kind) kind = b.kind; }
      return kind;
    };
    expect(air(true, true, true, false)).toBe('Headliner');
    expect(air(false, true, true, false)).toBe('No-foot');
    for (const charged of [true, false]) { expect(air(charged, false, true, true)).toBe('Superman'); expect(air(charged, false, false, false)).toBe('Board-off'); }
  });

  it('a stunt begun is finished even if the flow is gone', () => {
    const b = new Bindings();
    b.step(3, true, 0.3, 3, DT, false, true);
    b.charged = false;
    for (let i = 0; i < 90; i++) b.step(3, true, 0.3 + i * DT, 3 - i * DT, DT, false, true);
    expect(b.stunt.to).toBe('Headliner');
  });
});

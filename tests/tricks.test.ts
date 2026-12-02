import { describe, expect, it } from 'vitest';
import { EventBus, type LandingEvent } from '../src/core/EventBus';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { TrickTracker } from '../src/training/TrickTracker';

const land = (over: Partial<LandingEvent>): LandingEvent => ({
  grade: 'stomp', impactSpeed: 2, misalignment: 0, rotation: 0, airTime: 0.8, grabTime: 0,
  switchLanding: false, x: 0, z: -50, time: 1, ...over,
});

describe('TrickTracker', () => {
  it('names spins in 180s with direction', () => {
    expect(TrickTracker.spinName(0.2)).toBe('');
    expect(TrickTracker.spinName(Math.PI * 2.05)).toBe('BS 360');
    expect(TrickTracker.spinName(-Math.PI * 0.95)).toBe('FS 180');
  });

  it('scores spin + grab, builds flow on stomps, halves sketchy, records bails', () => {
    const bus = new EventBus();
    const t = new TrickTracker(bus, new SlopeSpline({ seed: 1 }), null);
    bus.emit('land', land({ rotation: Math.PI * 2, grabTime: 0.5 }));
    expect(t.last!.trick).toBe('BS 360 Indy');
    expect(t.last!.verdict).toBe('STOMP');
    const first = t.last!.points;
    expect(t.flow).toBe(1.5);
    bus.emit('land', land({ grade: 'sketchy', rotation: Math.PI * 2, grabTime: 0.5 }));
    expect(t.flow).toBe(1);
    expect(t.last!.points).toBeLessThan(first);
    bus.emit('railLock', { kind: 'box', style: 'fiftyFifty', time: 2 });
    bus.emit('railExit', { kind: 'box', style: 'fiftyFifty', distance: 8, time: 3 });
    bus.emit('land', land({ airTime: 0.3 }));
    expect(t.last!.trick).toBe('50-50 box');
    bus.emit('bail', { reason: 'railBalance', time: 5 });
    expect(t.last!.verdict).toBe('BAIL');
    expect(t.bailText).toBe('Fell off the rail');
    expect(t.tricks).toBe(3);
  });
});

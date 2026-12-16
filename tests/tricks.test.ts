import { describe, expect, it } from 'vitest';
import { EventBus, type LandingEvent } from '../src/core/EventBus';
import { SlopeSpline } from '../src/terrain/SlopeSpline';
import { TrickTracker } from '../src/training/TrickTracker';

const land = (over: Partial<LandingEvent>): LandingEvent => ({
  grade: 'stomp', impactSpeed: 2, misalignment: 0, rotation: 0, airTime: 0.8, grabTime: 0,
  switchLanding: false, switchTakeoff: false, flip: 0, grabKind: '', grabTweak: 0, x: 0, z: -50, time: 1, ...over,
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

  it('names flips, corks, rodeos and mistys', () => {
    const P = Math.PI;
    expect(TrickTracker.rotationName(0, 2 * P)).toBe('Backflip');
    expect(TrickTracker.rotationName(0, -2 * P)).toBe('Frontflip');
    expect(TrickTracker.rotationName(0, 4 * P)).toBe('Double backflip');
    expect(TrickTracker.rotationName(4 * P, 2 * P)).toBe('BS Cork 720');
    expect(TrickTracker.rotationName(-3 * P, 2 * P)).toBe('FS Rodeo 540');
    expect(TrickTracker.rotationName(3 * P, -2 * P)).toBe('BS Misty 540');
    expect(TrickTracker.rotationName(6 * P, 4 * P)).toBe('BS Double Cork 1080');
  });

  it('chains tricks into a combo that banks with a multiplier, and a bail loses it', () => {
    const bus = new EventBus();
    const t = new TrickTracker(bus, new SlopeSpline({ seed: 1 }), null);
    bus.emit('land', land({ switchTakeoff: true, flip: -2 * Math.PI, /* against the trailing nose */ grabTime: 0.6, grabKind: 'Method', grabTweak: 0.9 }));
    expect(t.last!.trick).toBe('Switch Backflip Tweaked Method');
    bus.emit('land', land({ time: 2 }));
    expect(t.combo).toBe(2);
    expect(t.last!.verdict).toContain('x2 COMBO');
    expect(t.score).toBe(0);
    const pending = t.comboPoints;
    t.update(3.1, false);
    expect(t.score).toBe(pending * 2);
    bus.emit('land', land({ time: 9 }));
    bus.emit('bail', { reason: 'overFlipped', time: 10 });
    expect(t.score).toBe(pending * 2);
    expect(t.bailText).toBe('Landed on your head');
  });
});

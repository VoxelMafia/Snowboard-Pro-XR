import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PeerNetwork } from '../src/net/PeerNetwork';
import { Room } from '../src/net/Room';

/** What the matching server does with each call in turn; after the last one it answers. */
const calls: ('answers' | 'silent' | 'refused' | 'taken')[] = [];
const made: { id: string; destroyed: boolean }[] = [];

vi.mock('peerjs', () => ({
  Peer: class {
    destroyed = false;
    private readonly on_ = new Map<string, (e?: unknown) => void>();
    constructor(readonly id: string) {
      made.push(this);
      const how = calls.shift();
      if (how === 'silent') return;
      setTimeout(() => {
        if (this.destroyed) return;
        if (how === 'refused' || how === 'taken') this.on_.get('error')?.({ type: how === 'taken' ? 'unavailable-id' : 'network' }); else this.on_.get('open')?.();
      }, 200);
    }
    on(e: string, f: () => void): void { this.on_.set(e, f); }
    once(e: string, f: () => void): void { this.on_.set(e, f); }
    off(e: string): void { this.on_.delete(e); }
    destroy(): void { this.destroyed = true; }
  },
}));

describe('the way to the matching server', () => {
  beforeEach(() => { vi.useFakeTimers(); calls.length = made.length = 0; });
  afterEach(() => { vi.useRealTimers(); });
  const host = async (ms: number): Promise<Room> => {
    const r = new Room(new PeerNetwork(), 1337, () => Date.now());
    void r.create();
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(ms);
    return r;
  };

  it('opens a room at once when it answers', async () => {
    const r = await host(1000);
    expect(r.state).toBe('in');
    expect(made.length).toBe(2); // the rider and the room's door
    r.leave();
  });

  it('knows at once that there is no connection', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const r = await host(10);
    expect([r.state, r.problem, made.length]).toEqual(['off', 'offline', 0]);
    vi.unstubAllGlobals();
  });

  it('calls again when a call gets lost or is refused, and leaves no dead call behind', async () => {
    calls.push('silent', 'refused');
    const r = await host(8000);
    expect(r.state).toBe('in');
    expect(made.map((p) => p.destroyed)).toEqual([true, true, false, false]);
    r.leave();
  });

  it('does not press for an address that is taken: the room gets another code', async () => {
    calls.push('answers', 'taken');
    const r = await host(1500);
    expect(r.state).toBe('in');
    expect(made.length).toBe(3);
    expect(made[2]!.id).not.toBe(made[1]!.id);
    r.leave();
  });

  it('says so when nothing gets through', async () => {
    calls.push('silent', 'silent', 'silent');
    const r = await host(23000);
    expect(r.state).toBe('off');
    expect(r.problem).toBe('offline');
    expect(made.every((p) => p.destroyed)).toBe(true);
  });
});

import type { DataConnection, Peer } from 'peerjs';
import { NetworkError, type Network, type Station, type Wire } from './Network';

/** Longest wait for the matching server, ms, try by try. It normally answers within a second: one that is silent has lost the call, and a new one gets through. */
const OPEN_TIMES = [4000, 6000, 10000];
/** Breath between two tries, ms: a refused call comes back at once. */
const AGAIN = 600;
/** Longest wait for a direct line to another player, ms. */
const CONNECT_TIME = 15000;
/** A line holding more than this is behind: the next position would only arrive late. */
const BACKED_UP = 4096;

/**
 * Players connected browser to browser with PeerJS. Its free public server only introduces them to
 * each other; the ride itself goes straight from one to the other (through PeerJS's public relay
 * where a router allows nothing else). Loaded when a room is first used, so riding alone contacts nobody.
 */
export class PeerNetwork implements Network {
  async open(address?: string): Promise<Station> {
    if (navigator.onLine === false) throw new NetworkError('offline'); // (known at once: nothing to wait for)
    const { Peer } = await import('peerjs').catch(() => { throw new NetworkError('offline'); });
    for (let i = 0; ; i++) {
      try { return await this.call(Peer, address ?? `sbxr-${crypto.randomUUID()}`, OPEN_TIMES[i]!); } catch (e) {
        // (an address somebody else has stays theirs: only a call that got no answer is worth another)
        if ((e as NetworkError).problem === 'taken' || i === OPEN_TIMES.length - 1) throw e;
        await new Promise((r) => setTimeout(r, AGAIN));
      }
    }
  }

  private call(make: typeof Peer, id: string, wait: number): Promise<Station> {
    const peer = new make(id, { debug: 0 });
    return new Promise((resolve, reject) => {
      const fail = (why: 'taken' | 'offline'): void => { clearTimeout(timer); peer.destroy(); reject(new NetworkError(why)); };
      const timer = setTimeout(() => fail('offline'), wait);
      const early = (e: { type: string }): void => fail(e.type === 'unavailable-id' ? 'taken' : 'offline');
      peer.once('error', early);
      peer.once('open', () => { clearTimeout(timer); peer.off('error', early); resolve(new PeerStation(peer, id)); });
    });
  }
}

class PeerStation implements Station {
  onWire: Station['onWire'] = null;
  onLost: Station['onLost'] = null;
  private closed = false;
  private retry = 2000;
  /** Connections being made, by address. */
  private readonly waiting = new Map<string, (why: 'missing') => void>();

  constructor(private readonly peer: Peer, readonly address: string) {
    peer.on('connection', (c) => c.on('open', () => { if (!this.closed) this.onWire?.(new PeerWire(c), String(c.metadata ?? '')); }));
    peer.on('open', () => { this.retry = 2000; });
    // The matching server is only needed to let others in: rides go on without it while it is tried again.
    peer.on('disconnected', () => {
      if (this.closed) return;
      setTimeout(() => { if (!this.closed && !peer.destroyed && peer.disconnected) peer.reconnect(); }, this.retry);
      this.retry = Math.min(30000, this.retry * 2);
    });
    peer.on('error', (e) => {
      if (e.type === 'peer-unavailable') {
        for (const [to, drop] of this.waiting) if (e.message.includes(to)) drop('missing');
      }
    });
    peer.on('close', () => { if (!this.closed) { this.closed = true; this.onLost?.(); } });
  }

  connect(address: string, hello: string): Promise<Wire> {
    return new Promise((resolve, reject) => {
      const c = this.peer.connect(address, { serialization: 'raw', reliable: false, metadata: hello }) as DataConnection | undefined;
      if (!c) { reject(new NetworkError('offline')); return; }
      const end = (why?: 'missing' | 'blocked'): void => {
        clearTimeout(timer);
        this.waiting.delete(address);
        c.off('close', blocked);
        c.off('error', blocked);
        if (!why) { resolve(new PeerWire(c)); return; }
        c.on('error', () => undefined);
        c.close();
        reject(new NetworkError(why));
      };
      const blocked = (): void => end('blocked');
      const timer = setTimeout(blocked, CONNECT_TIME);
      this.waiting.set(address, end);
      c.once('open', () => end());
      c.on('close', blocked);
      c.on('error', blocked);
    });
  }

  close(): void {
    this.closed = true;
    this.peer.destroy();
  }
}

class PeerWire implements Wire {
  onMessage: Wire['onMessage'] = null;
  onClose: Wire['onClose'] = null;
  readonly peer: string;
  private closed = false;

  constructor(private readonly c: DataConnection) {
    this.peer = c.peer;
    c.on('data', (d) => { if (typeof d === 'string' || d instanceof ArrayBuffer) this.onMessage?.(d); });
    c.on('close', () => this.ended());
    c.on('error', () => this.ended());
  }

  send(data: string | Uint8Array<ArrayBuffer>, late = true): void {
    const ch = this.c.dataChannel;
    if (this.closed || ch?.readyState !== 'open' || (!late && ch.bufferedAmount > BACKED_UP)) return;
    try { if (typeof data === 'string') ch.send(data); else ch.send(data); } catch { /* closing under us: onClose follows */ }
  }

  close(): void {
    this.closed = true;
    this.c.close();
  }

  private ended(): void {
    if (this.closed) return;
    this.closed = true;
    this.c.close();
    this.onClose?.();
  }
}

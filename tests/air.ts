import { NetworkError, type Network, type Station, type Wire } from '../src/net/Network';

/** Players in one process: messages arrive a moment later, as over a real line. */
export class Air implements Network {
  readonly stations = new Map<string, AirStation>();
  private n = 0;
  async open(address = `rider-${this.n++}`): Promise<Station> {
    await Promise.resolve();
    if (this.stations.has(address)) throw new NetworkError('taken');
    const s = new AirStation(this, address);
    this.stations.set(address, s);
    return s;
  }
}
class AirStation implements Station {
  onWire: Station['onWire'] = null;
  onLost: Station['onLost'] = null;
  readonly wires: AirWire[] = [];
  constructor(private readonly air: Air, readonly address: string) {}
  async connect(address: string, hello: string): Promise<Wire> {
    await Promise.resolve();
    const to = this.air.stations.get(address);
    if (!to) throw new NetworkError('missing');
    const a = new AirWire(address), b = new AirWire(this.address);
    a.other = b; b.other = a;
    this.wires.push(a); to.wires.push(b);
    to.onWire?.(b, hello);
    return a;
  }
  close(): void { this.air.stations.delete(this.address); for (const w of this.wires) w.close(); }
}
class AirWire implements Wire {
  onMessage: Wire['onMessage'] = null;
  onClose: Wire['onClose'] = null;
  other!: AirWire;
  private closed = false;
  constructor(readonly peer: string) {}
  send(d: string | Uint8Array<ArrayBuffer>): void {
    if (this.closed) return;
    const m = typeof d === 'string' ? d : d.slice().buffer;
    setTimeout(() => this.other.onMessage?.(m), 5);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    const o = this.other;
    setTimeout(() => { if (!o.closed) { o.closed = true; o.onClose?.(); } }, 5);
  }
}

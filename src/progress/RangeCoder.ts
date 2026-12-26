/**
 * Whole numbers as a stream of bytes, each costing about as little as it is surprising (an adaptive binary range
 * coder, as in LZMA). Every kind of number has a context (`Odds`) that learns while it is written and, step for step
 * the same, while it is read. Reading never fails: past the end there are only zeros, so whoever reads a stream from
 * outside checks it before (a checksum) and keeps what it says within bounds.
 */
const BITS = 12, ONE = 1 << BITS, TOP = 2 ** 24, FULL = 2 ** 32;
/** Longest number told apart, in bits. */
const LONG = 24;

/** What is known about one kind of number: chances of a zero, of its sign, of its length and of its second bit. */
export class Odds {
  readonly p = new Uint16Array(3 + 2 * LONG).fill(ONE / 2);
  readonly seen = new Uint8Array(3 + 2 * LONG);
  /** Sign of the last one: a turn goes on the way it went. */
  last = 0;
}

abstract class Coder {
  protected range = FULL - 1;
  /** One bit with its own chance; null: a coin toss. Written and read by the same steps. */
  protected abstract bit(b: number, odds: Odds | null, at: number): number;

  protected learn(o: Odds, at: number, b: number): void {
    // (quick at first, then ever steadier)
    const n = o.seen[at]!, rate = 1.6 + n;
    if (n < 28) o.seen[at] = n + 1;
    const p = o.p[at]! + ((b ? 0 : ONE) - o.p[at]!) / rate;
    o.p[at] = Math.max(48, Math.min(ONE - 48, Math.round(p)));
  }

  /** The number v (when reading, v is ignored): returns it. */
  protected number(v: number, o: Odds): number {
    if (!this.bit(v === 0 ? 0 : 1, o, 0)) return 0;
    const way = o.last > 0 ? 1 : 2, neg = this.bit(v < 0 ? 1 : 0, o, way), m = Math.abs(v);
    o.last = neg ? -1 : 1;
    const long = 31 - Math.clz32(m);
    let k = 0;
    while (k < LONG - 1 && this.bit(k < long ? 1 : 0, o, 3 + k)) k++;
    let x = 1;
    for (let i = k - 1; i >= 0; i--) x = x * 2 + this.bit((m >>> i) & 1, i === k - 1 ? o : null, 3 + LONG + k);
    return neg ? -x : x;
  }
}

export class RangeWriter extends Coder {
  private low = 0;
  private cache = -1;
  private held = 0;
  private readonly out: number[] = [];

  write(v: number, o: Odds): void { this.number(v, o); }

  protected bit(b: number, o: Odds | null, at: number): number {
    const bound = (this.range >>> BITS) * (o ? o.p[at]! : ONE / 2);
    if (b) { this.low += bound; this.range -= bound; } else this.range = bound;
    if (o) this.learn(o, at, b);
    while (this.range < TOP) { this.range *= 256; this.shift(); }
    return b;
  }

  private shift(): void {
    const carry = this.low >= FULL ? 1 : 0;
    if (this.low < 0xff000000 || carry) {
      if (this.cache >= 0) this.out.push((this.cache + carry) & 255);
      for (; this.held > 0; this.held--) this.out.push((255 + carry) & 255);
      this.cache = Math.floor(this.low / TOP) & 255;
    } else this.held++;
    this.low = (this.low % TOP) * 256;
  }

  /** All that was written. (Zeros at the end say nothing: the reader finds zeros there anyway.) */
  done(): Uint8Array {
    for (let i = 0; i < 5; i++) this.shift();
    while (this.out[this.out.length - 1] === 0) this.out.pop();
    return Uint8Array.from(this.out);
  }
}

export class RangeReader extends Coder {
  private code = 0;

  constructor(private readonly from: Uint8Array, private at = 0) {
    super();
    for (let i = 0; i < 4; i++) this.code = this.code * 256 + this.next();
  }

  read(o: Odds): number { return this.number(0, o); }

  protected bit(_: number, o: Odds | null, at: number): number {
    const bound = (this.range >>> BITS) * (o ? o.p[at]! : ONE / 2), b = this.code >= bound ? 1 : 0;
    if (b) { this.code -= bound; this.range -= bound; } else this.range = bound;
    if (o) this.learn(o, at, b);
    while (this.range < TOP) { this.range *= 256; this.code = this.code * 256 + this.next(); }
    return b;
  }

  private next(): number { return this.at < this.from.length ? this.from[this.at++]! : 0; }
}

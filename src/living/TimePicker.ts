/** The hours a rider can pick at the start, in the order they come round. */
export const START_HOURS: readonly { at: number; name: string }[] = [
  { at: 0.0, name: 'Morning' },
  { at: 0.16, name: 'Midday' },
  { at: 0.32, name: 'Golden hour' },
  { at: 0.4, name: 'Sundown' },
  { at: 0.72, name: 'Night' },
  { at: 0.925, name: 'Dawn' },
];
/** Every run starts at sundown unless the rider picks another hour (Darius 2026-12-21). */
export const SUNDOWN = 3;
/** First byte of the room message that carries the host's start hour (snowballs use 2 and 3). */
export const TIME_KIND = 9;

/**
 * Picking the time of day before the drop. Each press steps to the next hour; the light runs forward
 * through the day to it over a second or two (never backwards). In a room only the host picks, and
 * the hour is sent to everyone. Nothing is allocated after construction.
 */
export class TimePicker {
  /** Index into START_HOURS of the hour picked. */
  pick = SUNDOWN;
  /** Where the day starts now, 0..1 (eases toward the hour picked). */
  start = START_HOURS[SUNDOWN]!.at;
  /** A track of the campaign has its own hour, 0..1 (-1: the hour picked). */
  own = -1;
  private readonly bytes = new Uint8Array(new ArrayBuffer(2));

  get name(): string { return START_HOURS[this.pick]!.name; }

  next(): void { this.step(1); }

  /** So many hours on, or back. */
  step(by: number): void { this.pick = (this.pick + by + START_HOURS.length) % START_HOURS.length; }

  set(index: number): void { if (index >= 0 && index < START_HOURS.length) this.pick = index; }

  /** Ease the start forward round the clock toward the hour picked. */
  update(dt: number): void {
    const target = this.own >= 0 ? this.own : START_HOURS[this.pick]!.at;
    let gap = target - this.start;
    if (gap < 0) gap += 1;
    if (gap < 1e-4 || gap > 0.9999) { this.start = target; return; }
    // Fast through the long gaps, soft into the hour: about 1.5 s whatever the distance.
    this.start += Math.min(gap, Math.max(gap * dt * 2.5, 0.0015));
    if (this.start >= 1) this.start -= 1;
  }

  /** The room message: kind, hour. */
  message(): Uint8Array<ArrayBuffer> {
    this.bytes[0] = TIME_KIND;
    this.bytes[1] = this.pick;
    return this.bytes;
  }

  /** A message from the host: true if it was one. */
  hear(d: DataView): boolean {
    if (d.byteLength < 2 || d.getUint8(0) !== TIME_KIND) return false;
    this.set(d.getUint8(1));
    return true;
  }
}

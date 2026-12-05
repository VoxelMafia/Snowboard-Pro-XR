import type { BodyInput } from './BodyInput';

/**
 * Ride recorder: every headset frame of a VR run, what the body did (head, hands), what the board
 * was doing (line of travel, skid, speed, air) and what the steering made of it. Kept in memory
 * for the last few minutes and saved as one small file, so the steering can be replayed offline
 * against the rider's real movement and tuned on it instead of on guesses.
 *
 * File: one line of JSON (stance, tuning, field names, frame count), a newline, then the frames
 * as little-endian float32, FIELDS.length values each.
 */
export const RIDE_FIELDS = [
  't', 'dt',
  'hx', 'hy', 'hz', 'hfx', 'hfz', 'hux', 'huz',
  'lx', 'ly', 'lz', 'rx', 'ry', 'rz', // hands (NaN = not tracked)
  'travelYaw', 'boardYaw', 'frameYaw', 'forwardSign', 'slip', 'lateralSpeed', 'speed', 'grounded',
  'edge', 'lean', 'gaze', 'shoulder', 'open', 'foreAft', 'compression', 'pop', 'run',
] as const;
const N = RIDE_FIELDS.length;

export interface RideFrameState {
  travelYaw: number; boardYaw: number; frameYaw: number; forwardSign: number; slip: number; lateralSpeed: number; speed: number; grounded: boolean;
}

export class RideRecorder {
  /** Seconds kept (older frames are overwritten). */
  readonly seconds: number;
  private readonly data: Float32Array;
  private readonly cap: number;
  private head = 0;
  private count = 0;
  private t = 0;
  /** Counts up with every new run, so runs can be told apart in one file. */
  run = 0;
  private button: HTMLButtonElement | null = null;

  constructor(seconds = 240, rate = 90) {
    this.seconds = seconds;
    this.cap = Math.ceil(seconds * rate);
    this.data = new Float32Array(this.cap * N);
  }

  get frames(): number { return this.count; }
  get duration(): number { return this.count === 0 ? 0 : this.t - this.at(0, 0); }

  private at(i: number, field: number): number {
    const start = (this.head - this.count + this.cap) % this.cap;
    return this.data[((start + i) % this.cap) * N + field]!;
  }

  /** Call once per headset frame while riding, after BodyInput.onFrame. */
  push(dt: number, input: BodyInput, s: RideFrameState): void {
    this.t += dt;
    const b = input.body, h = b.head, o = this.head * N, d = this.data;
    let k = o;
    d[k++] = this.t; d[k++] = dt;
    d[k++] = h.x; d[k++] = h.y; d[k++] = h.z; d[k++] = h.fx; d[k++] = h.fz; d[k++] = h.ux ?? 0; d[k++] = h.uz ?? 0;
    d[k++] = b.left ? b.left.x : NaN; d[k++] = b.left ? b.left.y : NaN; d[k++] = b.left ? b.left.z : NaN;
    d[k++] = b.right ? b.right.x : NaN; d[k++] = b.right ? b.right.y : NaN; d[k++] = b.right ? b.right.z : NaN;
    d[k++] = s.travelYaw; d[k++] = s.boardYaw; d[k++] = s.frameYaw; d[k++] = s.forwardSign; d[k++] = s.slip; d[k++] = s.lateralSpeed; d[k++] = s.speed; d[k++] = s.grounded ? 1 : 0;
    d[k++] = input.latest.edge; d[k++] = input.leanAmount; d[k++] = input.headSteerAmount; d[k++] = input.shoulder; d[k++] = input.open;
    d[k++] = input.latest.foreAft; d[k++] = input.latest.compression; d[k++] = input.latest.pop; d[k++] = this.run;
    this.head = (this.head + 1) % this.cap;
    if (this.count < this.cap) this.count++;
    if (this.button && (this.count & 63) === 0) this.label();
  }

  /** The recording as a file body. */
  encode(input: BodyInput, note = ''): Uint8Array {
    const header = JSON.stringify({
      format: 'sbxr-ride', version: 1, fields: RIDE_FIELDS, frames: this.count, note,
      stance: input.stance, seated: input.seated, useHips: input.useHips, tune: input.tune.v,
      lean: { neutral: input.lean.neutral, rangeToe: input.lean.rangeToe, rangeHeel: input.lean.rangeHeel },
      lookNeutral: Number.isNaN(input.lookNeutral) ? null : input.lookNeutral,
    }) + '\n';
    const head = new TextEncoder().encode(header);
    const out = new Uint8Array(head.length + this.count * N * 4);
    out.set(head, 0);
    const view = new DataView(out.buffer, head.length);
    for (let i = 0; i < this.count; i++) for (let f = 0; f < N; f++) view.setFloat32((i * N + f) * 4, this.at(i, f), true);
    return out;
  }

  clear(): void {
    this.head = this.count = 0;
    this.label();
  }

  /**
   * A "Save ride" button on the page (shown after leaving VR, when there is something to save):
   * downloads the recording so it can be uploaded to the project chat. With `uploadUrl` set
   * (?ridelog=https://...) the file is also POSTed there when a session ends.
   */
  attach(input: BodyInput): void {
    if (typeof document === 'undefined' || !document.body || this.button) return;
    const b = document.createElement('button');
    Object.assign(b.style, {
      position: 'fixed', top: '16px', left: '50%', transform: 'translateX(-50%)', zIndex: '20', display: 'none',
      padding: '10px 18px', font: '600 15px system-ui, sans-serif', borderRadius: '20px', cursor: 'pointer',
      color: '#062a33', background: '#ffd76a', border: 'none',
    });
    b.onclick = () => {
      const blob = new Blob([this.encode(input) as BlobPart], { type: 'application/octet-stream' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `ride-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.sbxr`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    };
    document.body.appendChild(b);
    this.button = b;
  }

  /** Session over: show the save button and send whatever has not been sent yet. */
  sessionEnded(input: BodyInput): void {
    this.label(true);
    this.send(input);
  }

  /** 'off' no address given, 'sent', 'failed', or 'sending' (diagnostics). */
  uploadState: 'off' | 'sending' | 'sent' | 'failed' = uploadUrl() ? 'sending' : 'off';

  /**
   * Send the frames recorded since the last send to the receiver (?ridelog=https://..., see
   * tools/ride-receiver.mjs), then start afresh. Called after every run and when the session ends.
   */
  send(input: BodyInput, note = ''): void {
    const url = uploadUrl();
    if (!url || this.count < 90 || typeof fetch === 'undefined') return;
    const body = this.encode(input, note);
    this.head = this.count = 0;
    this.uploadState = 'sending';
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: body as BodyInit })
      .then((r) => { this.uploadState = r.ok ? 'sent' : 'failed'; }, () => { this.uploadState = 'failed'; });
  }

  /** Number of times live values from the PC changed something (diagnostics). */
  remoteChanges = 0;
  private pollIn = 1;
  private polling = false;

  /**
   * Live tuning: every two seconds ask the receiver for the current values (rides/tune.json on the
   * PC) and apply them at once, so the steering can be adjusted from outside while the rider rides.
   */
  poll(dt: number, input: BodyInput): void {
    this.pollIn -= dt;
    if (this.pollIn > 0 || this.polling || typeof fetch === 'undefined') return;
    this.pollIn = 2;
    const url = uploadUrl();
    if (!url) return;
    this.polling = true;
    fetch(`${url.replace(/\/$/, '')}/tune`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((o) => { if (o && typeof o === 'object') this.remoteChanges += input.tune.applyRemote(o as Record<string, unknown>); })
      .catch(() => undefined)
      .finally(() => { this.polling = false; });
  }

  private label(show = false): void {
    const b = this.button;
    if (!b) return;
    if (show) b.style.display = this.count > 0 ? 'block' : 'none';
    b.textContent = `Save ride (${Math.round(this.duration)} s)`;
  }
}

function uploadUrl(): string | null {
  if (typeof location === 'undefined') return null;
  // Given once in the address, remembered on this device (?ridelog=off forgets it).
  let u = new URLSearchParams(location.search).get('ridelog');
  try {
    if (u === 'off') localStorage.removeItem('sbxr.ridelog');
    else if (u) localStorage.setItem('sbxr.ridelog', u);
    else u = localStorage.getItem('sbxr.ridelog');
  } catch { /* no storage: the address only lasts for this page */ }
  return u && u.startsWith('https://') ? u : null;
}

/** Read a ride file back (offline replay and tuning). */
export function decodeRide(bytes: Uint8Array): { header: Record<string, unknown> & { fields: string[]; frames: number }; frames: Float32Array; width: number } {
  const nl = bytes.indexOf(10);
  if (nl < 0) throw new Error('not a ride file');
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(0, nl))) as Record<string, unknown> & { fields: string[]; frames: number };
  const width = header.fields.length;
  const frames = new Float32Array(header.frames * width);
  const view = new DataView(bytes.buffer, bytes.byteOffset + nl + 1);
  for (let i = 0; i < frames.length; i++) frames[i] = view.getFloat32(i * 4, true);
  return { header, frames, width };
}

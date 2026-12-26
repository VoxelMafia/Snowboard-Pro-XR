/** A live internet radio station: the listener's own browser connects straight to the station's public stream. */
export interface Station {
  readonly id: string;
  readonly name: string;
  readonly url: string;
}

/** The station's own site, linked from the menu as the credit. */
export const STATION_HOME = 'https://nightride.fm/';
const stream = (id: string): string => `https://stream.nightride.fm/${id}.mp3`;
export const FLUX_HOME = 'https://www.fluxfm.de/';
const flux = (slug: string): string => `https://channels.fluxfm.de/${slug}/externalembedflxhp/stream.mp3`;
/** Nightride FM's channels (mp3 plays in every browser incl. the Quest's; checked 2026-12-18). */
export const STATIONS: readonly Station[] = [
  { id: 'nightride', name: 'Nightride FM', url: stream('nightride') },
  { id: 'chillsynth', name: 'Chillsynth FM', url: stream('chillsynth') },
  { id: 'datawave', name: 'Datawave FM', url: stream('datawave') },
  { id: 'spacesynth', name: 'Spacesynth FM', url: stream('spacesynth') },
  { id: 'darksynth', name: 'Darksynth', url: stream('darksynth') },
  { id: 'horrorsynth', name: 'Horrorsynth', url: stream('horrorsynth') },
  { id: 'ebsm', name: 'EBSM', url: stream('ebsm') },
  // FluxFM offers these streams for external players (fluxfm.de/empfang, fluxfm.de/flux-musik-streams; checked 2026-12-20).
  { id: 'flux-chillhop', name: 'FluxFM Chillhop (lofi)', url: flux('chillhop') },
  { id: 'flux-hiphop', name: 'FluxFM HipHop Classics', url: flux('boom-fm-classics') },
];

export function stationIndex(id: string): number {
  for (let i = 0; i < STATIONS.length; i++) if (STATIONS[i]!.id === id) return i;
  return -1;
}
export const isStation = (id: unknown): id is string => typeof id === 'string' && stationIndex(id) >= 0;
/** The station `by` places further round the dial. */
export function stationAfter(id: string, by: number): string {
  const n = STATIONS.length, i = Math.max(0, stationIndex(id));
  return STATIONS[(((i + by) % n) + n) % n]!.id;
}

/** The part of an <audio> element the radio uses (a fake one in tests). */
export interface RadioAudio {
  src: string;
  volume: number;
  muted: boolean;
  preload: string;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, listener: () => void): void;
}

/** offline: the device has no connection; it plays on by itself when there is one again. */
export type RadioState = 'off' | 'waiting' | 'connecting' | 'on' | 'retry' | 'offline';
const RETRY_FIRST = 2000, RETRY_MAX = 30000;

/**
 * Synthwave radio: one plain <audio> element on a live stream, beside the game's own sound engine and
 * not routed through it (so no cross-origin rules apply and the ride sounds stay as they are).
 * Everything here is driven by events; nothing runs per frame and nothing is allocated while riding.
 * Browsers start sound only from a click, key or touch: until then the radio is 'waiting'.
 */
export class Radio {
  private audio: RadioAudio | null = null;
  private on = false;
  private station = STATIONS[0]!;
  private _volume = 0.6;
  private _muted = false;
  private _state: RadioState = 'off';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private wait = RETRY_FIRST;
  /** Counts the starts, so an answer to an old one is ignored. */
  private turn = 0;
  private readonly again = (): void => { this.timer = null; if (this.on) this.start(); };

  constructor(private readonly make: () => RadioAudio = () => new Audio() as unknown as RadioAudio) {
    if (typeof window === 'undefined') return;
    const gesture = (): void => { if (this._state === 'waiting') this.start(); };
    window.addEventListener('pointerdown', gesture, { passive: true });
    window.addEventListener('keydown', gesture);
    window.addEventListener('online', () => { if (this._state === 'retry' || this._state === 'offline') { this.wait = RETRY_FIRST; this.start(); } });
  }

  get state(): RadioState { return this._state; }
  get playing(): Station | null { return this.on ? this.station : null; }

  get volume(): number { return this._volume; }
  set volume(v: number) {
    this._volume = v < 0 ? 0 : v > 1 ? 1 : v;
    if (this.audio) this.audio.volume = this._volume;
  }

  get muted(): boolean { return this._muted; }
  set muted(m: boolean) {
    this._muted = m;
    if (this.audio) this.audio.muted = m;
  }

  /** The player's choice: on or off, and which station. Does nothing when nothing changes. */
  tune(on: boolean, id: string): void {
    const station = STATIONS[Math.max(0, stationIndex(id))]!;
    if (on === this.on && station === this.station) return;
    this.on = on;
    this.station = station;
    this.wait = RETRY_FIRST;
    if (on) this.start(); else this.stop();
  }

  /** From a click, key or headset entry: start what the browser held back. */
  wake(): void {
    if (this._state === 'waiting') this.start();
  }

  private element(): RadioAudio {
    if (this.audio) return this.audio;
    const a = this.audio = this.make();
    a.preload = 'none';
    a.volume = this._volume;
    a.muted = this._muted;
    a.addEventListener('playing', () => { if (this.on) { this._state = 'on'; this.wait = RETRY_FIRST; } });
    // A live stream ends or errors only when the line drops: call again, slower each time.
    const lost = (): void => { if (this.on && this._state !== 'waiting') this.retry(); };
    a.addEventListener('error', lost);
    a.addEventListener('ended', lost);
    return a;
  }

  private start(): void {
    const a = this.element(), turn = ++this.turn;
    this.clear();
    if (navigator.onLine === false) { this._state = 'offline'; return; }
    this._state = 'connecting';
    a.src = this.station.url;
    a.play().catch((e: unknown) => {
      if (turn !== this.turn || !this.on) return;
      // NotAllowedError: no click yet. AbortError: another station was picked meanwhile. Else the line.
      const name = (e as { name?: string } | null)?.name;
      if (name === 'NotAllowedError') this._state = 'waiting'; else if (name !== 'AbortError') this.retry();
    });
  }

  private stop(): void {
    this.turn++;
    this.clear();
    this._state = 'off';
    const a = this.audio;
    if (!a) return;
    a.pause();
    // Without this the browser keeps downloading the live stream.
    a.removeAttribute('src');
    a.load();
  }

  private retry(): void {
    if (this.timer !== null) return;
    if (navigator.onLine === false) { this._state = 'offline'; return; }
    this._state = 'retry';
    this.timer = setTimeout(this.again, this.wait);
    this.wait = Math.min(RETRY_MAX, this.wait * 2);
  }

  private clear(): void {
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; }
  }
}

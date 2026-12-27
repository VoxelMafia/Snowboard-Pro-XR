import type { FlagStore } from '../flow/DreamPolicy';
import type { WorldSource, WorldRow } from '../menu/TrackMenu';
import type { LineOfDay } from './LineOfDay';
import { shown, timed } from './ScoreBook';
import type { TrackDef } from './TrackBuilder';
import { anyName, NAMES, worldName } from './WorldName';

interface Place { readonly place: number; readonly name: number; readonly value: number; readonly me?: boolean }
interface Best { day: number; value: number; run: string; sent: boolean }
interface Answer { readonly day: number; readonly now: number; readonly riders: number; readonly top: readonly Place[]; readonly mine: Place | null }

const KEPT = 'sbx.world';
/** Not asked again before this, ms; and no answer after this is none. */
const FRESH = 20_000, PATIENCE = 8000;
const AWAY = 'The world\'s list can\'t be reached now. The line and your best work without it.';

/** 1st, 2nd, 3rd, 4th, 11th, 21st. */
export const nth = (n: number): string => { const t = n % 100, u = n % 10; return `${n}${t > 10 && t < 14 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th'}`; };

/**
 * The world's list of the line of the day, on a small service (server/). The game never needs it: without an address, an
 * answer or a network there is just no list. Nothing of the player is sent before they join; then a made-up name, a key
 * their game made up, and the day's best run.
 */
export class WorldList implements WorldSource {
  onChange: (() => void) | null = null;
  /** What the result card should say of a run that was just sent. */
  onPlaced: ((text: string) => void) | null = null;
  note = '';
  private key = '';
  private name = anyName();
  /** The day's best run on this device, and whether the list has it. */
  private best: Best | null = null;
  private heard: Answer | null = null;
  private asked = -Infinity;
  private busy = false;

  constructor(private readonly base: string, private readonly store: FlagStore, private readonly line: LineOfDay, private readonly fetcher: typeof fetch = (...a) => fetch(...a)) {
    try {
      const o = JSON.parse(store.get(KEPT) ?? '{}') as { key?: unknown; name?: unknown; best?: Best };
      if (typeof o.key === 'string' && /^[0-9a-f]{32}$/.test(o.key)) this.key = o.key;
      if (Number.isInteger(o.name) && (o.name as number) >= 0 && (o.name as number) < NAMES) this.name = o.name as number;
      const b = o.best;
      if (b && Number.isInteger(b.day) && b.value > 0 && typeof b.run === 'string') this.best = { day: b.day, value: b.value, run: b.run, sent: b.sent === true };
    } catch { /* damaged: a new rider */ }
  }
  private save(): void { this.store.set(KEPT, JSON.stringify({ key: this.key, name: this.name, best: this.best })); }

  // --- What the menu shows ------------------------------------------------------------------------

  get joined(): boolean { return this.key !== ''; }
  get myName(): string { return worldName(this.name); }
  private get today(): Answer | null { return this.heard?.day === this.line.day ? this.heard : null; }
  get riders(): number { return this.today?.riders ?? 0; }

  /** The best ten, and below them the player if they stand further down. */
  rows(): readonly WorldRow[] {
    const h = this.today, t = this.line.track;
    if (!h) return [];
    const row = (p: Place, me: boolean): WorldRow => ({ place: p.place, name: worldName(p.name), text: shown(t, p.value), me });
    const rows = h.top.map((p) => row(p, p.me === true));
    if (h.mine && !rows.some((r) => r.me)) rows.push(row(h.mine, true));
    return rows;
  }

  other(): void { if (this.joined) return; this.name = anyName(); this.save(); this.onChange?.(); }

  /** From here on the day's best goes to the list, the one ridden already today too. */
  async join(): Promise<void> {
    if (this.joined) return;
    this.key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    if (this.best) this.best.sent = false;
    this.note = '';
    this.save();
    this.onChange?.();
    if (!(await this.send())) await this.look(true);
  }

  /** Off the list: every run and the name are deleted there, then the key here. */
  async leave(): Promise<void> {
    if (!this.joined || !(await this.ask('/forget', { key: this.key }))) { this.tell('That did not work. Your runs are still on the list. Try again when you are online.'); return; }
    this.key = '';
    this.name = anyName();
    this.heard = null;
    this.save();
    await this.look(true);
    this.tell('Your runs are deleted from the world\'s list.');
  }

  /** The Today page is open: the newest list, and a run still waiting to be sent. */
  async look(now = false): Promise<void> {
    if (this.busy || (!now && performance.now() - this.asked < FRESH)) return;
    this.busy = true;
    this.asked = performance.now();
    try {
      if (await this.send()) return;
      const h = await this.ask<Answer>(`/list${this.joined ? `?me=${await print(this.key)}` : ''}`);
      if (h) this.take(h); else this.tell(AWAY);
    } finally { this.busy = false; }
  }

  // --- Riding ---------------------------------------------------------------------------------------

  /** The line of the day was finished (`seconds` long): kept if it is the day's best, and sent once the player has joined. `run`: packs it (Dares.pack). */
  ridden(track: TrackDef, value: number, seconds: number, run: () => string): void {
    const day = this.line.dayOf(seconds), was = this.best?.day === day ? this.best.value : 0;
    if (was && (timed(track) ? value >= was : value <= was)) return;
    this.note = '';
    this.best = { day, value, run: run(), sent: false };
    this.save();
    void this.send().then((h) => { if (h?.mine) this.onPlaced?.(`${nth(h.mine.place)} of ${h.riders} in the world today`); });
  }

  /** The leader's run, to ride against. */
  async leader(): Promise<{ run: string; name: string } | null> {
    const r = await this.ask<{ name: number; run: string }>('/run?place=1');
    if (!r || typeof r.run !== 'string' || !Number.isInteger(r.name)) { this.tell('That run can\'t be fetched now.'); return null; }
    return { run: r.run, name: worldName(r.name) };
  }

  tell(text: string): void { this.note = text; this.onChange?.(); }

  /** Sends the day's best if the list lacks it. */
  private async send(): Promise<Answer | null> {
    const b = this.best;
    if (!this.joined || !b || b.sent) return null;
    if (b.day < this.line.day - 1) return null;
    const h = await this.ask<Answer>('/run', { key: this.key, name: this.name, day: b.day, run: b.run });
    if (!h) {
      const why = SAID[this.fault];
      // (refused is refused: only when nobody answered it is worth another try)
      if (why === undefined) return null;
      b.sent = true;
      this.save();
      if (why) this.tell(why);
      return null;
    }
    b.sent = true;
    this.save();
    this.take(h);
    return h;
  }

  private take(h: Answer): void {
    this.line.setClock(h.now);
    this.heard = h;
    if (this.note === AWAY) this.note = '';
    this.onChange?.();
  }

  private fault = '';
  /** One question to the service; null when it refused (`fault` says why) or did not answer ('' then). */
  private async ask<T = object>(path: string, body?: object): Promise<T | null> {
    this.fault = '';
    try {
      // (sent as plain text: no browser has to ask first whether it may)
      const r = await this.fetcher(this.base + path, { signal: AbortSignal.timeout(PATIENCE), credentials: 'omit', referrerPolicy: 'no-referrer', ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
      const o = (await r.json()) as T & { error?: string };
      if (r.ok) return o;
      this.fault = o.error ?? '';
    } catch { /* no network, no service */ }
    return null;
  }
}

/** Why a run was refused, in words. ('busy' and 'down' are not here: it is tried again.) */
const SAID: Readonly<Record<string, string>> = {
  version: 'Your game is older or newer than the list. Reload the page, then ride again.',
  late: '',
  copy: 'That run is on the list already.',
  unlikely: 'The list did not take that run.',
  broken: 'The list did not take that run.',
};

/** What the service knows a rider by: a print of the key, never the key. */
async function print(key: string): Promise<string> {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
  return Array.from(b.subarray(0, 16), (x) => x.toString(16).padStart(2, '0')).join('');
}

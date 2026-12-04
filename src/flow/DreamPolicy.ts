/** Minimal key/value store (localStorage in the browser, a Map in tests). */
export interface FlagStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

const SEEN = 'sbx.dreamSeen';
const VR_RUN = 'sbx.vrRunDone';
const VR_DREAM = 'sbx.vrDream';

/** localStorage that never throws (private windows, blocked storage). */
export function browserStore(): FlagStore {
  return {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* not remembered, nothing else to do */ } },
  };
}

export interface DreamContext {
  /** ?dream=1 forces it, ?dream=0 turns it off, null = decide here. */
  override: boolean | null;
  /** The page was opened somewhere specific (?start= / ?lat=) or in attract mode: a tool, not a sitting. */
  tooling: boolean;
  /** In a VR session. */
  vr: boolean;
  /** First run since the page loaded (restarts never replay the dream). */
  firstRun: boolean;
}

/**
 * When the dream run plays, and what is remembered about it on this device.
 *  - It opens the first run of every visit; restarts go straight back to the summit.
 *  - Once it has been seen it can be skipped.
 *  - In VR it never plays until the player has finished a calibrated run, and then only if they
 *    opted in (waking up on a steep face is a lot for a first headset session).
 */
export class DreamPolicy {
  constructor(private readonly store: FlagStore) {}

  get seen(): boolean { return this.store.get(SEEN) === '1'; }
  get vrRunDone(): boolean { return this.store.get(VR_RUN) === '1'; }
  /** The VR flow may offer the dream once vrRunDone is true, and records the answer here. */
  get vrOptIn(): boolean { return this.store.get(VR_DREAM) === '1'; }
  set vrOptIn(on: boolean) { this.store.set(VR_DREAM, on ? '1' : '0'); }
  /** The dream may be offered in VR. */
  get vrOffer(): boolean { return this.vrRunDone; }

  shouldDream(c: DreamContext): boolean {
    if (c.override === false || !c.firstRun) return false;
    if (c.vr) return this.vrRunDone && (this.vrOptIn || c.override === true);
    if (c.override === true) return true;
    return !c.tooling;
  }

  /** Skipping is for people who have already had the dream. */
  get canSkip(): boolean { return this.seen; }

  markSeen(): void { this.store.set(SEEN, '1'); }
  markVrRunDone(): void { this.store.set(VR_RUN, '1'); }
}

import { IN_DISCORD } from './Discord';

/**
 * The game as an app on the device: kept by a service worker (tools/offline), so it starts and rides without a
 * connection, and put on the home screen where the browser offers it.
 *
 * Which version runs is settled while the page starts (newestVersion, settle). From then on this window's version stays as
 * it is until the window goes: a newer one is only fetched beside it and offered in the menu.
 */
const BASE = import.meta.env?.BASE_URL ?? '/';
/** Held by every window of the game for as long as it is open, so that a new version knows whether anybody is riding. */
const WINDOW = `snowboard-pro-xr window ${BASE}`;
const TRIED = 'sbx.takeover';
/** Longest wait for the new version to take over at the start, and for one to be fetched when a friend's room needs it, ms. */
const TAKE_OVER = 5000, FETCH = 90000;
/** Longest the start picture stays up for a newer version on its way, ms. On a slower line it is ready for the next start. */
const FETCH_AT_START = 3000;
/** The last window's lock goes a moment after its page: so often is it asked for, this many ms apart. (Counted, not timed: a page busy building the mountain misses a time limit.) */
const ASKS = 8, ASK_AGAIN = 50;
/** Not more often than this is the server asked for a new version, ms. */
const LOOK_EVERY = 5 * 60000;

/** Darius's own copy and every thread's test server: nothing may be kept there, or a test shows an older build. (?pwa tries it all the same.) */
const own = (host: string): boolean => /^(localhost|127\.[\d.]+|\[::1\])$|\.localhost$/.test(host);
/** Whether this page may be kept on the device. Not in the packed desktop app: it brings its files along, under an address of its own (desktop/). */
export function keeps(protocol: string, host: string, search: string, built: boolean): boolean {
  return built && (own(host) ? new URLSearchParams(search).has('pwa') : protocol === 'https:');
}

/** What the build wrote into the page: a name for the ground it rides on, and when it was made (ms). '' and 0 on a dev server. */
export function versionOf(text: string | null | undefined): { world: string; made: number } {
  const [world = '', made = ''] = (text ?? '').split(' ');
  return { world, made: Number(made) || 0 };
}
export const VERSION = versionOf(typeof document === 'undefined' ? '' : document.querySelector<HTMLMetaElement>('meta[name=version]')?.content);

const workers = (): ServiceWorkerContainer | null => (typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : null);
const mayKeep = (): boolean => workers() !== null && !IN_DISCORD && keeps(location.protocol, location.hostname, location.search, import.meta.env.PROD && import.meta.env.VITE_KEEP !== 'no');
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** Until a version is no longer in this state. */
const past = (worker: ServiceWorker, state: ServiceWorkerState): Promise<void> => new Promise((done) => {
  const see = (): void => { if (worker.state !== state) done(); };
  worker.addEventListener('statechange', see);
  see();
});

/** The start picture is up: a newer version may still take over. After that this window keeps the one it has. */
let starting = true;
/** The newer version found while the game starts: being fetched, then taking over. */
let coming: Promise<void> | null = null;
let takingOver = false;
/** It could not take over: another window is riding on the old one. */
let held = false;
let releaseWindow: (() => Promise<unknown>) | null = null;

/** This window counts as open from now on. */
function holdWindow(): void {
  let letLoose = (): void => undefined;
  const open = new Promise<void>((done) => { letLoose = done; });
  const lock = navigator.locks.request(WINDOW, { mode: 'shared' }, () => open).catch(() => undefined);
  releaseWindow = () => { letLoose(); return lock; };
}

/** With no other window open the fetched version takes over and the page loads again with it (then this never returns). */
async function takeOver(waiting: ServiceWorker): Promise<void> {
  if (triedJustNow()) { held = true; return; }
  takingOver = true;
  const holding = releaseWindow !== null;
  await releaseWindow?.();
  held = true; // (unless it works out: another window rides on the version it has, so this one takes the same)
  try {
    for (let i = 0; i < ASKS; i++) {
      if (i) await wait(ASK_AGAIN);
      await navigator.locks.request(WINDOW, { ifAvailable: true }, async (lock) => {
        if (!lock) return;
        sessionStorage.setItem(TRIED, String(Date.now()));
        waiting.postMessage('take over');
        await Promise.race([past(waiting, 'installed'), wait(TAKE_OVER)]);
        location.reload();
        await new Promise(() => undefined);
      });
    }
  } catch { /* storage or locks refused: the version it has, then */ }
  takingOver = false;
  if (holding) holdWindow();
}

/**
 * Before anything else of the game: a newer version fetched on an earlier visit takes over at once. If there is none the
 * server is asked as the page opens (tools/offline/ask.js), and what is newer still takes over behind the start picture (see settle).
 * A first visit, and a start without anything new, wait for nothing.
 */
export async function newestVersion(): Promise<void> {
  const sw = workers();
  if (!sw) return;
  if (!mayKeep()) { await letGo(sw); return; }
  if (!navigator.locks) return; // (a browser of before 2022: the new version comes once every window has been closed)
  try {
    const reg = sw.controller ? await sw.getRegistration(BASE) : undefined;
    if (reg?.waiting) await takeOver(reg.waiting); else sessionStorage.removeItem(TRIED);
    if (!held) void look().catch(() => undefined);
  } catch { /* storage or workers refused: the game plays all the same */ }
  holdWindow();
}

/** What the page asked the server before any of the game's code was there (tools/offline/ask.js): the newer version's worker, or null. */
const asked = typeof window === 'undefined' ? undefined : (window as { newest?: Promise<ServiceWorker | null> }).newest;

async function look(): Promise<void> {
  const worker = await asked;
  if (!worker || !starting) return;
  coming = past(worker, 'installing').then(async () => { if (starting && worker.state !== 'redundant') await takeOver(worker); });
  await coming;
}

/** The game stands and the start picture could go: only a version being fetched right now is waited for, and not long; `waiting` is told so. */
export async function settle(waiting: () => void): Promise<void> {
  if (coming && starting) { waiting(); await Promise.race([coming, wait(FETCH_AT_START)]); }
  if (takingOver) await coming;
  starting = false;
}
/** The player has set off from the menu already: no new version any more in this window. */
export function setOff(): void { starting = false; }

function triedJustNow(): boolean {
  try { return Date.now() - Number(sessionStorage.getItem(TRIED) ?? 0) < 30000; } catch { return true; }
}

/** On one's own computer nothing stays kept, whatever a test left behind: this page may be an older build, so it loads again. */
async function letGo(sw: ServiceWorkerContainer): Promise<void> {
  if (!sw.controller) return;
  try {
    const kept = await sw.getRegistration(BASE);
    if (!kept?.active?.scriptURL.endsWith('/sw.js')) return;
    await kept.unregister();
    await caches.delete(`snowboard-pro-xr ${BASE}`);
    if (triedJustNow()) return;
    sessionStorage.setItem(TRIED, String(Date.now()));
    location.reload();
    await new Promise(() => undefined);
  } catch { /* nothing kept */ }
}

interface InstallPrompt extends Event { prompt(): Promise<unknown> }
let offered: InstallPrompt | null = null;
let onOffer: (() => void) | null = null;
if (typeof addEventListener === 'function' && typeof document !== 'undefined') {
  // (it comes early, long before the menu is there)
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offered = e as InstallPrompt; onOffer?.(); });
  addEventListener('appinstalled', () => { offered = null; onOffer?.(); });
}

/**
 * The installed game is one window: opened again, it only comes to the front (manifest: focus-existing), and the ride in it
 * goes on. Where the page goes for a link tapped elsewhere: null for the bare icon or where it is already, a new fragment
 * (a run to beat) without loading, any other link as it is.
 */
export function whereTo(here: string, target: string | null | undefined): { hash: string } | { href: string } | null {
  if (!target) return null;
  const to = new URL(target), at = new URL(here);
  if (to.href === at.href || (!to.search && !to.hash)) return null;
  return to.hash && (!to.search || to.search === at.search) ? { hash: to.hash } : { href: to.href };
}
interface LaunchQueue { setConsumer(take: (launch: { targetURL?: string }) => void): void }
if (typeof window !== 'undefined') (window as { launchQueue?: LaunchQueue }).launchQueue?.setConsumer(({ targetURL }) => {
  const to = whereTo(location.href, targetURL);
  if (to && 'hash' in to) location.hash = to.hash; else if (to) location.href = to.href;
});

/** What the menu shows of all this. */
export interface AppState {
  readonly online: boolean;
  /** 'ready': a newer version is fetched and starts with the next visit. 'blocked': it can't, another window is open. */
  readonly update: 'none' | 'ready' | 'blocked';
  /** The whole game is on the device. */
  readonly kept: boolean;
  /** How it gets onto the home screen: the browser asks, by hand on an iPhone, or not from here. */
  readonly install: 'ask' | 'hand' | 'no';
  onChange: (() => void) | null;
  askInstall(): void;
  /** Load the page again, with the new version. */
  restart(): void;
}

export class OfflineApp implements AppState {
  update: AppState['update'] = 'none';
  kept = false;
  onChange: (() => void) | null = null;
  private reg: ServiceWorkerRegistration | null = null;
  private looked = -Infinity;

  constructor() {
    onOffer = () => this.onChange?.();
    addEventListener('online', () => this.onChange?.());
    addEventListener('offline', () => this.onChange?.());
  }

  get online(): boolean { return navigator.onLine !== false; }

  get install(): AppState['install'] {
    if (IN_DISCORD) return 'no';
    if (offered) return 'ask';
    const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return apple && !this.asApp ? 'hand' : 'no';
  }

  /** Opened from the home screen, not in a browser's tab. */
  private get asApp(): boolean {
    return matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true;
  }

  askInstall(): void {
    const ask = offered;
    offered = null; // (a browser lets each offer be used once)
    void ask?.prompt().catch(() => undefined);
    this.onChange?.();
  }

  restart(): void { location.reload(); }

  /** Once the game stands: keep it on the device, and see whether there is a newer one. */
  async start(): Promise<void> {
    if (!mayKeep()) return;
    try {
      // (with the setting it has: another one would ask the server a second time, see tools/offline/ask.js)
      const updateViaCache = (await navigator.serviceWorker.getRegistration(BASE))?.updateViaCache ?? 'imports';
      const reg = this.reg = await navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE, updateViaCache });
      this.looked = performance.now(); // (the server was asked as the page opened)
      // (fetched a little too late for this start, or it could not take over)
      if (reg.waiting && navigator.serviceWorker.controller) this.update = held ? 'blocked' : 'ready';
      this.kept = reg.active !== null;
      this.follow(reg.installing, reg.active !== null);
      reg.addEventListener('updatefound', () => this.follow(reg.installing, reg.active !== null));
      this.onChange?.();
      // The browser may clear up what is kept when space runs short; for an app on the home screen it can be asked not to.
      if (this.asApp) void navigator.storage?.persist?.();
    } catch { /* no room, or not allowed: the game plays from the net as ever */ }
  }

  private follow(worker: ServiceWorker | null, newer: boolean): void {
    if (!worker) return;
    const see = (): void => {
      if (worker.state === 'installed' && newer && this.update === 'none') this.update = 'ready';
      if (worker.state === 'activated') this.kept = true;
      this.onChange?.();
    };
    worker.addEventListener('statechange', see);
    see();
  }

  /** Is there a newer version? Asked when the menu comes up, never in the middle of a ride. */
  look(): void {
    if (!this.reg || !this.online || performance.now() - this.looked < LOOK_EVERY) return;
    this.looked = performance.now();
    void this.reg.update().catch(() => undefined);
  }

  /** The newest version is here and the page may start again with it. False: there is none, or it can't start now. */
  async fetchNewer(): Promise<boolean> {
    const { reg } = this;
    if (!reg || this.update === 'blocked') return false;
    if (!navigator.serviceWorker.controller) {
      // A first visit: this page came from the net, maybe a stale one. What is being kept is the newest, and the page gets that from now on.
      for (const until = performance.now() + FETCH; !reg.active && reg.installing && performance.now() < until;) await wait(200);
      return reg.active !== null;
    }
    if (this.update === 'none') {
      try { await reg.update(); } catch { return false; }
      const until = performance.now() + FETCH;
      while (this.now() === 'none' && reg.installing && performance.now() < until) await wait(200);
      // (its last change of state is told a moment after it has gone from "installing")
      await wait(50);
    }
    return this.now() === 'ready';
  }

  private now(): AppState['update'] { return this.update; }
}

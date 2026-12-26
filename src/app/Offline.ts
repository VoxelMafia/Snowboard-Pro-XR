/**
 * The game as an app on the device: kept by a service worker (tools/offline), so it starts and rides without a
 * connection, and put on the home screen where the browser offers it.
 *
 * Which version runs is settled once, as the page starts (newestVersion). From then on this window's version stays as it
 * is until the window goes: a newer one is only fetched beside it and offered in the menu.
 */
const BASE = import.meta.env?.BASE_URL ?? '/';
/** Held by every window of the game for as long as it is open, so that a new version knows whether anybody is riding. */
const WINDOW = `snowboard-pro-xr window ${BASE}`;
const TRIED = 'sbx.takeover';
/** Longest wait for the new version to take over at the start, and for one to be fetched when a friend's room needs it, ms. */
const TAKE_OVER = 5000, FETCH = 90000;
/** The last window's lock goes a moment after its page. */
const WINDOW_GONE = 400;
/** Not more often than this is the server asked for a new version, ms. */
const LOOK_EVERY = 5 * 60000;

/** Darius's own copy and every thread's test server: nothing may be kept there, or a test shows an older build. (?pwa tries it all the same.) */
const own = (host: string): boolean => /^(localhost|127\.[\d.]+|\[::1\])$|\.localhost$/.test(host);
/** Whether this page may be kept on the device. */
export function keeps(host: string, search: string, built: boolean): boolean {
  return built && (!own(host) || new URLSearchParams(search).has('pwa'));
}

/** What the build wrote into the page: a name for the ground it rides on, and when it was made (ms). '' and 0 on a dev server. */
export function versionOf(text: string | null | undefined): { world: string; made: number } {
  const [world = '', made = ''] = (text ?? '').split(' ');
  return { world, made: Number(made) || 0 };
}
export const VERSION = versionOf(typeof document === 'undefined' ? '' : document.querySelector<HTMLMetaElement>('meta[name=version]')?.content);

const workers = (): ServiceWorkerContainer | null => (typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : null);
const mayKeep = (): boolean => workers() !== null && keeps(location.hostname, location.search, import.meta.env.PROD);
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Before anything else of the game: has a newer version been fetched, and is no other window open, then it takes over and
 * the page loads again with it (this never returns then). Costs a first visit nothing.
 */
export async function newestVersion(): Promise<void> {
  const sw = workers();
  if (!sw) return;
  if (!mayKeep()) { await letGo(sw); return; }
  const { locks } = navigator;
  if (!locks) return; // (a browser of before 2022: the new version comes once every window has been closed)
  try {
    const waiting = sw.controller ? (await sw.getRegistration(BASE))?.waiting : null;
    if (!waiting) sessionStorage.removeItem(TRIED);
    else if (!triedJustNow()) await locks.request(WINDOW, { signal: AbortSignal.timeout(WINDOW_GONE) }, async () => {
      sessionStorage.setItem(TRIED, String(Date.now()));
      const over = new Promise<void>((done) => sw.addEventListener('controllerchange', () => done(), { once: true }));
      waiting.postMessage('take over');
      await Promise.race([over, wait(TAKE_OVER)]);
      location.reload();
      await new Promise(() => undefined);
    });
  } catch { /* another window rides on the version it has, so this one takes the same */ }
  void locks.request(WINDOW, { mode: 'shared' }, () => new Promise(() => undefined)).catch(() => undefined);
}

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
      const reg = this.reg = await navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE });
      this.looked = performance.now(); // (registering asks the server)
      // Still waiting although this page has just started: it could not take over.
      if (reg.waiting && navigator.serviceWorker.controller) this.update = 'blocked';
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

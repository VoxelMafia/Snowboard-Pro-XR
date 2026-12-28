import { IN_DISCORD } from './Discord';

/**
 * The same game as a program of its own (desktop/): one code base, two builds. `vite build --mode desktop` makes the
 * program's, and there the page has a shell around it instead of a browser. The web's build carries none of this.
 */
export const DESKTOP = import.meta.env.MODE === 'desktop';

/** The live radio: not in the program, and not in Discord, which lets no station through (and there the friends talk). */
export const RADIO = !DESKTOP && !IN_DISCORD;

/** What the program lets the page do with its window (desktop/shell.js). */
interface Shell { isFull(): Promise<boolean>; toggleFull(): void; quit(): void; onFull(tell: (on: boolean) => void): void }
const shell = DESKTOP ? (globalThis as { shell?: Shell }).shell : undefined;
export const quit = (): void => shell?.quit();

/**
 * The window over the whole screen. In a browser that is the page's own full screen; a program's window does it itself,
 * because there Esc has to open the menu, not end the full screen.
 */
export class FullScreen {
  private full = false;

  constructor(private readonly onChange: () => void) {
    if (!shell) { document.addEventListener('fullscreenchange', onChange); return; }
    const tell = (on: boolean): void => { this.full = on; this.onChange(); };
    shell.onFull(tell);
    void shell.isFull().then(tell);
  }

  get possible(): boolean { return shell !== undefined || document.fullscreenEnabled; }
  get on(): boolean { return shell ? this.full : document.fullscreenElement !== null; }

  async toggle(): Promise<void> {
    if (shell) { shell.toggleFull(); return; }
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { /* the browser said no */ }
  }
}

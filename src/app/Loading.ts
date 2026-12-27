/**
 * The game's end of the loading screen. The screen itself is in index.html, as it has to be there before any of this
 * code is; it shows time, so all it wants to know is how much of the work is done.
 */
interface Screen {
  part(c: number, text: string): void;
  done(title: HTMLElement | null): void;
}
const screen = typeof window === 'undefined' ? undefined : (window as unknown as { loading?: Screen }).loading;

/** What the first picture waits for, 0..1 each: the shaders, the snow round the rider, the hits and tracks laid out. */
export interface Ready { shaders: number; snow: number; laid: number }

/** How much of the whole that is. The shaders are what takes longest, the rest is made beside them. */
export function share({ shaders, snow, laid }: Ready): number {
  const in01 = (x: number): number => (x > 0 ? Math.min(1, x) : 0);
  return 0.6 * in01(shaders) + 0.25 * in01(snow) + 0.15 * in01(laid);
}

export const loading = {
  /** Waiting for a newer version of the game, which then starts instead (Offline.ts). */
  newer: false,
  tell(r: Ready): void { screen?.part(share(r), this.newer ? 'Getting the new version' : r.shaders < 1 ? 'Lighting the snow' : 'Laying out your line'); },
  /** How far the start is, for tools/loop/start.mjs: the first time each is reached. */
  mark(what: string): void { if (typeof performance !== 'undefined' && performance.getEntriesByName(`start: ${what}`).length === 0) performance.mark(`start: ${what}`); },
  /** The live mountain is on the screen, under the loading screen: give way to it. */
  done(): void {
    if (screen) screen.done(document.querySelector<HTMLElement>('.menu:not([hidden]) h1'));
    else document.getElementById('start')?.remove();
  },
};

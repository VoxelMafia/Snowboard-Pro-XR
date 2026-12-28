import { DESKTOP } from './Desktop';
import { IN_DISCORD } from './Discord';

/** Where a link leads when the game is running on somebody's own computer, or as a program: nobody else can open that address. */
const PUBLIC = 'https://voxelmafia.github.io/Snowboard-Pro-XR/';

/** The game's own address, for links to friends. */
export const gameAddress = (): string => (DESKTOP || IN_DISCORD || /^(localhost$|127\.|\[::1\])/.test(location.hostname) ? PUBLIC : location.origin + location.pathname);

/** The device has a share sheet of its own, and it is the way things are passed on there (a phone, a tablet). */
export const hasSheet = (): boolean => 'share' in navigator && matchMedia('(pointer: coarse)').matches;

/** Onto the clipboard without a word; false: the browser would not (or not in time). */
export async function copyQuietly(url: string): Promise<boolean> {
  try { return await Promise.race([navigator.clipboard.writeText(url).then(() => true), new Promise<boolean>((done) => setTimeout(done, 3000, false))]); } catch { return false; }
}

/**
 * The clipboard refused: the old way of copying, which a page in another one's frame may still use, else a box to copy it
 * from by hand. True: it is on the clipboard.
 */
export function copyByHand(what: string, text: string): boolean {
  const box = document.createElement('textarea'), had = document.activeElement;
  box.value = text;
  box.style.cssText = 'position:fixed;opacity:0';
  document.body.append(box);
  box.select();
  let done = false;
  try { done = document.execCommand('copy'); } catch { /* not that either */ }
  box.remove();
  if (had instanceof HTMLElement) had.focus({ preventScroll: true });
  if (!done) prompt(what, text);
  return done;
}

/**
 * Hand a link to a friend, from a press of a button: the phone's share sheet, else the clipboard, else a box to copy it from.
 * Returns what to tell the player ('' when they closed the sheet again).
 */
export async function passOn(url: string, text: string, sheet = hasSheet()): Promise<string> {
  if (sheet) {
    try { await navigator.share({ title: 'Snowboard Pro XR', text, url }); return 'Sent'; } catch (e) { if ((e as Error).name === 'AbortError') return ''; /* not allowed here: copy it */ }
  }
  try { await navigator.clipboard.writeText(url); return 'Link copied'; } catch { return copyByHand('Copy this link', url) ? 'Link copied' : ''; }
}

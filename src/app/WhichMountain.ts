import { FACE_0_L, FACE_STRIP, FACES } from '../terrain/MountainShape';

/**
 * Which ground this page rides: the slope as it always was, or the same slope on the mountain that falls
 * away to all sides (MountainShape). ?mountain=1 and ?mountain=0 always say; without them it is this.
 */
const WHOLE = true;

/** The mountain with every face is laid out on threads of its own: a browser without them stays on the slope, unless asked. */
export function wholeMountain(params: URLSearchParams, threads = typeof Worker !== 'undefined' && params.get('threads') !== '0', whole = WHOLE): boolean {
  const asked = params.get('mountain');
  return asked === '1' || (asked !== '0' && whole && threads);
}

/**
 * The address that rides the mountain of the room `code`, or null if `now` is already that address. Then the page
 * can't show that room's mountain (one of the two plays another version of the game), and going there would only
 * load it again, for ever. It always says which ground: what a page rides without being told may differ from the host's.
 */
export function roomAddress(now: string, seed: number, faces: boolean, code: string): string | null {
  const was = new URLSearchParams(now), to = new URLSearchParams({ seed: String(seed), mountain: faces ? '1' : '0', room: code });
  if (was.has('track')) to.set('track', was.get('track')!);
  return was.toString() === to.toString() ? null : `?${to}`;
}

/**
 * What the ground of each side was called when it last changed: today's slope, glacier, canyon, forest. Raise a
 * side's own when its snow, hits or tunnels change (a ghost of before would ride through them); the other sides keep
 * their runs. (Until 2026-12-23 all were m; 2: tunnels where three sides had few; 3: no climb below the summit and no
 * walls round the campaign's tracks; 4: ways out of the closed hollows; 5: the canyon's
 * walls of stone and the rails between them, the forest's timber and pillow lines. The canyon's
 * walls were joined to long ones later without a new number: snow, hits and tunnels stayed, so its runs do too, and a ghost
 * of before goes through a wall here and there.)
 */
const LAID = [2, 4, 5, 5] as const;

/**
 * The name runs and old tracks from a start are kept under. The slope's never changes here (its version is in
 * BestRun and TrackMemory); on the mountain it is the start's side that counts.
 */
export function runsFrom(seed: number, faces: boolean, at: { s: number; l: number }, laid: readonly number[] = LAID): string {
  const side = Math.min(FACES - 1, Math.max(0, Math.round((at.l - FACE_0_L) / FACE_STRIP)));
  return `${seed}${faces ? `m${laid[side]}` : ''}.${Math.round(at.s)}.${Math.round(at.l)}`;
}

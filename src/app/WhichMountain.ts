/**
 * Which ground this page rides: the slope as it always was, or the same slope on the mountain that falls
 * away to all sides (MountainShape). ?mountain=1 and ?mountain=0 always say; without them it is this.
 */
const WHOLE = false;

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

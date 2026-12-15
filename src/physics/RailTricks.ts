/**
 * What a board sitting on a rail or a log is doing, read from where it touches: whether it lies
 * across, which part of it carries the weight, and which end went over on the way in.
 */
export interface RailPose {
  /** The board lies across the rail (a slide), not along it. */
  across: boolean;
  /** Where the rail touches the board, metres from its centre: + = toward the leading end, - = toward the trailing end. */
  touch: number;
  /** The leading end passed over the rail on the way on (boardslide), else the trailing end did (lipslide). */
  leadOver: boolean;
  /** The rail first touched between the feet: that end really went over, it was not just laid on from this side. */
  crossed: boolean;
}

/** Touching the board further out than this (m) is on the nose or the tail, not between the feet. */
export const END_TOUCH = 0.3;

export function railTrickName(p: RailPose): string {
  const end = p.touch > END_TOUCH ? 1 : p.touch < -END_TOUCH ? -1 : 0;
  if (!p.across) return end > 0 ? 'Nosepress' : end < 0 ? 'Tailpress' : '50-50';
  if (end === 0) return p.leadOver ? 'Boardslide' : 'Lipslide';
  if (end < 0) return p.crossed && !p.leadOver ? 'Bluntslide' : 'Tailslide';
  return p.crossed && p.leadOver ? 'Noseblunt' : 'Noseslide';
}

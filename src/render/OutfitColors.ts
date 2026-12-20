/**
 * The rider's clothing colours, in one place: the third-person rider (shell, skinned outfit and the
 * fallback lofted clothes) and the first-person VR body all read from here, so they always match.
 * A colour setting for the player can later write into OUTFIT before the rider is built.
 *
 * Classic black (Darius 2026-12-20). Not pure black: near-black fabrics with a cool grey sheen read
 * as cloth in the snow light instead of a hole in the picture, and the panels differ by a shade so
 * seams, cuffs and the hem band still show.
 */
export const OUTFIT = {
  jacket: 0x1c1d20,
  /** Hem band, cuffs, collar, rib. */
  jacketDark: 0x111214,
  /** Shoulder yoke and storm flap. */
  yoke: 0x2a2c30,
  /** Piping where yoke meets body, and the hood cords. */
  piping: 0x4a4d53,
  zip: 0x0b0b0c,
  pants: 0x202124,
  /** Sheen tint on the black cloth (was a warm red glow on the red jacket). */
  sheen: 0x8e96a2,
  /** Board topsheet: 'black' (default, matches the outfit) or 'white', see BOARD_DECKS. */
  board: 'black' as BoardDeck,
  /** Glowing neon-green sidewall and the pinstripe on the topsheet. */
  boardEdge: 0x39ff14,
  boardEdgeCss: '#39ff14',
  /** Headlamp beam: cool white LED. */
  headlamp: 0xf2f6ff,
  /** Goggle lens: bold bright orange mirror (Darius 2026-12-20), and the fake reflection glow that keeps it bright without an env map. */
  lens: 0xff7a10,
  lensGlow: 0xc24a00,
};

export type BoardDeck = 'black' | 'white';
/** The two lacquered topsheets: base colour, the sky's sheen band on it, stance marks. */
export const BOARD_DECKS: Record<BoardDeck, { top: string; sheen: string; marks: string }> = {
  black: { top: '#0a0b0d', sheen: 'rgba(200,215,235,0.16)', marks: 'rgba(57,255,20,0.7)' },
  white: { top: '#eef0f2', sheen: 'rgba(255,255,255,0.55)', marks: 'rgba(20,22,26,0.55)' },
};

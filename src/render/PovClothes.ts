import { BodyShell, LONG_CUT } from './BodyShell';
import { GloveFingers } from './GloveFingers';
import { OUTFIT } from './OutfitColors';

/**
 * What the rider wears in first person, made once for both views: the desktop's and the headset's
 * are never drawn at the same time, so they share the cloth and the pair of gloves.
 */
let cloth: BodyShell | null = null, gloves: GloveFingers | null = null;

/** A one-piece jacket and pants with bones of its own: the cut seen from behind, whose hem rides on the thighs. */
export const povShell = (): BodyShell => (cloth ? new BodyShell(0, undefined, cloth) : (cloth = new BodyShell(LONG_CUT, OUTFIT.pants)));

/** The pair of gloves: whichever view is drawn poses the fingers. */
export const povGloves = (): GloveFingers => (gloves ??= new GloveFingers());

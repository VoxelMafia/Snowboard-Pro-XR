/** How long a piece is, how far on the next one begins (half of it, so two always sound together), and how many there are. */
const PIECE = 0.9, PIECES = 16;
/** Silence an MP3 has at its start and end, s. */
const PAD = 0.045;

/**
 * A long, even loop out of a short clip: pieces of it from all over, laid over each other in a ring, so there is no seam
 * to tick and no three seconds that come round again and again. Pieces that are louder or quieter than the clip as a
 * whole are brought half the way to it. `shift` 0..1: another order of the pieces, for the other ear.
 * Returns null for a clip too short to take apart.
 */
export function weave(clip: Float32Array, rate: number, shift = 0): Float32Array | null {
  const skip = Math.round(PAD * rate), step = Math.round((PIECE / 2) * rate), n = step * 2, room = clip.length - 2 * skip - n;
  if (room < step) return null;
  const out = new Float32Array(step * PIECES);
  let sum = 0;
  for (let i = skip; i < clip.length - skip; i++) sum += clip[i]! * clip[i]!;
  const level = Math.sqrt(sum / (clip.length - 2 * skip));
  for (let k = 0; k < PIECES; k++) {
    // (steps of the golden section: spread over the whole clip, and never twice in a row from near the same place)
    const from = skip + Math.floor(((k * 0.618034 + shift) % 1) * room);
    let own = 0;
    for (let i = 0; i < n; i++) own += clip[from + i]! * clip[from + i]!;
    const gain = Math.min(1.8, Math.max(0.55, Math.sqrt(level / (Math.sqrt(own / n) + 1e-6))));
    for (let i = 0, at = k * step; i < n; i++, at++) {
      if (at === out.length) at = 0;
      out[at]! += clip[from + i]! * gain * Math.sin((Math.PI * (i + 0.5)) / n);
    }
  }
  return out;
}

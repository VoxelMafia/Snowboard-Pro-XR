/** The shape of a halfpipe's wall. A file of its own: the tracks are laid out while CampaignPlacer is still loading. */
/** A pipe's round, and how steep it gets before it runs straight up to the lip (rise per metre, about 72 degrees). */
const PIPE_R = 6.5, PIPE_STEEP = 3.1;
/** Where the round ends: metres out from the flat, and up. */
const PIPE_E = (PIPE_R * PIPE_STEEP) / Math.hypot(1, PIPE_STEEP), PIPE_H = PIPE_R - Math.sqrt(PIPE_R * PIPE_R - PIPE_E * PIPE_E);

/** Height of a pipe's wall e metres out from its flat, h high at the lip. */
export function pipeWall(e: number, h: number): number {
  return Math.min(h, e < PIPE_E ? PIPE_R - Math.sqrt(PIPE_R * PIPE_R - e * e) : PIPE_H + (e - PIPE_E) * PIPE_STEEP);
}
/** How far out from the flat a pipe's lip stands. */
export function pipeLip(h: number): number {
  return h <= PIPE_H ? Math.sqrt(PIPE_R ** 2 - (PIPE_R - h) ** 2) : PIPE_E + (h - PIPE_H) / PIPE_STEEP;
}

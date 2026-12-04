/**
 * Real-world safety for a rider who is standing, crouching and twisting with a headset on.
 * Shadow snowboarding happens in place, so the rider should never travel: if the head drifts off
 * the calibrated stance spot or nears the guardian boundary, warn, then pause the run.
 */
export type SafetyLevel = 'ok' | 'warn' | 'pause';

export interface SafetyState {
  level: SafetyLevel;
  message: string | null;
}

/** Distance from a point to the nearest edge of a closed polygon (x/z pairs), and whether it's inside. */
export function polygonEdgeDistance(px: number, pz: number, poly: ArrayLike<number>): { inside: boolean; dist: number } {
  const n = poly.length / 2;
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i * 2]!, zi = poly[i * 2 + 1]!, xj = poly[j * 2]!, zj = poly[j * 2 + 1]!;
    if (zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inside = !inside;
    const ex = xj - xi, ez = zj - zi;
    const len2 = ex * ex + ez * ez || 1;
    const t = Math.max(0, Math.min(1, ((px - xi) * ex + (pz - zi) * ez) / len2));
    best = Math.min(best, Math.hypot(px - (xi + t * ex), pz - (zi + t * ez)));
  }
  return { inside, dist: best };
}

export class SafetyMonitor {
  readonly state: SafetyState = { level: 'ok', message: null };
  /** Head drift from the stance centre that warns / pauses, metres. */
  warnDrift = 0.45;
  pauseDrift = 0.7;
  /** Distance to the guardian edge that warns / pauses, metres. */
  warnBoundary = 0.5;
  pauseBoundary = 0.25;

  /**
   * drift: head distance from stance centre; rise: head above standing height; boundary: optional
   * guardian polygon (x/z pairs, room space) with the head position.
   */
  update(drift: number, jumping: boolean, head?: { x: number; z: number }, boundary?: ArrayLike<number> | null, seated = false): SafetyState {
    const s = this.state;
    s.level = 'ok';
    s.message = null;
    if (head && boundary && boundary.length >= 6) {
      const g = polygonEdgeDistance(head.x, head.z, boundary);
      if (!g.inside || g.dist < this.pauseBoundary) return this.set('pause', seated ? 'Too close to your guardian boundary. Move your seat back.' : 'Too close to your guardian boundary. Step back to your spot.');
      if (g.dist < this.warnBoundary) this.set('warn', 'Getting close to the guardian boundary.');
    }
    if (drift > this.pauseDrift) return this.set('pause', seated ? 'You leaned a long way out. Sit back upright.' : 'You moved off your spot. Step back onto the board outline.');
    if (drift > this.warnDrift && s.level === 'ok') this.set('warn', seated ? 'Easy: small leans are enough.' : 'Stay on your spot: lean, don’t step.');
    if (jumping && s.level === 'ok') this.set('warn', seated ? 'Stay seated: duck and sit up fast to ollie.' : 'Keep your feet on the floor: pop by extending from a crouch.');
    return s;
  }

  private set(level: SafetyLevel, message: string): SafetyState {
    this.state.level = level;
    this.state.message = message;
    return this.state;
  }
}

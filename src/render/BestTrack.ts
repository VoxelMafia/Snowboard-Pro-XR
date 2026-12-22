import * as THREE from 'three';
import { STEP as LINE_STEP, lineAt, type RunLine } from '../progress/BestRun';

const N = 2048;
const STEP = 0.5;
const BEHIND = 120;
/** Metres of line that must lie ahead of the rider before the window moves on (the track fades out before this). */
const AHEAD = 480;

/**
 * The best run's track, pressed into the snow by the snow material itself: a strip of the line
 * around the rider (lateral and snow contact every half metre down the slope) that the shader reads
 * per pixel. No geometry and no draw call, sharp at any distance, on the near and the far mountain.
 */
export class BestTrack {
  private readonly data = new Float32Array(N * 2);
  private readonly tex = new THREE.DataTexture(this.data, N, 1, THREE.RGFormat, THREE.FloatType);
  /** Shared with every snow material. uBestWin: fall-line position of the first texel, texels per metre, texel count (0 = no track). */
  readonly uniforms = { uBestLine: { value: this.tex as THREE.Texture }, uBestWin: { value: new THREE.Vector3(0, 1 / STEP, 0) } };
  private line: RunLine | null = null;
  /**
   * Whether the line at (s, l), ridden `y` m over the fall line's profile, ran under the snow (a
   * tunnel or cave): there the track lies on the tube's floor, not on the open surface this draws on.
   * null = the ground there is not made yet: the track ends there, and it is asked again a little further down.
   */
  under: ((s: number, l: number, y: number) => boolean | null) | null = null;
  private count = 0;
  /** Where the rider is when stretches whose ground was not made yet are asked for again. */
  private askAgainAt = Infinity;

  show(line: RunLine | null): void {
    this.line = line;
    this.uniforms.uBestWin.value.z = this.count = 0;
  }

  /** `until` = fall-line position the track ends at: a ghost riding this line leaves it behind them, it does not lie ahead of them. */
  update(riderS: number, until = Infinity): void {
    const w = this.uniforms.uBestWin.value;
    if (!this.line) return;
    if (this.count > 0 && riderS < this.askAgainAt && riderS > w.x + BEHIND / 2 && riderS < w.x + N * STEP - AHEAD) {
      w.z = Math.max(0, Math.min(this.count, (until - w.x) / STEP));
      return;
    }
    const s0 = Math.floor(riderS) - BEHIND;
    const line = this.line, ys = line.y;
    this.count = N;
    this.askAgainAt = Infinity;
    for (let i = 0; i < N; i++) {
      const s = s0 + i * STEP;
      lineAt(line, s, this.data, i * 2);
      if (this.under && this.data[i * 2 + 1]! > 0) {
        const j = Math.round((s - line.s0) / LINE_STEP);
        if (j < 0 || j >= line.n) continue;
        const under = this.under(s, this.data[i * 2]!, ys[j]!);
        if (under !== false) this.data[i * 2 + 1] = 0;
        // (the track ends here for now, far down the hill)
        if (under === null) { this.count = i; this.askAgainAt = riderS + 20; break; }
      }
    }
    this.tex.needsUpdate = true;
    w.x = s0;
    w.z = Math.max(0, Math.min(this.count, (until - s0) / STEP));
  }
}

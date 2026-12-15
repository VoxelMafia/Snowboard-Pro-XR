import * as THREE from 'three';
import { lineAt, type RunLine } from '../progress/BestRun';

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

  show(line: RunLine | null): void {
    this.line = line;
    this.uniforms.uBestWin.value.z = 0;
  }

  update(riderS: number): void {
    const w = this.uniforms.uBestWin.value;
    if (!this.line || (w.z > 0 && riderS > w.x + BEHIND / 2 && riderS < w.x + N * STEP - AHEAD)) return;
    const s0 = Math.floor(riderS) - BEHIND;
    for (let i = 0; i < N; i++) lineAt(this.line, s0 + i * STEP, this.data, i * 2);
    this.tex.needsUpdate = true;
    w.x = s0;
    w.z = N;
  }
}

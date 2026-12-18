import type * as THREE from 'three';

/**
 * Keeps a phone smooth. A slow frame rate is felt as a delay between the thumb and the board, so on
 * phones the picture gives way before the ride does: when the frames run slow for a while the
 * resolution steps down, and from the second step the shadows go too. The step that held is
 * remembered on this device, so the next visit starts smooth. ?pace=0..4 picks a step by hand.
 *
 * Down as often as it takes, up at most one step per visit (after ten smooth seconds), so it never
 * hunts up and down. Never allocates per frame.
 */
const KEY = 'sbx.pace2';
/** Share of the screen's resolution (in CSS pixels) at each step. */
const SCALE = [1, 0.8, 0.65, 0.5, 0.4] as const;
const NO_SHADOWS_FROM = 2;
/** Slower than this on average and the picture steps down, frames per second. */
const FLOOR = 48;
const WINDOW = 1; // s

export class FramePace {
  level = 0;
  /** Frame rate over the last window. */
  fps = 0;
  private last = 0;
  private time = 0;
  private frames = 0;
  /** Seconds left before the measuring starts again (after the start, a step, a pause). */
  private rest = 2.5;
  private shadowsOff = false;
  private smooth = 0;
  private wentUp = false;
  private readonly fixed: boolean;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Object3D, private readonly resized: () => void, asked: string | null) {
    let level = 0;
    try { level = Number(asked ?? localStorage.getItem(KEY)) || 0; } catch { /* not remembered */ }
    this.fixed = asked !== null;
    this.level = Math.max(0, Math.min(SCALE.length - 1, Math.round(level)));
    this.apply();
  }

  private apply(): void {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1) * SCALE[this.level]!);
    this.resized();
    if (this.level >= NO_SHADOWS_FROM && !this.shadowsOff && this.renderer.shadowMap.enabled) {
      this.shadowsOff = true;
      this.renderer.shadowMap.enabled = false;
      this.scene.traverse((o) => { if ((o as THREE.Light).isLight) o.castShadow = false; });
    }
    if (!this.fixed) try { localStorage.setItem(KEY, String(this.level)); } catch { /* not remembered */ }
  }

  /** Once per rendered frame. `measure` false while the picture is not the game's own (headset on). */
  frame(now: number, measure: boolean): void {
    const dt = (now - this.last) / 1000;
    this.last = now;
    // A long gap is the page coming back from the background or a chunk of loading, not the frame rate.
    if (!measure || dt <= 0 || dt > 1) { this.time = this.frames = 0; this.rest = Math.max(this.rest, 1); return; }
    if (this.rest > 0) { this.rest -= dt; return; }
    this.time += dt;
    this.frames++;
    if (this.time < WINDOW) return;
    const fps = (this.fps = this.frames / this.time);
    this.time = this.frames = 0;
    if (this.fixed) return;
    if (fps >= FLOOR) {
      // Ten smooth seconds at a lowered step: try one step sharper, once.
      this.smooth = fps > 57 ? this.smooth + 1 : 0;
      if (this.smooth >= 10 && this.level > 0 && !this.wentUp) { this.wentUp = true; this.smooth = 0; this.level--; this.rest = 1.5; this.apply(); }
      return;
    }
    this.smooth = 0;
    if (this.level >= SCALE.length - 1) return;
    // Far too slow: two steps at once.
    this.level = Math.min(SCALE.length - 1, this.level + (fps < FLOOR * 0.6 ? 2 : 1));
    this.rest = 1.5;
    this.apply();
  }
}

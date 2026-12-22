import type { PerspectiveCamera } from 'three';

/** Seconds for the picture to slide over most of the way. */
const EASE = 0.6;

/**
 * Slides the picture sideways behind the menu, so that the rider is seen beside the words and not
 * under them. The lens is shifted, not the camera: nothing else in the film changes.
 */
export class Framing {
  private at = 0;

  /** to: how far right of the middle the rider should stand, as a part of the screen's width. Off (0) at once with `now`. */
  update(dt: number, camera: PerspectiveCamera, to: number, now = false): void {
    if (now) this.at = to;
    else this.at += (to - this.at) * (1 - Math.exp(-dt / (EASE / 2.3)));
    if (Math.abs(this.at) < 1e-4) this.at = 0;
    if (this.at === 0 && camera.filmOffset === 0) return;
    // three moves the window by filmOffset / filmWidth near-plane units; the window is 2 tan(fov/2) aspect of them wide.
    camera.filmOffset = this.at === 0 ? 0 : -this.at * camera.getFilmWidth() * 2 * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect / camera.zoom;
    camera.updateProjectionMatrix();
  }
}

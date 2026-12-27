import * as THREE from 'three';
import type { SlamMoment } from '../physics/SlamMoment';

/**
 * The button moment on screen: one small glowing button beside the board and a ring closing in on it; as the ring
 * meets it the boots hit the bindings. Hit, the ring bursts outward; missed, it just goes out. Two sprites, both
 * drawn over everything, their pictures painted once at the start.
 */
export type CueHand = 'pad' | 'keys' | 'touch' | 'xr';

const PAD_LOOK: readonly (readonly [string, string])[] = [['A', '#5dff6a'], ['B', '#ff5a4d'], ['X', '#4da6ff'], ['Y', '#ffd83d']];
const KEY_LOOK: readonly string[] = ['SPACE', 'Q', 'E', 'X'];
/** Depth the sprites are drawn at, m, and the badge's size there as a share of the picture's height. */
const DEPTH = 2, SIZE = 0.1;
/** Seconds the burst of a hit (or the going out of a miss) takes. */
const AFTER = 0.3;

function paint(draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  draw(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function badge(text: string, color: string, size: number, square = false): THREE.CanvasTexture {
  return paint((g) => {
    g.shadowColor = color; g.shadowBlur = 20;
    g.fillStyle = 'rgba(8, 14, 26, .82)'; g.strokeStyle = color; g.lineWidth = 7;
    g.beginPath();
    if (square) g.roundRect(18, 24, 92, 80, 18); else g.arc(64, 64, 44, 0, Math.PI * 2);
    g.fill(); g.stroke(); g.stroke();
    g.fillStyle = color; g.font = `800 ${size}px system-ui, sans-serif`;
    g.fillText(text, 64, 67);
  });
}

export class MomentCue {
  readonly group = new THREE.Group();
  /** Where the badge is on the picture, 0..1 from the left and from the top (the spot to tap). */
  x = 0.5;
  y = 0.5;
  private readonly badge: THREE.Sprite;
  private readonly ring: THREE.Sprite;
  private readonly pads = PAD_LOOK.map(([t, c]) => badge(t, c, 60));
  private readonly keys = KEY_LOOK.map((t) => badge(t, '#9ff4ff', t.length > 1 ? 24 : 54, true));
  private readonly tap = badge('TAP', '#9ff4ff', 32);
  private readonly down = badge('\u25BC', '#9ff4ff', 56);
  private readonly at = new THREE.Vector3();
  private readonly toEye = new THREE.Matrix4();
  private was = false;
  private after = 0;
  private show = 0;

  constructor(private readonly moment: SlamMoment) {
    const hoop = paint((g) => { g.shadowColor = '#fff'; g.shadowBlur = 8; g.strokeStyle = '#fff'; g.lineWidth = 5; g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.stroke(); });
    const mat = (map: THREE.Texture): THREE.SpriteMaterial => new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
    this.badge = new THREE.Sprite(mat(this.tap));
    this.ring = new THREE.Sprite(mat(hoop));
    this.badge.renderOrder = 999;
    this.ring.renderOrder = 998;
    this.group.add(this.badge, this.ring);
    this.group.visible = false;
  }

  /** Every texture on the card before the ride, so the first moment does not stutter. */
  warm(upload: (t: THREE.Texture) => void): void {
    for (const t of [...this.pads, ...this.keys, this.tap, this.down, this.ring.material.map!]) upload(t);
  }

  /** Per frame, after the camera. `eye`: the camera, or in a headset the head; `board`: the board in the world as drawn. */
  update(dt: number, hand: CueHand, camera: THREE.PerspectiveCamera, eye: THREE.Object3D, board: THREE.Vector3): void {
    const m = this.moment;
    if (m.open && !this.was) this.badge.material.map = hand === 'pad' ? this.pads[m.button]! : hand === 'keys' ? this.keys[m.button]! : hand === 'touch' ? this.tap : this.down;
    if (this.was && !m.open) this.after = AFTER;
    this.was = m.open;
    this.after = Math.max(0, this.after - dt);
    this.show = m.open ? Math.min(1, this.show + dt / 0.08) : this.after / AFTER;
    if (!(this.group.visible = this.show > 0)) return;
    // Beside the board, but always well inside the picture: with the board overhead or behind the eyes too.
    const at = this.at.copy(board).applyMatrix4(this.toEye.copy(eye.matrixWorld).invert()), tan = Math.tan(camera.fov * Math.PI / 360);
    const z = Math.max(0.3, -at.z), wide = tan * camera.aspect;
    let nx = at.x / (z * wide) + 0.16 / camera.aspect, ny = at.y / (z * tan) + 0.12;
    if (hand === 'xr') { nx = 0; ny = -0.25; }
    nx = Math.max(-0.55, Math.min(0.55, nx));
    ny = Math.max(-0.5, Math.min(0.5, ny));
    if (m.open) { this.x = nx * 0.5 + 0.5; this.y = 0.5 - ny * 0.5; }
    else { nx = this.x * 2 - 1; ny = 1 - this.y * 2; } // (it goes out where it stood)
    this.group.position.set(nx * wide * DEPTH, ny * tan * DEPTH, -DEPTH).applyMatrix4(eye.matrixWorld);
    const size = 2 * tan * DEPTH * SIZE * (hand === 'touch' ? 1.7 : 1), out = 1 - this.show;
    this.badge.scale.setScalar(size * (m.open ? 1.25 - 0.25 * this.show : m.hit ? 1 + 0.5 * out : 1 - 0.3 * out));
    this.ring.scale.setScalar(size * (m.open ? 2.4 - 1.4 * m.near : m.hit ? 1 + 2.5 * out : 1));
    this.badge.material.opacity = this.show;
    this.ring.material.opacity = m.open ? 0.35 + 0.65 * m.near : m.hit ? this.show : 0;
  }
}

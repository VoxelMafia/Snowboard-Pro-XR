import * as THREE from 'three';

/** One line on the board. `value` stands at its right end; a line without `run` can't be picked. */
export interface Line { readonly text: string; readonly value?: string; readonly run?: () => void }

const W = 1024, HEAD = 118, ROW = 84, PAD = 34, FOOT = 64, WIDE = 1.15, AWAY = 1.6;
/** Lines on the board at most; with more they stand in two columns. */
const ROWS = 9;
const GREEN = '#5dff3b', INK = 'rgba(8,16,30,0.9)';

/** Which line lies at (u, v), both 0..1 from the board's top left; -1 = none. */
export function lineAt(u: number, v: number, lines: number): number {
  const cols = lines > ROWS ? 2 : 1, rows = Math.ceil(lines / cols), high = HEAD + rows * ROW + FOOT;
  const row = Math.floor((v * high - HEAD) / ROW), col = Math.floor(u * cols);
  if (u < 0 || u > 1 || row < 0 || row >= rows) return -1;
  const i = col * rows + row;
  return i < lines ? i : -1;
}

/**
 * The menu in the headset, where the page can't be seen: a board that floats before the rider who
 * stopped at the helicopter. Looking at a line picks it; a trigger, a pinch or a raised hand takes it.
 */
export class HeliBoard {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly canvas = document.createElement('canvas');
  private readonly tex: THREE.CanvasTexture;
  private lines: readonly Line[] = [];
  private title = '';
  private at = 0;
  /** The way it hangs from the head, and whether it is on its way back in front of it. */
  private yaw = 0;
  private swing = false;
  private readonly p = new THREE.Vector3();
  private readonly d = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();

  constructor() {
    this.canvas.width = W;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, fog: false, toneMapped: false }));
    this.mesh.renderOrder = 60;
    this.mesh.visible = false;
  }

  get open(): boolean { return this.mesh.visible; }

  /** Up in front of the head, or (already up) other lines on it where it hangs. */
  show(title: string, lines: readonly Line[], head: THREE.Camera, at = 0): void {
    this.title = title;
    this.lines = lines;
    this.at = at;
    const rows = Math.ceil(lines.length / (lines.length > ROWS ? 2 : 1)), high = HEAD + rows * ROW + FOOT;
    if (this.canvas.height !== high) { this.canvas.height = high; this.tex.dispose(); }
    this.mesh.scale.set(WIDE, (WIDE * high) / W, 1);
    if (!this.open) {
      head.getWorldDirection(this.d);
      this.yaw = Math.atan2(this.d.x, this.d.z);
      this.swing = false;
      this.hang(head);
      this.mesh.visible = true;
    }
    this.draw();
  }

  hide(): void { this.mesh.visible = false; }

  /** At arm's length from the head, that way. */
  private hang(head: THREE.Camera): void {
    head.getWorldPosition(this.p);
    this.mesh.position.set(this.p.x + Math.sin(this.yaw) * AWAY, this.p.y - 0.05, this.p.z + Math.cos(this.yaw) * AWAY);
    this.mesh.lookAt(this.p.x, this.mesh.position.y, this.p.z);
  }

  /** The line looked at is the one picked. Looked away from for good, the board comes round after the eyes. */
  look(head: THREE.Camera, dt: number): void {
    if (!this.open) return;
    head.getWorldDirection(this.d);
    const off = Math.atan2(this.d.x, this.d.z) - this.yaw, turn = Math.atan2(Math.sin(off), Math.cos(off));
    if (Math.abs(turn) > 0.5) this.swing = true; else if (Math.abs(turn) < 0.04) this.swing = false;
    if (this.swing) this.yaw += turn * Math.min(1, dt * 5);
    this.hang(head);
    this.mesh.updateMatrixWorld();
    this.m.copy(this.mesh.matrixWorld).invert();
    head.getWorldPosition(this.p).applyMatrix4(this.m);
    head.getWorldDirection(this.d).transformDirection(this.m);
    if (this.d.z >= -1e-3) return;
    const k = this.p.z / -this.d.z, i = lineAt(this.p.x + this.d.x * k + 0.5, 0.5 - (this.p.y + this.d.y * k), this.lines.length);
    if (i < 0 || i === this.at || !this.lines[i]!.run) return;
    this.at = i;
    this.draw();
  }

  /** Take the line picked. */
  take(): void { this.lines[this.at]?.run?.(); }

  private draw(): void {
    const g = this.canvas.getContext('2d')!, H = this.canvas.height, n = this.lines.length, cols = n > ROWS ? 2 : 1, rows = Math.ceil(n / cols), wide = (W - PAD * 2) / cols;
    g.clearRect(0, 0, W, H);
    g.fillStyle = INK;
    g.beginPath(); g.moveTo(26, 0); g.lineTo(W, 0); g.lineTo(W - 26, H); g.lineTo(0, H); g.fill();
    g.textBaseline = 'middle';
    g.fillStyle = '#fff';
    g.font = '64px Anton, Impact, sans-serif';
    g.fillText(this.title.toUpperCase(), PAD + 14, HEAD / 2 + 6);
    this.lines.forEach((l, i) => {
      const x = PAD + Math.floor(i / rows) * wide, y = HEAD + (i % rows) * ROW, on = i === this.at;
      g.fillStyle = on ? 'rgba(93,255,59,0.16)' : 'rgba(255,255,255,0.06)';
      g.fillRect(x + 4, y + 5, wide - 8, ROW - 10);
      if (on) { g.fillStyle = GREEN; g.fillRect(x + 4, y + 5, 8, ROW - 10); }
      g.globalAlpha = l.run ? 1 : 0.45;
      g.fillStyle = on ? GREEN : '#fff';
      g.font = '600 36px system-ui, sans-serif';
      const vw = l.value ? g.measureText(l.value).width + 24 : 0;
      g.fillText(l.text, x + 30, y + ROW / 2 + 1, wide - 54 - vw);
      if (l.value) { g.fillStyle = '#fff'; g.textAlign = 'right'; g.fillText(l.value, x + wide - 24, y + ROW / 2 + 1); g.textAlign = 'left'; }
      g.globalAlpha = 1;
    });
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.font = '500 26px system-ui, sans-serif';
    g.fillText('Look at a line. Trigger, pinch or a raised hand takes it.', PAD + 14, H - FOOT / 2);
    this.tex.needsUpdate = true;
  }
}

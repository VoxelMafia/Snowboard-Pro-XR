import * as THREE from 'three';

/**
 * Text panel for VR prompts (calibration, safety, start hint, result card) and the diagnostics
 * read-out. Canvas-drawn, re-uploaded only when its content changes, always drawn on top.
 */
export class Panel {
  readonly mesh: THREE.Mesh;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private last = '';

  /** width/height in metres; the canvas is `px` wide with the same aspect. */
  constructor(readonly width = 1.2, readonly height = 0.45, private readonly px = 1024) {
    const c = document.createElement('canvas');
    c.width = px;
    c.height = Math.round((px * height) / width);
    this.ctx = c.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, fog: false, toneMapped: false }),
    );
    this.mesh.renderOrder = 50;
    this.mesh.visible = false;
  }

  /** A titled prompt: big title, body lines, optional progress bar (0..1), red when `warn`. */
  show(title: string, body: string, progress = -1, warn = false): void {
    const key = `${title}|${body}|${progress.toFixed(2)}|${warn}`;
    this.mesh.visible = true;
    if (key === this.last) return;
    this.last = key;
    const g = this.ctx;
    const w = g.canvas.width, h = g.canvas.height;
    const col = warn ? '#ff6b8a' : '#3ff4ff';
    this.frame(col);
    g.fillStyle = col;
    g.font = '700 56px system-ui, sans-serif';
    g.fillText(title, 40, 90);
    g.fillStyle = '#e8fbff';
    g.font = '500 38px system-ui, sans-serif';
    // Long texts are written smaller, so that every line stays on the panel (and above the bar).
    const lines = body.split('\n');
    let fit = Math.min(1, ((progress >= 0 ? h - 76 : h - 28) - 122) / (lines.length * 52));
    for (const line of lines) fit = Math.min(fit, (w - 80) / g.measureText(line).width);
    g.font = `500 ${Math.floor(38 * fit)}px system-ui, sans-serif`;
    let y = 122 + 38 * fit;
    for (const line of lines) { g.fillText(line, 40, y); y += 52 * fit; }
    if (progress >= 0) {
      g.fillStyle = 'rgba(63,244,255,0.25)';
      g.fillRect(40, h - 64, w - 80, 22);
      g.fillStyle = col;
      g.fillRect(40, h - 64, (w - 80) * Math.min(1, progress), 22);
    }
    this.tex.needsUpdate = true;
  }

  /** Plain monospace lines (diagnostics). */
  showLines(lines: readonly string[], fontPx = 26): void {
    const key = lines.join('\n');
    this.mesh.visible = true;
    if (key === this.last) return;
    this.last = key;
    const g = this.ctx;
    this.frame('#3ff4ff');
    g.fillStyle = '#e8fbff';
    g.font = `500 ${fontPx}px ui-monospace, Consolas, monospace`;
    let y = 22 + fontPx;
    for (const line of lines) { g.fillText(line, 24, y); y += Math.round(fontPx * 1.32); }
    this.tex.needsUpdate = true;
  }

  /** Custom drawing on the framed panel; `key` must change whenever the content does. */
  paint(key: string, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, border = '#3ff4ff'): void {
    this.mesh.visible = true;
    if (key === this.last) return;
    this.last = key;
    this.frame(border);
    draw(this.ctx, this.ctx.canvas.width, this.ctx.canvas.height);
    this.tex.needsUpdate = true;
  }

  hide(): void {
    this.mesh.visible = false;
  }

  private frame(col: string): void {
    const g = this.ctx;
    const w = g.canvas.width, h = g.canvas.height;
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(6,30,45,0.78)';
    g.fillRect(8, 8, w - 16, h - 16);
    g.strokeStyle = col;
    g.lineWidth = 6;
    g.strokeRect(8, 8, w - 16, h - 16);
  }
}

import * as THREE from 'three';

export interface HudData {
  edgeDeg: number;
  speedKmh: number;
  flow: number;
  carving: boolean;
  /** Latest trick callout (shown for a few seconds). */
  trick?: string;
  verdict?: string;
  points?: number;
  calloutAge?: number;
}

/**
 * Small translucent cyan/magenta holo panel that floats by the left hand. Canvas-drawn and
 * re-uploaded at a low fixed rate (10 Hz) to stay cheap on Quest.
 */
export class HoloHud {
  readonly mesh: THREE.Mesh;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private acc = 0;
  private flicker = 0;

  constructor() {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 300;
    this.ctx = c.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({
      map: this.tex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.117), mat);
    this.mesh.renderOrder = 10;
    const c2 = document.createElement('canvas');
    c2.width = 512;
    c2.height = 128;
    this.ctx2 = c2.getContext('2d')!;
    this.tex2 = new THREE.CanvasTexture(c2);
    this.tex2.colorSpace = THREE.SRGBColorSpace;
    this.callout = new THREE.Mesh(
      new THREE.PlaneGeometry(0.2, 0.05),
      new THREE.MeshBasicMaterial({ map: this.tex2, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false }),
    );
    this.callout.position.set(0, 0.088, 0);
    this.callout.renderOrder = 10;
    this.mesh.add(this.callout);
  }

  private readonly ctx2: CanvasRenderingContext2D;
  private readonly tex2: THREE.CanvasTexture;
  private readonly callout: THREE.Mesh;
  private lastCallout = '';

  private drawCallout(d: HudData): void {
    const show = d.trick !== undefined && (d.calloutAge ?? 99) < 3;
    const key = show ? `${d.trick}|${d.verdict}|${d.points}` : '';
    this.callout.visible = show;
    if (key === this.lastCallout) return;
    this.lastCallout = key;
    if (!show) return;
    const g = this.ctx2;
    g.clearRect(0, 0, 512, 128);
    const bail = d.verdict === 'BAIL';
    const col = bail ? '#ff4f6d' : '#3ff4ff';
    g.fillStyle = 'rgba(6,40,60,0.55)';
    g.fillRect(4, 4, 504, 120);
    g.strokeStyle = col;
    g.lineWidth = 4;
    g.strokeRect(4, 4, 504, 120);
    g.shadowColor = col;
    g.shadowBlur = 14;
    g.fillStyle = col;
    g.font = '700 40px system-ui, sans-serif';
    g.fillText((d.trick ?? '').toUpperCase().slice(0, 22), 20, 52);
    g.font = '600 28px system-ui, sans-serif';
    g.fillStyle = bail ? '#ff4f6d' : '#ff3fd6';
    g.fillText(`${d.verdict ?? ''}${d.points ? '  +' + d.points : ''}`, 20, 100);
    this.tex2.needsUpdate = true;
  }

  update(dt: number, d: HudData): void {
    this.acc += dt;
    this.flicker += dt;
    if (this.acc < 0.1) return;
    this.drawCallout(d);
    this.acc = 0;
    const g = this.ctx;
    const W = 512, H = 300;
    g.clearRect(0, 0, W, H);
    const cyan = '#3ff4ff', magenta = '#ff3fd6';
    g.lineJoin = 'round';
    g.shadowColor = cyan;
    g.shadowBlur = 18;
    // Panel body with a clipped corner.
    g.fillStyle = 'rgba(6,40,60,0.55)';
    g.strokeStyle = cyan;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(20, 30); g.lineTo(300, 30); g.lineTo(330, 10); g.lineTo(490, 10);
    g.lineTo(490, 250); g.lineTo(460, 280); g.lineTo(20, 280); g.closePath();
    g.fill();
    g.stroke();
    g.fillStyle = cyan;
    g.fillRect(20, 60, 8, 150);

    g.font = '600 34px system-ui, sans-serif';
    g.fillText(`EDGE ANGLE ${Math.round(Math.abs(d.edgeDeg))}°`, 50, 85);
    g.fillText(`SPEED ${Math.round(d.speedKmh)}`, 50, 140);
    g.font = '600 26px system-ui, sans-serif';
    g.fillText('FLOW MULTIPLIER', 50, 195);

    // Flow bar.
    g.shadowColor = magenta;
    g.fillStyle = 'rgba(255,63,214,0.25)';
    g.fillRect(50, 215, 300, 16);
    g.fillStyle = magenta;
    g.fillRect(50, 215, 300 * Math.min(1, (d.flow - 1) / 4), 16);
    g.font = '700 30px system-ui, sans-serif';
    g.fillText(`x${d.flow.toFixed(1)}`, 365, 232);

    // Edge gauge: arc fills with edge angle, cyan while carving, magenta while skidding.
    const cx = 420, cy = 120, r = 46;
    g.lineWidth = 8;
    g.strokeStyle = 'rgba(63,244,255,0.25)';
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = d.carving ? cyan : magenta;
    g.shadowColor = g.strokeStyle;
    g.beginPath();
    g.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + (Math.min(60, Math.abs(d.edgeDeg)) / 60) * Math.PI * 2);
    g.stroke();
    g.font = '600 22px system-ui, sans-serif';
    g.fillStyle = cyan;
    g.fillText(d.edgeDeg >= 0 ? 'TOE' : 'HEEL', cx - 24, cy + 8);
    this.tex.needsUpdate = true;
    (this.mesh.material as THREE.MeshBasicMaterial).opacity = 0.85 + 0.15 * Math.sin(this.flicker * 23);
  }
}

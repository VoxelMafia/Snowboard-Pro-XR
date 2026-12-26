import * as THREE from 'three';
import { points } from '../score/Competition';
import { between } from './Ladder';
import { MARKS_KM, type HeliPeak, type Progress, type SaveResult } from './Progress';

const W = 1024, H = 576;

/**
 * The card after pulling in at the car (never shown while riding): the run is saved, the row of
 * marks (2, 4, 8, 12, 16, 21, 42 km) fills up, the rider's level rises, and once the helicopter is open the peaks of the
 * range sit in a row to pick the next drop from. One canvas, shown as a page overlay on the flat
 * screen and as a floating card in the headset, so both play the same.
 *  - Desktop: left/right (or A/D, mouse wheel), Enter or click to fly.
 *  - Pad: stick or d-pad left/right, A to fly.
 *  - Headset: look at a peak; raise a hand, pinch or pull a trigger to fly.
 */
export class SaveCard {
  readonly canvas: HTMLCanvasElement | null;
  readonly dom: HTMLDivElement | null;
  readonly mesh: THREE.Mesh | null;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly tex: THREE.CanvasTexture | null;
  /** Selected peak (index into progress.peaks). */
  index = 0;
  visible = false;
  private res: SaveResult | null = null;
  private hint = '';
  private time = 0;
  private dirty = true;

  /** Seconds since the card came up. */
  get shownFor(): number { return this.visible ? this.time : 0; }

  constructor(private readonly progress: Progress) {
    if (typeof document === 'undefined') {
      this.canvas = null; this.dom = null; this.mesh = null; this.ctx = null; this.tex = null;
      return;
    }
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d');
    this.dom = document.createElement('div');
    Object.assign(this.dom.style, {
      position: 'fixed', left: '50%', bottom: '6vh', transform: 'translateX(-50%)', width: 'min(92vw, 880px)',
      opacity: '0', transition: 'opacity 0.6s ease', pointerEvents: 'none', zIndex: '5',
    });
    Object.assign(this.canvas.style, { width: '100%', height: 'auto', display: 'block', cursor: 'pointer' });
    this.dom.appendChild(this.canvas);
    document.body.appendChild(this.dom);
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.3, (1.3 * H) / W),
      new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, fog: false, toneMapped: false }),
    );
    this.mesh.renderOrder = 60;
    this.mesh.visible = false;
  }

  get peaks(): readonly HeliPeak[] {
    return this.progress.peaks;
  }

  /** Highest selectable index: every unlocked peak. */
  private get maxIndex(): number {
    let m = 0;
    this.peaks.forEach((p, i) => { if (this.progress.unlocked(p)) m = i; });
    return m;
  }

  /** The peak the next run flies to. */
  get choice(): HeliPeak {
    const p = this.peaks[this.index]!;
    return this.progress.unlocked(p) ? p : this.peaks[0]!;
  }

  show(res: SaveResult, hint: string, vr: boolean): void {
    this.res = res;
    this.hint = hint;
    this.visible = true;
    this.time = 0;
    // Default pick: a peak just unlocked, else the one flown last.
    const fresh = res.unlocked.length ? res.unlocked[res.unlocked.length - 1]! : this.progress.peak;
    this.index = Math.max(0, this.peaks.indexOf(fresh));
    this.dirty = true;
    if (this.dom) {
      this.dom.style.opacity = vr ? '0' : '1';
      this.dom.style.pointerEvents = vr ? 'none' : 'auto';
    }
    if (this.mesh) this.mesh.visible = vr;
  }

  hide(): void {
    this.visible = false;
    this.res = null;
    if (this.dom) { this.dom.style.opacity = '0'; this.dom.style.pointerEvents = 'none'; }
    if (this.mesh) this.mesh.visible = false;
  }

  move(d: number): void {
    if (!this.progress.heliOpen) return;
    const i = Math.max(0, Math.min(this.maxIndex, this.index + d));
    if (i !== this.index) { this.index = i; this.dirty = true; }
  }

  /** Headset: the peak tile the rider looks at, from the head's yaw off the card's centre (rad, + = right). */
  lookAt(yawOff: number): void {
    if (!this.progress.heliOpen) return;
    // The row is centred on the card: one tile per ~6 degrees of head turn.
    const n = this.peaks.length, i = Math.round((n - 1) / 2 + yawOff / 0.105);
    this.setIndex(Math.max(0, Math.min(this.maxIndex, i)));
  }

  /** Desktop click: which tile was hit (canvas x in 0..1), or -1. */
  tileAt(fx: number, fy: number): number {
    if (fy < 300 / H || fy > 520 / H) return -1;
    const n = this.peaks.length, tw = (W - 80) / n;
    const i = Math.floor((fx * W - 40) / tw);
    return i >= 0 && i < n && this.progress.unlocked(this.peaks[i]!) ? i : -1;
  }

  setIndex(i: number): void {
    if (i < 0 || i > this.maxIndex || i === this.index) return;
    this.index = i;
    this.dirty = true;
  }

  update(dt: number): void {
    if (!this.visible || !this.ctx) return;
    this.time += dt;
    // The new pip pulses for a few seconds: redraw at ~15 Hz while it does.
    const pulsing = this.res?.levelUp && this.time < 4;
    if (pulsing && Math.floor(this.time * 15) !== Math.floor((this.time - dt) * 15)) this.dirty = true;
    if (this.dirty) { this.draw(); this.dirty = false; }
  }

  private draw(): void {
    const g = this.ctx!, res = this.res;
    if (!res) return;
    g.clearRect(0, 0, W, H);
    // Glassy dark card, warm edge light like the low sun.
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, 'rgba(14,24,42,0.86)');
    bg.addColorStop(1, 'rgba(10,16,30,0.92)');
    g.fillStyle = bg;
    roundRect(g, 4, 4, W - 8, H - 8, 26);
    g.fill();
    g.strokeStyle = 'rgba(255,196,120,0.55)';
    g.lineWidth = 3;
    g.stroke();
    // Title.
    g.fillStyle = '#fff4e2';
    g.font = '800 58px system-ui, sans-serif';
    const up = res.rank > res.from;
    g.fillText(up ? `LEVEL ${res.rank}` : 'RUN SAVED', 40, 84);
    // What the level brought to wear (its peaks say so themselves, below).
    const looks = between(res.from, res.rank).filter((r) => r.kind !== 'peak').map((r) => r.text).join(', ');
    if (looks) {
      g.fillStyle = '#ffb347';
      g.font = '700 26px system-ui, sans-serif';
      g.textAlign = 'right';
      g.fillText(`New: ${looks}`, W - 40, 84, W - 480);
      g.textAlign = 'left';
    }
    g.font = '500 28px system-ui, sans-serif';
    g.fillStyle = '#ffd59a';
    const km = (res.distance / 1000).toFixed(1);
    g.fillText(`${up ? 'Run saved at the car  ·  ' : ''}${km} km  ·  +${points(res.earned)} rider points${up ? '' : `  ·  Level ${res.rank}`}`, 42, 126);
    // Ladder.
    const x0 = 70, x1 = W - 70, y = 196;
    g.strokeStyle = 'rgba(255,255,255,0.18)';
    g.lineWidth = 6;
    g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
    MARKS_KM.forEach((m, i) => {
      const x = x0 + ((x1 - x0) * i) / (MARKS_KM.length - 1);
      const done = i < res.level;
      const fresh = res.levelUp && i === res.level - 1;
      const pulse = fresh ? 1 + 0.25 * Math.sin(this.time * 8) * Math.max(0, 1 - this.time / 4) : 1;
      g.beginPath();
      g.arc(x, y, 17 * pulse, 0, Math.PI * 2);
      g.fillStyle = done ? (fresh ? '#ffb347' : '#ff8a3d') : 'rgba(255,255,255,0.12)';
      g.fill();
      g.lineWidth = 3;
      g.strokeStyle = done ? '#ffe2b8' : 'rgba(255,255,255,0.35)';
      g.stroke();
      g.fillStyle = done ? '#fff4e2' : 'rgba(255,255,255,0.55)';
      g.font = '700 22px system-ui, sans-serif';
      const label = `${m} km`;
      g.fillText(label, x - g.measureText(label).width / 2, y + 48);
    });
    // Heli row.
    if (!this.progress.heliOpen) {
      g.fillStyle = 'rgba(255,255,255,0.7)';
      g.font = '500 26px system-ui, sans-serif';
      g.fillText('Save a run at the car to open the helicopter.', 40, 340);
    } else {
      g.fillStyle = '#9fe8ff';
      g.font = '800 26px system-ui, sans-serif';
      g.fillText(res.heliUnlocked ? 'HELICOPTER UNLOCKED  ·  pick a peak' : 'HELI  ·  pick a peak', 40, 282);
      const n = this.peaks.length, tw = (W - 80) / n;
      this.peaks.forEach((p, i) => {
        const x = 40 + i * tw, open = this.progress.unlocked(p), sel = i === this.index;
        const isNew = res.unlocked.includes(p);
        g.fillStyle = sel ? 'rgba(63,244,255,0.22)' : open ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.03)';
        roundRect(g, x + 4, 300, tw - 8, 210, 14);
        g.fill();
        if (sel) { g.strokeStyle = '#3ff4ff'; g.lineWidth = 4; g.stroke(); }
        // A little jagged peak per tile, taller and sharper for the wilder peaks.
        const cx = x + tw / 2, base = 404, top = 334 - p.level * 3, hw = tw / 2 - 12;
        g.beginPath();
        g.moveTo(cx - hw, base);
        const pts = [[-0.62, 0.55], [-0.45, 0.6], [-0.3, 0.3], [-0.16, 0.38], [0, 0], [0.12, 0.22], [0.2, 0.16], [0.4, 0.5], [0.55, 0.45]];
        for (const [fx, fy] of pts) g.lineTo(cx + fx! * hw, top + fy! * (base - top));
        g.lineTo(cx + hw, base);
        g.closePath();
        g.fillStyle = open ? (sel ? '#e9f6ff' : '#b8c8dc') : 'rgba(255,255,255,0.15)';
        g.fill();
        g.fillStyle = open ? '#ffffff' : 'rgba(255,255,255,0.4)';
        g.font = `${sel ? 800 : 600} 17px system-ui, sans-serif`;
        wrap(g, p.name, cx, 432, tw - 16, 20);
        g.font = '600 15px system-ui, sans-serif';
        g.fillStyle = open ? (isNew ? '#ffb347' : 'rgba(255,255,255,0.6)') : 'rgba(255,255,255,0.35)';
        const tag = !open ? `Level ${p.level + 1}` : isNew ? 'NEW' : p.level === 0 ? 'Home' : '';
        if (tag) g.fillText(tag, cx - g.measureText(tag).width / 2, 494);
      });
      // What lies below the picked peak.
      const c = this.choice;
      g.fillStyle = 'rgba(255,255,255,0.8)';
      g.font = '500 20px system-ui, sans-serif';
      g.fillText(c.blurb, 40, 545);
    }
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.font = '500 18px system-ui, sans-serif';
    const hw = g.measureText(this.hint).width;
    g.fillText(this.hint, W - 40 - hw, 545);
    if (this.tex) this.tex.needsUpdate = true;
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Centered text, wrapped onto two lines if it is too wide. */
function wrap(g: CanvasRenderingContext2D, text: string, cx: number, y: number, max: number, lh: number): void {
  if (g.measureText(text).width <= max) { g.fillText(text, cx - g.measureText(text).width / 2, y); return; }
  const words = text.split(' ');
  const a = words.slice(0, Math.ceil(words.length / 2)).join(' '), b = words.slice(Math.ceil(words.length / 2)).join(' ');
  g.fillText(a, cx - g.measureText(a).width / 2, y);
  g.fillText(b, cx - g.measureText(b).width / 2, y + lh);
}

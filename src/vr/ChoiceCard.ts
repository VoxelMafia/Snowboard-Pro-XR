import { Panel } from './Panel';

export interface Choice<K extends string = string> { key: K; text: string }
type Head = { x: number; y: number; z: number; fx: number; fz: number; fy?: number };

/** Seconds of looking at a line that choose it (for a player with no hands or controllers in sight), and the wait before that starts. */
const DWELL = 2.5, SETTLE = 1;
const W = 1.3, H = 0.95;
/** Top of the first line and height of each, as shares of the card's height: for up to three answers, and for four. */
const THREE_OR_LESS = { top: 0.46, line: 0.17 }, FOUR = { top: 0.36, line: 0.15 };

/**
 * A question in the headset: a title, a few words and up to four big answers. Look at an answer and
 * pinch, pull a trigger or press A; or simply keep looking at it. The card hangs still in the room.
 */
export class ChoiceCard<K extends string> {
  readonly panel = new Panel(W, H, 1024);
  private choices: readonly Choice<K>[] = [];
  private title = '';
  private body = '';
  private at = -1;
  private looked = 0;
  private age = 0;
  private placed = false;
  private yaw = 0;
  private asked = false;

  get open(): boolean { return this.choices.length > 0; }
  private get rows(): { readonly top: number; readonly line: number } { return this.choices.length > 3 ? FOUR : THREE_OR_LESS; }

  show(title: string, body: string, choices: readonly Choice<K>[]): void {
    this.title = title; this.body = body; this.choices = choices;
    this.at = -1; this.looked = this.age = 0;
    this.placed = this.asked = false;
    this.panel.mesh.renderOrder = 110; // over the dark
  }

  close(): void { this.choices = []; this.panel.hide(); }

  /** A pinch, trigger or button: take the answer being looked at. */
  press(): void { if (this.age > 0.4) this.asked = true; }

  /** Every frame, in room space. Returns the answer once it is given. */
  update(dt: number, h: Head): K | null {
    if (!this.open) return null;
    const m = this.panel.mesh;
    if (!this.placed) {
      this.placed = true;
      this.yaw = Math.atan2(h.fx, h.fz);
      // Looking straight on lands on the title, so nothing is chosen by just sitting there.
      m.position.set(h.x + h.fx * 1.6, h.y - 0.3, h.z + h.fz * 1.6);
      m.rotation.set(0, this.yaw + Math.PI, 0);
    }
    this.age += dt;
    const at = this.lineAt(h);
    if (at !== this.at) { this.at = at; this.looked = 0; }
    else if (at >= 0 && this.age > SETTLE) this.looked += dt;
    const picked = at >= 0 && (this.asked || this.looked >= DWELL) ? this.choices[at]!.key : null;
    this.asked = false;
    if (picked) { this.close(); return picked; }
    this.draw();
    return null;
  }

  /** Index of the answer the head points at, or -1. */
  private lineAt(h: Head): number {
    const m = this.panel.mesh.position, fy = h.fy ?? 0, c = Math.sqrt(Math.max(0, 1 - fy * fy));
    const nx = Math.sin(this.yaw), nz = Math.cos(this.yaw);
    const along = (h.fx * nx + h.fz * nz) * c;
    if (along < 0.1) return -1;
    const t = ((m.x - h.x) * nx + (m.z - h.z) * nz) / along;
    const side = (h.x + h.fx * c * t - m.x) * nz - (h.z + h.fz * c * t - m.z) * nx;
    const down = 0.5 - (h.y + fy * t - m.y) / H;
    const { top, line } = this.rows, i = Math.floor((down - top) / line);
    return Math.abs(side) < W / 2 && down >= top && i < this.choices.length ? i : -1;
  }

  private draw(): void {
    const { top, line } = this.rows, fill = Math.round((this.looked / DWELL) * 25) / 25;
    this.panel.paint(`${this.title}|${this.body}|${this.at}|${fill}|${this.choices.map((c) => c.text).join('|')}`, (g, w, h) => {
      g.fillStyle = '#e8fbff';
      g.font = '700 60px system-ui, sans-serif';
      g.fillText(this.title, 48, 96);
      g.fillStyle = '#b9d3dd';
      g.font = '500 36px system-ui, sans-serif';
      this.body.split('\n').forEach((text, i) => g.fillText(text, 48, 158 + i * 48, w - 96));
      this.choices.forEach((c, i) => {
        const y = h * (top + line * i) + 6, lh = h * line - 14, on = i === this.at;
        g.fillStyle = on ? 'rgba(63,244,255,0.22)' : 'rgba(255,255,255,0.08)';
        g.fillRect(40, y, w - 80, lh);
        if (on) {
          g.fillStyle = 'rgba(63,244,255,0.4)';
          g.fillRect(40, y, (w - 80) * Math.min(1, fill), lh);
          g.strokeStyle = '#3ff4ff'; g.lineWidth = 5;
          g.strokeRect(40, y, w - 80, lh);
        }
        g.fillStyle = '#ffffff';
        g.font = '600 42px system-ui, sans-serif';
        g.fillText(c.text, 72, y + lh / 2 + 15);
      });
    }, '#55707f');
  }
}

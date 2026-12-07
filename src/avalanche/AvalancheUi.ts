import * as THREE from 'three';
import { Panel } from '../vr/Panel';
import { TRAP_TEXT } from './SlopeHazard';
import type { Line } from './LineChoice';
import type { SummitGuide } from './SummitGuide';
import { DANGER_COLOURS, DANGER_NAMES, SECTOR_NAMES, type Snowpack } from './Snowpack';

/**
 * The summit's go/no-go boards, the same in the headset and on the screen: the bulletin to the
 * left of the fall line, a small label floating over each line, and the hover card for the line
 * under the gaze on the right. World-placed around the eye, drawn on top, gone the moment the rider drops in.
 */
const CYAN = '#3ff4ff', TEXT = '#e8fbff', DIM = '#9fc6cf', GO = '#5dff9a', NOGO = '#ff6b8a';

export class AvalancheUi {
  readonly group = new THREE.Group();
  private readonly bulletin = new Panel(1.25, 0.86, 900);
  private readonly card = new Panel(1.05, 0.78, 820);
  private readonly labels = [new Panel(0.62, 0.15, 520), new Panel(0.62, 0.15, 520), new Panel(0.62, 0.15, 520)];
  private readonly eye = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  /** Distance scale: 1 in the headset, closer on a flat screen where the field of view is wide and pixels are few. */
  private near = 1;

  constructor() {
    this.group.add(this.bulletin.mesh, this.card.mesh, ...this.labels.map((l) => l.mesh));
    this.group.visible = false;
  }

  hide(): void {
    this.group.visible = false;
  }

  /**
   * Draw and place everything for this frame. `fallYaw` is the downhill yaw, `bearings` each
   * line's yaw from the rider; `camera` gives the eye; `near` scales every distance.
   */
  update(camera: THREE.Camera, sp: Snowpack, lines: readonly Line[], bearings: readonly number[], fallYaw: number, guide: SummitGuide, prompt: string, near = 1): void {
    this.near = near;
    this.group.visible = true;
    camera.getWorldPosition(this.eye);
    this.place(this.bulletin.mesh, fallYaw + 0.62, 3.2, 0.15);
    this.drawBulletin(sp, prompt);
    const showLines = guide.step !== 'read';
    for (let i = 0; i < this.labels.length; i++) {
      const lab = this.labels[i]!;
      if (!showLines || i >= lines.length) { lab.hide(); continue; }
      this.place(lab.mesh, bearings[i]!, 4, -1.15);
      const hot = guide.hover === i, seen = guide.seen(i);
      lab.paint(`${lines[i]!.name}|${hot}|${seen}`, (g, w, h) => {
        g.fillStyle = hot ? CYAN : TEXT;
        g.font = '700 48px system-ui, sans-serif';
        g.fillText(`${String.fromCharCode(65 + i)}  ${lines[i]!.name}`, 26, h / 2 + 17);
        if (seen) { g.fillStyle = CYAN; g.fillText('✓', w - 70, h / 2 + 17); }
      }, hot ? CYAN : 'rgba(63,244,255,0.45)');
    }
    const h = guide.hover;
    if (showLines && h !== null && lines[h]) {
      // Mirrors the bulletin on the right, so it never covers the lines being compared.
      this.place(this.card.mesh, fallYaw - 0.62, 3.2, 0.15);
      this.drawCard(sp, lines[h]!, String.fromCharCode(65 + h));
    } else this.card.hide();
  }

  private place(mesh: THREE.Object3D, yaw: number, dist: number, dy: number): void {
    // yaw 0 faces -Z, positive turns toward -X (as Stance.yawOf).
    const d = dist * this.near;
    this.at.set(this.eye.x - Math.sin(yaw) * d, this.eye.y + dy * this.near, this.eye.z - Math.cos(yaw) * d);
    mesh.position.copy(this.at);
    mesh.lookAt(this.eye);
  }

  private drawBulletin(sp: Snowpack, prompt: string): void {
    const key = `${sp.day}|${sp.danger}|${prompt}`;
    this.bulletin.paint(key, (g, w, h) => {
      g.fillStyle = CYAN;
      g.font = '700 46px system-ui, sans-serif';
      g.fillText('AVALANCHE BULLETIN', 36, 76);
      g.fillStyle = DIM;
      g.font = '500 30px system-ui, sans-serif';
      g.fillText(`Today · run ${sp.day + 1}`, w - 250, 76);
      // Danger level: the European scale's colour, number and word.
      const col = DANGER_COLOURS[sp.danger]!;
      g.fillStyle = col;
      g.fillRect(36, 104, 120, 120);
      g.fillStyle = sp.danger >= 4 ? '#fff' : '#111';
      g.font = '800 88px system-ui, sans-serif';
      g.fillText(String(sp.danger), 70, 196);
      g.fillStyle = TEXT;
      g.font = '700 44px system-ui, sans-serif';
      g.fillText(`${DANGER_NAMES[sp.danger]} danger`, 180, 150);
      g.font = '500 32px system-ui, sans-serif';
      g.fillStyle = DIM;
      g.fillText(`Problem: ${sp.problem}`, 180, 200);
      // Facts, left column.
      g.fillStyle = TEXT;
      g.font = '500 32px system-ui, sans-serif';
      const wind = ['calm', 'light', 'moderate', 'strong'][sp.windStrength]!;
      const facts = [
        `New snow: ${sp.newSnowCm} cm in 48 h`,
        `Wind: ${wind}${sp.windStrength ? ` from ${SECTOR_NAMES[sp.windFrom]}` : ''}`,
        `Signs: ${sp.signs.length ? sp.signs.join(', ') : 'none seen'}`,
        `Worst: ${sp.elevation}`,
      ];
      let y = 280;
      for (const f of facts) { g.fillText(f, 36, y); y += 46; }
      g.fillStyle = DIM;
      g.font = '500 26px system-ui, sans-serif';
      g.fillText('Loaded aspects in colour on the rose →', 36, y + 6);
      this.rose(g, w - 170, 360, 120, sp.loaded, col);
      // The guide line: what to do now.
      g.fillStyle = 'rgba(63,244,255,0.16)';
      g.fillRect(24, h - 120, w - 48, 92);
      g.fillStyle = CYAN;
      g.font = '600 32px system-ui, sans-serif';
      wrapText(g, prompt, 40, h - 82, w - 80, 38);
    });
  }

  private rose(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, loaded: readonly boolean[], col: string): void {
    for (let i = 0; i < 8; i++) {
      // Sector i centred on bearing i*45 clockwise from north (up on the card).
      const a0 = ((i * 45 - 22.5 - 90) * Math.PI) / 180, a1 = ((i * 45 + 22.5 - 90) * Math.PI) / 180;
      g.beginPath();
      g.moveTo(cx, cy);
      g.arc(cx, cy, r, a0, a1);
      g.closePath();
      g.fillStyle = loaded[i] ? col : 'rgba(232,251,255,0.12)';
      g.fill();
      g.strokeStyle = 'rgba(6,30,45,0.9)';
      g.lineWidth = 3;
      g.stroke();
      const am = (a0 + a1) / 2;
      g.fillStyle = TEXT;
      g.font = '600 24px system-ui, sans-serif';
      const t = SECTOR_NAMES[i]!;
      g.fillText(t, cx + Math.cos(am) * (r + 26) - g.measureText(t).width / 2, cy + Math.sin(am) * (r + 26) + 9);
    }
  }

  private drawCard(sp: Snowpack, line: Line, letter: string): void {
    const p = line.profile;
    const key = `${letter}|${line.name}|${sp.day}`;
    this.card.paint(key, (g, w) => {
      g.fillStyle = CYAN;
      g.font = '700 46px system-ui, sans-serif';
      g.fillText(`${letter}  ${line.name}`, 32, 70);
      const deg = Math.round(p.steepestDeg);
      const loaded = sp.loaded[p.aspect] ?? false;
      const rows: [string, string, boolean][] = [
        [`Steepest ${deg}°`, deg >= 30 ? 'over 30°: steep enough to slide' : 'under 30°: slabs rarely release', deg >= 30],
        [`Faces ${SECTOR_NAMES[p.aspect]}`, loaded ? `loaded aspect today (${sp.problem})` : 'not a loaded aspect today', loaded],
        [p.convexity > 0.35 ? 'Convex rollover' : 'Even pitch', p.convexity > 0.35 ? 'snow stretched over the bulge' : 'no rollover to trigger', p.convexity > 0.35],
        ['Below', TRAP_TEXT[p.trap], p.trap !== 'none'],
        ['Escape', p.escape ? 'ridge or flat to the side' : 'none: committed once in', !p.escape],
      ];
      let y = 140, flags = 0;
      for (const [a, b, bad] of rows) {
        if (bad) flags++;
        g.fillStyle = bad ? NOGO : GO;
        g.beginPath(); g.arc(46, y - 12, 11, 0, Math.PI * 2); g.fill();
        g.fillStyle = TEXT;
        g.font = '700 32px system-ui, sans-serif';
        g.fillText(a, 72, y);
        g.fillStyle = DIM;
        g.font = '500 28px system-ui, sans-serif';
        g.fillText(b, 72, y + 34);
        y += 82;
      }
      g.fillStyle = flags >= 3 ? NOGO : flags >= 2 ? '#ffcf5d' : GO;
      g.font = '700 32px system-ui, sans-serif';
      g.fillText(`Red flags: ${flags} of 5  ·  danger ${sp.danger}`, 32, y + 6);
      void w;
    }, CYAN);
  }
}

function wrapText(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number): void {
  let line = '';
  for (const word of text.split(' ')) {
    const t = line ? `${line} ${word}` : word;
    if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lh; line = word; } else line = t;
  }
  if (line) g.fillText(line, x, y);
}

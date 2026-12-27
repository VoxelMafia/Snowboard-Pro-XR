import * as THREE from 'three';
import './score.css';
import { LIST, type Competition, type Words } from './Competition';
import { RollingPoints, digitsOf } from './RollingPoints';

/** How far from the eyes the headset's points float, up and to the right, m. */
const DEPTH = 1.7;
const BOARD_W = 640, BOARD_H = 352;
/** Anton (SIL OFL, bundled in ./fonts): heavy condensed sports type for points and trick names. */
const FONT = 'Anton, Impact, system-ui, sans-serif';
const LIST_FONT = 'system-ui, sans-serif';

function el(tag: string, className: string, parent: HTMLElement): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  parent.appendChild(e);
  return e;
}

/** Digits of the page's counter, and the steps the combo's hairline runs down in (written out once: no text is made while riding). */
const PLACES = 9, STEPS = 90;
const BAR = Array.from({ length: STEPS + 1 }, (_, i) => `scaleX(${(i / STEPS).toFixed(3)})`);
const ROLL = Array.from({ length: 10 }, (_, i) => `translateY(${(-i * 1.7).toFixed(1)}em)`);

/**
 * Points (always; the digits roll to a new number and glow gold for a moment), the combo being
 * built with a gold hairline that runs down with the time left to link the next trick, and, in a room,
 * the short leaderboard: small glowing white type with nothing behind it. (The names of the tricks
 * stand out on the mountain: TrickWords.) On a screen it is page text, rolled by the browser's own
 * transitions; in the headset, where the page isn't drawn, a rolling counter and a painted quad ride with
 * the head. Either is written only when the words change (Competition counts that).
 */
export class ScoreHud {
  /** The headset's counter and board: put this on the camera. */
  readonly group = new THREE.Group();
  private readonly root: HTMLElement;
  private readonly pts: HTMLElement;
  /** The rolling digits, units first: their cells and the strips that slide in them; and the same place for a text that is no number (a clock). */
  private readonly places: HTMLElement[] = [];
  private readonly strips: HTMLElement[] = [];
  private readonly plain: HTMLElement;
  private readonly times: HTMLElement;
  private readonly sum: HTMLElement;
  private readonly bar: HTMLElement;
  private barStep = -1;
  private readonly digits = new Uint8Array(PLACES);
  private flips = 0;
  private lastPoints = '0';
  private lastQuad = '0';
  private readonly commas: HTMLElement[] = [];
  private readonly rows: HTMLElement[] = [];
  private readonly cells: HTMLElement[] = [];
  private readonly boardG: CanvasRenderingContext2D;
  private readonly boardTex: THREE.CanvasTexture;
  private readonly boardMesh: THREE.Mesh;
  private readonly rolling: RollingPoints;
  /** What each of the two has drawn last. */
  private pageVersion = -1;
  private quadVersion = -1;
  private last = 0;
  private pageOn = false;
  /** Whose words were drawn last. */
  private words: Words | null = null;

  constructor(private readonly c: Competition) {
    this.root = el('div', 'score-hud', document.body);
    this.root.hidden = true;
    this.pts = el('div', 'pts', this.root);
    for (let i = PLACES - 1; i >= 0; i--) {
      if (i % 3 === 2 && i < PLACES - 1) this.commas.push(el('span', 'comma', this.pts));
      const cell = el('span', 'place', this.pts), strip = el('span', 'strip', cell);
      for (let d = 0; d < 10; d++) el('i', '', strip).textContent = String(d);
      this.places[i] = cell; this.strips[i] = strip;
      cell.style.setProperty('--turn', `${i * 45}ms`);
    }
    for (const c of this.commas) c.textContent = ',';
    this.plain = el('span', 'plain', this.pts);
    const sub = el('div', 'sub', this.root);
    this.times = el('b', '', sub);
    this.sum = el('span', '', sub);
    this.bar = el('div', 'bar', this.root);
    this.bar.style.transform = BAR[0]!;
    const list = el('div', 'list', this.root);
    for (let i = 0; i < LIST; i++) {
      const row = el('div', 'row', list);
      row.hidden = true;
      this.rows.push(row);
      for (let k = 0; k < 3; k++) this.cells.push(el('span', '', row));
    }
    // The headset's canvases are drawn once per change: draw them again when the display font arrives.
    void document.fonts.load(`64px ${FONT}`).then(() => { this.quadVersion = -1; this.rolling.paint(); });

    const quad = (w: number, h: number, width: number): { g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, (width * h) / w), mat);
      mesh.renderOrder = 48;
      this.group.add(mesh);
      return { g: canvas.getContext('2d')!, tex, mesh, mat };
    };
    const board = quad(BOARD_W, BOARD_H, 0.64);
    // About 18 degrees right and 10 up, clear of the slope ahead and of the words standing on it.
    board.mesh.position.set(0.56, 0.3, -DEPTH);
    this.rolling = new RollingPoints(0.058, (g, text, x, y) => { g.font = `400 76px ${FONT}`; this.glow(g, text, x, y, 10); });
    this.rolling.mesh.position.set(0.86, 0.405, -DEPTH + 0.002);
    this.group.add(this.rolling.mesh);
    this.boardG = board.g; this.boardTex = board.tex; this.boardMesh = board.mesh;
    this.group.visible = false;
  }

  /** Once a frame. `time` in seconds (any steady clock); `page`: show the page text; `quads`: show the headset's. */
  update(time: number, page: boolean, quads: boolean): void {
    const c = this.c, dt = Math.min(0.1, Math.max(0, time - this.last));
    this.last = time;
    if (page !== this.pageOn) {
      this.pageOn = page;
      this.root.hidden = !page;
    }
    this.group.visible = quads;
    const w = c.over ?? c;
    if (w !== this.words) { this.words = w; this.pageVersion = this.quadVersion = -1; }
    const left = c.chainLeft;
    if (page) {
      if (this.pageVersion !== w.version) { this.pageVersion = w.version; this.writePage(w); }
      const step = Math.ceil(left * STEPS);
      if (step !== this.barStep) { this.barStep = step; this.bar.style.transform = BAR[step]!; }
    }
    if (quads) {
      if (this.quadVersion !== w.version) { this.quadVersion = w.version; this.paintBoard(w); }
      this.rolling.update(dt, left);
    }
  }

  private writePage(c: Words): void {
    const n = digitsOf(c.pointsText, this.digits);
    this.pts.classList.toggle('counts', n > 0);
    if (n > 0) {
      for (let i = 0; i < PLACES; i++) {
        this.places[i]!.classList.toggle('on', i < n);
        this.strips[i]!.style.transform = ROLL[i < n ? this.digits[i]! : 0]!;
      }
      // (written highest first: 6 to 8, then 3 to 5)
      for (let i = 0; i < this.commas.length; i++) this.commas[i]!.classList.toggle('on', n > (this.commas.length - i) * 3);
    } else this.plain.textContent = c.pointsText;
    // More points than before: gold for a moment. (Two names for the one animation: changing the name starts it again.)
    if (n > 0 && c.pointsText !== this.lastPoints && c.pointsText !== '0') this.pts.dataset['won'] = String(this.flips ^= 1);
    this.lastPoints = c.pointsText;
    const cut = c.comboText.startsWith('x') ? c.comboText.indexOf('  ') : -1;
    this.times.textContent = cut > 0 ? c.comboText.slice(0, cut) : '';
    this.sum.textContent = cut > 0 ? c.comboText.slice(cut + 2) : c.comboText || c.bestText;
    for (let i = 0; i < LIST; i++) {
      const row = this.rows[i]!, on = i < c.listCount;
      row.hidden = !on;
      if (!on) continue;
      row.classList.toggle('me', i === c.listMine);
      this.cells[i * 3]!.textContent = c.listRank[i]!;
      this.cells[i * 3 + 1]!.textContent = c.listName[i]!;
      this.cells[i * 3 + 2]!.textContent = c.listPoints[i]!;
    }
  }

  /** White type: drop shadow and blue under-glow, a thick dark outline, then the white face with its own glow. */
  private glow(g: CanvasRenderingContext2D, text: string, x: number, y: number, line = 0): void {
    g.shadowColor = 'rgba(30, 95, 180, 0.9)';
    g.shadowBlur = 18;
    g.fillText(text, x, y);
    if (line > 0) {
      g.lineJoin = 'round';
      g.lineWidth = line;
      g.strokeStyle = '#0b1a2e';
      g.shadowColor = 'rgba(0, 0, 0, 0.75)';
      g.shadowBlur = line;
      g.shadowOffsetY = line * 0.6;
      g.strokeText(text, x, y);
      g.shadowOffsetY = 0;
    }
    g.shadowColor = 'rgba(255, 255, 255, 0.9)';
    g.shadowBlur = 7;
    g.fillText(text, x, y);
  }

  private paintBoard(c: Words): void {
    const g = this.boardG, right = BOARD_W - 20;
    g.clearRect(0, 0, BOARD_W, BOARD_H);
    g.fillStyle = '#fff';
    g.globalAlpha = 1;
    g.textAlign = 'right';
    g.font = `400 66px ${FONT}`;
    const rolls = this.rolling.set(c.pointsText, c.pointsText !== this.lastQuad && c.pointsText !== '0');
    this.lastQuad = c.pointsText;
    if (!rolls) this.glow(g, c.pointsText, right, 72, 9);
    g.font = `400 36px ${FONT}`;
    this.glow(g, c.comboText || c.bestText, right, 116, 6);
    for (let i = 0; i < c.listCount; i++) {
      const y = 160 + i * 40, me = i === c.listMine;
      g.globalAlpha = me ? 1 : 0.75;
      g.font = `${me ? 700 : 600} 30px ${LIST_FONT}`;
      g.textAlign = 'right';
      this.glow(g, c.listPoints[i]!, right, y);
      this.glow(g, c.listRank[i]!, 196, y);
      g.textAlign = 'left';
      this.glow(g, c.listName[i]!, 212, y);
    }
    this.boardTex.needsUpdate = true;
  }
}

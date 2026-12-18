import * as THREE from 'three';
import './score.css';
import { LIST, type Competition } from './Competition';

/** Seconds a trick's name stays, and the seconds it then takes to fade. */
const SHOW = 2, FADE = 0.6;
/** Where the headset's two quads float, metres from the eyes (camera space): the points up and to the right, the trick name up in the middle. */
const DEPTH = 1.7;
const BOARD_W = 640, BOARD_H = 352, TRICK_W = 1024, TRICK_H = 112;
const FONT = 'system-ui, sans-serif';

function el(tag: string, className: string, parent: HTMLElement): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  parent.appendChild(e);
  return e;
}

/**
 * Points (always), the trick just landed (two seconds, then it fades) and, in a room, the short
 * leaderboard: small glowing white type with nothing behind it. On a screen it is page text; in
 * the headset, where the page isn't drawn, the same words are painted on two quads that ride with
 * the head. Either is written only when the words change (Competition counts that); per frame
 * there are a few comparisons and one opacity.
 */
export class ScoreHud {
  /** The headset's quads: put this on the camera. */
  readonly group = new THREE.Group();
  private readonly root: HTMLElement;
  private readonly pts: HTMLElement;
  private readonly sub: HTMLElement;
  private readonly rows: HTMLElement[] = [];
  private readonly cells: HTMLElement[] = [];
  private readonly trick: HTMLElement;
  private readonly trickName: HTMLElement;
  private readonly trickPlus: HTMLElement;
  private readonly boardG: CanvasRenderingContext2D;
  private readonly trickG: CanvasRenderingContext2D;
  private readonly boardTex: THREE.CanvasTexture;
  private readonly trickTex: THREE.CanvasTexture;
  private readonly trickMat: THREE.MeshBasicMaterial;
  /** What each of the two has drawn last. */
  private pageVersion = -1;
  private pageSeq = 0;
  private quadVersion = -1;
  private quadSeq = 0;
  private seq = 0;
  private trickAt = -Infinity;
  private pageOn = false;
  private lit = false;

  constructor(private readonly c: Competition) {
    this.root = el('div', 'score-hud', document.body);
    this.root.hidden = true;
    this.pts = el('div', 'pts', this.root);
    this.sub = el('div', 'sub', this.root);
    const list = el('div', 'list', this.root);
    for (let i = 0; i < LIST; i++) {
      const row = el('div', 'row', list);
      row.hidden = true;
      this.rows.push(row);
      for (let k = 0; k < 3; k++) this.cells.push(el('span', '', row));
    }
    this.trick = el('div', 'score-trick', document.body);
    this.trick.hidden = true;
    this.trickName = el('span', '', this.trick);
    this.trickPlus = el('span', 'plus', this.trick);
    this.seq = this.pageSeq = this.quadSeq = c.trickSeq;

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
    const board = quad(BOARD_W, BOARD_H, 0.64), trick = quad(TRICK_W, TRICK_H, 0.9);
    // About 18 degrees right and 10 up; and 13 degrees above the line of sight, clear of the slope ahead.
    board.mesh.position.set(0.56, 0.3, -DEPTH);
    trick.mesh.position.set(0, 0.4, -DEPTH);
    this.boardG = board.g; this.boardTex = board.tex;
    this.trickG = trick.g; this.trickTex = trick.tex; this.trickMat = trick.mat;
    this.trickMat.opacity = 0;
    this.group.visible = false;
  }

  /** Once a frame. `time` in seconds (any steady clock); `page`: show the page text; `quads`: show the headset's. */
  update(time: number, page: boolean, quads: boolean): void {
    const c = this.c;
    if (c.trickSeq !== this.seq) { this.seq = c.trickSeq; this.trickAt = time; }
    const age = time - this.trickAt;
    if (page !== this.pageOn) {
      this.pageOn = page;
      this.root.hidden = this.trick.hidden = !page;
    }
    this.group.visible = quads;
    if (page) {
      if (this.pageVersion !== c.version) { this.pageVersion = c.version; this.writePage(); }
      if (this.pageSeq !== this.seq) {
        this.pageSeq = this.seq;
        this.trickName.textContent = c.trickText;
        this.trickPlus.textContent = c.trickPoints;
      }
      const lit = age < SHOW;
      if (lit !== this.lit) { this.lit = lit; this.trick.classList.toggle('on', lit); }
    }
    if (quads) {
      if (this.quadVersion !== c.version) { this.quadVersion = c.version; this.paintBoard(); }
      if (this.quadSeq !== this.seq) { this.quadSeq = this.seq; this.paintTrick(); }
      this.trickMat.opacity = age < SHOW ? 1 : Math.max(0, 1 - (age - SHOW) / FADE);
    }
  }

  private writePage(): void {
    const c = this.c;
    this.pts.textContent = c.pointsText;
    this.sub.textContent = c.comboText || c.bestText;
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

  /** White type with a soft white glow, over a faint blue one that keeps it readable against snow. */
  private glow(g: CanvasRenderingContext2D, text: string, x: number, y: number): void {
    g.shadowColor = 'rgba(30, 95, 180, 0.9)';
    g.shadowBlur = 18;
    g.fillText(text, x, y);
    g.shadowColor = 'rgba(255, 255, 255, 0.9)';
    g.shadowBlur = 7;
    g.fillText(text, x, y);
  }

  private paintBoard(): void {
    const c = this.c, g = this.boardG, right = BOARD_W - 20;
    g.clearRect(0, 0, BOARD_W, BOARD_H);
    g.fillStyle = '#fff';
    g.globalAlpha = 1;
    g.textAlign = 'right';
    g.font = `700 58px ${FONT}`;
    this.glow(g, c.pointsText, right, 66);
    g.font = `600 30px ${FONT}`;
    this.glow(g, c.comboText || c.bestText, right, 108);
    for (let i = 0; i < c.listCount; i++) {
      const y = 160 + i * 40, me = i === c.listMine;
      g.globalAlpha = me ? 1 : 0.75;
      g.font = `${me ? 700 : 600} 30px ${FONT}`;
      g.textAlign = 'right';
      this.glow(g, c.listPoints[i]!, right, y);
      this.glow(g, c.listRank[i]!, 196, y);
      g.textAlign = 'left';
      this.glow(g, c.listName[i]!, 212, y);
    }
    this.boardTex.needsUpdate = true;
  }

  private paintTrick(): void {
    const c = this.c, g = this.trickG;
    g.clearRect(0, 0, TRICK_W, TRICK_H);
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    const text = c.trickPoints ? `${c.trickText}   ${c.trickPoints}` : c.trickText;
    g.font = `600 50px ${FONT}`;
    const wide = g.measureText(text).width;
    if (wide > TRICK_W - 60) g.font = `600 ${Math.floor((50 * (TRICK_W - 60)) / wide)}px ${FONT}`;
    this.glow(g, text, TRICK_W / 2, 72);
    this.trickTex.needsUpdate = true;
  }
}

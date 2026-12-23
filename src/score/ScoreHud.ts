import * as THREE from 'three';
import './score.css';
import { LIST, type Competition, type Words } from './Competition';
import { TrickText3D } from './TrickText3D';

/** Seconds a trick's name stays, and the seconds it then takes to fade. */
const SHOW = 2, FADE = 0.6;
/** Where the headset's two quads float, metres from the eyes (camera space): the points up and to the right, the trick name up in the middle. */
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
  private readonly boardG: CanvasRenderingContext2D;
  private readonly boardTex: THREE.CanvasTexture;
  private readonly boardMesh: THREE.Mesh;
  /** The trick name as extruded 3D type, on the page and in the headset alike. */
  private readonly trick3d = new TrickText3D();
  /** What each of the two has drawn last. */
  private pageVersion = -1;
  private quadVersion = -1;
  private trickSeqShown = 0;
  private seq = 0;
  private trickAt = -Infinity;
  private pageOn = false;
  /** Whose words were drawn last. */
  private words: Words | null = null;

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
    this.seq = this.trickSeqShown = c.trickSeq;
    // The headset's canvases are drawn once per change: draw them again when the display font arrives.
    void document.fonts.load(`64px ${FONT}`).then(() => { this.quadVersion = -1; });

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
    // About 18 degrees right and 10 up; and 13 degrees above the line of sight, clear of the slope ahead.
    board.mesh.position.set(0.56, 0.3, -DEPTH);
    this.trick3d.group.position.set(0, 0.4, -DEPTH);
    this.group.add(this.trick3d.group);
    this.boardG = board.g; this.boardTex = board.tex; this.boardMesh = board.mesh;
    this.group.visible = false;
  }

  /** Once a frame. `time` in seconds (any steady clock); `page`: show the page text; `quads`: show the headset's. */
  update(time: number, page: boolean, quads: boolean): void {
    const c = this.c;
    if (c.trickSeq !== this.seq) { this.seq = c.trickSeq; this.trickAt = time; }
    const age = time - this.trickAt;
    if (page !== this.pageOn) {
      this.pageOn = page;
      this.root.hidden = !page;
    }
    this.group.visible = page || quads;
    this.boardMesh.visible = quads;
    const w = c.over ?? c;
    if (w !== this.words) { this.words = w; this.pageVersion = this.quadVersion = -1; }
    if (page) {
      if (this.pageVersion !== w.version) { this.pageVersion = w.version; this.writePage(w); }
    }
    if (page || quads) {
      if (this.trickSeqShown !== this.seq) { this.trickSeqShown = this.seq; this.trick3d.set(c.trickText, c.trickPoints); }
      this.trick3d.size = quads ? 1 : 1.7;
      this.trick3d.group.position.y = quads ? 0.4 : 0.52;
      this.trick3d.update(age, SHOW, FADE);
    }
    if (quads) {
      if (this.quadVersion !== w.version) { this.quadVersion = w.version; this.paintBoard(w); }
    }
  }

  private writePage(c: Words): void {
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
    this.glow(g, c.pointsText, right, 72, 9);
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

import * as THREE from 'three';
import { RISK_COLOURS, RISK_NAMES, type RiskLevel } from './ZoneRisk';

/**
 * The zone's avalanche risk as a badge that flies in fast, hangs in slow motion, and flies out
 * fast: the European danger-level diamond (colour, number, pictogram) and one word. Shown when the
 * rider rides into a zone rated differently from the last badge (and once at the drop-in), never
 * mid-air (it waits for the landing), never twice in a row for the same level.
 *
 * The same in the headset and on the screen: one quad hung off the eye with a little lag, up and
 * to the side of the line, at arm's length. Its four faces are one atlas texture drawn once; per
 * frame only the quad's transform and opacity change, and it is not drawn at all when idle.
 */

/** Seconds: fly in, slow-motion hang, fly out. */
export const BADGE_IN = 0.15;
export const BADGE_HOLD = 1.35;
export const BADGE_OUT = 0.15;
export const BADGE_TIME = BADGE_IN + BADGE_HOLD + BADGE_OUT;

export type BadgePhase = 'idle' | 'in' | 'hold' | 'out';

export interface BadgePose {
  phase: BadgePhase;
  /** Offset from the rest spot, in badge widths (+x right, +y up). */
  x: number;
  y: number;
  scale: number;
  opacity: number;
}

/**
 * Where the badge is `t` seconds into its show. Fly in from the right with the trick callout's
 * overshoot pop (1 + 0.25 sin), drift up and grow a touch in the slow hang, then shoot off up-right.
 * Allocation-free: writes `out`.
 */
export function badgePose(t: number, out: BadgePose): BadgePose {
  if (t < 0 || t >= BADGE_TIME) { out.phase = 'idle'; out.x = out.y = 0; out.scale = 1; out.opacity = 0; return out; }
  if (t < BADGE_IN) {
    const u = t / BADGE_IN, e = 1 - (1 - u) * (1 - u) * (1 - u);
    out.phase = 'in';
    out.x = 1.6 * (1 - e);
    out.y = 0;
    out.scale = (0.4 + 0.6 * e) * (1 + 0.25 * Math.sin(u * Math.PI));
    out.opacity = Math.min(1, u * 2);
    return out;
  }
  if (t < BADGE_IN + BADGE_HOLD) {
    const u = (t - BADGE_IN) / BADGE_HOLD;
    out.phase = 'hold';
    out.x = -0.04 * u;
    out.y = 0.08 * u;
    out.scale = 1 + 0.06 * u;
    out.opacity = 1;
    return out;
  }
  const u = (t - BADGE_IN - BADGE_HOLD) / BADGE_OUT, e = u * u;
  out.phase = 'out';
  out.x = -0.04 + 1.4 * e;
  out.y = 0.08 + 0.9 * e;
  out.scale = 1.06 * (1 - 0.5 * e);
  out.opacity = 1 - e;
  return out;
}

/** When to show a badge: on a change of level, held back while airborne, never a repeat. */
export class BadgeTrigger {
  /** Level of the last badge shown (-1 none since the drop-in). */
  shown = -1;
  /** A level waiting to be shown (-1 none). */
  pending = -1;
  /** Seconds into the current show (Infinity: idle). */
  t = Infinity;
  /** Level on the quad right now. */
  level: RiskLevel = 0;

  reset(): void {
    this.shown = this.pending = -1;
    this.t = Infinity;
  }

  /** The rider is in a zone rated `level` (null: not rated yet / not freeride). */
  update(dt: number, level: RiskLevel | null, grounded: boolean): void {
    if (this.t < BADGE_TIME) this.t += dt;
    if (level !== null && level !== this.shown) this.pending = level;
    else if (level === this.shown) this.pending = -1;
    // One at a time, and only on the snow.
    if (this.pending >= 0 && grounded && !(this.t < BADGE_TIME)) {
      this.level = this.pending as RiskLevel;
      this.shown = this.pending;
      this.pending = -1;
      this.t = 0;
    }
  }

  get active(): boolean {
    return this.t < BADGE_TIME;
  }
}

/** Atlas cell size, px. */
const CELL = 256;

/**
 * The most the badge may trail the eye's turn, radians. A tag-along panel keeps inside a cone
 * round the view (the way MRTK's RadialView / Follow solvers bound their lag): left to the lag alone,
 * a fast carve swung the eye 25 degrees ahead and the badge slid half off the top of the screen.
 */
export const BADGE_MAX_LAG = (8 * Math.PI) / 180;

/** Turn `q` toward the eye's `target` with the badge's lag, never trailing it by more than BADGE_MAX_LAG. */
export function trailEye(q: THREE.Quaternion, target: THREE.Quaternion, dt: number): THREE.Quaternion {
  q.slerp(target, Math.min(1, dt * 10));
  const lag = q.angleTo(target);
  if (lag > BADGE_MAX_LAG) q.rotateTowards(target, lag - BADGE_MAX_LAG);
  return q;
}

export class ZoneBadge {
  readonly mesh: THREE.Mesh;
  readonly trigger = new BadgeTrigger();
  private readonly tex: THREE.CanvasTexture;
  private readonly mat: THREE.MeshBasicMaterial;
  private readonly pose: BadgePose = { phase: 'idle', x: 0, y: 0, scale: 1, opacity: 0 };
  private readonly target = new THREE.Vector3();
  private readonly camQ = new THREE.Quaternion();
  private readonly eye = new THREE.Vector3();
  private placed = false;

  /** `size` m wide, its rest spot `rest` in eye space (m). */
  constructor(readonly size = 0.16, private readonly rest = new THREE.Vector3(0.2, 0.15, -0.75)) {
    const c = document.createElement('canvas');
    c.width = CELL * 4;
    c.height = CELL;
    const g = c.getContext('2d')!;
    for (let i = 0; i < 4; i++) drawCell(g, i, i * CELL);
    this.tex = new THREE.CanvasTexture(c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.repeat.set(0.25, 1);
    this.mat = new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), this.mat);
    this.mesh.renderOrder = 55;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /**
   * Per frame, after the camera has moved. `level` is the rider's zone (null: none), `grounded` on
   * the snow. The quad lives in world space (add it to the scene) and trails the eye a little.
   */
  update(dt: number, level: RiskLevel | null, grounded: boolean, camera: THREE.Camera): void {
    const tr = this.trigger;
    const starting = !tr.active;
    tr.update(dt, level, grounded);
    if (!tr.active) { if (this.mesh.visible) { this.mesh.visible = false; this.placed = false; } return; }
    if (starting) this.tex.offset.set(tr.level * 0.25, 0);
    const p = badgePose(tr.t, this.pose);
    this.mesh.visible = true;
    this.mat.opacity = p.opacity;
    camera.getWorldQuaternion(this.camQ);
    camera.getWorldPosition(this.eye);
    // Head-anchored with a lag in turning only: it trails a quick look around instead of being
    // glued to the view, but rides along with the eye at any speed.
    if (!this.placed) { this.mesh.quaternion.copy(this.camQ); this.placed = true; }
    else trailEye(this.mesh.quaternion, this.camQ, dt);
    this.target.copy(this.rest);
    this.target.x += p.x * this.size;
    this.target.y += p.y * this.size;
    this.mesh.position.copy(this.target.applyQuaternion(this.mesh.quaternion)).add(this.eye);
    this.mesh.scale.setScalar(p.scale);
  }

  hide(): void {
    this.trigger.reset();
    this.mesh.visible = false;
    this.placed = false;
  }
}

/** One atlas cell: the danger diamond with its number and pictogram, the word under it. */
function drawCell(g: CanvasRenderingContext2D, level: number, x0: number): void {
  const col = `#${RISK_COLOURS[level]!.toString(16).padStart(6, '0')}`;
  const cx = x0 + CELL / 2, cy = 108, r = 92;
  g.save();
  // Diamond with a dark rim, like the bulletin icons.
  g.beginPath();
  g.moveTo(cx, cy - r); g.lineTo(cx + r, cy); g.lineTo(cx, cy + r); g.lineTo(cx - r, cy); g.closePath();
  g.fillStyle = col;
  g.fill();
  g.lineWidth = 8;
  g.strokeStyle = 'rgba(10,20,30,0.85)';
  g.stroke();
  // Pictogram: a slope; from level 3 a broken slab on it, at 4 two of them.
  g.fillStyle = 'rgba(10,20,30,0.85)';
  g.beginPath();
  g.moveTo(cx - 52, cy + 30); g.lineTo(cx + 40, cy - 40); g.lineTo(cx + 52, cy + 30); g.closePath();
  g.fill();
  if (level >= 2) {
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.moveTo(cx + 2, cy - 8); g.lineTo(cx + 26, cy - 26); g.lineTo(cx + 30, cy - 12); g.lineTo(cx + 8, cy + 6); g.closePath();
    g.fill();
  }
  if (level >= 3) {
    g.beginPath();
    g.moveTo(cx - 26, cy + 14); g.lineTo(cx - 4, cy - 2); g.lineTo(cx, cy + 12); g.lineTo(cx - 20, cy + 26); g.closePath();
    g.fill();
  }
  // The number, big, in the top half.
  g.fillStyle = level === 1 ? '#1a1a1a' : '#ffffff';
  g.font = '800 64px system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillText(String(level + 1), cx, cy - 34);
  // The word under the diamond, outlined to read on snow and on sky.
  g.font = '800 34px system-ui, sans-serif';
  const word = RISK_NAMES[level]!.toUpperCase();
  g.lineWidth = 7;
  g.strokeStyle = 'rgba(10,20,30,0.9)';
  g.strokeText(word, cx, 238, CELL - 12);
  g.fillStyle = '#ffffff';
  g.fillText(word, cx, 238, CELL - 12);
  g.restore();
}

import * as THREE from 'three';
import type { HoloHud } from '../render/HoloHud';
import { BodyInput } from './BodyInput';
import type { QualityProfile } from './QualityProfile';
import { SafetyMonitor } from './Safety';
import { StanceCalibrator, type StanceSide } from './Stance';
import { XRRig } from './XRRig';
import { XRSessionManager } from './XRSessionManager';

type Phase = 'off' | 'side' | 'hold' | 'riding';

/** World-locked text panel for calibration and safety prompts. */
class Panel {
  readonly mesh: THREE.Mesh;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private last = '';
  constructor() {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 384;
    this.ctx = c.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.2, 0.45),
      new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, fog: false, toneMapped: false }),
    );
    this.mesh.renderOrder = 50;
  }
  show(title: string, body: string, progress = -1, warn = false): void {
    const key = `${title}|${body}|${progress.toFixed(2)}|${warn}`;
    this.mesh.visible = true;
    if (key === this.last) return;
    this.last = key;
    const g = this.ctx;
    const col = warn ? '#ff6b8a' : '#3ff4ff';
    g.clearRect(0, 0, 1024, 384);
    g.fillStyle = 'rgba(6,30,45,0.78)';
    g.fillRect(8, 8, 1008, 368);
    g.strokeStyle = col;
    g.lineWidth = 6;
    g.strokeRect(8, 8, 1008, 368);
    g.fillStyle = col;
    g.font = '700 56px system-ui, sans-serif';
    g.fillText(title, 40, 90);
    g.fillStyle = '#e8fbff';
    g.font = '500 38px system-ui, sans-serif';
    let y = 160;
    for (const line of body.split('\n')) { g.fillText(line, 40, y); y += 52; }
    if (progress >= 0) {
      g.fillStyle = 'rgba(63,244,255,0.25)';
      g.fillRect(40, 320, 944, 22);
      g.fillStyle = col;
      g.fillRect(40, 320, 944 * Math.min(1, progress), 22);
    }
    this.tex.needsUpdate = true;
  }
  hide(): void {
    this.mesh.visible = false;
  }
}

/**
 * Everything VR-specific in one place: session, body input, stance calibration (Regular/Goofy by
 * raising the front hand, then a still hold), safety checks, and the player-space rig.
 */
export class XRMode {
  readonly manager: XRSessionManager;
  readonly input = new BodyInput();
  readonly safety = new SafetyMonitor();
  readonly rig: XRRig;
  private readonly calibrator = new StanceCalibrator();
  private readonly panel = new Panel();
  private phase: Phase = 'off';
  private side: StanceSide = 'regular';
  private sideTimer = 0;
  private handsSeen = 0;
  private okTimer = 0;
  /** True while safety has paused the run. */
  paused = false;
  private readonly panelTarget = new THREE.Vector3();

  constructor(
    renderer: THREE.WebGLRenderer,
    camera: THREE.Camera,
    hud: HoloHud,
    profile: QualityProfile,
    private readonly onReady: () => void,
    onExit: () => void,
  ) {
    this.manager = new XRSessionManager(renderer, profile, () => this.begin(), () => {
      this.phase = 'off';
      this.rig.exit(this.camera, this.hud);
      onExit();
    });
    this.rig = new XRRig();
    this.camera = camera;
    this.hud = hud;
    this.rig.dolly.add(this.panel.mesh);
    this.panel.hide();
  }

  get active(): boolean {
    return this.phase !== 'off';
  }

  get riding(): boolean {
    return this.phase === 'riding';
  }

  private readonly camera: THREE.Camera;
  private readonly hud: HoloHud;

  private begin(): void {
    this.rig.enter(this.camera, this.hud);
    this.phase = 'side';
    this.sideTimer = 0;
    this.handsSeen = 0;
    this.sideFallback = 0;
    this.calibrator.reset();
  }

  /** Call every XR frame before the game loop advances. */
  frame(frame: XRFrame, dt: number): void {
    const body = this.input.body;
    if (!this.manager.readBody(frame, this.input.stance, body)) return;
    const h = body.head;
    // Keep prompts floating 1.4 m in front of the face at eye height (in player space).
    this.panelTarget.set(h.x + h.fx * 1.4, h.y - 0.1, h.z + h.fz * 1.4);
    this.panel.mesh.position.lerp(this.panelTarget, Math.min(1, dt * 3));
    this.panel.mesh.lookAt(this.rig.dolly.localToWorld(this.headWorld.set(h.x, h.y, h.z)));

    if (this.phase === 'side') {
      if (body.left || body.right) this.handsSeen += dt;
      const lUp = body.left && body.left.y > h.y + 0.1;
      const rUp = body.right && body.right.y > h.y + 0.1;
      if (lUp !== rUp && (lUp || rUp)) {
        this.sideTimer += dt;
        if (this.sideTimer > 0.6) { this.side = lUp ? 'regular' : 'goofy'; this.phase = 'hold'; }
      } else this.sideTimer = 0;
      // No tracked hands after a few seconds: assume Regular (it can be changed in settings later).
      if (this.handsSeen === 0) {
        this.sideFallback += dt;
        if (this.sideFallback > 3) { this.side = 'regular'; this.phase = 'hold'; }
      }
      this.panel.show('Which foot leads?', 'Raise your FRONT hand above your head.\nLeft hand = Regular, right hand = Goofy.');
      return;
    }
    if (this.phase === 'hold') {
      const st = this.calibrator.push(dt, h.x, h.y, h.z, h.fx, h.fz, this.side, body.hips?.y);
      this.panel.show(`Stance: ${this.side === 'regular' ? 'Regular' : 'Goofy'}`, 'Stand tall on your spot, face your toes,\nand hold still.', this.calibrator.progress);
      if (st) {
        this.input.stance = st;
        this.phase = 'riding';
        this.panel.hide();
        this.onReady();
      }
      return;
    }
    if (this.phase === 'riding') {
      this.input.onFrame(dt);
      const s = this.safety.update(this.input.mapper.status.drift, this.input.jumping, h, this.manager.boundary);
      if (s.level === 'pause') { this.paused = true; this.okTimer = 0; }
      else if (this.paused) { this.okTimer += dt; if (this.okTimer > 1) this.paused = false; }
      if (s.message) this.panel.show(s.level === 'pause' ? 'Paused' : 'Careful', s.message, -1, true);
      else this.panel.hide();
    }
  }

  private sideFallback = 0;
  private readonly headWorld = new THREE.Vector3();
}

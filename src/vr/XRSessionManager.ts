import * as THREE from 'three';
import type { QualityProfile } from './QualityProfile';
import type { TrackedBody } from './PoseMapper';
import { stanceAxes, type Stance } from './Stance';

/** Minimal shapes of the WebXR body-tracking extension (Meta), which TypeScript's DOM lib lacks. */
interface XRBodyLike {
  get(joint: string): XRSpace | undefined;
}

export interface XRStatus {
  active: boolean;
  frameRate: number | null;
  bodyTracking: boolean;
  handTracking: boolean;
  bounded: boolean;
}

/**
 * Owns the immersive session: feature negotiation (local-floor, bounded-floor, hand-tracking,
 * body-tracking), refresh rate (90/120 Hz where offered), foveation and framebuffer scale, and per
 * frame turns the headset, body joints and hands into a TrackedBody in room space.
 */
export class XRSessionManager {
  readonly status: XRStatus = { active: false, frameRate: null, bodyTracking: false, handTracking: false, bounded: false };
  /** Guardian polygon in room space as x/z pairs (bounded-floor), or null. */
  boundary: Float32Array | null = null;
  private session: XRSession | null = null;
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly axes = { tx: 0, tz: 0, nx: 0, nz: 0 };

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly profile: QualityProfile,
    private readonly onStart: () => void,
    private readonly onEnd: () => void,
  ) {}

  async supported(): Promise<boolean> {
    const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
    return !!xr && (await xr.isSessionSupported('immersive-vr').catch(() => false));
  }

  /** A DOM button that enters VR (hidden when WebXR is unavailable). */
  async makeButton(): Promise<HTMLButtonElement> {
    const b = document.createElement('button');
    b.textContent = 'Enter VR';
    Object.assign(b.style, {
      position: 'fixed', bottom: '20px', left: '50%', transform: 'translateX(-50%)', padding: '12px 26px',
      font: '600 16px system-ui, sans-serif', color: '#062a33', background: '#3ff4ff', border: 'none',
      borderRadius: '24px', cursor: 'pointer', zIndex: '20', boxShadow: '0 0 18px rgba(63,244,255,0.6)',
    });
    b.hidden = !(await this.supported());
    b.onclick = () => { void (this.session ? this.session.end() : this.start()); };
    return b;
  }

  async start(): Promise<void> {
    const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
    if (!xr || this.session) return;
    const session = await xr.requestSession('immersive-vr', {
      requiredFeatures: ['local-floor'],
      optionalFeatures: ['bounded-floor', 'hand-tracking', 'body-tracking'],
    });
    const r = this.renderer;
    r.xr.enabled = true;
    r.xr.setReferenceSpaceType('local-floor');
    r.xr.setFramebufferScaleFactor(this.profile.framebufferScale);
    r.xr.setFoveation(this.profile.foveation);
    await r.xr.setSession(session);
    this.session = session;
    this.status.active = true;
    this.status.bodyTracking = (session.enabledFeatures ?? []).includes('body-tracking');
    this.status.handTracking = (session.enabledFeatures ?? []).includes('hand-tracking');
    await this.pickFrameRate(session);
    await this.readBounds(session);
    session.addEventListener('end', () => {
      this.session = null;
      this.status.active = false;
      this.onEnd();
    });
    this.onStart();
  }

  private async pickFrameRate(session: XRSession): Promise<void> {
    const s = session as XRSession & { supportedFrameRates?: Float32Array; updateTargetFrameRate?: (r: number) => Promise<void>; frameRate?: number };
    const offered = s.supportedFrameRates ? Array.from(s.supportedFrameRates) : [];
    const want = this.profile.frameRates.find((r) => offered.includes(r));
    if (want && s.updateTargetFrameRate) await s.updateTargetFrameRate(want).catch(() => undefined);
    this.status.frameRate = s.frameRate ?? want ?? null;
  }

  private async readBounds(session: XRSession): Promise<void> {
    try {
      const space = (await session.requestReferenceSpace('bounded-floor')) as XRBoundedReferenceSpace;
      const pts = space.boundsGeometry;
      if (pts && pts.length >= 3) {
        this.boundary = new Float32Array(pts.length * 2);
        pts.forEach((p, i) => { this.boundary![i * 2] = p.x; this.boundary![i * 2 + 1] = p.z; });
        this.status.bounded = true;
      }
    } catch {
      this.boundary = null; // not offered (e.g. stationary boundary): fall back to the stance-spot check
    }
  }

  /** Fill `out` from the current XR frame. Returns false if there is no viewer pose this frame. */
  readBody(frame: XRFrame, stance: Stance, out: TrackedBody): boolean {
    const ref = this.renderer.xr.getReferenceSpace();
    if (!ref) return false;
    const viewer = frame.getViewerPose(ref);
    if (!viewer) return false;
    const t = viewer.transform;
    out.head.x = t.position.x; out.head.y = t.position.y; out.head.z = t.position.z;
    this.forward(t.orientation, out.head);

    // Meta body tracking: frame.body is a map of joint spaces.
    const body = (frame as XRFrame & { body?: XRBodyLike }).body;
    const hipsSpace = body?.get('hips');
    const hips = hipsSpace ? frame.getPose(hipsSpace, ref) : undefined;
    if (hips) {
      const ax = stanceAxes(stance, this.axes);
      const o = hips.transform.orientation;
      this.q.set(o.x, o.y, o.z, o.w);
      this.v.set(0, 1, 0).applyQuaternion(this.q);
      const roll = Math.asin(Math.max(-1, Math.min(1, this.v.x * ax.tx + this.v.z * ax.tz)));
      const h = out.hips ?? { x: 0, y: 0, z: 0, roll: 0, fx: 0, fz: -1 };
      h.x = hips.transform.position.x; h.y = hips.transform.position.y; h.z = hips.transform.position.z;
      h.roll = roll;
      this.forward(o, h);
      out.hips = h;
      const chestSpace = body?.get('chest');
      const chest = chestSpace ? frame.getPose(chestSpace, ref) : undefined;
      if (chest) {
        const c = out.chest ?? { fx: 0, fz: -1 };
        this.forward(chest.transform.orientation, c);
        out.chest = c;
      } else out.chest = null;
    } else {
      out.hips = null;
      out.chest = null;
    }

    out.left = null;
    out.right = null;
    for (const src of frame.session.inputSources) {
      const space = src.hand?.get('wrist') ?? src.gripSpace;
      if (!space) continue;
      const pose = src.hand ? frame.getJointPose?.(src.hand.get('wrist')!, ref) : frame.getPose(space, ref);
      if (!pose) continue;
      const p = { x: pose.transform.position.x, y: pose.transform.position.y, z: pose.transform.position.z };
      if (src.handedness === 'left') out.left = p;
      else if (src.handedness === 'right') out.right = p;
    }
    return true;
  }

  private forward(o: DOMPointReadOnly, out: { fx: number; fz: number }): void {
    this.q.set(o.x, o.y, o.z, o.w);
    this.v.set(0, 0, -1).applyQuaternion(this.q);
    const len = Math.hypot(this.v.x, this.v.z) || 1;
    out.fx = this.v.x / len;
    out.fz = this.v.z / len;
  }
}

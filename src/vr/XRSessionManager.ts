import * as THREE from 'three';
import type { QualityProfile } from './QualityProfile';
import { HAND_JOINTS, type TrackedBody, type TrackedHand } from './PoseMapper';
import { stanceAxes, type Stance, type StanceSide } from './Stance';

/** Minimal shapes of the WebXR body-tracking extension (Meta), which TypeScript's DOM lib lacks. */
interface XRBodyLike {
  get(joint: string): XRSpace | undefined;
}

export interface XRStatus {
  active: boolean;
  frameRate: number | null;
  bodyTracking: boolean;
  handTracking: boolean;
  /** Both Quest controller index triggers are held past the activation threshold. */
  bothTriggersHeld: boolean;
  /** Every controller button (or pinch) held now, one bit each: left hand from bit 0, right hand from bit 8. */
  buttons: number;
  bounded: boolean;
  /** What is delivering hand positions right now. */
  inputKind: 'hands' | 'controllers' | 'none';
  /** Strongest thumbstick deflection across both controllers, -1..1 (x right, y down). */
  stickX: number;
  stickY: number;
}

/**
 * Owns the immersive session: feature negotiation (local-floor, bounded-floor, hand-tracking,
 * body-tracking), refresh rate (90/120 Hz where offered), foveation and framebuffer scale, and per
 * frame turns the headset, body joints and hands into a TrackedBody in room space.
 */
export class XRSessionManager {
  /**
   * A Windows browser with the headset on a cable or streamed to: it starts a session its own way (see start and prepare).
   * A headset's own browser never says Windows, and nothing here changes for it. ?vr=old starts as before 2026-12-26.
   */
  static readonly onPC = typeof navigator !== 'undefined' && typeof location !== 'undefined' && /Windows NT/.test(navigator.userAgent) && new URLSearchParams(location.search).get('vr') !== 'old';
  readonly status: XRStatus = { active: false, frameRate: null, bodyTracking: false, handTracking: false, bothTriggersHeld: false, buttons: 0, bounded: false, inputKind: 'none', stickX: 0, stickY: 0 };
  /** Guardian polygon in room space as x/z pairs (bounded-floor), or null. */
  boundary: Float32Array | null = null;
  private session: XRSession | null = null;
  /** The running session (controller rumble needs it), or null. */
  get current(): XRSession | null { return this.session; }
  /** A controller trigger or hand pinch (select), and a controller grip (squeeze). */
  onSelect: (() => void) | null = null;
  onSqueeze: (() => void) | null = null;
  /** The player opened the system menu or took the headset off (the scene is blurred or hidden). */
  onAway: (() => void) | null = null;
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

  /**
   * The player's head, in the player's own space (XRMode hangs it there): its world pose is right all through a
   * frame. The game's camera is only where the head is once the frame has been drawn, and three's own XR camera
   * is in room space, not the world's.
   */
  readonly head = new THREE.Object3D();
  /** Which foot leads, chosen on the page with the button that enters VR. */
  side: StanceSide = 'regular';

  private readonly enter: HTMLButtonElement[] = [];
  /**
   * Holds the buttons back until `ready`: a session whose first frames take seconds, because the graphics programs are only
   * compiled then, is given no frame ever after by Chrome with SteamVR, and is dark for as long in any case. (A minute at
   * most: a graphics driver that never answers must not take VR away for good.)
   */
  prepare(ready: Promise<unknown>): void {
    const texts = this.enter.map((b) => b.textContent);
    for (const b of this.enter) { b.disabled = true; b.textContent = 'VR is getting ready'; }
    void Promise.race([ready.catch(() => undefined), new Promise((r) => { setTimeout(r, 60000); })]).then(() => this.enter.forEach((b, i) => { b.disabled = false; b.textContent = texts[i]!; }));
  }

  /** The buttons that enter VR, one for each leading foot (hidden when WebXR is unavailable). Styled by the menu (.vr-enter). */
  async makeButton(): Promise<HTMLElement> {
    const bar = document.createElement('div');
    bar.className = 'vr-enter';
    const make = (side: StanceSide, label: string): void => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.onclick = () => {
        if (this.session) { void this.session.end(); return; }
        this.side = side;
        void this.start();
      };
      bar.appendChild(b);
      this.enter.push(b);
    };
    make('regular', 'VR, left foot forward');
    make('goofy', 'VR, right foot forward');
    bar.hidden = !(await this.supported());
    return bar;
  }

  async start(): Promise<void> {
    const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
    if (!xr || this.session) return;
    const session = await xr.requestSession('immersive-vr', {
      requiredFeatures: ['local-floor'],
      optionalFeatures: ['bounded-floor', 'hand-tracking', 'body-tracking', ...(XRSessionManager.onPC ? ['layers'] : [])],
    });
    // Chrome on a PC knows layers but does not give them to the session, and three draws into one all the same: not a
    // single frame would come. Without the method it draws the plain way.
    if (XRSessionManager.onPC && session.enabledFeatures && !session.enabledFeatures.includes('layers')) {
      delete (globalThis as { XRWebGLBinding?: { prototype: { createProjectionLayer?: unknown } } }).XRWebGLBinding?.prototype.createProjectionLayer;
    }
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
    this.viewportScale = 1;
    await this.pickFrameRate(session);
    await this.readBounds(session);
    session.addEventListener('select', () => this.onSelect?.());
    session.addEventListener('squeeze', () => this.onSqueeze?.());
    session.addEventListener('visibilitychange', () => { if (session.visibilityState !== 'visible') this.onAway?.(); });
    session.addEventListener('end', () => {
      this.session = null;
      this.status.active = false;
      this.status.bothTriggersHeld = false;
      this.status.buttons = 0;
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

  /** Share of the full render size per axis that the headset is asked to draw (FramePacer); 1 = full. */
  viewportScale = 1;
  /** Whether the browser takes the request: null until the first frame, then yes or no (read-out). */
  viewportScaling: boolean | null = null;

  /** Step down to the next lower refresh rate the profile allows (90 -> 72). Returns false when there is none. */
  lowerFrameRate(): boolean {
    const s = this.session as (XRSession & { supportedFrameRates?: Float32Array; updateTargetFrameRate?: (r: number) => Promise<void> }) | null;
    const now = this.status.frameRate;
    if (!s || !now || !s.supportedFrameRates || !s.updateTargetFrameRate) return false;
    let want = 0;
    for (const r of this.profile.frameRates) if (r < now && r > want && s.supportedFrameRates.includes(r)) want = r;
    if (!want) return false;
    this.status.frameRate = want;
    void s.updateTargetFrameRate(want).catch(() => undefined);
    return true;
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
    // Dynamic resolution: the browser draws each eye into a smaller part of the same buffer from the next frame on.
    if (this.viewportScaling !== false && (this.viewportScale < 1 || this.viewportScaling === null || this.scaleSent !== 1)) {
      const views = viewer.views as readonly (XRView & { requestViewportScale?: (scale: number | null) => void })[] | undefined;
      for (let i = 0; views && i < views.length; i++) {
        const v = views[i]!;
        if (!v.requestViewportScale) { this.viewportScaling = false; break; }
        v.requestViewportScale(this.viewportScale);
        this.viewportScaling = true;
      }
      this.scaleSent = this.viewportScale;
    }
    const t = viewer.transform;
    out.head.x = t.position.x; out.head.y = t.position.y; out.head.z = t.position.z;
    this.forward(t.orientation, out.head);
    this.head.position.set(t.position.x, t.position.y, t.position.z);
    this.head.quaternion.copy(this.q); // (forward() has just read it)
    out.head.fy = this.v.y; // forward() leaves the unit look direction in v
    this.v.set(0, 1, 0).applyQuaternion(this.q); // q was just set from the head orientation
    out.head.ux = this.v.x; out.head.uz = this.v.z;

    // Meta body tracking: frame.body is a map of joint spaces.
    // Experimental API: any surprise from it (missing joints, a throw) just means "no hips this frame".
    const body = (frame as XRFrame & { body?: XRBodyLike }).body;
    const hips = body ? this.jointPose(frame, body, 'hips', ref) : undefined;
    // A hips joint at the floor or up by the head is an untracked placeholder, not a pelvis.
    if (hips && hips.transform.position.y > 0.35 && hips.transform.position.y < t.position.y - 0.25) {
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
      const chest = this.jointPose(frame, body!, 'chest', ref);
      if (chest) {
        const c = out.chest ?? { fx: 0, fz: -1 };
        this.forward(chest.transform.orientation, c);
        out.chest = c;
      } else out.chest = null;
    } else {
      out.hips = null;
      out.chest = null;
    }

    let left = false, right = false;
    let leftTrigger = false, rightTrigger = false;
    let kind: XRStatus['inputKind'] = 'none';
    let stickX = 0, stickY = 0, buttons = 0;
    for (const src of frame.session.inputSources) {
      const axes = src.gamepad?.axes;
      if (axes && axes.length >= 4) {
        if (Math.abs(axes[2]!) > Math.abs(stickX)) stickX = axes[2]!;
        if (Math.abs(axes[3]!) > Math.abs(stickY)) stickY = axes[3]!;
      }
      const pressed = src.gamepad?.buttons, shift = src.handedness === 'right' ? 8 : 0;
      if (pressed) for (let i = 0; i < pressed.length && i < 8; i++) if (pressed[i]!.pressed) buttons |= 1 << (i + shift);
      const trigger = src.gamepad?.buttons[0];
      if (trigger && trigger.value >= 0.8 && src.handedness === 'left') leftTrigger = true;
      if (trigger && trigger.value >= 0.8 && src.handedness === 'right') rightTrigger = true;
      if (src.handedness !== 'left' && src.handedness !== 'right') continue;
      const wrist = src.hand?.get('wrist');
      const space = wrist ?? src.gripSpace;
      if (!space) continue;
      let pose: XRPose | undefined;
      try { pose = (wrist ? frame.getJointPose?.(wrist, ref) : frame.getPose(space, ref)) ?? undefined; } catch { pose = undefined; }
      if (!pose) continue;
      kind = wrist ? 'hands' : 'controllers';
      const p = pose.transform.position, o = pose.transform.orientation;
      // A controller the headset has lost sight of is still reported, at a made-up place (on a
      // Quest: the room's origin at head height). That is not where the hand is: no hand.
      if (pose.emulatedPosition || (p.x === 0 && p.z === 0)) continue;
      const h = src.handedness === 'left' ? this.handL : this.handR;
      if (src.handedness === 'left') left = true; else right = true;
      h.x = p.x; h.y = p.y; h.z = p.z;
      h.orientation.x = o.x; h.orientation.y = o.y; h.orientation.z = o.z; h.orientation.w = o.w;
      h.kind = wrist ? 'hand' : 'controller';
      // Bare hands: every finger joint, so the glove can bend like the hand in it.
      h.joints = wrist && src.hand ? this.readJoints(frame, src.hand, ref, h.buf) : null;
    }
    out.left = left ? this.handL : null;
    out.right = right ? this.handR : null;
    this.status.inputKind = kind;
    this.status.stickX = stickX;
    this.status.stickY = stickY;
    this.status.bothTriggersHeld = leftTrigger && rightTrigger;
    this.status.buttons = buttons;
    return true;
  }

  private scaleSent = 1;
  private readonly handL = XRSessionManager.newHand();
  private readonly handR = XRSessionManager.newHand();
  private static newHand(): TrackedHand & { orientation: { x: number; y: number; z: number; w: number }; buf: Float32Array } {
    return { x: 0, y: 0, z: 0, orientation: { x: 0, y: 0, z: 0, w: 1 }, kind: 'controller', joints: null, buf: new Float32Array(HAND_JOINTS * 3) };
  }

  private readonly jointMats = new Float32Array(HAND_JOINTS * 16);
  private readonly jointSpaces = new WeakMap<object, XRSpace[]>();

  /**
   * All joints of a tracked hand in one call (WebXR Hand Input fillPoses). Returns null unless every
   * joint has a pose this frame: a hand half out of the cameras' sight is drawn posed, not broken.
   */
  private readJoints(frame: XRFrame, hand: XRHand, ref: XRReferenceSpace, out: Float32Array): Float32Array | null {
    const f = frame as XRFrame & { fillPoses?: (spaces: XRSpace[], base: XRSpace, transforms: Float32Array) => boolean };
    if (typeof f.fillPoses !== 'function') return null;
    let spaces = this.jointSpaces.get(hand);
    if (!spaces) {
      spaces = Array.from(hand.values()).slice(0, HAND_JOINTS);
      this.jointSpaces.set(hand, spaces);
    }
    if (spaces.length < HAND_JOINTS) return null;
    let ok = false;
    try { ok = f.fillPoses(spaces, ref, this.jointMats); } catch { ok = false; }
    if (!ok) return null;
    const m = this.jointMats;
    for (let i = 0; i < HAND_JOINTS; i++) {
      const x = m[i * 16 + 12]!, y = m[i * 16 + 13]!, z = m[i * 16 + 14]!;
      if (!Number.isFinite(x + y + z)) return null;
      out[i * 3] = x; out[i * 3 + 1] = y; out[i * 3 + 2] = z;
    }
    return out;
  }

  private jointPose(frame: XRFrame, body: XRBodyLike, joint: string, ref: XRReferenceSpace): XRPose | undefined {
    try {
      const space = body.get(joint);
      return space ? frame.getPose(space, ref) ?? undefined : undefined;
    } catch {
      return undefined;
    }
  }

  private forward(o: DOMPointReadOnly, out: { fx: number; fz: number }): void {
    this.q.set(o.x, o.y, o.z, o.w);
    this.v.set(0, 0, -1).applyQuaternion(this.q);
    const len = Math.hypot(this.v.x, this.v.z) || 1;
    out.fx = this.v.x / len;
    out.fz = this.v.z / len;
  }
}

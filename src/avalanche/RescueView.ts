import * as THREE from 'three';
import { Panel } from '../vr/Panel';
import { CLOCK_SCALE, STEP_TEXT, type Rescue } from './Rescue';

/**
 * What the rescue looks like, the same on the screen and in the headset:
 * - the beacon: a small device with the distance and the arrow drawn on its screen. In the headset
 *   it is held in the left hand (look at it like the real thing); on the screen it sits low left;
 * - the guide card: the step, one line of why, the clock. Above the beacon hand in the headset,
 *   top of the view on the screen (the rider is stopped, so text is fine here);
 * - in the world: the last-seen pole, the probe going in, the dig pit, and the partner coming out.
 * World positions under a group at -origin. A handful of draw calls, only while a rescue runs.
 */
const CYAN = '#3ff4ff', TEXT = '#e8fbff', DIM = '#9fc6cf', WARN = '#ffb547';

export type WorldOf = (s: number, l: number, out: THREE.Vector3) => THREE.Vector3;

export class RescueView {
  readonly group = new THREE.Group();
  readonly beacon = new Panel(0.13, 0.19, 300);
  readonly guide = new Panel(0.62, 0.25, 900);
  private readonly pole: THREE.Mesh;
  private readonly probe: THREE.Mesh;
  private readonly pit: THREE.Mesh;
  private readonly partner = new THREE.Group();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Vector3();

  constructor() {
    this.pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.6, 6), new THREE.MeshBasicMaterial({ color: 0xff7a1a }));
    this.probe = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 2.6, 5), new THREE.MeshLambertMaterial({ color: 0xc8ced6 }));
    // The pit: a dark, blue-shadowed bowl opening downhill of the probe.
    const pitGeo = new THREE.CircleGeometry(1, 20);
    pitGeo.rotateX(-Math.PI / 2);
    this.pit = new THREE.Mesh(pitGeo, new THREE.MeshLambertMaterial({ color: 0x5d7394, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    // The partner: generic, bright jacket, dark trousers, helmet. Lies along the slope.
    const jacket = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.55, 3, 8), new THREE.MeshLambertMaterial({ color: 0xd4452b }));
    jacket.rotation.x = Math.PI / 2;
    const legs = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.6, 3, 8), new THREE.MeshLambertMaterial({ color: 0x2a3140 }));
    legs.rotation.x = Math.PI / 2; legs.position.z = 0.7;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), new THREE.MeshLambertMaterial({ color: 0x1d2633 }));
    head.position.z = -0.52;
    this.partner.add(jacket, legs, head);
    this.group.add(this.pole, this.probe, this.pit, this.partner);
    this.group.visible = false;
    this.beacon.mesh.renderOrder = 52;
    this.guide.mesh.renderOrder = 51;
  }

  hide(): void {
    this.group.visible = false;
    this.beacon.hide();
    this.guide.hide();
  }

  /** Hang the two panels on the flat-screen camera (desktop / pad). */
  attachScreen(camera: THREE.Camera): void {
    camera.add(this.beacon.mesh, this.guide.mesh);
    this.beacon.mesh.position.set(-0.2, -0.11, -0.3);
    this.guide.mesh.position.set(0, 0.2, -0.58);
  }

  /** Move the panels into the headset rig: the beacon in the left hand, the guide card above it. */
  attachHand(parent: THREE.Object3D, left: { x: number; y: number; z: number } | null, head: { x: number; y: number; z: number }): void {
    if (this.beacon.mesh.parent !== parent) parent.add(this.beacon.mesh, this.guide.mesh);
    // A hand that is not tracked: hold them low in front of the face.
    const h = left ?? { x: head.x - 0.15, y: head.y - 0.35, z: head.z - 0.4 };
    this.beacon.mesh.position.set(h.x, h.y + 0.06, h.z);
    this.guide.mesh.position.set(h.x + 0.08, h.y + 0.26, h.z - 0.05);
    this.guide.mesh.scale.setScalar(0.6);
    this.q.set(head.x, head.y, head.z);
    this.beacon.mesh.lookAt(parent.localToWorld(this.q.clone()));
    this.guide.mesh.lookAt(parent.localToWorld(this.q.clone()));
  }

  /**
   * Per frame. `arrow` is the beacon arrow's angle from straight ahead (rad, + = to the left).
   * `worldOf` gives (s, l) on the snow in world space.
   */
  update(r: Rescue, origin: THREE.Vector3, worldOf: WorldOf, arrow: number): void {
    if (!r.active && !r.outcome) { this.hide(); return; }
    this.group.visible = true;
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    // Last-seen pole.
    worldOf(r.seenS, r.seenL, this.p);
    this.pole.position.set(this.p.x, this.p.y + 0.8, this.p.z);
    this.pole.visible = r.step !== 'lastSeen';
    // The probe stands in the last probe hole, buried to the strike (or full length).
    const probing = r.step === 'probe' || r.step === 'dig' || !!r.outcome;
    this.probe.visible = probing && r.probes > 0;
    if (this.probe.visible) {
      worldOf(r.lastProbe[0]!, r.lastProbe[1]!, this.p);
      const deep = r.step === 'probe' ? 2.2 : r.burial.depth;
      this.probe.position.set(this.p.x, this.p.y + 1.3 - deep, this.p.z);
    }
    // The pit opens downhill of the probe, as long as 1.5x the depth, and the partner shows when the airway is out.
    const d = r.burial.depth;
    this.pit.visible = r.step === 'dig' || !!r.outcome;
    if (this.pit.visible) {
      const k = r.outcome ? 1 : r.dug;
      worldOf(r.burial.s + 0.75 * d * k, r.burial.l, this.p);
      this.pit.position.set(this.p.x, this.p.y + 0.03, this.p.z);
      this.pit.scale.set(0.3 + 0.7 * k, 1, 0.4 + 1.1 * d * k);
      worldOf(r.burial.s + 2, r.burial.l, this.q);
      this.pit.rotation.y = Math.atan2(this.q.x - this.p.x, this.q.z - this.p.z);
    }
    this.partner.visible = r.dug > 0.85 || !!r.outcome;
    if (this.partner.visible) {
      worldOf(r.burial.s, r.burial.l, this.p);
      worldOf(r.burial.s + 2, r.burial.l, this.q);
      const up = r.outcome ? -0.05 : -0.3 * (1 - r.dug) * d;
      this.partner.position.set(this.p.x, this.p.y + up, this.p.z);
      this.partner.rotation.y = Math.atan2(this.q.x - this.p.x, this.q.z - this.p.z);
    }
    this.drawBeacon(r, arrow);
    this.drawGuide(r);
  }

  private drawBeacon(r: Rescue, arrow: number): void {
    const b = r.beacon;
    const searching = r.step !== 'lastSeen' && r.step !== 'done';
    const dist = b.live ? (b.distance < 10 ? b.distance.toFixed(1) : String(Math.round(b.distance))) : '--';
    const ang = Math.round(arrow / 0.087) * 0.087;
    this.beacon.paint(`${searching}|${dist}|${b.live ? ang.toFixed(2) : 'x'}|${r.step}`, (g, w, h) => {
      g.fillStyle = DIM;
      g.font = '600 26px system-ui, sans-serif';
      g.fillText(searching ? 'SEARCH' : 'SEND', 22, 46);
      g.fillStyle = b.live ? TEXT : DIM;
      g.font = '800 96px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText(dist, w / 2, h - 60);
      g.textAlign = 'left';
      g.font = '600 26px system-ui, sans-serif';
      g.fillText('m', w - 52, h - 60);
      if (b.live && r.step !== 'dig' && r.step !== 'probe') {
        // The arrow: up the device = straight ahead.
        g.save();
        g.translate(w / 2, h * 0.38);
        g.rotate(-ang);
        g.fillStyle = b.distance < 3 ? WARN : CYAN;
        g.beginPath();
        g.moveTo(0, -78); g.lineTo(44, -12); g.lineTo(15, -12); g.lineTo(15, 60); g.lineTo(-15, 60); g.lineTo(-15, -12); g.lineTo(-44, -12);
        g.closePath();
        g.fill();
        g.restore();
      }
    });
  }

  private drawGuide(r: Rescue): void {
    const g0 = Math.round(r.real * CLOCK_SCALE), clock = `${Math.floor(g0 / 60)}:${String(g0 % 60).padStart(2, '0')}`;
    if (r.outcome) {
      const col = r.outcome === 'saved' ? '#5dff9a' : r.outcome === 'injured' ? WARN : '#ff6b8a';
      this.guide.paint(`out|${r.outcome}|${clock}`, (g) => {
        g.fillStyle = col;
        g.font = '700 54px system-ui, sans-serif';
        g.fillText(r.outcome === 'saved' ? 'Airway clear: they are breathing' : r.outcome === 'injured' ? 'Out alive, but hurt and cold' : 'Recovered: too late', 32, 78);
        g.fillStyle = TEXT;
        g.font = '500 36px system-ui, sans-serif';
        g.fillText(`Clock ${clock}`, 32, 140);
      }, col);
      return;
    }
    const st = STEP_TEXT[r.step];
    const hint = r.nudge || (r.step === 'fine' && r.beacon.distance < 3 ? 'Beacon low. Lowest reading: press to mark' : '')
      || (r.step === 'lastSeen' ? 'Press to mark it and switch to search' : r.step === 'probe' ? `Press to probe  (${r.probes})` : r.step === 'dig' ? 'Dig: stroke both hands / alternate triggers / A-D' : '');
    const late = r.minutes > 15;
    const prog = r.step === 'dig' ? r.dug : -1;
    this.guide.paint(`${r.step}|${clock}|${hint}|${prog.toFixed(2)}`, (g, w, h) => {
      g.fillStyle = CYAN;
      g.font = '700 46px system-ui, sans-serif';
      g.fillText(st.title, 32, 66);
      g.fillStyle = late ? '#ff6b8a' : WARN;
      g.textAlign = 'right';
      g.fillText(clock, w - 32, 66);
      g.textAlign = 'left';
      g.fillStyle = DIM;
      g.font = '500 29px system-ui, sans-serif';
      wrap(g, st.why, 32, 112, w - 64, 36);
      g.fillStyle = TEXT;
      g.font = '600 32px system-ui, sans-serif';
      g.fillText(hint, 32, 214);
      if (prog >= 0) {
        g.fillStyle = 'rgba(63,244,255,0.25)';
        g.fillRect(32, h - 34, w - 64, 14);
        g.fillStyle = CYAN;
        g.fillRect(32, h - 34, (w - 64) * prog, 14);
      }
    });
  }
}

function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number): void {
  let line = '';
  for (const word of text.split(' ')) {
    const t = line ? `${line} ${word}` : word;
    if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lh; line = word; } else line = t;
  }
  if (line) g.fillText(line, x, y);
}

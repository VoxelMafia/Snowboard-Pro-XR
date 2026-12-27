import * as THREE from 'three';
import type { GroundSample } from '../terrain/Ground';
import type { Feature, FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { Tunnel } from '../terrain/Tunnels';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { Competition } from './Competition';
import { poster, type Poster } from './WordLayout';
import { OUT, OUT_ALL, WordMesh, measure } from './WordMesh';
import { FAR, Placer, gate, raise, type Hit, type PlaceAsk, type PlaceWorld } from './WordPlace';

/** Words standing at once: the one ridden past, the next, and one to spare. */
const WORDS = 3;
/** Seconds from a trick to its word, for a short name and for each letter past the tenth, and the most. */
const LEAD = 2.1, LEAD_LETTER = 0.045, LEAD_MOST = 2.9;
/** Places looked at in one frame. */
const PLACES = 6;
/** Slower than this nobody rides past anything: the word stands before them instead. */
const STANDING = 4;

interface Word {
  mesh: WordMesh;
  live: boolean;
  /** World place of its foot, and the way past it (level, length 1). */
  x: number; y: number; z: number; dx: number; dz: number;
  side: number;
  age: number;
  /** Seconds since it began to leave; under 0: it stays. */
  leaving: number;
  /** It leaves by itself after this long. */
  life: number;
  /** A word over the line goes when the eye is this near (and more at speed), m. */
  near: number;
  /** A call (a countdown, a finish): the next call takes its place at once. */
  call: boolean;
}

export interface WordWorld {
  spline: SlopeSpline;
  terrain: { heightLocal(s: number, l: number): number; sample(x: number, z: number, out: GroundSample): GroundSample };
  features: FeaturePlacer;
  crowns: { inside(x: number, y: number, z: number, pad?: number): boolean };
}

/** What the words need to know of this frame. */
export interface WordFrame {
  /** Shown at all (not under a menu, nor while the dream line rides). */
  on: boolean;
  physics: SnowboardPhysics;
  s: number; l: number;
  tunnel: boolean;
  origin: THREE.Vector3;
  camera: THREE.Camera;
  /** Tangents of half the picture's width; 0 = a headset. */
  view: number;
  night: number;
}

/**
 * The name of a trick stands in the world: a second or two down the line, beside it, letters coming up
 * out of the snow; the rider reads it, rides past, and it goes off in their slipstream. It has no body,
 * so nobody can run into it. One word per trick: in a quick chain they stand one after the other on
 * alternating sides. After a fall it stands small beside the way the rider slides.
 *
 * All memory is made at load. A trick costs a look round for a place, spread over six frames, and then one copy
 * of its letters; a frame costs a few comparisons and one or two draw calls while a word stands.
 */
export class TrickWords {
  readonly group = new THREE.Group();
  private readonly words: Word[] = [];
  private seq = 0;
  private bankSeq = 0;
  /** The word being made: what it says, its em in metres, and whether its place is found. One step a frame. */
  private pending: Word | null = null;
  private says: Poster | null = null;
  private em = 1;
  private placed = false;
  private lastSide = 0;
  private hint = 0;
  /** A call made while no words are shown (a track's name as its start is reached) is still said within this many seconds. */
  private late = 0;
  private readonly heading = new THREE.Vector3(0, 0, -1);
  private readonly was = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly flat = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly ground: GroundSample = { heightOnly: true, ifReady: true, height: 0, normal: new THREE.Vector3(0, 1, 0), surface: 'groomer' };
  private readonly loc = new Float64Array(2);
  private readonly found: Feature[] = [];
  private readonly tubes: Tunnel[] = [];
  private readonly placer: Placer;
  private readonly ask: PlaceAsk = { x: 0, y: 0, z: 0, dx: 0, dz: -1, speed: 0, lead: 0, width: 0, height: 0, view: 1, notSide: 0 };
  private readonly height = (s: number, l: number): number => this.w.terrain.heightLocal(s, l);
  private readonly world: PlaceWorld;

  /** `size`: 1 on a screen, more where the picture is small (a phone). `banked`: the points of a combo stand in the world too. */
  constructor(private readonly c: Competition, private readonly w: WordWorld, shadows: boolean, private readonly size = 1, private readonly banked = false) {
    for (let i = 0; i < WORDS; i++) {
      const mesh = new WordMesh(shadows);
      this.group.add(mesh.group);
      this.words.push({ mesh, live: false, x: 0, y: 0, z: 0, dx: 0, dz: -1, side: 0, age: 0, leaving: -1, life: 0, near: 3, call: false });
    }
    this.seq = 0; // (a track opened by its link has been named already)
    this.bankSeq = c.bankSeq;
    // (the first trick of a ride is as quick as the rest: the layout and the letters have run once)
    const warm = poster('FS Double Cork 1080 Tweaked Method', '+1,240 x3', measure);
    for (const word of this.words) word.mesh.set(warm, 1);
    this.world = {
      // (ground not laid yet: about where the slope goes on)
      ground: (x, z) => { const h = w.terrain.sample(x, z, this.ground).height; return h === h ? h : this.ask.y - 0.5 * Math.hypot(x - this.ask.x, z - this.ask.z); },
      crown: (x, y, z) => w.crowns.inside(x, y, z, 0.5),
      solid: (x, y, z) => w.features.solidAt(x, z, 0.8, y) !== null,
      slope: (x, z, out) => { w.spline.project(x, z, this.hint, out); },
      hits: (s0, s1, l0, l1, out) => this.hits(s0, s1, l0, l1, out),
    };
    this.placer = new Placer(this.world);
  }

  /** Takes every word away at once (a new run, another place on the mountain). */
  clear(): void {
    for (const w of this.words) this.drop(w);
    this.pending = null;
  }

  update(dt: number, f: WordFrame): void {
    const st = f.physics.state, c = this.c;
    const shown = this.group.visible;
    this.group.visible = f.on; // (every frame: back again as soon as a menu closes)
    const jumped = this.was.distanceToSquared(st.position) > 3600;
    this.was.copy(st.position);
    if (!f.on || jumped) {
      if (shown || jumped) this.clear();
      this.late = c.trickSeq !== this.seq && c.trickKind === 'call' ? 1.5 : Math.max(0, this.late - dt);
      this.seq = c.trickSeq; this.bankSeq = c.bankSeq;
      if (!f.on) return;
    }
    this.hint = f.s;
    this.follow(dt, f);
    if (this.late > 0 && (this.late -= dt) < 1.2) { this.late = 0; if (c.trickSeq === this.seq) this.say(f); } // (the camera has come along by then)
    if (c.trickSeq !== this.seq) { this.seq = c.trickSeq; this.say(f); }
    else if (this.banked && c.bankSeq !== this.bankSeq) { this.bankSeq = c.bankSeq; if (!st.crashed) this.say(f, true); }
    this.make();
    f.camera.getWorldPosition(this.eye).add(f.origin);
    const pace = Math.max(3, f.physics.speed);
    for (const w of this.words) {
      if (!w.live) continue;
      w.age += dt;
      if (w.leaving < 0) {
        // Ridden past: the first letters go just before it leaves the picture, the rest as the eye goes by.
        const to = (w.x - this.eye.x) * w.dx + (w.z - this.eye.z) * w.dz;
        if (w.age > w.life || to < (w.side === 0 ? w.near + 0.6 * pace : 0.3 * pace + 3)) w.leaving = 0;
        else if (w.side === 0 && f.view > 0 && w.age > 0.9 && this.look.set(w.x, w.y + w.mesh.height * 0.8, w.z).sub(f.origin).project(f.camera).y > 1) w.leaving = 0; // (it goes up out of the picture)
      } else w.leaving += dt;
      if (w.leaving > OUT + OUT_ALL) { this.drop(w); continue; }
      w.mesh.group.position.set(w.x - f.origin.x, w.y - f.origin.y, w.z - f.origin.z);
      w.mesh.move(w.age, w.leaving, w.side === 0 ? 1 : -w.side, f.night);
    }
  }

  private drop(w: Word): void {
    w.live = false;
    w.mesh.group.visible = false;
  }

  /** The way the rider is going, eased: a single turn does not throw the word off the line. */
  private follow(dt: number, f: WordFrame): void {
    const v = f.physics.state.velocity, sp = Math.hypot(v.x, v.z);
    if (sp > 2) {
      const k = Math.min(1, dt * 3);
      this.heading.x += (v.x / sp - this.heading.x) * k;
      this.heading.z += (v.z / sp - this.heading.z) * k;
      const n = Math.hypot(this.heading.x, this.heading.z);
      if (n > 0.2) { this.heading.x /= n; this.heading.z /= n; } else this.heading.set(v.x / sp, 0, v.z / sp);
    }
  }

  /** A word not in use, else the one that has stood longest. */
  private free(): Word {
    let best = this.words[0]!;
    for (const w of this.words) {
      if (!w.live) return w;
      if (w.age > best.age) best = w;
    }
    return best;
  }

  private say(f: WordFrame, bank = false): void {
    const c = this.c, st = f.physics.state, speed = f.physics.speed, kind = bank ? 'trick' : c.trickKind;
    const name = bank ? c.bankName : c.trickText, gold = bank ? c.bankText : c.trickChain ? `${c.trickPoints} ${c.trickChain}` : c.trickPoints;
    if (!name || name === 'Air') return; // (a hop is no trick: it only keeps the chain alive)
    const p = poster(name, gold, measure);
    // (a fall, or a new call: what stood there is over)
    for (const w of this.words) if (w.live && w.leaving < 0 && (st.crashed || (kind === 'call' && w.call))) w.leaving = 0;
    const w = this.free(), a = this.ask, view = f.view > 0 ? f.view : 1;
    const small = kind === 'fall' ? 0.7 : kind === 'small' ? 0.6 : 1;
    w.call = kind === 'call';
    w.side = 0;
    w.age = 0; w.leaving = -1; w.near = 3;
    a.x = st.position.x; a.y = st.position.y; a.z = st.position.z;
    a.dx = this.heading.x; a.dz = this.heading.z;
    a.speed = speed;
    a.view = view;
    a.notSide = this.lastSide;
    w.live = false;
    w.mesh.group.visible = false;
    w.mesh.lay(0, null);
    this.pending = w; this.says = p; this.placed = true;
    if (speed < STANDING) {
      // Before the eyes of someone who stands, over the snow and clear of their own body.
      f.camera.getWorldDirection(this.look);
      const n = Math.hypot(this.look.x, this.look.z) || 1, lx = this.look.x / n, lz = this.look.z / n, far = 12;
      w.near = -Infinity;
      f.camera.getWorldPosition(this.eye).add(f.origin);
      this.em = Math.min(0.85, (far * view * 1.15) / Math.max(1, p.width)) * (kind === 'fall' ? 0.7 : 1) * Math.min(1.2, this.size);
      w.x = this.eye.x + lx * far; w.z = this.eye.z + lz * far;
      w.y = Math.max(this.world.ground(w.x, w.z) + 0.6, this.eye.y + 0.5 + Math.min(0, this.look.y) * far * 0.6);
      // (from behind: over the rider's head, not behind their back)
      const body = (st.position.x - this.eye.x) * lx + (st.position.z - this.eye.z) * lz;
      if (body > 1.5 && body < far) {
        const top = Math.tan(Math.min(1.2, ((f.camera as THREE.PerspectiveCamera).fov * Math.PI) / 360 + Math.asin(this.look.y))) * far * 0.92 - p.height * this.em;
        w.y = Math.max(w.y, this.eye.y + Math.min(top, ((st.position.y + 2 - this.eye.y) * far) / body));
      }
      w.dx = lx; w.dz = lz;
      w.life = name.length <= 3 ? 1 : 2.2;
      this.stand(w, Math.atan2(-lx, -lz), 0);
      return;
    }
    a.lead = Math.min(LEAD_MOST, LEAD + LEAD_LETTER * Math.max(0, name.length - 10)) * (kind === 'small' ? 0.8 : 1);
    w.life = a.lead * 1.9 + 1.2;
    const far = Math.max(20, Math.min(FAR, speed * a.lead));
    // (through the rider's own eyes the picture is far wider, and everything in it smaller)
    const wide = Math.max(1, Math.min(1.5, view / 1.25));
    // Capitals of about three degrees where it comes up: ten times what a road sign asks for, so a glance is enough.
    const em = Math.max(1.2, Math.min(2.8, far * 0.057)) * small * this.size * wide;
    this.em = Math.min(em, (far * view * 0.62) / Math.max(1, p.width), (12 * wide) / Math.max(1, p.width));
    if (this.inTube(f, w, p.width, p.height, far)) return;
    a.width = p.width * this.em; a.height = p.height * this.em;
    w.dx = a.dx; w.dz = a.dz;
    if (w.call) this.over(w); else { this.placer.begin(a); this.placed = false; }
  }

  /** The next step of the word being made: a few more places looked at, or, once it has its place, its letters set. */
  private make(): void {
    const w = this.pending, a = this.ask;
    if (!w || !this.says) return;
    if (!this.placed) {
      if (!this.placer.look(a, PLACES)) return;
      this.placed = true;
      const at = this.placer.best;
      if (at.side === 0 || raise(this.world, a, at) > 0.6) this.over(w);
      else {
        w.x = at.x; w.y = at.y; w.z = at.z; w.side = at.side;
        this.stand(w, at.yaw, at.pitch);
      }
      this.lastSide = at.side;
      return;
    }
    w.mesh.set(this.says, this.em);
    if (w.side !== 0) this.light(w);
    w.age = 0;
    w.live = true;
    w.mesh.group.visible = true;
    this.pending = null;
  }

  private stand(w: Word, yaw: number, pitch: number): void {
    w.mesh.group.rotation.set(pitch, yaw, 0, 'YXZ');
  }

  /** Over the line, and smaller: calls while riding (a finish, a friend's result), and names with no room beside it. */
  private over(w: Word): void {
    if (!w.call) { this.em *= 0.72; this.ask.width *= 0.72; this.ask.height *= 0.72; }
    const at = gate(this.world, this.ask, this.placer.best);
    w.x = at.x; w.y = at.y; w.z = at.z; w.side = 0;
    this.stand(w, at.yaw, 0);
  }

  /** In a tube there is no beside: the word hangs under the vault, over the middle of the way, near enough to be round no bend. False: no tube here or before the rider, or the way out is close. */
  private inTube(f: WordFrame, w: Word, width: number, height: number, far: number): boolean {
    const tunnels = this.w.features.tunnels;
    let t: Tunnel | null, s = f.s + Math.max(18, Math.min(30, f.physics.speed * 1.7));
    if (f.tunnel) t = tunnels.nearest(f.s, f.l, tunnels.around(f.s, f.l, this.tubes, 4));
    else {
      // Riding at a mouth: the place down the line is in the hill. The word hangs just inside.
      this.w.spline.project(f.physics.state.position.x + this.heading.x * far, f.physics.state.position.z + this.heading.z * far, f.s, this.loc);
      const l = this.loc[1]!;
      t = tunnels.nearest(this.loc[0]!, l, tunnels.around(this.loc[0]!, l, this.tubes, 0));
      // (level with its floor, that is, not up on its roof or beside it)
      if (t && t.sa > f.s ? Math.abs((f.l + l) / 2 - t.l) > 9 : t && Math.abs(f.physics.state.position.y - tunnels.floorAt(t, f.s, this.height, f.l)) > 4) t = null;
      if (t && t.sa - f.s > 32) t = null; // (far off yet, small in its mouth, and the rider may well turn past it)
      if (t) s = Math.max(s, t.sa + 9);
    }
    if (!t || f.s > t.sb - 16) return false;
    s = Math.min(s, t.sb - 2);
    const r = tunnels.routeNear(t, s, f.l), at = tunnels.at(t, r, s), l = at.c, room = at.ht, wide = at.w;
    const floor = tunnels.floorAt(t, s, this.height, l, r);
    this.em = Math.min((wide * 1.05) / Math.max(1, width), (room * 0.3) / Math.max(1, height));
    w.y = floor + room * 0.8 - height * this.em;
    this.w.spline.toWorldXZ(s, l, this.loc);
    w.x = this.loc[0]!; w.z = this.loc[1]!;
    const back = tunnels.at(t, r, s - 8).c;
    this.w.spline.toWorldXZ(s - 8, back, this.loc);
    const dx = w.x - this.loc[0]!, dz = w.z - this.loc[1]!, n = Math.hypot(dx, dz) || 1;
    w.dx = dx / n; w.dz = dz / n;
    this.stand(w, Math.atan2(-w.dx, -w.dz), 0);
    return true;
  }

  /** The light it lays on the snow in the dark. */
  private light(w: Word): void {
    const g = this.world.ground, e = 3, h = g(w.x, w.z);
    this.flat.set(h - g(w.x + e, w.z), e, h - g(w.x, w.z + e)).normalize();
    this.flat.applyQuaternion(this.turn.setFromEuler(w.mesh.group.rotation).invert());
    w.mesh.lay(this.placer.best.over, this.flat);
  }

  private hits(s0: number, s1: number, l0: number, l1: number, out: Hit[]): number {
    const list = this.w.features.featuresIn(s0, s1, this.found, l0, l1);
    let n = 0;
    for (let i = 0; i < list.length && n < out.length; i++) {
      const f = list[i]!;
      if (f.kind === 'glade' || f.kind === 'couloir' || f.kind === 'pond' || f.kind === 'spine' || f.width > 45) continue; // (whole faces, nothing to aim at)
      const h = out[n]!;
      h.l0 = f.lateral - f.width / 2; h.l1 = f.lateral + f.width / 2;
      if (h.l1 < l0 || h.l0 > l1) continue;
      h.s0 = f.s; h.s1 = f.s + f.length;
      n++;
    }
    return n;
  }
}

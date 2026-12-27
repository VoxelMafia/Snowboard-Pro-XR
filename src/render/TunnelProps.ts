import * as THREE from 'three';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { inRoom } from '../terrain/halls/Cave';
import { RAIL_TOP, type TunnelRails } from '../terrain/TunnelRails';
import type { Tunnel, Tunnels } from '../terrain/Tunnels';
import { merge, paint, standIn } from './Models';

/** Tunnel systems drawn with their props at once (one slot each). */
const SLOTS_DESKTOP = 4, SLOTS_QUEST = 3;
/** Route colours inside: the lower route ice-cyan, the lifted one violet, a hall's third way gold (so a rider knows which way they took). */
const ROUTE_GLOW = [0x47e6ff, 0xb46bff, 0xffc861] as const;
/** A hall's gallery: rose, as the light in its windows. */
const GALLERY_GLOW = 0xff5c98;
/** The line along a kicker's lip in here: the dye of those out on the snow, lit up. Its width, and how far it runs from the lip's middle at most, m. */
const KICKER_GLOW = 0x1284ff, LIP_WIDE = 0.22, LIP_MOST = 7;
/**
 * It lies this far before the edge, m: a tunnel's mesh rounds the last metre off, and on the edge itself the line hung in the air.
 * A hall's has corners on the edge itself (caveCrease); there it lies on the edge, and so high over the floor that the straight
 * runs of the headset's mesh across the lane's round bed stay under it.
 */
const LIP_BACK = 0.9, LIP_UP = 0.04, HALL_LIP_BACK = 0.04, HALL_LIP_UP = 0.1;
/** How dark it has to be round a lip for that line (Tunnels.darkAt). */
const LIP_DARK = 0.3;
const STEEL = 0x8d98a4;
/** Glow is drawn brighter than white so the bloom haloes it (unlit: it is the light). */
const GLOW_GAIN = 2.6;

/** This near to the rider a rail shows even without the ice round it, m: it can be ridden before its tunnel is drawn, so it has to be seen. */
const BARE_RAIL = 90;
/** Steps down a tunnel at which its ice is asked for, m (a tile is longer). */
const LOOK = 10;

interface Slot { group: THREE.Group; steel: THREE.Mesh; glow: THREE.Mesh; id: number; t: Tunnel | null }

/**
 * What makes a tunnel readable inside (its mouths read by their shape and their blue ice alone:
 * no lamps out on the snow):
 * - inside, glowing studs set into both walls every 12 m, cyan down one route and violet down the
 *   other, brighter round the ice hall, so the split reads at once and the walls catch the light;
 * - a glowing blue line along the lip of every kicker in there;
 * - the grind rails of TunnelRails: a steel round bar on short posts, glowing caps at both ends.
 * One merged mesh per system for the steel and one for the glow, in a small pool, built when the
 * system comes into range (at most one a frame); nothing is made per frame.
 */
export class TunnelProps {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];
  private readonly found: Tunnel[] = [];
  private readonly origin = new THREE.Vector3();
  private readonly w = new Float64Array(2);
  private atS = NaN;
  private atL = NaN;
  private readonly byNear = (a: Tunnel, b: Tunnel): number => this.off(a) - this.off(b);

  constructor(
    private readonly tunnels: Tunnels,
    private readonly rails: TunnelRails,
    private readonly terrain: ChunkGenerator,
    private readonly spline: SlopeSpline,
    detail: boolean,
  ) {
    const steel = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.55 });
    const glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false });
    for (let i = 0; i < (detail ? SLOTS_DESKTOP : SLOTS_QUEST); i++) {
      const g = new THREE.Group();
      const s = new THREE.Mesh(standIn(), steel), gl = new THREE.Mesh(standIn(), glow);
      s.castShadow = detail;
      s.frustumCulled = gl.frustumCulled = false;
      g.add(s, gl);
      g.visible = false;
      this.group.add(g);
      this.slots.push({ group: g, steel: s, glow: gl, id: -1, t: null });
    }
  }

  private off(t: Tunnel): number {
    return Math.max(0, t.sa - this.atS, this.atS - t.sb) + Math.abs(t.l - this.atL) * 0.5;
  }

  setOrigin(o: THREE.Vector3): void {
    for (const s of this.slots) s.group.position.add(this.origin).sub(o);
    this.origin.copy(o);
  }

  /** Are the sections of a stretch there to read (MountainClient.laidOut)? */
  laidOut: ((s0: number, s1: number, l0: number, l1: number) => boolean) | null = null;

  /** Is the near ground, tunnels and all, drawn at a place (TerrainRenderer.drawnAt)? Farther out nothing draws a tunnel: its studs would float in the air. */
  drawn: ((s: number, l: number) => boolean) | null = null;

  update(riderS: number, riderL: number): void {
    this.lay(riderS, riderL);
    if (!this.drawn) return;
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]!, t = slot.t;
      if (slot.id < 0 || !t) continue;
      const off = Math.hypot(Math.max(0, t.sa - riderS, riderS - t.sb), Math.max(0, Math.abs(t.l - riderL) - this.tunnels.reachOf(t))), ice = this.iced(t, riderS);
      // (inside a long one its lights are on though its far end is not made yet)
      slot.glow.visible = ice || (off === 0 && this.drawn(riderS, riderL));
      slot.steel.visible = ice || off < BARE_RAIL;
    }
  }

  /** Is all of t drawn from the rider on (from its upper mouth, if they are above it)? What lies behind them is let go of first. */
  private iced(t: Tunnel, riderS: number): boolean {
    for (let s = Math.min(t.sb, Math.max(t.sa, riderS)); ; s = Math.min(t.sb, s + LOOK)) {
      if (!this.drawn!(s, t.l)) return false;
      if (s >= t.sb) return true;
    }
  }

  private lay(riderS: number, riderL: number): void {
    if (Math.abs(riderS - this.atS) < 6 && Math.abs(riderL - this.atL) < 6) return;
    if (this.laidOut && !this.laidOut(riderS - 160, riderS + 520, riderL - 320, riderL + 320)) return;
    this.atS = riderS; this.atL = riderL;
    const list = this.tunnels.within(riderS - 160, riderS + 520, riderL - 320, riderL + 320, this.found);
    list.sort(this.byNear);
    if (list.length > this.slots.length) list.length = this.slots.length;
    for (const s of this.slots) if (s.id >= 0 && !list.some((t) => t.id === s.id)) { s.id = -1; s.group.visible = false; }
    for (const t of list) {
      if (this.slots.some((s) => s.id === t.id)) continue;
      const slot = this.slots.find((s) => s.id < 0);
      if (!slot) break;
      if (!this.build(t, slot)) { this.atS = NaN; break; } // (its snow is not made yet: next frame)
      if (list.some((x) => !this.slots.some((s) => s.id === x.id))) this.atS = NaN; // one a frame; more to come
      break;
    }
  }

  private readonly spot = new Float64Array(2);
  /** Where a hall's wall stands to one side of a lane, up over the snow banked on it, into `spot` (l, y); false where there is none: a window, a room beside. */
  private shoulder(t: Tunnel, s: number, c: number, f: number, w: number, ht: number, sd: number): boolean {
    const list = [t];
    for (let d = w * 0.5; d < w + 3.5; d += 0.2) {
      const l = c + sd * d, y = f + ht * 0.45 + d * 0.35, h = this.terrain.heightLocal(s, l);
      if (this.tunnels.solid(s, l, y - h, h, list) < -0.05) continue;
      this.spot[0] = l; this.spot[1] = y;
      return d > w * 0.5;
    }
    return false;
  }

  private build(t: Tunnel, slot: Slot): boolean {
    const tn = this.tunnels, tr = this.terrain;
    // Every chunk the props read must be made already (asking puts it on its way): reading one that
    // is not would build it on the spot, a stall of a frame or two (the floor's profile reads 24 m
    // past each mouth).
    let ready = true;
    const side = tn.reachOf(t);
    for (let s = t.sa - 26; s <= t.sb + 26 + 15.99; s += 16) {
      for (const l of [t.l - side, t.l, t.l + side]) ready = tr.ask(Math.min(s, t.sb + 26), l) && ready;
    }
    if (!ready) return false;
    const steel: THREE.BufferGeometry[] = [], glow: THREE.BufferGeometry[] = [];
    const v = new THREE.Vector3(), v2 = new THREE.Vector3();
    const len = t.sb - t.sa;
    const floorOf = (r: number, s: number): number => t.dig > 0
      ? tn.dugFloor(t, t.routes[r]!, s)
      : tn.floorAt(t, s, (ss, ll) => tr.heightLocal(ss, ll), tn.at(t, t.routes[r]!, s).c, t.routes[r]!);
    const at = (s: number, l: number, y: number, out: THREE.Vector3): THREE.Vector3 => {
      this.spline.toWorldXZ(s, l, this.w);
      return out.set(this.w[0]! - this.origin.x, y - this.origin.y, this.w[1]! - this.origin.z);
    };
    // Inside: studs in both walls, each route its own colour; brighter and higher round the hall.
    for (let r = 0; r < t.routes.length; r++) {
      const route = t.routes[r]!;
      for (let u = (route.from ?? 0) + 10; u < (route.to ?? len) - (t.end !== undefined ? 24 : 8); u += 12) {
        if (route.sky && (u < 28 || u > route.sky.down)) continue; // (a chute's open top and its way into the gallery stay dark)
        if (t.cave && inRoom(t.cave, r, u)) continue; // (a hall's lanes have no walls to set them in)
        const s = t.sa + u, p = tn.at(t, route, s), c = p.c, w = p.w, cosA = p.cosA, hall = p.hall;
        const f = floorOf(r, s);
        if (t.cave) {
          for (const sd of [-1, 1]) if (this.shoulder(t, s, c, f, w, p.ht, sd)) glow.push(orb(at(s, this.spot[0]!, this.spot[1]!, v), 0.2, r < t.cave.ways.length ? ROUTE_GLOW[r]! : GALLERY_GLOW));
          continue;
        }
        for (const sd of [-1, 1]) {
          glow.push(orb(at(s, c + (sd * (w - 0.35)) / cosA, f + 1.1, v), 0.16, ROUTE_GLOW[r % 3]!));
          if (hall > 0.5) glow.push(orb(at(s, c + (sd * (w * 0.8)) / cosA, f + 5, v), 0.28, ROUTE_GLOW[r % 3]!));
        }
      }
    }
    // Its kickers' lips: the blue line of the kickers out on the snow, but glowing. Only in here: out there it is dye (Darius, 2026-12-27).
    for (const p of tn.lips(t)) {
      const floor = (s: number, l: number): number => t.dig > 0 ? tn.dugFloor(t, t.routes[p.route]!, s) : tn.floorAt(t, s, (a, b) => tr.heightLocal(a, b), l, t.routes[p.route]!);
      const y0 = floor(p.s, p.l), line: THREE.Vector3[] = [];
      if (!t.cave && tn.darkAt(p.s, p.l, y0 + 1, tr.heightLocal(p.s, p.l)) < LIP_DARK) continue; // (out in the open already)
      // (as wide as the floor breaks off behind it, and never up the walls)
      const breaks = (l: number): boolean => { const y = floor(p.s, l); return Math.abs(y - y0) < 0.8 && y - floor(p.s + 2.5, l) > 0.6; };
      let l0 = p.l, l1 = p.l;
      while (l0 > p.l - LIP_MOST && breaks(l0 - 0.25)) l0 -= 0.25;
      while (l1 < p.l + LIP_MOST && breaks(l1 + 0.25)) l1 += 0.25;
      const n = Math.ceil((l1 - l0) / 0.5);
      if (n < 4) continue;
      const near = t.cave ? HALL_LIP_BACK : LIP_BACK, up = t.cave ? HALL_LIP_UP : LIP_UP;
      for (let i = 0; i <= n; i++) for (const back of [near, near + LIP_WIDE]) {
        const l = l0 + ((l1 - l0) * i) / n, s = p.s - back;
        line.push(at(s, l, floor(s, l) + up, new THREE.Vector3()));
      }
      glow.push(ribbon(line, KICKER_GLOW));
    }
    // Rails: steel round bar on short posts, glowing end caps.
    for (const rail of this.rails.railsOf(t)) {
      for (const piece of rail.rails) {
        v.copy(piece.a).sub(this.origin); v2.copy(piece.b).sub(this.origin);
        steel.push(bar(v, v2, 0.05, STEEL));
        steel.push(cylinder(v.setY(v.y - RAIL_TOP), 0.04, RAIL_TOP, STEEL));
      }
      const first = rail.rails[0]!, last = rail.rails[rail.rails.length - 1]!;
      glow.push(orb(v.copy(first.a).sub(this.origin), 0.1, ROUTE_GLOW[rail.route % 2]!));
      glow.push(orb(v.copy(last.b).sub(this.origin), 0.1, ROUTE_GLOW[rail.route % 2]!));
    }
    slot.steel.geometry.dispose();
    slot.glow.geometry.dispose();
    slot.steel.geometry = steel.length ? merge(steel) : standIn();
    slot.glow.geometry = glow.length ? merge(glow) : standIn();
    for (const g of [...steel, ...glow]) g.dispose();
    slot.group.position.set(0, 0, 0);
    slot.group.visible = true;
    slot.id = t.id; slot.t = t;
    return true;
  }
}

/** A flat band from pairs of points, its first edge and its second, seen from above. */
function ribbon(pairs: readonly THREE.Vector3[], hex: number): THREE.BufferGeometry {
  const at: number[] = [], put = (p: THREE.Vector3): void => { at.push(p.x, p.y, p.z); };
  for (let i = 0; i + 3 < pairs.length; i += 2) {
    const [a, b, c, d] = [pairs[i]!, pairs[i + 1]!, pairs[i + 2]!, pairs[i + 3]!];
    // (whichever way round faces up)
    const up = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z) > 0;
    for (const p of up ? [a, b, c, c, b, d] : [a, c, b, b, c, d]) put(p);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  return shine(paint(g, hex));
}

/** A vertical post standing on `foot`. */
function cylinder(foot: THREE.Vector3, r: number, h: number, hex: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, h, 6, 1);
  g.translate(foot.x, foot.y + h / 2, foot.z);
  return paint(g, hex);
}

/** A round bar from a to b. */
function bar(a: THREE.Vector3, b: THREE.Vector3, r: number, hex: number): THREE.BufferGeometry {
  const d = new THREE.Vector3().subVectors(b, a), n = d.length();
  const g = new THREE.CylinderGeometry(r, r, n, 8, 1);
  g.translate(0, n / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(n)));
  g.translate(a.x, a.y, a.z);
  return paint(g, hex);
}

/** A glowing lamp at c (its colour above white: it is drawn unlit, into the bloom). */
function orb(c: THREE.Vector3, r: number, hex: number): THREE.BufferGeometry {
  return shine(paint(new THREE.IcosahedronGeometry(r, 1).translate(c.x, c.y, c.z), hex));
}

/** Makes painted geometry bright enough to glow. */
function shine(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const col = g.getAttribute('color') as THREE.BufferAttribute;
  const a = col.array as Float32Array;
  for (let i = 0; i < a.length; i++) a[i] = a[i]! * GLOW_GAIN;
  return g;
}

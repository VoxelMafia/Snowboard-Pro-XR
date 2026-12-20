import * as THREE from 'three';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { RAIL_TOP, type TunnelRails } from '../terrain/TunnelRails';
import { EXIT_AT, TUBE_W, type Tunnel, type Tunnels } from '../terrain/Tunnels';
import { merge, paint } from './Models';

/** Tunnel systems drawn with their props at once (one slot each). */
const SLOTS_DESKTOP = 4, SLOTS_QUEST = 3;
/** Route colours inside: the lower route ice-cyan, the lifted one violet (so a rider knows which way they took). */
const ROUTE_GLOW = [0x47e6ff, 0xb46bff] as const;
const BEACON = 0x5ff4ff, STEEL = 0x8d98a4, POLE = 0x2b3038;
/** Glow is drawn brighter than white so the bloom haloes it (unlit: it is the light). */
const GLOW_GAIN = 2.6;

interface Slot { group: THREE.Group; steel: THREE.Mesh; glow: THREE.Mesh; id: number }

/**
 * What makes a tunnel readable from up the slope and inside it:
 * - at every mouth two tall beacon poles with glowing ice-blue lamps, and a line of small lanterns
 *   in the snow leading in from 50 m above (a runway: seen from far up the face, day or night);
 * - inside, glowing studs set into both walls every 12 m, cyan down one route and violet down the
 *   other, brighter round the ice hall, so the split reads at once and the walls catch the light;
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
      const s = new THREE.Mesh(new THREE.BufferGeometry(), steel), gl = new THREE.Mesh(new THREE.BufferGeometry(), glow);
      s.castShadow = detail;
      s.frustumCulled = gl.frustumCulled = false;
      g.add(s, gl);
      g.visible = false;
      this.group.add(g);
      this.slots.push({ group: g, steel: s, glow: gl, id: -1 });
    }
  }

  private off(t: Tunnel): number {
    return Math.max(0, t.sa - this.atS, this.atS - t.sb) + Math.abs(t.l - this.atL) * 0.5;
  }

  setOrigin(o: THREE.Vector3): void {
    for (const s of this.slots) s.group.position.add(this.origin).sub(o);
    this.origin.copy(o);
  }

  update(riderS: number, riderL: number): void {
    if (Math.abs(riderS - this.atS) < 6 && Math.abs(riderL - this.atL) < 6) return;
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

  private build(t: Tunnel, slot: Slot): boolean {
    const tn = this.tunnels, tr = this.terrain;
    // The snow under the outside props must be there (asking makes it on its way).
    let ready = true;
    for (const s of [t.sa - 60, t.sa - 4, t.sb + 4]) ready = tr.ask(s, t.l) && ready;
    if (!ready) return false;
    const steel: THREE.BufferGeometry[] = [], glow: THREE.BufferGeometry[] = [];
    const v = new THREE.Vector3(), v2 = new THREE.Vector3();
    const len = t.sb - t.sa;
    const surf = (s: number, l: number, up: number, out: THREE.Vector3): THREE.Vector3 => {
      this.spline.toWorldXZ(s, l, this.w);
      return out.set(this.w[0]! - this.origin.x, tr.heightLocal(s, l) + up - this.origin.y, this.w[1]! - this.origin.z);
    };
    const floorOf = (r: number, s: number): number => t.dig > 0
      ? tn.dugFloor(t, t.routes[r]!, s)
      : tn.floorAt(t, s, (ss, ll) => tr.heightLocal(ss, ll), tn.at(t, t.routes[r]!, s).c, t.routes[r]!);
    const at = (s: number, l: number, y: number, out: THREE.Vector3): THREE.Vector3 => {
      this.spline.toWorldXZ(s, l, this.w);
      return out.set(this.w[0]! - this.origin.x, y - this.origin.y, this.w[1]! - this.origin.z);
    };
    // Mouths: beacons each side, and at the entrance a lantern runway leading in.
    const mouth = (s: number, entrance: boolean): void => {
      const c = tn.at(t, t.routes[0]!, Math.min(t.sb, Math.max(t.sa, s))).c;
      for (const sd of [-1, 1]) {
        surf(s, c + sd * (TUBE_W + 3), 0, v);
        steel.push(cylinder(v, 0.09, 5.2, POLE));
        glow.push(orb(v2.copy(v).setY(v.y + 5.4), 0.42, BEACON));
        if (!entrance) continue;
        for (let i = 1; i <= 6; i++) {
          surf(s - i * 9, c + sd * 5.5, 0, v);
          steel.push(cylinder(v, 0.04, 0.55, POLE));
          glow.push(orb(v2.copy(v).setY(v.y + 0.65), 0.17, BEACON));
        }
      }
    };
    mouth(t.sa - 4, true);
    mouth(t.sb + 4, false);
    // Inside: studs in both walls, each route its own colour; brighter and higher round the hall.
    for (let r = 0; r < t.routes.length; r++) {
      const route = t.routes[r]!;
      for (let u = 10; u < len - 8; u += 12) {
        const s = t.sa + u, p = tn.at(t, route, s), c = p.c, w = p.w, cosA = p.cosA, hall = p.hall;
        const f = floorOf(r, s);
        for (const sd of [-1, 1]) {
          glow.push(orb(at(s, c + (sd * (w - 0.35)) / cosA, f + 1.1, v), 0.16, ROUTE_GLOW[r % 2]!));
          if (hall > 0.5) glow.push(orb(at(s, c + (sd * (w * 0.8)) / cosA, f + 5, v), 0.28, ROUTE_GLOW[r % 2]!));
        }
      }
      // The exit kicker's lip, marked like a park lip.
      if (t.dig > 0 && r === 0) {
        const s = t.sb - EXIT_AT, c = tn.at(t, route, s).c, f = floorOf(r, s);
        for (const sd of [-1, 1]) glow.push(orb(at(s, c + sd * (TUBE_W - 1), f + 0.3, v), 0.2, 0xffc861));
      }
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
    slot.steel.geometry = steel.length ? merge(steel) : new THREE.BufferGeometry();
    slot.glow.geometry = glow.length ? merge(glow) : new THREE.BufferGeometry();
    for (const g of [...steel, ...glow]) g.dispose();
    slot.group.position.set(0, 0, 0);
    slot.group.visible = true;
    slot.id = t.id;
    return true;
  }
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
  const g = paint(new THREE.IcosahedronGeometry(r, 1).translate(c.x, c.y, c.z), hex);
  const col = g.getAttribute('color') as THREE.BufferAttribute;
  const a = col.array as Float32Array;
  for (let i = 0; i < a.length; i++) a[i] = a[i]! * GLOW_GAIN;
  return g;
}

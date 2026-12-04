import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { fabric } from './Fabric';
import { ellipse, Loft, profile } from './Loft';
import { mergeByMaterial } from './MergeStatic';

const hasDOM = typeof document !== 'undefined';

export const BOARD_LENGTH = 1.56;
const WAIST = 0.252;
const TIP_WIDTH = 0.296;
const THICK = 0.016;
/** Contact points of the effective edge from the centre, m. */
const CONTACT = 0.6;
/** Binding stance: half-width and duck angles (front, back) in radians. */
export const STANCE_HALF = 0.27;
const ANGLE_FRONT = (15 * Math.PI) / 180;
const ANGLE_BACK = (-6 * Math.PI) / 180;

/** Topsheet: warm-to-cool sunset fade with a line-art ridge and a stamped logo strip (no brand). */
function topsheetTexture(): THREE.Texture | null {
  if (!hasDOM) return null;
  const W = 1024, H = 192;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, '#1d2a3c');
  grad.addColorStop(0.35, '#2f4a63');
  grad.addColorStop(0.62, '#d1763a');
  grad.addColorStop(0.82, '#efb562');
  grad.addColorStop(1, '#f6dfae');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  // Sun disc and rays.
  g.globalAlpha = 0.85;
  g.fillStyle = '#fff1cf';
  g.beginPath(); g.arc(W * 0.78, H * 0.46, 34, 0, Math.PI * 2); g.fill();
  g.globalAlpha = 0.18;
  for (let i = 0; i < 18; i++) {
    g.save(); g.translate(W * 0.78, H * 0.46); g.rotate((i / 18) * Math.PI * 2);
    g.fillRect(40, -2, 140, 4); g.restore();
  }
  g.globalAlpha = 1;
  // Mountain ridgeline silhouettes.
  const ridge = (y0: number, amp: number, col: string, seed: number) => {
    g.fillStyle = col;
    g.beginPath(); g.moveTo(0, H);
    for (let x = 0; x <= W; x += 8) {
      const y = y0 - amp * (0.5 + 0.5 * Math.sin(x * 0.013 + seed)) * (0.6 + 0.4 * Math.sin(x * 0.041 + seed * 2)) - 10 * Math.abs(Math.sin(x * 0.11 + seed));
      g.lineTo(x, y);
    }
    g.lineTo(W, H); g.closePath(); g.fill();
  };
  ridge(H * 0.8, 70, 'rgba(24,34,48,0.55)', 1.2);
  ridge(H * 0.95, 50, 'rgba(14,20,30,0.85)', 3.7);
  // Contour lines.
  g.strokeStyle = 'rgba(255,240,210,0.22)';
  g.lineWidth = 2;
  for (let k = 0; k < 7; k++) {
    g.beginPath();
    for (let x = 0; x <= W; x += 10) {
      const y = 24 + k * 22 + 8 * Math.sin(x * 0.012 + k * 0.7);
      if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }
  // Stance reference marks and a tidy spec strip.
  g.fillStyle = 'rgba(255,255,255,0.55)';
  for (const u of [0.5 - STANCE_HALF / BOARD_LENGTH, 0.5 + STANCE_HALF / BOARD_LENGTH]) {
    for (let d = -3; d <= 3; d++) g.fillRect(W * u + d * 9 - 1, H - 16, 2, d === 0 ? 12 : 6);
  }
  g.font = '600 15px system-ui, sans-serif';
  g.fillStyle = 'rgba(255,248,232,0.8)';
  g.fillText('156  ·  DIRECTIONAL CAMBER  ·  7.5 m SIDECUT', 28, 22);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function baseTexture(): THREE.Texture | null {
  if (!hasDOM) return null;
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = '#101317';
  g.fillRect(0, 0, 512, 96);
  // Sintered-base sheen streaks and a die-cut stripe.
  for (let i = 0; i < 300; i++) {
    g.fillStyle = `rgba(255,255,255,${0.02 + Math.random() * 0.03})`;
    g.fillRect(Math.random() * 512, Math.random() * 96, 30 + Math.random() * 80, 1);
  }
  g.fillStyle = '#c9772f';
  g.fillRect(0, 40, 512, 16);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Outline in (x = along the board, y = across) with a radial sidecut and elliptical tips. */
function boardShape(): THREE.Shape {
  const half = BOARD_LENGTH / 2;
  const s = new THREE.Shape();
  const pts: THREE.Vector2[] = [];
  const N = 48;
  // Width along the board: sidecut arc between contact points, rounded tips beyond.
  const widthAt = (x: number): number => {
    const ax = Math.abs(x);
    if (ax <= CONTACT) {
      const u = ax / CONTACT;
      return WAIST + (TIP_WIDTH - 0.004 - WAIST) * u * u;
    }
    const u = (ax - CONTACT) / (half - CONTACT); // 0 at contact, 1 at the very tip
    return (TIP_WIDTH - 0.004) * Math.sqrt(Math.max(0, 1 - Math.pow(u, 2.4))) + 0.004 * (1 - u);
  };
  for (let i = 0; i <= N; i++) { const x = -half + (i / N) * BOARD_LENGTH; pts.push(new THREE.Vector2(x, -widthAt(x) / 2)); }
  for (let i = N; i >= 0; i--) { const x = -half + (i / N) * BOARD_LENGTH; pts.push(new THREE.Vector2(x, widthAt(x) / 2)); }
  s.setFromPoints(pts);
  return s;
}

/** Deck lies in board space: length along z (nose = -z), width along x, top at y = THICK. */
function makeDeck(): THREE.Mesh {
  const geo = new THREE.ExtrudeGeometry(boardShape(), {
    depth: THICK, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.0025, bevelSegments: 2, curveSegments: 4, steps: 1,
  });
  // Shape x -> board z (nose at -z), shape y -> board x, extrude depth -> y.
  const p = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  const half = BOARD_LENGTH / 2;
  const lift = (z: number): number => {
    const az = Math.abs(z);
    if (az > CONTACT) { const u = (az - CONTACT) / (half - CONTACT); return 0.075 * u * u * (z < 0 ? 1.08 : 0.92); }
    return 0.004 * (1 - (az / CONTACT) * (az / CONTACT)); // camber
  };
  for (let i = 0; i < p.count; i++) {
    const sx = p.getX(i), sy = p.getY(i), sz = p.getZ(i);
    const z = sx, x = sy;
    p.setXYZ(i, x, sz + lift(z), z);
    uv.setXY(i, 0.5 - z / BOARD_LENGTH, 0.5 + x / TIP_WIDTH);
    const nx = nrm.getX(i), ny = nrm.getY(i), nz = nrm.getZ(i);
    if (Math.abs(nz) > 0.99) {
      // Cap (top or base): tilt with the rocker slope.
      const slope = (lift(z + 0.001) - lift(z - 0.001)) / 0.002;
      const l = Math.hypot(1, slope);
      nrm.setXYZ(i, 0, Math.sign(nz) / l, -Math.sign(nz) * slope / l);
    } else {
      nrm.setXYZ(i, ny, nz, nx);
    }
  }
  if (!geo.index) geo.setIndex(Array.from({ length: p.count }, (_, i) => i));
  const top = new THREE.MeshPhysicalMaterial({ map: topsheetTexture(), roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.2 });
  const side = new THREE.MeshStandardMaterial({ color: 0xbfc4c9, metalness: 0.85, roughness: 0.3 }); // steel edge + sidewall
  // ExtrudeGeometry groups: 0 = caps (top and base), 1 = sides.
  const deck = new THREE.Mesh(geo, [top, side]);
  // Base gets its own material: split the caps by facing.
  const idx = geo.index!;
  const n = geo.getAttribute('normal');
  const g0 = geo.groups[0]!;
  const topIdx: number[] = [], baseIdx: number[] = [];
  for (let i = g0.start; i < g0.start + g0.count; i += 3) {
    const a = idx.getX(i);
    (n.getY(a) > 0 ? topIdx : baseIdx).push(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
  }
  const rest: number[] = [];
  for (const g of geo.groups.slice(1)) for (let i = g.start; i < g.start + g.count; i++) rest.push(idx.getX(i));
  geo.setIndex([...topIdx, ...baseIdx, ...rest]);
  geo.clearGroups();
  geo.addGroup(0, topIdx.length, 0);
  geo.addGroup(topIdx.length, baseIdx.length, 2);
  geo.addGroup(topIdx.length + baseIdx.length, rest.length, 1);
  const base = new THREE.MeshStandardMaterial({ map: baseTexture(), roughness: 0.25, metalness: 0.1 });
  deck.material = [top, side, base];
  deck.castShadow = true;
  deck.receiveShadow = true;
  return deck;
}

// Boot cross-sections along its centre line: shaft top, ankle, instep, toe box, toe tip.
const BOOT_W = [[0, 0.066], [0.25, 0.062], [0.5, 0.058], [0.75, 0.056], [0.92, 0.045], [1, 0.012]] as const;
const BOOT_H = [[0, 0.07], [0.25, 0.078], [0.5, 0.052], [0.75, 0.04], [0.92, 0.034], [1, 0.01]] as const;

/** One binding + boot, built along +x (toe) with the foot centred at the origin, sitting on the deck. */
function makeBinding(mats: { plate: THREE.Material; strap: THREE.Material; buckle: THREE.Material; boot: THREE.Material; sole: THREE.Material; lace: THREE.Material }): THREE.Group {
  const g = new THREE.Group();
  const y0 = THICK + 0.006;
  // Disc and baseplate with a raised rim.
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.066, 0.008, 32), mats.buckle);
  disc.position.y = y0 + 0.004;
  const plate = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.012, 0.15, 3, 0.005), mats.plate);
  plate.position.set(-0.005, y0 + 0.012, 0);
  // Heel cup: a rail wrapping around the back of the heel.
  const heelcup = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.01, 8, 28, Math.PI), mats.plate);
  heelcup.rotation.set(Math.PI / 2, -Math.PI / 2, 0, 'YXZ');
  heelcup.position.set(-0.085, y0 + 0.05, 0);
  heelcup.scale.set(1, 1.0, 1);
  // Sidewalls rising from the plate to the heel cup.
  for (const sz of [-1, 1]) {
    const wall = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.05, 0.012, 2, 0.005), mats.plate);
    wall.position.set(-0.05, y0 + 0.035, sz * 0.074);
    g.add(wall);
  }
  // Highback: tapered curved shell behind the calf, leaned forward toward the toe edge.
  const hb = new THREE.Mesh(new THREE.CylinderGeometry(0.074, 0.08, 0.2, 24, 4, true, -Math.PI / 2 - 0.95, 1.9), mats.plate);
  hb.position.set(-0.05, y0 + 0.15, 0);
  hb.rotation.z = -0.22;
  // Boot: lofted shell along its centre line (shaft -> heel -> instep -> toe), on a rubber sole.
  const boot = new Loft(5, 22, 20, mats.boot, 2);
  boot.points[0]!.set(-0.075, y0 + 0.32, 0);
  boot.points[1]!.set(-0.05, y0 + 0.16, 0);
  boot.points[2]!.set(0.03, y0 + 0.085, 0);
  boot.points[3]!.set(0.12, y0 + 0.065, 0);
  boot.points[4]!.set(0.168, y0 + 0.058, 0);
  boot.update(new THREE.Vector3(0, 0, 1), (t, a) => ellipse(profile(BOOT_W, t), profile(BOOT_H, t), a) * (1 + 0.04 * Math.sin(a * 2) * (t < 0.5 ? 1 : 0)));
  boot.mesh.frustumCulled = true;
  boot.geo.computeBoundingSphere();
  const sole = new THREE.Mesh(new RoundedBoxGeometry(0.31, 0.03, 0.118, 3, 0.012), mats.sole);
  sole.position.set(0.035, y0 + 0.032, 0);
  // Laces over the instep.
  for (let i = 0; i < 5; i++) {
    const lace = new THREE.Mesh(new THREE.CapsuleGeometry(0.004, 0.06, 2, 6), mats.lace);
    const x = 0.09 - i * 0.03;
    lace.position.set(x, y0 + 0.1 + i * i * 0.004 + i * 0.008, 0);
    lace.rotation.set(Math.PI / 2, 0, 0);
    g.add(lace);
  }
  // Ankle and toe straps: padded arcs over the boot, leaning toward the toe, with ratchets.
  const ankle = new THREE.Mesh(new THREE.TorusGeometry(0.082, 0.017, 10, 26, Math.PI), mats.strap);
  ankle.rotation.set(0, Math.PI / 2, -0.55, 'ZYX');
  ankle.scale.set(1, 1.35, 1);
  ankle.position.set(-0.01, y0 + 0.03, 0);
  const toe = new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.011, 8, 22, Math.PI), mats.strap);
  toe.rotation.set(0, Math.PI / 2, 0.35, 'ZYX');
  toe.scale.set(1, 0.85, 1);
  toe.position.set(0.14, y0 + 0.025, 0);
  const ratchet = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.012, 0.024, 2, 0.004), mats.buckle);
  ratchet.position.set(0.05, y0 + 0.11, -0.068);
  ratchet.rotation.set(0.9, 0, -0.6);
  for (const m of [disc, plate, heelcup, hb, boot.mesh, sole, ankle, toe, ratchet]) { m.castShadow = true; g.add(m); }
  return g;
}

/**
 * Snowboard with bindings and boots, in board space: nose = -z, toe edge = +x, base at y = 0.
 * Directional camber shape with radial sidecut and tip kick, clearcoated graphic topsheet, steel
 * edges, sintered base; strap bindings at +15 / -6 duck on a 54 cm stance.
 */
export function makeBoardModel(): THREE.Group {
  const board = new THREE.Group();
  board.add(makeDeck());
  const mats = {
    plate: new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.45, metalness: 0.1, side: THREE.DoubleSide }),
    strap: fabric({ color: 0x232830, sheenColor: 0x8a96a8, repeat: [4, 1], snow: 0.3 }),
    buckle: new THREE.MeshStandardMaterial({ color: 0xc9cdd2, roughness: 0.25, metalness: 0.9 }),
    boot: fabric({ color: 0x6a4a30, sheenColor: 0xd8b48a, roughness: 0.7, repeat: [2, 2], normalScale: 0.4, snow: 0.35 }),
    sole: new THREE.MeshStandardMaterial({ color: 0x24211f, roughness: 0.9 }),
    lace: new THREE.MeshStandardMaterial({ color: 0xd9542c, roughness: 0.8 }),
  };
  for (const [z, ang] of [[-STANCE_HALF, ANGLE_FRONT], [STANCE_HALF, ANGLE_BACK]] as const) {
    const b = makeBinding(mats);
    b.position.set(0, 0, z);
    b.rotation.y = ang;
    board.add(mergeByMaterial(b));
  }
  return board;
}

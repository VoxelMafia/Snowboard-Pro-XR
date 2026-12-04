import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { isModelDetail } from './Models';

/**
 * Resort signage: run signs graded blue/red/black, a trail-map board for junctions and a freeride
 * entry gate. All share one canvas atlas (1024²) and one textured material, so each kind is a
 * single instanced draw call. Untextured parts sample a white strip at the bottom of the atlas
 * and take their colour from vertex colours.
 *
 * Atlas layout (canvas pixels, y down): row 0..256 = blue, red, black run plates and the freeride
 * warning; 256..1016 = trail map; 1016..1024 = white.
 */
export type SignKind = 'signBlue' | 'signRed' | 'signBlack' | 'trailMap' | 'freerideGate';

const ATLAS = 1024;
let atlas: THREE.CanvasTexture | null = null;

function drawPlate(g: CanvasRenderingContext2D, x: number, fill: string, num: string, shape: 'square' | 'diamond'): void {
  g.save();
  g.translate(x + 128, 128);
  g.fillStyle = '#f4f4f0';
  g.fillRect(-124, -124, 248, 248);
  g.fillStyle = fill;
  if (shape === 'diamond') {
    g.beginPath();
    g.moveTo(0, -104); g.lineTo(104, 0); g.lineTo(0, 104); g.lineTo(-104, 0);
    g.closePath();
    g.fill();
  } else {
    g.fillRect(-104, -104, 208, 208);
  }
  g.fillStyle = '#ffffff';
  g.font = 'bold 120px Arial, Helvetica, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(num, 0, 8);
  g.restore();
}

function drawTrailMap(g: CanvasRenderingContext2D): void {
  const y0 = 256, h = 760;
  // Painted panorama: sky, three massifs, forest belt, then the runs drawn over the snow.
  const sky = g.createLinearGradient(0, y0, 0, y0 + 260);
  sky.addColorStop(0, '#3f7fd0');
  sky.addColorStop(1, '#bcd7f2');
  g.fillStyle = sky;
  g.fillRect(0, y0, ATLAS, h);
  const peak = (pts: number[][], fill: string) => {
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(pts[0]![0]!, pts[0]![1]!);
    for (const p of pts) g.lineTo(p[0]!, p[1]!);
    g.closePath();
    g.fill();
  };
  peak([[0, 640], [150, 380], [260, 330], [400, 300], [520, 360], [640, 290], [780, 340], [900, 320], [1024, 420], [1024, 1016], [0, 1016]], '#f3f6fb');
  peak([[260, 330], [330, 420], [300, 520], [360, 600], [400, 300]], '#c3d0e2');
  peak([[640, 290], [690, 400], [660, 520], [720, 600], [780, 340]], '#c3d0e2');
  peak([[0, 640], [80, 560], [120, 700], [0, 760]], '#7d8796');
  peak([[1024, 420], [960, 520], [990, 640], [1024, 660]], '#7d8796');
  // Forest belt low on the map.
  g.fillStyle = '#2e5a3c';
  for (let i = 0; i < 160; i++) {
    const x = (i * 97) % ATLAS, y = 820 + ((i * 53) % 150);
    g.beginPath();
    g.moveTo(x, y - 22); g.lineTo(x + 9, y); g.lineTo(x - 9, y);
    g.fill();
  }
  // Runs: blue, red, black, plus a dashed freeride line and two lifts.
  const run = (pts: number[][], col: string, w: number, dash: number[] = []) => {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.lineCap = 'round';
    g.setLineDash(dash);
    g.beginPath();
    g.moveTo(pts[0]![0]!, pts[0]![1]!);
    for (const p of pts.slice(1)) g.lineTo(p[0]!, p[1]!);
    g.stroke();
    g.setLineDash([]);
  };
  run([[420, 360], [380, 480], [440, 600], [400, 720], [470, 860], [460, 980]], '#1d5fd1', 10);
  run([[520, 370], [590, 470], [540, 590], [620, 700], [560, 830], [600, 980]], '#d12b2b', 10);
  run([[650, 310], [700, 430], [760, 560], [700, 700], [760, 860]], '#111111', 10);
  run([[250, 345], [230, 470], [170, 600], [210, 760]], '#f0a020', 6, [14, 12]);
  run([[880, 340], [860, 480], [900, 620]], '#f0a020', 6, [14, 12]);
  run([[470, 990], [430, 370]], '#2a2a2a', 3);
  run([[610, 990], [650, 320]], '#2a2a2a', 3);
  // Header bar and legend.
  g.fillStyle = 'rgba(12,26,44,0.88)';
  g.fillRect(0, y0, ATLAS, 74);
  g.fillStyle = '#ffffff';
  g.font = 'bold 44px Arial, Helvetica, sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText('PISTE MAP', 28, y0 + 38);
  g.font = 'bold 26px Arial, Helvetica, sans-serif';
  const legend: [string, string][] = [['#1d5fd1', 'EASY'], ['#d12b2b', 'INTERMEDIATE'], ['#111111', 'EXPERT'], ['#f0a020', 'FREERIDE']];
  let lx = 330;
  for (const [c, t] of legend) {
    g.fillStyle = c;
    g.fillRect(lx, y0 + 24, 28, 28);
    g.fillStyle = '#ffffff';
    g.fillText(t, lx + 38, y0 + 39);
    lx += 54 + g.measureText(t).width;
  }
  // "You are here" marker.
  g.fillStyle = '#ffd200';
  g.beginPath();
  g.arc(470, 700, 16, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#111';
  g.lineWidth = 4;
  g.stroke();
}

function drawFreeride(g: CanvasRenderingContext2D): void {
  const x = 768;
  g.fillStyle = '#ffd200';
  g.fillRect(x, 0, 256, 256);
  g.fillStyle = '#111111';
  g.fillRect(x + 6, 6, 244, 244);
  g.fillStyle = '#ffd200';
  g.fillRect(x + 12, 12, 232, 232);
  g.fillStyle = '#111111';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'bold 40px Arial, Helvetica, sans-serif';
  g.fillText('FREERIDE', x + 128, 46);
  // Avalanche pictogram: a slope with tumbling blocks.
  g.beginPath();
  g.moveTo(x + 40, 170); g.lineTo(x + 210, 170); g.lineTo(x + 210, 80);
  g.closePath();
  g.fill();
  g.fillStyle = '#ffd200';
  for (const [dx, dy] of [[150, 128], [128, 146], [172, 112]]) g.fillRect(x + dx!, dy!, 14, 14);
  g.fillStyle = '#111111';
  g.font = 'bold 19px Arial, Helvetica, sans-serif';
  g.fillText('OFF-PISTE  NOT PATROLLED', x + 128, 196);
  g.fillText('AVALANCHE DANGER', x + 128, 222);
}

function getAtlas(): THREE.CanvasTexture {
  if (atlas) return atlas;
  const c = document.createElement('canvas');
  c.width = c.height = ATLAS;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, ATLAS, ATLAS);
  drawPlate(g, 0, '#1d5fd1', '4', 'square');
  drawPlate(g, 256, '#d12b2b', '7', 'square');
  drawPlate(g, 512, '#111111', '12', 'diamond');
  drawFreeride(g);
  drawTrailMap(g);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 1016, ATLAS, 8);
  atlas = new THREE.CanvasTexture(c);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 8;
  return atlas;
}

export function signMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ map: getAtlas(), vertexColors: true, roughness: 0.7 });
}

/** Solid part: coloured by vertex colour, UVs on the atlas's white strip. */
function solid(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  const n = out.getAttribute('position').count;
  const c = new THREE.Color(hex);
  const col = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    col.set([c.r, c.g, c.b], i * 3);
    uv.set([0.5, 0.003], i * 2);
  }
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.deleteAttribute('normal');
  return out;
}

/** Printed face: a plane facing +z showing atlas region (px, py, pw, ph) in canvas pixels. */
function face(w: number, h: number, x: number, y: number, z: number, px: number, py: number, pw: number, ph: number, ry = 0): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h).toNonIndexed();
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (px + uv.getX(i) * pw) / ATLAS, 1 - (py + (1 - uv.getY(i)) * ph) / ATLAS);
  }
  g.rotateY(ry).translate(x, y, z);
  const n = g.getAttribute('position').count;
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  g.deleteAttribute('normal');
  return g;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number, rz = 0): THREE.BufferGeometry {
  return solid(new THREE.BoxGeometry(w, h, d).rotateZ(rz).translate(x, y, z), hex);
}

function post(r: number, h: number, x: number, z: number, hex: number): THREE.BufferGeometry {
  return solid(new THREE.CylinderGeometry(r, r, h, isModelDetail() ? 8 : 5).translate(x, h / 2, z), hex);
}

function done(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts)!;
  g.computeVertexNormals();
  return g;
}

const SNOW = 0xf2f5fa, STEEL = 0x8f979f, TIMBER = 0x6b4a30;

/** Run sign: galvanised post with the graded plate (both faces) and a snow cap. Faces +z. */
function runSign(col: number): THREE.BufferGeometry {
  const px = col * 256;
  return done([
    post(0.04, 2.3, 0, 0, STEEL),
    box(0.5, 0.5, 0.03, 0, 1.95, 0.05, 0xf4f4f0),
    face(0.48, 0.48, 0, 1.95, 0.067, px, 0, 256, 256),
    face(0.48, 0.48, 0, 1.95, 0.033, px, 0, 256, 256, Math.PI),
    box(0.52, 0.05, 0.06, 0, 2.23, 0.05, SNOW),
    solid(new THREE.SphereGeometry(0.25, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.4, 1), 0xd7e0ec),
  ]);
}

/** Trail-map board: two timber posts, a framed 2.4 x 1.8 m map under a little snow-loaded roof. */
function trailMap(): THREE.BufferGeometry {
  const parts = [
    post(0.09, 3.2, -1.35, 0, TIMBER), post(0.09, 3.2, 1.35, 0, TIMBER),
    box(2.6, 1.95, 0.08, 0, 1.95, 0, 0x3a2818), // backing frame
    face(2.4, 1.8, 0, 1.95, 0.045, 0, 256, 1024, 760),
    box(3.1, 0.08, 0.9, 0, 3.15, 0.1, 0x4a3326, 0),
    box(3.2, 0.22, 0.95, 0, 3.3, 0.1, SNOW),
    box(2.6, 0.06, 0.12, 0, 1.0, 0.08, SNOW), // snow on the bottom rail
    solid(new THREE.SphereGeometry(1, 10, 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.7, 0.3, 0.6), 0xd7e0ec),
  ];
  return done(parts);
}

/**
 * Freeride entry gate: two steel posts joined by a yellow/black crossbar, the avalanche warning on
 * one post, a transceiver checkpoint box with a green light on the other, and a rope line with
 * orange flags running off to each side.
 */
function freerideGate(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    post(0.06, 2.8, -1.6, 0, 0x2a2a2a), post(0.06, 2.8, 1.6, 0, 0x2a2a2a),
  ];
  for (let i = 0; i < 8; i++) parts.push(box(0.4, 0.16, 0.08, -1.4 + i * 0.4, 2.65, 0, i % 2 ? 0x111111 : 0xffd200));
  parts.push(box(0.62, 0.62, 0.03, -1.6, 1.85, 0.08, 0x111111));
  parts.push(face(0.6, 0.6, -1.6, 1.85, 0.097, 768, 0, 256, 256));
  // Beacon checkpoint.
  parts.push(box(0.3, 0.42, 0.18, 1.6, 1.35, 0.12, 0x2b3b4c));
  parts.push(box(0.08, 0.08, 0.04, 1.6, 1.47, 0.22, 0x3cff6a));
  parts.push(box(3.3, 0.06, 0.1, 0, 2.76, 0, SNOW));
  // Rope lines with flags out to both sides.
  for (const sd of [-1, 1]) {
    parts.push(box(4.9, 0.02, 0.02, sd * 4.05, 1.0, 0, 0x222222));
    for (let k = 0; k < 4; k++) parts.push(box(0.22, 0.28, 0.01, sd * (2.4 + k * 1.2), 0.85, 0, 0xf06a1c));
    parts.push(post(0.03, 1.2, sd * 6.5, 0, 0x2a2a2a));
  }
  return done(parts);
}

export function signGeometry(kind: SignKind): THREE.BufferGeometry {
  switch (kind) {
    case 'signBlue': return runSign(0);
    case 'signRed': return runSign(1);
    case 'signBlack': return runSign(2);
    case 'trailMap': return trailMap();
    case 'freerideGate': return freerideGate();
  }
}

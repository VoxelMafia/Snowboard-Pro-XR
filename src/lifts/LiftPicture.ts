import * as THREE from 'three';
import { PLAIN } from '../render/Shapes';

/** The lifts' one picture: signs, maps and the numbers on cabins, chairs and towers. Drawn once, 1024 square. */
const SIZE = 1024;

/** Where each sign lies in the picture, in its pixels: x, y (from the top), width, height. */
const BOXES = {
  valley: [16, 32, 496, 96], summit: [16, 144, 496, 96], express: [16, 256, 496, 96], brand: [16, 368, 496, 64],
  wait: [528, 32, 240, 64], load: [528, 112, 240, 64], exit: [528, 192, 240, 64], stand: [528, 272, 240, 64], bar: [784, 32, 224, 128], caution: [784, 176, 224, 96],
  map: [528, 352, 480, 336], screen: [784, 288, 224, 48], stripes: [16, 448, 496, 32], board: [16, 496, 496, 192],
  /** The first of the numbers, 1; the others follow to its right and in the rows below. */
  number: [16, 704, 120, 72],
} as const;
export type Decal = keyof typeof BOXES;
/** u0, v0, u1, v1, v up. */
export const DECALS = Object.fromEntries(Object.entries(BOXES).map(([k, [x, y, w, h]]) => [k, [x / SIZE, 1 - (y + h) / SIZE, (x + w) / SIZE, 1 - y / SIZE]])) as unknown as Readonly<Record<Decal, readonly [number, number, number, number]>>;
export const NUMBER_COLS = 8, NUMBER_W = 124 / SIZE, NUMBER_H = 76 / SIZE;
const NUMBERS = 32;

export function liftPicture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const g = canvas.getContext('2d')!, tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const sign = (at: Decal, ground: string, ink: string, text: string, share = 0.62, small = ''): void => {
    const [x, y, w, h] = BOXES[at];
    g.fillStyle = ground; g.fillRect(x - 4, y - 4, w + 8, h + 8);
    g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `${h * share}px Anton, Impact, sans-serif`;
    g.fillText(text, x + w / 2, y + h * (small ? 0.4 : 0.53), w * 0.94);
    if (small) { g.font = `${h * 0.2}px Anton, Impact, sans-serif`; g.fillText(small, x + w / 2, y + h * 0.84, w * 0.9); }
  };
  const draw = (): void => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, SIZE, SIZE);
    sign('valley', '#14181d', '#ffffff', 'VALLEY STATION', 0.56, 'GONDOLA  ·  BOARDS IN THE RACK ON THE DOOR');
    sign('summit', '#14181d', '#ffffff', 'SUMMIT STATION', 0.56, 'GONDOLA  ·  RIDE ON DOWN');
    sign('express', '#c9281c', '#ffffff', 'RIDGE EXPRESS');
    sign('brand', '#ffffff', '#14181d', 'SNOWBOARD PRO XR', 0.8);
    sign('wait', '#1f9d4d', '#ffffff', 'WAIT HERE'); sign('load', '#f2c21a', '#14181d', 'LOAD HERE');
    sign('exit', '#1f9d4d', '#ffffff', 'EXIT'); sign('stand', '#1c62c4', '#ffffff', 'STAND UP');
    sign('bar', '#1c62c4', '#ffffff', 'CLOSE BAR', 0.4, 'KEEP BOARD UP'); sign('caution', '#f2c21a', '#14181d', 'CAUTION', 0.52, 'MOVING CHAIRS');
    // The operator's screen: a few curves and lamps.
    { const [x, y, w, h] = BOXES.screen; g.fillStyle = '#0c2a38'; g.fillRect(x - 3, y - 3, w + 6, h + 6);
      g.strokeStyle = '#5fe0ff'; g.lineWidth = 2; for (let k = 0; k < 3; k++) { g.beginPath(); for (let i = 0; i <= 40; i++) g.lineTo(x + 8 + i * 3, y + 12 + k * 12 + Math.sin(i * 0.5 + k * 2) * 4); g.stroke(); }
      for (let i = 0; i < 10; i++) { g.fillStyle = i % 4 === 3 ? '#ffb52e' : '#5dff8b'; g.fillRect(x + 140 + (i % 5) * 16, y + 8 + Math.floor(i / 5) * 18, 10, 10); } }
    { const [x, y, w, h] = BOXES.stripes; g.save(); g.beginPath(); g.rect(x - 2, y - 2, w + 4, h + 4); g.clip(); g.fillStyle = '#f2c21a'; g.fillRect(x - 2, y - 2, w + 4, h + 4); g.fillStyle = '#16181b';
      for (let i = -1; i < 18; i++) { g.beginPath(); g.moveTo(x + i * 32, y + h + 2); g.lineTo(x + i * 32 + 16, y + h + 2); g.lineTo(x + i * 32 + 50, y - 2); g.lineTo(x + i * 32 + 34, y - 2); g.fill(); } g.restore(); }
    // The map of the mountain: ridges, runs in their colours, both lifts.
    { const [x, y, w, h] = BOXES.map; const sky = g.createLinearGradient(0, y, 0, y + h); sky.addColorStop(0, '#2f7fc0'); sky.addColorStop(0.5, '#cfe6f5');
      g.save(); g.beginPath(); g.rect(x - 4, y - 4, w + 8, h + 8); g.clip(); g.fillStyle = sky; g.fillRect(x - 4, y - 4, w + 8, h + 8);
      const ridge = (top: number, wild: number, c: string, k: number): void => { g.fillStyle = c; g.beginPath(); g.moveTo(x - 4, y + h + 4); for (let i = 0; i <= 24; i++) g.lineTo(x + (i / 24) * w, y + h * top + Math.sin(i * 1.7 + k) * wild + Math.sin(i * 0.6 + k * 3) * wild * 1.6); g.lineTo(x + w + 4, y + h + 4); g.fill(); };
      ridge(0.3, 14, '#9db9cf', 1); ridge(0.42, 12, '#dfeaf3', 2.2); ridge(0.62, 9, '#f7fbff', 4);
      const run = (c: string, ...p: number[]): void => { g.strokeStyle = c; g.lineWidth = 5; g.lineCap = 'round'; g.beginPath(); g.moveTo(x + p[0]! * w, y + p[1]! * h); g.bezierCurveTo(x + p[2]! * w, y + p[3]! * h, x + p[4]! * w, y + p[5]! * h, x + p[6]! * w, y + p[7]! * h); g.stroke(); };
      run('#2a6fd6', 0.3, 0.36, 0.1, 0.55, 0.42, 0.7, 0.3, 0.92); run('#d3281e', 0.32, 0.36, 0.5, 0.5, 0.3, 0.7, 0.52, 0.93); run('#16181b', 0.62, 0.34, 0.8, 0.5, 0.55, 0.7, 0.74, 0.92); run('#2a6fd6', 0.63, 0.35, 0.95, 0.6, 0.8, 0.8, 0.88, 0.93);
      g.setLineDash([3, 9]); run('#7a1fa0', 0.34, 0.9, 0.34, 0.7, 0.34, 0.5, 0.34, 0.37); run('#7a1fa0', 0.68, 0.9, 0.68, 0.7, 0.66, 0.5, 0.65, 0.36); g.setLineDash([]);
      g.fillStyle = '#14181d'; g.fillRect(x - 4, y - 4, w + 8, 46); g.fillStyle = '#fff'; g.font = '32px Anton, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('MOUNTAIN MAP', x + w / 2, y + 18); g.restore(); }
    { const [x, y, w, h] = BOXES.board; g.fillStyle = '#0b0e12'; g.fillRect(x - 4, y - 4, w + 8, h + 8); g.textBaseline = 'middle'; g.font = '38px Anton, Impact, sans-serif';
      [['GONDOLA', 'OPEN'], ['RIDGE EXPRESS', 'OPEN'], ['SNOW', 'FRESH'], ['WIND', 'LIGHT']].forEach(([a, b], i) => { g.textAlign = 'left'; g.fillStyle = '#ffd23a'; g.fillText(a!, x + 18, y + 26 + i * 46); g.textAlign = 'right'; g.fillStyle = '#5dff8b'; g.fillText(b!, x + w - 18, y + 26 + i * 46); }); }
    { const [x0, y0, w, h] = BOXES.number; g.font = `${h * 0.86}px Anton, Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#14181d';
      for (let i = 0; i < NUMBERS; i++) g.fillText(String(i + 1), x0 + (i % NUMBER_COLS) * 124 + w / 2, y0 + Math.floor(i / NUMBER_COLS) * 76 + h * 0.54); }
    g.fillStyle = '#ffffff'; g.fillRect(PLAIN.x * SIZE - 12, (1 - PLAIN.y) * SIZE - 12, 24, 24);
    tex.needsUpdate = true;
  };
  draw();
  // The game's letters may still be on their way.
  void document.fonts?.load('40px Anton').then((f) => { if (f.length) draw(); }, () => undefined);
  return tex;
}

// The sounds of rails and landings: node tools/sounds/make.mjs
// Steel is cut from a real recording (tools/sounds/source), what no recording is there for is made from scratch.
// Writes public/audio/*.mp3 (needs ffmpeg). Same dice every time, so the files only change when this does.
// How a thing sounds when struck or scraped: a bank of ringing modes, each fading at its own pace, driven by a
// short hit or by the roughness that passes under the contact (van den Doel, Kry, Pai: FoleyAutomatic, 2001).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const R = 44100, OUT = new URL('../../public/audio/', import.meta.url).pathname;
let seed = 1;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const noise = () => rnd() * 2 - 1;
const buf = (s) => new Float64Array(Math.round(s * R));
const fill = (s, f) => { const b = buf(s); for (let i = 0; i < b.length; i++) b[i] = f(i / R, i); return b; };
const add = (a, b, g = 1, at = 0) => { const o = Math.round(at * R); for (let i = 0; i < b.length && i + o < a.length; i++) a[i + o] += b[i] * g; return a; };

/** Second-order filter (RBJ cookbook). */
function filt(x, type, f, q = 0.707) {
  const w = (2 * Math.PI * f) / R, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  let b0, b1, b2;
  if (type === 'low') { b1 = 1 - c; b0 = b2 = b1 / 2; } else if (type === 'high') { b1 = -(1 + c); b0 = b2 = -b1 / 2; } else { b0 = al; b1 = 0; b2 = -al; }
  const a0 = 1 + al, a1 = -2 * c, a2 = 1 - al, y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
/** Modes [Hz, seconds to fade to a third, loudness] rung by the drive x. */
function modes(x, list) {
  const y = new Float64Array(x.length);
  for (const [f, d, g] of list) {
    const r = Math.exp(-1 / (d * R)), a1 = 2 * r * Math.cos((2 * Math.PI * f) / R), a2 = -r * r, k = g * Math.sin((2 * Math.PI * f) / R);
    let y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) { const v = k * x[i] + a1 * y1 + a2 * y2; y2 = y1; y1 = v; y[i] += v; }
  }
  return y;
}
/** Little knocks at random moments, `per` a second. */
const grains = (s, per, hard = 1) => fill(s, () => (rnd() < per / R ? noise() * (1 - hard + hard * rnd() ** 2) * 3 : 0));
/** A slow wander round 1. */
function sway(s, hz, depth) {
  const n = filt(fill(s + 1, noise), 'low', hz), cut = n.subarray(R), p = Math.sqrt(cut.reduce((a, v) => a + v * v, 0) / cut.length);
  return cut.map((v) => Math.max(0.15, 1 + (v / p) * depth));
}
const times = (a, b) => a.map((v, i) => v * b[i]);
/** A hit: hands over its force in `ms`, with the small bounces a hard thing makes after it. */
const hit = (s, ms, bounces = 0) => { const n = Math.max(2, (ms / 1000) * R), b = fill(s, (t, i) => (i < n ? 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n) : 0)); for (let k = 0; k < bounces; k++) add(b, Float64Array.from({ length: n | 0 }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)), 0.55 * rnd(), 0.002 + 0.02 * rnd()); return b; };
const fade = (b, a, d, hold = 0) => b.map((v, i) => { const t = i / R; return v * Math.min(1, t / a) * (t < a + hold ? 1 : Math.exp(-(t - a - hold) / d)); });

/** Darius left the choice between three steels and three landings to us (2026-12-28): the softer, darker steel, the deeper thud. */
const DARK = 'lowpass=f=900,volume=-1dB', THUD = 'volume=-6dB,equalizer=f=130:t=o:w=1.4:g=11,lowpass=f=900';

/** `tone`: what ffmpeg does to it at the end. */
function save(name, x, peak, rms, tone = 'anull') {
  let top = 0, sum = 0;
  for (const v of x) { top = Math.max(top, Math.abs(v)); sum += v * v; }
  // Loops by how loud they are, single hits by their peak. Only what sticks out of a loop is rounded off: a hit pressed
  // against the ceiling sounds broken.
  const g = rms ? rms / Math.sqrt(sum / x.length) : peak / top;
  const pcm = Int16Array.from(x, (v) => 32767 * (rms ? 0.95 * Math.tanh((v * g) / 0.95) : v * g));
  const end = Math.min(400, pcm.length);
  if (!rms) for (let i = 0; i < end; i++) pcm[pcm.length - 1 - i] *= i / end;
  const raw = path.join(os.tmpdir(), `${name}.raw`);
  fs.writeFileSync(raw, Buffer.from(pcm.buffer));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', `${R}`, '-ac', '1', '-i', raw, '-af', tone, '-b:a', '128k', path.join(OUT, `${name}.mp3`)]);
  fs.rmSync(raw);
}

// ---- Steel -------------------------------------------------------------------------------------------------------
// Skateboard trucks on a steel rail, outdoors, five times over: freesound.org/s/655371 by 21100495, Creative Commons 0.
const rec = (() => {
  const file = new URL('source/freesound-655371-skateboard-metal-rail-cc0.mp3', import.meta.url).pathname;
  const b = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ar', `${R}`, '-ac', '1', '-'], { maxBuffer: 1 << 28 });
  return Float64Array.from(new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
})();
const cut = (from, to) => filt(rec.slice(Math.round(from * R), Math.round(to * R)), 'high', 70);
const top = (b) => b.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
/** Evens out how loud it is over a twentieth of a second: the board came past the microphone and went away again. */
function even(x) {
  let e = 0;
  const k = 1 - Math.exp(-1 / (0.05 * R)), p = x.map((v) => (e += (v * v - e) * k));
  const d = Math.round(0.05 * R);
  return x.map((v, i) => v / Math.sqrt(p[Math.min(p.length - 1, i + d)] + 1e-9));
}
const grinds = [[0.98, 2.62], [4.62, 5.62], [7.72, 9.1], [12.32, 13.36], [14.8, 15.8]].map(([a, b]) => even(cut(a, b)));
/** Short pieces of the grinds, taken anywhere and laid over each other: long, and nothing in it comes back. */
function grinding(s, piece) {
  const x = buf(s + piece), n = Math.round(piece * R), step = n >> 1;
  for (let at = 0; at + n <= x.length; at += step) {
    const g = grinds[Math.floor(rnd() * grinds.length)], from = Math.floor(rnd() * (g.length - n));
    for (let i = 0; i < n; i++) x[at + i] += g[from + i] * Math.sin((Math.PI * i) / n);
  }
  return x.slice(step, step + Math.round(s * R));
}
const board = [[142, 0.03, 1], [231, 0.024, 0.8], [388, 0.016, 0.55], [610, 0.01, 0.3]];
/** Skateboard trucks screech where a snowboard's wide base hums: the shrill part (from 1 kHz up) goes down, the body comes up. */
const dull = (x, f = 1000) => { const low = filt(filt(x, 'low', f), 'low', f * 2.4), body = filt(x, 'band', 430, 0.7); return low.map((v, i) => v + 0.9 * body[i] + 0.13 * x[i]); };

seed = 11; // Scraping along.
save('rail_scrape', dull(grinding(5.4, 0.36)), 0, 0.14, 'lowpass=f=800,volume=-2dB');
seed = 12; // The tube singing under it, in the notes the recorded rail has. They stay: the speed only decides how loud.
{
  const s = 5.4, drive = filt(grinding(s, 0.36), 'high', 150);
  const x = modes(drive, [[193, 0.05, 1], [290, 0.06, 1], [434, 0.05, 0.6], [689, 0.04, 0.5], [1162, 0.03, 0.25], [1356, 0.025, 0.2], [2174, 0.02, 0.06], [2490, 0.02, 0.05]]);
  save('rail_ring', x, 0, 0.13, 'lowpass=f=700,volume=2dB');
}
for (const [k, from] of [[1, 12.075], [2, 4.085]]) {
  seed = 20 + k; // Getting on: the recorded clank, and a snowboard's wide wooden slap under it (a skateboard has none).
  const x = dull(cut(from, from + 0.75), 1500), slap = modes(hit(0.3, 2.2, 1), board);
  let at = 0;
  while (Math.abs(x[at]) < 0.15 * top(x)) at++;
  const y = add(buf(0.7), x.slice(Math.max(0, at - 40)), 1 / top(x));
  add(y, slap, 0.5 / top(slap));
  // A long free tube rings on longer than the short rail in the recording.
  const on = modes(hit(0.7, 0.35, 3), [[290, 0.2, 1], [434, 0.16, 0.7], [689, 0.14, 0.7], [1162, 0.1, 0.45], [1356, 0.08, 0.3], [2174, 0.05, 0.12], [2490, 0.04, 0.1]].map(([f, d, g]) => [f * (k === 1 ? 1 : 1.07), d, g]));
  add(y, on, 0.42 / top(on));
  save(`rail_on_${k}`, fade(y, 0.001, 0.2, 0.2), 0.95, 0, DARK);
}
// Off the end: the last of the grind, let go, and the rail ringing after it.
save('rail_off', fade(dull(cut(5.52, 6.3)), 0.02, 0.2, 0.1), 0.7, 0, DARK);

// ---- Wood --------------------------------------------------------------------------------------------------------
const trunk = [[118, 0.045, 1], [204, 0.035, 0.9], [357, 0.022, 0.6], [590, 0.012, 0.4], [930, 0.006, 0.25]];
seed = 41; // Along a fallen trunk: dull rubbing, knots and bark knocking under the base.
{
  const s = 4.4, x = buf(s), n = fill(s, noise);
  add(x, filt(filt(n, 'band', 760, 0.6), 'low', 2600), 1);
  add(x, modes(grains(s, 46), trunk), 0.55);
  add(x, modes(grains(s, 500), [[820, 0.003, 1], [1630, 0.002, 0.7]]), 0.4);
  save('wood_slide', times(x, sway(s, 11, 0.3)), 0, 0.16);
}
seed = 42;
{
  const s = 0.6, x = modes(hit(s, 1.6, 2), trunk), top = x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
  const y = add(buf(s), x, 1 / top);
  add(y, fade(filt(fill(s, noise), 'band', 1300, 0.6), 0.001, 0.03), 0.45);
  save('wood_on', y, 0.9);
}

// ---- Landings ----------------------------------------------------------------------------------------------------
/** The weight coming down: a low note that sinks as the snow gives. */
const weight = (s, from, to, d) => { let p = 0; return fade(fill(s, (t) => { p += (2 * Math.PI * (to + (from - to) * Math.exp(-t / 0.035))) / R; return Math.sin(p); }), 0.003, d); };
for (const k of [1, 2]) {
  seed = 50 + k; // Deep powder: no crack at all, a soft whump, and the snow thrown up settling.
  const s = 1.1, x = weight(s, 120 + 8 * k, 74, 0.08).map((v) => v * 0.45), n = fill(s, noise);
  // (the whump sits at 200 to 700 Hz as well: a headset's or a laptop's speakers play nothing of the deep part)
  add(x, fade(filt(filt(n, 'low', 620), 'high', 130), 0.012, 0.09, 0.01), 4.2);
  add(x, fade(filt(filt(fill(s, noise), 'low', 1700), 'high', 300), 0.028, 0.17, 0.02), 1.5);
  add(x, times(fade(filt(filt(grains(s, 2600), 'band', 3200, 0.6), 'high', 1200), 0.07, 0.24, 0.05), sway(s, 14, 0.4)), 1.1);
  save(`land_powder_${k}`, filt(x, 'high', 60), 0.8, 0, THUD);
}
for (const k of [1, 2]) {
  seed = 60 + k; // Firm snow: the flat board slaps, the crust crunches under the edges.
  const s = 0.8, slap = modes(hit(s, 1.3, 2), board.map(([f, d, g]) => [f * (0.94 + 0.08 * k), d * 1.25, g]));
  const top = slap.reduce((a, v) => Math.max(a, Math.abs(v)), 0), x = add(weight(s, 140, 82, 0.05).map((v) => v * 0.5), slap, 0.8 / top);
  add(x, fade(filt(fill(s, noise), 'band', 330, 0.6), 0.003, 0.065), 2.2);
  add(x, fade(filt(fill(s, noise), 'band', 1100, 0.5), 0.002, 0.034), 0.8);
  add(x, fade(modes(grains(s, 1500), [[1100, 0.003, 1], [1900, 0.002, 0.8], [3300, 0.0015, 0.4]]), 0.006, 0.13, 0.03), 0.5);
  save(`land_firm_${k}`, filt(x, 'high', 60), 0.8, 0, THUD);
}
seed = 71; // Under both when it comes from high up. Nothing much under 60 Hz: small speakers only rattle on it.
{
  const s = 1.2, x = weight(s, 128, 66, 0.13).map((v) => v * 0.8);
  add(x, fade(filt(fill(s, noise), 'low', 240), 0.01, 0.16), 3);
  add(x, fade(filt(fill(s, noise), 'band', 330, 0.7), 0.008, 0.11), 2.4);
  save('land_big', filt(filt(x, 'high', 58), 'high', 45), 0.8, 0, THUD);
}

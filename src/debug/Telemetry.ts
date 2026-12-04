import type { WebGLRenderer } from 'three';

export interface TelemetrySnapshot {
  fps: number;
  frameMsAvg: number;
  frameMsWorst: number;
  simHz: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  heapMB: number;
  [key: string]: number | string | boolean;
}

/**
 * Lightweight DOM overlay (toggle with F3 or `). Aggregates once per second so it costs nothing
 * per frame. The latest snapshot is also exposed as window.__telemetry for automated checks.
 */
export class Telemetry {
  readonly el: HTMLDivElement;
  readonly snapshot: TelemetrySnapshot = {
    fps: 0, frameMsAvg: 0, frameMsWorst: 0, simHz: 0, drawCalls: 0, triangles: 0, geometries: 0, textures: 0, heapMB: 0,
  };
  private frames = 0;
  private steps = 0;
  private worst = 0;
  private acc = 0;
  private readonly extra: Record<string, () => number | string | boolean> = {};

  constructor(private readonly renderer: WebGLRenderer) {
    this.el = document.createElement('div');
    Object.assign(this.el.style, {
      position: 'fixed', top: '8px', right: '8px', padding: '8px 10px', font: '12px/1.35 ui-monospace, monospace',
      color: '#bff8ff', background: 'rgba(5,20,30,0.55)', border: '1px solid rgba(63,244,255,0.4)',
      borderRadius: '6px', whiteSpace: 'pre', pointerEvents: 'none', zIndex: '10',
    });
    // Clean screen by default: the stats overlay appears only with ?debug (or toggled with F3 / `).
    this.el.hidden = typeof location === 'undefined' || !new URLSearchParams(location.search).has('debug');
    document.body.appendChild(this.el);
    addEventListener('keydown', (e) => {
      if (e.code === 'F3' || e.code === 'Backquote') { this.el.hidden = !this.el.hidden; e.preventDefault(); }
    });
    (window as unknown as { __telemetry: TelemetrySnapshot }).__telemetry = this.snapshot;
  }

  watch(name: string, fn: () => number | string | boolean): void {
    this.extra[name] = fn;
  }

  step(): void {
    this.steps++;
  }

  frame(dtSeconds: number): void {
    this.frames++;
    this.acc += dtSeconds;
    this.worst = Math.max(this.worst, dtSeconds);
    if (this.acc < 1) return;
    const s = this.snapshot;
    const info = this.renderer.info;
    s.fps = this.frames / this.acc;
    s.frameMsAvg = (this.acc / this.frames) * 1000;
    s.frameMsWorst = this.worst * 1000;
    s.simHz = this.steps / this.acc;
    s.drawCalls = info.render.calls;
    s.triangles = info.render.triangles;
    s.geometries = info.memory.geometries;
    s.textures = info.memory.textures;
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    s.heapMB = mem ? mem.usedJSHeapSize / 1048576 : -1;
    for (const k in this.extra) s[k] = this.extra[k]!();
    this.frames = this.steps = 0;
    this.acc = this.worst = 0;
    if (this.el.hidden) return;
    let txt = '';
    for (const k in s) {
      const v = s[k];
      txt += `${k.padEnd(13)} ${typeof v === 'number' ? (Number.isInteger(v) ? v : v.toFixed(2)) : v}\n`;
    }
    this.el.textContent = txt;
  }
}

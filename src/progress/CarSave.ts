import { hash2 } from '../core/Rng';
import * as THREE from 'three';
import type { FlagStore } from '../flow/DreamPolicy';
import { ChunkGenerator, type TerrainChunk } from '../terrain/ChunkGenerator';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { CarRun } from './CarRun';
import { CarView } from './CarView';
import { HeliPads } from './HeliPads';
import { heliPeaks, Progress, type HeliPeak, type SaveResult } from './Progress';
import { PassRoads } from './Roads';
import { SaveCard } from './SaveCard';

/**
 * Pass roads levelled against the mountain as it is without them (relief, features and heli peaks):
 * a second, road-free terrain sampled along each road. Pure in (s, l), so every chunk, at any cell
 * size, sees the same roads.
 */
export function makeRoads(seed: number, spline: SlopeSpline, features: FeaturePlacer, peaks: readonly HeliPeak[], spawnS: number): { roads: PassRoads; pads: HeliPads; reference: ChunkGenerator } {
  const pads = new HeliPads(peaks);
  // (Its cell is a hair over 1 m so FeaturePlacer keeps the game's own terrain as the one it reads.)
  const reference = new ChunkGenerator(spline, { seed, cell: 1.0001, decorate: (c, g) => { features.decorate(c, g); pads.decorate(c, g); },
    decorateSteps: function* (c, g) { yield* features.decorateSteps(c, g); pads.decorate(c, g); } });
  const roads = new PassRoads(seed, { natural: (s, l) => reference.heightLocal(s, l), prepare: (s, l) => reference.prepareAt(s, l), centerY: (s) => spline.y(s) }, spawnS);
  // Keep trees, rocks and features off the pass roads (FeaturePlacer keep-out hook, terrain commit 190b3f0).
  features.setKeepOut((s, l, m) => roads.onRoad(s, l, m));
  return { roads, pads, reference };
}

/**
 * The car, the roads and the helicopter, wired into the game as one piece so main.ts only needs a
 * few calls: compose `decorate` into the terrain, `beginRun` when a run starts, `step` while
 * riding (true = the run was just saved), `runEnded` when it ends, `frame` every rendered frame.
 */
export class CarSave {
  readonly roads: PassRoads;
  /** The mountain without roads, which the roads are levelled against. */
  private readonly reference: ChunkGenerator;
  readonly pads: HeliPads;
  readonly progress: Progress;
  readonly run: CarRun;
  readonly card: SaveCard;
  view: CarView | null = null;
  /** The last save (null when the run was not saved). */
  result: SaveResult | null = null;
  /** False in the dream and in tools: no car, no saving. */
  active = false;
  /** Called when the rider picks a peak by clicking it on the card (the game restarts the run). */
  onLaunch: (() => void) | null = null;
  private padPrev = 0;
  private padA = true;
  private readonly fwd = new THREE.Vector3();
  private readonly headPos = new THREE.Vector3();
  private cardYaw = 0;
  private distance = 0;

  constructor(seed: number, private readonly spline: SlopeSpline, features: FeaturePlacer, store: FlagStore, spawnS: number, spawnL: number) {
    const peaks = heliPeaks(spawnS, spawnL);
    const built = makeRoads(seed, spline, features, peaks, spawnS);
    this.pads = built.pads;
    this.roads = built.roads;
    this.reference = built.reference;
    this.progress = new Progress(store, peaks);
    this.run = new CarRun(this.roads);
    this.card = new SaveCard(this.progress);
    if (typeof addEventListener !== 'undefined') {
      addEventListener('keydown', (e) => {
        if (!this.card.visible) return;
        if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.pick(-1);
        if (e.code === 'ArrowRight' || e.code === 'KeyD') this.pick(1);
      });
      addEventListener('wheel', (e) => { if (this.card.visible) this.pick(Math.sign(e.deltaY)); });
      this.card.canvas?.addEventListener('click', (e) => {
        const r = this.card.canvas!.getBoundingClientRect();
        const i = this.card.tileAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
        if (i < 0) return;
        this.card.setIndex(i);
        this.progress.pickPeak(this.card.choice.id);
        this.onLaunch?.();
      });
    }
  }

  /** Terrain hook: pass roads and heli-drop pinnacles, after the terrain's own decorate. */
  readonly decorate = (chunk: TerrainChunk, gen: ChunkGenerator): void => {
    this.pads.decorate(chunk, gen);
    this.roads.decorate(chunk, gen);
  };
  /** The same in small steps (ChunkGenerator.prepare). */
  *decorateSteps(chunk: TerrainChunk, gen: ChunkGenerator): Generator<void> {
    this.pads.decorate(chunk, gen);
    yield* this.roads.decorateSteps(chunk, gen);
  }

  /** Build the view (needs the physics terrain for heights). */
  attach(scene: THREE.Scene, terrain: ChunkGenerator, detail: boolean): void {
    this.view = new CarView(this.roads, {
      toWorld: (s, l, out) => this.spline.toWorldXZ(s, l, out),
      height: (s, l) => terrain.heightLocal(s, l),
      prepare: (s, l) => terrain.prepareAt(s, l),
      heading: (s) => this.spline.heading(s),
    }, detail);
    scene.add(this.view.group);
    if (this.card.mesh) scene.add(this.card.mesh);
  }

  /** Where the next run starts: the picked heli peak, or the home summit. */
  startPoint(): { s: number; l: number } {
    const p = this.progress.peak;
    return { s: p.s, l: p.l };
  }

  /** A real run starts at (s, l). The car's place is drawn from the start, so it is the same on every run from a peak. */
  beginRun(s: number, l: number): void {
    this.active = true;
    this.result = null;
    this.card.hide();
    this.run.begin(s, l, hash2(Math.round(s), Math.round(l)));
  }

  /** No car (the dream, tooling). */
  idle(): void {
    this.active = false;
    this.result = null;
    this.card.hide();
  }

  get saved(): boolean {
    return this.run.saved !== null;
  }

  /** While riding. Returns true once, at the moment the run is saved at the car. */
  step(dt: number, s: number, l: number, speed: number, grounded: boolean, crashed: boolean): boolean {
    if (!this.active) return false;
    const stop = this.run.update(dt, { s, l, speed, grounded, crashed });
    if (!stop) return false;
    this.distance = Math.max(0, s - this.run.startS);
    this.result = this.progress.save(stop.markIndex, this.distance);
    return true;
  }

  /** The run is over. A saved run shows the card (true); a crash sends the next run back home. */
  runEnded(vr: boolean): boolean {
    if (!this.active) return false;
    if (this.result) {
      this.card.show(this.result, vr ? 'Look at a peak  ·  raise a hand to fly' : 'Left / right to pick  ·  Enter or A to fly', vr);
      if (vr) this.placeCardInHeadset();
      return true;
    }
    // One life: a fall loses the heli ride, the next run starts on the home summit again.
    this.progress.pickPeak('home');
    return false;
  }

  private pick(d: number): void {
    this.card.move(d);
    this.progress.pickPeak(this.card.choice.id);
  }

  private camera: THREE.Camera | null = null;
  private renderer: THREE.WebGLRenderer | null = null;

  /** Where the headset's head is (for the floating card); call once at start. */
  bindHeadset(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    this.renderer = renderer;
    this.camera = camera;
  }

  private head(): THREE.Camera | null {
    if (!this.renderer || !this.camera) return null;
    return this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
  }

  private placeCardInHeadset(): void {
    const cam = this.head(), m = this.card.mesh;
    if (!cam || !m) return;
    cam.getWorldPosition(this.headPos);
    cam.getWorldDirection(this.fwd);
    this.fwd.y = 0;
    if (this.fwd.lengthSq() < 1e-6) this.fwd.set(0, 0, -1);
    this.fwd.normalize();
    this.cardYaw = Math.atan2(this.fwd.x, -this.fwd.z);
    // Above the run's own result panel, a little further away.
    m.position.copy(this.headPos).addScaledVector(this.fwd, 1.7);
    m.position.y += 0.42;
    m.lookAt(this.headPos.x, m.position.y, this.headPos.z);
  }

  /** Every rendered frame. */
  frame(dt: number, riderS: number, riderL: number, origin: THREE.Vector3, vr: boolean): void {
    // The reference terrain only needs the roads ahead: drop what is behind. (Not what is far to the
    // side: the far ring still levels the roads there.)
    if (this.reference.cachedChunks > 160) this.reference.evictBefore(riderS - 100);
    this.view?.update(dt, this.active ? this.run.current : null, riderS, riderL, origin, this.saved);
    if (!this.card.visible) return;
    this.card.update(dt);
    if (vr) {
      // Look at a peak to pick it.
      const cam = this.head();
      if (cam) {
        cam.getWorldDirection(this.fwd);
        const yaw = Math.atan2(this.fwd.x, -this.fwd.z);
        let off = yaw - this.cardYaw;
        off = Math.atan2(Math.sin(off), Math.cos(off));
        this.card.lookAt(off);
        this.progress.pickPeak(this.card.choice.id);
      }
    } else {
      // Pad: stick or d-pad left/right, edge-triggered.
      const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
      let x = 0, a = false;
      for (const p of pads) {
        if (!p) continue;
        const ax = p.axes[0] ?? 0;
        if (ax < -0.6 || p.buttons[14]?.pressed) x = -1;
        else if (ax > 0.6 || p.buttons[15]?.pressed) x = 1;
        if (p.buttons[0]?.pressed) a = true;
      }
      if (x !== 0 && this.padPrev === 0) this.pick(x);
      this.padPrev = x;
      // A, pressed anew once the card is up, flies to the picked peak.
      if (a && !this.padA && this.card.shownFor > 0.5) this.onLaunch?.();
      this.padA = a;
    }
  }

  /** Debug read-out: the next stop, as "mark km: metres ahead, metres sideways". */
  describe(riderS: number, riderL: number): string {
    const st = this.run.current;
    if (!this.active || !st) return '-';
    if (!st.lot) return `${st.markKm} km: lot not picked yet`;
    return `${st.markKm} km: ${Math.round(st.lot.carS - riderS)} m ahead, ${Math.round(st.lot.l - riderL)} m side${this.saved ? ' (saved)' : ''}`;
  }
}

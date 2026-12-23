import { hash2 } from '../core/Rng';
import * as THREE from 'three';
import type { FlagStore } from '../flow/DreamPolicy';
import type { ChunkGenerator, TerrainChunk } from '../terrain/ChunkGenerator';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { CarRun } from './CarRun';
import { CarView } from './CarView';
import type { HeliPads } from './HeliPads';
import { heliPeaks, Progress, type SaveResult } from './Progress';
import { LOT_HALF, type PassRoads } from './Roads';
import { GuardRailView } from '../render/GuardRailView';
import { GuardRails } from './GuardRails';
import { makeRoads } from './RoadWorld';
import { SaveCard } from './SaveCard';

/**
 * The car, the roads and the helicopter, wired into the game as one piece so main.ts only needs a
 * few calls: compose `decorate` into the terrain, `beginRun` when a run starts, `step` while
 * riding (true = the run was just saved), `runEnded` when it ends, `frame` every rendered frame.
 */
export class CarSave {
  readonly roads: PassRoads;
  /** Steel guardrails along the roads' downhill edges: rail lines, handed to the physics with the features' rails. */
  readonly guard: GuardRails;
  private guardView: GuardRailView | null = null;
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
    this.guard = new GuardRails(seed, this.roads, spline);
    features.setExtraRails(this.guard);
    this.progress = new Progress(store, peaks);
    this.run = new CarRun(this.roads, (s, l) => spline.open(s, l, LOT_HALF + 40));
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
      ask: (s, l) => terrain.ask(s, l),
      heading: (s, l) => this.spline.heading(s, l),
    }, detail);
    scene.add(this.view.group);
    this.guardView = new GuardRailView(this.guard, detail);
    scene.add(this.guardView.group);
    const source = terrain.source, ref = this.reference;
    if (source) this.guard.laidOut = (s, l) => {
      // (the whole chunk of it that holds the point)
      const s0 = Math.floor(Math.max(0, s) / ref.chunkLength) * ref.chunkLength, l0 = (ref.lateralIndex(l) - 0.5) * ref.width;
      return source.laidOut(s0, s0 + ref.chunkLength, l0, l0 + ref.width);
    };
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

  private head: THREE.Object3D | null = null;

  /** Where the headset's head is (for the floating card); call once at start. */
  bindHeadset(head: THREE.Object3D): void {
    this.head = head;
  }

  private placeCardInHeadset(): void {
    const head = this.head, m = this.card.mesh;
    if (!head || !m) return;
    head.getWorldPosition(this.headPos);
    head.getWorldDirection(this.fwd).negate(); // (a plain object faces +z, the head looks along -z)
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
    this.guardView?.update(riderS, riderL, origin);
    this.view?.update(dt, this.active ? this.run.current : null, riderS, riderL, origin, this.saved);
    if (!this.card.visible) return;
    this.card.update(dt);
    if (vr) {
      // Look at a peak to pick it.
      const head = this.head;
      if (head) {
        head.getWorldDirection(this.fwd).negate();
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

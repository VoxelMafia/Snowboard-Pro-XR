import type * as THREE from 'three';
import type { Radio } from '../audio/Radio';
import type { SoundSystem } from '../audio/SoundSystem';
import type { Telemetry } from '../debug/Telemetry';
import type { InputSource } from '../input/InputSource';
import type { VirtualTestDriver } from '../input/VirtualTestDriver';
import type { SnowboardPhysics } from '../physics/SnowboardPhysics';
import type { CarSave } from '../progress/CarSave';
import type { FramePace } from '../render/FramePace';
import type { TerrainRenderer } from '../render/TerrainRenderer';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { TrickTracker } from '../training/TrickTracker';
import type { Comfort } from '../vr/Comfort';
import type { QualityProfile } from '../vr/QualityProfile';
import type { XRMode } from '../vr/XRMode';
import type { Ride } from './Ride';

/** What the numbers are read from; names match main.ts. */
export interface WatchesDeps {
  telemetry: Telemetry; renderer: THREE.WebGLRenderer; quality: QualityProfile; phone: boolean;
  physics: SnowboardPhysics; spline: SlopeSpline; terrain: ChunkGenerator; terrainView: TerrainRenderer; tricks: TrickTracker; carSave: CarSave; ride: Ride;
  virtualDriver: VirtualTestDriver | null; source: () => InputSource;
  xr: XRMode; comfort: Comfort; sound: SoundSystem; radio: Radio;
  /** The phones' resolution steps, and how much of each frame is the page's own work, ms. */
  pace: () => FramePace | null; cpuMs: () => number;
}

/** The numbers shown with ?debug, and the headset's own few (?diag). */
export function watchRide(deps: WatchesDeps): void {
  const { telemetry, renderer, quality, phone, physics, spline, terrain, terrainView, tricks, carSave, ride, virtualDriver, source, xr, comfort, sound, radio, pace, cpuMs } = deps;
  // Phones (?debug shows these, first because a phone has room for a few lines only): the resolution step, and how much of each frame is the page's own work, ms (the rest is the graphics chip).
  telemetry.watch('pace', () => { const p = pace(); return p ? `${p.level} = ${p.ratio().toFixed(2)} px (${Math.round(p.fps)} fps)` : '-'; });
  telemetry.watch('cpuMs', () => Math.round(cpuMs() * 10) / 10);
  telemetry.watch('effort', () => `${physics.effort.power.toFixed(1)} W/kg, squat ${Math.round(physics.effort.squat * 100)}%, ${Math.round(physics.effort.turnsPerMinute)} turns/min, ${physics.effort.kcal(75).toFixed(1)} kcal`);
  telemetry.watch('speedKmh', () => Math.round(physics.pace * 3.6));
  telemetry.watch('edgeDeg', () => Math.round((physics.state.edgeAngle * 180) / Math.PI));
  telemetry.watch('slipDeg', () => Math.round((physics.lastSlip * 180) / Math.PI));
  telemetry.watch('carving', () => physics.lastCarving);
  telemetry.watch('pitchDeg', () => Math.round((spline.pitch(ride.s) * 180) / Math.PI));
  telemetry.watch('s', () => Math.round(ride.s));
  telemetry.watch('lateral', () => Math.round(ride.l * 10) / 10);
  telemetry.watch('chunks', () => terrain.cachedChunks);
  telemetry.watch('rebuilds', () => terrainView.rebuilds);
  telemetry.watch('input', () => source().name);
  if (virtualDriver) telemetry.watch('gazeErrorDeg', () => Math.round(virtualDriver.gazeErrorDeg));
  telemetry.watch('score', () => tricks.score);
  telemetry.watch('car', () => carSave.describe(ride.s, ride.l));
  telemetry.watch('flow', () => Math.round(tricks.flow * 10) / 10);
  telemetry.watch('lastTrick', () => (tricks.last ? `${tricks.last.trick} ${tricks.last.verdict}` : '-'));
  telemetry.watch('quality', () => (phone ? 'phone' : quality.name));
  // Budgets are per eye: without multiview, renderer.info sums both XR views.
  telemetry.watch('budget', () => {
    const views = xr.active ? 2 : 1;
    const t = telemetry.snapshot.triangles / views, c = telemetry.snapshot.drawCalls / views;
    return t <= quality.maxTriangles && c <= quality.maxDrawCalls ? `ok (${Math.round(t / 1000)}k tris, ${Math.round(c)} calls per view)` : `OVER (${Math.round(t / 1000)}k, ${Math.round(c)})`;
  });
  telemetry.watch('xr', () => (xr.active ? `${xr.riding ? 'riding' : 'calibrating'} ${xr.manager.status.frameRate ?? '?'}Hz body=${xr.manager.status.bodyTracking} hands=${xr.manager.status.handTracking}` : 'off'));
  telemetry.watch('safety', () => xr.safety.state.level);
  // On-headset diagnostics (?diag, grip squeeze, or arms crossed while standing still): what the page overlay can't show in VR.
  xr.diagInfo = () => [
    `${renderer.info.render.calls} calls  ${Math.round(renderer.info.render.triangles / 1000)}k tris (both eyes + shadows)`,
    `${ride.view} person  ${Math.round(physics.pace * 3.6)} km/h  ${source().name}`,
    // (the processor's share of a frame: near the whole frame, the headset's processor is the limit, not its graphics chip)
    `own work ${cpuMs().toFixed(1)} ms of ${(1000 / (xr.manager.status.frameRate ?? 72)).toFixed(1)} a frame`,
  ];
  telemetry.watch('vignette', () => Math.round(comfort.vignette * 100) / 100);
  telemetry.watch('air', () => (physics.state.rail ? 'rail' : physics.state.grounded ? 'ground' : 'air'));
  telemetry.watch('audio', () => sound.state);
  telemetry.watch('radio', () => radio.state);
}

import { Vector3 } from 'three';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { GroundSample } from '../terrain/Ground';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import type { FlightWorld } from './Flight';

const reader = (): GroundSample => ({ height: 0, normal: new Vector3(0, 1, 0), surface: 'powder', heightOnly: true, ifReady: true });

/**
 * The mountain as the helicopter reads it. Only this file knows how the mountain is laid out: the
 * flight itself asks by world position. It never waits for snow: where the fine snow is not made
 * yet it takes the next coarser ring's (`rings`, finest first), and where all are missing, nothing.
 */
export function flightWorld(rings: readonly ChunkGenerator[], features: FeaturePlacer, spline: SlopeSpline): FlightWorld {
  const near = rings[0]!, a = reader(), at = new Float64Array(2);
  let hint = 0;
  const local = (x: number, z: number): void => { spline.project(x, z, hint, at); hint = Math.max(0, at[0]!); };
  const free = (x: number, z: number, r: number): boolean => features.obstacleAt(x, z, r) === null;
  return {
    height(x, z) {
      for (let i = 0; i < rings.length; i++) { const h = rings[i]!.sample(x, z, a).height; if (h === h) return h; }
      return NaN;
    },
    ready(x, z) {
      local(x, z);
      const s = at[0]!, l = at[1]!;
      // (the run-out below as well)
      return near.ask(s, l) && near.ask(s + 45, l) && near.ask(s, l - 25) && near.ask(s, l + 25);
    },
    open(x, z, r) {
      local(x, z);
      const s = at[0]!, l = at[1]!;
      // Not laid out yet: nothing is known to stand there, and asking now would stop the picture.
      if (!features.sectionReady(Math.floor(s / features.sectionLength), features.bandOf(l)) || !near.ask(s, l)) return true;
      if (near.source && !near.source.failed && !features.planted(s, l)) return true;
      if (features.waterAt(s, l) > 0.1 || features.tunnels.onSystem(s, l, r)) return false;
      if (!free(x, z, Math.min(r, 2))) return false;
      if (r > 2) for (let i = 0; i < 8; i++) { const t = (i * Math.PI) / 4; if (!free(x + Math.sin(t) * (r - 1.6), z + Math.cos(t) * (r - 1.6), 1.8)) return false; }
      return true;
    },
  };
}

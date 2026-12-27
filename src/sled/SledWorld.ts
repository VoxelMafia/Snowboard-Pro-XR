import { Vector3 } from 'three';
import type { ChunkGenerator } from '../terrain/ChunkGenerator';
import type { FeaturePlacer } from '../terrain/FeaturePlacer';
import type { GroundSample } from '../terrain/Ground';
import { iceWallPush } from '../terrain/IceWallPush';
import { RockWalls } from '../terrain/RockWalls';
import type { SlopeSpline } from '../terrain/SlopeSpline';
import { tunnelWalls } from '../terrain/TunnelWalls';
import type { SledWorld } from './SledDrive';

/** How deep and loose each kind of snow is, 0..1. */
const LOOSE: Readonly<Record<string, number>> = { powder: 1, crud: 0.55, windcrust: 0.15, ice: 0, groomer: 0.05 };

/** Half a snowmobile's width at a wall, m. */
const SLED_WIDE = 0.6;

/** The mountain by slope coordinates as well: for whoever looks for a place on it. */
export interface MountainWorld extends SledWorld {
  /** The last body that walls() was asked about is in a tunnel. */
  inTunnel: boolean;
  /** The way on to (x, z) at `vx, vz` made in good time. */
  ahead(x: number, z: number, vx: number, vz: number): void;
  /** Is the fine snow there (it is asked for if not), and everything that stands on it known? */
  ready(x: number, z: number): boolean;
  /** Is everything that stands at slope (s, l) known? */
  laid(s: number, l: number): boolean;
}

/**
 * The mountain under a snowmobile. Like the helicopter's (FlightWorld) it never waits for snow: where
 * the fine ring is not made yet the next coarser one answers, and where none is, nothing (NaN).
 */
export function mountainWorld(rings: readonly ChunkGenerator[], features: FeaturePlacer, spline: SlopeSpline, icy: boolean, more: (x: number, z: number, r: number) => boolean): MountainWorld {
  const near = rings[0]!, at = new Float64Array(2), gs: GroundSample = { height: 0, normal: new Vector3(0, 1, 0), surface: 'powder', heightOnly: true, ifReady: true };
  let hint = 0, going: Vector3 = new Vector3();
  const rock = new RockWalls(features, spline, (s, l) => near.heightLocal(s, l));
  const stopped = (nx: number, nz: number, into: number, clip: boolean): void => { if (clip) { going.x *= 0.98; going.z *= 0.98; return; } const rub = Math.max(0, 1 - (0.35 * into) / Math.max(0.1, Math.hypot(going.x, going.z))); going.x = (going.x + nx * into) * rub; going.z = (going.z + nz * into) * rub; };
  const local = (x: number, z: number): void => { spline.project(x, z, hint, at); hint = Math.max(0, at[0]!); };
  const height = (s: number, l: number): number => near.heightLocal(s, l);
  /** (asking for trees that are not planted yet would lay the whole section out on the spot, and stop the picture) */
  const laid = (s: number, l: number): boolean => features.sectionReady(Math.floor(s / features.sectionLength), features.bandOf(l)) && (!near.source || near.source.failed || features.planted(s, l));
  const known = (s: number, l: number): boolean => laid(s, l) && near.ask(s, l);
  const world: MountainWorld = {
    inTunnel: false,
    laid,
    height(x, z, y) {
      gs.probeY = y + 1;
      for (let i = 0; i < rings.length; i++) { const h = rings[i]!.sample(x, z, gs).height; if (h === h) return h; }
      return NaN;
    },
    solid(x, z, r, y) {
      if (more(x, z, r)) return true;
      local(x, z);
      return known(at[0]!, at[1]!) && features.solidAt(x, z, r, y) !== null;
    },
    loose(x, z) {
      local(x, z);
      return features.sectionReady(Math.floor(at[0]! / features.sectionLength), features.bandOf(at[1]!)) ? LOOSE[features.surfaceAt(at[0]!, at[1]!)] ?? 0 : NaN;
    },
    walls(body) {
      local(body.position.x, body.position.z);
      const s = at[0]!;
      if (!known(s, at[1]!)) return;
      world.inTunnel = tunnelWalls(features.tunnels, spline, height, body, s);
      if (world.inTunnel || !icy) return;
      iceWallPush(features, spline, height, body, s);
      // (a snowmobile stops at the rock as well)
      rock.look(body.position.x, body.position.z, s);
      going = body.velocity;
      rock.push(body, SLED_WIDE, stopped);
    },
    ahead(x, z, vx, vz) {
      for (let t = 0.7; t < 3; t += 0.7) { local(x + vx * t, z + vz * t); near.ask(at[0]!, at[1]!); }
    },
    ready(x, z) { local(x, z); return known(at[0]!, at[1]!); },
  };
  return world;
}

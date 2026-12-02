export type SurfaceType = 'groomer' | 'powder' | 'ice' | 'crud' | 'windcrust';

export interface SurfaceParams {
  /** Rolling/base friction coefficient while running flat or carving. */
  base: number;
  /** Kinetic friction coefficient applied when skidding (scaled by sin(slip)). */
  skid: number;
  /** Edge hold multiplier: how much slip a carve tolerates before breaking loose. */
  grip: number;
  /** Speed-squared drag from snow ploughing (powder/crud), 1/m. */
  plough: number;
}

export const SURFACES: Readonly<Record<SurfaceType, SurfaceParams>> = {
  groomer: { base: 0.04, skid: 0.55, grip: 1.0, plough: 0.0 },
  powder: { base: 0.08, skid: 0.7, grip: 0.7, plough: 0.004 },
  ice: { base: 0.02, skid: 0.25, grip: 0.45, plough: 0.0 },
  crud: { base: 0.07, skid: 0.65, grip: 0.75, plough: 0.002 },
  windcrust: { base: 0.05, skid: 0.45, grip: 0.6, plough: 0.0008 },
};

import { campaignWorld } from '../campaign/CampaignPlacer';
import { ChunkGenerator } from '../terrain/ChunkGenerator';
import { buildSide, MapProfile } from './MapShape';

/** What the map's thread is asked for: the mountain's sides in this order, each sent back (SideMap) as soon as it is laid out. */
export interface MapOrder { seed: number; sides: readonly number[]; rows: number; cols: number }

const port = self as unknown as { onmessage: (e: MessageEvent<MapOrder>) => void; postMessage(m: unknown, t?: Transferable[]): void };
port.onmessage = ({ data: { seed, sides, rows, cols } }) => {
  const world = campaignWorld(seed, true), profile = new MapProfile(world.spline);
  world.features.attach(new ChunkGenerator(world.spline, { seed, seam: world.shape }));
  for (const side of sides) {
    const m = buildSide(world, profile, side, rows, cols);
    port.postMessage(m, [m.at.buffer, m.normal.buffer, m.look.buffer, m.trees.buffer]);
  }
};

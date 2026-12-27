import { campaignWorld } from '../campaign/CampaignPlacer';
import { makeRoads } from '../progress/RoadWorld';
import { ChunkGenerator, type TerrainChunk } from './ChunkGenerator';
import { type Feature, SPAWN_S } from './FeaturePlacer';
import type { IceWall } from './IceWalls';
import type { Cave } from './halls/Cave';
import { HallMesher, type HallPiece } from './halls/HallMesher';
import type { HallMessage, MountainConfig, MountainMessage, SectionMessage } from './MountainClient';
import { bareDecorate } from './MountainWorld';
import { adoptStart } from './StartSections';
import { TileBaker } from './TileBaker';
import type { Tunnel } from './Tunnels';

/**
 * The mountain thread: the same mountain as the game's, from the same seed, baked into the buffers
 * the riding thread sends and sent straight back. The riding thread only copies the result.
 */
let chunk: (index: number, li: number, out: Float32Array) => void;
let tile: (index: number, li: number, out: Float32Array) => void;
let follow: (s: number, l: number) => void;
let section: (k: number, b: number) => SectionMessage;
let hall: (c: Cave, k: number, cell: number) => HallPiece;

function start({ seed, cell, width, loose, grid, mountain = false, laid = '', whole = 0, trials }: MountainConfig): void {
  const world = campaignWorld(seed, mountain, trials), { spline, features, shape } = world;
  if (whole > 0) {
    // The far view of the whole mountain: its bare shape in big tiles, nothing laid out on it.
    const bare = new ChunkGenerator(spline, { seed, cell, width, chunkLength: whole, decorate: bareDecorate(world), seam: shape });
    const far = new TileBaker(bare, null, grid);
    tile = (index, li, out) => { for (const _ of far.bake(out, index, li)) void _; };
    chunk = (index, li, out) => { out.set(bare.getChunk(index, li).heights); };
    follow = (s, l) => { if (bare.cachedChunks > 300) bare.evictBefore(s - 20000, l, 40000); };
    return;
  }
  const { roads, pads, reference } = makeRoads(seed, spline, features, features.peaks, SPAWN_S);
  const decorate = (c: TerrainChunk, g: ChunkGenerator): void => { features.decorate(c, g); pads.decorate(c, g); roads.decorate(c, g); world.finish(c, g); };
  const depthAt = (s: number, l: number): number => features.snowDepth(s, l);
  // Features and rocks read the 1 m ground, whichever ring is being baked (as in the game).
  const ground = new ChunkGenerator(spline, { seed, decorate, depthAt, seam: shape });
  features.attach(ground);
  if (laid) adoptStart(features, laid);
  const gen = loose ? ground : new ChunkGenerator(spline, { seed, cell, width, decorate, seam: shape });
  const baker = new TileBaker(gen, features, grid);
  chunk = (index, li, out) => { out.set(gen.getChunk(index, li).heights); };
  section = (k, b) => ({ section: true, k, b, list: features.section(k, b) as Feature[], tunnels: features.tunnels.tunnels(k, b) as Tunnel[], walls: features.iceWalls(k, b) as IceWall[] });
  const halls = new HallMesher((s) => features.runY(s), (s, l, out) => spline.toWorldXZ(s, l, out));
  hall = (c, k, cell) => halls.piece(c, k, cell);
  tile = (index, li, out) => { for (const _ of baker.bake(out, index, li)) void _; };
  follow = (s, l) => {
    gen.evictBefore(s - 640, l, loose ? 2400 : 3200);
    if (gen !== ground) ground.evictBefore(s - 640, l, 3200);
    if (reference.cachedChunks > 160) reference.evictBefore(s - 100);
  };
}

const port = self as unknown as { onmessage: (e: MessageEvent<MountainConfig | MountainMessage | SectionMessage | HallMessage>) => void; postMessage(m: unknown, t?: Transferable[]): void };
port.onmessage = ({ data: m }) => {
  if ('seed' in m) { start(m); return; }
  if ('section' in m) { port.postMessage(section(m.k, m.b)); return; }
  if ('hall' in m) {
    const p = (m.got = hall(m.hall, m.k, m.cell));
    port.postMessage(m, [p.pos.buffer, p.normal.buffer, p.uv.buffer, p.piste.buffer, p.rock.buffer, p.relief.buffer, p.color.buffer, p.index.buffer] as Transferable[]);
    return;
  }
  const out = new Float32Array(m.buffer);
  (m.tile ? tile : chunk)(m.index, m.li, out);
  port.postMessage(m, [m.buffer]);
  follow(m.s, m.l);
};

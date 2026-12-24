import { afterEach, describe, expect, it, vi } from 'vitest';
import { campaignWorld } from '../src/campaign/CampaignPlacer';
import { TRACKS, trackNo } from '../src/campaign/Tracks';
import { MountainClient, type MountainMessage, type SectionMessage } from '../src/terrain/MountainClient';

type Job = MountainMessage | SectionMessage;
const GRID = { rows: 1, cols: 1, cell: 1, width: 1, tileLength: 32, tileWidth: 100 };

/** The game's end of the mountain thread, and a stand-in for the thread that does one job when told to. */
function thread() {
  const jobs: Job[] = [], w = campaignWorld(1337, true);
  let answer: (m: unknown) => void = () => undefined;
  vi.stubGlobal('Worker', class {
    set onmessage(f: (e: { data: unknown }) => void) { answer = (data) => f({ data }); }
    postMessage(m: Job): void { if ('section' in m || 'tile' in m) jobs.push({ ...m }); }
    terminate(): void { /* */ }
  });
  const client = new MountainClient({ seed: 1337, cell: 1, width: 200, loose: true, grid: GRID, mountain: true } as never);
  client.design(w.features, w.spline, 1500, 400);
  // (sections without hits: only the order counts here)
  const work = (): string => {
    const m = jobs.shift();
    if (!m) return 'nothing';
    answer('section' in m ? { section: true, k: m.k, b: m.b, list: [], tunnels: [] } : m);
    return 'section' in m ? `section ${m.k}/${m.b}` : `tile ${m.index}/${m.li}`;
  };
  return { client, work, fp: w.features, waiting: () => jobs.length };
}
const start = (id: string): { s: number; l: number } => { const t = trackNo(TRACKS.findIndex((d) => d.id === id))!; return { s: t.start, l: t.centre }; };

afterEach(() => vi.unstubAllGlobals());

describe('the snow round the rider comes before everything else', () => {
  it.each(['skylight', 'corkscrew'])('put down at the start of %s: the tile under them does not wait for the sections of the track', (id) => {
    const { client, work } = thread(), { s, l } = start(id), under = [Math.floor(s / 32), Math.floor(l / 100)] as const;
    client.follow(s, l);
    client.laidOut(s - 220, s + 350, l - 250, l + 250); // (what the rails' view asks for in its first frame there: some twenty sections)
    expect(client.want(...under)).toBe(true);
    const done: string[] = [];
    for (let i = 0; i < 40 && !done.includes(`tile ${under[0]}/${under[1]}`); i++) done.push(work());
    // (two were with the thread already)
    expect(done.length).toBeLessThanOrEqual(3);
  });

  it('before the rider is there, what lies at the track\'s start comes before the snow they are leaving', () => {
    const { client, work, fp } = thread(), { s, l } = start('skylight');
    client.follow(300, 0);
    for (let i = 0; i < 3; i++) client.want(9 + i, 0);
    client.there(s, l);
    work(); work(); // (sent before)
    // (the track's own sections are there from the beginning: those beside it)
    const [, k, b] = work().match(/^section (\d+)\/(\d+)$/)!.map(Number) as [number, number, number];
    expect([Math.abs(k - Math.floor(s / fp.sectionLength)) <= 1, Math.abs(b - fp.bandOf(l)) <= 2]).toEqual([true, true]);
  });

  it('snow asked for where the rider no longer is gives its place up, unless it is being made', () => {
    const { client, work, waiting } = thread();
    client.follow(300, 0);
    while (waiting() > 0) work(); // (the sections of the first frame)
    for (let i = 0; i < 3; i++) expect(client.want(9 + i, 0)).toBe(true);
    expect(client.want(12, 0)).toBe(false);
    expect([9, 10, 11].map((i) => client.drop(i, 0)).filter(Boolean)).toHaveLength(1);
    expect(client.want(12, 0)).toBe(true);
    while (waiting() > 0) work();
    const came: number[] = [];
    for (let d = client.take(); d; d = client.take()) { came.push(1); client.release(d); }
    expect(came).toHaveLength(3);
  });
});

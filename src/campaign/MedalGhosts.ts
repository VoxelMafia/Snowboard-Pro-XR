import type { Guest } from '../render/GhostRiders';
import { readDare, type Ground } from './Dare';
import { timed } from './ScoreBook';
import { trackIndex, TRACKS } from './Tracks';

const NAMES = ['Bronze', 'Silver', 'Gold'] as const;
/** For every track the runs worth bronze, silver and gold, each packed like a "Beat my run" link ('' = none). */
export type MedalLinks = Readonly<Record<string, readonly string[]>>;

/**
 * A ghost for every medal: it rides the way that earns it. They come with the game (medalRuns.ts, a file of its own that is
 * fetched once the game runs) and are read as links are, so one ridden before a track was changed stays away by itself.
 */
export class MedalGhosts {
  private links: MedalLinks = {};
  private readonly read = new Map<string, Guest[]>();

  constructor(private readonly ground: Ground, private readonly fetched: () => Promise<{ MEDAL_RUNS: MedalLinks }> = () => import('./medalRuns')) {}

  /** (without them the track is ridden all the same) */
  async load(): Promise<void> {
    try { this.links = (await this.fetched()).MEDAL_RUNS; this.read.clear(); } catch { /* offline, or a newer game is out */ }
  }

  of(id: string): Guest[] {
    let list = this.read.get(id);
    if (!list) {
      list = [];
      const def = TRACKS[trackIndex(id)];
      for (let m = 0; def && m < 3; m++) {
        const link = this.links[id]?.[m], heard = link ? readDare(`#beat=${link}`, this.ground) : null;
        // (where only points count they stay near the rider, who should see how it is done; against the clock they ride their time)
        if (heard?.kind === 'dare' && heard.dare.track.id === id) list.push({ run: heard.dare.run, name: NAMES[m]!, metal: (m + 1) as 1 | 2 | 3, strict: timed(def) || def.scoring === 'both' });
      }
      this.read.set(id, list);
    }
    return list;
  }
}

import type { Campaign } from '../campaign/Campaign';
import { isDare, readDare, trackPrint, writeDare, valueOf, type Ground, type Heard } from '../campaign/Dare';
import { shown } from '../campaign/ScoreBook';
import { trackIndex, trackNo } from '../campaign/Tracks';
import { writeOpen, type OpenDare } from '../campaign/OpenDare';
import { STEP, type RunLine } from '../progress/BestRun';
import type { KeptRide, Spot } from '../progress/LastRun';
import { points } from '../score/Competition';
import { gameAddress } from './PassOn';

/** A link that dares a friend, and the words that go with it. */
export interface DareLink { readonly url: string; readonly text: string }
export interface Notice { readonly title: string; readonly text: string; readonly send?: boolean }
/** The open mountain as this page rides it. */
export interface OpenWorld {
  readonly seed: number;
  readonly faces: boolean;
  /** What lies at a place, as a number (OpenDare.groundPrint); null: trial snow that no other page has. */
  print(at: Spot): number | null;
  /** The rider begins there from now on, once the snow is laid out. */
  go(start: Spot): void;
}
/** What the menu asks of it. */
export interface DareSource {
  /**
   * What the menu has to say, in a big and a small line: the ride the player just stopped (`send`: it can go to a friend),
   * else why this page was opened, a friend's dare or what is wrong with the link; null: none of it.
   */
  readonly notice: Notice | null;
  /** The ride just stopped, as a link. */
  last(): DareLink | null;
  /** Is there a run of one's own on this track to send? */
  has(id: string | null): boolean;
  link(id: string): DareLink | null;
}

/** On every button that sends one's own run to be beaten. */
export const DARE = 'Challenge a friend';
/** What the runs of a track are kept under. */
export const trackKey = (id: string): string => `track.${id}`;

/** A ride of an earlier visit is still offered to be sent for so long, ms. */
const RECENT = 24 * 3600_000;

/** "Beat my run" links: made from the best kept run of a track or the ride just stopped, and the one this page was opened with. */
export class Dares implements DareSource {
  /** What the menu says about the link this page was opened with. */
  private heard: Notice | null = null;
  /** The ride on the open mountain this page was opened to beat. */
  rival: OpenDare | null = null;

  constructor(
    private readonly campaign: Pick<Campaign, 'open' | 'rival'>,
    private readonly runs: { kept(key: string): readonly RunLine[] },
    private readonly ground: Ground,
    private readonly name: () => string,
    /** When this game was built, ms (0: not known). */
    private readonly made = 0,
    private readonly mountain: OpenWorld | null = null,
    /** The last ride kept (LastRun). */
    private readonly ridden: { readonly kept: KeptRide | null; readonly fresh: boolean } | null = null,
  ) {}

  /** There is a ride of this visit to send. */
  get fresh(): boolean { return this.ridden?.fresh === true && this.own !== null; }
  /** A ride begins at `at` on the open mountain: the friend's to beat there, if that is where theirs began. */
  begin(at: Spot): OpenDare | null { return this.rival?.start === at ? this.rival : null; }

  get notice(): Notice | null {
    const own = this.own;
    return own && (this.ridden!.fresh || !this.heard) ? { ...own, send: true } : this.heard;
  }

  /** The last ride in words, if there is one to send. */
  get own(): Notice | null {
    const r = this.ridden?.kept;
    if (!r || !(this.ridden!.fresh || Date.now() - r.when < RECENT)) return null;
    const t = r.track === null ? null : trackNo(trackIndex(r.track));
    if (r.track === null) return this.mountain ? { title: `${points(r.run.score)} points`, text: `Your last run: ${way(r.run)} down the mountain. Can a friend beat it?` } : null;
    return t && { title: shown(t.def, valueOf(t.def, r.run)), text: `Your last run on ${t.def.name}. Can a friend beat it?` };
  }

  last(): DareLink | null {
    const r = this.own && this.ridden!.kept;
    if (!r) return null;
    if (r.track !== null) return this.of(r.track, r.run);
    const { seed, faces } = this.mountain!, sent = writeOpen(r, this.name(), { seed, faces, ground: r.ground, y: (s) => this.ground.y(s) }, this.made);
    // (too long for any message: as far as it goes in one, with the points made by there)
    return sent && { url: gameAddress() + sent.hash, text: `Beat my ${points(sent.value)} points! My ghost rides with you.` };
  }

  private readonly prints = new Map<string, number>();
  /** What lies on this track now: a run ridden on anything else fits no longer. */
  print(id: string): number {
    let p = this.prints.get(id);
    if (p === undefined) this.prints.set(id, (p = trackPrint(trackNo(trackIndex(id))!, this.ground)));
    return p;
  }

  private best(id: string): RunLine | null {
    if (trackIndex(id) < 0) return null;
    return this.runs.kept(trackKey(id)).find((r) => r.timed && (r.ground === undefined || r.ground === this.print(id))) ?? null;
  }

  has(id: string | null): boolean { return id !== null && this.best(id) !== null; }

  link(id: string): DareLink | null {
    const run = this.best(id);
    return run && this.of(id, run);
  }
  private of(id: string, run: RunLine): DareLink | null {
    const t = trackNo(trackIndex(id));
    if (!t) return null;
    const { def } = t, value = shown(def, valueOf(def, run));
    return { url: gameAddress() + writeDare(t, run, this.name(), this.ground, this.made), text: `Beat my ${value} on ${def.name}!` };
  }

  /** The page is there: its own link, and any other opened in this window later on (the installed game does that). */
  arrive(inRoom: boolean): void {
    if (!inRoom) this.open(location.hash);
    addEventListener('hashchange', () => {
      if (!isDare(location.hash)) return;
      // (start again there, out of the room if in one)
      const query = new URLSearchParams(location.search);
      if (query.has('room')) { query.delete('room'); location.search = query.toString(); } else location.reload();
    });
  }

  /** The page was opened with this at the end of its address: to where that run was ridden, the sender's ghost waiting there. */
  open(hash: string, away: (query: string) => void = (query) => { location.search = query; }): void {
    if (!isDare(hash)) return;
    let heard = readDare(hash, this.ground, this.made);
    if (heard.kind === 'open') {
      const { open } = heard, { seed, faces, print, go } = this.mountain ?? {};
      if (seed !== open.seed || faces !== open.faces) {
        // Ridden on another mountain: this page goes there (once: one that says so already can't).
        const to = `?${new URLSearchParams({ seed: String(open.seed), mountain: open.faces ? '1' : '0' })}`;
        if (location.search !== to) { away(to); return; }
      }
      if (print?.(open.start) === open.ground) { this.rival = open; go!(open.start); }
      else heard = { kind: 'other', track: null, name: open.name, newer: this.made > 0 && open.made > this.made };
    }
    if (heard.kind === 'dare') this.campaign.rival = heard.dare;
    const track = heard.kind === 'dare' ? heard.dare.track : heard.kind === 'other' ? heard.track : null;
    if (track) this.campaign.open(track.id);
    this.heard = told(heard);
  }
}

/** "800 m", "2.4 km". */
const way = (r: { readonly n: number }): string => { const m = (r.n - 1) * STEP; return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`; };

/** What the menu says about a link. */
export function told(h: Heard): { title: string; text: string } {
  if (h.kind === 'broken') return { title: 'Half a link', text: 'Part of this link got lost on the way. Ask your friend to send it again.' };
  if (h.kind === 'open') return { title: `Beat ${h.open.name}`, text: `${points(h.open.value)} points in ${way(h.open.run)} down the mountain. The ghost of that run rides with you.` };
  if (h.kind === 'dare') {
    const { track, name, value } = h.dare;
    return { title: `Beat ${name}`, text: `${shown(track, value)} on ${track.name}. The ghost of that run rides with you.` };
  }
  if (h.newer) return { title: 'Newer game needed', text: `${h.name} rides a newer version. Close the game, open it again, then use the link once more.` };
  if (!h.track) return { title: 'Old link', text: 'It comes from another version of the game. Ask your friend for a new one.' };
  return { title: 'Old link', text: `${h.track.name} has changed since ${h.name} rode it, so the ghost no longer fits. Ride the track all the same, and ask for a new link.` };
}

/** When this game was built, as its page says (<meta name="version" content="ground made">); 0 where it does not. */
export const builtAt = (): number => Number(document.querySelector<HTMLMetaElement>('meta[name=version]')?.content.split(' ')[1]) || 0;


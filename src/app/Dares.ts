import type { Campaign } from '../campaign/Campaign';
import { isDare, readDare, trackPrint, writeDare, valueOf, type Ground, type Heard } from '../campaign/Dare';
import { shown } from '../campaign/ScoreBook';
import { trackIndex, trackNo } from '../campaign/Tracks';
import type { RunLine } from '../progress/BestRun';
import { gameAddress } from './PassOn';

/** A link that dares a friend, and the words that go with it. */
export interface DareLink { readonly url: string; readonly text: string }
/** What the menu asks of it. */
export interface DareSource {
  /** Why this page was opened, in a big and a small line: a friend's dare, or what is wrong with the link; null: neither. */
  readonly notice: { readonly title: string; readonly text: string } | null;
  /** Is there a run of one's own on this track to send? */
  has(id: string | null): boolean;
  link(id: string): DareLink | null;
}

/** On every button that sends one's own run to be beaten. */
export const DARE = 'Challenge a friend';
/** What the runs of a track are kept under. */
export const trackKey = (id: string): string => `track.${id}`;

/** "Beat my run" links: made from the best kept run of a track, and the one this page was opened with. */
export class Dares implements DareSource {
  notice: DareSource['notice'] = null;

  constructor(
    private readonly campaign: Pick<Campaign, 'open' | 'rival'>,
    private readonly runs: { kept(key: string): readonly RunLine[] },
    private readonly ground: Ground,
    private readonly name: () => string,
    /** When this game was built, ms (0: not known). */
    private readonly made = 0,
  ) {}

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
    const run = this.best(id), t = trackNo(trackIndex(id));
    if (!t || !run) return null;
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

  /** The page was opened with this at the end of its address: to that track, the sender's ghost waiting there. */
  open(hash: string): void {
    if (!isDare(hash)) return;
    const heard = readDare(hash, this.ground, this.made);
    if (heard.kind === 'dare') this.campaign.rival = heard.dare;
    const track = heard.kind === 'dare' ? heard.dare.track : heard.kind === 'other' ? heard.track : null;
    if (track) this.campaign.open(track.id);
    this.notice = told(heard);
  }
}

/** What the menu says about a link. */
export function told(h: Heard): { title: string; text: string } {
  if (h.kind === 'broken') return { title: 'Half a link', text: 'Part of this link got lost on the way. Ask your friend to send it again.' };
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


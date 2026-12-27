import { LIST, points as grouped, type Words } from '../score/Competition';
import type { Friend, Room } from '../net/Room';
import { clock, medalFor, TrackRun, type RunSample } from './TrackRun';
import { levelOf, shown, timed, type Medal, type ScoreBook } from './ScoreBook';
import { timeAt, type Dare } from './Dare';
import { ahead, news } from '../progress/Ladder';
import type { Track, TrackDef } from './TrackBuilder';
import { trackCode, TrackParty } from './TrackParty';
import { LEVELS, trackIndex, trackNo, TRACKS } from './Tracks';

/** One track in the menu, and what the campaign offers it (src/menu/TrackMenu.ts reads these shapes). */
export interface TrackCard { readonly id: string; readonly name: string; readonly highlight: string; readonly chapter: string; readonly medal: Medal; readonly best?: string; readonly locked?: string }
export interface HighScore { readonly name: string; readonly points: number; readonly me: boolean; readonly text: string }

/** `id` and `name` the track's, `main` the run's time or points, `goals` what bronze, silver and gold take, `stats` what else there was, `back` the rival just beaten. */
export interface Card { medal: Medal; id: string; name: string; title: string; main: string; stats: string; goals: readonly string[]; board: string; earned: string; next: string; back: string }

export interface CampaignHooks {
  /** Big words in front of the rider for two seconds. */
  say(text: string, small?: string): void;
  /** On the board again beyond the gap the rider dropped into (`rescue` says where). */
  lift(): void;
  /** Back to the start (flow.restart). */
  restart(): void;
  /** Close the menu and ride: a round begins. */
  ride(): void;
  /** The run is over: show this. */
  result(card: Card | null): void;
  /** The rider finished a run that took `seconds`: what else it counted for, a few words for the card ('' nothing). */
  counted?(track: TrackDef, value: number, seconds: number): string;
  /** Where friend `slot` is down the mountain, metres. */
  friendAt(slot: number): number;
  /** Where the rider is on the endless mountain just now, null when not riding there. */
  place(): { s: number; l: number } | null;
  /** Is the rider up in the helicopter? */
  flying(): boolean;
  /** Points towards the rider's level that were earned away from the tracks. */
  more?(): number;
  /** Is this ridden on other ground than this page's? Then the page goes there by itself. */
  elsewhere?(id: string | null): boolean;
}

const MEDALS = ['', 'Bronze', 'Silver', 'Gold'] as const;
/** Medals in one level that open the next; out of the first one it takes only as many tracks finished (who does no tricks yet wins none there). */
const OPENS = 2;
/** What a first medal and a first landed highlight are worth to the rider's level. */
const PRIZE = [0, 1000, 2500, 5000] as const, HIGHLIGHT = 1500;
/** Seconds between two looks at the places. */
const LOOK = 0.25;

/**
 * The campaign as the game sees it: which track is ridden, its run, its scores, and the room riding
 * it together. Holds the words in the corner while a track is on (Words, see Competition.over).
 */
export class Campaign implements Words {
  track: Track | null = null;
  run: TrackRun | null = null;
  readonly party: TrackParty;
  /** The board rides by itself (dream line, autopilot): nothing counts. */
  scripted = false;
  /** Any track can be ridden (?unlock). */
  allOpen = false;

  /** The friend's run this page was opened with (a "Beat my run" link): on its track, alone, that is what is ridden against. */
  rival: Dare | null = null;

  version = 0;
  pointsText = '';
  comboText = '';
  bestText = '';
  listCount = 0;
  listMine = -1;
  readonly listRank: string[] = new Array<string>(LIST).fill('');
  readonly listName: string[] = new Array<string>(LIST).fill('');
  readonly listPoints: string[] = new Array<string>(LIST).fill('');

  private back: { s: number; l: number } | null = null;
  private go = false;
  private said = 0;
  private look = 0;
  private lastS = 0;
  private corner = '';

  constructor(private readonly room: Room, readonly book: ScoreBook, readonly hooks: CampaignHooks) {
    this.party = new TrackParty(room, {
      chosen: (code) => this.set(code === 0 ? null : TRACKS.find((t) => trackCode(t.id) === code)?.id ?? null),
      round: (count) => { this.said = Math.ceil(count); this.hooks.ride(); this.hooks.restart(); },
      result: (f, r) => this.friendIn(f, r.ms, r.points),
    });
  }

  // --- What the menu asks (TrackSource) ---------------------------------------------------------

  /** What starts by itself when a friend arrives: the track picked, else the next one to ride; null once somebody chose the endless mountain. */
  get next(): string | null { return this.party.decided ? this.current : this.hooks.flying() ? null : this.suggested; }
  get suggested(): string | null {
    const open = TRACKS.filter((t) => !this.locked(t));
    return this.current ?? (open.find((t) => this.book.medal(t.id) === 0) ?? open[0])?.id ?? null;
  }
  get current(): string | null { return this.track?.def.id ?? null; }
  get canPick(): boolean { return !this.party.guest; }
  get rider(): { level: number; points: number } { const points = this.book.points + (this.hooks.more?.() ?? 0); return { level: levelOf(points), points }; }

  list(): readonly TrackCard[] {
    return TRACKS.map((t) => {
      const best = this.book.top(t).find((e) => e.me), locked = this.locked(t);
      return { id: t.id, name: t.name, highlight: t.highlight, chapter: LEVELS[t.level - 1]!, medal: this.book.medal(t.id), ...(best ? { best: shown(t, best.value) } : {}), ...(locked ? { locked } : {}) };
    });
  }

  top(id: string): readonly HighScore[] {
    const t = TRACKS[trackIndex(id)];
    return t ? this.book.top(t).map((e) => ({ name: e.name, points: e.value, me: e.me, text: shown(t, e.value) })) : [];
  }

  /** What still has to be done before track t can be picked; '' = open. */
  locked(t: TrackDef): string {
    if (this.allOpen) return '';
    // (levels still without tracks don't stand in the way)
    let before: readonly TrackDef[] = [];
    for (let l = t.level - 1; l > 0 && before.length === 0; l--) before = TRACKS.filter((o) => o.level === l);
    if (before.length === 0) return '';
    const first = before[0]!.level === TRACKS[0]!.level, have = before.filter((o) => (first ? this.book.finished(o.id) : this.book.medal(o.id) > 0)).length;
    const more = Math.min(OPENS, before.length) - have, s = more > 1 ? 's' : '';
    return more <= 0 ? '' : `${first ? `Finish ${more} more track${s}` : `Win ${more} more medal${s}`} in ${LEVELS[before[0]!.level - 1]}`;
  }

  pick(id: string | null): void {
    if (!this.canPick || this.hooks.elsewhere?.(id)) return;
    this.party.choose(trackCode(id));
    this.set(id);
    if (this.room.state !== 'in') this.hooks.ride();
  }

  address(url: string): string {
    const u = new URL(url);
    if (this.track) u.searchParams.set('track', this.track.def.id); else u.searchParams.delete('track');
    return u.toString();
  }

  /** The page was opened with ?track=. */
  open(id: string | null): void {
    if (trackIndex(id) < 0 || this.hooks.elsewhere?.(id)) return;
    this.party.choose(trackCode(id));
    this.set(id);
  }

  /** The host pressed Play with friends waiting: everybody starts. True when it did. */
  play(): boolean {
    if (!this.track || !this.party.online || this.party.guest || this.party.count > 0 || this.party.running) return false;
    this.party.start();
    return true;
  }

  /** Two riders met and nobody picked anything: the first open track without a medal, unless the host is up in the helicopter. */
  private readonly first = (): number => (this.hooks.flying() ? 0 : trackCode(this.suggested));

  /** The rider takes the helicopter: back to the endless mountain, and in a room of one's own that is what is ridden. */
  fly(): void {
    if (!this.canPick || (!this.track && this.room.state !== 'in')) return;
    // (on this page's ground, whichever it is: the helicopter is in the air)
    this.party.choose(0);
    this.set(null);
    if (this.room.state !== 'in') this.hooks.ride();
  }

  /** To the endless mountain, and from its own start (a peak): not on from where it was left for a track. */
  leave(): void {
    if (!this.canPick && this.track) return;
    if (this.canPick) this.party.choose(0);
    this.track = this.run = this.back = null;
  }

  private set(id: string | null): void {
    if (id === this.current) return;
    if (!this.track && id !== null) this.back = this.hooks.place();
    this.track = id === null ? null : trackNo(trackIndex(id));
    this.run = this.track ? new TrackRun(this.track) : null;
    this.hooks.restart();
  }

  // --- The ride ----------------------------------------------------------------------------------

  /** Where a run starts: the track's line, once where the rider left the endless mountain, or null (wherever the game likes). */
  startPoint(): { s: number; l: number } | null {
    if (this.track) return { s: this.track.start, l: this.track.centre };
    const b = this.back;
    this.back = null;
    return b;
  }

  /** Where startPoint() will say, without going there. */
  get bound(): { s: number; l: number } | null { return this.track ? { s: this.track.start, l: this.track.centre } : this.back; }

  /** The rival whose ghost rides along now. */
  get dared(): Dare | null { return this.rival && this.rival.track === this.track?.def && !this.party.online ? this.rival : null; }
  /** Is `value` better than the rival's? */
  private beats(r: Dare, value: number): boolean { return timed(r.track) ? value < r.value : value > r.value; }

  /** The rider stands at the start. */
  begin(): void {
    const { run, track } = this;
    if (!run || !track) return;
    run.begin();
    this.lastS = track.start;
    this.go = false;
    this.look = LOOK;
    this.corner = '';
    if (this.party.count === 0) this.hooks.say(track.def.name, this.goal());
  }

  /**
   * What to ride for next: the medal above the one held, or above the one this run has the points for already;
   * on the way down never one whose time is over.
   */
  private goal(): string {
    const d = this.track!.def, run = this.run!, rival = this.dared;
    if (rival) {
      // (on the way down the clock says who is ahead, points only whether they are enough already)
      if (timed(d) && run.phase === 'ride') return behind(run.time - timeAt(rival.run, this.lastS), rival.name);
      if (timed(d) || !this.beats(rival, run.points)) return `Beat ${rival.name}: ${shown(d, rival.value)}`;
    }
    const held = this.book.medal(d.id);
    let m = Math.min(2, Math.max(held, !timed(d) ? medalFor({ ...d, scoring: 'points' }, 0, run.points) : 0));
    if (d.times) while (m > 0 && run.time > d.times[m]!) m--;
    return `${MEDALS[m + 1]} ${this.price(m)}`;
  }

  /** What medal m (0 bronze) takes: "9,000", "0:58.0", "5,500 in 0:58.0". */
  private price(m: number): string {
    const d = this.track!.def, t = d.times?.[m], p = d.points?.[m];
    return [!timed(d) && p ? grouped(p) : '', d.scoring !== 'points' && t ? clock(t) : ''].filter(Boolean).join(' in ');
  }

  /** Nobody drops in before the count is over; at "go" everybody does. */
  gate(input: { edge: number; foreAft: number; pop: number; windup: number }, holding: boolean): void {
    if (!this.track || !holding) { this.go = false; return; }
    if (this.party.count > 0) input.edge = input.foreAft = input.pop = input.windup = 0;
    else if (this.go) { this.go = false; input.pop = 1; }
  }

  /** Every physics step. */
  step(dt: number, p: RunSample): void {
    const { run, track } = this;
    if (!run || !track) return;
    this.lastS = p.s;
    if (this.card && p.s > track.finish + ON) { this.card = null; this.hooks.result(null); }
    if (this.scripted) return;
    run.step(dt, p);
    if (run.news === 'landed') this.hooks.say('Highlight landed!', timed(track.def) ? '' : 'Bonus');
    else if (run.news === 'lost') this.hooks.say('Off the track', 'This run does not count');
    else if (run.news === 'stuck') this.hooks.lift();
    else if (run.news === 'finish') this.finish(run, track.def);
  }

  /** Is the run over the line? (Then its score is final, whatever happens in the run-out.) */
  get done(): boolean { return this.run?.phase === 'done'; }
  /** The rider was moved to a friend. */
  spoil(): void { this.run?.spoil(); }
  /** What this run is kept by as a ghost: the higher the better, 0 = not at all. */
  ghostScore(score: number): number {
    const { run, track } = this;
    if (!run || !track) return score;
    return this.done && !this.scripted ? (timed(track.def) ? Math.max(1, 1e6 - Math.round(run.time * 1000)) : run.points) : 0;
  }

  /**
   * Back on the board after a fall at (s, l): out[0], out[1] = where. Out of a gap one stands up behind
   * it, and from far beside the track on its middle.
   */
  rescue(out: Float64Array): void {
    const { track, run } = this;
    if (!track || !run || out[0]! > track.finish) return;
    const gap = track.zones.find((z) => z.kind === 'gap' && out[0]! >= z.s0 - 2 && out[0]! <= z.s1);
    if (gap) out[0] = gap.s1 + 2;
    const i = Math.max(0, Math.min(track.count - 1, Math.round(out[0]! - track.from))), mid = run.middle(out[0]!), wide = track.half[i]! + 12;
    if (gap || Math.abs(out[1]! - mid) > wide) { out[1] = mid; return; }
    // (in a tunnel: its middle, or the board starts again across the wall that threw the rider)
    for (const bore of track.tunnels) {
      const u = Math.round(out[0]! - bore.sa), path = bore.routes[0]!.path;
      if (!path || u < 0 || u >= path.length) continue;
      const at = bore.l + path[u]!;
      if (Math.abs(out[1]! - at) < bore.bore!.w) { out[1] = at; return; }
    }
  }

  /** R, Enter, a raised hand. True: the campaign sees to it (the room rides the next round together). */
  again(): boolean {
    const asked = this.party.waiting, { track, run } = this;
    if (!track || !this.party.again(run?.phase === 'void' && this.lastS >= track.finish)) return false;
    if (!asked) this.hooks.say('Ready', 'Waiting for the others');
    return true;
  }

  private finish(run: TrackRun, d: TrackDef): void {
    const { book } = this, ms = Math.round(run.time * 1000), value = timed(d) ? ms : run.points, medal = medalFor(d, run.time, run.points);
    const before = book.medal(d.id), { level } = this.rider, first = run.landed && !book.landed(d.id);
    const wasBest = book.top(d).find((e) => e.me)?.value ?? null, open = TRACKS.filter((t) => !this.locked(t)).length;
    const place = book.add(d, { name: this.room.name || 'You', value, me: true });
    let earned = timed(d) ? Math.round(3000 * Math.min(1.5, (d.times?.[2] ?? run.time) / Math.max(1, run.time))) : Math.round(run.points / 4);
    for (let m = before + 1; m <= medal; m++) earned += PRIZE[m]!;
    if (first) earned += HIGHLIGHT;
    book.award(d.id, medal, run.landed);
    book.earn(earned);
    this.party.finished(ms, run.points, run.landed);
    const now = this.rider.level, best = value > 0 && (wasBest === null || (timed(d) ? value < wasBest : value > wasBest));
    const rival = this.dared, won = rival !== null && this.beats(rival, value);
    if (rival) this.hooks.say(won ? `You beat ${rival.name}!` : `${rival.name} stays ahead`, shown(d, value));
    else this.hooks.say(best && wasBest !== null ? 'New best!' : medal > before ? `${MEDALS[medal]}!` : 'Finish', shown(d, value));
    this.card = {
      medal,
      id: d.id,
      name: d.name,
      title: medal ? MEDALS[medal]! : 'Finish',
      main: [d.scoring === 'points' ? '' : clock(run.time, true), timed(d) ? '' : `${grouped(run.points)} points`].filter(Boolean).join('  ·  '),
      stats: [rival ? `${rival.name}: ${shown(d, rival.value)}` : '', run.landed ? 'Highlight landed' : '', best ? 'New best' : ''].filter(Boolean).join('  ·  '),
      goals: [0, 1, 2].map((m) => this.price(m)),
      board: '',
      earned: [`+${grouped(earned)} rider points  ·  Level ${now}${now > level ? '!' : ''}`, news(level, now)].filter(Boolean).join('\n'),
      next: TRACKS.filter((t) => !this.locked(t)).length > open ? 'New tracks are open' : ahead(now),
      back: won ? rival.name : '',
    };
    this.place = place;
    const also = this.hooks.counted?.(d, value, run.time);
    if (also) this.card.stats = [this.card.stats, also].filter(Boolean).join('  ·  ');
    this.showCard();
  }

  private card: Card | null = null;
  private place = -1;
  /** The result, with the room's standings (alone: the top of the list). */
  private showCard(): void {
    const { card, track } = this;
    if (!card || !track) return;
    const d = track.def;
    if (this.party.online) { this.places(); card.board = Array.from({ length: this.listCount }, (_, i) => `${this.listRank[i]}. ${this.listName[i]}  ${this.listPoints[i]}${i === this.listMine ? '  <' : ''}`).join('\n'); }
    else card.board = this.book.top(d).slice(0, 5).map((e, i) => `${i + 1}. ${e.name}  ${shown(d, e.value)}${i === this.place ? '  <' : ''}`).join('\n');
    this.hooks.result(card);
  }

  private friendIn(f: Friend, ms: number, points: number): void {
    const d = this.track?.def;
    if (!d) return;
    this.book.add(d, { name: f.name, value: timed(d) ? ms : points, me: false });
    if (this.done) this.showCard(); else this.hooks.say(`${f.name} is in`, shown(d, timed(d) ? ms : points));
  }

  // --- Every frame ---------------------------------------------------------------------------------

  /** `combo`: the chain being built, as the points display writes it. */
  frame(dt: number, combo: string): void {
    this.party.frame(dt, this.first);
    const { track, run, party } = this;
    if (!track || !run) return;
    if (this.said > 0) {
      const left = Math.ceil(party.count - 1e-6);
      if (left < this.said) {
        this.said = left;
        if (left === 0) { this.go = true; this.hooks.say('Go!'); } else if (left <= 3) this.hooks.say(String(left)); else if (left === COUNT_NAME) this.hooks.say(track.def.name);
      }
    }
    const d = track.def;
    // The clock moves ten times a second; the rest of the corner only when something changed.
    const main = d.scoring === 'points' ? grouped(run.points) : clock(run.time, this.done);
    const sub = combo || (d.scoring === 'both' ? `${grouped(run.points)}  ·  ` : '') + (run.phase === 'void' ? 'Does not count' : this.goal());
    if (main !== this.pointsText || sub !== this.corner) { this.pointsText = main; this.corner = this.bestText = sub; this.version++; }
    if ((this.look += dt) >= LOOK) { this.look = 0; this.places(); }
  }

  private readonly order: { name: string; me: boolean; done: boolean; value: number; s: number }[] = [];
  /** Who is where: those over the line by their result, the rest by how far down they are. */
  private places(): void {
    const { track, run, party, order } = this;
    let n = 0, mine = -1;
    if (track && run && party.online) {
      const d = track.def, low = timed(d), value = (ms: number, points: number): number => (low ? -ms : points);
      order.length = 0;
      order.push({ name: this.room.name || 'You', me: true, done: this.done, value: value(Math.round(run.time * 1000), run.points), s: this.lastS });
      for (const f of this.room.friends) if (f) {
        const r = party.results.get(f.id);
        order.push({ name: f.name, me: false, done: !!r, value: r ? value(r.ms, r.points) : value(0, f.score), s: this.hooks.friendAt(f.slot) });
      }
      order.sort((a, b) => (a.done !== b.done ? (a.done ? -1 : 1) : a.done ? b.value - a.value : b.s - a.s));
      n = Math.min(LIST, order.length);
      const long = track.finish - track.start;
      for (let i = 0; i < n; i++) {
        const o = order[i]!, text = o.done ? shown(d, Math.abs(o.value)) : `${Math.max(0, Math.min(99, Math.round(((o.s - track.start) / long) * 100)))}%`;
        if (o.me) mine = i;
        // (the same result is the same place: each screen used to put its own rider first)
        const up = i > 0 ? order[i - 1]! : null, rank = up && up.done && o.done && up.value === o.value ? this.listRank[i - 1]! : String(i + 1);
        if (this.listName[i] !== o.name || this.listPoints[i] !== text || this.listRank[i] !== rank) this.version++;
        this.listRank[i] = rank; this.listName[i] = o.name; this.listPoints[i] = text;
      }
    }
    if (n !== this.listCount || mine !== this.listMine) { this.listCount = n; this.listMine = mine; this.version++; }
  }
}

/** "0.8 s behind Alba". */
const behind = (sec: number, name: string): string => `${Math.abs(sec).toFixed(1)} s ${sec > 0 ? 'behind' : 'ahead of'} ${name}`;

/** Whoever rides on this far below the finish has read the result, metres. */
const ON = 200;
/** At this many seconds left the track's name is called. */
const COUNT_NAME = 5;

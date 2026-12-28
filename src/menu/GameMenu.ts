import './menu.css';
import { DESKTOP, FullScreen, RADIO, quit } from '../app/Desktop';
import { IN_DISCORD } from '../app/Discord';
import { FLUX_HOME, STATIONS, STATION_HOME } from '../audio/Radio';
import { RiderPage } from './RiderPage';
import { SavePage } from './SavePage';
import type { SaveDesk } from '../app/SaveDesk';
import type { Kind, Wardrobe } from '../progress/Ladder';
import type { FlagStore } from '../flow/DreamPolicy';
import type { AppState } from '../app/Offline';
import { PAD, findPad } from '../input/GamepadInput';
import { ROOM_SIZE, cleanName, type Room, type RoomProblem } from '../net/Room';
import { CODE_LENGTH, LETTERS, cleanCode, roomLink } from '../net/RoomCode';
import { points, type Competition } from '../score/Competition';
import { LIMITS, type Choices, type Settings } from './Settings';
import { toward } from './Focus';
import type { TodaySource, TrackCard, TrackSource } from './TrackMenu';
import { WhereTo, type WhereSource } from './WhereTo';
import { Choice, el, nudge } from './controls';
import { keysPicture } from './KeysPicture';
import { copyByHand, gameAddress, passOn } from '../app/PassOn';
import { DARE, type DareLink, type DareSource } from '../app/Dares';

const NAME = 'sbx.name';
/** Standing invite to the game's Discord server. */
const DISCORD = 'https://discord.gg/WHBTTWzCKG';
const PROBLEMS: Record<RoomProblem, string> = {
  noRoom: 'There is no room with that code. Check the letters with your friend.',
  missing: 'There is no room with that code.',
  full: `That room is full (${ROOM_SIZE} riders).`,
  blocked: 'The room is there, but one of your networks blocks the direct connection. Try other Wi-Fi or a phone hotspot.',
  offline: 'The service that connects players can\'t be reached. Try again in a minute.',
  taken: 'The room could not be opened. Try again.',
  version: `That room rides another version of the mountain. ${DESKTOP ? 'Update the game' : 'Reload the page'}, you and your friend, then try again.`,
  older: 'Your friend\'s game is an older version. Ask them to '
    + (DESKTOP ? 'update it (in a browser: reload the page)' : 'reload the page') + ', then try again. Or host a room yourself.',
};
export type Page = 'ride' | 'today' | 'map' | 'tracks' | 'friends' | 'scores' | 'settings';
/** What last touched the menu: it decides which prompts are shown and how strongly the focus is marked. */
type Device = 'mouse' | 'keys' | 'pad' | 'touch';
type MakeButton = (text: string, onclick: () => void, className?: string) => HTMLButtonElement;
/** On such a screen the page of an entry takes the place of the entries instead of standing beside them (the same limits as in menu.css). */
const COMPACT = '(max-height: 560px), (max-width: 760px), (max-aspect-ratio: 1/1)';
/** How far right of the middle the picture's subject stands beside the entries (part of the width). */
const BESIDE = 0.12;
/** And while the rider is dressed, with the page at the right alone on the screen. */
const DRESSED = -0.19;
/** The mouse rests on an entry this long before the picture turns to it (ms): crossing the others on the way does nothing. */
const REST = 110;
const MEDALS = ['', 'bronze', 'silver', 'gold'] as const;

/** Why the hour can't be changed now: the host picks it, or a ride is going on. */
export type TimeLock = '' | 'host' | 'riding' | 'track';

/**
 * The game's menu: one full screen over the live mountain, before the ride and whenever it is called
 * back with Esc (pad: B at the start). The entries stand left, the quick choices in the corner; the
 * one the mouse, the keys or the pad stand on is `page`, and the scene behind turns to it. Chosen, its
 * page opens on the right. Nothing ever scrolls: the type is sized from the screen, and on a small one
 * a page takes the place of the entries (menu.css). While riding there
 * is nothing on the screen. Works with mouse, touch, keyboard and pad; on the headset it is the page
 * the VR view is entered from.
 */
export class GameMenu {
  open = false;
  onPlay: (() => void) | null = null;
  /** Back to the start of the run, before onPlay (only offered while a ride is waiting behind the menu). */
  onRestart: (() => void) | null = null;
  /** Off with the helicopter in the picture (offered while `canFly` says it is there to take). */
  onFly: (() => void) | null = null;
  canFly: (() => boolean) | null = null;
  /** The time-of-day choice: so many hours on or back (main picks only at the start, and only the host in a room). */
  onTime: ((by: number) => void) | null = null;
  /** Settings > Reset ghosts, pressed twice: forget every kept run and old track. */
  onResetGhosts: (() => void) | null = null;
  /** Settings > Export ghosts: save every kept run as a file. Returns how many runs went into it (0: none kept, no file). */
  onExportGhosts: (() => number) | null = null;
  page: Page = 'ride';
  private save: SavePage | null = null;
  /** The level and what there is to wear, and whether it is open: it lies over whatever page is chosen. */
  private looks: RiderPage | null = null;
  private wardrobe: Wardrobe | null = null;
  private get dressed(): boolean { return this.looks !== null && !this.looks.root.hidden; }
  /** The page is open. */
  private inside = false;
  /** A ride is waiting behind the menu. */
  private riding = false;
  private device: Device = 'mouse';
  private tracks: TrackSource | null = null;
  private dares: DareSource | null = null;
  private days: TodaySource | null = null;
  /** The mountain map (setMap). */
  private where: WhereTo | null = null;
  private games: { readonly on: boolean; play(on: boolean): void } | null = null;
  private readonly compact = matchMedia(COMPACT);

  private readonly root = el('div', { className: 'menu', hidden: true });
  private readonly nav = el('nav', { className: 'line' });
  private readonly entries: Record<Page, HTMLButtonElement>;
  private readonly subs = {} as Record<Page, HTMLElement>;
  private readonly pages: Record<Exclude<Page, 'ride'>, HTMLElement>;
  private readonly panel = el('div', { className: 'panel' });
  private readonly again: HTMLButtonElement;
  private readonly fly: HTMLButtonElement;
  private readonly back: HTMLButtonElement;
  private readonly full: HTMLButtonElement;
  private readonly fullScreen: FullScreen;
  /** The game as an app: what is on the device, on the home screen, or new (null: none of it shows). */
  private app: AppState | null = null;
  private readonly discord = el('a', { href: DISCORD, target: '_blank', rel: 'noopener', textContent: 'Discord' });
  private readonly newer = el('button', { type: 'button', className: 'main', hidden: true, onclick: () => this.app?.restart() });
  private readonly install = el('button', { type: 'button', textContent: 'Install app', hidden: true });
  private readonly noNet = el('span', { className: 'no-net', textContent: 'Offline', hidden: true });
  private readonly kept = el('p', { className: 'small kept', textContent: 'Kept on this device: rides without internet too.', hidden: true });
  private readonly host: HTMLButtonElement;
  private readonly joining: HTMLButtonElement;
  private readonly prompts = el('p', { className: 'prompts' });
  private readonly choices: { draw(): void }[] = [];
  private readonly time: Choice;
  private timeShown = '';

  private readonly name = el('input', { type: 'text', maxLength: 16, placeholder: 'Rider', autocomplete: 'off' });
  private readonly code = el('input', { type: 'text', className: 'code', maxLength: 9, placeholder: 'Room code', autocomplete: 'off' });
  private readonly outside: HTMLElement;
  private readonly lobby: HTMLElement;
  private readonly big = el('strong', { className: 'room' });
  private readonly link = el('output', { className: 'link' });
  private readonly who = el('p');
  private readonly together: HTMLElement;
  private readonly plan: readonly HTMLButtonElement[];
  private readonly when = el('p');
  private readonly note = el('p', { className: 'note' });
  /** The player's level and points over all visits. */
  private readonly rank = el('button', { type: 'button', className: 'rank', onclick: () => this.dress() });
  /** The ride just stopped, with a button to send it to a friend; else a friend's dare that opened this page, or what is wrong with the link. */
  private readonly sendLast = this.sender(() => this.dares?.last() ?? null, 'main');
  private readonly notice = el('div', { className: 'notice', hidden: true }, el('div', {}, el('h2'), el('p')), this.sendLast);
  private readonly dareHere = this.dareButton(() => this.tracks?.current ?? null);
  private readonly dareListed = this.dareButton(() => this.listed);
  private readonly scoreNote = el('p');
  /** Which list the Scores page shows: a track's best ever, or (null) this visit. */
  private readonly list: Choice;
  private listed: string | null = null;
  private readonly tricks = el('tr', {}, el('th', { textContent: '#' }), el('th', { textContent: 'Rider' }), el('th', { className: 'n', textContent: 'Points' }), el('th', { textContent: 'Best trick' }), el('th', { className: 'n', textContent: 'Best combo' }));
  private readonly scoreRows = el('tbody');
  private readonly grid = el('div', { className: 'tracks' });
  private readonly trackNote = el('p');
  private readonly line = el('strong', { className: 'day' });
  private readonly lineAbout = el('p');
  private readonly lineLeft = el('p');
  private readonly lineBest = el('p', { className: 'best' });
  private readonly rideLine = el('button', { type: 'button', className: 'main', textContent: 'Ride it', onclick: () => { if (this.days) this.pickTrack(this.days.today().id); } });
  private readonly free = el('button', { type: 'button', textContent: 'Free ride', onclick: () => this.pickTrack(null) });
  private readonly saveCode = el('button', { type: 'button', textContent: 'Save code', hidden: true });
  /** Pad buttons down last frame: each press counts once, and one held while the menu opens not at all. */
  private readonly was = { up: true, down: true, left: true, right: true, a: true, b: true, lb: true, rb: true };

  constructor(private readonly room: Room, private readonly settings: Settings, private readonly store: FlagStore, vr: HTMLElement, private readonly scores: Competition | null = null) {
    const button: MakeButton = (textContent, onclick, className = '') => el('button', { type: 'button', textContent, onclick, className });

    // --- The entries
    const entry = (page: Page, text: string): HTMLButtonElement => el('button', { type: 'button', className: page === 'ride' ? 'entry go' : 'entry', onclick: () => (page === 'ride' ? this.start() : this.enter(page)) },
      el('span', { textContent: text }), this.subs[page] = el('small'));
    const e = this.entries = { ride: entry('ride', 'Ride'), today: entry('today', 'Today'), map: entry('map', 'Where to?'), tracks: entry('tracks', 'Tracks'), friends: entry('friends', 'Friends'), scores: entry('scores', 'Scores'), settings: entry('settings', 'Settings') };
    this.again = button('', () => { this.onRestart?.(); this.start(); }, 'entry');
    this.again.append(el('span', { textContent: 'New run' }));
    this.fly = button('', () => { this.hide(); this.onFly?.(); }, 'entry');
    this.fly.append(el('span', { textContent: 'Fly' }));
    // On a headset's own browser the way into VR comes first.
    const first = /OculusBrowser|Quest|Pico/i.test(navigator.userAgent) ? [vr, e.ride] : [e.ride, vr];
    this.nav.append(...first, this.fly, this.again, e.today, e.map, e.tracks, e.friends, e.scores, e.settings);
    this.nav.setAttribute('aria-label', 'Menu');
    let rest = 0;
    this.nav.addEventListener('pointerover', (ev) => {
      clearTimeout(rest);
      const over = ev.pointerType === 'mouse' && !this.inside ? this.order().find((p) => this.entries[p].contains(ev.target as Node)) : undefined;
      if (over && over !== this.page) rest = setTimeout(() => { if (this.open && !this.inside) { this.page = over; this.draw(); } }, REST) as unknown as number;
    });

    // --- Friends
    this.name.value = room.name = cleanName(store.get(NAME) ?? '');
    this.name.oninput = () => { room.name = cleanName(this.name.value); store.set(NAME, room.name); };
    this.code.setAttribute('aria-label', 'Room code');
    this.code.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); this.join(); } };
    this.note.setAttribute('role', 'status');
    this.outside = el('div', { className: 'stack' },
      el('p', { textContent: `Host a room and you get a link to send. Up to ${ROOM_SIZE} riders share one mountain.` }),
      this.host = button('Host a room', () => void room.create(), 'main'),
      el('div', { className: 'join' }, this.code, this.joining = button('Join', () => this.join())));
    // What the room rides, said before anybody arrives: a track that starts by itself, or everybody free on the mountain.
    this.plan = [button('', () => { if (this.tracks?.next === null) this.tracks.pick(this.tracks.suggested); this.draw(); }, 'plan'), button('Mini games', () => { this.tracks?.pick(null); this.games?.play(true); this.draw(); }, 'plan'),
      button('Free ride or fly', () => { this.games?.play(false); this.tracks?.pick(null); this.draw(); }, 'plan')];
    this.together = el('div', { className: 'row together' }, this.when, ...this.plan, button('All tracks', () => this.enter('tracks')));
    this.lobby = el('div', { className: 'stack' },
      el('div', { className: 'invite' }, this.big, this.link),
      el('div', { className: 'row' }, ...this.invites('Copy invite link', 'main'), button('Leave room', () => room.leave())),
      this.together, this.who);

    // --- The pages
    this.list = new Choice('List', (by) => {
      const all = [null, ...(this.tracks?.list().map((t) => t.id) ?? [])];
      this.listed = all[(all.indexOf(this.listed) + by + all.length) % all.length]!;
      this.draw();
    });
    const page = (title: string, ...kids: Node[]): HTMLElement => el('section', {}, el('h2', { textContent: title }), ...kids);
    this.pages = {
      today: page('Line of the day', el('div', { className: 'stack' }, el('div', {}, this.line, this.lineAbout), this.lineLeft, this.lineBest,
        el('div', { className: 'row' }, this.rideLine, ...this.invites('Copy link', '', (base) => this.days?.address(base) ?? base)))),
      map: el('section'),
      tracks: page('Tracks', el('div', { className: 'row' }, this.trackNote, this.free, ...this.invites('Copy link to this track'), this.dareHere), this.grid),
      friends: page('Ride with friends', el('label', { className: 'field' }, 'Your name', this.name), this.outside, this.lobby, this.note),
      scores: page('Scores', el('div', { className: 'row' }, this.list.root, this.dareListed), this.scoreNote, el('table', { className: 'scores' }, el('thead', {}, this.tricks), this.scoreRows)),
      settings: page('Settings', ...this.groups(button)),
    };
    this.panel.append(...Object.values(this.pages));

    // --- The quick choices in the corner, and the bar at the top
    this.time = new Choice('Time of day', (by) => this.onTime?.(by));
    const dock = el('div', { className: 'dock' }, keysPicture(), keysPicture(true), this.time.root,
      ...!RADIO ? [] : [this.pick('Radio', [['', 'Off'], ...STATIONS.map((s) => [s.id, s.name] as const)], () => (settings.now.radio ? settings.now.station : ''), (id) => { if (id) settings.set('station', id); settings.set('radio', id !== ''); })],
      this.camera());
    this.back = button('Back', () => this.leave(), 'back');
    const full = this.fullScreen = new FullScreen(() => this.draw());
    this.full = button('', () => void full.toggle());
    const bar = el('div', { className: 'bar' }, this.discord, this.noNet, this.newer, this.install, this.full, ...DESKTOP ? [button('Quit', quit)] : [], this.back);
    this.install.onclick = () => {
      if (this.app?.install === 'hand') alert('To install the game: tap Share, then Add to Home Screen.'); else this.app?.askInstall();
    };
    // (upright, the entries make room for the notice above them)
    new ResizeObserver(() => this.root.style.setProperty('--told', `${this.notice.offsetHeight}px`)).observe(this.notice);
    this.root.append(el('div', { className: 'screen' }, el('h1', {}, 'Snowboard ', el('b', { textContent: 'Pro XR' }), this.rank), this.nav, this.notice, this.panel, dock, this.prompts, bar));

    // Keys in here are for the menu, not for the rider behind it.
    this.root.addEventListener('keydown', (ev) => { this.key(ev); ev.stopPropagation(); });
    this.root.addEventListener('keyup', (ev) => ev.stopPropagation());
    // The focus got lost (a click on the picture, the film): the next key finds the menu again and counts.
    document.addEventListener('keydown', (ev) => {
      if (!this.open || this.root.contains(ev.target as Node)) return;
      ev.stopPropagation();
      this.focusPage();
      if (ev.key !== 'Enter' && ev.key !== ' ') { this.key(ev); return; }
      ev.preventDefault();
      if (!ev.repeat) (document.activeElement as HTMLElement | null)?.click();
    }, true);
    this.root.addEventListener('pointerdown', (ev) => this.use(ev.pointerType === 'touch' ? 'touch' : 'mouse'));
    this.root.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse' && (ev.movementX !== 0 || ev.movementY !== 0)) this.use('mouse'); });
    // A click beside the buttons keeps the keyboard in the menu.
    this.root.tabIndex = -1;
    this.use(document.documentElement.classList.contains('touch') ? 'touch' : 'mouse');
    document.body.appendChild(this.root);
    this.compact.addEventListener('change', () => this.draw());
    setInterval(() => { if (this.open) this.drawToday(); }, 10_000);
    room.onChange = () => { if (room.problem) { this.page = 'friends'; this.inside = true; } this.draw(); };
    this.draw();
  }

  /** Where the picture's subject should stand on the screen while the menu is up: part of the width right of the middle. */
  get rider(): number { return !this.open ? 0 : this.dressed ? (innerWidth > innerHeight ? DRESSED : 0) : this.compact.matches ? 0 : BESIDE; }
  /** What the rider is being dressed in just now; '' when the page for it is not open. */
  get dressing(): Kind | '' { return this.open && this.dressed ? this.looks!.kind : ''; }

  /** Nothing is being read or typed. */
  get idle(): boolean { return !this.inside; }

  /** The campaign's tracks: with a source the menu has a Tracks entry, with `days` one for the line of the day. */
  setTracks(source: TrackSource | null, days: TodaySource | null = null): void {
    this.tracks = source;
    this.days = days;
    this.draw();
  }

  /** The mountain with everything on it: with one the menu has the entry "Where to?". */
  setMap(source: WhereSource & { go(id: string, pick?: (id: string) => void): boolean }): void {
    this.where = new WhereTo(source, (spot) => {
      // (in a room a track is picked for everybody: back to the lobby, as from the Tracks page)
      if (spot.kind === 'track' && this.room.state === 'in') { this.pickTrack(spot.id); return; }
      if (source.go(spot.id, (id) => this.pickTrack(id))) this.where!.say(`Off to ${spot.name}`);
    });
    this.pages.map.append(this.where.root);
    this.draw();
  }

  /** Is the mountain map the picture asked for, and is its page open? */
  get onMap(): boolean { return this.open && this.page === 'map'; }
  get inMap(): boolean { return this.onMap && this.inside; }

  /** The mini games of a room: with them the lobby offers a third way to ride. */
  setGames(games: { readonly on: boolean; play(on: boolean): void }): void {
    this.games = games;
    this.draw();
  }

  /** Friends dared to beat a run (see Dares). */
  setDares(dares: DareSource): void {
    this.dares = dares;
    this.draw();
  }

  private dareButton(track: () => string | null): HTMLButtonElement {
    return this.sender(() => { const id = track(); return id === null ? null : this.dares?.link(id) ?? null; });
  }
  private sender(of: () => DareLink | null, className = ''): HTMLButtonElement {
    const b = el('button', { type: 'button', className, textContent: DARE, hidden: true });
    b.onclick = async () => {
      const link = of();
      if (!link) return;
      const said = await passOn(link.url, link.text);
      if (!said) return;
      b.textContent = said;
      setTimeout(() => { b.textContent = DARE; }, 2000);
    };
    return b;
  }

  get trackSource(): TrackSource | null { return this.tracks; }

  setApp(app: AppState): void {
    this.app = app;
    app.onChange = () => this.draw();
    this.draw();
  }

  /** riding: a ride is waiting behind the menu, to go on with or to start over. */
  show(page: Page = 'ride', riding = this.riding, inside = page !== 'ride'): void {
    if (!this.open) for (const k of Object.keys(this.was) as (keyof typeof this.was)[]) this.was[k] = true;
    this.open = true;
    this.riding = riding;
    this.enter(page, inside);
  }

  /** Progress to take along and to load (Settings > Save code). */
  setSave(desk: SaveDesk): void {
    const page = this.save = new SavePage(desk, (name) => {
      if (name && !this.room.name) this.store.set(NAME, this.name.value = this.room.name = name);
      this.draw();
    });
    this.saveCode.onclick = () => { page.show(); this.draw(); this.focusPage(); };
    this.saveCode.hidden = false;
    this.pages.settings.append(page.root);
  }

  /** What the rider wears, behind the level at the top. onWear: something was put on. */
  setLooks(wardrobe: Wardrobe, onWear: (kind: Kind) => void): void {
    this.wardrobe = wardrobe;
    this.looks = new RiderPage(wardrobe, onWear);
    this.panel.append(this.looks.root);
    this.draw();
  }

  private dress(): void {
    if (!this.looks) return;
    this.save?.close();
    this.inside = true;
    this.looks.show();
    this.draw();
    this.focusPage();
  }

  hide(): void {
    this.open = false;
    this.looks?.hide();
    (document.activeElement as HTMLElement | null)?.blur();
    this.draw();
  }

  /** Close the menu and ride: the Ride entry, and whatever starts a ride by itself (a friend arriving in the lobby). */
  start(): void {
    if (!this.open) return;
    this.hide();
    this.onPlay?.();
  }

  /** The page was opened to open a room (?host=1). */
  openRoom(): void {
    this.page = 'friends';
    this.inside = true;
    this.draw();
    void this.room.create();
  }

  join(text = this.code.value): void {
    const code = cleanCode(text);
    this.page = 'friends';
    this.inside = true;
    this.draw();
    if (code) { this.code.value = code; void this.room.join(code); return; }
    this.note.textContent = `A room code is ${CODE_LENGTH} letters, like KRTB.`;
    this.note.hidden = false;
  }

  /** The pad, once per frame while the menu is up. */
  pad(): void {
    const p = findPad();
    if (!p) return;
    const b = (i: number): boolean => p.buttons[i]?.pressed ?? false, x = p.axes[0] ?? 0, y = p.axes[1] ?? 0;
    const hit = (k: keyof typeof this.was, down: boolean): boolean => { const h = down && !this.was[k]; this.was[k] = down; return h; };
    const up = hit('up', b(12) || y < -0.6), down = hit('down', b(13) || y > 0.6), left = hit('left', b(14) || x < -0.6), right = hit('right', b(15) || x > 0.6);
    const a = hit('a', b(PAD.A)), back = hit('b', b(PAD.B)), lb = hit('lb', b(PAD.LB)), rb = hit('rb', b(PAD.RB));
    if (!(up || down || left || right || a || back || lb || rb)) return;
    this.use('pad');
    const at = document.activeElement as HTMLElement | null;
    if (lb || rb) this.turn(rb ? 1 : -1);
    else if (up || down) this.move(0, down ? 1 : -1);
    else if (at === this.code && (left || right || a || back)) this.spell(left, right, a);
    else if (left || right) this.move(right ? 1 : -1, 0);
    else if (back) this.leave();
    else if (at && at !== this.root && this.root.contains(at)) at.click();
    else this.focusPage();
  }

  /** Show the hour picked, and whether it can be changed now. Cheap to call every frame. */
  timeOfDay(name: string, lock: TimeLock): void {
    if (name + lock === this.timeShown) return;
    this.timeShown = name + lock;
    this.time.show(lock === 'host' ? `${name} (host picks)` : lock === 'track' ? 'Set by the track' : name, lock !== '');
  }

  // --- Getting about ------------------------------------------------------------------------------

  /** The pages there are now, in order. */
  private order(): Page[] {
    return ['ride', ...(this.days ? ['today' as const] : []), ...(this.where ? ['map' as const] : []), ...(this.tracks ? ['tracks' as const] : []), ...(IN_DISCORD ? [] : ['friends' as const]), 'scores', 'settings'];
  }

  /** To a page: into it, or only to its entry. */
  private enter(page: Page, inside = page !== 'ride'): void {
    this.page = page;
    this.save?.close();
    this.looks?.hide();
    this.inside = inside && page !== 'ride';
    this.draw();
    this.focusPage();
  }

  /** One step back: from the page to its entry, from there to Ride, from there on with the ride that waits. */
  private leave(): void {
    if (this.dressed) { this.looks!.hide(); this.inside = false; this.draw(); this.rank.focus({ preventScroll: true }); return; }
    if (this.inside && this.save?.close()) { this.draw(); this.saveCode.focus({ preventScroll: true }); return; }
    if (this.inside) this.inside = false;
    else if (this.page !== 'ride') this.page = 'ride'; else if (this.riding) { this.start(); return; }
    this.draw();
    this.entries[this.page].focus({ preventScroll: true });
  }

  /** LB / RB: the entry before or after, its page open if one is. */
  private turn(by: number): void {
    const all = this.order();
    this.enter(all[(all.indexOf(this.page) + by + all.length) % all.length]!, this.inside);
  }

  /** The focus to the first control of the page (the track picked; never a text field, that brings up a phone's keyboard), else to its entry. */
  private focusPage(): void {
    const stops = this.inside ? this.stops(this.panel).filter((s) => !(s instanceof HTMLInputElement && s.type === 'text')) : [];
    const to = (this.dressed ? this.looks?.first : this.page === 'map' && this.inside ? this.where?.first : this.page === 'tracks' ? stops.find((s) => s.classList.contains('track') && s.getAttribute('aria-pressed') === 'true') : stops[0]) ?? stops[0];
    (to ?? (this.inside && this.compact.matches ? this.back : this.entries[this.page])).focus({ preventScroll: true });
  }

  private stops(within: HTMLElement = this.root): HTMLElement[] {
    return [...within.querySelectorAll<HTMLElement>('button, a, input')].filter((s) => s.offsetParent !== null && !(s as HTMLButtonElement).disabled);
  }

  /** A press of the stick or an arrow. */
  private move(dx: number, dy: number): void {
    const at = document.activeElement as HTMLElement | null;
    if (!at || at === this.root || !this.root.contains(at)) { this.focusPage(); return; }
    if (dx !== 0 && nudge(at, dx)) return;
    const inPage = this.panel.contains(at), all = this.stops();
    let to: HTMLElement | undefined;
    if (inPage || dx !== 0) {
      // In a page, and across: to what lies that way on the screen. Up and down never leave the page.
      const others = all.filter((s) => s !== at && (dx !== 0 || this.panel.contains(s)));
      to = others[toward(at.getBoundingClientRect(), others.map((s) => s.getBoundingClientRect()), dx, dy)];
    }
    // Past the last name on the right the mountain turns on.
    if (!to && inPage && dx > 0 && this.page === 'map') { this.where!.turn(1); this.focusPage(); return; }
    if (!to && dy !== 0) {
      // Up and down else go round: the page, or the entries, the corner and the bar.
      const ring = all.filter((s) => this.panel.contains(s) === inPage);
      to = ring[(ring.indexOf(at) + dy + ring.length) % ring.length];
    }
    if (!to) return;
    if (this.nav.contains(to)) {
      if (inPage) to = this.entries[this.page]; // back to the entry of this page, not to the nearest
      else this.page = this.order().find((k) => this.entries[k] === to) ?? this.page; // walking down the entries turns the picture
      this.inside = false;
    }
    this.draw();
    to.focus({ preventScroll: true });
  }

  private key(e: KeyboardEvent): void {
    const at = e.target, text = at instanceof HTMLInputElement && at.type === 'text';
    if (!text || e.key === 'Escape' || e.key === 'Tab') this.use('keys');
    if (e.key === 'Escape') this.leave();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') this.move(0, e.key === 'ArrowDown' ? 1 : -1);
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !text) this.move(e.key === 'ArrowRight' ? 1 : -1, 0);
    else return;
    e.preventDefault();
  }

  /** The prompts and the look of the focus follow whatever is in the player's hands. */
  private use(device: Device): void {
    if (this.device === device && this.prompts.childNodes.length > 0) return;
    this.device = device;
    this.root.dataset.device = device;
    const k = (key: string, what: string): Node => el('span', {}, el('kbd', { textContent: key }), what);
    if (device === 'pad') this.prompts.replaceChildren(k('A', 'Select'), k('B', 'Back'), k('LB', ''), k('RB', 'Next'));
    else this.prompts.replaceChildren(k('↑↓', 'Choose'), k('←→', 'Change'), k('Enter', 'Select'), k('Esc', 'Back'));
  }

  /** The room code without a keyboard: left / right turns the last letter, A goes on to the next (and joins after the last), B deletes it. */
  private spell(left: boolean, right: boolean, a: boolean): void {
    const v = this.code.value.toUpperCase(), n = LETTERS.length;
    if (left || right) this.code.value = v.slice(0, -1) + LETTERS[v ? (LETTERS.indexOf(v.slice(-1)) + (right ? 1 : n - 1)) % n : 0]!;
    else if (!a) { if (v) this.code.value = v.slice(0, -1); else this.leave(); } else if (v.length < CODE_LENGTH) this.code.value = v + LETTERS[0]!;
    else this.join();
  }

  // --- Invites ------------------------------------------------------------------------------------

  /** The address that brings a friend here: into the room, and onto the track picked. */
  private get address(): string {
    const here = this.room.state === 'in' ? roomLink(this.base, this.room.code) : this.base;
    return this.tracks ? this.tracks.address(here) : here;
  }
  /** The game's own. */
  private get base(): string { return gameAddress(); }

  /** The two ways to pass the address on: the clipboard, and the device's own share sheet where it has one. */
  private invites(text: string, className = '', to?: (base: string) => string): HTMLButtonElement[] {
    const address = (): string => (to ? to(this.base) : this.address);
    const copy = el('button', { type: 'button', className, textContent: text });
    copy.onclick = async () => {
      const url = address();
      try { await navigator.clipboard.writeText(url); } catch { if (!copyByHand('Copy this link', url)) return; }
      copy.textContent = 'Link copied';
      setTimeout(() => { copy.textContent = text; }, 2000);
    };
    const share = el('button', { type: 'button', textContent: 'Share', hidden: !('share' in navigator) });
    share.onclick = () => {
      const { room } = this, what = to ? 'Beat me on today\'s line!' : room.state === 'in' ? `Ride with me! Room ${room.code}` : 'Ride this with me!';
      navigator.share({ title: 'Snowboard Pro XR', text: what, url: address() }).catch(() => undefined); // closed again
    };
    return [copy, share];
  }

  // --- Drawing ------------------------------------------------------------------------------------

  private draw(): void {
    const { room } = this, riders = room.friends.filter((f) => f !== null);
    this.root.hidden = !this.open;
    document.body.classList.toggle('menu-open', this.open);
    if (!this.open) return;
    this.root.dataset.page = this.dressed ? 'rider' : this.page; // (the map's page is laid out over the whole screen, the rider's is not)
    this.root.classList.toggle('inside', this.inside);
    this.root.classList.toggle('dressing', this.dressed);
    for (const c of this.choices) c.draw();

    // The entries: which there are, which is chosen, and the small words beside them.
    this.entries.map.hidden = !this.where;
    this.entries.tracks.hidden = !this.tracks;
    this.entries.today.hidden = !this.days;
    this.entries.friends.hidden = IN_DISCORD; // (players are joined directly, and Discord lets no such line through)
    this.again.hidden = !this.riding;
    this.fly.hidden = !this.canFly?.();
    this.entries.ride.firstElementChild!.textContent = this.riding ? 'Ride on' : 'Ride';
    for (const p of Object.keys(this.entries) as Page[]) if (p === this.page) this.entries[p].setAttribute('aria-current', 'page'); else this.entries[p].removeAttribute('aria-current');
    const best = this.scores?.personal.score ?? 0, list = this.tracks?.list() ?? [];
    this.subs.ride.textContent = list.find((t) => t.id === this.tracks?.current)?.name ?? '';
    this.subs.tracks.textContent = list.length > 0 ? `${list.filter((t) => t.medal).length} / ${list.length}` : '';
    this.subs.friends.textContent = room.state === 'in' ? room.code : '';
    this.subs.scores.textContent = best > 0 ? points(best) : '';
    // The line down the entries swings from side to side: which way depends on the ones shown.
    let n = 0;
    for (const c of this.nav.children) if (!(c as HTMLElement).hidden) c.classList.toggle('swing', n++ % 2 === 1);
    this.root.style.setProperty('--entries', String(n));

    const rider = this.tracks?.rider;
    const fresh = this.wardrobe?.fresh.length ?? 0;
    this.rank.textContent = rider ? `Level ${rider.level}, ${fresh ? `${fresh} new look${fresh > 1 ? 's' : ''}` : `${points(rider.points)} points`}` : '';
    this.rank.hidden = !rider;
    this.rank.disabled = !this.looks;
    this.rank.classList.toggle('new', fresh > 0);

    const told = this.dares?.notice ?? null;
    this.notice.hidden = !told || this.inside || this.page !== 'ride' || (room.state === 'in' && !told.send);
    this.sendLast.hidden = !told?.send;
    if (told) { const [title, text] = this.notice.firstElementChild!.children; title!.textContent = told.title; text!.textContent = told.text; }
    if (this.page === 'tracks') this.dareHere.hidden = !this.dares?.has(this.tracks?.current ?? null);
    if (this.page === 'scores') this.dareListed.hidden = !this.dares?.has(this.listed);

    this.panel.hidden = !this.inside;
    for (const p of Object.keys(this.pages) as (keyof typeof this.pages)[]) this.pages[p].hidden = p !== this.page || this.dressed;
    this.full.textContent = this.fullScreen.on ? 'Leave full screen' : 'Full screen';

    // The new version waits for the next visit; whoever wants it now restarts. Not offered with friends in the room.
    const { app } = this, online = app?.online ?? true;
    this.newer.hidden = !app || app.update === 'none' || riders.length > 0 || (app.update === 'blocked' && !online);
    this.newer.textContent = app?.update === 'blocked' ? 'Update: close other tabs' : 'Restart to update';
    this.noNet.hidden = online || DESKTOP; // (a program rides without the internet as a matter of course; the rooms say what they miss)
    this.install.hidden = !app || app.install === 'no' || !this.newer.hidden || !online;
    // A phone's bar holds one thing: the news where there is some, else the usual two.
    const small = this.compact.matches;
    if (small && app?.update === 'blocked') this.newer.hidden = true;
    if (small && !this.newer.hidden) { this.noNet.hidden = true; this.newer.textContent = 'Update'; }
    const news = !this.newer.hidden || !this.noNet.hidden || !this.install.hidden;
    this.discord.hidden = !this.newer.hidden || (small && news); // (in a 4:3 window its place is needed too)
    this.full.hidden = !this.fullScreen.possible || (small && news);
    this.kept.hidden = !app?.kept;
    this.host.disabled = this.joining.disabled = !online;

    this.outside.hidden = room.state !== 'off';
    this.lobby.hidden = room.state !== 'in';
    this.big.textContent = room.code;
    this.link.textContent = room.state === 'in' ? this.address.replace(/^https?:\/\//, '') : '';
    this.who.textContent = riders.length ? `With you: ${riders.map((f) => f.name).join(', ')}`
      : `Nobody else here yet. Send a friend the link, or tell them the code.${!this.tracks ? '' : this.tracks.next ? ' The track starts by itself as soon as one arrives.' : this.games?.on ? ' The first mini game comes once you both ride.' : ' Nothing starts by itself: ride or fly on, they join you.'}`;
    this.drawPlan(riders.length > 0);
    this.note.textContent = !online && room.state !== 'in' ? 'You are offline. Rooms need the internet; riding, tracks, ghosts and scores work as always.'
      : room.problem ? PROBLEMS[room.problem] : room.state === 'busy' ? (room.updating ? 'Your friend has a newer version. Getting it…' : 'Connecting…')
      : room.state === 'in' ? 'While riding, J, Select on the pad or one raised hand in VR jumps to the next friend.' : '';
    this.note.hidden = !this.note.textContent;
    this.drawToday();
    if (this.page === 'scores') this.drawScores();
    if (this.page === 'tracks') this.drawTracks();
    if (this.page === 'map' && this.inside) this.where?.draw();
    // The button just pressed is gone (Host, Join, Leave): the keyboard and the pad go on from the first one.
    const at = document.activeElement as HTMLElement | null;
    if (at && at !== this.root && this.root.contains(at) && at.offsetParent === null) this.focusPage();
  }

  /** The whole board: everybody in the room (alone: you), with best trick and best combo, and this device's best above. Or the ten best runs on a track. */
  private drawScores(): void {
    const top = this.tracks?.top ? this.tracks : null, track = top?.list().find((t) => t.id === this.listed);
    this.list.root.hidden = !top;
    this.list.show(track?.name ?? 'This visit');
    for (const th of [...this.tricks.children].slice(3)) (th as HTMLElement).hidden = !!track;
    if (track) {
      const rows = top!.top!(track.id).slice(0, 10);
      this.scoreNote.textContent = rows.length ? '' : 'Nobody has a score here yet. Be the first.';
      this.scoreRows.replaceChildren(...rows.map((r, i) => el('tr', { className: r.me ? 'me' : '' }, el('td', { textContent: String(i + 1) }), el('td', { textContent: r.name }), el('td', { className: 'n', textContent: r.text ?? points(r.points) }))));
      return;
    }
    const c = this.scores;
    if (!c) return;
    c.update(this.room, 1); // the menu may be up with the game standing still
    const cell = (textContent: string, className = ''): HTMLElement => el('td', { textContent, className });
    this.scoreRows.replaceChildren(...c.board.rows.slice(0, c.board.count).map((r, i) => el('tr', { className: r.me ? 'me' : '' },
      cell(String(i + 1)), cell(r.name), cell(points(r.score), 'n'), cell(r.best ? `${r.trick} ${points(r.best)}` : '-'), cell(r.combo ? points(r.combo) : '-', 'n'))));
    const p = c.personal;
    this.scoreNote.textContent = `${c.online ? `Competition in room ${this.room.code}: points count from joining until you leave.` : 'Riding alone: points count for this visit.'}`
      + (p.score ? ` Your best: ${points(p.score)} points${p.best ? `, best trick ${p.trick} ${points(p.best)}` : ''}${p.combo ? `, best combo ${points(p.combo)}` : ''}.` : '');
  }

  /** A track, or null for the free ride down the endless mountain: alone straight into it, in a room back to the lobby. */
  private pickTrack(id: string | null): void {
    if (id === null) this.games?.play(false);
    this.tracks?.pick(id);
    // (alone the pick starts the ride, as soon as the track's start is laid out: until then the menu stays, the tile marked)
    if (this.room.state === 'in') this.enter('friends'); else this.draw();
  }

  /** The room's three ways to ride, the one that counts marked. */
  private drawPlan(met: boolean): void {
    const t = this.tracks, name = (id: string | null): string => t?.list().find((c) => c.id === id)?.name ?? '';
    this.together.hidden = !t;
    if (!t) return;
    this.when.textContent = !t.canPick ? 'The host picks:' : met ? 'You ride:' : 'When a friend arrives:';
    this.plan[0]!.textContent = `Track: ${name(t.next ?? t.suggested)}`;
    this.plan[1]!.hidden = !this.games;
    const on = t.next !== null ? 0 : this.games?.on ? 1 : 2;
    this.plan.forEach((b, i) => { b.disabled = !t.canPick; b.setAttribute('aria-pressed', String(i === on)); });
  }

  /** The line of the day, and how long it still is that. (Called by the clock too: it moves no focus.) */
  private drawToday(): void {
    const t = this.days?.today(), { tracks } = this;
    if (!t || !tracks) return;
    this.subs.today.textContent = t.name;
    if (this.page !== 'today') return;
    this.line.textContent = t.name;
    this.lineAbout.textContent = `${t.kind}: ${t.highlight}`;
    this.lineLeft.textContent = `Everybody in the world rides this line today. The next one comes in ${t.left}.`;
    this.lineBest.textContent = t.runs ? `Your best today: ${t.best}, from ${t.runs} run${t.runs > 1 ? 's' : ''}` : 'You have not finished it yet today.';
    this.rideLine.disabled = !tracks.canPick;
    this.rideLine.textContent = !tracks.canPick ? 'The host picks the track' : this.room.state === 'in' ? 'Pick it for the room' : 'Ride it';
  }

  /** Every track at once. */
  private drawTracks(): void {
    const t = this.tracks;
    if (!t) return;
    const chosen = this.room.state === 'in' ? t.next : t.current;
    const list = t.list(), tiles = (): HTMLElement[] => [...this.grid.querySelectorAll<HTMLElement>('.track')], had = tiles().indexOf(document.activeElement as HTMLElement);
    this.trackNote.textContent = !t.canPick ? 'The host picks the track.' : this.room.state === 'in' ? 'Pick the track for everybody in the room.' : this.dareHere.hidden ? 'Pick a track and drop in.' : ''; // (the button takes its place)
    const tile = (c: TrackCard): HTMLElement => {
      const b = el('button', { type: 'button', className: 'track', disabled: !t.canPick || !!c.locked, onclick: () => this.pickTrack(c.id) },
        el('span', { textContent: c.name }), el('i', { className: MEDALS[c.medal ?? 0] ?? '', textContent: c.best ?? '' }), el('small', { textContent: c.highlight }));
      b.setAttribute('aria-pressed', String(chosen === c.id));
      return b;
    };
    this.free.disabled = !t.canPick;
    this.free.setAttribute('aria-pressed', String(chosen === null));
    // (each level starts with its name, and what still opens it)
    this.grid.replaceChildren(...list.flatMap((c, i) => (c.chapter === list[i - 1]?.chapter ? [tile(c)]
      : [el('h3', {}, el('span', { textContent: c.chapter }), el('small', { textContent: c.locked ?? '' })), tile(c)])));
    if (had >= 0) tiles()[had]?.focus({ preventScroll: true });
  }

  // --- Settings -----------------------------------------------------------------------------------

  private pick<V>(label: string, options: readonly (readonly [V, string])[], get: () => V, set: (v: V) => void): HTMLButtonElement {
    const at = (): number => Math.max(0, options.findIndex(([v]) => v === get()));
    const c = new Choice(label, (by) => { set(options[(at() + by + options.length) % options.length]![0]); this.draw(); });
    this.choices.push({ draw: () => c.show(options[at()]![1]) });
    return c.root;
  }

  private camera(): HTMLButtonElement {
    const { settings } = this;
    return this.pick<Choices['view']>('Camera', [['first', 'Own eyes'], ['third', 'Behind the rider']], () => settings.now.view, (v) => settings.set('view', v));
  }

  /** The settings in four groups: all at once where there is room, else one at a time behind their names. */
  private groups(button: MakeButton): HTMLElement[] {
    const { settings } = this, now = settings.now;
    const range = (text: string, what: keyof typeof LIMITS): HTMLElement => {
      const [min, max] = LIMITS[what], i = el('input', { type: 'range' });
      i.min = String(min); i.max = String(max); i.step = String((max - min) / 20); i.value = String(now[what]);
      i.oninput = () => settings.set(what, Number(i.value));
      return el('label', { className: 'range' }, text, i);
    };
    const tick = (text: string, what: 'autoJump' | 'dream' | 'radio'): HTMLElement => this.pick(text, [[true, 'On'], [false, 'Off']], () => now[what], (v) => settings.set(what, v));
    const choose = <K extends 'graphics' | 'trickCam'>(text: string, what: K, options: readonly (readonly [Choices[K], string])[]): HTMLElement => this.pick(text, options, () => now[what], (v) => settings.set(what, v));
    const all: [string, HTMLElement[]][] = [
      ['View', [this.camera(),
        choose('Spins and flips', 'trickCam', [['full', 'Turn the view'], ['spins', 'Only spins do'], ['off', 'Stay level']]),
        range('Field of view', 'fov'), choose('Graphics, next visit', 'graphics', [['auto', 'Automatic'], ['desktop', 'Full'], ['quest', 'Light']])]],
      ['Sound', [range('Sound', 'sound'), ...!RADIO ? [] : [tick('Radio', 'radio'), this.pick('Station', STATIONS.map((s) => [s.id, s.name] as const), () => now.station, (v) => settings.set('station', v)), range('Music', 'music'),
        el('p', { className: 'small' }, 'Live from ', el('a', { href: STATION_HOME, target: '_blank', rel: 'noopener', textContent: 'Nightride FM' }), ' and ', el('a', { href: FLUX_HOME, target: '_blank', rel: 'noopener', textContent: 'FluxFM' }))]]],
      ['Controls', [range('Mouse speed', 'mouse'), range('Pad rumble', 'rumble'), tick('Jump by itself at lips', 'autoJump')]],
      ['Game', [this.pick<'all' | 'names' | 'none'>('Text while riding', [['all', 'Points, tricks'], ['names', 'Only tricks'], ['none', 'None']], () => (now.scores ? 'all' : now.words ? 'names' : 'none'), (v) => { settings.set('words', v !== 'none'); settings.set('scores', v === 'all'); }), tick('Start with the dream run', 'dream'), this.saveCode, el('div', { className: 'pair' }, this.exportGhosts(button), this.resetGhosts(button)), this.kept]],
    ];
    const groups = all.map(([title, items]) => el('div', { className: 'group' }, el('h3', { textContent: title }), ...items));
    const open = (at: number): void => { for (let i = 0; i < all.length; i++) { groups[i]!.classList.toggle('now', i === at); tabs[i]!.setAttribute('aria-pressed', String(i === at)); } };
    const tabs = all.map(([title], i) => button(title, () => open(i)));
    open(0);
    return [el('div', { className: 'tabs' }, ...tabs), el('div', { className: 'groups' }, ...groups)];
  }

  private exportGhosts(button: MakeButton): HTMLButtonElement {
    const b = button('Export ghosts', () => {
      const n = this.onExportGhosts?.() ?? 0;
      b.textContent = n ? `${n} run${n > 1 ? 's' : ''} saved to Downloads` : 'No ghosts kept yet';
      setTimeout(() => { b.textContent = 'Export ghosts'; }, 4000);
    });
    return b;
  }

  /** A button that asks once more before the ghosts go: the first press arms it for a few seconds. */
  private resetGhosts(button: MakeButton): HTMLButtonElement {
    let armed = 0;
    const b = button('Reset ghosts', () => {
      if (performance.now() < armed) {
        armed = 0;
        this.onResetGhosts?.();
        b.textContent = 'Ghosts reset';
        setTimeout(() => { b.textContent = 'Reset ghosts'; }, 2500);
        return;
      }
      armed = performance.now() + 4000;
      b.textContent = 'Press again to forget all';
      setTimeout(() => { if (performance.now() >= armed) b.textContent = 'Reset ghosts'; }, 4100);
    });
    return b;
  }
}

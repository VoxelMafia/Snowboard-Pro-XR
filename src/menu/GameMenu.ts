import './menu.css';
import { FLUX_HOME, STATIONS, STATION_HOME, stationAfter, stationIndex } from '../audio/Radio';
import type { FlagStore } from '../flow/DreamPolicy';
import { PAD, findPad } from '../input/GamepadInput';
import { ROOM_SIZE, cleanName, type Room, type RoomProblem } from '../net/Room';
import { CODE_LENGTH, LETTERS, cleanCode, roomLink } from '../net/RoomCode';
import { points, type Competition } from '../score/Competition';
import { LIMITS, type Choices, type Settings } from './Settings';

const NAME = 'sbx.name';
/** Where an invite leads when the game is running on somebody's own computer, which nobody else can open. */
const PUBLIC = 'https://voxelmafia.github.io/Snowboard-Pro-XR/';
/** Standing invite to the game's Discord server. */
const DISCORD = 'https://discord.gg/WHBTTWzCKG';
const PROBLEMS: Record<RoomProblem, string> = {
  noRoom: 'There is no room with that code. Check the letters with your friend.',
  missing: 'There is no room with that code.',
  full: `That room is full (${ROOM_SIZE} riders).`,
  blocked: 'The room is there, but one of your networks blocks the direct connection. Try other Wi-Fi or a phone hotspot.',
  offline: 'The service that connects players can\'t be reached. Try again in a minute.',
  taken: 'The room could not be opened. Try again.',
};
type Screen = 'main' | 'friends' | 'settings' | 'scores';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

/**
 * The game's menu over the live mountain, before the ride and whenever it is called back with Esc
 * (pad: B at the start). While riding there is nothing on the screen. Works with mouse, touch,
 * keyboard (arrows or Tab) and pad; on the headset it is the page the VR view is entered from.
 */
export class GameMenu {
  open = false;
  onPlay: (() => void) | null = null;
  /** The time-of-day button: step to the next hour (main picks only at the start, and only the host in a room). */
  onTime: (() => void) | null = null;
  /** Settings > Reset ghosts, pressed twice: forget every kept run and old track. */
  onResetGhosts: (() => void) | null = null;
  /** Settings > Export ghosts: save every kept run as a file. Returns how many runs went into it (0: none kept, no file). */
  onExportGhosts: (() => number) | null = null;
  private readonly time = el('button');
  private timeShown = '';
  private screen: Screen = 'main';
  private readonly root = el('div', { className: 'menu', hidden: true });
  private readonly screens: Record<Screen, HTMLElement>;
  private readonly friends = el('button');
  private readonly name = el('input', { type: 'text', maxLength: 16, placeholder: 'Rider', autocomplete: 'off' });
  private readonly code = el('input', { type: 'text', className: 'code', maxLength: 9, placeholder: 'Room code', autocomplete: 'off' });
  private readonly outside: HTMLElement;
  private readonly inside: HTMLElement;
  private readonly big = el('div', { className: 'room' });
  private readonly who = el('p');
  private readonly note = el('p');
  private readonly scoreNote = el('p');
  private readonly scoreRows = el('tbody');
  private readonly share = el('button', { className: 'main', textContent: 'Share invite' });
  private readonly copy = el('button', { textContent: 'Copy link' });
  private readonly radio = el('button');
  private readonly radioOn = el('input', { type: 'checkbox' });
  /** Also turned on and off by the view button while riding. */
  private readonly scoresOn = el('input', { type: 'checkbox' });
  private readonly station = el('select', {}, ...STATIONS.map((s) => el('option', { value: s.id, textContent: s.name })));
  /** Pad buttons down last frame: each press counts once, and one held while the menu opens not at all. */
  private readonly was = { up: true, down: true, left: true, right: true, a: true, b: true };

  private exportGhosts(button: (text: string, onclick: () => void) => HTMLButtonElement): HTMLButtonElement {
    const b = button('Export ghosts', () => {
      const n = this.onExportGhosts?.() ?? 0;
      b.textContent = n ? `${n} run${n > 1 ? 's' : ''} saved to Downloads` : 'No ghosts kept yet';
      setTimeout(() => { b.textContent = 'Export ghosts'; }, 4000);
    });
    return b;
  }

  /** A button that asks once more before the ghosts go: the first press arms it for a few seconds. */
  private resetGhosts(button: (text: string, onclick: () => void, className?: string) => HTMLButtonElement): HTMLButtonElement {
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
      b.textContent = 'Press again to forget all ghosts';
      setTimeout(() => { if (performance.now() >= armed) b.textContent = 'Reset ghosts'; }, 4100);
    });
    return b;
  }

  constructor(private readonly room: Room, private readonly settings: Settings, store: FlagStore, vr: HTMLElement, private readonly scores: Competition | null = null) {
    const button = (textContent: string, onclick: () => void, className = ''): HTMLButtonElement => el('button', { textContent, onclick, className });
    const back = (): HTMLButtonElement => button('Back', () => this.show());
    this.friends.onclick = () => this.show('friends');
    this.name.value = room.name = cleanName(store.get(NAME) ?? '');
    this.name.oninput = () => { room.name = cleanName(this.name.value); store.set(NAME, room.name); };
    this.code.setAttribute('aria-label', 'Room code');
    this.code.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); this.join(); } };
    this.note.setAttribute('role', 'status');
    this.share.onclick = () => void this.invite(this.share);
    this.copy.onclick = () => void this.invite(this.copy);
    this.time.onclick = () => this.onTime?.();
    this.radio.onclick = () => { settings.set('radio', !settings.now.radio); this.draw(); };
    this.radioOn.onchange = () => { settings.set('radio', this.radioOn.checked); this.draw(); };
    this.scoresOn.onchange = () => settings.set('scores', this.scoresOn.checked);
    this.station.onchange = () => { settings.set('station', this.station.value); this.draw(); };
    this.outside = el('section', {}, button('Host a room', () => void room.create(), 'main'), el('div', { className: 'join' }, this.code, button('Join', () => this.join())));
    this.inside = el('section', {}, this.big, this.who, this.share, el('div', { className: 'row' }, this.copy, button('Leave room', () => room.leave())));
    const discord = el('a', { href: DISCORD, target: '_blank', rel: 'noopener', textContent: 'Join the Discord' });
    this.screens = {
      main: el('section', {}, button('Play', () => this.play(), 'main'), this.friends, button('Scores', () => this.show('scores')), this.radio, this.time, button('Settings', () => this.show('settings')), discord, vr),
      friends: el('section', {}, el('h2', { textContent: 'Ride with friends' }), el('label', { className: 'field' }, 'Your name', this.name), this.outside, this.inside, this.note, back()),
      settings: el('section', {}, el('h2', { textContent: 'Settings' }), ...this.choices(), this.exportGhosts(button), this.resetGhosts(button), back()),
      scores: el('section', {}, el('h2', { textContent: 'Scores' }), this.scoreNote,
        el('table', { className: 'scores' }, el('thead', {}, el('tr', {}, el('th', { textContent: '#' }), el('th', { textContent: 'Rider' }), el('th', { className: 'n', textContent: 'Points' }), el('th', { textContent: 'Best trick' }), el('th', { className: 'n', textContent: 'Best combo' }))), this.scoreRows),
        back()),
    };
    this.root.append(el('div', { className: 'column' }, el('h1', { textContent: 'Snowboard Pro XR' }), this.screens.main, this.screens.friends, this.screens.settings, this.screens.scores));
    // Keys in here are for the menu, not for the rider behind it.
    this.root.addEventListener('keydown', (e) => { this.key(e); e.stopPropagation(); });
    this.root.addEventListener('keyup', (e) => e.stopPropagation());
    // A click beside the buttons keeps the keyboard in the menu.
    this.root.tabIndex = -1;
    document.body.appendChild(this.root);
    room.onChange = () => { if (room.problem) this.screen = 'friends'; this.draw(); };
    this.draw();
  }

  show(screen: Screen = 'main'): void {
    if (!this.open) for (const k of Object.keys(this.was) as (keyof typeof this.was)[]) this.was[k] = true;
    this.open = true;
    this.screen = screen;
    this.draw();
    // The first button, not the name field: that would bring up the keyboard on a phone or headset.
    this.stops().find((e) => e instanceof HTMLButtonElement)?.focus({ preventScroll: true });
  }

  hide(): void {
    this.open = false;
    (document.activeElement as HTMLElement | null)?.blur();
    this.draw();
  }

  join(text = this.code.value): void {
    const code = cleanCode(text);
    this.screen = 'friends';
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
    const a = hit('a', b(PAD.A)), back = hit('b', b(PAD.B)), at = document.activeElement as HTMLElement | null;
    if (up || down) this.step(down ? 1 : -1);
    else if (at === this.code && (left || right || a || back)) this.spell(left, right, a);
    else if ((left || right) && at === this.radio) { this.settings.set('station', stationAfter(this.settings.now.station, right ? 1 : -1)); this.draw(); }
    else if (left || right) nudge(at, right ? 1 : -1);
    else if (a) at?.click();
    else if (back) this.show();
  }

  /** The room code without a keyboard: left / right turns the last letter, A goes on to the next (and joins after the last), B deletes it. */
  private spell(left: boolean, right: boolean, a: boolean): void {
    const v = this.code.value.toUpperCase(), n = LETTERS.length;
    if (left || right) this.code.value = v.slice(0, -1) + LETTERS[v ? (LETTERS.indexOf(v.slice(-1)) + (right ? 1 : n - 1)) % n : 0]!;
    else if (!a) { if (v) this.code.value = v.slice(0, -1); else this.show(); } else if (v.length < CODE_LENGTH) this.code.value = v + LETTERS[0]!;
    else this.join();
  }

  private play(): void {
    this.hide();
    this.onPlay?.();
  }

  private key(e: KeyboardEvent): void {
    if (e.key === 'Escape') { if (this.screen !== 'main') this.show(); } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !(e.target instanceof HTMLSelectElement)) this.step(e.key === 'ArrowDown' ? 1 : -1);
    else return;
    e.preventDefault();
  }

  private stops(): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>('button, a, input, select')].filter((e) => e.offsetParent !== null);
  }

  private step(by: number): void {
    const stops = this.stops(), i = stops.indexOf(document.activeElement as HTMLElement);
    stops[i < 0 ? 0 : (i + by + stops.length) % stops.length]?.focus();
  }

  /** The device's own share sheet where it has one, else the link on the clipboard. */
  private async invite(from: HTMLButtonElement): Promise<void> {
    const own = /^(localhost$|127\.|\[::1\])/.test(location.hostname), url = roomLink(own ? PUBLIC : location.href, this.room.code);
    if (from === this.share && navigator.share) {
      try { await navigator.share({ title: 'Snowboard Pro XR', text: `Ride with me! Room ${this.room.code}`, url }); return; } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    try { await navigator.clipboard.writeText(url); } catch { prompt('Copy this link', url); return; }
    from.textContent = 'Link copied';
    setTimeout(() => { from.textContent = from === this.share ? 'Share invite' : 'Copy link'; }, 2000);
  }

  private draw(): void {
    const { room } = this, riders = room.friends.filter((f) => f !== null);
    this.root.hidden = !this.open;
    for (const s of Object.keys(this.screens) as Screen[]) this.screens[s].hidden = s !== this.screen;
    this.friends.textContent = room.state === 'in' ? `Room ${room.code}, ${riders.length + 1} rider${riders.length ? 's' : ''}` : 'Ride with friends';
    this.outside.hidden = room.state !== 'off';
    this.inside.hidden = room.state !== 'in';
    this.big.textContent = room.code;
    this.who.textContent = riders.length ? `With you: ${riders.map((f) => f.name).join(', ')}` : 'Nobody else here yet. Send a friend the invite or tell them the code.';
    this.note.textContent = room.problem ? PROBLEMS[room.problem] : room.state === 'busy' ? 'Connecting…'
      : room.state === 'in' ? 'While riding, J, Select on the pad or one raised hand in VR jumps to the next friend.' : '';
    this.note.hidden = !this.note.textContent;
    const tuned = this.settings.now;
    this.radio.textContent = tuned.radio ? `Radio: ${STATIONS[Math.max(0, stationIndex(tuned.station))]!.name}` : 'Radio: off';
    this.radioOn.checked = tuned.radio;
    this.scoresOn.checked = tuned.scores;
    this.station.value = tuned.station;
    if (this.open && this.screen === 'scores') this.drawScores();
    // The button just pressed is gone (Host, Join, Leave): the keyboard and the pad go on from the first one.
    if (this.open && (document.activeElement as HTMLElement | null)?.offsetParent === null) this.stops().find((e) => e instanceof HTMLButtonElement)?.focus({ preventScroll: true });
  }

  /** The whole board: everybody in the room (alone: you), with best trick and best combo, and this device's best below. */
  private drawScores(): void {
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

  private choices(): HTMLElement[] {
    const { settings } = this, now = settings.now;
    const range = (text: string, what: keyof typeof LIMITS): HTMLElement => {
      const [min, max] = LIMITS[what], i = el('input', { type: 'range' });
      i.min = String(min); i.max = String(max); i.step = String((max - min) / 20); i.value = String(now[what]);
      i.oninput = () => settings.set(what, Number(i.value));
      return el('label', {}, text, i);
    };
    const tick = (text: string, what: 'autoJump' | 'dream'): HTMLElement => {
      const i = el('input', { type: 'checkbox', checked: now[what] });
      i.onchange = () => settings.set(what, i.checked);
      return el('label', {}, text, i);
    };
    const pick = <K extends 'view' | 'graphics' | 'trickCam'>(text: string, what: K, options: readonly (readonly [Choices[K], string])[]): HTMLElement => {
      const i = el('select', {}, ...options.map(([value, label]) => el('option', { value, textContent: label })));
      i.value = now[what];
      i.onchange = () => settings.set(what, i.value as Choices[K]);
      return el('label', {}, text, i);
    };
    return [
      pick('Camera', 'view', [['first', 'Own eyes'], ['third', 'Behind the rider']]),
      pick('View in spins and flips', 'trickCam', [['full', 'Turns with spins and flips'], ['spins', 'Spins only, horizon level in flips'], ['off', 'Stays on the line (most comfortable in VR)']]),
      range('Field of view', 'fov'), range('Mouse speed', 'mouse'), range('Sound', 'sound'), range('Pad rumble', 'rumble'),
      el('label', {}, 'Synthwave radio', this.radioOn), el('label', {}, 'Station', this.station), range('Music', 'music'),
      el('p', { className: 'small' }, 'Live from ', el('a', { href: STATION_HOME, target: '_blank', rel: 'noopener', className: 'inline', textContent: 'Nightride FM' }), ' and ', el('a', { href: FLUX_HOME, target: '_blank', rel: 'noopener', className: 'inline', textContent: 'FluxFM' }), '. Needs internet. While riding: N or D-pad right changes the station, B or D-pad up turns it on and off.'),
      tick('Jump by itself at lips and ledges', 'autoJump'), tick('Start with the dream run', 'dream'), el('label', {}, 'Points and trick names while riding', this.scoresOn),
      pick('Graphics (from next visit)', 'graphics', [['auto', 'Automatic'], ['desktop', 'Full'], ['quest', 'Light']]),
    ];
  }

  /** Show the hour picked; a guest in a room sees it but can't change it. Cheap to call every frame. */
  timeOfDay(name: string, locked: boolean): void {
    const key = locked ? name + '*' : name;
    if (key === this.timeShown) return;
    this.timeShown = key;
    this.time.textContent = locked ? `Time: ${name} (host picks)` : `Time: ${name}`;
    this.time.disabled = locked;
  }

}

/** Left / right on a setting, from the pad. */
function nudge(at: HTMLElement | null, by: number): void {
  if (at instanceof HTMLSelectElement) {
    at.selectedIndex = Math.max(0, Math.min(at.options.length - 1, at.selectedIndex + by));
    at.dispatchEvent(new Event('change'));
  } else if (at instanceof HTMLInputElement && at.type === 'range') {
    if (by > 0) at.stepUp(2); else at.stepDown(2);
    at.dispatchEvent(new Event('input'));
  }
}

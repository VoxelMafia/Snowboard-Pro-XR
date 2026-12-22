/**
 * The dream line: at the start the game rides the mountain by itself behind the menu, filmed like a
 * snowboard film. Left alone for a while the menu fades and only the film is left; any touch brings
 * the menu back, and the ride goes on behind it. Pure state and timing here (it runs headless in
 * tests); main.ts swaps the rider's input for the scripted rider and back.
 */
export type SaverChange = 'start' | 'stop' | null;

export class Screensaver {
  /** The game is riding by itself. */
  on = false;
  /** Nothing but the film: the menu has faded away. */
  film = false;
  /** Seconds since the dream line began. */
  time = 0;
  /** Seconds since anything was last touched. */
  idle = 0;
  /** The pad button that brought the menu back is still down: the menu must not take it as a press. */
  padQuiet = false;

  /** delay: seconds left alone before the menu fades; 0 = no dream line at all. */
  constructor(readonly delay = 25) {}

  /** Left alone long enough for the film. */
  get due(): boolean { return this.delay > 0 && this.idle >= this.delay; }

  /** Anything touched: a key, the mouse, the pad, the glass. True when that ended the film (the touch does nothing else). */
  input(): boolean {
    this.idle = 0;
    if (!this.film) return false;
    this.film = false;
    return true;
  }

  /** The pad, once per frame: is anything on it pressed or pushed? */
  pad(busy: boolean): void {
    if (!busy) { this.padQuiet = false; return; }
    if (this.input()) this.padQuiet = true;
  }

  /** Over now (Play). True when the game was riding by itself. */
  end(): boolean {
    const was = this.on;
    this.on = this.film = false;
    this.idle = 0;
    return was;
  }

  /** Once per frame. ready: the dream line may begin, or go on, now. clear: nothing on the menu is being read, so it may fade. */
  update(dt: number, ready: boolean, clear = true): SaverChange {
    this.idle += dt;
    if (!this.on) {
      if (!ready || this.delay <= 0) return null;
      this.on = true;
      this.time = 0;
      return 'start';
    }
    if (!ready) { this.end(); return 'stop'; }
    this.time += dt;
    if (this.due && clear) this.film = true;
    return null;
  }
}

/** The part of the chase camera the dream line moves. */
export interface FilmCamera {
  readonly cfg: { distance: number; height: number; lookAhead: number; fov: number };
  orbitBias: number;
  reset(): void;
}

/** One shot: where the camera sits (m behind, m up, rad round the rider), how far ahead it looks, its lens, how long it holds. */
interface Shot { distance: number; height: number; orbit: number; lookAhead: number; fov: number; seconds: number }

const SHOTS: readonly Shot[] = [
  { distance: 4.6, height: 1.5, orbit: 0, lookAhead: 14, fov: 58, seconds: 9 }, // the follow cam, close behind
  { distance: 9, height: 1.7, orbit: 1.2, lookAhead: 3, fov: 44, seconds: 9 }, // long lens from the side
  { distance: 19, height: 12, orbit: 0.35, lookAhead: 26, fov: 50, seconds: 10 }, // the heli, high behind
  { distance: 6, height: 0.9, orbit: -0.75, lookAhead: 6, fov: 62, seconds: 8 }, // low over the snow, rear quarter
  { distance: 12, height: 4.5, orbit: -1.35, lookAhead: 2, fov: 38, seconds: 9 }, // the other side, the face behind
  { distance: 24, height: 8, orbit: 0.15, lookAhead: 18, fov: 36, seconds: 9 }, // far back: one rider on a big mountain
];
/** Seconds to fly from one shot to the next. */
const FLY = 3.5;

/** Flies the chase camera from shot to shot. Allocates nothing after construction. */
export class DreamCamera {
  private readonly home: Shot = { distance: 0, height: 0, orbit: 0, lookAhead: 0, fov: 0, seconds: 0 };
  private readonly from: Shot = { distance: 0, height: 0, orbit: 0, lookAhead: 0, fov: 0, seconds: 0 };
  private shot = 0;
  private t = 0;
  private live = false;

  begin(cam: FilmCamera): void {
    if (this.live) return;
    this.live = true;
    this.read(cam, this.home);
    this.read(cam, this.from);
    this.shot = 0;
    this.t = 0;
  }

  /** air: the rider is off the snow (a shot never changes in mid-air: the trick keeps its camera). */
  update(dt: number, cam: FilmCamera, air: boolean): void {
    if (!this.live) return;
    this.t += dt;
    let to = SHOTS[this.shot]!;
    if (this.t > to.seconds && !air) {
      this.read(cam, this.from);
      this.shot = (this.shot + 1) % SHOTS.length;
      this.t = 0;
      to = SHOTS[this.shot]!;
    }
    const x = Math.min(1, this.t / FLY), k = x * x * (3 - 2 * x), f = this.from, c = cam.cfg;
    c.distance = f.distance + (to.distance - f.distance) * k;
    c.height = f.height + (to.height - f.height) * k;
    c.lookAhead = f.lookAhead + (to.lookAhead - f.lookAhead) * k;
    c.fov = f.fov + (to.fov - f.fov) * k;
    // A slow drift round the rider keeps a held shot alive.
    cam.orbitBias = f.orbit + (to.orbit - f.orbit) * k + Math.sin(this.t * 0.35) * 0.08 * k;
  }

  /** Back to the camera as it was. */
  end(cam: FilmCamera): void {
    if (!this.live) return;
    this.live = false;
    const h = this.home, c = cam.cfg;
    c.distance = h.distance; c.height = h.height; c.lookAhead = h.lookAhead; c.fov = h.fov;
    cam.orbitBias = 0;
    cam.reset();
  }

  private read(cam: FilmCamera, out: Shot): void {
    const c = cam.cfg;
    out.distance = c.distance; out.height = c.height; out.lookAhead = c.lookAhead; out.fov = c.fov; out.orbit = cam.orbitBias;
  }
}

/**
 * Tell the screensaver about every key, click, mouse move, wheel and touch on the page. The one that
 * ends the film only brings the menu back: neither the press nor the click after it does anything else.
 */
export function watchInput(saver: Screensaver, target: Pick<Window, 'addEventListener'> = window): void {
  let woke = false;
  const hit = (e: Event): void => {
    if (e.type === 'pointerdown') woke = false;
    if (!saver.input()) return;
    e.stopPropagation();
    if (e.type === 'keydown') e.preventDefault();
    else if (e.type !== 'wheel') woke = true;
  };
  const move = (e: Event): void => {
    const m = e as MouseEvent;
    // A page that changes under a still mouse sends moves of nothing: those are not the player.
    if (m.movementX !== 0 || m.movementY !== 0) saver.input();
  };
  const click = (e: Event): void => {
    if (!woke) return;
    woke = false;
    e.stopPropagation();
    e.preventDefault();
  };
  for (const type of ['keydown', 'pointerdown', 'mousedown', 'touchstart', 'wheel'] as const) target.addEventListener(type, hit, { capture: true, passive: type !== 'keydown' });
  target.addEventListener('mousemove', move, { capture: true, passive: true });
  target.addEventListener('click', click, { capture: true });
}

/** The page side of the film: the menu fades away, a small line says how to get it back. */
export class SaverPage {
  private shown = false;

  constructor(text = 'Dream line · press anything for the menu') {
    const hint = document.createElement('div');
    hint.className = 'dreamline-hint';
    hint.textContent = text;
    document.body.appendChild(hint);
  }

  /** Cheap to call every frame. */
  film(on: boolean): void {
    if (on === this.shown) return;
    this.shown = on;
    document.body.classList.toggle('dreamline', on);
  }
}

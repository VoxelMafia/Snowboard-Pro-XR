/**
 * The dream line: left alone at the start, the game rides the mountain by itself, filmed like a
 * snowboard film, until anything is touched. Pure state and timing here (it runs headless in
 * tests); main.ts swaps the rider's input for the scripted rider and back.
 */
export type SaverChange = 'start' | 'stop' | null;

export class Screensaver {
  /** The game is riding by itself. */
  on = false;
  /** Seconds since the dream line began. */
  time = 0;
  /** Seconds since anything was last touched. */
  idle = 0;
  /** The pad button that woke the game is still down: the menu must not take it as a press. */
  padQuiet = false;
  private woken = false;

  /** delay: seconds left alone before the dream line begins; 0 = never. */
  constructor(readonly delay = 25) {}

  /** Left alone long enough for the dream line. */
  get due(): boolean { return this.delay > 0 && this.idle >= this.delay; }

  /** Anything touched: a key, the mouse, the pad, the glass. True when that ended the dream line (the touch does nothing else). */
  input(): boolean {
    this.idle = 0;
    if (!this.on) return false;
    this.woken = true;
    return true;
  }

  /** The pad, once per frame: is anything on it pressed or pushed? */
  pad(busy: boolean): void {
    if (!busy) { this.padQuiet = false; return; }
    if (this.input()) this.padQuiet = true;
  }

  /** Once per frame. ready: the dream line may begin, or go on, now. */
  update(dt: number, ready: boolean): SaverChange {
    this.idle += dt;
    if (this.on) {
      this.time += dt;
      if (!this.woken && ready) return null;
      this.on = this.woken = false;
      this.idle = 0;
      return 'stop';
    }
    this.woken = false;
    if (!ready || !this.due) return null;
    this.on = true;
    this.time = 0;
    return 'start';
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
 * Tell the screensaver about every key, click, mouse move, wheel and touch on the page. The one
 * that ends the dream line wakes the game; a press on a menu button (hidden while the line rides,
 * so the press lands on the canvas) also presses that button, so one click on Play starts the ride.
 */
export function watchInput(saver: Screensaver, target: Pick<Window, 'addEventListener'> = window, buttons = '.menu button'): void {
  let wokeX = 0, wokeY = 0, woke = false;
  const hit = (e: Event): void => {
    if (!saver.input()) return;
    e.stopPropagation();
    if (e.type === 'keydown') e.preventDefault();
    if (e.type === 'keydown' || e.type === 'wheel') return;
    const p = e as Partial<MouseEvent> & Partial<TouchEvent>;
    const t = p.touches?.[0];
    if (t) { wokeX = t.clientX; wokeY = t.clientY; woke = true; } else if (typeof p.clientX === 'number') { wokeX = p.clientX; wokeY = p.clientY ?? 0; woke = true; }
  };
  const move = (e: Event): void => {
    const m = e as MouseEvent;
    // A page that changes under a still mouse sends moves of nothing: those are not the player.
    if (m.movementX !== 0 || m.movementY !== 0) saver.input();
  };
  // The click that follows the waking press: hand it to the menu button under the press, if any.
  const click = (e: Event): void => {
    if (!woke) return;
    woke = false;
    const list = document.querySelectorAll<HTMLElement>(buttons);
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!, r = b.getBoundingClientRect();
      if (r.width > 0 && wokeX >= r.left && wokeX <= r.right && wokeY >= r.top && wokeY <= r.bottom) {
        if (e.target === b) return; // already on the button: let it through
        e.stopPropagation();
        b.click();
        return;
      }
    }
  };
  for (const type of ['keydown', 'mousedown', 'pointerdown', 'touchstart', 'wheel'] as const) target.addEventListener(type, hit, { capture: true, passive: type !== 'keydown' });
  target.addEventListener('mousemove', move, { capture: true, passive: true });
  target.addEventListener('click', click, { capture: true });
}

/** The page side of the dream line: the menu fades away, a small line says how to ride. */
export class SaverPage {
  private readonly hint = document.createElement('div');
  private timer = 0;
  private readonly awake = (): void => document.body.classList.remove('dreamline-wake');

  constructor(text = 'Dream line · touch anything to ride') {
    this.hint.className = 'dreamline-hint';
    this.hint.textContent = text;
    document.body.appendChild(this.hint);
  }

  show(): void {
    clearTimeout(this.timer);
    document.body.classList.remove('dreamline-wake');
    document.body.classList.add('dreamline');
  }

  /** The menu is back at once and takes clicks at once: the tap that woke the game may press Play. */
  hide(): void {
    document.body.classList.remove('dreamline');
    document.body.classList.add('dreamline-wake');
    clearTimeout(this.timer);
    this.timer = setTimeout(this.awake, 400) as unknown as number;
  }
}

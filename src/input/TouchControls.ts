import './touch.css';
import type { SlamMoment } from '../physics/SlamMoment';
import { PAD, setStandInPad, type PadLike } from './GamepadInput';
import type { Doing } from './RideHints';

/**
 * Touch controls for phones and tablets. They are a pad drawn on the glass: two thumb sticks and a
 * few buttons that fill in the very same sticks and buttons an Xbox pad reports, so the phone rides
 * the same mapping, physics, tricks, menu and start as the pad on the desktop (see GamepadInput.ts).
 *
 *   Left half      the left stick, under the thumb wherever it lands: steer; in the air spin and flip
 *   Right half     the right stick: grabs in the air, butters on the snow
 *   JUMP           hold = crouch, let go = jump (A). At the start it drops in; after a fall it gets up
 *   BRAKE          the heel-side speed check (LT)          GRAB   an Indy without the stick (X)
 *   Top right      menu, view, next friend (in a room)     Top left   hold for a new run, the boot: off the board
 *   At the start   GRAB reads HELI: off with the helicopter. In the air with it, left stick flies, right stick turns and
 *                  goes up and down, JUMP jumps off (twice: from any height), SKIP skips the flight
 *   On foot        left stick walks, right stick turns, JUMP throws a snowball
 *
 * A stick is only drawn while a thumb is on it: at rest nothing covers the view but the small buttons.
 *
 * Nothing here allocates while riding: the pad object, its buttons and the styles are made once.
 */

const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
/** A phone or a tablet: a touch screen as the main pointer, not a headset and not a console. */
export function isTouchDevice(): boolean {
  if (typeof navigator === 'undefined' || typeof matchMedia === 'undefined') return false;
  if (/OculusBrowser|Quest|Xbox|PlayStation/i.test(ua)) return false;
  return (navigator.maxTouchPoints ?? 0) > 0 && matchMedia('(pointer: coarse)').matches;
}
/** ?touch=1 shows the controls anywhere, ?touch=0 never. */
export function wantsTouch(params: URLSearchParams): boolean {
  return params.has('touch') ? params.get('touch') !== '0' : isTouchDevice();
}

const TRAVEL = 44; // px from the centre of a stick to its rim
/** A thumb on glass moves less and feels no spring: the stick answers sooner than a real one (the pad's own curve comes on top). */
const SHAPE = 0.62;
/** How far from the middle of the glowing spot a tap still counts, px: a thumb in a hurry. */
const SPOT_REACH = 80;
const HOLD_AGAIN = 0.5; // s the new-run button is held before it counts
interface Key { readonly el: HTMLElement; readonly index: number; readonly reach: number; x: number; y: number; id: number }
interface Stick { readonly ring: HTMLElement; readonly knob: HTMLElement; readonly axis: number; id: number; cx: number; cy: number; x: number; y: number; kx: number; ky: number; homeX: number; homeY: number; drawn: number }
interface TypedMove { readonly x: { value: number }; readonly y: { value: number }; readonly value: unknown }
type StyleMap = { set(name: string, value: unknown): void };

export class TouchControls {
  /** The pad the glass stands in for. */
  readonly pad: PadLike & { readonly axes: Float32Array; readonly buttons: { pressed: boolean; value: number }[] };
  /** The menu button was tapped. */
  onMenu: (() => void) | null = null;
  /** A finger came down anywhere on the controls (up from a fall, wake the sound). */
  onTouch: (() => void) | null = null;
  /** The button moment: a glowing spot at `spotX`, `spotY` on the glass to tap. */
  moment: SlamMoment | null = null;
  spotX = 0;
  spotY = 0;
  private readonly root = document.createElement('div');
  private readonly turn = document.createElement('div');
  private readonly upright = matchMedia('(orientation: portrait)');
  private readonly keys: Key[] = [];
  private readonly sticks: Stick[] = [];
  private readonly friend: HTMLElement;
  private readonly grab: HTMLElement;
  private readonly brake: HTMLElement;
  private readonly jump: HTMLElement;
  private readonly moves: (TypedMove | null)[] = [];
  private againId = -1;
  private againTime = 0;
  private shown = false;
  private inRoom = false;
  /** Buttons let go again on the next frame (a tap must be seen by one frame at least). */
  private tapped = 0;
  private taps = 0;

  constructor() {
    const buttons: { pressed: boolean; value: number }[] = [];
    for (let i = 0; i < 17; i++) buttons.push({ pressed: false, value: 0 });
    const shake = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
    this.pad = {
      axes: new Float32Array(4), buttons, mapping: 'standard', connected: true,
      // A phone's own buzz: a blip for each half spin, a longer one for a warning or a fall; the fine edge grain is too faint for it.
      vibrationActuator: shake ? { playEffect: (_type, p) => { if (p.strongMagnitude >= 0.2) navigator.vibrate(Math.round(12 + 40 * p.strongMagnitude)); else if (p.weakMagnitude >= 0.25) navigator.vibrate(8); return undefined; } } : null,
    };
    const root = this.root;
    root.className = 'touchpad';
    root.hidden = true;
    const add = (cls: string, text = ''): HTMLElement => { const e = document.createElement('div'); e.className = cls; e.textContent = text; root.appendChild(e); return e; };
    for (let i = 0; i < 2; i++) {
      this.sticks.push({ ring: add(i ? 'ring' : 'ring steer'), knob: add(i ? 'knob' : 'knob steer'), axis: i * 2, id: -1, cx: 0, cy: 0, x: 0, y: 0, kx: 0, ky: 0, homeX: 0, homeY: 0, drawn: -1 });
    }
    const key = (cls: string, text: string, index: number, reach: number): HTMLElement => { const el = add(`key ${cls}`, text); this.keys.push({ el, index, reach, x: 0, y: 0, id: -1 }); return el; };
    this.jump = key('jump', 'JUMP', PAD.A, 62);
    this.brake = key('brake', 'BRAKE', PAD.LT, 46);
    this.grab = key('grab', 'GRAB', PAD.X, 46);
    // Super moves: the feet out of the bindings (the pad's LB / RB). They only do anything in the air and on rails, and only light up there.
    key('foot foot-l', 'L FOOT', PAD.LB, 34);
    key('foot foot-r', 'R FOOT', PAD.RB, 34);
    key('small menu-key', '\u2261', -1, 30);
    key('small view-key', '\u25C9', PAD.Y, 30);
    this.friend = key('small friend-key', '\u21E5', PAD.VIEW, 30);
    this.friend.hidden = true;
    key('small again-key', '\u21BA', -2, 30);
    key('small foot-key', '\u{1F97E}', 13, 30); // off the board and on again (the pad's D-pad down)
    const turn = this.turn;
    turn.className = 'turn-phone';
    turn.innerHTML = '<span>\u{1F4F1}</span>Turn your phone sideways to ride<small>Tap to play upright</small>';
    turn.addEventListener('click', () => turn.remove());
    document.documentElement.classList.add('touch');
    document.body.append(root, turn);

    // Moving the sticks without making strings: the typed style values are made once and only their numbers change.
    const css = (globalThis as unknown as { CSS?: { px?: (n: number) => { value: number } } }).CSS;
    const T = globalThis as unknown as { CSSTranslate?: new (x: unknown, y: unknown) => unknown; CSSTransformValue?: new (parts: unknown[]) => unknown };
    for (let i = 0; i < 4; i++) {
      const el = i < 2 ? this.sticks[i]!.ring : this.sticks[i - 2]!.knob;
      if (css?.px && T.CSSTranslate && T.CSSTransformValue && 'attributeStyleMap' in el) {
        const x = css.px(0), y = css.px(0);
        this.moves.push({ x, y, value: new T.CSSTransformValue([new T.CSSTranslate(x, y)]) });
      } else this.moves.push(null);
    }

    root.addEventListener('pointerdown', this.down);
    root.addEventListener('pointermove', this.move);
    root.addEventListener('pointerup', this.up);
    root.addEventListener('pointercancel', this.up);
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('resize', this.measure);
    addEventListener('blur', this.letGo);
    document.addEventListener('visibilitychange', this.letGo);
    setStandInPad(this.pad);
  }

  /** Where the buttons are on the glass (only when the screen changes). */
  private readonly measure = (): void => {
    for (let i = 0; i < this.keys.length; i++) {
      const k = this.keys[i]!, r = k.el.getBoundingClientRect();
      k.x = r.left + r.width / 2;
      k.y = r.top + r.height / 2;
    }
    const w = innerWidth, h = innerHeight;
    this.sticks[0]!.homeX = Math.max(110, w * 0.15); this.sticks[0]!.homeY = h - Math.min(120, h * 0.34);
    this.sticks[1]!.homeX = w - Math.max(250, w * 0.3); this.sticks[1]!.homeY = h - Math.min(190, h * 0.56);
    for (let i = 0; i < 2; i++) this.sticks[i]!.drawn = -1;
  };

  private readonly down = (e: PointerEvent): void => {
    e.preventDefault();
    this.onTouch?.();
    const x = e.clientX, y = e.clientY;
    // The glowing spot of the button moment comes before everything else.
    const m = this.moment;
    if (m?.open && Math.hypot(x - this.spotX, y - this.spotY) < SPOT_REACH) { m.strike(); return; }
    // A button under the finger first (the nearest one within reach), else the stick of that half.
    let best: Key | null = null, bestD = 1e9;
    for (let i = 0; i < this.keys.length; i++) {
      const k = this.keys[i]!;
      if (k.el.hidden) continue;
      const d = Math.hypot(x - k.x, y - k.y) - k.reach;
      if (d < 0 && d < bestD) { best = k; bestD = d; }
    }
    if (best) {
      if (best.id !== -1) return;
      best.id = e.pointerId;
      best.el.classList.add('on');
      if (best.index === -1) this.onMenu?.();
      else if (best.index === -2) { this.againId = e.pointerId; this.againTime = 0; }
      else this.press(best.index, true);
      return;
    }
    const s = this.sticks[x < innerWidth / 2 ? 0 : 1]!;
    if (s.id !== -1) return;
    s.id = e.pointerId;
    s.cx = x; s.cy = y; s.x = s.y = s.kx = s.ky = 0;
    s.drawn = -1;
    try { this.root.setPointerCapture(e.pointerId); } catch { /* the finger is already gone */ }
  };

  private readonly move = (e: PointerEvent): void => {
    for (let i = 0; i < 2; i++) {
      const s = this.sticks[i]!;
      if (s.id !== e.pointerId) continue;
      let dx = e.clientX - s.cx, dy = e.clientY - s.cy;
      const m = Math.hypot(dx, dy);
      if (m > TRAVEL) {
        // Past the rim the stick comes along under the thumb, so it never runs away from it.
        const over = (m - TRAVEL) / m;
        s.cx += dx * over; s.cy += dy * over;
        dx -= dx * over; dy -= dy * over;
      }
      // Shaped along the push, so the direction stays the thumb's.
      const r = Math.min(1, Math.hypot(dx, dy) / TRAVEL), k = r > 1e-3 ? Math.pow(r, SHAPE) / r : 0;
      s.x = (dx / TRAVEL) * k; s.y = (dy / TRAVEL) * k;
      s.kx = dx; s.ky = dy;
      s.drawn = -1;
      return;
    }
  };

  private readonly up = (e: PointerEvent): void => {
    const id = e.pointerId;
    for (let i = 0; i < 2; i++) {
      const s = this.sticks[i]!;
      if (s.id === id) { s.id = -1; s.x = s.y = 0; s.drawn = -1; }
    }
    for (let i = 0; i < this.keys.length; i++) {
      const k = this.keys[i]!;
      if (k.id !== id) continue;
      k.id = -1;
      k.el.classList.remove('on');
      if (k.index === -2) this.againId = -1;
      // A tap shorter than a frame still has to be seen once: it is let go on the next frame instead.
      else if (k.index >= 0) this.tapped |= 1 << k.index;
    }
  };

  private press(index: number, on: boolean): void {
    const b = this.pad.buttons[index]!;
    b.pressed = on;
    b.value = on ? 1 : 0;
    if (on) { this.taps &= ~(1 << index); this.tapped &= ~(1 << index); }
  }

  /** Every finger off (the menu came up, the page lost the screen). */
  private readonly letGo = (): void => {
    for (let i = 0; i < 2; i++) { const s = this.sticks[i]!; s.id = -1; s.x = s.y = 0; s.drawn = -1; }
    for (let i = 0; i < this.keys.length; i++) { const k = this.keys[i]!; if (k.id !== -1) { k.id = -1; k.el.classList.remove('on'); } }
    for (let i = 0; i < this.pad.buttons.length; i++) this.press(i, false);
    this.pad.axes.fill(0);
    this.againId = -1;
    this.tapped = this.taps = 0;
  };

  /** Full screen and sideways, where the phone allows it. Call from a tap (Play). */
  goFull(): void {
    const root = document.documentElement;
    const lock = (): void => { try { void (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape').catch(() => undefined); } catch { /* not on this phone */ } };
    try {
      if (!document.fullscreenElement && root.requestFullscreen) void root.requestFullscreen({ navigationUI: 'hide' }).then(lock, () => undefined);
      else lock();
    } catch { /* an iPhone has no full screen for pages */ }
  }

  /** "Turn your phone" lies over the picture: nothing can be read or steered under it. */
  get covered(): boolean { return this.upright.matches && this.turn.isConnected; }

  private asked: Doing | null = null;

  /** The first ride's hint asks for this: its button (or the left stick, which is unseen until a thumb is on it) lights up. */
  ask(what: Doing | null): void {
    if (what === this.asked) return;
    if (this.asked) this.root.classList.remove(`ask-${this.asked}`);
    if (what) this.root.classList.add(`ask-${what}`);
    this.asked = what;
  }

  private air = false;
  private word = 'GRAB';

  /** What the grab key does here: a grab, taking the helicopter at the start, or skipping the flight. */
  grabIs(word: 'GRAB' | 'HELI' | 'SKIP' | 'SLED' | 'OFF'): void {
    if (word === this.word) return;
    this.word = this.grab.textContent = word;
    this.brake.textContent = word === 'SKIP' ? 'DOWN' : 'BRAKE';
    this.jump.textContent = word === 'OFF' ? 'GAS' : 'JUMP';
  }

  /** Once per rendered frame. `show` false hides the controls (menu up, headset on) and lets every finger go; `air`: the rider is in the air or on a rail (the foot keys light up). */
  frame(dt: number, show: boolean, inRoom: boolean, air = false): void {
    if (show !== this.shown) {
      this.shown = show;
      this.root.hidden = !show;
      if (show) this.measure(); else this.letGo();
    }
    if (!show) return;
    if (air !== this.air) { this.air = air; this.root.classList.toggle('air', air); }
    if (inRoom !== this.inRoom) { this.inRoom = inRoom; this.friend.hidden = !inRoom; this.measure(); }
    // Taps let go since the last frame: seen pressed for this one frame, released on the next.
    const b = this.pad.buttons;
    for (let i = 0; i < b.length; i++) {
      const bit = 1 << i;
      if (this.taps & bit) { this.taps &= ~bit; if (b[i]!.pressed) { b[i]!.pressed = false; b[i]!.value = 0; } }
      if (this.tapped & bit) { this.tapped &= ~bit; this.taps |= bit; }
    }
    // A new run takes a held button: a stray thumb must not end a good run.
    let again = false;
    if (this.againId !== -1) { this.againTime += dt; again = this.againTime >= HOLD_AGAIN; }
    b[PAD.MENU]!.pressed = again;
    b[PAD.MENU]!.value = again ? 1 : 0;

    const axes = this.pad.axes;
    for (let i = 0; i < 2; i++) {
      const s = this.sticks[i]!;
      axes[s.axis] = s.x; axes[s.axis + 1] = s.y;
      if (s.drawn === 1) continue;
      s.drawn = 1;
      const held = s.id !== -1, cx = held ? s.cx : s.homeX, cy = held ? s.cy : s.homeY;
      this.place(s.ring, this.moves[i]!, cx, cy);
      this.place(s.knob, this.moves[i + 2]!, cx + (held ? s.kx : 0), cy + (held ? s.ky : 0));
      s.ring.classList.toggle('on', held);
      s.knob.classList.toggle('on', held);
    }
  }

  private place(el: HTMLElement, m: TypedMove | null, x: number, y: number): void {
    if (m) { m.x.value = x; m.y.value = y; (el as unknown as { attributeStyleMap: StyleMap }).attributeStyleMap.set('transform', m.value); }
    else el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
  }
}

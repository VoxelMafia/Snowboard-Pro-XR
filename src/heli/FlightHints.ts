import type { FlightInput } from './FlightInput';

const FLAT = {
  keys: { fly: 'W A S D fly   ·   Arrows turn, up and down   ·   Space go down and jump   ·   Space twice: jump from here   ·   H skip', jump: 'Space', twice: 'Space twice:', heli: 'H' },
  pad: { fly: 'Left stick fly   ·   Right stick turn, up and down   ·   A go down and jump   ·   A twice: jump from here   ·   X skip', jump: 'A', twice: 'A twice:', heli: 'X' },
  touch: { fly: 'Left thumb fly   ·   Right thumb turn, up and down   ·   JUMP to go down and jump, twice to jump from here', jump: 'JUMP', twice: 'JUMP twice:', heli: 'HELI' },
} as const;

/** One quiet line low on the screen: how to fly, for the first seconds; then only how far it still is. */
export class FlightHints {
  private readonly el = document.createElement('div');
  private shown = '';

  constructor(private readonly touch: boolean) {
    Object.assign(this.el.style, {
      position: 'fixed', left: '50%', bottom: 'calc(5vh + env(safe-area-inset-bottom))', transform: 'translateX(-50%)', maxWidth: touch ? '42vw' : '92vw', zIndex: '12', pointerEvents: 'none',
      color: '#fff', font: '600 16px system-ui, sans-serif', textAlign: 'center', whiteSpace: 'pre-wrap', textShadow: '0 1px 3px rgba(8,20,40,0.9), 0 0 14px rgba(8,20,40,0.7)',
      opacity: '0', transition: 'opacity 0.5s',
    });
    document.body.appendChild(this.el);
  }

  /** What the keys are called on what the player holds. */
  keys(device: FlightInput['device']): (typeof FLAT)[keyof typeof FLAT] { return this.touch ? FLAT.touch : device === 'pad' ? FLAT.pad : FLAT.keys; }

  /** '' hides it. */
  show(text: string): void {
    if (text === this.shown) return;
    this.shown = text;
    if (text) this.el.textContent = text;
    this.el.style.opacity = text ? '1' : '0';
  }
}

const STICKS = { title: 'You fly', body: 'Left stick: fly, it follows your eyes.\nRight stick: turn, up and down.\nB: go down and jump.   Y: skip the flight.\nB twice: jump from any height.\nA or X: stop everything.' };
const BARE = { title: 'You fly', body: 'It goes where you look.\nLook up or down to climb or sink,\nright down at the snow to stop.\nRaise one hand to go down and jump,\ntwice to jump from any height.' };
/** The same for the headset's floating panel. */
export function headsetHint(device: FlightInput['device']): { title: string; body: string } { return device === 'barehands' ? BARE : STICKS; }

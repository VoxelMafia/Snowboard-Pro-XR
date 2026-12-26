import type { SledInput } from './SledInput';

const FLAT = {
  keys: { drive: 'W gas   ·   S brake, back up   ·   A D or the mouse steer\nH get off', take: 'H' },
  pad: { drive: 'RT gas   ·   LT brake, back up   ·   Left stick steer\nX get off', take: 'X' },
  touch: { drive: 'GAS and BRAKE   ·   Left thumb steers\nOFF get off', take: 'SLED' },
} as const;
const STICKS = { title: 'Snowmobile', body: 'Right trigger: gas.  Left trigger: brake.\nIt goes where you look,\nthe left stick steers too.\nClick the left stick to get off.' };
const BARE = { title: 'Snowmobile', body: 'It drives where you look.\nLook down at the snow to stop.\nBoth hands down at your boots: get off.' };
const TAKE = { title: 'Snowmobile', body: 'Click the left stick to take it.' }, TAKE_BARE = { title: 'Snowmobile', body: 'Both hands down at your boots: take it.' };

/** One quiet line low on the screen, or the headset's panel: how to take it, and how to drive it for the first seconds. */
export class SledHints {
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

  words(device: SledInput['device']): (typeof FLAT)[keyof typeof FLAT] { return this.touch ? FLAT.touch : device === 'pad' ? FLAT.pad : FLAT.keys; }
  panel(device: SledInput['device'], driving: boolean): { title: string; body: string } { return device === 'barehands' ? (driving ? BARE : TAKE_BARE) : driving ? STICKS : TAKE; }

  /** '' hides it. */
  show(text: string): void {
    if (text === this.shown) return;
    this.shown = text;
    if (text) this.el.textContent = text;
    this.el.style.opacity = text ? '1' : '0';
  }
}

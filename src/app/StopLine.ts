import { DARE, type Dares } from './Dares';
import { passOn } from './PassOn';

/** Standing still this long is a stop, seconds. */
const STOPPED = 0.8;
/** By then the last tricks are banked: what the ride is worth is written once more, seconds. */
const BANKED = 4;

/**
 * Stopped on the snow (or back at the start after it): one quiet line with what the ride just ridden is worth, and the way to
 * send it to a friend. L on the keyboard, a button under the thumb on glass. Gone as soon as the board moves.
 */
export class StopLine {
  private readonly line = document.createElement('p');
  private readonly button = document.createElement('button');
  private readonly words = document.createElement('span');
  private stood = 0;
  private on = false;
  private said = 0;

  /** `keep`: the ride so far is kept now. */
  constructor(private readonly dares: Dares, private readonly keep: () => void, private readonly touch: boolean) {
    this.line.className = 'ride-hint stop-line';
    const key = document.createElement('kbd');
    key.textContent = 'L';
    this.line.append(this.words, key, ` ${DARE}`);
    this.button.type = 'button';
    this.button.className = 'result-dare';
    this.button.onclick = () => void this.send();
    document.body.append(this.line, this.button);
    addEventListener('keydown', (e) => { if (e.code === 'KeyL' && !e.repeat && this.on) void this.send(); });
  }

  /** Once a picture. `still`: the rider stands on the snow, and nothing else is to be said there. */
  update(dt: number, still: boolean): void {
    if (!still) { this.stood = 0; if (this.on) this.show(false); return; }
    const was = this.stood;
    this.stood += dt;
    if ((was < STOPPED && this.stood >= STOPPED) || (was < BANKED && this.stood >= BANKED)) { this.keep(); this.show(this.dares.fresh); }
    if (this.said > 0 && (this.said -= dt) <= 0) this.worth();
  }

  private show(on: boolean): void {
    this.on = on;
    if (on && this.said <= 0) this.worth();
    if (!on) this.said = 0;
    this.line.classList.toggle('on', on && !this.touch);
    this.button.classList.toggle('on', on);
  }

  private worth(): void { const own = this.dares.own; if (own) this.write(`${own.title}   `, `${DARE}: ${own.title}`); }

  private write(line: string, button: string): void {
    this.words.textContent = line;
    this.button.textContent = button;
  }

  private async send(): Promise<void> {
    const link = this.dares.last(), said = link && await passOn(link.url, link.text);
    if (!said || !this.on) return;
    this.write(`${said}   `, said);
    this.said = 2.5;
  }
}

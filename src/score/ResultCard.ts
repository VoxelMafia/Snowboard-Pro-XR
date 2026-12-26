import './result.css';

export interface Result {
  /** Big, in the medal's colour: the medal won, or how the run ended. */
  readonly title: string;
  /** Small, over it: the track's name. */
  readonly over?: string;
  readonly medal?: 0 | 1 | 2 | 3;
  /** The run's time or points, and what else it brought. */
  readonly main?: string;
  readonly stats: string;
  /** What bronze, silver and gold take. */
  readonly goals?: readonly string[];
  /** A line for each place, "1. Alba  0:58.4", the rider's own ending in "<". */
  readonly board: string;
  readonly note: string;
  /** What the button says that dares a friend to beat this ('' or absent: none). */
  readonly dare?: string;
}

const el = (tag: string, className = '', text = ''): HTMLElement => { const e = document.createElement(tag); e.className = className; e.textContent = text; return e; };

/** The end of a run: beside the rider, never over them. */
export class ResultCard {
  /** Pass the run on. Returns what to say about it. */
  onDare: (() => Promise<string>) | null = null;
  private readonly root = el('section', 'result');
  /** For a finger (the mouse is caught while riding: L does it there). Not on the card, which lies under the touch controls. */
  private readonly send = el('button', 'result-dare') as HTMLButtonElement;
  private readonly told = el('span');
  private dare = '';

  constructor() {
    this.root.setAttribute('role', 'status');
    document.body.append(this.root, this.send);
    this.send.type = 'button';
    this.send.onclick = () => void this.pass();
    addEventListener('keydown', (e) => { if (e.code === 'KeyL' && !e.repeat) void this.pass(); });
  }

  private async pass(): Promise<void> {
    if (!this.dare || !this.onDare) return;
    const said = await this.onDare();
    if (said && this.dare) this.send.textContent = this.told.textContent = said;
  }

  show(r: Result): void {
    this.dare = r.dare ?? '';
    this.send.textContent = this.dare;
    this.told.textContent = `L: ${this.dare}`;
    this.send.classList.toggle('on', this.dare !== '');
    const best = r.medal ?? 0;
    this.root.dataset.medal = String(best);
    const goals = el('ol', 'goals'), board = el('ol', 'board'), note = el('p', 'note', r.note);
    r.goals?.forEach((g, i) => { const li = el('li', i < best ? 'won' : '', g); li.dataset.medal = String(i + 1); goals.append(li); });
    for (const line of r.board.split('\n').filter(Boolean)) {
      const own = line.endsWith('<'), at = /^(\d+)\.\s+(.*?)\s{2,}(.*?)\s*<?$/.exec(line);
      const li = el('li', own ? 'me' : '');
      if (at) li.append(el('i', '', at[1]), el('span', '', at[2]), el('b', '', at[3])); else { li.className = 'line'; li.textContent = line; }
      board.append(li);
    }
    this.root.replaceChildren(
      ...[r.over && el('p', 'over', r.over), el('h2', '', r.title), r.main && el('p', 'main', r.main), r.stats && el('p', 'stats', r.stats), r.goals && goals, r.board && board, r.note && note].filter((e) => e instanceof HTMLElement),
      this.hint());
    this.root.classList.add('on');
  }

  private hint(): HTMLElement {
    const touch = document.querySelector('.touchpad') !== null, p = el('p', 'hint', touch ? 'Hold \u21BA to drop in again' : 'R or Enter to drop in again');
    if (this.dare && !touch) p.append('  \u00B7  ', this.told);
    return p;
  }

  hide(): void { this.dare = ''; this.root.classList.remove('on'); this.send.classList.remove('on'); }
}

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
}

const el = (tag: string, className = '', text = ''): HTMLElement => { const e = document.createElement(tag); e.className = className; e.textContent = text; return e; };

/** The end of a run: beside the rider, never over them. */
export class ResultCard {
  private readonly root = el('section', 'result');

  constructor() { this.root.setAttribute('role', 'status'); document.body.appendChild(this.root); }

  show(r: Result): void {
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
      el('p', 'hint', document.querySelector('.touchpad') ? 'Hold \u21BA to drop in again' : 'R or Enter to drop in again'));
    this.root.classList.add('on');
  }

  hide(): void { this.root.classList.remove('on'); }
}

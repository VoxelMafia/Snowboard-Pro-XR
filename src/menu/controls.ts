export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

/**
 * A choice out of a few, as one button: a press takes the next, its left arrow the one before.
 * Left / right on a pad or keyboard do the same (nudge). One look and one feel on every device,
 * where a browser's own drop-down can't be opened from a pad.
 */
export class Choice {
  readonly root: HTMLButtonElement;
  private readonly value = el('span', { className: 'value' });

  /** step: so many choices on (1) or back (-1). */
  constructor(private readonly label: string, step: (by: number) => void) {
    const prev = el('i', { className: 'prev' });
    this.root = el('button', { type: 'button', className: 'choice' }, el('span', { className: 'label', textContent: label }), prev, this.value, el('i', { className: 'next' }));
    this.root.onclick = (e) => step(e.target === prev ? -1 : 1);
    this.root.addEventListener('nudge', (e) => step((e as CustomEvent<number>).detail));
  }

  show(text: string, locked = false): void {
    if (this.value.textContent !== text) this.value.textContent = text;
    this.root.disabled = locked;
    this.root.setAttribute('aria-label', `${this.label}: ${text}`);
  }
}

/** Left / right on a control that holds a value. False when this one doesn't: then the press moves on. */
export function nudge(at: Element | null, by: number): boolean {
  if (at instanceof HTMLButtonElement && at.classList.contains('choice')) at.dispatchEvent(new CustomEvent('nudge', { detail: by }));
  else if (at instanceof HTMLInputElement && at.type === 'range') {
    if (by > 0) at.stepUp(2); else at.stepDown(2);
    at.dispatchEvent(new Event('input'));
  } else return false;
  return true;
}

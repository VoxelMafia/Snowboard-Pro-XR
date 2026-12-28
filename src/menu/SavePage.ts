import { count, told, type Offer, type SaveDesk } from '../app/SaveDesk';
import { LARGEST } from '../progress/SaveFile';
import type { Refused } from '../progress/SaveCode';
import { copyByHand } from '../app/PassOn';
import { el } from './controls';

const WRONG: Record<Refused, string> = {
  none: 'There is no save in that. A code starts with SPXR1.',
  cut: 'The end of the code is missing. Copy all of it, up to the full stop.',
  broken: 'This save got damaged on the way. Copy it again, or use the file.',
  newer: 'This save comes from a newer version of the game. Reload the page, then try again.',
};
const FULL = 'There is no room left in this browser. Reset the ghosts in Settings, then try again. Nothing was changed.';
const HOLDS = 'The code holds medals, level and best results. The file holds your ghosts too.';

/** The sheet in Settings that carries a rider's progress to another device: a code or a file out, a code or a file in. */
export class SavePage {
  readonly root = el('div', { className: 'stack save', hidden: true });
  private readonly mine = el('p');
  private readonly field = el('input', { type: 'text', placeholder: 'Paste a save code', autocomplete: 'off', spellcheck: false });
  private readonly picker = el('input', { type: 'file', accept: '.json,.txt,application/json,text/plain', hidden: true });
  private readonly says = el('p');
  private readonly add: HTMLButtonElement;
  private readonly not: HTMLButtonElement;
  private readonly undo: HTMLButtonElement;
  private offer: Offer | null = null;

  /** `changed`: progress was loaded or taken back (`name`: the save's rider). */
  constructor(private readonly desk: SaveDesk, private readonly changed: (name: string) => void) {
    const button = (textContent: string, onclick: () => void, className = ''): HTMLButtonElement => el('button', { type: 'button', textContent, onclick, className });
    const copy = button('Copy save code', () => void this.copy(copy), 'main');
    const share = button('Send code', () => { navigator.share({ title: 'My Snowboard Pro XR save', text: desk.code() }).catch(() => undefined); }); // closed again
    share.hidden = !('share' in navigator);
    this.add = button('Add to this device', () => this.load(), 'main');
    this.not = button('Not now', () => { this.clear(); this.says.textContent = HOLDS; this.field.focus({ preventScroll: true }); });
    this.undo = button('Take it back', () => { desk.takeBack(); this.clear(); this.changed(''); this.say('Taken back. Everything is as it was.'); });
    this.says.setAttribute('role', 'status');
    this.field.setAttribute('aria-label', 'Save code');
    this.field.oninput = () => { if (this.field.value.trim()) this.look(desk.look(this.field.value)); else { this.clear(); this.says.textContent = HOLDS; } };
    this.picker.onchange = () => void this.open();
    this.root.append(el('h2', { textContent: 'Save code' }), this.mine, el('div', { className: 'row' }, copy, share, button('Save as file', () => this.download())),
      el('div', { className: 'row take' }, this.field, button('Open a file', () => this.picker.click()), this.picker),
      this.says, el('div', { className: 'row' }, this.add, this.not, this.undo));
  }

  show(): void {
    this.root.hidden = false;
    this.clear();
    this.says.textContent = HOLDS;
  }

  /** Back to the settings. False: it was not open. */
  close(): boolean {
    if (this.root.hidden) return false;
    this.root.hidden = true;
    this.clear();
    return true;
  }

  private clear(): void {
    this.offer = null;
    this.field.value = this.picker.value = '';
    this.mine.textContent = `On this device: ${told(this.desk.mine)}.`;
    this.buttons();
  }
  private buttons(): void {
    this.add.hidden = this.not.hidden = !this.offer;
    this.undo.hidden = !!this.offer || !this.desk.canUndo;
  }
  private say(text: string): void { this.says.textContent = text; this.buttons(); }

  private look(got: Offer | Refused): void {
    this.offer = null;
    if (typeof got === 'string') { this.say(WRONG[got]); return; }
    const { save } = got.file, whose = save ? `${save.name || 'A rider'}: ${told(save)}` : 'Ghosts';
    if (got.changes.size === 0) { this.say(`${whose}. All of it is on this device already.`); return; }
    this.offer = got;
    this.say(`${whose}${got.ghosts > 0 ? `, ${count(got.ghosts, 'new ghost')}` : ''}. The better result stays on every track, so nothing you have gets lost.`);
  }

  private load(): void {
    const { offer } = this;
    if (!offer) return;
    const done = this.desk.load(offer);
    this.clear();
    if (done) this.changed(offer.file.save?.name ?? '');
    this.say(done ? 'Added. Not yours after all? You can take it back until you ride on.' : FULL);
    if (done) this.undo.focus({ preventScroll: true });
  }

  private async open(): Promise<void> {
    const f = this.picker.files?.[0];
    if (!f) return;
    if (f.size > LARGEST * 3) { this.look('none'); return; }
    try { this.look(this.desk.look(await f.text(), true)); } catch { this.look('broken'); }
  }

  private async copy(b: HTMLButtonElement): Promise<void> {
    const code = this.desk.code();
    try { await navigator.clipboard.writeText(code); } catch { if (!copyByHand('Copy this code', code)) return; }
    b.textContent = 'Code copied';
    setTimeout(() => { b.textContent = 'Copy save code'; }, 2000);
  }

  private download(): void {
    const url = URL.createObjectURL(new Blob([this.desk.file()], { type: 'application/json' }));
    el('a', { href: url, download: `snowboard-save-${new Date().toISOString().slice(0, 10)}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    this.say('Saved to Downloads.');
  }
}

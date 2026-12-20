/**
 * The flat-screen crosshair on foot, with hit markers: a white X on a hit, a big red one and
 * "BONK!" on a headshot, a word when somebody goes down. Plain DOM, built once.
 */
export class Crosshair {
  private readonly root = document.createElement('div');
  private readonly marker = document.createElement('div');
  private readonly word = document.createElement('div');
  private shown = false;
  private timer = 0;

  constructor() {
    Object.assign(this.root.style, { position: 'fixed', left: '50%', top: '50%', width: '0', height: '0', zIndex: '15', pointerEvents: 'none', display: 'none' });
    const dot = document.createElement('div');
    Object.assign(dot.style, { position: 'absolute', left: '-14px', top: '-14px', width: '24px', height: '24px', border: '2px solid rgba(255,255,255,0.9)', borderRadius: '50%', boxShadow: '0 0 4px rgba(0,0,0,0.6)' });
    const pip = document.createElement('div');
    Object.assign(pip.style, { position: 'absolute', left: '-2px', top: '-2px', width: '4px', height: '4px', background: '#fff', borderRadius: '50%', boxShadow: '0 0 3px #000' });
    Object.assign(this.marker.style, { position: 'absolute', left: '-22px', top: '-22px', width: '44px', height: '44px', opacity: '0', transition: 'opacity 0.25s, transform 0.25s' });
    for (const turn of [45, -45]) {
      const bar = document.createElement('div');
      Object.assign(bar.style, { position: 'absolute', left: '20px', top: '0', width: '4px', height: '44px', background: 'currentColor', transform: `rotate(${turn}deg)`, boxShadow: '0 0 4px rgba(0,0,0,0.7)', borderRadius: '2px' });
      this.marker.appendChild(bar);
    }
    Object.assign(this.word.style, { position: 'absolute', left: '-200px', top: '-90px', width: '400px', textAlign: 'center', font: '900 42px system-ui, sans-serif', color: '#fff', textShadow: '0 3px 0 #000, 0 0 12px rgba(0,0,0,0.6)', opacity: '0', transition: 'opacity 0.3s, transform 0.3s', letterSpacing: '1px' });
    this.root.append(dot, pip, this.marker, this.word);
    document.body.appendChild(this.root);
  }

  show(on: boolean): void {
    if (on === this.shown) return;
    this.shown = on;
    this.root.style.display = on ? 'block' : 'none';
  }

  /** A hit landed: 'hit' a plain one, 'down' the knock-down, 'head' a headshot. `name` = who. */
  flash(how: 'head' | 'down' | 'hit', name: string): void {
    const m = this.marker.style, w = this.word.style;
    m.color = how === 'head' ? '#ff3b3b' : how === 'down' ? '#ffd23b' : '#ffffff';
    m.transition = 'none'; w.transition = 'none';
    m.opacity = '1'; m.transform = `scale(${how === 'hit' ? 1 : 1.5})`;
    this.word.textContent = how === 'head' ? 'BONK! HEADSHOT' : how === 'down' ? `${name} DOWN!` : '';
    w.color = how === 'head' ? '#ff5a5a' : '#ffe14a';
    w.opacity = how === 'hit' ? '0' : '1'; w.transform = 'scale(1.35) rotate(-4deg)';
    void this.marker.offsetWidth;
    m.transition = 'opacity 0.35s, transform 0.35s'; w.transition = 'opacity 0.5s 0.5s, transform 0.25s';
    m.opacity = '0'; m.transform = 'scale(0.8)';
    w.transform = 'scale(1) rotate(-4deg)';
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { w.opacity = '0'; }, 400);
  }
}

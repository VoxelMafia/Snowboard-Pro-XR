/**
 * Desktop page overlays for the dream: a soft glowing vignette while dreaming, the whiteout that
 * carries the rider to the summit, and one quiet line of text. (In the headset the comfort fade
 * does the hand-off instead; page elements are not visible there.)
 */
export class DreamVeil {
  private readonly glow = document.createElement('div');
  private readonly white = document.createElement('div');
  private readonly text = document.createElement('div');
  private glowNow = 0;
  private last = performance.now();
  private hintUntil = 0;

  constructor() {
    const base = { position: 'fixed', inset: '0', pointerEvents: 'none', opacity: '0' };
    Object.assign(this.glow.style, base, {
      background: 'radial-gradient(ellipse at 50% 55%, rgba(255,244,224,0) 42%, rgba(255,240,214,0.42) 78%, rgba(255,246,232,0.9) 100%)',
    });
    Object.assign(this.white.style, base, { background: '#fffaf2' });
    Object.assign(this.text.style, base, {
      inset: 'auto 0 6vh 0', textAlign: 'center', color: '#fff', font: '500 15px system-ui, sans-serif',
      textShadow: '0 1px 8px rgba(10,30,60,0.6)', transition: 'opacity 0.8s ease',
    });
    document.body.append(this.glow, this.white, this.text);
  }

  /** Show a line for a few seconds ('' clears it at once). */
  hint(text: string): void {
    this.text.textContent = text;
    this.text.style.opacity = text ? '0.8' : '0';
    this.hintUntil = text ? performance.now() + 5000 : 0;
  }

  /** @param veil whiteout 0..1  @param dreaming the dream vignette is up */
  update(veil: number, dreaming: boolean): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.glowNow += ((dreaming ? 1 : 0) - this.glowNow) * Math.min(1, dt * 2);
    this.glow.style.opacity = this.glowNow < 0.004 ? '0' : this.glowNow.toFixed(3);
    // Ease the white so it blooms in and clears gently.
    const w = veil * veil * (3 - 2 * veil);
    this.white.style.opacity = w < 0.004 ? '0' : w.toFixed(3);
    if (this.hintUntil && now > this.hintUntil) { this.text.style.opacity = '0'; this.hintUntil = 0; }
  }
}

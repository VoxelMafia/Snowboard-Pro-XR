/**
 * The helicopter you hear: a thump for every blade that passes (three blades, some 20 a second), the
 * air it beats, and the turbine's whine on top. One loop made on the spot, no file to load; it gets
 * louder and brighter the nearer the machine is, and slower with the rotor.
 */
export class RotorSound {
  private ctx: AudioContext | null = null;
  private src: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  private tone: BiquadFilterNode | null = null;

  /** Once a frame. `near` 0..1 how loud, `power` the rotor's speed. `out`: where the game's own sound goes, or null before it plays. */
  update(near: number, power: number, out: { ctx: AudioContext; node: AudioNode } | null): void {
    if (!out) return;
    const on = near > 0.004 && power > 0.02;
    if (!this.src) {
      if (!on || out.ctx.state !== 'running') return;
      this.start(out);
    }
    const t = this.ctx!.currentTime;
    this.gain!.gain.setTargetAtTime(on ? near * Math.min(1, power * 1.3) * 0.5 : 0, t, 0.08);
    this.src!.playbackRate.setTargetAtTime(0.25 + 0.75 * power, t, 0.08);
    this.tone!.frequency.setTargetAtTime(350 + 3600 * near, t, 0.1);
    if (!on && this.gain!.gain.value < 0.001) { this.src!.stop(); this.src = null; }
  }

  private start(out: { ctx: AudioContext; node: AudioNode }): void {
    const ctx = (this.ctx = out.ctx), rate = ctx.sampleRate, n = rate, buf = ctx.createBuffer(1, n, rate), d = buf.getChannelData(0);
    const BEATS = 20;
    let low = 0, mid = 0;
    for (let i = 0; i < n; i++) {
      const t = i / rate, beat = (t * BEATS) % 1, noise = Math.random() * 2 - 1;
      low += (noise - low) * 0.035;
      mid += (noise - mid) * 0.22;
      const slap = Math.exp(-beat * 7), thump = Math.sin(2 * Math.PI * 58 * (beat / BEATS)) * Math.exp(-beat * 4.5);
      // (whole numbers of waves in the loop, so it has no seam)
      const whine = Math.sin(2 * Math.PI * 1240 * t) * 0.012 + Math.sin(2 * Math.PI * 2480 * t) * 0.006;
      const seam = Math.min(1, i / 400, (n - i) / 400);
      d[i] = (thump * 0.75 + low * (1.2 + 2.6 * slap) + mid * (0.1 + 0.34 * slap)) * (0.6 + 0.4 * seam) + whine;
    }
    this.gain = ctx.createGain(); this.gain.gain.value = 0;
    this.tone = ctx.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.frequency.value = 900;
    this.src = ctx.createBufferSource();
    this.src.buffer = buf; this.src.loop = true;
    this.src.connect(this.tone).connect(this.gain).connect(out.node);
    this.src.start();
  }
}

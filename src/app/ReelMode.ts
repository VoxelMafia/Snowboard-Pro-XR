import type * as THREE from 'three';
import type { Competition } from '../score/Competition';
import { HYPE_LEVELS, Hype } from '../score/Hype';
import type { TrickTracker } from '../training/TrickTracker';
import '../score/score.css';
import './reel.css';

/**
 * Hype-reel mode (key H): the live game framed as a 9:16 phone reel for Instagram-style clips.
 *
 *   H once  : "phone" look, the reel as a viewer sees it, with a generic reel app frame around it
 *   H again : "clean" look, the same 9:16 shot with only the hook, trick callouts, hype meter and
 *             CTA, kept inside the reel safe zones, for recording and posting
 *   H again : off
 *
 * The canvas itself is resized to 9:16, so the camera really frames a vertical shot (nothing is
 * cropped away from a wide one). Every take (TAKE s, looped) opens with a big hook in the first
 * seconds and ends on the game's name and a call to action; the progress bar runs over the take.
 *
 * Safe zones (see knowledge-hype-reels): the top ~14% and the bottom ~35% belong to the app's own
 * header, caption and buttons, the right ~21% to its button rail. Key text stays in the band
 * between, left of the rail. Zero allocation per frame: strings are built when something happens.
 */
export type ReelLook = 0 | 1 | 2;
const LOOK_NAME = ['off', 'phone', 'clean'] as const;

/** Seconds of one take; the hook is on for HOOK s at the start, the call to action for CTA s at the end. */
const TAKE = 24, HOOK = 3.4, CTA = 4;
/** The hype meter, in parts of the frame (the flames are drawn from the same numbers). */
const METER = { left: 0.055, top: 0.4, width: 0.045, height: 0.24 };

const HOOKS = [
  'POV: you drop the *steepest* line on the mountain',
  'Wait for the *landing*…',
  'This is a *browser* game?!',
  'No lift ticket. No queue. Just *send it*',
  'Rate this line *1–10*',
  'He said I couldn\'t *clear* it',
];

const ICON = {
  heart: '<svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.5 1.2 5.3 3.2 1.8-2 3.2-3.2 5.3-3.2 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z"/></svg>',
  talk: '<svg viewBox="0 0 24 24"><path d="M12 3.5c5 0 9 3.5 9 8s-4 8-9 8c-1.2 0-2.4-.2-3.5-.6L3.5 20.5l1.4-4.2C3.7 15 3 13.3 3 11.5c0-4.5 4-8 9-8z"/></svg>',
  send: '<svg viewBox="0 0 24 24"><path d="M21.5 3 2.5 10.6l7.2 2.6L19 6.2l-7.4 8.6.2 6.7z"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M4 7.5h3.2L9 5h6l1.8 2.5H20a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.6"/></svg>',
};

const div = (cls: string, parent: HTMLElement, text = ''): HTMLDivElement => {
  const e = document.createElement('div');
  e.className = cls;
  if (text) e.textContent = text;
  parent.appendChild(e);
  return e;
};
const compact = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}K` : Math.round(n).toLocaleString('en-US'));

/** Precomputed transform strings, so the meter and the progress bar move without building strings. */
const STEPS = 200;
const SCALE_Y = Array.from({ length: STEPS + 1 }, (_, i) => `scaleY(${i / STEPS})`);
const SCALE_X = Array.from({ length: STEPS + 1 }, (_, i) => `scaleX(${i / STEPS})`);

// --- Flames: a pool of glowing particles in typed arrays, drawn with pre-rendered sprites ----------
const MAX = 420;
const FLAME_STOPS: [string, string][] = [
  ['rgba(255,250,215,1)', 'rgba(255,190,60,0)'],
  ['rgba(255,196,64,1)', 'rgba(255,90,10,0)'],
  ['rgba(255,104,24,0.95)', 'rgba(200,20,0,0)'],
  ['rgba(190,30,10,0.7)', 'rgba(60,0,0,0)'],
];
function sprite(inner: string, outer: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, inner);
  r.addColorStop(0.35, inner);
  r.addColorStop(1, outer);
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return c;
}

class Flames {
  readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private readonly sprites = FLAME_STOPS.map(([a, b]) => sprite(a, b));
  private readonly x = new Float32Array(MAX); private readonly y = new Float32Array(MAX);
  private readonly vx = new Float32Array(MAX); private readonly vy = new Float32Array(MAX);
  private readonly life = new Float32Array(MAX); private readonly span = new Float32Array(MAX);
  private readonly size = new Float32Array(MAX); private readonly seed = new Float32Array(MAX);
  private next = 0;
  private alive = 0;
  private w = 1; private h = 1;
  private debtMeter = 0; private debtEdge = 0;
  private clock = 0;

  constructor() {
    this.canvas.className = 'reel-fire';
    this.g = this.canvas.getContext('2d')!;
  }

  resize(w: number, h: number): void {
    this.w = w; this.h = h;
    this.canvas.width = w; this.canvas.height = h;
    this.life.fill(0);
    this.alive = 0;
  }

  private spawn(x: number, y: number, spread: number, rise: number, size: number, span: number): void {
    const i = this.next;
    this.next = (i + 1) % MAX;
    this.x[i] = x + (Math.random() - 0.5) * spread;
    this.y[i] = y;
    this.vx[i] = (Math.random() - 0.5) * rise * 0.25;
    this.vy[i] = rise * (0.7 + Math.random() * 0.6);
    this.span[i] = this.life[i] = span * (0.7 + Math.random() * 0.6);
    this.size[i] = size * (0.7 + Math.random() * 0.6);
    this.seed[i] = Math.random() * 6.28;
  }

  /** `hype` 0..1 feeds the meter's own flame; `fire` lights the bottom edge of the frame too. */
  update(dt: number, hype: number, fire: boolean): void {
    const w = this.w, h = this.h;
    this.clock += dt;
    // From the top of the meter's fill: a lick at "hyped", a torch on fire.
    const mx = (METER.left + METER.width / 2) * w, mw = METER.width * w;
    const my = (METER.top + METER.height * (1 - hype)) * h;
    this.debtMeter += dt * (hype > 0.25 ? hype * hype * (fire ? 160 : 70) : 0);
    for (; this.debtMeter >= 1; this.debtMeter--) this.spawn(mx, my, mw * 0.9, h * (fire ? 0.16 : 0.1), mw * (fire ? 1.5 : 1.1), fire ? 0.75 : 0.5);
    this.debtEdge += dt * (fire ? 240 : 0);
    for (; this.debtEdge >= 1; this.debtEdge--) this.spawn(Math.random() * w, h + w * 0.02, w * 0.05, h * 0.13, w * 0.12, 0.85);

    if (this.alive === 0 && this.debtMeter === 0 && this.debtEdge === 0 && hype <= 0.25 && !fire) return;
    const g = this.g;
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    let alive = 0;
    const t = this.clock;
    for (let i = 0; i < MAX; i++) {
      let l = this.life[i]!;
      if (l <= 0) continue;
      l -= dt;
      this.life[i] = l;
      if (l <= 0) continue;
      alive++;
      const k = l / this.span[i]!; // 1 at birth, 0 at death
      this.x[i]! += (this.vx[i]! + Math.sin(t * 7 + this.seed[i]!) * this.vy[i]! * 0.18) * dt;
      this.y[i]! -= this.vy[i]! * dt;
      const s = this.size[i]! * (0.35 + 0.65 * k);
      const stage = k > 0.72 ? 0 : k > 0.45 ? 1 : k > 0.2 ? 2 : 3;
      g.globalAlpha = Math.min(1, k * 2.2) * 0.85;
      g.drawImage(this.sprites[stage]!, this.x[i]! - s * 0.5, this.y[i]! - s * 0.8, s, s * 1.6);
    }
    g.globalAlpha = 1;
    this.alive = alive;
  }
}

export class ReelMode {
  look: ReelLook = 0;
  get on(): boolean { return this.look !== 0; }
  /** Size the renderer should draw at: the 9:16 frame when on, the window when off. */
  viewW = innerWidth;
  viewH = innerHeight;

  private readonly hype = new Hype();
  private readonly backdrop: HTMLDivElement;
  private readonly root: HTMLDivElement;
  private readonly flames = new Flames();
  private readonly hook: HTMLDivElement;
  private readonly callout: HTMLDivElement;
  private readonly cName: HTMLDivElement;
  private readonly cPts: HTMLDivElement;
  private readonly cTag: HTMLDivElement;
  private readonly cCombo: HTMLDivElement;
  private readonly meter: HTMLDivElement;
  private readonly cover: HTMLDivElement;
  private readonly levelText: HTMLDivElement;
  private readonly cta: HTMLDivElement;
  private readonly flash: HTMLDivElement;
  private readonly progress: HTMLElement;
  private readonly likes: HTMLSpanElement;
  private readonly talks: HTMLSpanElement;
  private readonly sends: HTMLSpanElement;
  private readonly hearts: HTMLElement[] = [];
  private heartNext = 0;
  private likeN = 48_200;
  private talkN = 1_312;
  private sendN = 6_870;

  private take = 0;
  private hookIndex = -1;
  private hookOn = false;
  private ctaOn = false;
  private seenSeq = 0;
  private wasCrashed = false;
  private fillStep = -1;
  private progStep = -1;
  private levelShown = -1;
  private shown = false;
  private readonly customHook: string | null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly competition: Competition,
    private readonly tricks: TrickTracker,
    private readonly xr: THREE.WebXRManager,
    /** Size the renderer, camera and post effects to w x h (called on every change of the view, window resizes included). */
    private readonly refit: (w: number, h: number) => void,
    params: URLSearchParams,
  ) {
    this.customHook = params.get('reelhook');
    const handle = (params.get('reelhandle') ?? 'snowboardpro.xr').replace(/^@/, '').slice(0, 24);

    this.backdrop = div('reel-backdrop', document.body);
    const brand = div('reel-brand', this.backdrop);
    div('reel-brand-name', brand, 'Snowboard Pro XR');
    div('reel-brand-sub', brand, 'Play free in your browser · Desktop · Quest VR');
    div('reel-brand-key', brand, 'H  ·  phone reel  →  clean reel  →  off');

    const root = this.root = div('reel', document.body);
    root.appendChild(this.flames.canvas);
    this.flash = div('reel-flash', root);

    // Generic reel app frame (phone look only). No real app's logos or icons.
    const ui = div('reel-ui', root);
    const status = div('reel-status', ui);
    div('reel-clock', status, '9:41');
    div('reel-island', status);
    const sys = div('reel-sys', status);
    sys.innerHTML = '<i class="bars"><b></b><b></b><b></b><b></b></i><i class="batt"><b></b></i>';
    const top = div('reel-top', ui);
    div('reel-tab', top, 'Reels');
    div('reel-icon reel-cam', top).innerHTML = ICON.camera;
    const rail = div('reel-rail', ui);
    const action = (icon: string, n: string): HTMLSpanElement => {
      const b = div('reel-act', rail);
      div('reel-icon', b).innerHTML = icon;
      const s = document.createElement('span');
      s.textContent = n;
      b.appendChild(s);
      return s;
    };
    this.likes = action(ICON.heart, compact(this.likeN));
    this.talks = action(ICON.talk, compact(this.talkN));
    this.sends = action(ICON.send, compact(this.sendN));
    div('reel-icon', div('reel-act', rail)).innerHTML = ICON.more;
    div('reel-disc', rail);
    const flyers = div('reel-hearts', ui);
    for (let i = 0; i < 10; i++) {
      const h = div('reel-heart', flyers);
      h.innerHTML = ICON.heart;
      this.hearts.push(h);
    }
    const info = div('reel-info', ui);
    const who = div('reel-who', info);
    div('reel-avatar', who, 'SP');
    div('reel-handle', who, handle);
    div('reel-follow', who, 'Follow');
    div('reel-caption', info, 'this line is unreal 🤯 full send in the backcountry #snowboarding #freeride #vrgaming');
    const audio = div('reel-audio', info);
    div('reel-audio-run', audio, '♫  Original audio · Snowboard Pro XR   ♫  Original audio · Snowboard Pro XR   ');
    this.progress = div('reel-progress', ui).appendChild(document.createElement('i'));

    // The ad itself: hook, callouts, hype meter, call to action (both looks).
    this.hook = div('reel-hook', root);
    this.callout = div('reel-callout', root);
    this.cName = div('reel-c-name', this.callout);
    this.cPts = div('reel-c-pts', this.callout);
    this.cTag = div('reel-c-tag', this.callout);
    this.cCombo = div('reel-c-combo', this.callout);
    this.meter = div('reel-meter', root);
    Object.assign(this.meter.style, { left: `${METER.left * 100}%`, top: `${METER.top * 100}%`, width: `${METER.width * 100}%`, height: `${METER.height * 100}%` });
    div('reel-meter-label', this.meter, 'HYPE');
    const tube = div('reel-meter-tube', this.meter);
    div('reel-meter-fill', tube);
    this.cover = div('reel-meter-cover', tube);
    this.levelText = div('reel-meter-level', this.meter);
    this.cta = div('reel-cta', root);
    div('reel-cta-name', this.cta, 'Snowboard Pro XR');
    div('reel-cta-sub', this.cta, 'Free in your browser · Quest VR');
    div('reel-cta-btn', this.cta, 'Play now · link in bio');

    addEventListener('keydown', (e) => {
      if (e.code !== 'KeyH' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable)) return;
      if (this.xr.isPresenting) return; // a flat-screen feature: the headset keeps its own view
      this.set(((this.look + 1) % 3) as ReelLook);
    });
    // Entering the headset ends the reel; leaving it, three.js puts back the size it had: fit again.
    xr.addEventListener('sessionstart', () => this.set(0));
    xr.addEventListener('sessionend', () => this.fit());
    addEventListener('resize', () => this.fit());
    const start = Number(params.get('reel'));
    if (start === 1 || start === 2) this.set(start);
  }

  set(look: ReelLook): void {
    if (look === this.look) return;
    const was = this.look;
    this.look = look;
    this.root.dataset.look = this.backdrop.dataset.look = LOOK_NAME[look];
    document.body.classList.toggle('reel-on', look !== 0);
    if (was === 0 && look !== 0) this.newTake(true);
    if (look === 0) this.hype.reset();
    if (!this.xr.isPresenting) this.fit();
    else this.place();
  }

  /** Lays out the frame for the window and sizes the renderer to it. */
  fit(): void {
    this.place();
    this.refit(this.viewW, this.viewH);
  }

  /** Works out the frame for the window and puts the canvas in it. */
  private place(): void {
    const c = this.canvas.style;
    if (this.look === 0) {
      this.viewW = innerWidth; this.viewH = innerHeight;
      c.position = c.left = c.top = c.borderRadius = c.zIndex = '';
      // In the headset three.js keeps the drawing size it had: only the page's box goes back.
      if (this.xr.isPresenting) { c.width = `${innerWidth}px`; c.height = `${innerHeight}px`; }
      this.root.style.display = this.backdrop.style.display = 'none';
      return;
    }
    const pad = this.look === 1 ? Math.max(14, Math.round(innerHeight * 0.035)) : 0;
    let h = innerHeight - pad * 2, w = Math.round((h * 9) / 16);
    if (w > innerWidth - pad * 2) { w = innerWidth - pad * 2; h = Math.round((w * 16) / 9); }
    this.viewW = w; this.viewH = h;
    const left = `${Math.round((innerWidth - w) / 2)}px`, top = `${Math.round((innerHeight - h) / 2)}px`;
    const radius = this.look === 1 ? `${Math.round(w * 0.075)}px` : '0';
    Object.assign(c, { position: 'fixed', left, top, borderRadius: radius, zIndex: '1' });
    Object.assign(this.root.style, { display: 'block', left, top, width: `${w}px`, height: `${h}px`, borderRadius: radius });
    this.backdrop.style.display = 'flex';
    this.flames.resize(w, h);
  }

  /** Once a frame. `visible`: the overlays may show (not over the menu). Allocates nothing on a quiet frame. */
  update(dt: number, speed: number, inAir: boolean, crashed: boolean, visible: boolean): void {
    if (this.look === 0) return;
    if (visible !== this.shown) { this.shown = visible; this.root.classList.toggle('reel-hidden', !visible); }
    const c = this.competition;
    if (c.trickSeq !== this.seenSeq) {
      this.seenSeq = c.trickSeq;
      if (visible) this.onTrick(c.trickText, c.trickPoints, this.tricks.last?.verdict ?? '', this.tricks.last?.points ?? 0, c.comboText);
    }
    if (crashed && !this.wasCrashed && visible) this.onCrash();
    this.wasCrashed = crashed;
    if (!visible) return;

    this.take += dt;
    if (this.take >= TAKE) this.newTake(false);
    const hookOn = this.take < HOOK;
    if (hookOn !== this.hookOn) { this.hookOn = hookOn; this.hook.classList.toggle('on', hookOn); }
    const ctaOn = this.take > TAKE - CTA;
    if (ctaOn !== this.ctaOn) { this.ctaOn = ctaOn; this.cta.classList.toggle('on', ctaOn); }
    const prog = Math.round((this.take / TAKE) * STEPS);
    if (prog !== this.progStep) { this.progStep = prog; this.progress.style.transform = SCALE_X[Math.min(STEPS, prog)]!; }

    this.hype.update(dt, speed, inAir && !crashed);
    const step = Math.round(this.hype.value * STEPS);
    if (step !== this.fillStep) { this.fillStep = step; this.cover.style.transform = SCALE_Y[STEPS - step]!; }
    if (this.hype.level !== this.levelShown) {
      this.levelShown = this.hype.level;
      this.levelText.textContent = HYPE_LEVELS[this.hype.level]!;
      this.root.dataset.hype = String(this.hype.level);
    }
    this.flames.update(dt, this.hype.value, this.hype.fire);
  }

  private newTake(first: boolean): void {
    this.take = 0;
    this.hookOn = this.ctaOn = false;
    this.cta.classList.remove('on');
    this.seenSeq = this.competition.trickSeq;
    this.hookIndex = first && this.hookIndex < 0 ? Math.floor(Math.random() * HOOKS.length) : (this.hookIndex + 1) % HOOKS.length;
    // One word lit up, the words thrown in one after another (kinetic type, readable with the sound off).
    const text = this.customHook ?? HOOKS[this.hookIndex]!;
    this.hook.textContent = '';
    this.hook.classList.remove('on');
    // *starred* words are the lit ones.
    const parts = text.split('*');
    let n = 0;
    for (let p = 0; p < parts.length; p++) {
      const words = parts[p]!.trim().split(/\s+/);
      for (const w of words) {
        if (!w) continue;
        const s = document.createElement('span');
        s.textContent = w;
        if (p % 2 === 1) s.className = 'lit';
        s.style.animationDelay = `${0.08 + n++ * 0.11}s`;
        this.hook.appendChild(s);
        this.hook.appendChild(document.createTextNode(' '));
      }
    }
  }

  private replay(e: HTMLElement, cls: string): void {
    e.classList.remove(cls);
    void e.offsetWidth; // (restart the CSS animation)
    e.classList.add(cls);
  }

  private onTrick(name: string, pts: string, verdict: string, points: number, combo: string): void {
    this.hype.trick(points, verdict);
    this.cName.textContent = name;
    this.cPts.textContent = pts;
    this.cTag.textContent = verdict.split(' · ').filter((v) => !v.endsWith('COMBO')).join(' · ').replace(/^STOMP\b/, 'STOMPED');
    this.cTag.dataset.v = verdict.startsWith('SKETCHY') ? 'sketchy' : 'stomp';
    const m = /^x(\d+)/.exec(combo);
    this.cCombo.textContent = m ? `COMBO x${m[1]}` : '';
    const big = points >= 1500;
    this.callout.classList.toggle('big', big);
    this.replay(this.callout, 'go');
    if (big) this.replay(this.flash, 'go');
    // The crowd reacts: hearts float up the rail, the counters tick on.
    const n = Math.min(this.hearts.length, 1 + Math.floor(points / 600));
    for (let i = 0; i < n; i++) {
      const h = this.hearts[this.heartNext]!;
      this.heartNext = (this.heartNext + 1) % this.hearts.length;
      h.style.setProperty('--dx', `${Math.round((Math.random() - 0.5) * 60)}%`);
      h.style.animationDelay = `${i * 0.09}s`;
      this.replay(h, 'go');
    }
    this.likeN += points * (2 + Math.random() * 3) + 40;
    this.talkN += Math.round(points / 180 + Math.random() * 3);
    this.sendN += Math.round(points / 120 + Math.random() * 4);
    this.likes.textContent = compact(this.likeN);
    this.talks.textContent = compact(this.talkN);
    this.sends.textContent = compact(this.sendN);
  }

  private onCrash(): void {
    this.hype.crash();
    this.cName.textContent = 'WIPEOUT';
    this.cPts.textContent = '';
    this.cTag.textContent = this.tricks.bailText ?? 'Send it again';
    this.cTag.dataset.v = 'bail';
    this.cCombo.textContent = '';
    this.callout.classList.remove('big');
    this.replay(this.callout, 'go');
  }
}

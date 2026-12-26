import { describe, expect, it, vi } from 'vitest';
import { Radio, STATIONS, isStation, stationAfter, type RadioAudio } from '../src/audio/Radio';

class FakeAudio implements RadioAudio {
  src = '';
  volume = 1;
  muted = false;
  preload = '';
  plays = 0;
  loads = 0;
  paused = true;
  fail: string | null = null;
  private readonly on = new Map<string, () => void>();
  play(): Promise<void> {
    this.plays++;
    if (this.fail) return Promise.reject(Object.assign(new Error(this.fail), { name: this.fail }));
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void { this.paused = true; }
  load(): void { this.loads++; }
  removeAttribute(): void { this.src = ''; }
  addEventListener(type: string, l: () => void): void { this.on.set(type, l); }
  emit(type: string): void { this.on.get(type)?.(); }
}
const tick = (): Promise<void> => Promise.resolve().then(() => undefined);

describe('synthwave radio', () => {
  it('goes round the dial both ways', () => {
    const first = STATIONS[0]!.id, last = STATIONS[STATIONS.length - 1]!.id;
    expect(stationAfter(last, 1)).toBe(first);
    expect(stationAfter(first, -1)).toBe(last);
    expect(stationAfter('gone', 1)).toBe(STATIONS[1]!.id);
    expect(isStation(first)).toBe(true);
    expect(isStation('gone')).toBe(false);
    for (const s of STATIONS) expect(s.url.startsWith('https://')).toBe(true);
  });

  it('makes no audio element and no connection while it is off', () => {
    const make = vi.fn(() => new FakeAudio());
    const r = new Radio(make);
    r.volume = 0.3;
    r.tune(false, 'chillsynth');
    expect(make).not.toHaveBeenCalled();
    expect(r.state).toBe('off');
  });

  it('plays the station, changes it, and lets the stream go when switched off', () => {
    const a = new FakeAudio(), r = new Radio(() => a);
    r.volume = 0.4;
    r.tune(true, 'nightride');
    expect(a.src).toBe(STATIONS[0]!.url);
    expect(a.volume).toBe(0.4);
    a.emit('playing');
    expect(r.state).toBe('on');
    r.tune(true, 'nightride');
    expect(a.plays).toBe(1);
    r.tune(true, 'darksynth');
    expect(a.src).toContain('darksynth');
    expect(a.plays).toBe(2);
    r.muted = true;
    expect(a.muted).toBe(true);
    r.tune(false, 'darksynth');
    expect(a.paused).toBe(true);
    expect(a.src).toBe('');
    expect(r.state).toBe('off');
  });

  it('waits for a click when the browser holds sound back, then starts', async () => {
    const a = new FakeAudio(), r = new Radio(() => a);
    a.fail = 'NotAllowedError';
    r.tune(true, 'nightride');
    await tick();
    expect(r.state).toBe('waiting');
    a.fail = null;
    r.wake();
    expect(a.plays).toBe(2);
    expect(r.state).toBe('connecting');
  });

  it('calls again after the line drops, slower each time, and not once switched off', async () => {
    vi.useFakeTimers();
    const a = new FakeAudio(), r = new Radio(() => a);
    r.tune(true, 'nightride');
    a.emit('playing');
    a.emit('error');
    expect(r.state).toBe('retry');
    vi.advanceTimersByTime(2000);
    expect(a.plays).toBe(2);
    a.emit('error');
    vi.advanceTimersByTime(2000);
    expect(a.plays).toBe(2);
    vi.advanceTimersByTime(2000);
    expect(a.plays).toBe(3);
    a.emit('error');
    r.tune(false, 'nightride');
    vi.advanceTimersByTime(60000);
    expect(a.plays).toBe(3);
    vi.useRealTimers();
  });

  it('is quiet without a connection, calls nobody, and plays on by itself when there is one again', async () => {
    const net = { onLine: false }, page = new EventTarget();
    vi.stubGlobal('navigator', net);
    vi.stubGlobal('window', page);
    vi.useFakeTimers();
    const a = new FakeAudio(), r = new Radio(() => a);
    r.tune(true, 'nightride');
    vi.advanceTimersByTime(120000);
    expect([r.state, a.plays]).toEqual(['offline', 0]);
    net.onLine = true;
    page.dispatchEvent(new Event('online'));
    a.emit('playing');
    expect([r.state, a.plays]).toEqual(['on', 1]);
    net.onLine = false;
    a.emit('error');
    vi.advanceTimersByTime(120000);
    expect([r.state, a.plays]).toEqual(['offline', 1]);
    r.tune(false, 'nightride');
    page.dispatchEvent(new Event('online'));
    expect([r.state, a.plays]).toEqual(['off', 1]);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
});

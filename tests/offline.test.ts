import { afterEach, describe, expect, it, vi } from 'vitest';
import { fresh, keeps, versionOf, whereTo } from '../src/app/Offline';
import workerSource from '../tools/offline/worker.js?raw';

const HOME = 'https://voxelmafia.github.io/Snowboard-Pro-XR/';
/** A device's storage and the server, for service workers of several versions to run on. */
class Device {
  readonly kept = new Map<string, Response>();
  readonly server = new Map<string, string>();
  online = true;
  loads: string[] = [];
  private lock: Promise<unknown> = Promise.resolve();

  /** What the server hands out from now on, and that version's list of files. */
  async publish(files: Record<string, string>): Promise<Record<string, string>> {
    this.server.clear();
    const list: Record<string, string> = {};
    for (const [path, text] of Object.entries(files)) { this.server.set(path, text); list[path] = await hash(text); }
    return list;
  }

  private readonly fetch = async (to: string | Request, how?: { integrity?: string }): Promise<Response> => {
    const path = decodeURIComponent(new URL(typeof to === 'string' ? to : to.url, HOME).pathname).replace('/Snowboard-Pro-XR/', '') || 'index.html';
    if (!this.online) throw new TypeError('no connection');
    this.loads.push(path);
    const text = this.server.get(path);
    if (text === undefined) return new Response('', { status: 404 });
    if (how?.integrity && how.integrity !== `sha256-${await hash(text)}`) throw new TypeError('integrity');
    return new Response(text, { headers: { 'content-type': 'text/plain' } });
  };

  worker(list: Record<string, string>) {
    const on = new Map<string, (e: unknown) => void>(), registration = { installing: null as unknown, waiting: null as unknown }, skipWaiting = vi.fn(async () => undefined), { kept } = this;
    const cache = {
      keys: async () => [...kept.keys()].map((url) => ({ url })), put: async (url: string, r: Response) => { const body = await r.text(); kept.set(url, new Response(body, r)); },
      delete: async (r: { url: string }) => kept.delete(r.url),
    };
    const locks = { request: async (_: string, a: unknown, b?: unknown) => { const run = (b ?? a) as (l: unknown) => Promise<unknown>; if (b) return run({}); const mine = this.lock.then(() => run({})); this.lock = mine.catch(() => undefined); return mine; } };
    const self = { location: new URL('sw.js', HOME), registration, navigator: { locks }, skipWaiting, addEventListener: (type: string, f: (e: unknown) => void) => on.set(type, f) };
    new Function('self', 'caches', 'fetch', `const FILES = ${JSON.stringify(list)};\n${workerSource}`)(self, { open: async () => cache, match: async (url: string) => kept.get(url)?.clone() }, this.fetch);
    const life = (type: string, more = {}): Promise<unknown> => { let done: Promise<unknown> = Promise.resolve(); on.get(type)!({ ...more, waitUntil: (p: Promise<unknown>) => { done = p; } }); return done; };
    return {
      registration, skipWaiting, install: () => life('install'), activate: () => life('activate'), tell: (data: unknown) => life('message', { data }),
      /** What a page gets: the text, or null when the worker leaves the request to the browser. */
      get: async (address: string, method = 'GET'): Promise<string | null> => {
        let answer: Promise<Response> | null = null;
        on.get('fetch')!({ request: { url: new URL(address, HOME).href, method }, respondWith: (p: Promise<Response>) => { answer = p; } });
        return answer ? (await (answer as Promise<Response>)).text() : null;
      },
    };
  }
}
const hash = async (text: string): Promise<string> => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))));
const ONE = { 'index.html': 'page 1', 'assets/index-a.js': 'game 1', 'models/clothes.bin': 'clothes 1', 'audio/wind.mp3': 'wind' };
const TWO = { 'index.html': 'page 2', 'assets/index-b.js': 'game 2', 'models/clothes.bin': 'clothes 2', 'audio/wind.mp3': 'wind' };

describe('the game kept on the device', () => {
  it('starts and rides without a connection, whatever the address asks for', async () => {
    const d = new Device(), w = d.worker(await d.publish(ONE));
    await w.install(); await w.activate();
    d.online = false;
    expect(await w.get('./')).toBe('page 1');
    expect(await w.get('./?room=KRTB&track=x')).toBe('page 1');
    for (const [path, text] of Object.entries(ONE)) expect(await w.get(path)).toBe(text);
  });

  it('leaves everything else to the net: other sites, other pages, other methods', async () => {
    const d = new Device(), w = d.worker(await d.publish(ONE));
    await w.install();
    for (const a of ['https://stream.nightride.fm/nightride.mp3', 'https://0.peerjs.com/peerjs/id', 'rider.html', '/another-project/', 'sw.js', 'constructor']) expect(await w.get(a)).toBeNull();
    expect(await w.get('index.html', 'POST')).toBeNull();
  });

  it('keeps a new version beside the old one, and loads only what changed', async () => {
    const d = new Device(), old = d.worker(await d.publish(ONE));
    await old.install(); await old.activate();
    d.loads = [];
    const next = d.worker(await d.publish(TWO));
    await next.install();
    expect(d.loads.sort()).toEqual(['assets/index-b.js', 'index.html', 'models/clothes.bin']);
    // The ride going on still has every file of its own version, those with the same name too.
    d.online = false;
    for (const [path, text] of Object.entries(ONE)) expect(await old.get(path)).toBe(text);
    await next.activate();
    for (const [path, text] of Object.entries(TWO)) expect(await next.get(path)).toBe(text);
    expect(d.kept.size).toBe(4);
  });

  it('refuses a half published version, and goes on from there later', async () => {
    const d = new Device(), old = d.worker(await d.publish(ONE));
    await old.install(); await old.activate();
    const list = await d.publish(TWO), next = d.worker(list);
    d.server.set('models/clothes.bin', 'clothes 1'); // (a server on the way that still has the file of before)
    await expect(next.install()).rejects.toThrow();
    for (const [path, text] of Object.entries(ONE)) expect(await old.get(path)).toBe(text);
    d.server.set('models/clothes.bin', 'clothes 2');
    d.loads = [];
    await d.worker(list).install();
    expect(d.loads).toContain('models/clothes.bin');
    expect(d.loads.length).toBeLessThan(4);
  });

  it('takes over only when the page says so, and clears nothing another version is counting on', async () => {
    const d = new Device(), old = d.worker(await d.publish(ONE));
    await old.install(); await old.activate();
    const next = d.worker(await d.publish(TWO));
    await next.install();
    await next.tell('something else');
    expect(next.skipWaiting).not.toHaveBeenCalled();
    await next.tell('take over');
    expect(next.skipWaiting).toHaveBeenCalledOnce();
    next.registration.installing = {};
    await next.activate();
    expect(d.kept.size).toBe(7);
  });

  it('never hands out a file of another version when the browser has cleared up', async () => {
    const d = new Device(), w = d.worker(await d.publish(ONE));
    await w.install(); await w.activate();
    d.kept.clear();
    await d.publish(TWO);
    expect(await w.get('./')).toBe('page 2'); // (whose own parts are not on this worker's list: they come from the net)
    expect(await w.get('assets/index-b.js')).toBeNull();
    await expect(w.get('models/clothes.bin')).rejects.toThrow('not this version');
  });

  it('keeps nothing on one\'s own computer, or a test would show an older build', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]', 'game.localhost']) expect(keeps('http:', host, '?track=x', true)).toBe(false);
    expect(keeps('http:', 'localhost', '?pwa=1', true)).toBe(true);
    expect(keeps('https:', 'voxelmafia.github.io', '', true)).toBe(true);
    expect(keeps('https:', 'voxelmafia.github.io', '', false)).toBe(false);
    // The packed desktop app brings its files along.
    for (const [scheme, host] of [['game:', 'snowboard'], ['file:', ''], ['chrome-extension:', 'abc']] as const) expect(keeps(scheme, host, '', true)).toBe(false);
  });

  it('lets the ride go on when the icon is pressed again, and follows a link', () => {
    expect(whereTo(`${HOME}?room=KRTB`, HOME)).toBeNull();
    expect(whereTo(`${HOME}#beat=x`, `${HOME}#beat=x`)).toBeNull();
    expect(whereTo(`${HOME}?room=KRTB`, `${HOME}#beat=x`)).toEqual({ hash: '#beat=x' });
    expect(whereTo(HOME, `${HOME}?room=KRTB`)).toEqual({ href: `${HOME}?room=KRTB` });
    expect(whereTo(HOME, undefined)).toBeNull();
  });

  it('asks for the same file under ever another address, past the copies on the way', () => {
    const name = 'the-newest-version-of-the-game.txt', asked = Array.from({ length: 200 }, () => fresh(name));
    expect(new Set(asked).size).toBe(200);
    for (const a of asked) expect(new URL(a, HOME).pathname).toBe(`/Snowboard-Pro-XR/${a}`); // (no browser spells it back)
    for (const a of asked) expect(decodeURIComponent(a)).toBe(name);
  });

  it('reads the version the build wrote into the page', () => {
    expect(versionOf('DcS32Tkk 1798089065000')).toEqual({ world: 'DcS32Tkk', made: 1798089065000 });
    expect(versionOf(undefined)).toEqual({ world: '', made: 0 });
  });
});

afterEach(() => { vi.unstubAllGlobals(); });

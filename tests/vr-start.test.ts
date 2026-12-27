import type * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DESKTOP, QUEST } from '../src/vr/QualityProfile';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const HEADSET = 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/40.0 Chrome/138.0.0.0 VR Safari/537.36';
const BEFORE = ['bounded-floor', 'hand-tracking', 'body-tracking'];

/** Starts a session in a browser that says it is `userAgent` and gives `granted`; tells what was asked for and whether three still finds layers. */
async function begin(userAgent: string, search: string, granted: string[]): Promise<{ asked: string[]; layers: boolean }> {
  class XRWebGLBinding { createProjectionLayer(): void { /* there */ } }
  let asked: string[] = [];
  const session = { enabledFeatures: granted, addEventListener: () => undefined, requestReferenceSpace: () => Promise.reject(new Error('none')) };
  const xr = { isSessionSupported: async () => true, requestSession: async (_: string, o: { optionalFeatures: string[] }) => { asked = o.optionalFeatures; return session; } };
  vi.stubGlobal('navigator', { userAgent, xr });
  vi.stubGlobal('location', { search });
  vi.stubGlobal('XRWebGLBinding', XRWebGLBinding);
  vi.resetModules();
  const { XRSessionManager } = await import('../src/vr/XRSessionManager');
  let layers = false;
  const set = async (): Promise<void> => { layers = 'createProjectionLayer' in XRWebGLBinding.prototype; };
  const renderer = { xr: { setReferenceSpaceType: () => 0, setFramebufferScaleFactor: () => 0, setFoveation: () => 0, setSession: set } } as unknown as THREE.WebGLRenderer;
  await new XRSessionManager(renderer, userAgent === HEADSET ? QUEST : DESKTOP, () => undefined, () => undefined).start();
  return { asked, layers };
}

describe('starting VR', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it('draws the plain way where a PC browser knows layers but does not give them', async () => {
    expect(await begin(CHROME, '', ['viewer', 'local', 'local-floor'])).toEqual({ asked: [...BEFORE, 'layers'], layers: false });
  });
  it('keeps layers where a PC browser gives them', async () => {
    expect((await begin(CHROME, '', ['local-floor', 'layers'])).layers).toBe(true);
  });
  it("leaves a headset's own browser exactly as it was", async () => {
    expect(await begin(HEADSET, '', ['local-floor'])).toEqual({ asked: BEFORE, layers: true });
  });
  it('starts the old way with ?vr=old', async () => {
    expect(await begin(CHROME, '?vr=old', ['local-floor'])).toEqual({ asked: BEFORE, layers: true });
  });

  it('holds the buttons back until the shaders are ready, also when they fail', async () => {
    const made: { textContent: string; disabled?: boolean }[] = [];
    vi.stubGlobal('document', { createElement: () => { const e = { textContent: '', appendChild: (): void => undefined }; made.push(e); return e; } });
    vi.stubGlobal('navigator', { userAgent: CHROME });
    vi.stubGlobal('location', { search: '' });
    vi.resetModules();
    const { XRSessionManager } = await import('../src/vr/XRSessionManager');
    const manager = new XRSessionManager({} as THREE.WebGLRenderer, DESKTOP, () => undefined, () => undefined);
    await manager.makeButton();
    const buttons = made.slice(1), texts = buttons.map((b) => b.textContent);
    let fail = (_: Error): void => undefined;
    manager.prepare(new Promise((_, no) => { fail = no; }));
    expect(buttons.every((b) => b.disabled && b.textContent === 'VR is getting ready')).toBe(true);
    fail(new Error('driver'));
    await vi.waitFor(() => expect(buttons.every((b) => b.disabled === false)).toBe(true));
    expect(buttons.map((b) => b.textContent)).toEqual(texts);
  });
});

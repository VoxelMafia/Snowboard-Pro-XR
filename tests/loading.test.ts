import { describe, expect, it } from 'vitest';
import { share } from '../src/app/Loading';
import { loadingFiles } from '../tools/loading/files';

describe('loading screen', () => {
  it('counts what stands, from nothing to all of it, and takes no nonsense', () => {
    expect(share({ shaders: 0, snow: 0, laid: 0 })).toBe(0);
    expect(share({ shaders: 1, snow: 1, laid: 1 })).toBeCloseTo(1);
    expect(share({ shaders: 0.5, snow: NaN, laid: 7 })).toBeCloseTo(0.45);
  });

  const page = (html: string, filename = '/x/index.html') => {
    const hook = loadingFiles().transformIndexHtml as unknown as { handler(html: string, c: object): { html: string; tags: { children: string }[] } | undefined };
    const bundle = { 'assets/index-a.js': { type: 'chunk', code: 'é1' }, 'assets/lib-b.js': { type: 'chunk', code: '12345' }, 'assets/MountainWorker-c.js': { type: 'asset', source: '1' }, 'assets/index-d.css': { type: 'asset', source: 'x' } };
    return hook.handler(html, { filename, bundle });
  };
  const HEAD = '<script type="module" crossorigin src="/P/assets/index-a.js"></script>\n<link rel="modulepreload" crossorigin href="/P/assets/lib-b.js">\n<link rel="stylesheet" crossorigin href="/P/assets/index-d.css">';

  it('gets the files of the build with their sizes in place of the tags, the one that starts the game first', () => {
    const r = page(`<head>${HEAD}</head><body></body>`)!;
    expect(r.html).toBe('<head></head><body></body>');
    expect(JSON.parse(r.tags[0]!.children.replace(/^window\.FILES = |;$/g, ''))).toEqual({ js: [['/P/assets/index-a.js', 3], ['/P/assets/lib-b.js', 5]], css: ['/P/assets/index-d.css'], later: ['/P/assets/MountainWorker-c.js'] });
  });

  it('leaves the other pages alone, and stops a build whose files it cannot find', () => {
    expect(page(HEAD, '/x/rider.html')).toBeUndefined();
    expect(() => page('<body></body>')).toThrow();
    expect(() => page(HEAD.replace('lib-b', 'lib-z'))).toThrow();
  });
});

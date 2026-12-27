import type { Plugin } from 'vite';

/**
 * Hands the game's files to the loading screen of index.html, which loads them itself and so can show how far they are.
 * The page the build writes asks for them with tags, and a browser tells nobody how much of a tag's file is there.
 * The tags go (the style sheet's also kept the loading screen from showing before it had come), a list comes:
 * the scripts with the entry first and their sizes unpacked, the style sheets, and what is wanted a little later.
 */
export function loadingFiles(): Plugin {
  return {
    name: 'loading-files',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { filename, bundle }) {
        if (!/(^|[\\/])index\.html$/.test(filename) || !bundle) return;
        const js: [string, number][] = [], css: string[] = [];
        const sizeOf = (url: string): number => {
          const name = Object.keys(bundle).find((f) => url.endsWith(`/${f}`)), f = name === undefined ? undefined : bundle[name];
          if (!f) throw new Error(`loading screen: ${url} is not in the build`);
          const text = f.type === 'chunk' ? f.code : f.source;
          return (typeof text === 'string' ? new TextEncoder().encode(text) : text).length;
        };
        const take = (tag: RegExp, use: (url: string) => void): void => { html = html.replace(tag, (_, url: string) => { use(url); return ''; }); };
        take(/\s*<script type="module"[^>]*\ssrc="([^"]+)"[^>]*><\/script>/g, (url) => js.push([url, sizeOf(url)]));
        if (js.length !== 1) throw new Error(`loading screen: ${js.length} scripts start the page, not one`);
        take(/\s*<link rel="modulepreload"[^>]*\shref="([^"]+)"[^>]*>/g, (url) => js.push([url, sizeOf(url)]));
        take(/\s*<link rel="stylesheet"[^>]*\shref="([^"]+)"[^>]*>/g, (url) => css.push(url));
        const base = js[0]![0].slice(0, js[0]![0].lastIndexOf('/') + 1);
        const later = Object.keys(bundle).filter((f) => /Worker-[\w-]+\.js$/.test(f)).map((f) => base + f.slice(f.lastIndexOf('/') + 1));
        return { html, tags: [{ tag: 'script', children: `window.FILES = ${JSON.stringify({ js, css, later })};`, injectTo: 'head' }] };
      },
    },
  };
}

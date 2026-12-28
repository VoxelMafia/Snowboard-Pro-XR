// Vite plugin: writes dist/sw.js, the service worker that keeps this build on the device (worker.js, with the list of
// the build's files and their fingerprints in front), and tells the page which version it is.
import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';

/** When this version was made, ms: the commit's own time, so that the same commit gives the same page everywhere. */
function madeAt(root) {
  try { return Number(execFileSync('git', ['log', '-1', '--format=%ct'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()) * 1000 || Date.now(); } catch { return Date.now(); }
}

/** Every file a chunk leads to, itself included. */
function reach(bundle, from, seen = new Set()) {
  const c = bundle[from];
  if (!c || seen.has(from)) return seen;
  seen.add(from);
  if (c.type === 'chunk') for (const to of [...c.imports, ...c.dynamicImports, ...(c.viteMetadata?.importedCss ?? []), ...(c.viteMetadata?.importedAssets ?? [])]) reach(bundle, to, seen);
  return seen;
}

/** The service worker for a finished build in `out`, without the files in `left`. Nothing in `out` may change after this: a file that differs from its fingerprint keeps everybody on the version before. */
export function writeWorker(out, left = new Set()) {
  const files = {};
  for (const f of fs.readdirSync(out, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const at = path.join(f.parentPath, f.name), name = path.relative(out, at).replaceAll('\\', '/');
    // (the pictures only an install dialog or a shared link shows stay out too)
    if (left.has(name) || /^(sw\.js|rider\.html|models\.html|share\.jpg|icons\/ride\.webp)$|^discord\/|\.(md|map|txt)$/.test(name)) continue;
    files[name] = crypto.createHash('sha256').update(fs.readFileSync(at)).digest('base64');
  }
  const list = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
  fs.writeFileSync(path.join(out, 'sw.js'), `const FILES = ${JSON.stringify(list, null, 1)};\n${fs.readFileSync(new URL('./worker.js', import.meta.url), 'utf8')}`);
}

/**
 * `keep: false` is the way out: the same game, but nothing is kept on a device any more, and what is kept there goes
 * (retire.js) the next time the game starts with a connection.
 * @returns {import('vite').Plugin}
 */
export function offline({ keep = process.env.OFFLINE !== 'no' } = {}) {
  let root = '', out = '', base = '/';
  /** What the game itself never asks for: the two showcase pages' own parts, and the headset emulator for tests. */
  const left = new Set();
  return {
    name: 'offline', apply: 'build', enforce: 'post',
    config: () => ({ define: { 'import.meta.env.VITE_KEEP': JSON.stringify(keep ? 'yes' : 'no') } }),
    configResolved(c) { root = c.root; base = c.base; out = path.resolve(c.root, c.build.outDir); },
    generateBundle(_, bundle) {
      left.clear();
      const entry = (html) => Object.values(bundle).find((c) => c.type === 'chunk' && c.isEntry && c.facadeModuleId?.replaceAll('\\', '/').endsWith(`/${html}`))?.fileName;
      const game = entry('index.html');
      if (!game) this.error('offline: the build has no index.html');
      const needed = reach(bundle, game);
      for (const html of ['rider.html', 'models.html']) { const e = entry(html); if (e) for (const f of reach(bundle, e)) if (!needed.has(f)) left.add(f); }
      for (const c of Object.values(bundle)) if (c.type === 'chunk' && c.facadeModuleId?.replaceAll('\\', '/').includes('/node_modules/iwer/')) left.add(c.fileName);
    },
    transformIndexHtml: {
      order: 'post',
      handler(_, { filename, bundle }) {
        if (path.basename(filename) !== 'index.html') return;
        // The mountain's thread holds everything that shapes the ground: two games with the same one ride the same snow.
        const world = Object.keys(bundle ?? {}).map((f) => /MountainWorker-([\w-]+)\.js$/.exec(f)?.[1]).find(Boolean);
        if (!world) throw new Error('offline: no MountainWorker in the build, so rooms cannot tell versions apart');
        const ask = fs.readFileSync(new URL('./ask.js', import.meta.url), 'utf8').replace(/^\s*\/\/.*\r?\n/gm, '');
        return [
          { tag: 'meta', attrs: { name: 'version', content: `${world} ${madeAt(root)}` }, injectTo: 'head' },
          ...(keep ? [{ tag: 'script', children: `{ const BASE = ${JSON.stringify(base)};\n${ask}}`, injectTo: 'head' }] : []),
        ];
      },
    },
    closeBundle() { if (keep) writeWorker(out, left); else fs.copyFileSync(new URL('./retire.js', import.meta.url), path.join(out, 'sw.js')); },
  };
}

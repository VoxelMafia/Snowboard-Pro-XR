// Which files a test really stands on: every file it reaches by import, worker or path, read from the source text.
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto';

const ENDS = ['', '.ts', '.mjs', '.js', '.json', '.d.ts', '/index.ts'];
const slash = (f) => f.replace(/\\/g, '/');
/** Files every test stands on. (The build's own parts are not among them: a test run never lays out the start of the ride.) */
const ALWAYS = ['package-lock.json', 'vite.config.ts', 'tsconfig.json'];

export function graph(root) {
  const links = new Map(), texts = new Map(), sums = new Map(), closures = new Map();
  const isFile = (f) => { try { return fs.statSync(path.join(root, f)).isFile(); } catch { return false; } };
  const text = (f) => { if (!texts.has(f)) texts.set(f, fs.readFileSync(path.join(root, f))); return texts.get(f); };

  /** Any quoted relative path that leads to a file counts, imported or only read. Too many is safe, too few is not. */
  function next(f) {
    let out = links.get(f); if (out) return out;
    links.set(f, out = new Set());
    if (!/\.(ts|mjs|js)$/.test(f)) return out;
    // (types leave nothing behind when the game runs; the type check looks after them)
    const code = text(f).toString('utf8').replace(/^(import|export) type\b[^;]*?from\s*['"][^'"]+['"];?/gm, '');
    for (const [, , p] of code.matchAll(/(['"`])((?:\.{1,2}\/|src\/|tools\/|public\/|docs\/|tests\/)[^'"`\n?$]*)[^'"`\n]*\1/g)) {
      const at = slash(path.normalize(p.startsWith('.') ? path.join(path.dirname(f), p) : p));
      const from = p.startsWith('.') ? [at, slash(path.normalize(p))] : [at];
      for (const a of from) {
        const hit = ENDS.map((e) => a + e).find(isFile);
        // (packages: the lock file stands for them, whether they are installed here or not)
        if (hit && !hit.startsWith('..') && !hit.startsWith('node_modules/')) out.add(hit);
      }
    }
    // (import.meta.glob: whatever lies in that folder now)
    for (const [, dir, end] of code.matchAll(/import\.meta\.glob[^(]*\(\s*['"](\.{1,2}\/[^'"*]*)\*+(?:\/\*)?([^'"*]*)['"]/g)) {
      const at = slash(path.normalize(path.join(path.dirname(f), dir)));
      for (const n of fs.readdirSync(path.join(root, at), { recursive: true }).map((x) => slash(String(x))).sort()) if (n.endsWith(end) && isFile(at + n)) out.add(at + n);
    }
    return out;
  }
  function reach(f) {
    let seen = closures.get(f); if (seen) return seen;
    seen = new Set([f, ...ALWAYS.filter(isFile)]);
    const todo = [f];
    while (todo.length) for (const n of next(todo.pop())) if (!seen.has(n)) { seen.add(n); todo.push(n); }
    closures.set(f, seen); return seen;
  }
  const sum = (f) => {
    // (Windows checks files out with other line ends: the same text must have the same print there)
    if (!sums.has(f)) sums.set(f, createHash('sha1').update(text(f).includes(0) ? text(f) : text(f).toString('utf8').replace(/\r\n/g, '\n')).digest('hex'));
    return sums.get(f);
  };
  /** One print for a test and all it stands on: the same print, the same result. */
  const print = (f) => { const h = createHash('sha1'); for (const g of [...reach(f)].sort()) h.update(g).update(sum(g)); return h.digest('hex').slice(0, 20); };
  return { reach, print, next };
}

/** A test that reads files or runs other programs may stand on anything: it is never left out. */
export const looksAround = (root, f) => /node:fs|import\.meta\.glob|child_process/.test(fs.readFileSync(path.join(root, f), 'utf8'));
export const allTests = (root) => fs.readdirSync(path.join(root, 'tests'), { recursive: true }).map((f) => 'tests/' + slash(String(f))).filter((f) => f.endsWith('.test.ts')).sort();

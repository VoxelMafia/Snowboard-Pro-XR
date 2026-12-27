/**
 * Packs the game as it stands into a folder to double-click: node desktop/pack.mjs <folder of NW.js> (first: npm install in
 * desktop/). NW.js is the normal build for Windows x64 from https://nwjs.io, unpacked; NWJS in the environment does as well.
 * Out comes desktop/dist/<name>. The game is built like the web's, with --mode desktop (src/app/Desktop.ts).
 *
 * Name, icon and the links that may open are in app.json and icon.ico. app.json's "saves" is where the player's progress
 * lies (the folder in AppData and the page's own address): change it and every player starts from nothing.
 *
 * For Steam's overlay the program has to be started with --in-process-gpu --disable-direct-composition (Steam's launch
 * options): it can only draw into the process that draws the picture, and only without Windows' own layers.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.dirname(here);
const nwjs = process.argv[2] ?? process.env.NWJS ?? '';
if (!fs.existsSync(path.join(nwjs, 'nw.exe'))) throw new Error('Where is NW.js? node desktop/pack.mjs <its folder>');
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const app = read(path.join(here, 'app.json')), { version } = read(path.join(root, 'package.json'));
// (packed beside the finished one and swapped at the end: a pack that fails, or a game that is running, costs nobody theirs)
const done = path.join(here, 'dist', app.name), out = `${done}.new`, old = `${done}.old`, game = path.join(out, 'package.nw');
/** The web's alone: its show pages, the outfit nobody wears (not ours to pass on), and what keeps the page on a device (Steam brings updates). */
const WEB_ONLY = ['rider.html', 'models.html', 'models/rider.glb', 'sw.js', 'manifest.webmanifest', 'icons'];

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(nwjs, out, { recursive: true, filter: (f) => !/[\\/](chromedriver|nwjc)\.exe$/.test(f) });
execFileSync(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'desktop', '--base', '/', '--outDir', game], { cwd: root, stdio: 'inherit', env: { ...process.env, OFFLINE: 'no' } });
for (const f of WEB_ONLY) fs.rmSync(path.join(game, f), { recursive: true, force: true });
fs.copyFileSync(path.join(here, 'icon.ico'), path.join(game, 'icon.ico'));
fs.writeFileSync(path.join(game, 'shell.js'), `const LINKS = ${JSON.stringify(app.links)};\n${fs.readFileSync(path.join(here, 'shell.js'), 'utf8')}`);

// Only the game's own files run (the scripts written into the page itself by their fingerprints), and it talks only to
// the server that introduces the riders of a room to each other.
const index = path.join(game, 'index.html'), page = fs.readFileSync(index, 'utf8').replaceAll('\r\n', '\n');
const written = [...page.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([^]*?)<\/script>/g)].map(([, text]) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`);
const policy = [
  "default-src 'self'", `script-src ${["'self'", ...written].join(' ')}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "media-src 'self' blob:",
  "font-src 'self' data:", "worker-src 'self' blob:", "connect-src 'self' data: blob: https://0.peerjs.com wss://0.peerjs.com",
  "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-src 'none'",
].join('; ');
const charset = /<meta charset=[^>]*>/;
if (!charset.test(page)) throw new Error('index.html names no charset to put the rules after');
fs.writeFileSync(index, page.replace(charset, (first) => `${first}\n<meta http-equiv="Content-Security-Policy" content="${policy}">\n<script src="/shell.js"></script>`));

fs.writeFileSync(path.join(game, 'package.json'), JSON.stringify({
  name: app.saves, domain: app.saves, product_string: app.name, version, main: 'index.html',
  // (laptops with two graphics chips take the fast one; a button on the pad is no click, and the sound may start all the same)
  'chromium-args': '--force_high_performance_gpu --autoplay-policy=no-user-gesture-required',
  window: { title: app.name, icon: 'icon.ico', width: 1280, height: 720, min_width: 640, min_height: 360, position: 'center', fullscreen: true },
}, null, 2));

// The program's own name and icon.
const exe = NtExecutable.from(fs.readFileSync(path.join(out, 'nw.exe')), { ignoreCert: true }), res = NtExecutableResource.from(exe);
for (const group of Resource.IconGroupEntry.fromEntries(res.entries)) Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, Data.IconFile.from(fs.readFileSync(path.join(here, 'icon.ico'))).icons.map((i) => i.data));
const [info] = Resource.VersionInfo.fromEntries(res.entries), numbers = version.split('.').map(Number);
info.setFileVersion(...numbers, 0);
info.setProductVersion(...numbers, 0);
for (const language of info.getAllLanguagesForStringValues()) info.setStringValues(language, { CompanyName: app.name, FileDescription: app.name, ProductName: app.name, OriginalFilename: `${app.name}.exe`, InternalName: app.name, LegalCopyright: '' });
info.outputToResourceEntries(res.entries);
res.outputResource(exe);
fs.writeFileSync(path.join(out, `${app.name}.exe`), Buffer.from(exe.generate()));
fs.rmSync(path.join(out, 'nw.exe'));
fs.rmSync(old, { recursive: true, force: true });
try { if (fs.existsSync(done)) fs.renameSync(done, old); } catch { throw new Error(`The game is running. Close it and pack again; the new one waits in ${out}`); }
fs.renameSync(out, done);
fs.rmSync(old, { recursive: true, force: true });
console.log(done);

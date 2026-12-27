// Shared by the loop's tools: serves a finished build and opens it in the installed Chromium.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { pathToFileURL } from 'node:url';

const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json' };

export function serve(dist) {
  // (built for the web address its files are not found here, and the page stays empty without a word)
  if (/"\/[^"]+\/assets\//.test(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'))) throw new Error(`${dist} is built for the web address: build it with vite build --base ./`);
  return http.createServer((q, r) => {
    const url = decodeURIComponent(q.url.split('?')[0]);
    fs.readFile(path.join(dist, url === '/' ? 'index.html' : url), (e, d) => {
      if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': TYPES[path.extname(url)] ?? (url === '/' ? 'text/html' : 'application/octet-stream') }); r.end(d); }
    });
  }).listen(0);
}

/** playwright-core and Chromium as npx and Playwright leave them on the PC, or as a cloud machine has them; PW_CORE and CHROME override. */
async function chromium() {
  const npx = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'npm-cache/_npx');
  const found = [process.env.PW_CORE, 'node_modules/playwright-core/index.mjs', '/opt/node-tools/node_modules/playwright-core/index.mjs',
    ...(fs.existsSync(npx) ? fs.readdirSync(npx).map((d) => path.join(npx, d, 'node_modules/playwright-core/index.mjs')) : [])].find((f) => f && fs.existsSync(f));
  if (!found) throw new Error('playwright-core is not here: npm i --no-save playwright-core');
  return (await import(pathToFileURL(path.resolve(found)).href)).chromium;
}
function chrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const own = ['/usr/bin/google-chrome', '/usr/bin/chromium'].find((f) => fs.existsSync(f));
  if (own) return own;
  const root = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'ms-playwright');
  const dir = fs.readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort().at(-1);
  return path.join(root, dir, 'chrome-win64/chrome.exe');
}
/** On the PC the graphics card draws; anywhere else the processor does (right pictures, no meaningful frame times). */
export const CARD = process.platform === 'win32';
export async function launch(extra = []) { return (await chromium()).launch(options(extra)); }
/** The same with a profile kept in `dir`: what a browser keeps from visit to visit (files, compiled code, shaders) is there the next time. */
export async function visit(dir, viewport, extra = []) { return (await chromium()).launchPersistentContext(dir, { ...options(extra), viewport }); }
function options(extra) {
  const fast = '/opt/swiftshader-llvm-fast/vk_swiftshader_icd.json';
  if (!CARD && fs.existsSync(fast)) process.env.VK_DRIVER_FILES ??= fast;
  const draw = CARD ? ['--use-angle=d3d11', '--enable-gpu'] : ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  return { executablePath: chrome(), headless: true, args: [...draw, '--ignore-gpu-blocklist', '--mute-audio', ...extra] };
}

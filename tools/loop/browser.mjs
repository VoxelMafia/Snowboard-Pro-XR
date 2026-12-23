// Shared by the loop's tools: serves a finished build and opens it in the installed Chromium.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { pathToFileURL } from 'node:url';

const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json' };

export function serve(dist) {
  // (built for the web address its files are not found here, and the page stays empty without a word)
  if (/src="\/[^"]+\/assets\//.test(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'))) throw new Error(`${dist} is built for the web address: build it with vite build --base ./`);
  return http.createServer((q, r) => {
    const url = decodeURIComponent(q.url.split('?')[0]);
    fs.readFile(path.join(dist, url === '/' ? 'index.html' : url), (e, d) => {
      if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': TYPES[path.extname(url)] ?? (url === '/' ? 'text/html' : 'application/octet-stream') }); r.end(d); }
    });
  }).listen(0);
}

/** playwright-core and Chromium as npx and Playwright leave them on this PC; PW_CORE and CHROME override. */
async function chromium() {
  const npx = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'npm-cache/_npx');
  const core = process.env.PW_CORE ?? fs.readdirSync(npx).map((d) => path.join(npx, d, 'node_modules/playwright-core/index.mjs')).find((f) => fs.existsSync(f));
  return (await import(pathToFileURL(core).href)).chromium;
}
function chrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const root = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'ms-playwright');
  const dir = fs.readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort().at(-1);
  return path.join(root, dir, 'chrome-win64/chrome.exe');
}
export async function launch(extra = []) {
  return (await chromium()).launch({ executablePath: chrome(), headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', ...extra] });
}

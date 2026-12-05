// Receives ride recordings from the headset and saves them to ./rides/.
//
//   node tools/ride-receiver.mjs
//
// The game is served over HTTPS, so the headset can only send to an HTTPS address. This script
// therefore opens a free Cloudflare quick tunnel to itself (needs cloudflared: put cloudflared.exe
// next to this file or on the PATH; no account needed) and prints the address to open on the Quest.
// Opening that address forwards to the game with the recording address already filled in.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT ?? 8787);
const GAME = process.env.GAME_URL ?? 'https://voxelmafia.github.io/Snowboard-Pro-XR/';
const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'rides');
mkdirSync(out, { recursive: true });
let publicUrl = '';
let lastTune = '';

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST, OPTIONS' };

createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, cors).end(); return; }
  if (req.method === 'POST') {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 32e6) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      // A ride file starts with its JSON header line.
      if (!body.subarray(0, 40).toString().startsWith('{"format":"sbxr-ride"')) { res.writeHead(400, cors).end('not a ride'); return; }
      const name = `ride-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.sbxr`;
      writeFileSync(join(out, name), body);
      console.log(`saved ${name}  (${(body.length / 1024).toFixed(0)} kB)`);
      res.writeHead(200, cors).end('ok');
    });
    return;
  }
  // Live tuning: the headset asks for the current values every two seconds (rides/tune.json).
  if (req.method === 'GET' && (req.url ?? '').startsWith('/tune')) {
    let body = '{}';
    try { body = JSON.stringify(JSON.parse(readFileSync(join(out, 'tune.json'), 'utf8'))); } catch { /* none yet, or half-written */ }
    if (body !== lastTune) { lastTune = body; console.log(`tune -> headset: ${body}`); }
    res.writeHead(200, { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(body);
    return;
  }
  // Opening the address in the headset: on to the game, with this receiver as the recording address.
  const host = publicUrl || `https://${req.headers.host}`;
  const extra = new URL(req.url ?? '/', 'http://x').search.replace(/^\?/, '');
  res.writeHead(302, { location: `${GAME}?ridelog=${encodeURIComponent(host)}${extra ? `&${extra}` : ''}` }).end();
}).listen(PORT, () => console.log(`ride receiver on http://localhost:${PORT}, saving to ${out}`));

const local = join(here, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
const bin = existsSync(local) ? local : 'cloudflared';
const tunnel = spawn(bin, ['tunnel', '--url', `http://localhost:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] });
tunnel.on('error', () => console.log('\ncloudflared not found. Download cloudflared.exe (github.com/cloudflare/cloudflared/releases)\nand put it in the tools folder, then start this again.\n'));
const scan = (chunk) => {
  const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(String(chunk));
  if (m && !publicUrl) {
    publicUrl = m[0];
    writeFileSync(join(out, 'receiver-url.txt'), publicUrl);
    console.log(`\n==============================================================\n  On the Quest, open this address in the browser:\n\n      ${publicUrl.replace('https://', '')}\n\n  It forwards to the game. Every finished run is then sent here.\n==============================================================\n`);
  }
};
tunnel.stdout.on('data', scan);
tunnel.stderr.on('data', scan);
process.on('exit', () => tunnel.kill());
process.on('SIGINT', () => process.exit(0));

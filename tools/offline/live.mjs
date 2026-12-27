// Is the published game whole? Every file on the list of its newest worker is fetched and held against its fingerprint: a
// single one that differs keeps every player on the version before, without a word. Asked as the game asks, past the
// copies GitHub's servers hand out for ten minutes.
//   node tools/offline/live.mjs [address, else the live game]
import crypto from 'node:crypto'; import { NEWEST } from './plugin.mjs';

const base = (process.argv[2] ?? 'https://voxelmafia.github.io/Snowboard-Pro-XR/').replace(/\/?$/, '/');
const fresh = (path) => path.replace(/[a-z]/gi, (c) => (Math.random() < 0.5 ? c : `%${c.charCodeAt(0).toString(16)}`));
const get = async (path) => { const r = await fetch(base + fresh(path), { cache: 'no-store' }); if (!r.ok) throw new Error(`${path}: ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
const page = (await get('index.html')).toString();
console.log(`version ${/<meta name="version" content="([^"]*)"/.exec(page)?.[1] ?? 'not named: from before the offline support'}`);
const name = (await get(NEWEST).catch(() => 'sw.js')).toString().trim();
console.log(`worker ${name}`);
const list = /^const FILES = (\{[\s\S]*?\n\});/.exec((await get(name).catch(() => '')).toString())?.[1];
const files = list ? Object.entries(JSON.parse(list)) : [], all = files.length, wrong = [];
await Promise.all([0, 1, 2, 3].map(async () => {
  for (let f = files.pop(); f; f = files.pop()) {
    const what = await get(f[0]).then((d) => (crypto.createHash('sha256').update(d).digest('base64') === f[1] ? '' : `${f[0]}: another version`), (e) => e.message);
    if (what) wrong.push(what);
  }
}));
if (!list) console.log('its worker keeps nothing (switched off, or from before the offline support)');
else console.log(wrong.length ? `NOT WHOLE (right after publishing, wait some minutes and look again):\n${wrong.join('\n')}` : `whole: ${all} files`);
process.exitCode = !list ? 2 : wrong.length ? 1 : 0;

// Is the published game whole? Every file on the list of its sw.js is fetched and held against its fingerprint: a single
// one that differs keeps every player on the version before, without a word.
//   node tools/offline/live.mjs [address, else the live game]
import crypto from 'node:crypto';

const base = (process.argv[2] ?? 'https://voxelmafia.github.io/Snowboard-Pro-XR/').replace(/\/?$/, '/');
const get = async (path) => { const r = await fetch(base + path, { cache: 'no-store' }); if (!r.ok) throw new Error(`${path}: ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
const page = (await get('')).toString();
console.log(`version ${/<meta name="version" content="([^"]*)"/.exec(page)?.[1] ?? 'not named: from before the offline support'}`);
const list = /^const FILES = (\{[\s\S]*?\n\});/.exec((await get('sw.js').catch(() => '')).toString())?.[1];
const files = list ? Object.entries(JSON.parse(list)) : [], all = files.length, wrong = [];
await Promise.all([0, 1, 2, 3].map(async () => {
  for (let f = files.pop(); f; f = files.pop()) {
    const what = await get(f[0]).then((d) => (crypto.createHash('sha256').update(d).digest('base64') === f[1] ? '' : `${f[0]}: another version`), (e) => e.message);
    if (what) wrong.push(what);
  }
}));
if (!list) console.log('its sw.js keeps nothing (switched off, or from before the offline support)');
else console.log(wrong.length ? `NOT WHOLE (right after publishing, wait some minutes and look again):\n${wrong.join('\n')}` : `whole: ${all} files`);
process.exitCode = !list ? 2 : wrong.length ? 1 : 0;

// Vite plugin: writes dist/discord/, the page Discord opens the game with (docs/discord.md). It is the finished index.html with its
// scripts in files of their own: Discord forbids scripts written into a page. The game's files stay where they are, for both.
import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path';

/** The page and its scripts, by file name, made from the game's finished page. */
export function discordPage(html) {
  const files = {};
  const page = html
    // (kept on the device, put on the home screen: not in here)
    .replace(/\s*<link rel="manifest"[^>]*>/, '')
    .replace(/<html\b/, '<html data-place="discord"')
    .replace(/<script>([\s\S]*?)<\/script>/g, (_, code) => {
      // (named by what is in it: Discord keeps files, and an old script must not meet a new page)
      const name = `page-${crypto.createHash('sha256').update(code).digest('hex').slice(0, 10)}.js`;
      files[name] = code;
      return `<script src="./${name}"></script>`;
    });
  const left = /<script(?![^>]*\ssrc=)[^>]*>|\son\w+="/.exec(page);
  if (left) throw new Error(`discord: ${left[0]} is written into the page, and Discord would not run it`);
  return { 'index.html': page, ...files };
}

/** @returns {import('vite').Plugin} */
export function discord() {
  let out = '', web = false;
  return {
    name: 'discord', apply: 'build', enforce: 'post',
    // (only the web's build: the program has no use for it)
    configResolved(c) { out = path.resolve(c.root, c.build.outDir); web = c.mode !== 'desktop'; },
    writeBundle() {
      if (!web) return;
      const to = path.join(out, 'discord');
      fs.mkdirSync(to, { recursive: true });
      for (const [name, text] of Object.entries(discordPage(fs.readFileSync(path.join(out, 'index.html'), 'utf8')))) fs.writeFileSync(path.join(to, name), text);
    },
  };
}

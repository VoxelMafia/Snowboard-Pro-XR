import { defineConfig } from 'vitest/config';
import { loadingFiles } from './tools/loading/files';
import { startSections } from './tools/loading/start';
import { discord } from './tools/discord/plugin.mjs';
import { offline } from './tools/offline/plugin.mjs';

/**
 * Threads keep their worktrees and test builds in .tmp-* folders right beside src. Watching those too kept the dev
 * server at up to two processor cores, hour after hour, and reloaded the page for other people's files. (Only the
 * folders directly under this one: a dev server started inside a worktree still watches its own src.)
 */
const root = decodeURIComponent(new URL('.', import.meta.url).pathname).replace(/^\/(?=[a-z]:)/i, '').toLowerCase();
const aside = (file: string): boolean => {
  const f = file.replace(/\\/g, '/');
  return f.toLowerCase().startsWith(root) && /^\.tmp-[^/]*(\/|$)/.test(f.slice(root.length));
};

export default defineConfig(({ command }) => ({
  // GitHub Pages serves the build from /Snowboard-Pro-XR/; dev stays at /.
  base: command === 'build' ? '/Snowboard-Pro-XR/' : '/',
  // (offline({ keep: false }) is the way out: the same game, and installed ones let go of what they kept. WORKFLOW.md, "Releases")
  plugins: [startSections(), loadingFiles(), discord(), offline()],
  server: { watch: { ignored: [aside] } },
  build: {
    // Publish the main ride and both standalone showcase pages.
    rolldownOptions: { input: ['index.html', 'rider.html', 'models.html'] },
  },
  // Ten minutes only stop a test that hangs; how fast something is, the tests measure themselves. Laying out kilometres of
  // mountain takes up to 40 s in one test, and several times that on a busy PC: such a test has no shorter limit of its own.
  test: { environment: 'node', testTimeout: 600000, hookTimeout: 600000, include: ['tests/**/*.test.ts'] },
}));

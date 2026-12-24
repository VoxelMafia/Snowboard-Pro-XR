import { defineConfig } from 'vitest/config';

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
  server: { watch: { ignored: [aside] } },
  build: {
    // Publish the main ride and both standalone showcase pages.
    rolldownOptions: { input: ['index.html', 'rider.html', 'models.html'] },
  },
  // (a test that lays out kilometres of mountain takes 3 s alone and 10 s with the whole suite beside it)
  test: { environment: 'node', testTimeout: 60000, include: ['tests/**/*.test.ts'] },
}));

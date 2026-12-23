import { defineConfig } from 'vitest/config';

export default defineConfig(({ command }) => ({
  // GitHub Pages serves the build from /Snowboard-Pro-XR/; dev stays at /.
  base: command === 'build' ? '/Snowboard-Pro-XR/' : '/',
  build: {
    // Publish the main ride and both standalone showcase pages.
    rolldownOptions: { input: ['index.html', 'rider.html', 'models.html'] },
  },
  // (a test that lays out kilometres of mountain takes 3 s alone and 10 s with the whole suite beside it)
  test: { environment: 'node', testTimeout: 60000, include: ['tests/**/*.test.ts'] },
}));

import { defineConfig } from 'vitest/config';

export default defineConfig(({ command }) => ({
  // GitHub Pages serves the build from /Snowboard-Pro-XR/; dev stays at /.
  base: command === 'build' ? '/Snowboard-Pro-XR/' : '/',
  build: {
    // Publish the main ride and both standalone showcase pages.
    rolldownOptions: { input: ['index.html', 'rider.html', 'models.html'] },
  },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
}));

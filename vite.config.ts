import { defineConfig } from 'vitest/config';
export default defineConfig(({ command }) => ({
  // GitHub Pages serves the build from /Snowboard-Pro-XR/; dev stays at /.
  base: command === 'build' ? '/Snowboard-Pro-XR/' : '/',
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
}));

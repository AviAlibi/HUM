import { defineConfig } from 'vitest/config';
import { aliases } from './aliases.config';

export default defineConfig({
  resolve: { alias: { ...aliases.main, ...aliases.renderer } },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});

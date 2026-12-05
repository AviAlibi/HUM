import { resolve } from 'node:path';

// Keep in sync with "paths" in tsconfig.json.
export const aliases = {
  main: { '@main': resolve('src/main'), '@shared': resolve('src/shared') },
  preload: { '@shared': resolve('src/shared') },
  renderer: {
    '@renderer': resolve('src/renderer/src'),
    '@shared': resolve('src/shared'),
  },
};

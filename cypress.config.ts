import { defineConfig } from 'cypress';
import react from '@vitejs/plugin-react';
import { aliases } from './aliases.config';

export default defineConfig({
  allowCypressEnv: false,
  video: false,
  viewportWidth: 1280,
  viewportHeight: 800,
  component: {
    defaultBrowser: process.platform === 'darwin' ? 'chrome' : 'edge',
    specPattern: 'cypress/**/*.cy.tsx',
    supportFile: false,
    devServer: {
      framework: 'react',
      bundler: 'vite',
      viteConfig: {
        configFile: false,
        plugins: [react()],
        resolve: { alias: aliases.renderer },
      },
    },
  },
});

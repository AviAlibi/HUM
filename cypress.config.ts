import { defineConfig } from 'cypress';
import react from '@vitejs/plugin-react';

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
      },
    },
  },
});

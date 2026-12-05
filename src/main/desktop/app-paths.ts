import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const isMac = process.platform === 'darwin';
export const devUrl = process.env['ELECTRON_RENDERER_URL'];
export const iconPath = join(here, '..', '..', 'resources', 'hum.png');
export const trayIconPath = join(
  here,
  '..',
  '..',
  'resources',
  isMac ? 'hum-trayTemplate.png' : 'hum-tray.png',
);
export const preloadPath = join(here, '../preload/index.cjs');
export const rendererDirectory = join(here, '../renderer');

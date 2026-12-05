import { app, Menu, nativeImage, Tray } from 'electron';
import { showLibrary, showSearch } from '@main/windows/window-actions';
import { isMac, trayIconPath } from './app-paths';
import { controller, observe } from './desktop-runtime';

export function createTray(): Tray {
  const icon = nativeImage.createFromPath(trayIconPath);
  if (icon.isEmpty())
    throw new Error('The hum application icon could not be loaded.');
  if (isMac) icon.setTemplateImage(true);
  const tray = new Tray(icon);
  tray.setToolTip('hum');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open hum', click: showLibrary },
      {
        label: 'Show / hide widget',
        click: () => observe(controller().dispatch({ type: 'toggleWidget' })),
      },
      { label: 'Quick search', click: showSearch },
      { type: 'separator' },
      {
        label: 'Play / pause',
        click: () => observe(controller().dispatch({ type: 'togglePlayback' })),
      },
      {
        label: 'Skip',
        click: () => observe(controller().dispatch({ type: 'skip' })),
      },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]),
  );
  tray.on('double-click', showLibrary);
  return tray;
}

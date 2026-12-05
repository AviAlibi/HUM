import { app, Menu } from 'electron';
import { isMac } from './app-paths';

/** macOS expects an application menu; other platforms use the frameless UI. */
export function installApplicationMenu(): void {
  if (!isMac) return;
  app.setAboutPanelOptions({ applicationName: 'hum' });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'hum',
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit', label: 'Quit hum' },
        ],
      },
      { role: 'fileMenu' },
      { role: 'editMenu' },
      { role: 'windowMenu' },
    ]),
  );
}

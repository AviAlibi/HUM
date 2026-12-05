import { BrowserWindow } from 'electron';
import { join } from 'node:path';
import {
  devUrl,
  iconPath,
  isMac,
  preloadPath,
  rendererDirectory,
} from '@main/desktop/app-paths';
import {
  observe,
  report,
  runtime,
  type WindowRole,
} from '@main/desktop/desktop-runtime';
import { closeSearch } from './window-actions';
import { collapsedWidgetHeight, widgetWidth } from './widget-size';

/** Creates a sandboxed window for one renderer role and wires its safety handlers. */
export function createWindow(role: WindowRole): BrowserWindow {
  const floating = role === 'widget' || role === 'search';
  const win = new BrowserWindow({
    title: `hum - ${role}`,
    width: role === 'library' ? 1140 : role === 'search' ? 620 : widgetWidth,
    height:
      role === 'library'
        ? 780
        : role === 'search'
          ? 430
          : collapsedWidgetHeight,
    minWidth: role === 'library' ? 850 : 300,
    minHeight: role === 'library' ? 620 : 100,
    frame: !floating,
    titleBarStyle: role === 'library' ? 'hidden' : 'default',
    ...(role === 'library' && isMac
      ? { trafficLightPosition: { x: 16, y: 19 } }
      : {}),
    ...(role === 'library' && process.platform === 'win32'
      ? {
          titleBarOverlay: {
            color: '#1c1b18',
            symbolColor: '#f1e8d9',
            // Keep the 1px renderer divider below the native controls.
            height: 51,
          },
        }
      : {}),
    resizable: role === 'library',
    maximizable: role === 'library',
    show: false,
    backgroundColor: '#161513',
    icon: iconPath,
    alwaysOnTop: floating,
    skipTaskbar: floating || role === 'audio',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: role !== 'audio',
      autoplayPolicy: 'no-user-gesture-required',
      additionalArguments: [`--hum-role=${role}`],
    },
  });
  if (role !== 'audio') runtime.uiWindows.add(win);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.webContents.on('render-process-gone', (_event, details) => {
    report(
      new Error(
        `${role} renderer stopped (${details.reason}). Restart hum to recover.`,
      ),
    );
  });
  win.on('unresponsive', () =>
    report(new Error(`${role} window is not responding.`)),
  );
  win.on('close', (event) => {
    if (!runtime.quitting && role !== 'audio') {
      event.preventDefault();
      if (role === 'search') closeSearch();
      else win.hide();
    }
  });
  win.on('closed', () => runtime.uiWindows.delete(win));
  const page = role === 'audio' ? 'audio.html' : 'index.html';
  observe(
    devUrl
      ? win.loadURL(`${devUrl}/${page}?view=${role}`)
      : win.loadFile(join(rendererDirectory, page), { query: { view: role } }),
  );
  return win;
}

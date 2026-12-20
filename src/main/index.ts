import { app, dialog, globalShortcut } from 'electron';
import { performance } from 'node:perf_hooks';
import { Controller } from '@main/app/controller';
import { ShortcutManager } from '@main/features/shortcuts/shortcut-manager';
import {
  prepareMusicWorker,
  stopMusicWorker,
} from '@main/features/downloads/music-worker-runtime';
import { errorMessage } from '@shared/utils/error-message';
import { installApplicationMenu } from '@main/desktop/application-menu';
import { createDesktopPorts } from '@main/desktop/create-desktop-ports';
import { observe, runtime } from '@main/desktop/desktop-runtime';
import { createTray } from '@main/desktop/tray';
import { registerAppIpc } from '@main/ipc/app-ipc';
import { cancelOnlineLookups, registerOnlineIpc } from '@main/ipc/online-ipc';
import {
  handleMediaSchemes,
  registerMediaSchemes,
} from '@main/protocol/media-protocol';
import { secureDefaultSession } from '@main/security/session-security';
import { createWindow } from '@main/windows/create-window';
import { showLibrary } from '@main/windows/window-actions';
import { showWidget } from '@main/windows/widget-window';
import {
  cancelWidgetPositionSave,
  placeWidget,
  rememberWidgetPosition,
} from '@main/windows/widget-position';

const dataDirectory =
  process.env['HUM_DATA_DIR'] || process.env['CADENCE_DATA_DIR'];
if (dataDirectory) app.setPath('userData', dataDirectory);
registerMediaSchemes();

function openWindows(): void {
  const { windows } = runtime;
  const library = (windows.library = createWindow('library'));
  const widget = (windows.widget = createWindow('widget'));
  const search = (windows.search = createWindow('search'));
  windows.audio = createWindow('audio');
  placeWidget(widget);
  rememberWidgetPosition(widget);
  widget.once('ready-to-show', () => showWidget(widget));
  library.once('ready-to-show', showLibrary);
  search.on('blur', () => runtime.searchFocus.blur(search));
}

async function start(): Promise<void> {
  const controller = new Controller(
    app.getPath('userData'),
    createDesktopPorts(),
  );
  runtime.controller = controller;
  await controller.initialize();
  const workerStarted = performance.now();
  void prepareMusicWorker().then(
    () =>
      controller.logger.write(
        'info',
        `Music worker ready: ${Math.round(performance.now() - workerStarted)} ms`,
      ),
    (error: unknown) =>
      controller.logger.write(
        'error',
        `Music worker startup failed: ${errorMessage(error)}`,
      ),
  );
  installApplicationMenu();
  secureDefaultSession();
  await handleMediaSchemes();
  registerAppIpc();
  registerOnlineIpc();
  openWindows();
  runtime.tray = createTray();
  controller.shortcuts = new ShortcutManager(globalShortcut, (action) =>
    controller.runShortcut(action),
  );
  await controller.bindShortcuts();
}

/** Persists the session before quitting; keeps hum open if saving fails. */
function shutDown(controller: Controller): void {
  runtime.shutdownStarted = true;
  cancelOnlineLookups();
  cancelWidgetPositionSave();
  observe(
    controller
      .shutdown()
      .then(() => stopMusicWorker())
      .then(() => {
        runtime.quitting = true;
        globalShortcut.unregisterAll();
        runtime.tray?.destroy();
        app.quit();
      })
      .catch((error: unknown) => {
        runtime.shutdownStarted = false;
        showLibrary();
        dialog.showErrorBox(
          'Could not save your session',
          `hum is still open. Resolve the storage error and try quitting again.\n\n${errorMessage(error)}`,
        );
      }),
  );
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showLibrary);
  app.on('activate', showLibrary);
  app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      dialog.showErrorBox(
        'hum could not start',
        `${errorMessage(error)}\n\nSettings and logs: ${app.getPath('userData')}`,
      );
      runtime.quitting = true;
      app.exit(1);
    });
}
app.on('window-all-closed', () => {
  // Closing a visible window hides it; the tray and audio engine stay alive.
});
app.on('before-quit', (event) => {
  const controller = runtime.controller;
  if (runtime.quitting || !controller) return;
  event.preventDefault();
  if (runtime.shutdownStarted) return;
  shutDown(controller);
});

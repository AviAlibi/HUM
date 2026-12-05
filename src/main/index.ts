import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  screen,
  session,
  shell,
  systemPreferences,
  Tray,
} from 'electron';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Controller } from '@main/app/controller';
import { ShortcutManager } from '@main/features/shortcuts/shortcut-manager';
import {
  audioEventSchema,
  commandSchema,
  metadataSuggestionQuerySchema,
  onlineSongQuerySchema,
  type OnlineSongSearchResult,
  type MetadataSuggestionResult,
  type AppState,
} from '@shared/contracts';
import { errorMessage } from '@shared/utils/error-message';
import { mediaResponse } from '@main/protocol/media-response';
import { resizeWindow } from '@main/windows/window-resize';
import { captureForeground } from '@main/windows/foreground';
import { SearchFocus } from '@main/windows/search-focus';

const here = dirname(fileURLToPath(import.meta.url));
const isMac = process.platform === 'darwin';
const iconPath = join(here, '..', '..', 'resources', 'hum.png');
const dataDirectory =
  process.env['HUM_DATA_DIR'] || process.env['CADENCE_DATA_DIR'];
if (dataDirectory) app.setPath('userData', dataDirectory);
const mediaSchemes = ['hum', 'cadence'];
const mediaSources = mediaSchemes.map((scheme) => `${scheme}:`).join(' ');
protocol.registerSchemesAsPrivileged(
  mediaSchemes.map((scheme) => ({
    scheme,
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
    },
  })),
);

let controller: Controller;
let libraryWindow: BrowserWindow | null = null;
let widgetWindow: BrowserWindow | null = null;
let searchWindow: BrowserWindow | null = null;
let audioWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let shutdownStarted = false;
let savePositionTimer: ReturnType<typeof setTimeout> | undefined;
let suggestionAbort: AbortController | null = null;
const onlineSearches = new Map<number, AbortController>();
const uiWindows = new Set<BrowserWindow>();
const devUrl = process.env['ELECTRON_RENDERER_URL'];
const searchFocus = new SearchFocus();

function closeSearch(): void {
  if (!searchWindow) return;
  onlineSearches.get(searchWindow.webContents.id)?.abort();
  onlineSearches.delete(searchWindow.webContents.id);
  try {
    searchFocus.close(searchWindow);
  } catch (error) {
    controller.report(
      new Error(`Quick Add focus restoration failed: ${errorMessage(error)}`),
    );
  }
}

function observe(work: Promise<unknown>): void {
  void work.catch((error: unknown) => {
    // Controller command errors already have UI notices; this also covers window I/O.
    controller?.logger.write('error', errorMessage(error));
  });
}

function makeWindow(
  role: 'library' | 'widget' | 'search' | 'audio',
): BrowserWindow {
  const floating = role === 'widget' || role === 'search';
  const win = new BrowserWindow({
    title: `hum - ${role}`,
    width: role === 'library' ? 1140 : role === 'search' ? 620 : 390,
    height: role === 'library' ? 780 : role === 'search' ? 430 : 176,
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
      preload: join(here, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: role !== 'audio',
      autoplayPolicy: 'no-user-gesture-required',
      additionalArguments: [`--hum-role=${role}`],
    },
  });
  if (role !== 'audio') uiWindows.add(win);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.webContents.on('render-process-gone', (_event, details) => {
    controller.report(
      new Error(
        `${role} renderer stopped (${details.reason}). Restart hum to recover.`,
      ),
    );
  });
  win.on('unresponsive', () =>
    controller.report(new Error(`${role} window is not responding.`)),
  );
  win.on('close', (event) => {
    if (!quitting && role !== 'audio') {
      event.preventDefault();
      if (role === 'search') closeSearch();
      else if (role === 'library') app.quit();
      else win.hide();
    }
  });
  win.on('closed', () => uiWindows.delete(win));
  const page = role === 'audio' ? 'audio.html' : 'index.html';
  const query = `?view=${role}`;
  observe(
    devUrl
      ? win.loadURL(`${devUrl}/${page}${query}`)
      : win.loadFile(join(here, '../renderer', page), {
          query: { view: role },
        }),
  );
  return win;
}

function showLibrary(): void {
  if (libraryWindow?.isMinimized()) libraryWindow.restore();
  libraryWindow?.show();
  libraryWindow?.focus();
}

function showSearch(): void {
  if (!searchWindow) return;
  if (searchWindow.isVisible() && searchWindow.isFocused()) {
    closeSearch();
    return;
  }
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { x, y, width, height } = display.workArea;
  searchWindow.setPosition(
    Math.round(x + (width - 620) / 2),
    Math.round(y + Math.min(height * 0.22, 200)),
  );
  try {
    const window = searchWindow;
    searchFocus.open(
      () => {
        const previous = BrowserWindow.getFocusedWindow();
        if (previous && previous !== window) {
          return () => {
            if (!previous.isDestroyed() && previous.isVisible())
              previous.focus();
          };
        }
        return captureForeground();
      },
      () => {
        window.show();
        window.focus();
        window.webContents.send('search:focus');
      },
    );
  } catch (error) {
    controller.report(
      new Error(`Cannot open Quick Add: ${errorMessage(error)}`),
    );
  }
}

function publish(state: AppState): void {
  for (const win of uiWindows)
    if (!win.isDestroyed()) win.webContents.send('app:state', state);
}

async function start(): Promise<void> {
  controller = new Controller(app.getPath('userData'), {
    publish,
    progress: (progress) => {
      for (const win of uiWindows)
        if (!win.isDestroyed()) win.webContents.send('app:progress', progress);
    },
    audio: (instruction) =>
      audioWindow?.webContents.send('audio:instruction', instruction),
    chooseDirectory: async () => {
      const result = await dialog.showOpenDialog({
        title: 'Choose your music library parent folder',
        properties: ['openDirectory', 'createDirectory'],
      });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    chooseMusic: async () => {
      const result = await dialog.showOpenDialog({
        title: 'Copy songs into your Music folder',
        properties: ['openFile', 'multiSelections'],
        filters: [
          {
            name: 'Audio',
            extensions: [
              'mp3',
              'flac',
              'wav',
              'ogg',
              'opus',
              'm4a',
              'aac',
              'webm',
            ],
          },
        ],
      });
      return result.canceled ? [] : result.filePaths;
    },
    chooseImage: async () => {
      const result = await dialog.showOpenDialog({
        title: 'Choose artwork',
        properties: ['openFile'],
        filters: [
          { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] },
        ],
      });
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    showLibrary,
    openExternal: async (url) => {
      await shell.openExternal(url);
    },
    toggleWidget: () => {
      if (widgetWindow?.isVisible()) widgetWindow.hide();
      else widgetWindow?.showInactive();
    },
    expandWidget: async (expanded) => {
      if (!widgetWindow) return;
      const display = screen.getDisplayMatching(widgetWindow.getBounds());
      const height = Math.min(expanded ? 590 : 176, display.workArea.height);
      const bounds = widgetWindow.getBounds();
      await resizeWindow(
        widgetWindow,
        {
          width: 390,
          height,
          x: Math.max(
            display.workArea.x,
            Math.min(
              bounds.x,
              display.workArea.x + display.workArea.width - 390,
            ),
          ),
          y: Math.max(
            display.workArea.y,
            Math.min(
              bounds.y,
              display.workArea.y + display.workArea.height - height,
            ),
          ),
        },
        systemPreferences.getAnimationSettings().shouldRenderRichAnimation,
      );
    },
    openSearch: showSearch,
    closeSearch,
    openFolder: async (path) => {
      const error = await shell.openPath(path);
      if (error) throw new Error(error);
    },
    quit: () => app.quit(),
  });
  await controller.initialize();
  if (isMac) {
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

  session.defaultSession.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          `default-src 'self'; script-src 'self'${devUrl ? " 'unsafe-inline'" : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' ${mediaSources} data:; media-src ${mediaSources}; connect-src 'self'${devUrl ? ' ws://localhost:* ws://127.0.0.1:*' : ''}; object-src 'none'; base-uri 'none'; frame-src 'none'`,
        ],
      },
    });
  });
  for (const scheme of mediaSchemes)
    await protocol.handle(scheme, async (request) => {
      try {
        const url = new URL(request.url);
        const parts = url.pathname.split('/').filter(Boolean);
        const [kind, encodedId] = parts;
        if (
          url.hostname !== 'media' ||
          parts.length !== 2 ||
          !encodedId ||
          !['GET', 'HEAD'].includes(request.method)
        ) {
          return new Response('Not found', { status: 404 });
        }
        const library = controller.library;
        if (!library)
          return new Response('No library selected', { status: 404 });
        const id = decodeURIComponent(encodedId);
        const path =
          kind === 'track'
            ? await library.trackPath(id)
            : kind === 'artwork'
              ? await library.artworkPath(id)
              : kind === 'image'
                ? await library.imagePath(id)
                : null;
        if (!path) return new Response('Not found', { status: 404 });
        return await mediaResponse(path, request);
      } catch (error) {
        controller.report(
          new Error(`Unable to open media: ${errorMessage(error)}`),
        );
        return new Response('Unable to open media', { status: 404 });
      }
    });

  ipcMain.handle('app:state', (event) => {
    if (!uiWindows.has(BrowserWindow.fromWebContents(event.sender)!))
      throw new Error('Untrusted state request.');
    return controller.snapshot();
  });
  ipcMain.handle('app:command', (event, input: unknown) => {
    if (!uiWindows.has(BrowserWindow.fromWebContents(event.sender)!))
      throw new Error('Untrusted command request.');
    const parsed = commandSchema.safeParse(input);
    if (!parsed.success) {
      controller.report(new Error('Invalid application command.'));
      throw new Error('Invalid application command.');
    }
    return controller.dispatch(parsed.data);
  });
  ipcMain.handle(
    'app:metadata-suggestions',
    async (event, input: unknown): Promise<MetadataSuggestionResult> => {
      if (event.sender !== libraryWindow?.webContents)
        throw new Error('Untrusted metadata suggestion request.');
      const query = metadataSuggestionQuerySchema.parse(input);
      suggestionAbort?.abort();
      const abort = new AbortController();
      suggestionAbort = abort;
      try {
        const matches = await controller.suggestMetadata(query, abort.signal);
        return abort.signal.aborted
          ? { cancelled: true }
          : { cancelled: false, matches };
      } catch (error) {
        if (abort.signal.aborted) return { cancelled: true };
        throw error;
      } finally {
        if (suggestionAbort === abort) suggestionAbort = null;
      }
    },
  );
  ipcMain.on('audio:event', (event, input: unknown) => {
    if (event.sender !== audioWindow?.webContents) return;
    const parsed = audioEventSchema.safeParse(input);
    if (!parsed.success) {
      controller.report(new Error('Invalid audio engine event.'));
      return;
    }
    observe(controller.audioEvent(parsed.data));
  });

  ipcMain.handle(
    'app:online-song-search',
    async (event, input: unknown): Promise<OnlineSongSearchResult> => {
      if (
        event.sender !== libraryWindow?.webContents &&
        event.sender !== searchWindow?.webContents
      )
        throw new Error('Untrusted online song search request.');
      const query = onlineSongQuerySchema.parse(input);
      const senderId = event.sender.id;
      onlineSearches.get(senderId)?.abort();
      const abort = new AbortController();
      onlineSearches.set(senderId, abort);
      try {
        const matches = await controller.searchOnlineSongs(query, abort.signal);
        return abort.signal.aborted
          ? { cancelled: true }
          : { cancelled: false, matches };
      } catch (error) {
        if (abort.signal.aborted) return { cancelled: true };
        throw error;
      } finally {
        if (onlineSearches.get(senderId) === abort)
          onlineSearches.delete(senderId);
      }
    },
  );

  libraryWindow = makeWindow('library');
  widgetWindow = makeWindow('widget');
  searchWindow = makeWindow('search');
  audioWindow = makeWindow('audio');
  const workArea = screen.getPrimaryDisplay().workArea;
  const saved = controller.state.settings.widgetPosition;
  const bounds = saved
    ? screen.getDisplayNearestPoint(saved).workArea
    : workArea;
  widgetWindow.setPosition(
    Math.round(
      Math.max(
        bounds.x,
        Math.min(
          saved?.x ?? bounds.x + bounds.width - 414,
          bounds.x + bounds.width - 390,
        ),
      ),
    ),
    Math.round(
      Math.max(
        bounds.y,
        Math.min(saved?.y ?? bounds.y + 24, bounds.y + bounds.height - 176),
      ),
    ),
  );
  widgetWindow.on('moved', () => {
    clearTimeout(savePositionTimer);
    savePositionTimer = setTimeout(() => {
      const position = widgetWindow?.getPosition();
      if (position?.[0] !== undefined && position[1] !== undefined)
        observe(controller.saveWidgetPosition(position[0], position[1]));
    }, 350);
  });
  widgetWindow.once('ready-to-show', () => widgetWindow?.showInactive());
  libraryWindow.once('ready-to-show', showLibrary);
  searchWindow.on('blur', () => {
    if (searchWindow) searchFocus.blur(searchWindow);
  });

  const icon = nativeImage.createFromPath(
    join(
      here,
      '..',
      '..',
      'resources',
      isMac ? 'hum-trayTemplate.png' : 'hum-tray.png',
    ),
  );
  if (icon.isEmpty())
    throw new Error('The hum application icon could not be loaded.');
  if (isMac) icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip('hum');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open hum', click: showLibrary },
      {
        label: 'Show / hide widget',
        click: () => observe(controller.dispatch({ type: 'toggleWidget' })),
      },
      { label: 'Quick search', click: showSearch },
      { type: 'separator' },
      {
        label: 'Play / pause',
        click: () => observe(controller.dispatch({ type: 'togglePlayback' })),
      },
      {
        label: 'Skip',
        click: () => observe(controller.dispatch({ type: 'skip' })),
      },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]),
  );
  tray.on('double-click', showLibrary);
  controller.shortcuts = new ShortcutManager(globalShortcut, (action) =>
    controller.runShortcut(action),
  );
  await controller.bindShortcuts();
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
      quitting = true;
      app.exit(1);
    });
}
app.on('window-all-closed', () => {
  // Closing a visible window hides it; the tray and audio engine stay alive.
});
app.on('before-quit', (event) => {
  if (quitting || !controller) return;
  event.preventDefault();
  if (shutdownStarted) return;
  shutdownStarted = true;
  suggestionAbort?.abort();
  for (const abort of onlineSearches.values()) abort.abort();
  onlineSearches.clear();
  clearTimeout(savePositionTimer);
  observe(
    controller
      .shutdown()
      .then(() => {
        quitting = true;
        globalShortcut.unregisterAll();
        tray?.destroy();
        app.quit();
      })
      .catch((error: unknown) => {
        shutdownStarted = false;
        showLibrary();
        dialog.showErrorBox(
          'Could not save your session',
          `hum is still open. Resolve the storage error and try quitting again.\n\n${errorMessage(error)}`,
        );
      }),
  );
});

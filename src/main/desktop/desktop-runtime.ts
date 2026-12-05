import type { BrowserWindow, Tray } from 'electron';
import type { Controller } from '@main/app/controller';
import { SearchFocus } from '@main/windows/search-focus';
import { errorMessage } from '@shared/utils/error-message';

export type WindowRole = 'library' | 'widget' | 'search' | 'audio';

/** Mutable Electron shell state shared by the window, IPC and lifecycle modules. */
interface DesktopRuntime {
  controller: Controller | null;
  windows: Record<WindowRole, BrowserWindow | null>;
  /** Windows that render the player UI and may send commands. */
  uiWindows: Set<BrowserWindow>;
  tray: Tray | null;
  quitting: boolean;
  shutdownStarted: boolean;
  suggestionAbort: AbortController | null;
  onlineSearches: Map<number, AbortController>;
  searchFocus: SearchFocus;
}

export const runtime: DesktopRuntime = {
  controller: null,
  windows: { library: null, widget: null, search: null, audio: null },
  uiWindows: new Set(),
  tray: null,
  quitting: false,
  shutdownStarted: false,
  suggestionAbort: null,
  onlineSearches: new Map(),
  searchFocus: new SearchFocus(),
};

export function controller(): Controller {
  if (!runtime.controller) throw new Error('hum has not started yet.');
  return runtime.controller;
}

export function report(error: unknown): void {
  controller().report(error);
}

/** Logs failures of fire-and-forget work. */
export function observe(work: Promise<unknown>): void {
  void work.catch((error: unknown) => {
    // Controller command errors already have UI notices; this also covers window I/O.
    runtime.controller?.logger.write('error', errorMessage(error));
  });
}

export function broadcast(channel: string, payload: unknown): void {
  for (const win of runtime.uiWindows)
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
}

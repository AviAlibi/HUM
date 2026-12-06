import { app, shell } from 'electron';
import { join } from 'node:path';
import type { DesktopPorts } from '@main/app/controller';
import {
  closeSearch,
  expandWidget,
  showLibrary,
  showSearch,
  toggleWidget,
} from '@main/windows/window-actions';
import { broadcast, runtime } from './desktop-runtime';
import {
  chooseImageFile,
  chooseLibraryDirectory,
  chooseMusicFiles,
} from './file-dialogs';

/** Connects the controller to Electron windows, dialogs and the OS shell. */
export function createDesktopPorts(): DesktopPorts {
  return {
    suggestedLibraryRoot: join(app.getPath('music'), 'Hum Library'),
    publish: (state) => broadcast('app:state', state),
    progress: (progress) => broadcast('app:progress', progress),
    audio: (instruction) =>
      runtime.windows.audio?.webContents.send('audio:instruction', instruction),
    chooseDirectory: chooseLibraryDirectory,
    chooseMusic: chooseMusicFiles,
    chooseImage: chooseImageFile,
    showLibrary,
    openExternal: async (url) => {
      await shell.openExternal(url);
    },
    toggleWidget,
    expandWidget,
    openSearch: showSearch,
    closeSearch,
    openFolder: async (path) => {
      const error = await shell.openPath(path);
      if (error) throw new Error(error);
    },
    quit: () => app.quit(),
  };
}

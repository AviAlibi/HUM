import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppState,
  AudioApi,
  AudioInstruction,
  DesktopApi,
  PlaybackProgress,
} from '../shared/contracts';

const role = process.argv
  .find(
    (argument) =>
      argument.startsWith('--hum-role=') ||
      argument.startsWith('--cadence-role='),
  )
  ?.split('=')[1];
if (role === 'audio') {
  const api: AudioApi = {
    send: (event) => ipcRenderer.send('audio:event', event),
    onInstruction: (listener) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        instruction: AudioInstruction,
      ): void => listener(instruction);
      ipcRenderer.on('audio:instruction', handler);
      return () => {
        ipcRenderer.removeListener('audio:instruction', handler);
      };
    },
  };
  contextBridge.exposeInMainWorld('audioEngine', api);
} else {
  const api: DesktopApi = {
    platform: process.platform,
    getState: () => ipcRenderer.invoke('app:state'),
    execute: (command) => ipcRenderer.invoke('app:command', command),
    suggestMetadata: (query) =>
      ipcRenderer.invoke('app:metadata-suggestions', query),
    searchOnlineSongs: (query) =>
      ipcRenderer.invoke('app:online-song-search', query),
    onState: (listener) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        state: AppState,
      ): void => listener(state);
      ipcRenderer.on('app:state', handler);
      return () => {
        ipcRenderer.removeListener('app:state', handler);
      };
    },
    onProgress: (listener) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        progress: PlaybackProgress,
      ): void => listener(progress);
      ipcRenderer.on('app:progress', handler);
      return () => {
        ipcRenderer.removeListener('app:progress', handler);
      };
    },
  };
  contextBridge.exposeInMainWorld('desktop', api);
  contextBridge.exposeInMainWorld('searchFocus', {
    subscribe: (listener: () => void) => {
      ipcRenderer.on('search:focus', listener);
      return () => {
        ipcRenderer.removeListener('search:focus', listener);
      };
    },
  });
}

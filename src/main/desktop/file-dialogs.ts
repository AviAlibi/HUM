import { app, dialog } from 'electron';

const audioExtensions = [
  'mp3',
  'flac',
  'wav',
  'ogg',
  'opus',
  'm4a',
  'aac',
  'webm',
];

export async function chooseLibraryDirectory(): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    title: 'Choose your music library parent folder',
    defaultPath: app.getPath('music'),
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

export async function chooseMusicFiles(): Promise<string[]> {
  const result = await dialog.showOpenDialog({
    title: 'Copy songs into your Music folder',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Audio', extensions: audioExtensions }],
  });
  return result.canceled ? [] : result.filePaths;
}

export async function chooseImageFile(): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    title: 'Choose artwork',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
  });
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

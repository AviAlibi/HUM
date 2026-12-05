import { readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { playlistSchema, type Playlist } from '@shared/contracts';
import { errorMessage } from '@shared/utils/error-message';
import { readJson } from '@main/infrastructure/storage/json-file';
import { containedPath, imageExtensions } from './library-paths';

/** Rejects playlists whose songs or artwork point outside the library. */
export function validatePlaylistPaths(
  root: string,
  musicDirectory: string,
  playlist: Playlist,
): void {
  for (const path of playlist.tracks) containedPath(musicDirectory, path);
  if (playlist.image) {
    containedPath(root, playlist.image);
    if (!imageExtensions.has(extname(playlist.image).toLowerCase())) {
      throw new Error('Playlist images must be PNG, JPEG or WebP.');
    }
  }
}

/** Reads the pre-SQLite `Playlists/*.json` files, skipping invalid ones with a warning. */
export async function readLegacyPlaylists(
  root: string,
  musicDirectory: string,
  warn: (message: string) => void,
): Promise<Playlist[]> {
  const playlists: Playlist[] = [];
  const files = new Map<string, string>();
  for (const entry of await readdir(join(root, 'Playlists'), {
    withFileTypes: true,
  })) {
    if (!entry.isFile() || extname(entry.name).toLowerCase() !== '.json')
      continue;
    const file = join(root, 'Playlists', entry.name);
    try {
      const playlist = await readJson(file, playlistSchema);
      if (!playlist) continue;
      validatePlaylistPaths(root, musicDirectory, playlist);
      if (files.has(playlist.id))
        throw new Error(`Duplicate playlist ID ${playlist.id}`);
      files.set(playlist.id, file);
      playlists.push(playlist);
    } catch (error) {
      warn(`Playlist ${entry.name} was not loaded: ${errorMessage(error)}`);
    }
  }
  return playlists;
}

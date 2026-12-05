import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';
import { parseFile } from 'music-metadata';
import type { TrackMetadata } from '@shared/contracts';
import { errorMessage } from '@shared/utils/error-message';
import type { ScannedSong } from '@main/infrastructure/database/app-database';

export interface ReadSong {
  song: ScannedSong;
  cover?: Buffer;
}

export const songId = (relativePath: string) =>
  createHash('sha256').update(relativePath).digest('hex');

/**
 * Reads tags from one audio file. Unreadable tags fall back to the filename,
 * and the user's saved overrides always win over the file's own tags.
 */
export async function readSongFile(
  path: string,
  relativePath: string,
  metadata: TrackMetadata,
  warn: (message: string) => void,
  signal?: AbortSignal,
): Promise<ReadSong> {
  const id = songId(relativePath);
  let title = basename(path, extname(path));
  let artist = 'Unknown artist';
  let album = '';
  let duration = 0;
  let artists: string[] = [];
  let albumArtist = '';
  let cover: Buffer | undefined;
  try {
    const tags = await parseFile(path, { duration: true, skipCovers: false });
    title = tags.common.title || title;
    artist = tags.common.artist || artist;
    album = tags.common.album || '';
    duration = tags.format.duration ?? 0;
    artists = tags.common.artists ?? [artist];
    albumArtist = tags.common.albumartist || artist;
    const picture = tags.common.picture?.[0];
    if (picture) cover = Buffer.from(picture.data);
  } catch (error) {
    signal?.throwIfAborted();
    warn(`Could not read metadata for ${relativePath}: ${errorMessage(error)}`);
  }
  const details = metadata.tracks[id];
  const performers = [
    ...new Set(artists.map((name) => name.trim()).filter(Boolean)),
  ];
  const song: ScannedSong = {
    id,
    relativePath,
    title: details?.title ?? title,
    artists: details
      ? [details.artist || 'Unknown artist']
      : performers.length
        ? performers
        : [artist],
    album: details?.album ?? album,
    albumArtist:
      details?.album !== undefined
        ? details.artist || 'Unknown artist'
        : albumArtist || artist,
    duration,
  };
  return cover ? { song, cover } : { song };
}

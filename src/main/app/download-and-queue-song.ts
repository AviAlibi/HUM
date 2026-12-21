import { realpath } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import type { CommandOf, Track } from '@shared/contracts';
import { errorMessage } from '@shared/utils/error-message';
import type { Library } from '@main/features/library/library';
import { portablePath } from '@main/features/library/library-paths';
import {
  downloadSong,
  type DownloadProgress,
} from '@main/features/downloads/song-downloader';
import type { ControllerContext } from './controller-context';

type DownloadCommand = CommandOf<'downloadSong'>;

function progressMessage(
  command: DownloadCommand,
  progress: DownloadProgress,
): string {
  if (progress.status === 'preparing')
    return `Preparing to download ${command.title}...`;
  if (progress.status === 'searching')
    return `Searching for ${command.title}...`;
  if (progress.status === 'finished')
    return `Converting ${command.title} to MP3...`;
  const percent =
    progress.percentage !== undefined && Number.isFinite(progress.percentage)
      ? ` ${Math.min(100, Math.max(0, Math.floor(progress.percentage)))}%`
      : '';
  return `Downloading ${command.title}${percent}...`;
}

/** Imports the saved file and adds it to the requested destination. */
async function importDownloadedSong(
  app: ControllerContext,
  command: DownloadCommand,
  library: Library,
  savedPath: string,
  existing: Set<string>,
  signal: AbortSignal,
): Promise<Track> {
  signal.throwIfAborted();
  if (app.library !== library)
    throw new Error(
      `${command.title} was saved to the previous library, but the music directory changed before it could be added.`,
    );
  await library.scan([savedPath], signal, { includeExcluded: true });
  app.refreshLibraryState();
  const relativePath = portablePath(
    await realpath(library.musicDirectory),
    savedPath,
  );
  let imported = library.tracks.find(
    (song) => song.relativePath === relativePath,
  );
  if (!imported)
    throw new Error(
      `${command.title} was downloaded but could not be added to the library.`,
    );
  if (!existing.has(imported.id)) {
    const trackId = imported.id;
    await library.updateTrackDetails(trackId, command);
    app.refreshLibraryState();
    imported = library.tracks.find((song) => song.id === trackId);
    if (!imported)
      throw new Error('The downloaded song is no longer in the library.');
  }
  signal.throwIfAborted();
  if (command.playlistId) {
    const playlist = library.playlists.find(
      (item) => item.id === command.playlistId,
    );
    if (!playlist) {
      app.publish();
      throw new Error(
        `${command.title} was added to the library, but its playlist no longer exists.`,
      );
    }
    await library.savePlaylist({
      id: playlist.id,
      name: playlist.name,
      description: playlist.description,
      tracks: [...playlist.tracks, imported.relativePath],
    });
    app.refreshLibraryState();
    app.publish();
    return imported;
  }
  if (!app.queue.current && app.queue.upcoming.length === 0) {
    app.queue.playNow(imported.id);
    await app.playback.loadCurrent(true);
  } else {
    app.queue.append(imported.id, 'end');
  }
  await app.saveSession();
  app.publish();
  return imported;
}

/** Saves online artwork for the new song unless it changed during the lookup. */
async function attachArtwork(
  app: ControllerContext,
  library: Library,
  track: Track,
  noticeId: string,
  signal: AbortSignal,
  destination: 'playlist' | 'queue',
): Promise<boolean> {
  try {
    const image = await app.artworkJobs.findArtwork(track, signal);
    if (!image) return false;
    await app.serial(
      async () => {
        signal.throwIfAborted();
        if (app.library !== library)
          throw new Error('The music directory changed during artwork lookup.');
        const current = library.tracks.find((song) => song.id === track.id);
        if (!current)
          throw new Error('The song was removed during artwork lookup.');
        if (
          current.title !== track.title ||
          current.artistId !== track.artistId ||
          current.albumId !== track.albumId
        )
          throw new Error('The song details changed during artwork lookup.');
        if (app.artworkJobs.needsArtwork(library, current))
          await library.storeOnlineImage('song', track.id, image);
        app.refreshLibraryState();
        app.publish();
      },
      (error) => app.notices.update(noticeId, errorMessage(error), 'error'),
    );
    return true;
  } catch (error) {
    signal.throwIfAborted();
    throw new Error(
      `Added ${track.title} to the ${destination}, but artwork lookup failed: ${errorMessage(error)}`,
      { cause: error },
    );
  }
}

/**
 * Downloads an online song, imports it, adds it to a playlist or queue and
 * then fetches artwork, reporting each step in one updating notice.
 * `onQueued` fires as soon as the song has reached its destination.
 */
export async function downloadAndQueueSong(
  app: ControllerContext,
  command: DownloadCommand,
  noticeId: string,
  onQueued: () => void,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  const update = (message: string) =>
    app.notices.update(noticeId, message, 'info', true);
  const destination = command.playlistId ? 'playlist' : 'queue';
  update(`Preparing to download ${command.title}...`);
  const library = app.requireLibrary();
  const existing = new Set(library.tracks.map((track) => track.id));
  const savedPath = await downloadSong(
    command,
    library,
    (progress) => update(progressMessage(command, progress)),
    signal,
    (level, message) => app.logger.write(level, message),
  );
  update(`Reading song data for ${command.title}...`);
  const importStarted = performance.now();
  const track = await app.serial(
    () =>
      importDownloadedSong(app, command, library, savedPath, existing, signal),
    (error) => app.notices.update(noticeId, errorMessage(error), 'error'),
  );
  app.logger.write(
    'info',
    `Download import: ${Math.round(performance.now() - importStarted)} ms`,
  );
  onQueued();
  update(`Finding artwork for ${track.title}...`);
  const artworkStarted = performance.now();
  let artworkFound: boolean;
  try {
    artworkFound =
      !app.artworkJobs.needsArtwork(library, track) ||
      (await attachArtwork(app, library, track, noticeId, signal, destination));
  } finally {
    app.logger.write(
      'info',
      `Download artwork: ${Math.round(performance.now() - artworkStarted)} ms`,
    );
  }
  if (!artworkFound) {
    app.notices.update(
      noticeId,
      `Added ${track.title} to the ${destination}. No matching cover found.`,
      'error',
    );
    return;
  }
  app.notices.update(
    noticeId,
    `Added ${track.title} to the ${destination}. Song data and artwork are ready.`,
  );
}

import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { sessionSchema, type Session } from '@shared/contracts';
import { readJson } from '@main/infrastructure/storage/json-file';
import { Library } from '@main/features/library/library';
import type { ControllerContext } from './controller-context';

/** Pre-SQLite JSON files were stored per library under the app data folder. */
function legacyLibraryFile(
  dataDirectory: string,
  root: string,
  directory: 'sessions' | 'track-metadata',
): string {
  const key = createHash('sha256').update(root).digest('hex');
  return join(dataDirectory, directory, `${key}.json`);
}

async function readSavedSession(
  app: ControllerContext,
  library: Library,
): Promise<Session | null> {
  const key = `queue:${library.libraryId}`;
  let session = app.database.read(key, sessionSchema);
  if (!session) {
    session = await readJson(
      legacyLibraryFile(app.dataDirectory, library.root, 'sessions'),
      sessionSchema,
    );
    if (session) app.database.write(key, session);
  }
  return session;
}

/** Switches to the music folder at `root`, restoring its saved queue. */
export async function openLibrary(
  app: ControllerContext,
  root: string,
): Promise<void> {
  if (app.library?.root === root) {
    await rescanLibrary(app);
    return;
  }
  const { state, queue } = app;
  state.busy = true;
  app.artworkJobs.cancel();
  app.publish();
  try {
    const library = new Library(
      root,
      (message) => app.notices.add(message, 'error'),
      legacyLibraryFile(app.dataDirectory, root, 'track-metadata'),
      app.database,
    );
    await library.initialize();
    await library.scan();
    const session = await readSavedSession(app, library);
    await app.saveSession();
    await app.saveSettings({ ...state.settings, libraryRoot: root });
    app.playback.stop('library-changed');
    app.library = library;
    app.logger.setDirectory(join(root, 'logs'));
    queue.current = null;
    queue.upcoming = [];
    queue.loopQueue = false;
    queue.playlistPlayback = null;
    if (session) {
      const missing = queue.restore(
        session,
        new Set(library.tracks.map((track) => track.id)),
      );
      if (missing)
        app.notices.add(
          `${missing} missing song(s) removed from the restored queue.`,
          'error',
        );
    }
    app.refreshLibraryState();
    if (queue.current)
      await app.playback.loadCurrent(false, session?.position ?? 0);
    await app.saveSession();
    if (state.settings.automaticArtwork) app.artworkJobs.start(undefined, true);
    app.logger.write(
      'info',
      `Loaded library: ${root} (${library.tracks.length} songs)`,
    );
  } finally {
    state.busy = false;
    app.publish();
  }
}

/** Rescans the current library and drops queue entries whose songs are gone. */
export async function rescanLibrary(app: ControllerContext): Promise<void> {
  const library = app.requireLibrary();
  const { state, queue } = app;
  app.artworkJobs.cancel();
  state.busy = true;
  app.publish();
  try {
    await library.scan();
    app.refreshLibraryState();
    const oldCurrent = queue.current?.id;
    const missing = queue.restore(
      queue.snapshot(state.position),
      new Set(library.tracks.map((track) => track.id)),
    );
    if (oldCurrent && !queue.current) app.playback.stop();
    if (missing)
      app.notices.add(
        `${missing} missing song(s) removed from the queue.`,
        'error',
      );
    await app.saveSession();
    if (state.settings.automaticArtwork) app.artworkJobs.start(undefined, true);
  } finally {
    state.busy = false;
    app.publish();
  }
}

import { validateArtworkPage } from '@main/features/artwork/deezer-urls';
import { openLibrary, rescanLibrary } from '../library-session';
import type { CommandHandlers } from './command-handler';

type LibraryCommand =
  | 'chooseRoot'
  | 'useSuggestedRoot'
  | 'rescan'
  | 'updateTrackDetails'
  | 'findArtwork'
  | 'cancelArtwork'
  | 'setAutomaticArtwork'
  | 'openArtworkSource'
  | 'chooseEntityImage'
  | 'removeTrack'
  | 'importMusic'
  | 'openLibraryFolder';

/** Songs, artwork and the music folder itself. */
export const libraryCommands: CommandHandlers<LibraryCommand> = {
  async chooseRoot(app) {
    const root = await app.ports.chooseDirectory();
    if (root) await openLibrary(app, root);
    return 'done';
  },
  async useSuggestedRoot(app) {
    if (app.state.settings.libraryRoot)
      throw new Error('A music directory is already selected.');
    await openLibrary(app, app.ports.suggestedLibraryRoot);
    return 'done';
  },
  async rescan(app) {
    await rescanLibrary(app);
    return 'done';
  },
  async updateTrackDetails(app, command) {
    const library = app.requireLibrary();
    await library.updateTrackDetails(command.trackId, command);
    app.refreshLibraryState();
    return 'done';
  },
  async findArtwork(app, command) {
    app.artworkJobs.start(command.trackId);
    return 'done';
  },
  async cancelArtwork(app) {
    app.artworkJobs.cancel();
    return 'done';
  },
  async setAutomaticArtwork(app, command) {
    await app.saveSettings({
      ...app.state.settings,
      automaticArtwork: command.enabled,
    });
    if (!command.enabled) app.artworkJobs.cancel();
    else if (app.library && !app.artworkJobs.running)
      app.artworkJobs.start(undefined, true);
    return 'done';
  },
  async openArtworkSource(app, command) {
    const image = app.database.image(
      app.requireLibrary().libraryId,
      command.imageId,
    );
    if (image?.provider !== 'deezer' || !image.sourcePage)
      throw new Error('This image has no online artwork source.');
    await app.ports.openExternal(validateArtworkPage(image.sourcePage));
    return 'done';
  },
  async chooseEntityImage(app, command) {
    const path = await app.ports.chooseImage();
    if (path) {
      await app
        .requireLibrary()
        .setEntityImage(command.entity, command.id, path);
      app.refreshLibraryState();
    }
    return 'done';
  },
  async removeTrack(app, command) {
    const { queue } = app;
    const library = app.requireLibrary();
    await library.removeTrack(command.trackId);
    app.state.tracks = library.tracks;
    queue.upcoming = queue.upcoming.filter(
      (entry) => entry.trackId !== command.trackId,
    );
    queue.removePlaylistEntries((entry) => entry.trackId !== command.trackId);
    if (queue.current?.trackId === command.trackId) {
      const autoplay = app.playback.desiredPlaying;
      queue.advance(false);
      await app.playback.loadCurrent(autoplay);
    }
    return 'persistQueue';
  },
  async importMusic(app) {
    const library = app.requireLibrary();
    const paths = await app.ports.chooseMusic();
    if (!paths.length) return 'done';
    try {
      const count = await library.importFiles(paths);
      app.notices.add(`Imported ${count} song(s).`);
    } finally {
      await rescanLibrary(app);
    }
    return 'done';
  },
  async openLibraryFolder(app) {
    await app.ports.openFolder(app.requireLibrary().root);
    return 'done';
  },
};

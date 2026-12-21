import type { CommandHandlers } from './command-handler';

type PlaylistCommand =
  | 'savePlaylist'
  | 'choosePlaylistImage'
  | 'deletePlaylist'
  | 'addTrackToPlaylist'
  | 'appendPlaylist'
  | 'playPlaylist'
  | 'setPlaylistShuffle';

/** Maps a playlist's song paths to current library track IDs. */
function trackIdsByPath(tracks: { relativePath: string; id: string }[]) {
  return new Map(tracks.map((track) => [track.relativePath, track.id]));
}

/** Editing playlists and playing them through the queue. */
export const playlistCommands: CommandHandlers<PlaylistCommand> = {
  async savePlaylist(app, command) {
    const library = app.requireLibrary();
    let tracks = command.tracks;
    if (command.baseTracks) {
      if (!command.id) throw new Error('Cannot merge an unsaved playlist.');
      const current = app.playlist(command.id);
      if (
        command.baseTracks.length > current.tracks.length ||
        command.baseTracks.some((path, index) => current.tracks[index] !== path)
      )
        throw new Error(
          'This playlist changed while you were editing it. Reopen it and try again.',
        );
      tracks = [...tracks, ...current.tracks.slice(command.baseTracks.length)];
    }
    await library.savePlaylist({ ...command, tracks });
    app.state.playlists = library.playlists;
    app.state.images = app.database.images(library.libraryId);
    return 'done';
  },
  async choosePlaylistImage(app, command) {
    app.playlist(command.playlistId);
    const path = await app.ports.chooseImage();
    if (path) {
      const library = app.requireLibrary();
      await library.setPlaylistImage(command.playlistId, path);
      app.state.playlists = library.playlists;
    }
    return 'done';
  },
  async deletePlaylist(app, command) {
    const library = app.requireLibrary();
    await library.deletePlaylist(command.playlistId);
    app.state.playlists = library.playlists;
    return 'done';
  },
  async addTrackToPlaylist(app, command) {
    const library = app.requireLibrary();
    const playlist = app.playlist(command.playlistId);
    const track = library.tracks.find((item) => item.id === command.trackId);
    if (!track) throw new Error('Song not found. Rescan the library.');
    await library.savePlaylist({
      id: playlist.id,
      name: playlist.name,
      description: playlist.description,
      tracks: [...playlist.tracks, track.relativePath],
    });
    app.state.playlists = library.playlists;
    return 'done';
  },
  async appendPlaylist(app, command) {
    const playlist = app.playlist(command.playlistId);
    const byPath = trackIdsByPath(app.requireLibrary().tracks);
    const ids = playlist.tracks.map((path) => byPath.get(path));
    if (ids.some((id) => !id))
      throw new Error(
        'This playlist contains missing songs. Edit it or rescan the library.',
      );
    for (const id of ids) if (id) app.queue.append(id, 'end');
    return 'persistQueue';
  },
  async playPlaylist(app, command) {
    const library = app.requireLibrary();
    const playlist = app.playlist(command.playlistId);
    const byPath = trackIdsByPath(library.tracks);
    if (
      command.startIndex !== undefined &&
      !byPath.has(playlist.tracks[command.startIndex] ?? '')
    ) {
      throw new Error(
        'Playlist song not found. Edit the playlist or rescan the library.',
      );
    }
    const songs = playlist.tracks.flatMap((path, playlistIndex) => {
      const id = byPath.get(path);
      return id ? [{ trackId: id, playlistIndex }] : [];
    });
    const startIndex =
      command.startIndex === undefined
        ? undefined
        : songs.findIndex((song) => song.playlistIndex === command.startIndex);
    app.queue.playPlaylist(
      playlist.id,
      songs,
      startIndex,
      command.shuffle ?? false,
      command.loop ?? false,
    );
    await app.playback.loadCurrent(true);
    if (songs.length < playlist.tracks.length)
      app.notices.add(
        `Skipped ${playlist.tracks.length - songs.length} missing song(s) in the playlist.`,
        'error',
      );
    return 'persistQueue';
  },
  async setPlaylistShuffle(app, command) {
    app.queue.setPlaylistShuffle(command.playlistId, command.enabled);
    return 'persistQueue';
  },
};

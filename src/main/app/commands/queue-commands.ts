import type { CommandHandlers } from './command-handler';

type QueueCommand =
  | 'append'
  | 'playNow'
  | 'togglePlayback'
  | 'skip'
  | 'removeCurrent'
  | 'removeNext'
  | 'removeEntry'
  | 'moveEntry'
  | 'clearQueue'
  | 'setLoopQueue'
  | 'seek'
  | 'volume';

/** The play queue and transport controls. */
export const queueCommands: CommandHandlers<QueueCommand> = {
  async append(app, command) {
    if (!app.requireLibrary().tracks.some((t) => t.id === command.trackId))
      throw new Error('Song not found.');
    app.queue.append(command.trackId, command.placement);
    return 'persistQueue';
  },
  async playNow(app, command) {
    if (!app.requireLibrary().tracks.some((t) => t.id === command.trackId))
      throw new Error('Song not found.');
    app.queue.playNow(command.trackId);
    await app.playback.loadCurrent(true);
    return 'persistQueue';
  },
  async togglePlayback(app) {
    await app.playback.togglePlayback();
    return 'persistQueue';
  },
  async skip(app) {
    app.queue.advance();
    await app.playback.loadCurrent(true);
    return 'persistQueue';
  },
  async removeCurrent(app) {
    const { queue } = app;
    if (queue.current) {
      const id = queue.current.id;
      queue.removePlaylistEntries((entry) => entry.id !== id);
    }
    queue.advance(false);
    await app.playback.loadCurrent(true);
    return 'persistQueue';
  },
  async removeNext(app) {
    const next = app.queue.upcoming[0];
    if (next) app.queue.remove(next.id);
    return 'persistQueue';
  },
  async removeEntry(app, command) {
    app.queue.remove(command.entryId);
    return 'persistQueue';
  },
  async moveEntry(app, command) {
    app.queue.move(command.entryId, command.direction);
    return 'persistQueue';
  },
  async clearQueue(app) {
    app.queue.upcoming = [];
    app.queue.playlistPlayback = null;
    app.queue.loopQueue = false;
    return 'persistQueue';
  },
  async setLoopQueue(app, command) {
    app.requireLibrary();
    app.queue.loopQueue = command.enabled;
    return 'persistQueue';
  },
  async seek(app, command) {
    const { state } = app;
    if (!app.queue.current) return 'done';
    app.playback.history.accumulate();
    state.position = Math.min(command.position, state.duration);
    app.playback.sendAudio('seek', { position: state.position });
    return 'persistQueue';
  },
  async volume(app, command) {
    await app.saveSettings({ ...app.state.settings, volume: command.volume });
    app.playback.sendAudio('volume', { volume: command.volume });
    return 'done';
  },
};

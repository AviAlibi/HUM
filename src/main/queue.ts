import { randomInt, randomUUID } from 'node:crypto';
import type {
  PlaylistPlayback,
  QueueEntry,
  Session,
} from '../shared/contracts';

function shuffled<T extends QueueEntry>(entries: T[]): T[] {
  const result = [...entries];
  for (let index = result.length - 1; index > 0; index--) {
    const target = randomInt(index + 1);
    [result[index], result[target]] = [result[target]!, result[index]!];
  }
  return result;
}

export class PlaybackQueue {
  loopQueue = false;
  current: QueueEntry | null = null;
  upcoming: QueueEntry[] = [];
  playlistPlayback: PlaylistPlayback | null = null;

  append(
    trackId: string,
    placement: 'beforeSuggestion' | 'end' = 'beforeSuggestion',
  ): void {
    const entry: QueueEntry = { id: randomUUID(), trackId, source: 'manual' };
    const suggestionIndex = this.upcoming.findIndex(
      (item) => item.source === 'suggestion',
    );
    this.upcoming.splice(
      placement === 'end' || suggestionIndex < 0
        ? this.upcoming.length
        : suggestionIndex,
      0,
      entry,
    );
  }

  playNow(trackId: string): void {
    this.playlistPlayback = null;
    this.current = { id: randomUUID(), trackId, source: 'manual' };
  }

  playPlaylist(
    playlistId: string,
    songs: { trackId: string; playlistIndex: number }[],
    startIndex: number | undefined,
    shuffle: boolean,
    loop: boolean,
  ): void {
    const index =
      startIndex ?? (shuffle && songs.length ? randomInt(songs.length) : 0);
    if (!songs.length || index >= songs.length || index < 0)
      throw new Error('Playlist song not found.');
    const entries = songs.map(
      ({ trackId, playlistIndex }): PlaylistPlayback['entries'][number] => ({
        id: randomUUID(),
        trackId,
        playlistIndex,
        source: 'manual',
      }),
    );
    this.playlistPlayback = { playlistId, entries, shuffled: shuffle };
    this.loopQueue = loop;
    this.current = entries[index]!;
    this.upcoming = shuffle
      ? shuffled(entries.filter((_, position) => position !== index))
      : entries.slice(index + 1);
  }

  setPlaylistShuffle(playlistId: string, enabled: boolean): void {
    const playback = this.playlistPlayback;
    if (!playback || playback.playlistId !== playlistId)
      throw new Error('This playlist is not playing.');
    playback.shuffled = enabled;
    if (enabled) this.upcoming = shuffled(this.upcoming);
    else {
      const order = new Map(
        playback.entries.map((entry, index) => [entry.id, index]),
      );
      this.upcoming.sort(
        (a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity),
      );
    }
  }

  advance(recycle = this.loopQueue): void {
    if (recycle && this.playlistPlayback) {
      if (!this.upcoming.length) {
        this.upcoming = this.playlistPlayback.shuffled
          ? shuffled(this.playlistPlayback.entries)
          : [...this.playlistPlayback.entries];
      }
    } else if (recycle && this.current) this.upcoming.push(this.current);
    this.current = this.upcoming.shift() ?? null;
  }

  remove(entryId: string): void {
    this.upcoming = this.upcoming.filter((entry) => entry.id !== entryId);
    this.removePlaylistEntries((entry) => entry.id !== entryId);
  }

  removePlaylistEntries(keep: (entry: QueueEntry) => boolean): void {
    if (!this.playlistPlayback) return;
    this.playlistPlayback.entries = this.playlistPlayback.entries.filter(keep);
    if (!this.playlistPlayback.entries.length) this.playlistPlayback = null;
  }

  move(entryId: string, direction: 'up' | 'down'): void {
    const index = this.upcoming.findIndex((entry) => entry.id === entryId);
    const target = index + (direction === 'up' ? -1 : 1);
    const entry = this.upcoming[index];
    if (!entry || target < 0 || target >= this.upcoming.length) return;
    this.upcoming.splice(index, 1);
    entry.source = 'manual';
    this.upcoming.splice(target, 0, entry);
  }

  restore(session: Session, available: Set<string>): number {
    this.loopQueue = session.loopQueue;
    let missing = 0;
    this.current =
      session.current && available.has(session.current.trackId)
        ? session.current
        : null;
    if (session.current && !this.current) missing++;
    this.upcoming = session.upcoming.filter((entry) => {
      if (available.has(entry.trackId)) return true;
      missing++;
      return false;
    });
    this.playlistPlayback = session.playlistPlayback
      ? {
          ...session.playlistPlayback,
          entries: [...session.playlistPlayback.entries],
        }
      : null;
    this.removePlaylistEntries((entry) => available.has(entry.trackId));
    return missing;
  }

  snapshot(position: number): Session {
    return {
      version: 1,
      loopQueue: this.loopQueue,
      current: this.current,
      upcoming: this.upcoming,
      position,
      ...(this.playlistPlayback
        ? { playlistPlayback: this.playlistPlayback }
        : {}),
    };
  }
}

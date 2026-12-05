import { describe, expect, it, vi } from 'vitest';
import { PlaybackQueue } from './playback-queue';
import { randomUUID } from 'node:crypto';
import { sessionSchema } from '@shared/contracts';

vi.mock('node:crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:crypto')>()),
  randomInt: vi.fn(() => 0),
}));

const playlistSongs = (...ids: string[]) =>
  ids.map((trackId, playlistIndex) => ({ trackId, playlistIndex }));

describe('PlaybackQueue', () => {
  it('starts at the selected occurrence, stops at the end, and loops the entire playlist when enabled', () => {
    const queue = new PlaybackQueue();
    queue.append('unrelated');
    queue.playPlaylist(
      randomUUID(),
      playlistSongs('a', 'b', 'a', 'c'),
      2,
      false,
      false,
    );
    const selected = queue.current;
    expect(selected?.trackId).toBe('a');
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual(['c']);
    queue.advance();
    queue.advance();
    expect(queue.current).toBeNull();

    queue.playPlaylist(
      randomUUID(),
      playlistSongs('a', 'b', 'a', 'c'),
      2,
      false,
      true,
    );
    queue.advance();
    queue.advance();
    expect(queue.current?.trackId).toBe('a');
    expect(queue.current?.id).not.toBe(selected?.id);
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual([
      'b',
      'a',
      'c',
    ]);
    queue.loopQueue = false;
    for (let index = 0; index < 4; index++) queue.advance();
    expect(queue.current).toBeNull();
  });

  it('shuffles remaining occurrences without replacing the current song, and restores playlist order when disabled', () => {
    const queue = new PlaybackQueue();
    const id = randomUUID();
    queue.playPlaylist(id, playlistSongs('a', 'b', 'c', 'd'), 1, true, true);
    const current = queue.current;
    expect(current?.trackId).toBe('b');
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual([
      'c',
      'd',
      'a',
    ]);
    queue.setPlaylistShuffle(id, false);
    expect(queue.current).toEqual(current);
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual([
      'a',
      'c',
      'd',
    ]);
    queue.setPlaylistShuffle(id, true);
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual([
      'c',
      'd',
      'a',
    ]);
    for (let index = 0; index < 4; index++) queue.advance();
    expect(queue.current?.trackId).toBe('b');
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual([
      'c',
      'd',
      'a',
    ]);
  });

  it('persists playlist playback and keeps removed or unavailable occurrences out of later loops', () => {
    const previous = new PlaybackQueue();
    previous.playPlaylist(
      randomUUID(),
      playlistSongs('a', 'b', 'a', 'missing'),
      1,
      false,
      true,
    );
    const removed = previous.upcoming[0]!;
    previous.remove(removed.id);
    const queue = new PlaybackQueue();
    queue.restore(
      sessionSchema.parse(previous.snapshot(5)),
      new Set(['a', 'b']),
    );
    expect(
      queue.playlistPlayback?.entries.map((entry) => entry.trackId),
    ).toEqual(['a', 'b']);
    queue.advance();
    expect(queue.current?.trackId).toBe('a');
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual(['b']);
    queue.playNow('other');
    expect(queue.playlistPlayback).toBeNull();
  });

  it('cycles entries in order without merging duplicate songs', () => {
    const queue = new PlaybackQueue();
    queue.append('a');
    queue.append('a');
    queue.append('b');
    const entries = [...queue.upcoming];
    queue.loopQueue = true;
    queue.advance();
    for (let cycle = 0; cycle < 2; cycle++) {
      for (const entry of entries) {
        expect(queue.current).toEqual(entry);
        queue.advance();
      }
    }
    expect(queue.current).toEqual(entries[0]);
    expect(queue.upcoming).toEqual(entries.slice(1));
  });

  it('repeats a single entry but stops after looping is disabled', () => {
    const queue = new PlaybackQueue();
    queue.loopQueue = true;
    queue.advance();
    expect(queue.current).toBeNull();
    queue.playNow('a');
    const entry = queue.current;
    queue.advance();
    expect(queue.current).toEqual(entry);
    expect(queue.upcoming).toEqual([]);
    queue.loopQueue = false;
    queue.advance();
    expect(queue.current).toBeNull();
  });

  it('restores looping and defaults legacy sessions to non-looping', () => {
    const previous = new PlaybackQueue();
    previous.playNow('a');
    previous.append('b');
    previous.loopQueue = true;
    const queue = new PlaybackQueue();
    queue.restore(previous.snapshot(5), new Set(['a', 'b']));
    queue.advance();
    expect(queue.current?.trackId).toBe('b');
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual(['a']);
    const { loopQueue: _, ...legacy } = previous.snapshot(5);
    queue.restore(sessionSchema.parse(legacy), new Set(['a', 'b']));
    queue.advance();
    expect(queue.upcoming).toEqual([]);
    queue.advance();
    expect(queue.current).toBeNull();
  });

  it('distinguishes duplicate songs by entry ID and removes only the requested entry', () => {
    const queue = new PlaybackQueue();
    queue.append('song');
    queue.append('song');
    const [first, second] = queue.upcoming;
    expect(first?.id).not.toBe(second?.id);
    queue.remove(first!.id);
    expect(queue.upcoming).toEqual([second]);
  });

  it('advances to the next entry and becomes idle when exhausted', () => {
    const queue = new PlaybackQueue();
    queue.append('a');
    queue.append('b');
    queue.advance();
    expect(queue.current?.trackId).toBe('a');
    queue.advance();
    expect(queue.current?.trackId).toBe('b');
    queue.advance();
    expect(queue.current).toBeNull();
  });

  it('keeps restored legacy suggestions after manually prioritized additions', () => {
    const queue = new PlaybackQueue();
    queue.playNow('current');
    queue.upcoming.push({
      id: randomUUID(),
      trackId: 'a',
      source: 'suggestion',
    });
    queue.append('b');
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual(['b', 'a']);
    expect(queue.upcoming.map((entry) => entry.source)).toEqual([
      'manual',
      'suggestion',
    ]);
  });

  it('appends quick-add songs after every existing entry, including a suggestion', () => {
    const queue = new PlaybackQueue();
    queue.playNow('current');
    queue.append('manual');
    queue.upcoming.push({
      id: randomUUID(),
      trackId: 'suggested',
      source: 'suggestion',
    });
    queue.append('quick-first', 'end');
    queue.append('quick-second', 'end');
    expect(queue.current?.trackId).toBe('current');
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual([
      'manual',
      'suggested',
      'quick-first',
      'quick-second',
    ]);
  });

  it('appends to an empty queue without starting playback', () => {
    const queue = new PlaybackQueue();
    queue.append('quick', 'end');
    expect(queue.current).toBeNull();
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual(['quick']);
  });

  it('turns an explicitly reordered suggestion into a manual selection', () => {
    const queue = new PlaybackQueue();
    queue.append('a');
    queue.upcoming.push({
      id: randomUUID(),
      trackId: 'b',
      source: 'suggestion',
    });
    queue.move(queue.upcoming[1]!.id, 'up');
    expect(
      queue.upcoming.map((entry) => [entry.trackId, entry.source]),
    ).toEqual([
      ['b', 'manual'],
      ['a', 'manual'],
    ]);
  });

  it('ignores boundary reorders and unknown entries', () => {
    const queue = new PlaybackQueue();
    queue.append('a');
    queue.move(queue.upcoming[0]!.id, 'up');
    queue.move(queue.upcoming[0]!.id, 'down');
    queue.move('unknown', 'up');
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual(['a']);
  });

  it('restores available songs, reporting each missing occurrence', () => {
    const previous = new PlaybackQueue();
    previous.playNow('missing');
    previous.append('present');
    previous.append('missing');
    const queue = new PlaybackQueue();
    expect(queue.restore(previous.snapshot(10), new Set(['present']))).toBe(2);
    expect(queue.current).toBeNull();
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual(['present']);
  });
});

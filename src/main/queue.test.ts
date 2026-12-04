import { describe, expect, it } from 'vitest';
import { PlaybackQueue } from './queue';

describe('PlaybackQueue', () => {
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

  it('places manual additions before a suggestion and preserves them on reroll', () => {
    const queue = new PlaybackQueue();
    queue.playNow('current');
    queue.suggest(['current', 'a', 'b', 'c'], () => 0);
    queue.append('b');
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual(['b', 'a']);
    queue.suggest(['current', 'a', 'b', 'c'], () => 0);
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual(['b', 'c']);
    expect(queue.upcoming.map((entry) => entry.source)).toEqual([
      'manual',
      'suggestion',
    ]);
  });

  it('does not destroy the existing queue when no alternative suggestion exists', () => {
    const queue = new PlaybackQueue();
    queue.playNow('a');
    queue.suggest(['a', 'b']);
    const before = [...queue.upcoming];
    expect(() => queue.suggest(['a', 'b'])).toThrow('No other songs');
    expect(queue.upcoming).toEqual(before);
  });

  it('appends quick-add songs after every existing entry, including a suggestion', () => {
    const queue = new PlaybackQueue();
    queue.playNow('current');
    queue.append('manual');
    queue.suggest(['suggested']);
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

  it('replaces a suggestion in place without moving tail additions on reroll', () => {
    const queue = new PlaybackQueue();
    queue.append('manual');
    queue.suggest(['suggested']);
    queue.append('quick', 'end');
    const [manual, , quick] = queue.upcoming;
    queue.suggest(['manual', 'suggested', 'quick', 'replacement']);
    expect(queue.upcoming.map((entry) => entry.trackId)).toEqual([
      'manual',
      'replacement',
      'quick',
    ]);
    expect(queue.upcoming[0]).toBe(manual);
    expect(queue.upcoming[2]).toBe(quick);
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
    queue.suggest(['b', 'c'], () => 0);
    queue.move(queue.upcoming[1]!.id, 'up');
    queue.suggest(['a', 'b', 'c', 'd'], () => 0);
    expect(
      queue.upcoming.map((entry) => [entry.trackId, entry.source]),
    ).toEqual([
      ['b', 'manual'],
      ['a', 'manual'],
      ['c', 'suggestion'],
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

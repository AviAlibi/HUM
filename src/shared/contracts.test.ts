import { describe, expect, it } from 'vitest';
import {
  commandSchema,
  searchTracks,
  settingsSchema,
  defaultShortcuts,
  type Track,
} from './contracts';

describe('shared boundaries', () => {
  it('reads legacy settings without restoring the retired reroll shortcut', () => {
    const settings = settingsSchema.parse({
      volume: 0.35,
      shortcuts: {
        ...defaultShortcuts,
        openSearch: 'Control+Alt+J',
        rerollNext: 'Control+Alt+R',
      },
    });
    expect(settings.volume).toBe(0.35);
    expect(settings.shortcuts).toEqual({
      ...defaultShortcuts,
      openSearch: 'Control+Alt+J',
    });
    expect(commandSchema.safeParse({ type: 'rerollNext' }).success).toBe(false);
  });
  it('searches title, artist, album and relative filename using all query terms', () => {
    const tracks: Track[] = [
      {
        id: '1',
        title: 'Night Drive',
        artist: 'Example Artist',
        album: 'Focus',
        relativePath: 'album/01.wav',
        duration: 20,
      },
      {
        id: '2',
        title: 'Morning',
        artist: 'Another',
        album: 'Focus',
        relativePath: '02.wav',
        duration: 20,
      },
    ];
    expect(
      searchTracks(tracks, '  NIGHT artist ').map((track) => track.id),
    ).toEqual(['1']);
    expect(searchTracks(tracks, 'album/01')).toEqual([tracks[0]]);
    expect(searchTracks(tracks, '')).toEqual(tracks);
    expect(searchTracks(tracks, 'night another')).toEqual([]);
  });

  it('rejects invalid IPC actions and non-finite or out-of-range values', () => {
    for (const input of [
      { type: 'deleteFile', path: 'music' },
      { type: 'volume', volume: 2 },
      { type: 'seek', position: -1 },
      { type: 'seek', position: Infinity },
      { type: 'removeEntry', entryId: 'not-an-id' },
      { type: 'append', trackId: 'song', placement: 'next' },
      { type: 'updateTrackDetails', trackId: 'song', title: '  ', artist: '' },
      {
        type: 'updateTrackDetails',
        trackId: 'song',
        title: 'Song',
        artist: 'a'.repeat(201),
      },
    ])
      expect(commandSchema.safeParse(input).success).toBe(false);
  });
});

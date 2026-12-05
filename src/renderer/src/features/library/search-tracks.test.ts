import { describe, expect, it } from 'vitest';
import type { Track } from '@shared/contracts';
import { searchTracks } from './search-tracks';

describe('searchTracks', () => {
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
});

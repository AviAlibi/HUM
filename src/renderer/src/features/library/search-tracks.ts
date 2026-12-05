import type { Track } from '@shared/contracts';

/** Matches songs containing every query word in their title, artist, album or path. */
export function searchTracks(tracks: Track[], query: string): Track[] {
  const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  return tracks.filter((track) => {
    const text =
      `${track.title} ${track.artist} ${track.album} ${track.relativePath}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

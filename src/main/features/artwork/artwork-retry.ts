import { z } from 'zod';
import type { Track } from '@shared/contracts';

/**
 * Songs without a cover match are not searched again automatically for a day,
 * unless the details used for the search have changed since.
 */
export const artworkRetrySchema = z.object({
  signature: z.string(),
  retryAt: z.number(),
});
export type ArtworkRetry = z.infer<typeof artworkRetrySchema>;

export const artworkRetryDelay = 24 * 60 * 60 * 1000;

export const artworkRetryKey = (libraryId: string, trackId: string) =>
  `artwork-retry:${libraryId}:${trackId}`;

export const artworkRetrySignature = (
  track: Pick<Track, 'title' | 'album' | 'duration'>,
  artist: string,
) =>
  JSON.stringify([
    'plain-search',
    track.title,
    artist,
    track.album,
    track.duration,
  ]);

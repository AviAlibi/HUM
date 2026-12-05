import { z } from 'zod';
import { normalizeText } from '../utils/normalize-text';

export const metadataSuggestionQuerySchema = z.object({
  field: z.enum(['title', 'artist', 'album']),
  query: z.string().trim().min(2).max(200),
});
export type MetadataSuggestionQuery = z.infer<
  typeof metadataSuggestionQuerySchema
>;
export interface MetadataSuggestion {
  id: string;
  source: 'library' | 'deezer';
  title: string;
  artist: string;
  album: string;
}
export type MetadataSuggestionResult =
  { cancelled: true } | { cancelled: false; matches: MetadataSuggestion[] };
export const onlineSongQuerySchema = z.string().trim().min(2).max(200);
export interface OnlineSong {
  provider: 'deezer';
  id: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  sourceUrl: string;
}
export type OnlineSongSearchResult =
  { cancelled: true } | { cancelled: false; matches: OnlineSong[] };
export type OnlineSongHandler = (song: OnlineSong) => Promise<void>;

/** Identifies the same recording across the catalog and the local library. */
export function recordingKey(
  song: Pick<OnlineSong, 'title' | 'artist'>,
): string {
  return JSON.stringify([song.title, song.artist].map(normalizeText));
}

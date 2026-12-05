import { z } from 'zod';

export const deezerRecordingSchema = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  title_short: z.string().optional(),
  title_version: z.string().optional(),
  duration: z.number().nonnegative(),
  artist: z.object({
    id: z.number().int().positive(),
    name: z.string(),
  }),
  album: z.object({
    id: z.number().int().positive(),
    title: z.string(),
    cover_big: z.string().nullable().optional(),
  }),
});
export const deezerArtistSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
});
export const deezerAlbumSchema = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  artist: deezerArtistSchema,
});
export const deezerErrorSchema = z.object({
  error: z.object({ message: z.string(), code: z.number().optional() }),
});

export type DeezerRecording = z.infer<typeof deezerRecordingSchema>;
export type DeezerArtist = z.infer<typeof deezerArtistSchema>;
export type DeezerAlbum = z.infer<typeof deezerAlbumSchema>;

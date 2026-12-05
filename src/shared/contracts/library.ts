import { z } from 'zod';

export const trackSchema = z.object({
  id: z.string(),
  relativePath: z.string(),
  title: z.string(),
  artist: z.string(),
  album: z.string(),
  duration: z.number().nonnegative(),
  artistId: z.string().optional(),
  artistIds: z.array(z.string()).optional(),
  albumId: z.string().nullable().optional(),
  imageId: z.string().nullable().optional(),
  createdAt: z.iso.datetime().optional(),
  updatedAt: z.iso.datetime().optional(),
});
export type Track = z.infer<typeof trackSchema>;
export const trackDetailsSchema = z.object({
  title: z.string().trim().min(1).max(200),
  artist: z.string().trim().max(200),
  album: z.string().trim().max(200).optional(),
});
export const imageSchema = z.object({
  id: z.uuid(),
  relativePath: z.string(),
  mimeType: z.string(),
  sha256: z.string(),
  provider: z.literal('deezer').nullable().optional(),
  sourceUrl: z.url().nullable().optional(),
  sourcePage: z.url().nullable().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ImageAsset = z.infer<typeof imageSchema>;
export const artistSchema = z.object({
  id: z.string(),
  name: z.string(),
  imageId: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Artist = z.infer<typeof artistSchema>;
export const albumSchema = z.object({
  id: z.string(),
  artistId: z.string(),
  title: z.string(),
  imageId: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Album = z.infer<typeof albumSchema>;
export const trackMetadataSchema = z.object({
  version: z.literal(1),
  tracks: z.record(z.string().regex(/^[a-f0-9]{64}$/), trackDetailsSchema),
  removedTrackIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).default([]),
});
export type TrackMetadata = z.infer<typeof trackMetadataSchema>;
export const playlistSchema = z.object({
  version: z.literal(1),
  id: z.uuid(),
  name: z.string().trim().min(1).max(100),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  image: z.string().nullable(),
  description: z.string().max(2000),
  tracks: z.array(z.string().min(1)).max(100_000),
  imageId: z.string().nullable().optional(),
});
export type Playlist = z.infer<typeof playlistSchema>;

/** URL served by the main process's privileged media protocol. */
export function mediaUrl(
  kind: 'track' | 'artwork' | 'image',
  id: string,
): string {
  return `hum://media/${kind}/${encodeURIComponent(id)}`;
}

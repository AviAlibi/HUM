import { z } from 'zod';

export const queueEntrySchema = z.object({
  id: z.uuid(),
  trackId: z.string(),
  source: z.enum(['manual', 'suggestion']),
});
export type QueueEntry = z.infer<typeof queueEntrySchema>;
const playlistPlaybackSchema = z.object({
  playlistId: z.uuid(),
  entries: z
    .array(
      queueEntrySchema.extend({
        playlistIndex: z.number().int().nonnegative(),
      }),
    )
    .min(1),
  shuffled: z.boolean(),
});
export type PlaylistPlayback = z.infer<typeof playlistPlaybackSchema>;
export const sessionSchema = z.object({
  version: z.literal(1),
  loopQueue: z.boolean().default(false),
  current: queueEntrySchema.nullable(),
  upcoming: z.array(queueEntrySchema),
  position: z.number().nonnegative(),
  playlistPlayback: playlistPlaybackSchema.optional(),
});
export type Session = z.infer<typeof sessionSchema>;
export type PlaybackStatus =
  'idle' | 'loading' | 'playing' | 'paused' | 'error';

export const audioEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({
    type: z.literal('progress'),
    playbackId: z.number(),
    position: z.number().nonnegative(),
    duration: z.number().nonnegative(),
  }),
  z.object({ type: z.literal('ended'), playbackId: z.number() }),
  z.object({ type: z.literal('playing'), playbackId: z.number() }),
  z.object({ type: z.literal('paused'), playbackId: z.number() }),
  z.object({ type: z.literal('waiting'), playbackId: z.number() }),
  z.object({
    type: z.literal('error'),
    playbackId: z.number(),
    message: z.string(),
  }),
]);
export type AudioEvent = z.infer<typeof audioEventSchema>;
export interface AudioInstruction {
  type: 'load' | 'play' | 'pause' | 'seek' | 'volume' | 'stop';
  playbackId: number;
  url?: string;
  position?: number;
  volume?: number;
  autoplay?: boolean;
}

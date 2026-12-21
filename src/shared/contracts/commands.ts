import { z } from 'zod';
import { trackDetailsSchema } from './library';
import { shortcutsSchema } from './settings';

/** Every action a renderer may request; validated again in the main process. */
export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('chooseRoot') }),
  z.object({ type: z.literal('useSuggestedRoot') }),
  z.object({ type: z.literal('rescan') }),
  z.object({ type: z.literal('importMusic') }),
  trackDetailsSchema.extend({
    type: z.literal('downloadSong'),
    playlistId: z.uuid().optional(),
  }),
  trackDetailsSchema.extend({
    type: z.literal('updateTrackDetails'),
    trackId: z.string(),
  }),
  z.object({
    type: z.literal('append'),
    trackId: z.string(),
    placement: z.enum(['beforeSuggestion', 'end']).optional(),
  }),
  z.object({ type: z.literal('playNow'), trackId: z.string() }),
  z.object({ type: z.literal('removeTrack'), trackId: z.string() }),
  z.object({
    type: z.literal('chooseEntityImage'),
    entity: z.literal('song'),
    id: z.string(),
  }),
  z.object({ type: z.literal('findArtwork'), trackId: z.string().optional() }),
  z.object({ type: z.literal('cancelArtwork') }),
  z.object({ type: z.literal('setAutomaticArtwork'), enabled: z.boolean() }),
  z.object({ type: z.literal('openArtworkSource'), imageId: z.uuid() }),
  z.object({ type: z.literal('removeEntry'), entryId: z.uuid() }),
  z.object({
    type: z.literal('moveEntry'),
    entryId: z.uuid(),
    direction: z.enum(['up', 'down']),
  }),
  z.object({ type: z.literal('togglePlayback') }),
  z.object({ type: z.literal('skip') }),
  z.object({ type: z.literal('removeCurrent') }),
  z.object({ type: z.literal('removeNext') }),
  z.object({ type: z.literal('clearQueue') }),
  z.object({ type: z.literal('setLoopQueue'), enabled: z.boolean() }),
  z.object({ type: z.literal('seek'), position: z.number().nonnegative() }),
  z.object({ type: z.literal('volume'), volume: z.number().min(0).max(1) }),
  z.object({ type: z.literal('saveShortcuts'), shortcuts: shortcutsSchema }),
  z.object({
    type: z.literal('savePlaylist'),
    id: z.uuid().optional(),
    name: z.string().trim().min(1).max(100),
    description: z.string().max(2000),
    tracks: z.array(z.string()),
    baseTracks: z.array(z.string()).optional(),
  }),
  z.object({ type: z.literal('choosePlaylistImage'), playlistId: z.uuid() }),
  z.object({ type: z.literal('deletePlaylist'), playlistId: z.uuid() }),
  z.object({ type: z.literal('appendPlaylist'), playlistId: z.uuid() }),
  z.object({
    type: z.literal('playPlaylist'),
    playlistId: z.uuid(),
    startIndex: z.number().int().nonnegative().optional(),
    shuffle: z.boolean().optional(),
    loop: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('setPlaylistShuffle'),
    playlistId: z.uuid(),
    enabled: z.boolean(),
  }),
  z.object({
    type: z.literal('addTrackToPlaylist'),
    playlistId: z.uuid(),
    trackId: z.string(),
  }),
  z.object({ type: z.literal('showLibrary') }),
  z.object({ type: z.literal('toggleWidget') }),
  z.object({ type: z.literal('expandWidget'), expanded: z.boolean() }),
  z.object({ type: z.literal('openSearch') }),
  z.object({ type: z.literal('closeSearch') }),
  z.object({ type: z.literal('dismissNotice'), id: z.string() }),
  z.object({ type: z.literal('openLibraryFolder') }),
  z.object({ type: z.literal('quit') }),
]);
export type Command = z.infer<typeof commandSchema>;
export type CommandOf<T extends Command['type']> = Extract<
  Command,
  { type: T }
>;

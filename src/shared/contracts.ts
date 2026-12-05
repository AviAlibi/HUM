import { z } from 'zod';

export const shortcutActions = [
  'togglePlayback',
  'skip',
  'removeCurrent',
  'removeNext',
  'clearQueue',
  'toggleWidget',
  'openSearch',
] as const;
export type ShortcutAction = (typeof shortcutActions)[number];
export const shortcutLabels: Record<ShortcutAction, string> = {
  togglePlayback: 'Play / pause',
  skip: 'Skip current song',
  removeCurrent: 'Remove current song',
  removeNext: 'Remove next song',
  clearQueue: 'Clear upcoming queue',
  toggleWidget: 'Show / hide widget',
  openSearch: 'Quick song search',
};
export const defaultShortcuts: Record<ShortcutAction, string> = {
  togglePlayback: 'CommandOrControl+Alt+Space',
  skip: 'CommandOrControl+Alt+Right',
  removeCurrent: '',
  removeNext: '',
  clearQueue: '',
  toggleWidget: 'CommandOrControl+Alt+W',
  openSearch: 'CommandOrControl+Alt+K',
};
export const shortcutsSchema = z.record(
  z.enum(shortcutActions),
  z.string().max(100),
);
const storedShortcutsSchema = z.preprocess((value) => {
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'rerollNext' in value
  ) {
    return Object.fromEntries(
      Object.entries(value).filter(([key]) => key !== 'rerollNext'),
    );
  }
  return value;
}, shortcutsSchema);
export const settingsSchema = z.object({
  version: z.literal(1).default(1),
  libraryRoot: z.string().nullable().default(null),
  volume: z.number().min(0).max(1).default(0.7),
  automaticArtwork: z.boolean().default(false),
  shortcuts: storedShortcutsSchema.default(defaultShortcuts),
  widgetPosition: z
    .object({ x: z.number(), y: z.number() })
    .nullable()
    .default(null),
});
export type Settings = z.infer<typeof settingsSchema>;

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
export interface AppState {
  loopQueue: boolean;
  playlistPlayback: PlaylistPlayback | null;
  artists: Artist[];
  albums: Album[];
  images: ImageAsset[];
  settings: Settings;
  tracks: Track[];
  playlists: Playlist[];
  current: QueueEntry | null;
  upcoming: QueueEntry[];
  status: PlaybackStatus;
  position: number;
  duration: number;
  playbackId: number;
  busy: boolean;
  artworkBusy: boolean;
  notices: {
    id: string;
    message: string;
    level: 'error' | 'info';
    pending?: boolean;
  }[];
}
export type PlaybackProgress = Pick<
  AppState,
  'position' | 'duration' | 'status' | 'playbackId'
>;

export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('chooseRoot') }),
  z.object({ type: z.literal('rescan') }),
  z.object({ type: z.literal('importMusic') }),
  trackDetailsSchema.extend({
    type: z.literal('downloadSong'),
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
  z.object({
    type: z.literal('openOnlineSong'),
    songId: z.number().int().positive(),
  }),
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
export interface DesktopApi {
  readonly platform: string;
  getState(): Promise<AppState>;
  execute(command: Command): Promise<void>;
  suggestMetadata(
    query: MetadataSuggestionQuery,
  ): Promise<MetadataSuggestionResult>;
  searchOnlineSongs(query: string): Promise<OnlineSongSearchResult>;
  onState(listener: (state: AppState) => void): () => void;
  onProgress(listener: (progress: PlaybackProgress) => void): () => void;
}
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
export function recordingKey(
  song: Pick<OnlineSong, 'title' | 'artist'>,
): string {
  return JSON.stringify(
    [song.title, song.artist].map((value) =>
      value
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, ''),
    ),
  );
}
export interface AudioApi {
  send(event: AudioEvent): void;
  onInstruction(listener: (instruction: AudioInstruction) => void): () => void;
}

export function mediaUrl(
  kind: 'track' | 'artwork' | 'image',
  id: string,
): string {
  return `hum://media/${kind}/${encodeURIComponent(id)}`;
}

export function searchTracks(tracks: Track[], query: string): Track[] {
  const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  return tracks.filter((track) => {
    const text =
      `${track.title} ${track.artist} ${track.album} ${track.relativePath}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

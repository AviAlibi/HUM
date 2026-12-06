import type { Command } from './commands';
import type { Album, Artist, ImageAsset, Playlist, Track } from './library';
import type {
  MetadataSuggestionQuery,
  MetadataSuggestionResult,
  OnlineSongSearchResult,
} from './online-catalog';
import type {
  AudioEvent,
  AudioInstruction,
  PlaybackStatus,
  PlaylistPlayback,
  QueueEntry,
} from './playback';
import type { Settings } from './settings';

export interface Notice {
  id: string;
  message: string;
  level: 'error' | 'info';
  pending?: boolean;
}

/** Snapshot published from the main process to every UI window. */
export interface AppState {
  suggestedLibraryRoot: string;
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
  /** Song downloads that are running or waiting their turn. */
  activeDownloads: number;
  notices: Notice[];
}
export type PlaybackProgress = Pick<
  AppState,
  'position' | 'duration' | 'status' | 'playbackId'
>;

/** API exposed by the preload bridge to UI windows as `window.desktop`. */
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

/** API exposed by the preload bridge to the hidden audio window. */
export interface AudioApi {
  send(event: AudioEvent): void;
  onInstruction(listener: (instruction: AudioInstruction) => void): () => void;
}

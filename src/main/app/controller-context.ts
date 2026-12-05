import type { AppState, Playlist, Settings } from '@shared/contracts';
import type { AppDatabase } from '@main/infrastructure/database/app-database';
import type { Logger } from '@main/infrastructure/logging/logger';
import type { Library } from '@main/features/library/library';
import type { PlaybackQueue } from '@main/features/playback/playback-queue';
import type { ShortcutManager } from '@main/features/shortcuts/shortcut-manager';
import type { ArtworkClient } from '@main/features/artwork/artwork-client';
import type { DesktopPorts } from './desktop-ports';
import type { NoticeCenter } from './notice-center';
import type { SerialRunner } from './serial-queue';
import type { PlaybackSession } from './playback-session';
import type { ArtworkJobs } from './artwork-jobs';

/**
 * The controller internals shared by its collaborators (playback, artwork,
 * downloads, library loading and command handlers). Only the main process
 * sees this; the renderer talks to the controller through IPC commands.
 */
export interface ControllerContext {
  readonly dataDirectory: string;
  readonly state: AppState;
  readonly queue: PlaybackQueue;
  readonly database: AppDatabase;
  readonly logger: Logger;
  readonly ports: DesktopPorts;
  readonly artworkClient: ArtworkClient;
  readonly notices: NoticeCenter;
  readonly playback: PlaybackSession;
  readonly artworkJobs: ArtworkJobs;
  readonly serial: SerialRunner;
  readonly closed: boolean;
  readonly appSessionId: string | null;
  library: Library | null;
  shortcuts: ShortcutManager | null;
  requireLibrary(): Library;
  playlist(id: string): Playlist;
  refreshLibraryState(): void;
  publish(): void;
  report(error: unknown): void;
  saveSession(): Promise<void>;
  saveSettings(settings?: Settings): Promise<void>;
}

import { join } from 'node:path';
import {
  settingsSchema,
  type AppState,
  type AudioEvent,
  type Command,
  type MetadataSuggestionQuery,
  type Playlist,
  type Settings,
  type ShortcutAction,
} from '@shared/contracts';
import { errorMessage } from '@shared/utils/error-message';
import { AppDatabase } from '@main/infrastructure/database/app-database';
import { Logger } from '@main/infrastructure/logging/logger';
import { readJson } from '@main/infrastructure/storage/json-file';
import { ArtworkClient } from '@main/features/artwork/artwork-client';
import type { Library } from '@main/features/library/library';
import { PlaybackQueue } from '@main/features/playback/playback-queue';
import type { ShortcutManager } from '@main/features/shortcuts/shortcut-manager';
import type { ControllerContext } from './controller-context';
import type { DesktopPorts } from './desktop-ports';
import { NoticeCenter } from './notice-center';
import { createSerialQueue, type SerialRunner } from './serial-queue';
import { PlaybackSession } from './playback-session';
import { ArtworkJobs } from './artwork-jobs';
import { SongDownloadQueue } from './song-download-queue';
import { openLibrary } from './library-session';
import { isWindowCommand, runCommand, type QueuedCommand } from './commands';

export type { DesktopPorts } from './desktop-ports';

/**
 * The main-process application core. Every renderer action arrives here as a
 * validated command. State-changing commands run one at a time through the
 * serial queue; window commands and downloads run beside it so the UI never
 * waits on long work.
 */
export class Controller implements ControllerContext {
  readonly queue = new PlaybackQueue();
  readonly logger: Logger;
  readonly database: AppDatabase;
  readonly notices: NoticeCenter;
  readonly playback: PlaybackSession;
  readonly artworkJobs: ArtworkJobs;
  readonly serial: SerialRunner = createSerialQueue((error) =>
    this.report(error),
  );
  library: Library | null = null;
  shortcuts: ShortcutManager | null = null;
  state: AppState = {
    suggestedLibraryRoot: '',
    loopQueue: false,
    playlistPlayback: null,
    settings: settingsSchema.parse({}),
    tracks: [],
    playlists: [],
    artists: [],
    albums: [],
    images: [],
    current: null,
    upcoming: [],
    status: 'idle',
    position: 0,
    duration: 0,
    playbackId: 0,
    busy: false,
    artworkBusy: false,
    activeDownloads: 0,
    notices: [],
  };
  private downloads: SongDownloadQueue;
  private shuttingDown = false;
  private isClosed = false;
  private sessionId: string | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;

  constructor(
    readonly dataDirectory: string,
    readonly ports: DesktopPorts,
    readonly artworkClient = new ArtworkClient(),
  ) {
    this.state.suggestedLibraryRoot = ports.suggestedLibraryRoot;
    this.logger = new Logger(join(dataDirectory, 'logs'));
    this.database = new AppDatabase(join(dataDirectory, 'hum.sqlite'));
    this.notices = new NoticeCenter(this);
    this.playback = new PlaybackSession(this);
    this.artworkJobs = new ArtworkJobs(this);
    this.downloads = new SongDownloadQueue(this);
  }

  get closed(): boolean {
    return this.isClosed;
  }

  get appSessionId(): string | null {
    return this.sessionId;
  }

  async initialize(): Promise<void> {
    this.state.settings =
      this.database.read('settings', settingsSchema) ??
      (await readJson(
        join(this.dataDirectory, 'settings.json'),
        settingsSchema,
      )) ??
      settingsSchema.parse({});
    this.database.write('settings', this.state.settings);
    this.sessionId = this.database.startAppSession();
    this.heartbeat = setInterval(() => {
      void this.serial(async () => {
        if (this.isClosed) return;
        if (this.sessionId) this.database.heartbeat(this.sessionId);
        this.playback.history.checkpoint();
      }).catch(() => {
        /* serial reports persistence errors. */
      });
    }, 30_000);
    this.heartbeat.unref();
    const root = this.state.settings.libraryRoot;
    if (root) {
      try {
        await openLibrary(this, root);
      } catch (error) {
        this.report(error);
      }
    }
    this.publish();
  }

  snapshot(): AppState {
    return {
      ...this.state,
      loopQueue: this.queue.loopQueue,
      playlistPlayback: this.queue.playlistPlayback,
      current: this.queue.current,
      upcoming: [...this.queue.upcoming],
    };
  }

  publish(): void {
    this.ports.publish(this.snapshot());
  }

  report(error: unknown): void {
    this.notices.add(errorMessage(error), 'error');
  }

  dispatch(command: Command): Promise<void> {
    if (isWindowCommand(command))
      return this.execute(command).then(
        () => this.publish(),
        (error: unknown) => {
          this.report(error);
          throw error;
        },
      );
    if (command.type === 'downloadSong') {
      if (this.isClosed || this.shuttingDown) {
        const error = new Error('The player is shutting down.');
        this.report(error);
        return Promise.reject(error);
      }
      return this.downloads.enqueue(command);
    }
    return this.serial(async () => {
      await this.execute(command);
      this.publish();
    });
  }

  private async execute(command: QueuedCommand): Promise<void> {
    if ((await runCommand(this, command)) === 'persistQueue')
      await this.saveSession();
  }

  async bindShortcuts(): Promise<void> {
    try {
      this.shortcuts?.apply(this.state.settings.shortcuts);
    } catch (error) {
      this.report(error);
    }
  }

  runShortcut(action: ShortcutAction): void {
    void this.dispatch({ type: action }).catch(() => {
      // dispatch() already reports command errors to the UI and log.
    });
  }

  requireLibrary(): Library {
    if (!this.library) throw new Error('Choose a music directory first.');
    return this.library;
  }

  playlist(id: string): Playlist {
    const playlist = this.requireLibrary().playlists.find(
      (item) => item.id === id,
    );
    if (!playlist) throw new Error('Playlist not found.');
    return playlist;
  }

  refreshLibraryState(): void {
    const library = this.requireLibrary();
    this.state.tracks = library.tracks;
    this.state.playlists = library.playlists;
    this.state.artists = this.database.artists(library.libraryId);
    this.state.albums = this.database.albums(library.libraryId);
    this.state.images = this.database.images(library.libraryId);
  }

  async saveSettings(settings: Settings = this.state.settings): Promise<void> {
    this.database.write('settings', settings);
    this.state.settings = settings;
  }

  async saveSession(): Promise<void> {
    if (this.library)
      this.database.write(
        `queue:${this.library.libraryId}`,
        this.queue.snapshot(this.state.position),
      );
  }

  async suggestMetadata(query: MetadataSuggestionQuery, signal: AbortSignal) {
    if (this.isClosed) throw new Error('The player has shut down.');
    return this.artworkClient.suggest(query, signal);
  }

  async searchOnlineSongs(query: string, signal: AbortSignal) {
    if (this.isClosed) throw new Error('The player has shut down.');
    return this.artworkClient.searchSongs(query, signal);
  }

  audioEvent(event: AudioEvent): Promise<void> {
    return this.serial(async () => {
      if (this.isClosed) return;
      await this.playback.handleAudioEvent(event);
    });
  }

  saveWidgetPosition(x: number, y: number): Promise<void> {
    return this.serial(() =>
      this.saveSettings({ ...this.state.settings, widgetPosition: { x, y } }),
    );
  }

  /** Cancels downloads and artwork, then persists the session and closes the database. */
  shutdown(): Promise<void> {
    if (this.isClosed) return Promise.resolve();
    this.shuttingDown = true;
    this.downloads.cancelAll(
      new Error('Download cancelled because the player is quitting.'),
    );
    this.artworkJobs.cancel();
    return this.downloads
      .whenIdle()
      .then(() =>
        this.serial(async () => {
          if (this.isClosed) return;
          this.artworkJobs.cancel();
          if (!this.sessionId) {
            this.database.close();
            this.isClosed = true;
            return;
          }
          await this.saveSession();
          await this.saveSettings();
          this.playback.history.finish('shutdown');
          this.database.endAppSession(this.sessionId);
          if (this.heartbeat) clearInterval(this.heartbeat);
          this.database.close();
          this.isClosed = true;
          this.logger.write('info', 'Player closed.');
        }),
      )
      .then(() => this.artworkJobs.settled())
      .catch((error: unknown) => {
        this.shuttingDown = false;
        this.downloads.reset();
        throw error;
      });
  }
}

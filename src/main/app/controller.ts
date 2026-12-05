import { createHash, randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import {
  mediaUrl,
  sessionSchema,
  settingsSchema,
  type AppState,
  type AudioEvent,
  type AudioInstruction,
  type Command,
  type Playlist,
  type PlaybackProgress,
  type ShortcutAction,
  type Track,
  type MetadataSuggestionQuery,
} from '@shared/contracts';
import { Library } from '@main/features/library/library';
import { Logger } from '@main/infrastructure/logging/logger';
import { PlaybackQueue } from '@main/features/playback/playback-queue';
import { readJson } from '@main/infrastructure/storage/json-file';
import { errorMessage } from '@shared/utils/error-message';
import { AppDatabase } from '@main/infrastructure/database/app-database';
import type { ShortcutManager } from '@main/features/shortcuts/shortcut-manager';
import {
  ArtworkClient,
  artworkPage,
  validateArtworkPage,
  type OnlineImage,
} from '@main/features/artwork/artwork-client';
import { z } from 'zod';
import { downloadSong } from '@main/features/downloads/song-downloader';

const artworkRetrySchema = z.object({
  signature: z.string(),
  retryAt: z.number(),
});

export interface DesktopPorts {
  publish(state: AppState): void;
  progress(progress: PlaybackProgress): void;
  audio(instruction: AudioInstruction): void;
  chooseDirectory(): Promise<string | null>;
  chooseMusic(): Promise<string[]>;
  chooseImage(): Promise<string | null>;
  showLibrary(): void;
  toggleWidget(): void;
  expandWidget(expanded: boolean): Promise<void>;
  openSearch(): void;
  closeSearch(): void;
  openFolder(path: string): Promise<void>;
  openExternal(url: string): Promise<void>;
  quit(): void;
}

export class Controller {
  readonly queue = new PlaybackQueue();
  readonly logger: Logger;
  readonly database: AppDatabase;
  library: Library | null = null;
  shortcuts: ShortcutManager | null = null;
  state: AppState = {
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
    notices: [],
  };
  private tail: Promise<unknown> = Promise.resolve();
  private downloadTail: Promise<void> = Promise.resolve();
  private downloadAbort = new AbortController();
  private downloadCancellationFailure: unknown;
  private dismissedDownloadNotices = new Set<string>();
  private shuttingDown = false;
  private desiredPlaying = false;
  private lastCheckpoint = 0;
  private audioReady = false;
  private appSessionId: string | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  private artworkJob: { abort: AbortController; library: Library } | null =
    null;
  private artworkTask: Promise<void> = Promise.resolve();
  private activePlay: {
    id: string;
    entryId: string;
    seconds: number;
    listeningSince: number | null;
  } | null = null;

  constructor(
    private dataDirectory: string,
    private ports: DesktopPorts,
    private artwork = new ArtworkClient(),
  ) {
    this.logger = new Logger(join(dataDirectory, 'logs'));
    this.database = new AppDatabase(join(dataDirectory, 'hum.sqlite'));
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
    this.appSessionId = this.database.startAppSession();
    this.heartbeat = setInterval(() => {
      void this.serial(async () => {
        if (this.closed) return;
        if (this.appSessionId) this.database.heartbeat(this.appSessionId);
        this.checkpointPlay();
      }).catch(() => {
        /* serial reports persistence errors. */
      });
    }, 30_000);
    this.heartbeat.unref();
    const root = this.state.settings.libraryRoot;
    if (root) {
      try {
        await this.loadLibrary(root);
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
    this.notice(errorMessage(error), 'error');
  }

  private notice(message: string, level: 'error' | 'info' = 'info'): void {
    this.logger.write(level, message);
    this.state.notices = [
      ...this.state.notices.filter(
        (notice, index) =>
          notice.pending || index >= this.state.notices.length - 9,
      ),
      { id: randomUUID(), message, level },
    ];
    this.publish();
  }

  private updateNotice(
    id: string,
    message: string,
    level: 'error' | 'info' = 'info',
    pending = false,
  ): void {
    if (this.dismissedDownloadNotices.has(id)) {
      if (!pending) this.logger.write(level, message);
      return;
    }
    const current = this.state.notices.find((notice) => notice.id === id);
    if (
      current?.message === message &&
      current.level === level &&
      current.pending === pending
    )
      return;
    const notice = { id, message, level, pending };
    this.state.notices = current
      ? this.state.notices.map((previous) =>
          previous.id === id ? notice : previous,
        )
      : [...this.state.notices.slice(-9), notice];
    if (!pending) this.logger.write(level, message);
    this.publish();
  }

  private serial<T>(
    work: () => Promise<T>,
    onError: (error: unknown) => void = (error) => this.report(error),
  ): Promise<T> {
    const next = this.tail.then(work);
    // Keep the command pipeline usable after a failed command, while callers
    // still receive the rejection and the user receives a visible error.
    this.tail = next.catch(onError);
    return next;
  }

  dispatch(command: Command): Promise<void> {
    if (
      command.type === 'showLibrary' ||
      command.type === 'toggleWidget' ||
      command.type === 'expandWidget' ||
      command.type === 'openSearch' ||
      command.type === 'closeSearch' ||
      command.type === 'dismissNotice'
    )
      return this.execute(command).then(
        () => this.publish(),
        (error: unknown) => {
          this.report(error);
          throw error;
        },
      );
    if (command.type === 'downloadSong') {
      if (this.closed || this.shuttingDown) {
        const error = new Error('The player is shutting down.');
        this.report(error);
        return Promise.reject(error);
      }
      const noticeId = randomUUID();
      const signal = this.downloadAbort.signal;
      return new Promise<void>((resolve, reject) => {
        const download = this.downloadTail.then(() =>
          this.downloadAndImport(command, noticeId, resolve, signal),
        );
        this.downloadTail = download
          .catch((error: unknown) => {
            if (signal.aborted && error !== signal.reason)
              this.downloadCancellationFailure = error;
            this.updateNotice(noticeId, errorMessage(error), 'error');
            reject(error);
          })
          .finally(() => this.dismissedDownloadNotices.delete(noticeId));
      });
    }
    return this.serial(async () => {
      await this.execute(command);
      this.publish();
    });
  }

  private async downloadAndImport(
    command: Extract<Command, { type: 'downloadSong' }>,
    noticeId: string,
    onQueued: () => void,
    signal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted();
    const update = (message: string) =>
      this.updateNotice(noticeId, message, 'info', true);
    update(`Preparing to download ${command.title}...`);
    const library = this.requireLibrary();
    const existing = new Set(library.tracks.map((track) => track.id));
    const savedPath = await downloadSong(
      command,
      library,
      (progress) => {
        if (progress.status === 'finished') {
          update(`Converting ${command.title} to MP3...`);
          return;
        }
        const percent =
          progress.percentage !== undefined &&
          Number.isFinite(progress.percentage)
            ? ` ${Math.min(100, Math.max(0, Math.floor(progress.percentage)))}%`
            : '';
        update(`Downloading ${command.title}${percent}...`);
      },
      signal,
    );
    update(`Reading song data for ${command.title}...`);
    const track = await this.serial(
      async () => {
        signal.throwIfAborted();
        if (this.library !== library)
          throw new Error(
            `${command.title} was saved to the previous library, but the music directory changed before it could be queued.`,
          );
        await library.scan([savedPath], signal);
        this.refreshLibraryState();
        const relativePath = relative(
          await realpath(library.musicDirectory),
          savedPath,
        )
          .split(sep)
          .join('/');
        let imported = library.tracks.find(
          (song) => song.relativePath === relativePath,
        );
        if (!imported)
          throw new Error(
            `${command.title} was downloaded but could not be added to the library.`,
          );
        if (!existing.has(imported.id)) {
          const trackId = imported.id;
          await library.updateTrackDetails(trackId, command);
          this.refreshLibraryState();
          imported = library.tracks.find((song) => song.id === trackId);
          if (!imported)
            throw new Error('The downloaded song is no longer in the library.');
        }
        signal.throwIfAborted();
        this.queue.append(imported.id, 'end');
        await this.saveSession();
        this.publish();
        return imported;
      },
      (error) => this.updateNotice(noticeId, errorMessage(error), 'error'),
    );
    onQueued();
    update(`Finding artwork for ${track.title}...`);
    if (this.needsArtwork(library, track)) {
      try {
        const image = await this.findArtwork(track, signal);
        if (!image) {
          this.updateNotice(
            noticeId,
            `Added ${track.title} to the queue. No matching cover found.`,
            'error',
          );
          return;
        }
        await this.serial(
          async () => {
            signal.throwIfAborted();
            if (this.library !== library)
              throw new Error(
                'The music directory changed during artwork lookup.',
              );
            const current = library.tracks.find((song) => song.id === track.id);
            if (!current)
              throw new Error('The song was removed during artwork lookup.');
            if (
              current.title !== track.title ||
              current.artistId !== track.artistId ||
              current.albumId !== track.albumId
            )
              throw new Error(
                'The song details changed during artwork lookup.',
              );
            if (this.needsArtwork(library, current))
              await library.storeOnlineImage('song', track.id, image);
            this.refreshLibraryState();
            this.publish();
          },
          (error) => this.updateNotice(noticeId, errorMessage(error), 'error'),
        );
      } catch (error) {
        signal.throwIfAborted();
        throw new Error(
          `Added ${track.title} to the queue, but artwork lookup failed: ${errorMessage(error)}`,
          { cause: error },
        );
      }
    }
    this.updateNotice(
      noticeId,
      `Added ${track.title} to the queue. Song data and artwork are ready.`,
    );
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

  private requireLibrary(): Library {
    if (!this.library) throw new Error('Choose a music directory first.');
    return this.library;
  }

  private async saveSettings(settings = this.state.settings): Promise<void> {
    this.database.write('settings', settings);
    this.state.settings = settings;
  }

  private libraryFilePath(
    root: string,
    directory: 'sessions' | 'track-metadata',
  ): string {
    const key = createHash('sha256').update(root).digest('hex');
    return join(this.dataDirectory, directory, `${key}.json`);
  }

  private async saveSession(): Promise<void> {
    if (this.library)
      this.database.write(
        `queue:${this.library.libraryId}`,
        this.queue.snapshot(this.state.position),
      );
  }

  private async loadLibrary(root: string): Promise<void> {
    if (this.library?.root === root) {
      await this.rescan();
      return;
    }
    this.state.busy = true;
    this.cancelArtwork();
    this.publish();
    try {
      const library = new Library(
        root,
        (message) => this.notice(message, 'error'),
        this.libraryFilePath(root, 'track-metadata'),
        this.database,
      );
      await library.initialize();
      await library.scan();
      let session = this.database.read(
        `queue:${library.libraryId}`,
        sessionSchema,
      );
      if (!session) {
        session = await readJson(
          this.libraryFilePath(root, 'sessions'),
          sessionSchema,
        );
        if (session) this.database.write(`queue:${library.libraryId}`, session);
      }
      await this.saveSession();
      await this.saveSettings({ ...this.state.settings, libraryRoot: root });
      this.stop('library-changed');
      this.library = library;
      this.logger.setDirectory(join(root, 'logs'));
      this.queue.current = null;
      this.queue.upcoming = [];
      this.queue.loopQueue = false;
      this.queue.playlistPlayback = null;
      if (session) {
        const missing = this.queue.restore(
          session,
          new Set(library.tracks.map((track) => track.id)),
        );
        if (missing)
          this.notice(
            `${missing} missing song(s) removed from the restored queue.`,
            'error',
          );
      }
      this.refreshLibraryState();
      if (this.queue.current)
        await this.loadCurrent(false, session?.position ?? 0);
      await this.saveSession();
      if (this.state.settings.automaticArtwork)
        this.startArtwork(undefined, true);
      this.logger.write(
        'info',
        `Loaded library: ${root} (${library.tracks.length} songs)`,
      );
    } finally {
      this.state.busy = false;
      this.publish();
    }
  }

  private stop(outcome = 'skipped', preservePlay = false): void {
    if (preservePlay) this.pauseListening();
    else this.finishPlay(outcome);
    this.desiredPlaying = false;
    this.state.playbackId++;
    this.state.position = 0;
    this.state.duration = 0;
    this.state.status = 'idle';
    this.sendAudio('stop');
  }

  private sendAudio(
    type: AudioInstruction['type'],
    extra: Omit<AudioInstruction, 'type' | 'playbackId'> = {},
  ): void {
    if (this.audioReady)
      this.ports.audio({ type, playbackId: this.state.playbackId, ...extra });
  }

  private async loadCurrent(
    autoplay: boolean,
    position = 0,
    preservePlay = false,
  ): Promise<void> {
    if (!this.queue.current) {
      this.stop('skipped', preservePlay);
      return;
    }
    const library = this.requireLibrary();
    const trackId = this.queue.current.trackId;
    this.stop('skipped', preservePlay);
    try {
      await library.trackPath(trackId);
      this.desiredPlaying = autoplay;
      const track = library.tracks.find((item) => item.id === trackId);
      this.state.duration = track?.duration ?? 0;
      this.state.position =
        this.state.duration > 0
          ? Math.min(position, this.state.duration)
          : position;
      this.state.status = autoplay ? 'loading' : 'paused';
      this.sendAudio('load', {
        url: mediaUrl('track', trackId),
        position: this.state.position,
        volume: this.state.settings.volume,
        autoplay,
      });
    } catch (error) {
      this.finishPlay('error');
      this.state.status = 'error';
      this.desiredPlaying = false;
      throw error;
    }
  }

  private refreshLibraryState(): void {
    const library = this.requireLibrary();
    this.state.tracks = library.tracks;
    this.state.playlists = library.playlists;
    this.state.artists = this.database.artists(library.libraryId);
    this.state.albums = this.database.albums(library.libraryId);
    this.state.images = this.database.images(library.libraryId);
  }

  private cancelArtwork(): void {
    this.artworkJob?.abort.abort();
    this.artworkJob = null;
    this.state.artworkBusy = false;
  }

  async suggestMetadata(query: MetadataSuggestionQuery, signal: AbortSignal) {
    if (this.closed) throw new Error('The player has shut down.');
    return this.artwork.suggest(query, signal);
  }

  async searchOnlineSongs(query: string, signal: AbortSignal) {
    if (this.closed) throw new Error('The player has shut down.');
    return this.artwork.searchSongs(query, signal);
  }

  private needsArtwork(
    library: Library,
    track: Track,
    replaceLocal = false,
  ): boolean {
    const image =
      this.database.imageFor(library.libraryId, 'song', track.id) ??
      (track.albumId
        ? this.database.imageFor(library.libraryId, 'album', track.albumId)
        : null);
    return !image || (replaceLocal && image.provider !== 'deezer');
  }

  private startArtwork(trackId?: string, automatic = false): void {
    const library = this.requireLibrary();
    const replaceLocal = !!trackId && !automatic;
    if (this.artworkJob)
      throw new Error(
        'Artwork lookup is already running. Cancel it before starting another.',
      );
    const artists = new Map(
      this.database
        .artists(library.libraryId)
        .map((artist) => [artist.id, artist.name]),
    );
    const selected = trackId
      ? library.tracks.filter((track) => track.id === trackId)
      : library.tracks;
    if (trackId && !selected.length) throw new Error('Song not found.');
    if (trackId && selected[0]?.artist === 'Unknown artist')
      throw new Error('Set the song artist before finding artwork.');
    const tracks = selected
      .filter(
        (track) =>
          track.artist !== 'Unknown artist' &&
          this.needsArtwork(library, track, replaceLocal),
      )
      .map((track) => ({
        track,
        artist: artists.get(track.artistId ?? '') ?? track.artist,
      }))
      .filter(({ track, artist }) => {
        if (!automatic) return true;
        const retry = this.database.read(
          `artwork-retry:${library.libraryId}:${track.id}`,
          artworkRetrySchema,
        );
        return (
          !retry ||
          retry.signature !==
            JSON.stringify([
              'plain-search',
              track.title,
              artist,
              track.album,
              track.duration,
            ]) ||
          retry.retryAt <= Date.now()
        );
      });
    if (!tracks.length) return;
    const job = { abort: new AbortController(), library, replaceLocal };
    this.artworkJob = job;
    this.state.artworkBusy = true;
    this.artworkTask = this.populateArtwork(job, tracks)
      .catch((error) => {
        if (!job.abort.signal.aborted)
          return this.serial(async () => {
            if (this.artworkJob === job && !this.closed) this.report(error);
          });
      })
      .finally(() =>
        this.serial(async () => {
          if (this.artworkJob !== job || this.closed) return;
          this.artworkJob = null;
          this.state.artworkBusy = false;
          this.publish();
        }),
      );
  }

  private async populateArtwork(
    job: { abort: AbortController; library: Library; replaceLocal: boolean },
    tracks: { track: Track; artist: string }[],
  ): Promise<void> {
    const { library, abort, replaceLocal } = job;
    let unmatched = 0;
    for (const { track, artist } of tracks) {
      abort.signal.throwIfAborted();
      if (!this.needsArtwork(library, track, replaceLocal)) continue;
      const image = await this.findArtwork({ ...track, artist }, abort.signal);
      await this.serial(async () => {
        if (
          this.closed ||
          this.artworkJob !== job ||
          abort.signal.aborted ||
          this.library !== library
        )
          return;
        const current = library.tracks.find((song) => song.id === track.id);
        if (
          !current ||
          current.title !== track.title ||
          current.artistId !== track.artistId ||
          current.albumId !== track.albumId ||
          current.imageId !== track.imageId ||
          !this.needsArtwork(library, current, replaceLocal)
        )
          return;
        if (!image) {
          unmatched++;
          this.database.write(
            `artwork-retry:${library.libraryId}:${track.id}`,
            {
              signature: JSON.stringify([
                'plain-search',
                track.title,
                artist,
                track.album,
                track.duration,
              ]),
              retryAt: Date.now() + 24 * 60 * 60 * 1000,
            },
          );
        } else
          await library.storeOnlineImage(
            'song',
            track.id,
            image,
            replaceLocal ? (track.imageId ?? undefined) : undefined,
          );
        this.refreshLibraryState();
        this.publish();
      });
    }
    await this.serial(async () => {
      if (this.closed || this.artworkJob !== job || abort.signal.aborted)
        return;
      if (unmatched)
        this.notice(
          `No matching cover found for ${unmatched} song(s).`,
          'error',
        );
    });
  }

  private async findArtwork(
    track: Track,
    signal: AbortSignal,
  ): Promise<OnlineImage | null> {
    const match = await this.artwork.find(track, signal);
    signal.throwIfAborted();
    return match?.albumImage
      ? this.artwork.download(match.albumImage, 'album', match.albumId, signal)
      : null;
  }

  private accumulateListening(): void {
    if (this.activePlay && this.activePlay.listeningSince !== null) {
      const current = performance.now();
      this.activePlay.seconds +=
        Math.max(0, current - this.activePlay.listeningSince) / 1000;
      this.activePlay.listeningSince = current;
    }
  }
  private pauseListening(): void {
    this.accumulateListening();
    if (this.activePlay) this.activePlay.listeningSince = null;
  }
  private checkpointPlay(): void {
    this.accumulateListening();
    if (this.activePlay)
      this.database.updatePlay(this.activePlay.id, this.activePlay.seconds);
  }
  private finishPlay(outcome: string): void {
    this.accumulateListening();
    if (this.activePlay)
      this.database.updatePlay(
        this.activePlay.id,
        this.activePlay.seconds,
        outcome,
      );
    this.activePlay = null;
  }
  private recordPlaying(): void {
    const current = this.queue.current;
    if (!current || !this.appSessionId)
      throw new Error('Cannot record playback before initialization.');
    if (!this.activePlay) {
      const id = this.database.startPlay(
        this.appSessionId,
        this.requireLibrary().libraryId,
        current.trackId,
        current.id,
        this.queue.playlistPlayback?.playlistId ?? null,
      );
      this.activePlay = {
        id,
        entryId: current.id,
        seconds: 0,
        listeningSince: null,
      };
    }
    if (this.activePlay.entryId !== current.id)
      throw new Error(
        'Playback history does not match the active queue occurrence.',
      );
    if (this.activePlay.listeningSince === null)
      this.activePlay.listeningSince = performance.now();
  }

  private playlist(id: string): Playlist {
    const playlist = this.requireLibrary().playlists.find(
      (item) => item.id === id,
    );
    if (!playlist) throw new Error('Playlist not found.');
    return playlist;
  }

  private async rescan(): Promise<void> {
    const library = this.requireLibrary();
    this.cancelArtwork();
    this.state.busy = true;
    this.publish();
    try {
      await library.scan();
      this.refreshLibraryState();
      const oldCurrent = this.queue.current?.id;
      const missing = this.queue.restore(
        this.queue.snapshot(this.state.position),
        new Set(library.tracks.map((track) => track.id)),
      );
      if (oldCurrent && !this.queue.current) this.stop();
      if (missing)
        this.notice(
          `${missing} missing song(s) removed from the queue.`,
          'error',
        );
      await this.saveSession();
      if (this.state.settings.automaticArtwork)
        this.startArtwork(undefined, true);
    } finally {
      this.state.busy = false;
      this.publish();
    }
  }

  private async execute(command: Command): Promise<void> {
    switch (command.type) {
      case 'chooseRoot': {
        const root = await this.ports.chooseDirectory();
        if (root) await this.loadLibrary(root);
        return;
      }
      case 'rescan':
        await this.rescan();
        return;
      case 'updateTrackDetails': {
        const library = this.requireLibrary();
        await library.updateTrackDetails(command.trackId, command);
        this.refreshLibraryState();
        return;
      }
      case 'findArtwork':
        this.startArtwork(command.trackId);
        return;
      case 'cancelArtwork':
        this.cancelArtwork();
        return;
      case 'setAutomaticArtwork':
        await this.saveSettings({
          ...this.state.settings,
          automaticArtwork: command.enabled,
        });
        if (!command.enabled) this.cancelArtwork();
        else if (this.library && !this.artworkJob)
          this.startArtwork(undefined, true);
        return;
      case 'openOnlineSong':
        await this.ports.openExternal(artworkPage('track', command.songId));
        return;
      case 'openArtworkSource': {
        const image = this.database.image(
          this.requireLibrary().libraryId,
          command.imageId,
        );
        if (image?.provider !== 'deezer' || !image.sourcePage)
          throw new Error('This image has no online artwork source.');
        await this.ports.openExternal(validateArtworkPage(image.sourcePage));
        return;
      }
      case 'chooseEntityImage': {
        const path = await this.ports.chooseImage();
        if (path) {
          await this.requireLibrary().setEntityImage(
            command.entity,
            command.id,
            path,
          );
          this.refreshLibraryState();
        }
        return;
      }
      case 'removeTrack': {
        const library = this.requireLibrary();
        await library.removeTrack(command.trackId);
        this.state.tracks = library.tracks;
        this.queue.upcoming = this.queue.upcoming.filter(
          (entry) => entry.trackId !== command.trackId,
        );
        this.queue.removePlaylistEntries(
          (entry) => entry.trackId !== command.trackId,
        );
        if (this.queue.current?.trackId === command.trackId) {
          const autoplay = this.desiredPlaying;
          this.queue.advance(false);
          await this.loadCurrent(autoplay);
        }
        break;
      }
      case 'importMusic': {
        const library = this.requireLibrary();
        const paths = await this.ports.chooseMusic();
        if (!paths.length) return;
        try {
          const count = await library.importFiles(paths);
          this.notice(`Imported ${count} song(s).`);
        } finally {
          await this.rescan();
        }
        return;
      }
      case 'append':
      case 'playNow': {
        if (
          !this.requireLibrary().tracks.some(
            (track) => track.id === command.trackId,
          )
        )
          throw new Error('Song not found.');
        if (command.type === 'append')
          this.queue.append(command.trackId, command.placement);
        else {
          this.queue.playNow(command.trackId);
          await this.loadCurrent(true);
        }
        break;
      }
      case 'togglePlayback':
        if (!this.queue.current) {
          this.queue.advance();
          await this.loadCurrent(true);
        } else if (this.state.status === 'error') {
          await this.loadCurrent(true);
        } else {
          this.desiredPlaying = !this.desiredPlaying;
          if (!this.desiredPlaying) {
            this.pauseListening();
            this.checkpointPlay();
          }
          this.sendAudio(this.desiredPlaying ? 'play' : 'pause');
          this.state.status = this.desiredPlaying ? 'loading' : 'paused';
        }
        break;
      case 'skip':
        this.queue.advance();
        await this.loadCurrent(true);
        break;
      case 'removeCurrent':
        if (this.queue.current) {
          const id = this.queue.current.id;
          this.queue.removePlaylistEntries((entry) => entry.id !== id);
        }
        this.queue.advance(false);
        await this.loadCurrent(true);
        break;
      case 'removeNext':
        if (this.queue.upcoming[0])
          this.queue.remove(this.queue.upcoming[0].id);
        break;
      case 'removeEntry':
        this.queue.remove(command.entryId);
        break;
      case 'moveEntry':
        this.queue.move(command.entryId, command.direction);
        break;
      case 'clearQueue':
        this.queue.upcoming = [];
        this.queue.playlistPlayback = null;
        this.queue.loopQueue = false;
        break;
      case 'setLoopQueue':
        this.requireLibrary();
        this.queue.loopQueue = command.enabled;
        break;
      case 'seek':
        if (!this.queue.current) return;
        this.accumulateListening();
        this.state.position = Math.min(command.position, this.state.duration);
        this.sendAudio('seek', { position: this.state.position });
        break;
      case 'volume':
        await this.saveSettings({
          ...this.state.settings,
          volume: command.volume,
        });
        this.sendAudio('volume', { volume: command.volume });
        return;
      case 'saveShortcuts': {
        const previous = this.state.settings.shortcuts;
        this.shortcuts?.apply(command.shortcuts);
        try {
          await this.saveSettings({
            ...this.state.settings,
            shortcuts: command.shortcuts,
          });
        } catch (error) {
          this.shortcuts?.apply(previous);
          throw error;
        }
        this.notice('Keyboard shortcuts saved.');
        return;
      }
      case 'savePlaylist':
        await this.requireLibrary().savePlaylist(command);
        this.state.playlists = this.requireLibrary().playlists;
        this.state.images = this.database.images(
          this.requireLibrary().libraryId,
        );
        return;
      case 'choosePlaylistImage': {
        this.playlist(command.playlistId);
        const path = await this.ports.chooseImage();
        if (path) {
          await this.requireLibrary().setPlaylistImage(
            command.playlistId,
            path,
          );
          this.state.playlists = this.requireLibrary().playlists;
        }
        return;
      }
      case 'deletePlaylist':
        await this.requireLibrary().deletePlaylist(command.playlistId);
        this.state.playlists = this.requireLibrary().playlists;
        return;
      case 'addTrackToPlaylist': {
        const library = this.requireLibrary();
        const playlist = this.playlist(command.playlistId);
        const track = library.tracks.find(
          (item) => item.id === command.trackId,
        );
        if (!track) throw new Error('Song not found. Rescan the library.');
        await library.savePlaylist({
          id: playlist.id,
          name: playlist.name,
          description: playlist.description,
          tracks: [...playlist.tracks, track.relativePath],
        });
        this.state.playlists = library.playlists;
        return;
      }
      case 'appendPlaylist': {
        const playlist = this.playlist(command.playlistId);
        const byPath = new Map(
          this.requireLibrary().tracks.map((track) => [
            track.relativePath,
            track.id,
          ]),
        );
        const ids = playlist.tracks.map((path) => byPath.get(path));
        if (ids.some((id) => !id))
          throw new Error(
            'This playlist contains missing songs. Edit it or rescan the library.',
          );
        for (const id of ids) if (id) this.queue.append(id, 'end');
        break;
      }
      case 'playPlaylist': {
        const library = this.requireLibrary();
        const playlist = this.playlist(command.playlistId);
        const byPath = new Map(
          library.tracks.map((track) => [track.relativePath, track.id]),
        );
        if (
          command.startIndex !== undefined &&
          !byPath.has(playlist.tracks[command.startIndex] ?? '')
        ) {
          throw new Error(
            'Playlist song not found. Edit the playlist or rescan the library.',
          );
        }
        const songs = playlist.tracks.flatMap((path, playlistIndex) => {
          const id = byPath.get(path);
          return id ? [{ trackId: id, playlistIndex }] : [];
        });
        const startIndex =
          command.startIndex === undefined
            ? undefined
            : songs.findIndex(
                (song) => song.playlistIndex === command.startIndex,
              );
        this.queue.playPlaylist(
          playlist.id,
          songs,
          startIndex,
          command.shuffle ?? false,
          command.loop ?? false,
        );
        await this.loadCurrent(true);
        if (songs.length < playlist.tracks.length)
          this.notice(
            `Skipped ${playlist.tracks.length - songs.length} missing song(s) in the playlist.`,
            'error',
          );
        break;
      }
      case 'setPlaylistShuffle':
        this.queue.setPlaylistShuffle(command.playlistId, command.enabled);
        break;
      case 'showLibrary':
        this.ports.showLibrary();
        return;
      case 'toggleWidget':
        this.ports.toggleWidget();
        return;
      case 'expandWidget':
        await this.ports.expandWidget(command.expanded);
        return;
      case 'openSearch':
        this.ports.openSearch();
        return;
      case 'closeSearch':
        this.ports.closeSearch();
        return;
      case 'dismissNotice':
        if (
          this.state.notices.some(
            (notice) => notice.id === command.id && notice.pending,
          )
        )
          this.dismissedDownloadNotices.add(command.id);
        this.state.notices = this.state.notices.filter(
          (notice) => notice.id !== command.id,
        );
        return;
      case 'openLibraryFolder':
        await this.ports.openFolder(this.requireLibrary().root);
        return;
      case 'quit':
        this.ports.quit();
        return;
    }
    await this.saveSession();
  }

  audioEvent(event: AudioEvent): Promise<void> {
    return this.serial(async () => {
      if (this.closed) return;
      if (event.type === 'ready') {
        this.audioReady = true;
        if (this.queue.current)
          await this.loadCurrent(
            this.desiredPlaying,
            this.state.position,
            true,
          );
        return;
      }
      // Each track load gets a generation. Delayed events from replaced audio
      // elements, including duplicate "ended" events, cannot advance the queue.
      if (event.playbackId !== this.state.playbackId || !this.queue.current)
        return;
      switch (event.type) {
        case 'progress':
          this.state.position = event.position;
          this.state.duration = event.duration;
          if (Date.now() - this.lastCheckpoint > 15_000) {
            this.lastCheckpoint = Date.now();
            this.checkpointPlay();
            await this.saveSession();
          }
          // Do not copy the full library into every renderer twice a second.
          this.ports.progress({
            position: this.state.position,
            duration: this.state.duration,
            status: this.state.status,
            playbackId: this.state.playbackId,
          });
          return;
        case 'playing':
          if (!this.desiredPlaying) this.sendAudio('pause');
          else {
            this.recordPlaying();
            this.state.status = 'playing';
          }
          break;
        case 'paused':
          this.pauseListening();
          if (!this.desiredPlaying) this.state.status = 'paused';
          break;
        case 'ended':
          this.finishPlay('completed');
          this.queue.advance();
          await this.loadCurrent(true);
          await this.saveSession();
          break;
        case 'error':
          this.finishPlay('error');
          this.desiredPlaying = false;
          this.state.status = 'error';
          this.report(new Error(event.message));
          break;
        case 'waiting':
          this.pauseListening();
          if (this.desiredPlaying) this.state.status = 'loading';
          break;
      }
      this.publish();
    });
  }

  saveWidgetPosition(x: number, y: number): Promise<void> {
    return this.serial(() =>
      this.saveSettings({ ...this.state.settings, widgetPosition: { x, y } }),
    );
  }

  shutdown(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.shuttingDown = true;
    this.downloadAbort.abort(
      new Error('Download cancelled because the player is quitting.'),
    );
    this.cancelArtwork();
    return this.downloadTail
      .then(() => {
        if (this.downloadCancellationFailure !== undefined)
          throw this.downloadCancellationFailure;
        return this.serial(async () => {
          if (this.closed) return;
          this.cancelArtwork();
          if (!this.appSessionId) {
            this.database.close();
            this.closed = true;
            return;
          }
          await this.saveSession();
          await this.saveSettings();
          this.finishPlay('shutdown');
          if (this.appSessionId) this.database.endAppSession(this.appSessionId);
          if (this.heartbeat) clearInterval(this.heartbeat);
          this.database.close();
          this.closed = true;
          this.logger.write('info', 'Player closed.');
        });
      })
      .then(() => this.artworkTask)
      .catch((error: unknown) => {
        this.shuttingDown = false;
        this.downloadAbort = new AbortController();
        this.downloadCancellationFailure = undefined;
        throw error;
      });
  }
}

import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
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
} from '../shared/contracts';
import { Library } from './library';
import { Logger } from './logger';
import { PlaybackQueue } from './queue';
import { readJson, errorMessage } from './storage';
import { AppDatabase } from './database';
import type { ShortcutManager } from './shortcuts';
import {
  ArtworkClient,
  validateArtworkPage,
  type OnlineImage,
} from './artwork';
import { z } from 'zod';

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
      ...this.state.notices.slice(-9),
      { id: randomUUID(), message, level },
    ];
    this.publish();
  }

  private serial(work: () => Promise<void>): Promise<void> {
    const next = this.tail.then(work);
    // Keep the command pipeline usable after a failed command, while callers
    // still receive the rejection and the user receives a visible error.
    this.tail = next.catch((error: unknown) => this.report(error));
    return next;
  }

  dispatch(command: Command): Promise<void> {
    return this.serial(async () => {
      await this.execute(command);
      this.publish();
    });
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
      // serial() already reports command errors to the UI and log.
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

  private needsArtwork(library: Library, track: Track): boolean {
    return (
      (!!track.artistId &&
        !this.database.imageFor(library.libraryId, 'artist', track.artistId)) ||
      !this.database.imageFor(
        library.libraryId,
        track.albumId ? 'album' : 'song',
        track.albumId ?? track.id,
      )
    );
  }

  private startArtwork(trackId?: string, automatic = false): void {
    const library = this.requireLibrary();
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
          this.needsArtwork(library, track),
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
              track.title,
              artist,
              track.album,
              track.duration,
            ]) ||
          retry.retryAt <= Date.now()
        );
      });
    if (!tracks.length) {
      if (!automatic)
        this.notice(
          'No missing artwork to look up. Songs need an artist name; custom images are kept.',
        );
      return;
    }
    const job = { abort: new AbortController(), library };
    this.artworkJob = job;
    this.state.artworkBusy = true;
    this.notice(
      `Finding missing artwork for ${tracks.length} song(s) using Deezer.`,
    );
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
    job: { abort: AbortController; library: Library },
    tracks: { track: Track; artist: string }[],
  ): Promise<void> {
    const { library, abort } = job;
    let added = 0,
      unmatched = 0;
    for (const { track, artist } of tracks) {
      abort.signal.throwIfAborted();
      if (!this.needsArtwork(library, track)) continue;
      const match = await this.artwork.find({ ...track, artist }, abort.signal);
      abort.signal.throwIfAborted();
      const images: {
        owner: 'song' | 'artist' | 'album';
        id: string;
        image: OnlineImage;
      }[] = [];
      if (match) {
        if (
          track.artistId &&
          match.artistImage &&
          !this.database.imageFor(library.libraryId, 'artist', track.artistId)
        )
          images.push({
            owner: 'artist',
            id: track.artistId,
            image: await this.artwork.download(
              match.artistImage,
              'artist',
              match.artistId,
              abort.signal,
            ),
          });
        abort.signal.throwIfAborted();
        const owner = track.albumId ? 'album' : 'song',
          id = track.albumId ?? track.id;
        if (
          match.albumImage &&
          !this.database.imageFor(library.libraryId, owner, id)
        )
          images.push({
            owner,
            id,
            image: await this.artwork.download(
              match.albumImage,
              'album',
              match.albumId,
              abort.signal,
            ),
          });
      }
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
          current.albumId !== track.albumId
        )
          return;
        if (!images.length) {
          unmatched++;
          this.database.write(
            `artwork-retry:${library.libraryId}:${track.id}`,
            {
              signature: JSON.stringify([
                track.title,
                artist,
                track.album,
                track.duration,
              ]),
              retryAt: Date.now() + 24 * 60 * 60 * 1000,
            },
          );
        }
        for (const image of images) {
          if (
            await library.storeOnlineImage(image.owner, image.id, image.image)
          )
            added++;
        }
        this.refreshLibraryState();
        this.publish();
      });
    }
    await this.serial(async () => {
      if (this.closed || this.artworkJob !== job || abort.signal.aborted)
        return;
      this.notice(
        `Added ${added} artwork image(s). ${unmatched} unmatched song(s) left unchanged.`,
      );
    });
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
        this.notice('Artwork lookup cancelled.');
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
      case 'embedTrackArtwork':
        await this.requireLibrary().embedTrackArtwork(command.trackId);
        this.refreshLibraryState();
        this.notice('Artwork written to the MP3 file.');
        return;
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
    }).then(() => this.artworkTask);
  }
}

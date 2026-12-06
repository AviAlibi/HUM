import type { Track } from '@shared/contracts';
import type { Library } from '@main/features/library/library';
import type { OnlineImage } from '@main/features/artwork/artwork-client';
import {
  artworkRetryDelay,
  artworkRetryKey,
  artworkRetrySchema,
  artworkRetrySignature,
} from '@main/features/artwork/artwork-retry';
import type { ControllerContext } from './controller-context';

interface ArtworkJob {
  abort: AbortController;
  library: Library;
  replaceLocal: boolean;
}

interface ArtworkTarget {
  track: Track;
  artist: string;
}

/**
 * Runs background cover lookups against Deezer. Network work happens outside
 * the serial queue; every library write re-checks that the job, library and
 * song are unchanged before saving.
 */
export class ArtworkJobs {
  private job: ArtworkJob | null = null;
  private task: Promise<void> = Promise.resolve();

  constructor(private app: ControllerContext) {}

  get running(): boolean {
    return this.job !== null;
  }

  /** Settles once the most recent job has fully stopped. */
  settled(): Promise<void> {
    return this.task;
  }

  cancel(): void {
    this.job?.abort.abort();
    this.job = null;
    this.app.state.artworkBusy = false;
  }

  needsArtwork(library: Library, track: Track, replaceLocal = false): boolean {
    const { database } = this.app;
    const image =
      database.imageFor(library.libraryId, 'song', track.id) ??
      (track.albumId
        ? database.imageFor(library.libraryId, 'album', track.albumId)
        : null);
    return !image || (replaceLocal && image.provider !== 'deezer');
  }

  async findArtwork(
    track: Track,
    signal: AbortSignal,
  ): Promise<OnlineImage | null> {
    const client = this.app.artworkClient;
    const match = await client.find(track, signal);
    signal.throwIfAborted();
    return match?.albumImage
      ? client.download(match.albumImage, 'album', match.albumId, signal)
      : null;
  }

  /** Looks up one song (replacing local art) or, without `trackId`, every song missing art. */
  start(trackId?: string, automatic = false): void {
    this.startTargets(trackId ? [trackId] : undefined, automatic);
  }

  /** Starts an immediate lookup for tracks whose saved artwork file disappeared. */
  startForTracks(trackIds: string[]): void {
    if (trackIds.length) this.startTargets(trackIds, false);
  }

  private startTargets(
    trackIds: string[] | undefined,
    automatic: boolean,
  ): void {
    const library = this.app.requireLibrary();
    const replaceLocal = !!trackIds && !automatic;
    if (this.job)
      throw new Error(
        'Artwork lookup is already running. Cancel it before starting another.',
      );
    const targets = this.selectTargets(
      library,
      trackIds,
      automatic,
      replaceLocal,
    );
    if (!targets.length) return;
    const job = { abort: new AbortController(), library, replaceLocal };
    this.job = job;
    this.app.state.artworkBusy = true;
    this.task = this.populate(job, targets)
      .catch((error) => {
        if (!job.abort.signal.aborted)
          return this.app.serial(async () => {
            if (this.job === job && !this.app.closed) this.app.report(error);
          });
      })
      .finally(() =>
        this.app.serial(async () => {
          if (this.job !== job || this.app.closed) return;
          this.job = null;
          this.app.state.artworkBusy = false;
          this.app.publish();
        }),
      );
  }

  private selectTargets(
    library: Library,
    trackIds: string[] | undefined,
    automatic: boolean,
    replaceLocal: boolean,
  ): ArtworkTarget[] {
    const { database } = this.app;
    const artists = new Map(
      database
        .artists(library.libraryId)
        .map((artist) => [artist.id, artist.name]),
    );
    const selected = trackIds
      ? library.tracks.filter((track) => trackIds.includes(track.id))
      : library.tracks;
    if (trackIds && selected.length !== new Set(trackIds).size)
      throw new Error('Song not found.');
    if (trackIds && selected.some((track) => track.artist === 'Unknown artist'))
      throw new Error('Set the song artist before finding artwork.');
    return selected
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
        const retry = database.read(
          artworkRetryKey(library.libraryId, track.id),
          artworkRetrySchema,
        );
        return (
          !retry ||
          retry.signature !== artworkRetrySignature(track, artist) ||
          retry.retryAt <= Date.now()
        );
      });
  }

  private isCurrent(job: ArtworkJob): boolean {
    return (
      !this.app.closed &&
      this.job === job &&
      !job.abort.signal.aborted &&
      this.app.library === job.library
    );
  }

  private async populate(
    job: ArtworkJob,
    targets: ArtworkTarget[],
  ): Promise<void> {
    const { library, abort, replaceLocal } = job;
    let unmatched = 0;
    for (const { track, artist } of targets) {
      abort.signal.throwIfAborted();
      if (!this.needsArtwork(library, track, replaceLocal)) continue;
      const image = await this.findArtwork({ ...track, artist }, abort.signal);
      await this.app.serial(async () => {
        if (!this.isCurrent(job)) return;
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
          this.app.database.write(
            artworkRetryKey(library.libraryId, track.id),
            {
              signature: artworkRetrySignature(track, artist),
              retryAt: Date.now() + artworkRetryDelay,
            },
          );
        } else
          await library.storeOnlineImage(
            'song',
            track.id,
            image,
            replaceLocal ? (track.imageId ?? undefined) : undefined,
          );
        this.app.refreshLibraryState();
        this.app.publish();
      });
    }
    await this.app.serial(async () => {
      if (this.app.closed || this.job !== job || abort.signal.aborted) return;
      if (unmatched)
        this.app.notices.add(
          `No matching cover found for ${unmatched} song(s).`,
          'error',
        );
    });
  }
}

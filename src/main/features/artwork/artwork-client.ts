import { z } from 'zod';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  MetadataSuggestion,
  MetadataSuggestionQuery,
  OnlineSong,
} from '@shared/contracts';
import { normalizeText } from '@shared/utils/normalize-text';
import {
  deezerAlbumSchema,
  deezerArtistSchema,
  deezerErrorSchema,
  deezerRecordingSchema,
} from './deezer-schemas';
import { artworkPage, deezerImageUrl, deezerQueryValue } from './deezer-urls';
import {
  bestRecordingMatch,
  rankSuggestions,
  toOnlineSongs,
  type ArtworkTrack,
} from './deezer-matching';

export interface ArtworkMatch {
  trackId: number;
  albumId: number;
  albumImage: string | null;
}
export interface OnlineImage {
  data: Buffer;
  provider: 'deezer';
  sourceUrl: string;
  sourcePage: string;
}
export type ArtworkFetch = (
  url: URL,
  options: RequestInit,
) => Promise<Response>;

/**
 * Rate-limited Deezer client used for artwork, metadata suggestions and online
 * song search. Requests are serialized at most one per second.
 */
export class ArtworkClient {
  private lastRequest = 0;
  private requestGate: Promise<void> = Promise.resolve();
  constructor(
    private request: ArtworkFetch = (url, options) => fetch(url, options),
    private wait: (
      milliseconds: number,
      signal: AbortSignal,
    ) => Promise<unknown> = (milliseconds, signal) =>
      delay(milliseconds, undefined, { signal }),
  ) {}

  async find(
    track: ArtworkTrack,
    signal: AbortSignal,
  ): Promise<ArtworkMatch | null> {
    if (
      !normalizeText(track.title) ||
      !normalizeText(track.artist) ||
      track.artist === 'Unknown artist'
    )
      throw new Error('Set the song title and artist before finding artwork.');
    // Advanced field queries can hide valid recordings; match returned tags locally.
    const response = await this.search(
      `${deezerQueryValue(track.artist)} ${deezerQueryValue(track.title)}`,
      signal,
      deezerRecordingSchema,
    );
    const match = bestRecordingMatch(track, response);
    return match
      ? {
          trackId: match.id,
          albumId: match.album.id,
          albumImage: deezerImageUrl(match.album.cover_big),
        }
      : null;
  }

  async suggest(
    query: MetadataSuggestionQuery,
    signal: AbortSignal,
  ): Promise<MetadataSuggestion[]> {
    return rankSuggestions(query, await this.fetchSuggestions(query, signal));
  }

  private async fetchSuggestions(
    { field, query }: MetadataSuggestionQuery,
    signal: AbortSignal,
  ): Promise<MetadataSuggestion[]> {
    const text = deezerQueryValue(query);
    if (field === 'artist')
      return (
        await this.search(text, signal, deezerArtistSchema, '/search/artist')
      ).map((artist) => ({
        id: String(artist.id),
        source: 'deezer',
        title: '',
        artist: artist.name,
        album: '',
      }));
    if (field === 'album')
      return (
        await this.search(text, signal, deezerAlbumSchema, '/search/album')
      ).map((album) => ({
        id: String(album.id),
        source: 'deezer',
        title: '',
        artist: album.artist.name,
        album: album.title,
      }));
    return (await this.search(text, signal, deezerRecordingSchema)).map(
      (recording) => ({
        id: String(recording.id),
        source: 'deezer',
        title: recording.title,
        artist: recording.artist.name,
        album: recording.album.title,
      }),
    );
  }

  async searchSongs(query: string, signal: AbortSignal): Promise<OnlineSong[]> {
    return toOnlineSongs(
      await this.search(deezerQueryValue(query), signal, deezerRecordingSchema),
    );
  }

  private async search<T>(
    query: string,
    signal: AbortSignal,
    schema: z.ZodType<T>,
    path = '/search',
  ) {
    const url = new URL(path, 'https://api.deezer.com');
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '25');
    const bytes = await this.bytes(url, 1024 * 1024, signal, false);
    const responseSchema = z.union([
      z.object({ data: z.array(schema).max(25) }),
      deezerErrorSchema,
    ]);
    let response: z.infer<typeof responseSchema>;
    try {
      response = responseSchema.parse(JSON.parse(bytes.toString('utf8')));
    } catch (error) {
      throw new Error('Deezer returned invalid search data.', { cause: error });
    }
    if ('error' in response)
      throw new Error(`Deezer lookup failed: ${response.error.message}`);
    return response.data;
  }

  async download(
    value: string,
    kind: 'album',
    id: number,
    signal: AbortSignal,
  ): Promise<OnlineImage> {
    const checked = deezerImageUrl(value);
    if (!checked) throw new Error('Artwork image is unavailable.');
    const data = await this.bytes(
      new URL(checked),
      10 * 1024 * 1024,
      signal,
      true,
    );
    return {
      data,
      provider: 'deezer',
      sourceUrl: checked,
      sourcePage: artworkPage(kind, id),
    };
  }

  private async bytes(
    url: URL,
    limit: number,
    signal: AbortSignal,
    image: boolean,
  ): Promise<Buffer> {
    signal.throwIfAborted();
    const turn = this.requestGate.then(async () => {
      signal.throwIfAborted();
      await this.wait(
        Math.max(0, 1000 - (Date.now() - this.lastRequest)),
        signal,
      );
      signal.throwIfAborted();
      this.lastRequest = Date.now();
    });
    // A rejected turn releases the gate, while its caller still receives the error.
    this.requestGate = turn.catch(() => {});
    await turn;
    const combined = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
    const response = await this.request(url, {
      signal: combined,
      redirect: 'error',
      headers: {
        'User-Agent': 'hum/0.5.0 (+https://github.com/AviAlibi/HUM)',
        Accept: image ? 'image/jpeg,image/png,image/webp' : 'application/json',
      },
    });
    if (!response.ok)
      throw new Error(
        response.status === 429
          ? 'Deezer is rate limiting artwork requests. Retry later.'
          : `Deezer request failed (HTTP ${response.status}).`,
      );
    if (
      image &&
      !/^image\/(jpeg|png|webp)(;|$)/i.test(
        response.headers.get('content-type') ?? '',
      )
    )
      throw new Error('Deezer returned a non-image artwork response.');
    const advertised = Number(response.headers.get('content-length'));
    if (advertised > limit)
      throw new Error('Deezer response exceeds the download size limit.');
    if (!response.body) throw new Error('Deezer returned an empty response.');
    const reader = response.body.getReader(),
      chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        combined.throwIfAborted();
        const part = await reader.read();
        if (part.done) break;
        length += part.value.byteLength;
        if (length > limit) {
          await reader.cancel();
          throw new Error('Deezer response exceeds the download size limit.');
        }
        chunks.push(part.value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, length);
  }
}

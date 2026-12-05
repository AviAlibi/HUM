import { z } from 'zod';
import { setTimeout as delay } from 'node:timers/promises';
import {
  trackDetailsSchema,
  recordingKey,
  type Track,
  type MetadataSuggestion,
  type MetadataSuggestionQuery,
  type OnlineSong,
} from '../shared/contracts';

const recordingSchema = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  title_short: z.string().optional(),
  title_version: z.string().optional(),
  duration: z.number().nonnegative(),
  artist: z.object({
    id: z.number().int().positive(),
    name: z.string(),
  }),
  album: z.object({
    id: z.number().int().positive(),
    title: z.string(),
    cover_big: z.string().nullable().optional(),
  }),
});
const artistSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
});
const albumSchema = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  artist: artistSchema,
});
const errorSchema = z.object({
  error: z.object({ message: z.string(), code: z.number().optional() }),
});
const suggestionDetailsSchema = trackDetailsSchema.pick({
  artist: true,
  album: true,
});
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
const normalize = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
const queryValue = (value: string) =>
  value.slice(0, 200).replace(/["\\]/g, ' ');

export function artworkPage(
  kind: 'artist' | 'album' | 'track',
  id: number,
): string {
  return `https://www.deezer.com/${kind}/${id}`;
}
export function validateArtworkPage(value: string): string {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'www.deezer.com' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    !/^\/(artist|album|track)\/[1-9]\d*$/.test(url.pathname)
  )
    throw new Error('Invalid artwork provider page.');
  return url.href;
}
function imageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'cdn-images.dzcdn.net' ||
    url.username ||
    url.password ||
    url.port ||
    !/^\/images\/cover\/[a-f0-9]+\//i.test(url.pathname)
  )
    throw new Error('Deezer returned an unsupported artwork URL.');
  if (/\/0{32}\//.test(url.pathname)) return null;
  return url.href;
}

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
    track: Pick<Track, 'title' | 'artist' | 'album' | 'duration'>,
    signal: AbortSignal,
  ): Promise<ArtworkMatch | null> {
    if (
      !normalize(track.title) ||
      !normalize(track.artist) ||
      track.artist === 'Unknown artist'
    )
      throw new Error('Set the song title and artist before finding artwork.');
    // Advanced field queries can hide valid recordings; match returned tags locally.
    const response = await this.search(
      `${queryValue(track.artist)} ${queryValue(track.title)}`,
      signal,
      recordingSchema,
    );
    const matches = response
      .filter((candidate) => {
        const titleMatches =
          normalize(candidate.title) === normalize(track.title) ||
          (normalize(candidate.title_short ?? '') === normalize(track.title) &&
            (!candidate.title_version ||
              /^\(?\s*(feat|featuring)\b/i.test(candidate.title_version)));
        return (
          titleMatches &&
          normalize(candidate.artist.name) === normalize(track.artist) &&
          (!track.album ||
            normalize(candidate.album.title) === normalize(track.album)) &&
          (!track.duration ||
            Math.abs(candidate.duration - track.duration) <=
              Math.max(5, track.duration * 0.03))
        );
      })
      .sort(
        (a, b) =>
          Math.abs(a.duration - track.duration) -
          Math.abs(b.duration - track.duration),
      );
    const match = matches[0];
    return match
      ? {
          trackId: match.id,
          albumId: match.album.id,
          albumImage: imageUrl(match.album.cover_big),
        }
      : null;
  }

  async suggest(
    { field, query }: MetadataSuggestionQuery,
    signal: AbortSignal,
  ): Promise<MetadataSuggestion[]> {
    const text = queryValue(query);
    const suggestions: MetadataSuggestion[] =
      field === 'artist'
        ? (await this.search(text, signal, artistSchema, '/search/artist')).map(
            (artist) => ({
              id: String(artist.id),
              source: 'deezer',
              title: '',
              artist: artist.name,
              album: '',
            }),
          )
        : field === 'album'
          ? (await this.search(text, signal, albumSchema, '/search/album')).map(
              (album) => ({
                id: String(album.id),
                source: 'deezer',
                title: '',
                artist: album.artist.name,
                album: album.title,
              }),
            )
          : (await this.search(text, signal, recordingSchema)).map(
              (recording) => ({
                id: String(recording.id),
                source: 'deezer',
                title: recording.title,
                artist: recording.artist.name,
                album: recording.album.title,
              }),
            );
    const seen = new Set<string>();
    const needle = normalize(query);
    const matches = suggestions.filter((suggestion) => {
      const key = JSON.stringify(
        (field === 'artist'
          ? [suggestion.artist]
          : field === 'album'
            ? [suggestion.album, suggestion.artist]
            : [suggestion.title, suggestion.artist, suggestion.album]
        ).map(normalize),
      );
      if (
        seen.has(key) ||
        !trackDetailsSchema.shape.title.safeParse(suggestion[field]).success ||
        !suggestionDetailsSchema.safeParse(suggestion).success
      )
        return false;
      seen.add(key);
      return true;
    });
    const direct = matches.filter((match) =>
      normalize(match[field]).includes(needle),
    );
    return (direct.length ? direct : matches).slice(0, 10);
  }

  async searchSongs(query: string, signal: AbortSignal): Promise<OnlineSong[]> {
    const recordings = await this.search(
      queryValue(query),
      signal,
      recordingSchema,
    );
    const seen = new Set<string>();
    const matches: OnlineSong[] = [];
    for (const recording of recordings) {
      const details = {
        title: recording.title,
        artist: recording.artist.name,
        album: recording.album.title,
      };
      const key = recordingKey(details);
      if (
        !trackDetailsSchema.safeParse(details).success ||
        !normalize(details.artist) ||
        seen.has(key)
      )
        continue;
      seen.add(key);
      matches.push({
        ...details,
        id: recording.id,
        provider: 'deezer',
        duration: recording.duration,
        sourceUrl: artworkPage('track', recording.id),
      });
    }
    return matches;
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
      errorSchema,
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
    const checked = imageUrl(value);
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

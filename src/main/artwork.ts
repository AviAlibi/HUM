import { z } from 'zod';
import { setTimeout as delay } from 'node:timers/promises';
import type { Track } from '../shared/contracts';

const recordingSchema = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  title_short: z.string().optional(),
  title_version: z.string().optional(),
  duration: z.number().nonnegative(),
  artist: z.object({
    id: z.number().int().positive(),
    name: z.string(),
    picture_big: z.string().nullable().optional(),
  }),
  album: z.object({
    id: z.number().int().positive(),
    title: z.string(),
    cover_big: z.string().nullable().optional(),
  }),
});
const responseSchema = z.union([
  z.object({ data: z.array(recordingSchema).max(25) }),
  z.object({
    error: z.object({ message: z.string(), code: z.number().optional() }),
  }),
]);
export interface ArtworkMatch {
  trackId: number;
  artistId: number;
  albumId: number;
  artistImage: string | null;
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
    !/^\/images\/(artist|cover)\/[a-f0-9]+\//i.test(url.pathname)
  )
    throw new Error('Deezer returned an unsupported artwork URL.');
  if (/\/0{32}\//.test(url.pathname)) return null;
  return url.href;
}

export class ArtworkClient {
  private lastRequest = 0;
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
    const url = new URL('https://api.deezer.com/search');
    // Deezer's album filter can suppress valid tracks; check albums locally.
    url.searchParams.set(
      'q',
      `track:"${queryValue(track.title)}" artist:"${queryValue(track.artist)}"`,
    );
    url.searchParams.set('limit', '25');
    const bytes = await this.bytes(url, 1024 * 1024, signal, false);
    let response: z.infer<typeof responseSchema>;
    try {
      response = responseSchema.parse(JSON.parse(bytes.toString('utf8')));
    } catch (error) {
      throw new Error('Deezer returned invalid search data.', { cause: error });
    }
    if ('error' in response)
      throw new Error(`Deezer lookup failed: ${response.error.message}`);
    const matches = response.data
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
          artistId: match.artist.id,
          albumId: match.album.id,
          artistImage: imageUrl(match.artist.picture_big),
          albumImage: imageUrl(match.album.cover_big),
        }
      : null;
  }

  async download(
    value: string,
    kind: 'artist' | 'album',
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
    await this.wait(
      Math.max(0, 1000 - (Date.now() - this.lastRequest)),
      signal,
    );
    signal.throwIfAborted();
    this.lastRequest = Date.now();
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

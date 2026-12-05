import { describe, expect, it, vi } from 'vitest';
import {
  ArtworkClient,
  validateArtworkPage,
  type ArtworkFetch,
} from './artwork';
import { tinyPng } from '../../tests/fixtures';

const image =
  'https://cdn-images.dzcdn.net/images/cover/abcdef123456/500x500-000000-80-0-0.jpg';
const artistImage = image.replace('/cover/', '/artist/');
const track = {
  title: 'A Song',
  artist: 'An Artist',
  album: 'An Album',
  duration: 200,
};
const recording = {
  id: 1,
  title: 'A Song',
  duration: 200,
  artist: { id: 2, name: 'An Artist', picture_big: artistImage },
  album: { id: 3, title: 'An Album', cover_big: image },
};
const json = (data: unknown) =>
  new Response(JSON.stringify(data), {
    headers: { 'Content-Type': 'application/json' },
  });
const create = (response: Response) => {
  const request = vi.fn<ArtworkFetch>().mockResolvedValue(response);
  return { client: new ArtworkClient(request, async () => {}), request };
};

describe('Deezer artwork client', () => {
  it('searches title and artist and checks the album locally without fetching audio', async () => {
    const request = vi.fn<ArtworkFetch>().mockImplementation(async (url) =>
      json({
        data: url.searchParams.get('q')?.includes('album:')
          ? []
          : [{ ...recording, preview: 'https://example.com/audio.mp3' }],
      }),
    );
    const client = new ArtworkClient(request, async () => {});
    expect(await client.find(track, new AbortController().signal)).toEqual({
      trackId: 1,
      artistId: 2,
      albumId: 3,
      artistImage,
      albumImage: image,
    });
    const url = request.mock.calls[0]![0];
    expect(url.hostname).toBe('api.deezer.com');
    expect(url.searchParams.get('q')).toBe('track:"A Song" artist:"An Artist"');
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]![1].redirect).toBe('error');
  });
  it('rejects wrong artists, albums, durations and unmarked live versions rather than guessing', async () => {
    const { client } = create(
      json({
        data: [
          {
            ...recording,
            artist: { ...recording.artist, name: 'Other artist' },
          },
          { ...recording, album: { ...recording.album, title: 'Other album' } },
          { ...recording, duration: 250 },
          {
            ...recording,
            title: 'A Song (Live)',
            title_short: 'A Song',
            title_version: 'Live',
          },
          {
            ...recording,
            title: 'A Song (Live - feat. Someone)',
            title_short: 'A Song',
            title_version: '(Live - feat. Someone)',
          },
        ],
      }),
    );
    expect(await client.find(track, new AbortController().signal)).toBeNull();
  });
  it('matches featured-artist title suffixes without treating them as a different version', async () => {
    const { client } = create(
      json({
        data: [
          {
            ...recording,
            title: 'A Song (feat. Someone)',
            title_short: 'A Song',
            title_version: '(feat. Someone)',
          },
        ],
      }),
    );
    expect(
      await client.find(track, new AbortController().signal),
    ).toMatchObject({
      trackId: recording.id,
      albumId: recording.album.id,
    });
  });
  it('downloads a bounded image and records a provider attribution page', async () => {
    const { client, request } = create(
      new Response(tinyPng, { headers: { 'Content-Type': 'image/png' } }),
    );
    expect(
      await client.download(image, 'album', 3, new AbortController().signal),
    ).toEqual({
      data: tinyPng,
      provider: 'deezer',
      sourceUrl: image,
      sourcePage: 'https://www.deezer.com/album/3',
    });
    expect(request.mock.calls[0]![0].hostname).toBe('cdn-images.dzcdn.net');
  });
  it.each([
    'https://localhost/images/cover/abc/image.jpg',
    'http://cdn-images.dzcdn.net/images/cover/abc/image.jpg',
    'https://user:password@cdn-images.dzcdn.net/images/cover/abc/image.jpg',
    'https://api.deezer.com/album/3/image',
  ])(
    'refuses untrusted image URL %s without issuing a request',
    async (url) => {
      const { client, request } = create(new Response(tinyPng));
      await expect(
        client.download(url, 'album', 3, new AbortController().signal),
      ).rejects.toThrow('unsupported artwork URL');
      expect(request).not.toHaveBeenCalled();
    },
  );
  it.each([
    [() => new Response('', { status: 429 }), 'rate limiting'],
    [
      () => json({ error: { message: 'Provider unavailable', code: 4 } }),
      'Provider unavailable',
    ],
    [() => json({ unexpected: [] }), 'invalid search data'],
  ] as const)(
    'surfaces HTTP/provider/schema failures',
    async (response, message) => {
      const { client } = create(response());
      await expect(
        client.find(track, new AbortController().signal),
      ).rejects.toThrow(message);
    },
  );
  it('enforces streamed image size limits even without Content-Length', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8 * 1024 * 1024));
        controller.enqueue(new Uint8Array(4 * 1024 * 1024));
        controller.close();
      },
    });
    const { client } = create(
      new Response(stream, { headers: { 'Content-Type': 'image/png' } }),
    );
    await expect(
      client.download(image, 'album', 3, new AbortController().signal),
    ).rejects.toThrow('size limit');
  });
  it('does not accept HTML masquerading as an image or unknown artist searches', async () => {
    const { client, request } = create(
      new Response('<html>error</html>', {
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    await expect(
      client.find(
        { ...track, artist: 'Unknown artist' },
        new AbortController().signal,
      ),
    ).rejects.toThrow('title and artist');
    expect(request).not.toHaveBeenCalled();
    await expect(
      client.download(image, 'album', 3, new AbortController().signal),
    ).rejects.toThrow('non-image');
    expect(() => validateArtworkPage('https://example.com/album/3')).toThrow(
      'Invalid artwork provider page',
    );
  });
  it('cancels before a request when the library changes or the user aborts', async () => {
    const { client, request } = create(json({ data: [recording] }));
    const abort = new AbortController();
    abort.abort();
    await expect(client.find(track, abort.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(request).not.toHaveBeenCalled();
  });
});

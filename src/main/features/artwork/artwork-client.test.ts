import { describe, expect, it, vi } from 'vitest';
import { ArtworkClient, type ArtworkFetch } from './artwork-client';
import { validateArtworkPage } from './deezer-urls';
import { tinyPng } from '../../../../tests/fixtures';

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
  it('searches the song pool by artist or combined text without filtering only titles', async () => {
    const { client, request } = create(
      json({
        data: [
          {
            ...recording,
            artist: { ...recording.artist, name: 'Rihanna' },
            title: 'Disturbia',
          },
          {
            ...recording,
            id: 2,
            artist: { ...recording.artist, name: 'Rihanna' },
            title: 'Umbrella',
          },
        ],
      }),
    );
    const matches = await client.searchSongs(
      'Rihanna',
      new AbortController().signal,
    );
    expect(matches.map((song) => song.title)).toEqual([
      'Disturbia',
      'Umbrella',
    ]);
    expect(matches[0]).toEqual({
      id: 1,
      provider: 'deezer',
      title: 'Disturbia',
      artist: 'Rihanna',
      album: 'An Album',
      duration: 200,
      sourceUrl: 'https://www.deezer.com/track/1',
    });
    expect(request.mock.calls[0]![0].searchParams.get('q')).toBe('Rihanna');
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('keeps valid distinct recordings in provider order so local deduplication can precede the UI limit', async () => {
    const { client } = create(
      json({
        data: [
          { ...recording, title: '' },
          { ...recording, artist: { ...recording.artist, name: '' } },
          { ...recording, title: 'x'.repeat(201) },
          recording,
          {
            ...recording,
            id: 20,
            title: 'a song',
            album: { ...recording.album, title: 'Compilation' },
          },
          ...Array.from({ length: 12 }, (_, index) => ({
            ...recording,
            id: index + 2,
            title: `Song ${index}`,
          })),
        ],
      }),
    );
    const matches = await client.searchSongs(
      'An Artist A Song',
      new AbortController().signal,
    );
    expect(matches).toHaveLength(13);
    expect(matches.map((song) => song.id)).toEqual(
      Array.from({ length: 13 }, (_, index) => index + 1),
    );
    expect(matches[0]!.title).toBe('A Song');
  });
  it.each([
    ['title', 'A Sogn', '/search'],
    ['artist', 'An Artst', '/search/artist'],
    ['album', 'An Albm', '/search/album'],
  ] as const)(
    'uses the %s catalog, preserves provider ranking and returns ten unique valid matches',
    async (field, query, path) => {
      const candidate = (id: number, value: string) =>
        field === 'artist'
          ? { id, name: value }
          : field === 'album'
            ? { id, title: value, artist: recording.artist }
            : { ...recording, id, title: value };
      const values = Array.from(
        { length: 12 },
        (_, index) => `${track[field]} ${index}`,
      );
      const { client, request } = create(
        json({
          data: [
            candidate(50, 'x'.repeat(201)),
            candidate(51, ''),
            candidate(1, values[0]!),
            candidate(52, values[0]!),
            ...values
              .slice(1)
              .map((value, index) => candidate(index + 2, value)),
          ],
        }),
      );
      const matches = await client.suggest(
        { field, query },
        new AbortController().signal,
      );
      expect(matches.map((match) => match[field])).toEqual(values.slice(0, 10));
      expect(matches[0]).toEqual({
        id: '1',
        source: 'deezer',
        title: field === 'title' ? values[0] : '',
        artist: field === 'artist' ? values[0] : track.artist,
        album:
          field === 'artist' ? '' : field === 'album' ? values[0] : track.album,
      });
      expect(request.mock.calls[0]![0].pathname).toBe(path);
      expect(request.mock.calls[0]![0].searchParams.get('q')).toBe(query);
      expect(request).toHaveBeenCalledTimes(1);
    },
  );
  it('preserves provider relevance among actual title matches and excludes artist-only matches', async () => {
    const { client } = create(
      json({
        data: [
          {
            ...recording,
            id: 10,
            title: 'Down with the Sickness',
            artist: { ...recording.artist, name: 'Disturbed' },
          },
          {
            ...recording,
            id: 11,
            title: 'Disturbia',
            artist: { ...recording.artist, name: 'Rihanna' },
          },
          {
            ...recording,
            id: 12,
            title: 'Disturb',
            artist: { ...recording.artist, name: 'Another Artist' },
          },
        ],
      }),
    );
    const matches = await client.suggest(
      { field: 'title', query: 'Disturb' },
      new AbortController().signal,
    );
    expect(matches.map((match) => match.title)).toEqual([
      'Disturbia',
      'Disturb',
    ]);
  });
  it('keeps concurrent catalog and artwork requests at least a second apart', async () => {
    let now = 10000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    const times: number[] = [];
    const client = new ArtworkClient(
      async (url) => {
        times.push(now);
        return json({
          data: [
            url.pathname === '/search/artist' ? recording.artist : recording,
          ],
        });
      },
      async (milliseconds) => {
        now += milliseconds;
      },
    );
    try {
      await Promise.all([
        client.suggest(
          { field: 'title', query: 'A Song' },
          new AbortController().signal,
        ),
        client.suggest(
          { field: 'artist', query: 'An Artist' },
          new AbortController().signal,
        ),
        client.find(track, new AbortController().signal),
      ]);
      expect(times).toEqual([10000, 11000, 12000]);
    } finally {
      clock.mockRestore();
    }
  });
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
      albumId: 3,
      albumImage: image,
    });
    const url = request.mock.calls[0]![0];
    expect(url.hostname).toBe('api.deezer.com');
    expect(url.searchParams.get('q')).toBe('An Artist A Song');
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]![1].redirect).toBe('error');
  });
  it('finds Rihanna Disturbia with a plain query when advanced field queries return nothing', async () => {
    const request = vi.fn<ArtworkFetch>().mockImplementation(async (url) =>
      json({
        data:
          url.searchParams.get('q') === 'Rihanna Disturbia'
            ? [
                {
                  id: 925118,
                  title: 'Disturbia',
                  title_short: 'Disturbia',
                  title_version: '',
                  duration: 238,
                  artist: { id: 564, name: 'Rihanna' },
                  album: {
                    id: 103248,
                    title: 'Good Girl Gone Bad: Reloaded',
                    cover_big: image,
                  },
                },
              ]
            : [],
      }),
    );
    const client = new ArtworkClient(request, async () => {});
    expect(
      await client.find(
        {
          title: 'Disturbia',
          artist: 'Rihanna',
          album: 'Good Girl Gone Bad: Reloaded',
          duration: 238,
        },
        new AbortController().signal,
      ),
    ).toEqual({
      trackId: 925118,
      albumId: 103248,
      albumImage: image,
    });
    expect(request).toHaveBeenCalledTimes(1);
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
    artistImage,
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

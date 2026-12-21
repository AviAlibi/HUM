import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mkdtemp,
  rm,
  unlink,
  mkdir,
  writeFile,
  readFile,
  access,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { Controller, type DesktopPorts } from './controller';
import { settingsSchema, type AudioInstruction } from '@shared/contracts';
import { AppDatabase } from '@main/infrastructure/database/app-database';
import { runtime } from '@main/desktop/desktop-runtime';
import { downloadSong } from '@main/features/downloads/song-downloader';
import { handleMediaRequest } from '@main/protocol/media-protocol';
import {
  ArtworkClient,
  type ArtworkMatch,
  type OnlineImage,
} from '@main/features/artwork/artwork-client';
import { makeMusic, silentWave, tinyPng } from '../../../tests/fixtures';

vi.mock('@main/features/downloads/song-downloader', () => ({
  downloadSong: vi.fn(),
}));

let temporary: string;
let root: string;
let controller: Controller;
let instructions: AudioInstruction[];
let ports: DesktopPorts;
let artwork: ArtworkClient;
beforeEach(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'HUM-controller-'));
  root = join(temporary, 'library');
  await makeMusic(root);
  instructions = [];
  ports = {
    suggestedLibraryRoot: join(temporary, 'suggested-library'),
    publish: () => {},
    progress: () => {},
    audio: (instruction) => {
      instructions.push(instruction);
    },
    chooseDirectory: async () => root,
    chooseMusic: async () => [],
    chooseImage: async () => null,
    showLibrary: () => {},
    toggleWidget: () => {},
    expandWidget: async () => {},
    openSearch: () => {},
    closeSearch: () => {},
    openFolder: async () => {},
    openExternal: async () => {},
    quit: () => {},
  };
  artwork = new ArtworkClient();
  controller = new Controller(join(temporary, 'data'), ports, artwork);
  await controller.initialize();
  await controller.audioEvent({ type: 'ready' });
  await controller.dispatch({ type: 'chooseRoot' });
});
afterEach(async () => {
  if (runtime.controller === controller) runtime.controller = null;
  await controller.shutdown();
  vi.restoreAllMocks();
  await rm(temporary, { recursive: true, force: true });
});

const trackId = (index: number) => controller.state.tracks[index]!.id;

// These integration tests repeatedly scan files and perform durable SQLite writes.
describe('player commands and audio coordination', { timeout: 15_000 }, () => {
  it('creates the suggested library only when selected and restores it on restart', async () => {
    const dataDirectory = join(temporary, 'first-run-data');
    let firstRun = new Controller(dataDirectory, ports, artwork);
    try {
      await firstRun.initialize();
      expect(firstRun.state.settings.libraryRoot).toBeNull();
      await expect(access(ports.suggestedLibraryRoot)).rejects.toThrow();
      await firstRun.dispatch({ type: 'useSuggestedRoot' });
      expect(firstRun.state.settings.libraryRoot).toBe(
        ports.suggestedLibraryRoot,
      );
      await expect(
        access(join(ports.suggestedLibraryRoot, 'Music')),
      ).resolves.toBeUndefined();
      await firstRun.shutdown();
      firstRun = new Controller(dataDirectory, ports, artwork);
      await firstRun.initialize();
      expect(firstRun.library?.root).toBe(ports.suggestedLibraryRoot);
    } finally {
      await firstRun.shutdown();
    }
  });

  it('does not replace an existing library with the suggested one', async () => {
    await expect(
      controller.dispatch({ type: 'useSuggestedRoot' }),
    ).rejects.toThrow('A music directory is already selected.');
    expect(controller.library?.root).toBe(root);
    expect(controller.state.settings.libraryRoot).toBe(root);
    await expect(access(ports.suggestedLibraryRoot)).rejects.toThrow();
  });

  it('does not serialize online search with local queue edits and rejects searches after shutdown', async () => {
    const pending: { resolve?: (songs: []) => void } = {};
    vi.spyOn(artwork, 'searchSongs').mockImplementation(
      () =>
        new Promise((resolve) => {
          pending.resolve = resolve;
        }),
    );
    const signal = new AbortController().signal;
    const search = controller.searchOnlineSongs('Rihanna', signal);
    await controller.dispatch({ type: 'append', trackId: trackId(0) });
    expect(controller.queue.upcoming).toHaveLength(1);
    if (!pending.resolve) throw new Error('The search did not start.');
    pending.resolve([]);
    await expect(search).resolves.toEqual([]);
    await controller.shutdown();
    await expect(
      controller.searchOnlineSongs('Rihanna', signal),
    ).rejects.toThrow('shut down');
  });

  it('starts the first downloaded song immediately but appends later downloads without interrupting playback', async () => {
    vi.spyOn(controller.artworkJobs, 'needsArtwork').mockReturnValue(false);
    const firstPath = join(root, 'Music', 'Downloaded first.wav');
    const secondPath = join(root, 'Music', 'Downloaded second.wav');
    await writeFile(firstPath, silentWave());
    await writeFile(secondPath, silentWave());
    vi.mocked(downloadSong)
      .mockResolvedValueOnce(firstPath)
      .mockResolvedValueOnce(secondPath);

    await controller.dispatch({
      type: 'downloadSong',
      title: 'Downloaded first',
      artist: 'Artist',
      album: 'Album',
    });

    const first = controller.state.tracks.find(
      (track) => track.title === 'Downloaded first',
    )!;
    expect(controller.queue.current?.trackId).toBe(first.id);
    expect(controller.queue.upcoming).toHaveLength(0);
    expect(instructions.at(-1)).toMatchObject({
      type: 'load',
      autoplay: true,
    });

    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    const current = controller.queue.current;
    const playbackId = controller.state.playbackId;
    const instructionCount = instructions.length;
    await controller.dispatch({
      type: 'downloadSong',
      title: 'Downloaded second',
      artist: 'Artist',
      album: 'Album',
    });

    const second = controller.state.tracks.find(
      (track) => track.title === 'Downloaded second',
    )!;
    expect(controller.queue.current).toEqual(current);
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toContain(
      second.id,
    );
    expect(controller.state.playbackId).toBe(playbackId);
    expect(instructions).toHaveLength(instructionCount);
  });

  it('downloads into a playlist without starting playback or changing the queue', async () => {
    vi.spyOn(controller.artworkJobs, 'needsArtwork').mockReturnValue(false);
    await controller.dispatch({
      type: 'savePlaylist',
      name: 'Focus',
      description: '',
      tracks: [],
    });
    const playlist = controller.state.playlists[0]!;
    const firstPath = join(root, 'Music', 'Online first.wav');
    const secondPath = join(root, 'Music', 'Online second.wav');
    await writeFile(firstPath, silentWave());
    await writeFile(secondPath, silentWave());
    vi.mocked(downloadSong)
      .mockResolvedValueOnce(firstPath)
      .mockResolvedValueOnce(secondPath);
    await controller.dispatch({
      type: 'downloadSong',
      title: 'Online first',
      artist: 'Artist',
      playlistId: playlist.id,
    });
    expect(controller.queue.current).toBeNull();
    expect(controller.queue.upcoming).toHaveLength(0);
    expect(controller.state.playlists[0]!.tracks).toEqual(['Online first.wav']);
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await controller.dispatch({ type: 'append', trackId: trackId(1) });
    const current = controller.queue.current;
    const upcoming = [...controller.queue.upcoming];
    const instructionCount = instructions.length;
    await controller.dispatch({
      type: 'downloadSong',
      title: 'Online second',
      artist: 'Artist',
      playlistId: playlist.id,
    });
    expect(controller.queue.current).toEqual(current);
    expect(controller.queue.upcoming).toEqual(upcoming);
    expect(instructions).toHaveLength(instructionCount);
    expect(controller.state.playlists[0]!.tracks).toEqual([
      'Online first.wav',
      'Online second.wav',
    ]);
  });

  it('keeps a downloaded song in the library if its destination playlist is deleted', async () => {
    await controller.dispatch({
      type: 'savePlaylist',
      name: 'Focus',
      description: '',
      tracks: [],
    });
    const playlist = controller.state.playlists[0]!;
    const savedPath = join(root, 'Music', 'Online song.wav');
    await writeFile(savedPath, silentWave());
    let finishDownload: ((path: string) => void) | undefined;
    vi.mocked(downloadSong).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishDownload = resolve;
        }),
    );
    const download = controller.dispatch({
      type: 'downloadSong',
      title: 'Online song',
      artist: 'Artist',
      playlistId: playlist.id,
    });
    await vi.waitFor(() => expect(finishDownload).toBeDefined());
    await controller.dispatch({
      type: 'deletePlaylist',
      playlistId: playlist.id,
    });
    finishDownload!(savedPath);
    await expect(download).rejects.toThrow(
      'was added to the library, but its playlist no longer exists',
    );
    expect(
      controller.state.tracks.some((track) => track.title === 'Online song'),
    ).toBe(true);
    expect(controller.queue.current).toBeNull();
    expect(controller.queue.upcoming).toHaveLength(0);
  });

  it('preserves songs appended while editing and rejects conflicting changes', async () => {
    const [first, second] = controller.state.tracks;
    if (!first || !second) throw new Error('Test tracks are missing.');
    await controller.dispatch({
      type: 'savePlaylist',
      name: 'Focus',
      description: '',
      tracks: [first.relativePath],
    });
    const playlist = controller.state.playlists[0]!;
    await controller.dispatch({
      type: 'addTrackToPlaylist',
      playlistId: playlist.id,
      trackId: second.id,
    });
    await controller.dispatch({
      type: 'savePlaylist',
      id: playlist.id,
      name: 'Focus',
      description: '',
      tracks: [],
      baseTracks: [first.relativePath],
    });
    expect(controller.state.playlists[0]!.tracks).toEqual([
      second.relativePath,
    ]);
    await expect(
      controller.dispatch({
        type: 'savePlaylist',
        id: playlist.id,
        name: 'Focus',
        description: '',
        tracks: [],
        baseTracks: [first.relativePath],
      }),
    ).rejects.toThrow('changed while you were editing');
    expect(controller.state.playlists[0]!.tracks).toEqual([
      second.relativePath,
    ]);
  });

  it('re-imports and plays a downloaded file that was previously removed from the library', async () => {
    vi.spyOn(controller.artworkJobs, 'needsArtwork').mockReturnValue(false);
    const removed = controller.state.tracks[0]!;
    const savedPath = join(root, 'Music', removed.relativePath);
    await controller.dispatch({ type: 'removeTrack', trackId: removed.id });
    vi.mocked(downloadSong).mockResolvedValue(savedPath);

    await controller.dispatch({
      type: 'downloadSong',
      title: 'Disturbia',
      artist: 'Rihanna',
      album: 'Good Girl Gone Bad',
    });

    const imported = controller.state.tracks.find(
      (track) => track.id === removed.id,
    );
    expect(imported?.title).toBe('Disturbia');
    expect(controller.queue.current?.trackId).toBe(removed.id);
    expect(instructions.at(-1)).toMatchObject({
      type: 'load',
      autoplay: true,
    });
  });

  it('automatically looks up replacement artwork after clearing a missing image', async () => {
    const id = trackId(0);
    await controller.dispatch({
      type: 'updateTrackDetails',
      trackId: id,
      title: 'Song',
      artist: 'Artist',
    });
    const track = controller.state.tracks.find((song) => song.id === id)!;
    const source = join(temporary, 'custom-cover.png');
    await writeFile(source, tinyPng);
    await controller.library!.setEntityImage('song', track.id, source);
    const missing = controller.database.imageFor(
      controller.library!.libraryId,
      'song',
      track.id,
    )!;
    const path = await controller.library!.imagePath(missing.id);
    if (!path) throw new Error('The saved artwork path was not resolved.');
    await unlink(path);
    const replacement: OnlineImage = {
      data: tinyPng,
      provider: 'deezer',
      sourceUrl:
        'https://cdn-images.dzcdn.net/images/cover/replacement/image.jpg',
      sourcePage: 'https://www.deezer.com/album/3',
    };
    const findArtwork = vi
      .spyOn(controller.artworkJobs, 'findArtwork')
      .mockResolvedValue(replacement);
    runtime.controller = controller;

    const response = await handleMediaRequest(
      new Request(`https://media/image/${missing.id}`),
    );
    await controller.artworkJobs.settled();

    expect(response.status).toBe(404);
    expect(findArtwork).toHaveBeenCalledWith(
      expect.objectContaining({ id: track.id }),
      expect.any(AbortSignal),
    );
    expect(
      controller.database.imageFor(
        controller.library!.libraryId,
        'song',
        track.id,
      )?.sourceUrl,
    ).toBe(replacement.sourceUrl);
  });

  it('keeps artwork opt-in and downloads only song covers without changing audio or replacing custom covers', async () => {
    const match: ArtworkMatch = {
      trackId: 1,
      albumId: 3,
      albumImage: 'https://cdn-images.dzcdn.net/images/cover/abc/image.jpg',
    };
    const find = vi.spyOn(artwork, 'find').mockResolvedValue(match);
    const download = vi
      .spyOn(artwork, 'download')
      .mockImplementation(async (url, kind, id) => ({
        data: tinyPng,
        provider: 'deezer',
        sourceUrl: url,
        sourcePage: `https://www.deezer.com/${kind}/${id}`,
      }));
    expect(find).not.toHaveBeenCalled();
    await controller.dispatch({
      type: 'updateTrackDetails',
      trackId: trackId(0),
      title: 'Song',
      artist: 'Artist',
      album: 'Album',
    });
    const track = controller.state.tracks.find(
      (song) => song.title === 'Song',
    )!;
    const original = await readFile(join(root, 'Music', track.relativePath));
    await controller.dispatch({ type: 'findArtwork', trackId: track.id });
    await vi.waitFor(() => expect(controller.state.artworkBusy).toBe(false), {
      timeout: 5000,
    });
    expect(download).toHaveBeenCalledExactlyOnceWith(
      match.albumImage,
      'album',
      match.albumId,
      expect.any(AbortSignal),
    );
    const image = controller.database.imageFor(
      controller.library!.libraryId,
      'song',
      track.id,
    )!;
    expect(image.provider).toBe('deezer');
    expect(image.sourcePage).toBe('https://www.deezer.com/album/3');
    expect(
      controller.database.imageFor(
        controller.library!.libraryId,
        'artist',
        track.artistId!,
      ),
    ).toBeNull();
    expect(
      controller.database.imageFor(
        controller.library!.libraryId,
        'album',
        track.albumId!,
      ),
    ).toBeNull();
    const cover = join(temporary, 'custom.png');
    await writeFile(cover, tinyPng);
    ports.chooseImage = async () => cover;
    await controller.dispatch({
      type: 'chooseEntityImage',
      entity: 'song',
      id: track.id,
    });
    const custom = controller.database.imageFor(
      controller.library!.libraryId,
      'song',
      track.id,
    )!;
    await controller.dispatch({ type: 'findArtwork' });
    expect(download).toHaveBeenCalledTimes(1);
    expect(
      controller.database.imageFor(
        controller.library!.libraryId,
        'song',
        track.id,
      )!.id,
    ).toBe(custom.id);
    await controller.dispatch({ type: 'setAutomaticArtwork', enabled: true });
    expect(find).toHaveBeenCalledTimes(1);
    expect(controller.state.notices).toEqual([]);
    expect(await readFile(join(root, 'Music', track.relativePath))).toEqual(
      original,
    );
  }, 15_000);

  it.each(['found', 'missing', 'download-error'] as const)(
    'handles explicit artwork lookup over an uploaded cover: %s',
    async (result) => {
      const id = trackId(0);
      await controller.dispatch({
        type: 'updateTrackDetails',
        trackId: id,
        title: 'Song',
        artist: 'Artist',
        album: 'Album',
      });
      const path = join(temporary, 'uploaded.png');
      await writeFile(path, tinyPng);
      ports.chooseImage = async () => path;
      await controller.dispatch({
        type: 'chooseEntityImage',
        entity: 'song',
        id,
      });
      const custom = controller.database.imageFor(
        controller.library!.libraryId,
        'song',
        id,
      )!;
      const track = controller.state.tracks.find((song) => song.id === id)!;
      const original = await readFile(join(root, 'Music', track.relativePath));
      const match: ArtworkMatch = {
        trackId: 1,
        albumId: 3,
        albumImage: 'https://cdn-images.dzcdn.net/images/cover/abc/image.jpg',
      };
      const find = vi
        .spyOn(artwork, 'find')
        .mockResolvedValue(result === 'missing' ? null : match);
      const download = vi
        .spyOn(artwork, 'download')
        .mockImplementation(async () => {
          if (result === 'download-error')
            throw new Error('Artwork download failed');
          return {
            data: tinyPng,
            provider: 'deezer',
            sourceUrl: match.albumImage!,
            sourcePage: 'https://www.deezer.com/album/3',
          };
        });
      await controller.dispatch({ type: 'findArtwork', trackId: id });
      await vi.waitFor(() => expect(controller.state.artworkBusy).toBe(false));
      expect(find).toHaveBeenCalledTimes(1);
      const current = controller.database.imageFor(
        controller.library!.libraryId,
        'song',
        id,
      )!;
      if (result === 'found') {
        expect(current.id).not.toBe(custom.id);
        expect(current.provider).toBe('deezer');
        expect(
          controller.state.tracks.find((song) => song.id === id)!.imageId,
        ).toBe(current.id);
        expect(controller.state.notices).toEqual([]);
      } else {
        expect(current.id).toBe(custom.id);
        expect(controller.state.notices.at(-1)).toMatchObject({
          level: 'error',
          message:
            result === 'missing'
              ? 'No matching cover found for 1 song(s).'
              : 'Artwork download failed',
        });
      }
      if (result === 'missing') expect(download).not.toHaveBeenCalled();
      expect(await readFile(join(root, 'Music', track.relativePath))).toEqual(
        original,
      );
    },
  );

  it('keeps a newer uploaded cover when an earlier explicit lookup finishes downloading', async () => {
    const id = trackId(0);
    await controller.dispatch({
      type: 'updateTrackDetails',
      trackId: id,
      title: 'Song',
      artist: 'Artist',
    });
    const path = join(temporary, 'uploaded.png');
    await writeFile(path, tinyPng);
    ports.chooseImage = async () => path;
    await controller.dispatch({
      type: 'chooseEntityImage',
      entity: 'song',
      id,
    });
    const image: OnlineImage = {
      data: tinyPng,
      provider: 'deezer',
      sourceUrl: 'https://cdn-images.dzcdn.net/images/cover/abc/image.jpg',
      sourcePage: 'https://www.deezer.com/album/3',
    };
    vi.spyOn(artwork, 'find').mockResolvedValue({
      trackId: 1,
      albumId: 3,
      albumImage: image.sourceUrl,
    });
    const pending: { complete?: (value: OnlineImage) => void } = {};
    const download = vi.spyOn(artwork, 'download').mockImplementation(
      (_url, _kind, _id, signal) =>
        new Promise<OnlineImage>((resolve, reject) => {
          pending.complete = resolve;
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        }),
    );
    await controller.dispatch({ type: 'findArtwork', trackId: id });
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    await controller.dispatch({
      type: 'chooseEntityImage',
      entity: 'song',
      id,
    });
    const latest = controller.database.imageFor(
      controller.library!.libraryId,
      'song',
      id,
    )!;
    if (!pending.complete) throw new Error('Artwork download did not start.');
    pending.complete(image);
    await vi.waitFor(() => expect(controller.state.artworkBusy).toBe(false));
    expect(
      controller.database.imageFor(controller.library!.libraryId, 'song', id)!
        .id,
    ).toBe(latest.id);
    expect(controller.state.notices).toEqual([]);
  });

  it('invalidates old search failures, caches new misses and permits explicit retries', async () => {
    const find = vi.spyOn(artwork, 'find').mockResolvedValue(null);
    await controller.dispatch({
      type: 'updateTrackDetails',
      trackId: trackId(0),
      title: 'Song',
      artist: 'Artist',
      album: 'Album',
    });
    const song = controller.state.tracks.find((song) => song.title === 'Song')!;
    const id = song.id;
    controller.database.write(
      `artwork-retry:${controller.library!.libraryId}:${id}`,
      {
        signature: JSON.stringify([
          song.title,
          song.artist,
          song.album,
          song.duration,
        ]),
        retryAt: Date.now() + 24 * 60 * 60 * 1000,
      },
    );
    await controller.dispatch({ type: 'setAutomaticArtwork', enabled: true });
    await vi.waitFor(() => expect(controller.state.artworkBusy).toBe(false), {
      timeout: 5000,
    });
    expect(controller.state.settings.automaticArtwork).toBe(true);
    await controller.dispatch({ type: 'rescan' });
    expect(find).toHaveBeenCalledTimes(1);
    await controller.dispatch({ type: 'findArtwork', trackId: id });
    await vi.waitFor(() => expect(controller.state.artworkBusy).toBe(false), {
      timeout: 5000,
    });
    expect(find).toHaveBeenCalledTimes(2);
    expect(controller.state.notices.at(-1)).toMatchObject({
      level: 'error',
      message: 'No matching cover found for 1 song(s).',
    });
    await controller.shutdown();
    const restored = new Controller(join(temporary, 'data'), ports, artwork);
    try {
      await restored.initialize();
      expect(restored.library?.root).toBe(root);
      expect(restored.state.settings.automaticArtwork).toBe(true);
      expect(
        restored.state.notices.some((notice) => notice.level === 'error'),
      ).toBe(false);
      expect(find).toHaveBeenCalledTimes(2);
    } finally {
      await restored.shutdown();
    }
  }, 15_000);

  it('does not block playback while network lookup is pending and cancels cleanly', async () => {
    let aborted = false;
    vi.spyOn(artwork, 'find').mockImplementation(
      (_track, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              aborted = true;
              reject(signal.reason);
            },
            { once: true },
          );
        }),
    );
    await controller.dispatch({
      type: 'updateTrackDetails',
      trackId: trackId(0),
      title: 'Song',
      artist: 'Artist',
    });
    const id = controller.state.tracks.find(
      (song) => song.title === 'Song',
    )!.id;
    await controller.dispatch({ type: 'findArtwork', trackId: id });
    expect(controller.state.artworkBusy).toBe(true);
    expect(controller.state.notices).toEqual([]);
    await controller.dispatch({ type: 'playNow', trackId: id });
    await controller.audioEvent({
      type: 'playing',
      playbackId: controller.state.playbackId,
    });
    expect(controller.state.status).toBe('playing');
    await controller.dispatch({ type: 'cancelArtwork' });
    expect(aborted).toBe(true);
    expect(controller.state.artworkBusy).toBe(false);
    expect(
      controller.state.notices.some((notice) => notice.level === 'error'),
    ).toBe(false);
    await controller.shutdown();
  });

  it('reports provider errors without leaving artwork busy or poisoning later commands', async () => {
    vi.spyOn(artwork, 'find').mockRejectedValue(
      new Error('Deezer unavailable'),
    );
    await controller.dispatch({
      type: 'updateTrackDetails',
      trackId: trackId(0),
      title: 'Song',
      artist: 'Artist',
    });
    const id = controller.state.tracks.find(
      (song) => song.title === 'Song',
    )!.id;
    await controller.dispatch({ type: 'findArtwork', trackId: id });
    await vi.waitFor(() => expect(controller.state.artworkBusy).toBe(false), {
      timeout: 5000,
    });
    expect(controller.state.notices.at(-1)).toMatchObject({
      level: 'error',
      message: 'Deezer unavailable',
    });
    await controller.dispatch({ type: 'append', trackId: id });
    expect(controller.queue.upcoming).toHaveLength(1);
  });
  it('does not persist defaults when legacy preferences fail validation at startup', async () => {
    const legacyData = join(temporary, 'invalid-preferences');
    const failed = new Controller(legacyData, ports);
    const path = join(legacyData, 'settings.json');
    await writeFile(path, '{broken');
    await expect(failed.initialize()).rejects.toThrow('settings.json');
    await failed.shutdown();
    const database = new AppDatabase(join(legacyData, 'hum.sqlite'));
    try {
      expect(database.read('settings', settingsSchema)).toBeNull();
      expect(await readFile(path, 'utf8')).toBe('{broken');
    } finally {
      database.close();
    }
  });
  it('records actual playlist plays once per occurrence and excludes paused time, seek distance and renderer reloads', async () => {
    let elapsed = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
    await controller.dispatch({
      type: 'savePlaylist',
      name: 'History',
      description: '',
      tracks: [
        controller.state.tracks[0]!.relativePath,
        controller.state.tracks[0]!.relativePath,
        controller.state.tracks[1]!.relativePath,
      ],
    });
    const playlistId = controller.state.playlists[0]!.id;
    await controller.dispatch({ type: 'playPlaylist', playlistId });
    const connection = controller.database.connection;
    const logs = () =>
      connection.prepare('SELECT * FROM playback_logs ORDER BY rowid').all();
    expect(logs()).toHaveLength(0);
    let playbackId = controller.state.playbackId;
    await controller.audioEvent({ type: 'playing', playbackId });
    await controller.audioEvent({ type: 'playing', playbackId });
    elapsed = 5_000;
    await controller.dispatch({ type: 'togglePlayback' });
    elapsed = 25_000;
    await controller.dispatch({ type: 'seek', position: 20 });
    await controller.dispatch({ type: 'togglePlayback' });
    await controller.audioEvent({ type: 'playing', playbackId });
    elapsed = 28_000;
    await controller.dispatch({ type: 'seek', position: 4 });
    await controller.audioEvent({ type: 'ready' });
    await controller.audioEvent({ type: 'playing', playbackId });
    expect(logs()).toHaveLength(1);
    playbackId = controller.state.playbackId;
    await controller.audioEvent({ type: 'playing', playbackId });
    elapsed = 30_000;
    await controller.audioEvent({ type: 'ended', playbackId });
    await controller.audioEvent({ type: 'ended', playbackId });
    expect(logs()[0]).toMatchObject({
      song_id: trackId(0),
      playlist_id: playlistId,
      playlist_name: 'History',
      outcome: 'completed',
      listened_seconds: 10,
    });
    await controller.audioEvent({
      type: 'playing',
      playbackId: controller.state.playbackId,
    });
    elapsed = 32_000;
    await controller.dispatch({ type: 'skip' });
    expect(logs()).toHaveLength(2);
    expect(logs()[1]).toMatchObject({
      song_id: trackId(0),
      outcome: 'skipped',
      listened_seconds: 2,
    });
    expect(logs()[0]!['queue_entry_id']).not.toBe(logs()[1]!['queue_entry_id']);
    expect(logs()[0]!['app_session_id']).toBe(logs()[1]!['app_session_id']);
    await controller.shutdown();
    const reopened = new AppDatabase(join(temporary, 'data', 'hum.sqlite'));
    try {
      expect(
        reopened.connection
          .prepare('SELECT status,ended_at FROM app_sessions')
          .get(),
      ).toMatchObject({ status: 'closed', ended_at: expect.any(String) });
      expect(
        reopened.connection.prepare('PRAGMA foreign_key_check').all(),
      ).toEqual([]);
    } finally {
      reopened.close();
    }
  });

  it('links plays across library changes to the same running session without colliding song IDs', async () => {
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await controller.audioEvent({
      type: 'playing',
      playbackId: controller.state.playbackId,
    });
    root = join(temporary, 'second-library');
    await makeMusic(root);
    await controller.dispatch({ type: 'chooseRoot' });
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await controller.audioEvent({
      type: 'playing',
      playbackId: controller.state.playbackId,
    });
    const logs = controller.database.connection
      .prepare('SELECT * FROM playback_logs ORDER BY rowid')
      .all();
    expect(logs).toHaveLength(2);
    expect(logs[0]!['song_id']).toBe(logs[1]!['song_id']);
    expect(logs[0]!['library_id']).not.toBe(logs[1]!['library_id']);
    expect(logs[0]!['app_session_id']).toBe(logs[1]!['app_session_id']);
    expect(logs[0]!['outcome']).toBe('library-changed');
    expect(
      controller.database.connection.prepare('PRAGMA foreign_key_check').all(),
    ).toEqual([]);
  });

  it('does not count buffering time and retains historical playlist names after deletion', async () => {
    let elapsed = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
    await controller.dispatch({
      type: 'savePlaylist',
      name: 'Deleted playlist',
      description: '',
      tracks: [controller.state.tracks[0]!.relativePath],
    });
    const playlistId = controller.state.playlists[0]!.id;
    await controller.dispatch({ type: 'playPlaylist', playlistId });
    const playbackId = controller.state.playbackId;
    await controller.audioEvent({ type: 'playing', playbackId });
    elapsed = 3_000;
    await controller.audioEvent({ type: 'waiting', playbackId });
    elapsed = 20_000;
    await controller.audioEvent({ type: 'playing', playbackId });
    await controller.dispatch({ type: 'deletePlaylist', playlistId });
    elapsed = 22_000;
    await controller.audioEvent({
      type: 'error',
      playbackId,
      message: 'Decoder stopped',
    });
    expect(
      controller.database.connection
        .prepare('SELECT * FROM playback_logs')
        .get(),
    ).toMatchObject({
      playlist_id: null,
      playlist_name: 'Deleted playlist',
      outcome: 'error',
      listened_seconds: 5,
    });
  });

  it('migrates preferences and per-library queue JSON to SQLite, leaving originals unchanged and restoring paused', async () => {
    const legacyData = join(temporary, 'legacy-data');
    const restored = new Controller(legacyData, ports);
    try {
      const settings = settingsSchema.parse({
        libraryRoot: root,
        volume: 0.33,
      });
      const settingsPath = join(legacyData, 'settings.json');
      const key = createHash('sha256').update(root).digest('hex');
      await mkdir(join(legacyData, 'sessions'));
      const queue = {
        version: 1,
        current: { id: randomUUID(), trackId: trackId(0), source: 'manual' },
        upcoming: [{ id: randomUUID(), trackId: trackId(1), source: 'manual' }],
        position: 7,
        loopQueue: true,
      };
      const queuePath = join(legacyData, 'sessions', `${key}.json`);
      await writeFile(settingsPath, JSON.stringify(settings));
      await writeFile(queuePath, JSON.stringify(queue));
      await restored.initialize();
      expect(restored.state.settings.volume).toBe(0.33);
      expect(restored.state.status).toBe('paused');
      expect(restored.state.position).toBe(7);
      expect(restored.queue.loopQueue).toBe(true);
      expect(restored.queue.upcoming).toHaveLength(1);
      expect(
        restored.database.connection
          .prepare('SELECT count(*) AS count FROM playback_logs')
          .get()?.['count'],
      ).toBe(0);
      await restored.dispatch({ type: 'volume', volume: 0.55 });
      expect(restored.database.read('settings', settingsSchema)?.volume).toBe(
        0.55,
      );
      expect(JSON.parse(await readFile(settingsPath, 'utf8'))).toEqual(
        settings,
      );
      expect(JSON.parse(await readFile(queuePath, 'utf8'))).toEqual(queue);
    } finally {
      await restored.shutdown();
    }
  });

  it('plays from a playlist song, loops the full playlist, and restores its playback context paused', async () => {
    await controller.dispatch({
      type: 'savePlaylist',
      name: 'Focus',
      description: '',
      tracks: controller.state.tracks.map((track) => track.relativePath),
    });
    const playlist = controller.state.playlists[0]!;
    await controller.dispatch({ type: 'append', trackId: trackId(0) });
    await controller.dispatch({
      type: 'playPlaylist',
      playlistId: playlist.id,
      startIndex: 1,
      loop: true,
    });
    expect(controller.queue.current?.trackId).toBe(trackId(1));
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      trackId(2),
    ]);
    expect(instructions.at(-1)).toMatchObject({ type: 'load', autoplay: true });
    for (let index = 0; index < 2; index++) {
      await controller.audioEvent({
        type: 'ended',
        playbackId: controller.state.playbackId,
      });
    }
    expect(controller.queue.current?.trackId).toBe(trackId(0));
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      trackId(1),
      trackId(2),
    ]);
    const generation = controller.state.playbackId;
    await controller.dispatch({
      type: 'setPlaylistShuffle',
      playlistId: playlist.id,
      enabled: true,
    });
    expect(controller.state.playbackId).toBe(generation);
    expect(controller.snapshot().playlistPlayback?.shuffled).toBe(true);
    await controller.shutdown();
    const restored = new Controller(join(temporary, 'data'), ports);
    await restored.initialize();
    expect(restored.state.status).toBe('paused');
    expect(restored.snapshot().playlistPlayback?.playlistId).toBe(playlist.id);
    expect(restored.queue.loopQueue).toBe(true);
    await restored.shutdown();
  });

  it('skips unavailable playlist songs but rejects an unavailable selected occurrence without changing playback', async () => {
    await controller.dispatch({
      type: 'savePlaylist',
      name: 'Partial',
      description: '',
      tracks: ['missing.wav', controller.state.tracks[0]!.relativePath],
    });
    const playlistId = controller.state.playlists[0]!.id;
    await controller.dispatch({
      type: 'playPlaylist',
      playlistId,
      startIndex: 1,
    });
    expect(controller.queue.current?.trackId).toBe(trackId(0));
    expect(controller.state.notices.at(-1)?.message).toContain(
      'Skipped 1 missing',
    );
    const current = controller.queue.current;
    await expect(
      controller.dispatch({ type: 'playPlaylist', playlistId, startIndex: 0 }),
    ).rejects.toThrow('Playlist song not found');
    expect(controller.queue.current).toEqual(current);
    await expect(
      controller.dispatch({ type: 'playPlaylist', playlistId, startIndex: 50 }),
    ).rejects.toThrow('Playlist song not found');
    expect(controller.queue.current).toEqual(current);
  });

  it('plays a selected song without changing upcoming entries or loop mode', async () => {
    const [a, b, c] = [trackId(0), trackId(1), trackId(2)];
    await controller.dispatch({ type: 'playNow', trackId: a });
    for (const trackId of [b, c, b])
      await controller.dispatch({ type: 'append', trackId });
    await controller.dispatch({ type: 'setLoopQueue', enabled: true });
    const upcoming = [...controller.queue.upcoming];
    await controller.dispatch({ type: 'playNow', trackId: c });
    expect(controller.queue.current?.trackId).toBe(c);
    expect(controller.queue.upcoming).toEqual(upcoming);
    expect(controller.queue.loopQueue).toBe(true);
    expect(instructions.at(-1)).toMatchObject({ type: 'load', autoplay: true });
  });

  it('removes all queued copies of a deleted song without interrupting another song', async () => {
    const [a, b, c] = [trackId(0), trackId(1), trackId(2)];
    await controller.dispatch({ type: 'playNow', trackId: a });
    for (const trackId of [b, c, b])
      await controller.dispatch({ type: 'append', trackId });
    const remaining = controller.queue.upcoming[1];
    const generation = controller.state.playbackId;
    const instructionCount = instructions.length;
    await controller.dispatch({ type: 'removeTrack', trackId: b });
    expect(controller.queue.upcoming).toEqual([remaining]);
    expect(controller.queue.current?.trackId).toBe(a);
    expect(controller.state.playbackId).toBe(generation);
    expect(instructions).toHaveLength(instructionCount);
    await controller.dispatch({ type: 'rescan' });
    expect(controller.state.tracks.some((track) => track.id === b)).toBe(false);
    await expect(
      controller.dispatch({ type: 'append', trackId: b }),
    ).rejects.toThrow('Song not found');
  });

  it.each([true, false])(
    'advances past a deleted current song without recycling it, preserving autoplay=%s',
    async (autoplay) => {
      const [a, b] = [trackId(0), trackId(1)];
      await controller.dispatch({ type: 'playNow', trackId: a });
      if (!autoplay) await controller.dispatch({ type: 'togglePlayback' });
      for (const trackId of [a, b, a])
        await controller.dispatch({ type: 'append', trackId });
      await controller.dispatch({ type: 'setLoopQueue', enabled: true });
      const generation = controller.state.playbackId;
      await controller.dispatch({ type: 'removeTrack', trackId: a });
      expect(controller.queue.current?.trackId).toBe(b);
      expect(controller.queue.upcoming).toEqual([]);
      expect(controller.queue.loopQueue).toBe(true);
      expect(instructions.at(-1)).toMatchObject({ type: 'load', autoplay });
      await controller.audioEvent({ type: 'ended', playbackId: generation });
      expect(controller.queue.current?.trackId).toBe(b);
      await controller.shutdown();
      const restored = new Controller(join(temporary, 'data'), ports);
      await restored.initialize();
      expect(restored.state.tracks.some((track) => track.id === a)).toBe(false);
      expect(restored.queue.current?.trackId).toBe(b);
      await restored.dispatch({ type: 'removeTrack', trackId: b });
      expect(restored.queue.current).toBeNull();
      expect(restored.state.status).toBe('idle');
      await restored.shutdown();
    },
  );

  it('loops completion and skip, but discards removed entries and stops looping on clear', async () => {
    const [a, b] = [trackId(0), trackId(1)];
    await controller.dispatch({ type: 'playNow', trackId: a });
    await controller.dispatch({ type: 'append', trackId: b });
    await controller.dispatch({ type: 'setLoopQueue', enabled: true });
    const generation = controller.state.playbackId;
    await controller.audioEvent({ type: 'ended', playbackId: generation });
    await controller.audioEvent({ type: 'ended', playbackId: generation });
    expect(controller.queue.current?.trackId).toBe(b);
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      a,
    ]);
    await controller.dispatch({ type: 'skip' });
    expect(controller.queue.current?.trackId).toBe(a);
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      b,
    ]);
    await controller.dispatch({ type: 'removeCurrent' });
    expect(controller.queue.current?.trackId).toBe(b);
    expect(controller.queue.upcoming).toEqual([]);
    await controller.dispatch({ type: 'append', trackId: a });
    await controller.dispatch({ type: 'clearQueue' });
    expect(controller.snapshot().loopQueue).toBe(false);
    expect(controller.queue.current?.trackId).toBe(b);
    await controller.audioEvent({
      type: 'ended',
      playbackId: controller.state.playbackId,
    });
    expect(controller.queue.current).toBeNull();
    expect(controller.state.status).toBe('idle');
  });

  // Repeated scans and durable SQLite writes can exceed 5s on hosted signing runners.
  it('keeps loop mode per library through rescans, switches and restart', async () => {
    await controller.dispatch({ type: 'setLoopQueue', enabled: true });
    await controller.dispatch({ type: 'rescan' });
    expect(controller.snapshot().loopQueue).toBe(true);
    const other = join(temporary, 'other-library');
    await makeMusic(other);
    ports.chooseDirectory = async () => other;
    await controller.dispatch({ type: 'chooseRoot' });
    expect(controller.snapshot().loopQueue).toBe(false);
    ports.chooseDirectory = async () => root;
    await controller.dispatch({ type: 'chooseRoot' });
    expect(controller.snapshot().loopQueue).toBe(true);
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await controller.shutdown();
    const restored = new Controller(join(temporary, 'data'), ports);
    await restored.initialize();
    expect(restored.snapshot().loopQueue).toBe(true);
    expect(restored.state.status).toBe('paused');
    await restored.shutdown();
  }, 15_000);

  it('adds songs to the current playlist without losing existing details or duplicates', async () => {
    const first = controller.state.tracks[0]!;
    const second = controller.state.tracks[1]!;
    await controller.dispatch({
      type: 'savePlaylist',
      name: 'Mix',
      description: 'Favorites',
      tracks: [first.relativePath],
    });
    const playlist = controller.state.playlists[0]!;
    await controller.dispatch({
      type: 'addTrackToPlaylist',
      playlistId: playlist.id,
      trackId: second.id,
    });
    await controller.dispatch({
      type: 'addTrackToPlaylist',
      playlistId: playlist.id,
      trackId: first.id,
    });
    expect(controller.state.playlists[0]).toMatchObject({
      id: playlist.id,
      name: 'Mix',
      description: 'Favorites',
      tracks: [first.relativePath, second.relativePath, first.relativePath],
    });
    await expect(
      controller.dispatch({
        type: 'addTrackToPlaylist',
        playlistId: playlist.id,
        trackId: 'missing',
      }),
    ).rejects.toThrow('Song not found');
    expect(controller.state.playlists[0]!.tracks).toEqual([
      first.relativePath,
      second.relativePath,
      first.relativePath,
    ]);
  });

  it('appends a full playlist at the tail in order with duplicates, without interrupting playback', async () => {
    const paths = [2, 0, 2].map(
      (index) => controller.state.tracks[index]!.relativePath,
    );
    await controller.dispatch({
      type: 'savePlaylist',
      name: 'Mix',
      description: '',
      tracks: paths,
    });
    const playlist = controller.state.playlists[0]!;
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    const existing = {
      id: randomUUID(),
      trackId: trackId(1),
      source: 'suggestion' as const,
    };
    controller.queue.upcoming.push(existing);
    const generation = controller.state.playbackId;
    await controller.dispatch({
      type: 'appendPlaylist',
      playlistId: playlist.id,
    });
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      trackId(1),
      trackId(2),
      trackId(0),
      trackId(2),
    ]);
    expect(
      new Set(controller.queue.upcoming.map((entry) => entry.id)).size,
    ).toBe(4);
    expect(controller.state.playbackId).toBe(generation);
    expect(controller.queue.current?.trackId).toBe(trackId(0));
    const before = [...controller.queue.upcoming];
    await controller.dispatch({
      type: 'savePlaylist',
      id: playlist.id,
      name: 'Mix',
      description: '',
      tracks: [...paths, 'missing.wav'],
    });
    await expect(
      controller.dispatch({ type: 'appendPlaylist', playlistId: playlist.id }),
    ).rejects.toThrow('missing songs');
    expect(controller.queue.upcoming).toEqual(before);
  });

  it('updates song details without interrupting playback and scopes them to the selected library', async () => {
    const id = trackId(0);
    await controller.dispatch({ type: 'playNow', trackId: id });
    const generation = controller.state.playbackId;
    const current = controller.queue.current;
    const instructionCount = instructions.length;
    await controller.dispatch({
      type: 'updateTrackDetails',
      trackId: id,
      title: 'Edited title',
      artist: 'Artist',
    });
    expect(controller.queue.current).toEqual(current);
    expect(controller.state.playbackId).toBe(generation);
    expect(instructions).toHaveLength(instructionCount);
    await controller.dispatch({ type: 'rescan' });
    expect(
      controller.state.tracks.find((track) => track.id === id)?.title,
    ).toBe('Edited title');
    const other = join(temporary, 'other-library');
    await makeMusic(other);
    ports.chooseDirectory = async () => other;
    await controller.dispatch({ type: 'chooseRoot' });
    expect(
      controller.state.tracks.find((track) => track.id === id)?.title,
    ).toBe('Alpha');
    ports.chooseDirectory = async () => root;
    await controller.dispatch({ type: 'chooseRoot' });
    expect(
      controller.state.tracks.find((track) => track.id === id)?.artist,
    ).toBe('Artist');
  });

  it('routes explicit tail additions after suggestions without interrupting playback', async () => {
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    const suggested = {
      id: randomUUID(),
      trackId: trackId(1),
      source: 'suggestion' as const,
    };
    controller.queue.upcoming.push(suggested);
    const remaining = controller.state.tracks.find(
      (track) => track.id !== trackId(0) && track.id !== suggested.trackId,
    )!;
    const generation = controller.state.playbackId;
    await controller.dispatch({
      type: 'append',
      trackId: remaining.id,
      placement: 'end',
    });
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      suggested.trackId,
      remaining.id,
    ]);
    expect(controller.queue.current?.trackId).toBe(trackId(0));
    expect(controller.state.playbackId).toBe(generation);
  });

  it('rescans the current directory without restoring an older queue snapshot', async () => {
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await controller.dispatch({ type: 'append', trackId: trackId(1) });
    const currentEntry = controller.queue.current?.id;
    await controller.dispatch({ type: 'chooseRoot' });
    expect(controller.queue.current?.id).toBe(currentEntry);
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      trackId(1),
    ]);
  });

  it('serializes queue edits and ignores duplicate or outdated ended events', async () => {
    await Promise.all(
      [0, 1, 2].map((index) =>
        controller.dispatch({ type: 'append', trackId: trackId(index) }),
      ),
    );
    await controller.dispatch({ type: 'togglePlayback' });
    const generation = controller.state.playbackId;
    expect(controller.queue.current?.trackId).toBe(trackId(0));
    await controller.audioEvent({ type: 'ended', playbackId: generation });
    await controller.audioEvent({ type: 'ended', playbackId: generation });
    expect(controller.queue.current?.trackId).toBe(trackId(1));
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      trackId(2),
    ]);
  });

  it('clears only upcoming songs and removes current by advancing', async () => {
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await controller.dispatch({ type: 'append', trackId: trackId(1) });
    await controller.dispatch({ type: 'clearQueue' });
    expect(controller.queue.current?.trackId).toBe(trackId(0));
    await controller.dispatch({ type: 'append', trackId: trackId(2) });
    await controller.dispatch({ type: 'removeCurrent' });
    expect(controller.queue.current?.trackId).toBe(trackId(2));
    await controller.dispatch({ type: 'removeCurrent' });
    expect(controller.state.status).toBe('idle');
    expect(instructions.at(-1)?.type).toBe('stop');
  });

  it('restores the queue and position paused after restart', async () => {
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await controller.dispatch({ type: 'append', trackId: trackId(1) });
    await controller.audioEvent({
      type: 'progress',
      playbackId: controller.state.playbackId,
      position: 7,
      duration: 30,
    });
    await controller.shutdown();
    const restored = new Controller(join(temporary, 'data'), ports);
    await restored.initialize();
    await restored.audioEvent({ type: 'ready' });
    expect(restored.state.status).toBe('paused');
    expect(restored.state.position).toBe(7);
    expect(restored.queue.current?.trackId).toBe(trackId(0));
    expect(restored.queue.upcoming).toHaveLength(1);
    expect(instructions.at(-1)).toMatchObject({
      type: 'load',
      autoplay: false,
      position: 7,
    });
    await restored.shutdown();
  });

  it('surfaces errors without poisoning subsequent commands', async () => {
    await expect(
      controller.dispatch({ type: 'append', trackId: 'missing' }),
    ).rejects.toThrow('Song not found');
    await controller.dispatch({ type: 'append', trackId: trackId(0) });
    expect(controller.queue.upcoming).toHaveLength(1);
    expect(
      controller.state.notices.some(
        (notice) => notice.message === 'Song not found.',
      ),
    ).toBe(true);
  });

  it('stops missing current files on rescan and reports removals', async () => {
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await unlink(join(root, 'Music', 'Alpha.wav'));
    await controller.dispatch({ type: 'rescan' });
    expect(controller.queue.current).toBeNull();
    expect(controller.state.status).toBe('idle');
    expect(controller.state.notices.at(-1)?.message).toContain(
      '1 missing song',
    );
  });

  it('preserves paused intent against delayed playing events', async () => {
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await controller.dispatch({ type: 'togglePlayback' });
    await controller.audioEvent({
      type: 'playing',
      playbackId: controller.state.playbackId,
    });
    expect(controller.state.status).toBe('paused');
    expect(instructions.at(-1)?.type).toBe('pause');
  });

  it('keeps the previous library when selecting an unusable directory', async () => {
    ports.chooseDirectory = async () => join(root, 'Music', 'Alpha.wav');
    await expect(controller.dispatch({ type: 'chooseRoot' })).rejects.toThrow();
    expect(controller.library?.root).toBe(root);
    expect(controller.state.settings.libraryRoot).toBe(root);
    expect(controller.state.busy).toBe(false);
  });
});

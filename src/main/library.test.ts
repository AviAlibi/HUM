import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Library, containedPath, verifiedPath } from './library';
import { makeMusic, silentWave } from '../../tests/fixtures';

let temporary: string;
let library: Library;
let warnings: string[];
let metadataFile: string;
beforeEach(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'HUM-unit-'));
  warnings = [];
  metadataFile = join(temporary, 'track-metadata.json');
  library = new Library(
    join(temporary, 'library'),
    (warning) => warnings.push(warning),
    metadataFile,
  );
  await library.initialize();
});
afterEach(async () => {
  await rm(temporary, { recursive: true, force: true });
});

describe('local library', () => {
  // Cold metadata parsing and repeated disk scans can exceed 5s on hosted Intel Macs.
  it('persists edited titles and artists across scans and reloads without changing audio or IDs', async () => {
    await makeMusic(library.root);
    await library.scan();
    const original = library.tracks[0]!;
    const audio = await readFile(
      join(library.musicDirectory, original.relativePath),
    );
    await library.updateTrackDetails(
      original.id,
      {
        title: '  Renamed song  ',
        artist: '  First Artist, Second Artist  ',
      },
      15_000,
    );
    const reloaded = new Library(
      library.root,
      (message) => warnings.push(message),
      metadataFile,
    );
    await reloaded.scan();
    expect(
      reloaded.tracks.find((track) => track.id === original.id),
    ).toMatchObject({
      ...original,
      title: 'Renamed song',
      artist: 'First Artist, Second Artist',
    });
    expect(
      await readFile(join(library.musicDirectory, original.relativePath)),
    ).toEqual(audio);
    expect((await readdir(library.musicDirectory)).sort()).toEqual([
      'Alpha.wav',
      'Bravo.wav',
      'Charlie.wav',
    ]);
    await reloaded.updateTrackDetails(original.id, {
      title: 'Renamed song',
      artist: '',
    });
    await reloaded.scan();
    expect(
      reloaded.tracks.find((track) => track.id === original.id)?.artist,
    ).toBe('Unknown artist');
    await expect(
      reloaded.updateTrackDetails('missing', { title: 'Invalid', artist: '' }),
    ).rejects.toThrow('Song not found');
  });

  it('keeps removed songs excluded across edits and reloads without changing audio or playlists', async () => {
    await makeMusic(library.root);
    await writeFile(metadataFile, JSON.stringify({ version: 1, tracks: {} }));
    await library.scan();
    const [removed, remaining] = [library.tracks[0]!, library.tracks[1]!];
    const audio = await readFile(
      join(library.musicDirectory, removed.relativePath),
    );
    await library.savePlaylist({
      name: 'Keep',
      description: '',
      tracks: [removed.relativePath],
    });
    const playlistFile = join(
      library.root,
      'Playlists',
      `${library.playlists[0]!.id}.json`,
    );
    const playlist = await readFile(playlistFile);
    await library.removeTrack(removed.id);
    await library.updateTrackDetails(remaining.id, {
      title: 'Edited',
      artist: 'Artist',
    });
    const reloaded = new Library(
      library.root,
      (message) => warnings.push(message),
      metadataFile,
    );
    await reloaded.scan();
    expect(reloaded.tracks.some((track) => track.id === removed.id)).toBe(
      false,
    );
    expect(
      reloaded.tracks.find((track) => track.id === remaining.id)?.title,
    ).toBe('Edited');
    expect(
      await readFile(join(library.musicDirectory, removed.relativePath)),
    ).toEqual(audio);
    expect(await readFile(playlistFile)).toEqual(playlist);
    await expect(reloaded.trackPath(removed.id)).rejects.toThrow(
      'Song not found',
    );
    await expect(reloaded.removeTrack(removed.id)).rejects.toThrow(
      'Song not found',
    );
    expect(warnings).toEqual([]);
  });

  it('rejects invalid edits and failed writes without publishing unsaved changes', async () => {
    await makeMusic(library.root);
    await library.scan();
    const original = library.tracks[0]!;
    await expect(
      library.updateTrackDetails(original.id, { title: '   ', artist: '' }),
    ).rejects.toThrow();
    await expect(library.removeTrack('missing')).rejects.toThrow(
      'Song not found',
    );
    await mkdir(metadataFile);
    await expect(library.removeTrack(original.id)).rejects.toThrow();
    await expect(
      library.updateTrackDetails(original.id, {
        title: 'Unsaved',
        artist: 'Artist',
      }),
    ).rejects.toThrow();
    expect(library.tracks[0]).toEqual(original);
  });

  it('creates the required structure and indexes nested music with stable portable IDs', async () => {
    await mkdir(join(library.musicDirectory, 'album'));
    await writeFile(
      join(library.musicDirectory, 'album', 'Track.WAV'),
      silentWave(),
    );
    await writeFile(join(library.musicDirectory, 'notes.txt'), 'not audio');
    await library.scan();
    expect(new Set(await readdir(library.root))).toEqual(
      new Set(['Music', 'Playlists', 'logs']),
    );
    expect(library.tracks).toHaveLength(1);
    expect(library.tracks[0]).toMatchObject({
      title: 'Track',
      relativePath: 'album/Track.WAV',
      duration: 2,
    });
    const id = library.tracks[0]!.id;
    await library.scan();
    expect(library.tracks[0]!.id).toBe(id);
    expect(warnings).toEqual([]);
  });

  it('persists user-authored playlist metadata and preserves creation time on edit', async () => {
    await makeMusic(library.root);
    await library.scan();
    await library.savePlaylist({
      name: 'Focus',
      description: 'Coding music',
      tracks: ['Alpha.wav'],
    });
    const first = library.playlists[0]!;
    expect(first).toMatchObject({
      name: 'Focus',
      description: 'Coding music',
      image: null,
      tracks: ['Alpha.wav'],
    });
    await library.savePlaylist({
      id: first.id,
      name: 'Deep focus',
      description: 'Updated',
      tracks: ['Bravo.wav', 'Alpha.wav'],
    });
    const saved = JSON.parse(
      await readFile(
        join(library.root, 'Playlists', `${first.id}.json`),
        'utf8',
      ),
    );
    expect(saved.createdAt).toBe(first.createdAt);
    expect(saved.tracks).toEqual(['Bravo.wav', 'Alpha.wav']);
    expect(saved.updatedAt >= saved.createdAt).toBe(true);
  });

  it('loads manually created JSON and reports invalid or duplicate playlists without overwriting them', async () => {
    const playlist = {
      version: 1,
      id: randomUUID(),
      name: 'Handmade',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      image: null,
      description: 'Made by hand',
      tracks: ['not-yet-imported.wav'],
    };
    const directory = join(library.root, 'Playlists');
    await writeFile(join(directory, 'custom.json'), JSON.stringify(playlist));
    await writeFile(
      join(directory, 'duplicate.json'),
      JSON.stringify(playlist),
    );
    await writeFile(join(directory, 'broken.json'), '{broken');
    await library.readPlaylists();
    expect(library.playlists).toEqual([playlist]);
    expect(warnings).toHaveLength(2);
    expect(await readFile(join(directory, 'broken.json'), 'utf8')).toBe(
      '{broken',
    );
  });

  it('rejects playlist traversal paths', async () => {
    await expect(
      library.savePlaylist({
        name: 'Unsafe',
        description: '',
        tracks: ['../outside.mp3'],
      }),
    ).rejects.toThrow('inside the library');
    expect(await readdir(join(library.root, 'Playlists'))).toEqual([]);
    expect(() => containedPath(library.root, library.root)).toThrow();
    expect(() =>
      containedPath(library.root, join(temporary, 'library-other', 'song.mp3')),
    ).toThrow();
  });

  it('rejects junction escapes and does not index linked directories', async () => {
    const outside = join(temporary, 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'external.wav'), silentWave());
    await symlink(outside, join(library.musicDirectory, 'linked'), 'junction');
    await expect(
      verifiedPath(library.musicDirectory, 'linked/external.wav'),
    ).rejects.toThrow('inside the library');
    await library.scan();
    expect(library.tracks).toEqual([]);
  });

  it('copies imports without overwriting a file or modifying the source', async () => {
    const source = join(temporary, 'song.wav');
    await writeFile(source, silentWave());
    expect(await library.importFiles([source])).toBe(1);
    await expect(library.importFiles([source])).rejects.toThrow(
      'never overwritten',
    );
    expect(await readFile(source)).toEqual(silentWave());
    expect(await readFile(join(library.musicDirectory, 'song.wav'))).toEqual(
      silentWave(),
    );
  });

  it('copies artwork into the library and deleting a playlist never deletes songs or source artwork', async () => {
    await makeMusic(library.root);
    const source = join(temporary, 'cover.png');
    await writeFile(source, Buffer.from('image fixture'));
    await library.savePlaylist({
      name: 'Art',
      description: '',
      tracks: ['Alpha.wav'],
    });
    const id = library.playlists[0]!.id;
    await library.setPlaylistImage(id, source);
    expect(library.playlists[0]!.image).toMatch(
      /^Playlists\/artwork\/.*\.png$/,
    );
    expect(await readFile(await library.artworkPath(id), 'utf8')).toBe(
      'image fixture',
    );
    await library.deletePlaylist(id);
    expect(library.playlists).toEqual([]);
    expect(await readFile(join(library.musicDirectory, 'Alpha.wav'))).toEqual(
      silentWave(30),
    );
    expect(await readFile(source, 'utf8')).toBe('image fixture');
  });
});

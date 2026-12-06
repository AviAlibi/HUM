import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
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
import { createHash, randomUUID } from 'node:crypto';
import { Library } from './library';
import { containedPath, verifiedPath } from './library-paths';
import { trackMetadataSchema } from '@shared/contracts';
import {
  makeMusic,
  silentWave,
  taggedMp3,
  tinyPng,
} from '../../../../tests/fixtures';
import { AppDatabase } from '@main/infrastructure/database/app-database';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, mkdir: vi.fn(actual.mkdir) };
});

let temporary: string;
let library: Library;
let warnings: string[];
let metadataFile: string;
let database: AppDatabase;
beforeEach(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'HUM-unit-'));
  warnings = [];
  metadataFile = join(temporary, 'track-metadata.json');
  database = new AppDatabase(join(temporary, 'hum.sqlite'));
  library = new Library(
    join(temporary, 'library'),
    (warning) => warnings.push(warning),
    metadataFile,
    database,
  );
  await library.initialize();
});
afterEach(async () => {
  database.close();
  await rm(temporary, { recursive: true, force: true });
});

// These integration tests repeatedly scan files and perform durable SQLite writes.
describe('local library', { timeout: 15_000 }, () => {
  it.each(['EPERM', 'EACCES'])(
    'explains library folder permission failures (%s)',
    async (code) => {
      const error = Object.assign(new Error(`${code}: permission denied`), {
        code,
      });
      if (code === 'EPERM')
        vi.mocked(fs.mkdir).mockResolvedValueOnce(undefined);
      vi.mocked(fs.mkdir).mockRejectedValueOnce(error);
      try {
        await expect(library.initialize()).rejects.toThrow(
          `Hum cannot access or write to the library folder "${library.root}". Choose a writable parent folder, such as a folder in Documents, rather than Program Files. ${error.message}`,
        );
      } finally {
        vi.mocked(fs.mkdir).mockReset();
      }
    },
  );

  it('preserves unrelated library initialization errors', async () => {
    const error = Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    vi.mocked(fs.mkdir).mockRejectedValueOnce(error);
    try {
      await expect(library.initialize()).rejects.toBe(error);
    } finally {
      vi.mocked(fs.mkdir).mockReset();
    }
  });

  it('normalizes shared artists, albums and embedded images without rewriting audio during scanning', async () => {
    const paths = ['First.mp3', 'Second.mp3'].map((name) =>
      join(library.musicDirectory, name),
    );
    const originals: Buffer[] = [];
    for (const path of paths) {
      const original = taggedMp3();
      await writeFile(path, original);
      originals.push(original);
    }
    await library.scan();
    const [first, second] = library.tracks;
    expect(first!.artistId).toBe(second!.artistId);
    expect(first!.albumId).toBe(second!.albumId);
    expect(first!.imageId).toBe(second!.imageId);
    expect(database.artists(library.libraryId)).toHaveLength(1);
    expect(database.albums(library.libraryId)).toHaveLength(1);
    expect(database.images(library.libraryId)).toHaveLength(1);
    expect(database.images(library.libraryId)[0]!.relativePath).toContain(
      `Images/album/${first!.albumId}/`,
    );
    const createdAt = first!.createdAt;
    await library.scan();
    expect(library.tracks[0]!.createdAt).toBe(createdAt);
    expect(database.images(library.libraryId)).toHaveLength(1);
    for (const [index, path] of paths.entries())
      expect(await readFile(path)).toEqual(originals[index]);
    expect(
      database.connection.prepare('PRAGMA foreign_key_check').all(),
    ).toEqual([]);
  });

  it('migrates JSON once and keeps legacy IDs, timestamps, duplicates, missing songs and later-returning overrides', async () => {
    await makeMusic(library.root);
    const id = createHash('sha256').update('Alpha.wav').digest('hex');
    const returningId = createHash('sha256')
      .update('Returning.wav')
      .digest('hex');
    const metadata = {
      version: 1,
      tracks: {
        [id]: { title: 'Legacy title', artist: 'Legacy artist' },
        [returningId]: { title: 'Returned title', artist: 'Returned artist' },
      },
      removedTrackIds: [],
    };
    await writeFile(metadataFile, JSON.stringify(metadata));
    const playlist = {
      version: 1,
      id: randomUUID(),
      name: 'Legacy',
      description: 'Keep',
      image: 'Playlists/artwork/cover.png',
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-02T00:00:00.000Z',
      tracks: ['Alpha.wav', 'Alpha.wav', 'Returning.wav'],
    };
    const path = join(library.root, 'Playlists', 'legacy.json');
    await mkdir(join(library.root, 'Playlists', 'artwork'));
    await writeFile(
      join(library.root, 'Playlists', 'artwork', 'cover.png'),
      tinyPng,
    );
    await writeFile(path, JSON.stringify(playlist));
    await library.scan();
    expect(library.tracks.find((track) => track.id === id)?.title).toBe(
      'Legacy title',
    );
    expect(library.playlists[0]).toMatchObject({
      ...playlist,
      image: expect.stringMatching(/^Images\/playlist\//),
      imageId: expect.any(String),
    });
    expect(library.playlists[0]!.updatedAt).toBe(playlist.updatedAt);
    await library.updateTrackDetails(id, {
      title: 'Database title',
      artist: 'Database artist',
      album: 'Database album',
    });
    await library.savePlaylist({ ...playlist, name: 'Database playlist' });
    await writeFile(
      path,
      JSON.stringify({ ...playlist, name: 'Ignored legacy change' }),
    );
    await writeFile(
      join(library.musicDirectory, 'Returning.wav'),
      silentWave(),
    );
    await library.scan();
    expect(library.tracks.find((track) => track.id === id)).toMatchObject({
      title: 'Database title',
      artist: 'Database artist',
      album: 'Database album',
    });
    expect(
      library.tracks.find((track) => track.id === returningId)?.title,
    ).toBe('Returned title');
    expect(library.playlists[0]!.name).toBe('Database playlist');
    expect(library.playlists[0]!.createdAt).toBe(playlist.createdAt);
    expect(
      database.connection
        .prepare('SELECT song_id FROM playlist_songs WHERE relative_path=?')
        .get('Returning.wav')?.['song_id'],
    ).toBe(returningId);
    expect(JSON.parse(await readFile(metadataFile, 'utf8'))).toEqual(metadata);
  });

  it('keeps selected artwork in the image cache without rewriting MP3 tags or audio', async () => {
    const path = join(library.musicDirectory, 'Tagged.mp3');
    const original = taggedMp3();
    await writeFile(path, original);
    await library.scan();
    const track = library.tracks[0]!;
    const image = join(temporary, 'image.png');
    await writeFile(image, tinyPng);
    await library.setEntityImage('song', track.id, image);
    expect(await readFile(path)).toEqual(original);
    const cached = database.imageFor(library.libraryId, 'song', track.id)!;
    expect(cached.relativePath).toContain(`Images/song/${track.id}/`);
    const cachedPath = await library.imagePath(cached.id);
    if (!cachedPath)
      throw new Error('The saved artwork path was not resolved.');
    expect(await readFile(cachedPath)).toEqual(tinyPng);
    await library.scan();
    expect(library.tracks[0]!.imageId).toBe(cached.id);
    expect(await readFile(path)).toEqual(original);
  });

  it('clears stale image references when an artwork file is missing', async () => {
    await makeMusic(library.root);
    await library.scan();
    const track = library.tracks[0]!;
    const source = join(temporary, 'image.png');
    await writeFile(source, tinyPng);
    await library.setEntityImage('song', track.id, source);
    const image = database.imageFor(library.libraryId, 'song', track.id)!;
    const imagePath = await library.imagePath(image.id);
    if (!imagePath) throw new Error('The saved artwork path was not resolved.');
    await rm(imagePath);

    await expect(library.imagePath(image.id)).resolves.toBeNull();

    expect(database.imageFor(library.libraryId, 'song', track.id)).toBeNull();
    expect(database.image(library.libraryId, image.id)).toBeNull();
    expect(
      library.tracks.find((song) => song.id === track.id)?.imageId,
    ).toBeNull();
    expect(warnings).toContain(
      `Artwork file is missing; cleared its image reference: ${image.relativePath}`,
    );
  });

  // Scanning and durable catalog writes can exceed 5s on hosted macOS runners.
  it('rejects invalid artwork without changing originals or database references', async () => {
    await makeMusic(library.root);
    await library.scan();
    const track = library.tracks[0]!;
    const original = await readFile(
      join(library.musicDirectory, track.relativePath),
    );
    const bad = join(temporary, 'bad.png');
    await writeFile(bad, 'not an image');
    await expect(library.setEntityImage('song', track.id, bad)).rejects.toThrow(
      'valid PNG',
    );
    expect(database.images(library.libraryId)).toEqual([]);
    expect(
      await readFile(join(library.musicDirectory, track.relativePath)),
    ).toEqual(original);
  }, 15_000);

  it('rolls back failed artwork persistence and rejects image-folder junction escapes', async () => {
    await makeMusic(library.root);
    await library.scan();
    const track = library.tracks[0]!;
    const image = join(temporary, 'image.png');
    await writeFile(image, tinyPng);
    database.connection.exec('PRAGMA query_only=ON');
    await expect(
      library.setEntityImage('song', track.id, image),
    ).rejects.toThrow();
    expect(
      await readdir(join(library.root, 'Images', 'song', track.id)),
    ).toEqual([]);
    database.connection.exec('PRAGMA query_only=OFF');
    const outside = join(temporary, 'outside-images');
    await mkdir(outside);
    await rm(join(library.root, 'Images', 'song', track.id), {
      recursive: true,
    });
    await symlink(
      outside,
      join(library.root, 'Images', 'song', track.id),
      'junction',
    );
    await expect(
      library.setEntityImage('song', track.id, image),
    ).rejects.toThrow('inside the library');
    expect(await readdir(outside)).toEqual([]);
  });

  // Cold metadata parsing and repeated disk scans can exceed 5s on hosted Intel Macs.
  it('persists edited titles and artists across scans and reloads without changing audio or IDs', async () => {
    await makeMusic(library.root);
    await library.scan();
    const original = library.tracks[0]!;
    const audio = await readFile(
      join(library.musicDirectory, original.relativePath),
    );
    await library.updateTrackDetails(original.id, {
      title: '  Renamed song  ',
      artist: '  First Artist, Second Artist  ',
    });
    const reloaded = new Library(
      library.root,
      (message) => warnings.push(message),
      metadataFile,
      database,
    );
    await reloaded.scan();
    expect(
      reloaded.tracks.find((track) => track.id === original.id),
    ).toMatchObject({
      id: original.id,
      relativePath: original.relativePath,
      createdAt: original.createdAt,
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
  }, 15_000);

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
    const playlist = library.playlists[0]!;
    await library.removeTrack(removed.id);
    await library.updateTrackDetails(remaining.id, {
      title: 'Edited',
      artist: 'Artist',
    });
    const reloaded = new Library(
      library.root,
      (message) => warnings.push(message),
      metadataFile,
      database,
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
    expect(reloaded.playlists[0]).toEqual(playlist);
    await expect(reloaded.trackPath(removed.id)).rejects.toThrow(
      'Song not found',
    );
    await expect(reloaded.removeTrack(removed.id)).rejects.toThrow(
      'Song not found',
    );
    expect(warnings).toEqual([]);
  });

  it('re-includes an excluded song when explicitly importing its file', async () => {
    await makeMusic(library.root);
    await library.scan();
    const removed = library.tracks[0]!;
    const path = join(library.musicDirectory, removed.relativePath);
    await library.removeTrack(removed.id);
    database.write(`metadata:${library.libraryId}`, {
      version: 1,
      tracks: {},
      removedTrackIds: [removed.id],
    });

    await library.scan([path]);
    expect(library.tracks.some((track) => track.id === removed.id)).toBe(false);

    await library.scan([path], undefined, { includeExcluded: true });

    expect(library.tracks.some((track) => track.id === removed.id)).toBe(true);
    expect(database.metadata(library.libraryId).removedTrackIds).not.toContain(
      removed.id,
    );
    expect(
      database.read(`metadata:${library.libraryId}`, trackMetadataSchema)
        ?.removedTrackIds,
    ).not.toContain(removed.id);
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
    database.connection.exec('PRAGMA query_only=ON');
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
      new Set(['Music', 'Playlists', 'Images', 'logs']),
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
    const saved = database.playlists(library.libraryId)[0]!;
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
    expect(library.playlists).toEqual([{ ...playlist, imageId: null }]);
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
    await writeFile(source, tinyPng);
    await library.savePlaylist({
      name: 'Art',
      description: '',
      tracks: ['Alpha.wav'],
    });
    const id = library.playlists[0]!.id;
    await library.setPlaylistImage(id, source);
    expect(library.playlists[0]!.image).toMatch(/^Images\/playlist\/.*\.png$/);
    expect(await readFile(await library.artworkPath(id))).toEqual(tinyPng);
    await library.deletePlaylist(id);
    expect(library.playlists).toEqual([]);
    expect(await readFile(join(library.musicDirectory, 'Alpha.wav'))).toEqual(
      silentWave(30),
    );
    expect(await readFile(source)).toEqual(tinyPng);
  });
});

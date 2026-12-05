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
import { createHash, randomUUID } from 'node:crypto';
import { Library, containedPath, verifiedPath } from './library';
import {
  makeMusic,
  silentWave,
  silentMp3,
  tinyPng,
  mp3AudioBytes,
} from '../../tests/fixtures';
import { AppDatabase } from './database';
import NodeID3 from 'node-id3';
import { parseFile } from 'music-metadata';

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

describe('local library', () => {
  it('normalizes shared artists, albums and embedded images without rewriting audio during scanning', async () => {
    const paths = ['First.mp3', 'Second.mp3'].map((name) =>
      join(library.musicDirectory, name),
    );
    const originals: Buffer[] = [];
    for (const path of paths) {
      await writeFile(path, silentMp3());
      expect(
        NodeID3.write(
          {
            title: 'Tagged song',
            artist: 'Shared artist',
            album: 'Shared album',
            image: {
              mime: 'image/png',
              type: { id: 3, name: 'front cover' },
              description: 'Cover',
              imageBuffer: tinyPng,
            },
          },
          path,
        ),
      ).toBe(true);
      originals.push(await readFile(path));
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

  it('explicitly embeds artwork into MP3 while preserving other tags and audio bytes', async () => {
    const path = join(library.musicDirectory, 'Tagged.mp3');
    const audio = silentMp3();
    await writeFile(path, audio);
    expect(
      NodeID3.write(
        {
          title: 'Original title',
          artist: 'Original artist',
          album: 'Original album',
          comment: { language: 'eng', text: 'Keep this' },
          userDefinedText: [
            { description: 'Custom field', value: 'Preserve me' },
          ],
        },
        path,
      ),
    ).toBe(true);
    await library.scan();
    const track = library.tracks[0]!;
    const original = await readFile(path);
    const image = join(temporary, 'image.png');
    await writeFile(image, tinyPng);
    await library.setEntityImage('song', track.id, image);
    expect(await readFile(path)).toEqual(original);
    await library.embedTrackArtwork(track.id);
    const tags = NodeID3.read(path);
    expect(tags).toMatchObject({
      title: 'Original title',
      artist: 'Original artist',
      album: 'Original album',
      comment: { text: 'Keep this' },
      userDefinedText: [{ description: 'Custom field', value: 'Preserve me' }],
    });
    expect(mp3AudioBytes(await readFile(path))).toEqual(audio);
    const metadata = await parseFile(path, { skipCovers: false });
    expect(Buffer.from(metadata.common.picture![0]!.data)).toEqual(tinyPng);
    expect(library.tracks[0]!.id).toBe(track.id);
    expect(
      (await readdir(library.musicDirectory)).filter((name) =>
        name.startsWith('.hum-artwork'),
      ),
    ).toEqual([]);
  });

  it('rejects invalid artwork and non-MP3 embedding without changing originals or database references', async () => {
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
    await expect(library.embedTrackArtwork(track.id)).rejects.toThrow(
      'MP3 files only',
    );
    expect(database.images(library.libraryId)).toEqual([]);
    expect(
      await readFile(join(library.musicDirectory, track.relativePath)),
    ).toEqual(original);
  });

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

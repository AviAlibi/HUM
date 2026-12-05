import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppDatabase } from './app-database';

let directory: string;
let database: AppDatabase;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'HUM-database-'));
  database = new AppDatabase(join(directory, 'hum.sqlite'));
});
afterEach(async () => {
  database.close();
  await rm(directory, { recursive: true, force: true });
});
describe('SQLite persistence', () => {
  it('keeps artist photos out of song artwork while preserving existing album covers', () => {
    const libraryId = database.library(join(directory, 'library'));
    database.scanSongs(
      libraryId,
      [
        {
          id: 'song',
          relativePath: 'Song.mp3',
          title: 'Song',
          artists: ['Artist'],
          album: 'Album',
          albumArtist: 'Artist',
          duration: 100,
        },
      ],
      null,
    );
    const song = database.tracks(libraryId)[0]!;
    const date = new Date().toISOString();
    const photo = {
      id: randomUUID(),
      relativePath: 'Images/artist/photo.png',
      mimeType: 'image/png',
      sha256: 'photo',
      createdAt: date,
      updatedAt: date,
    };
    database.attachImage(libraryId, 'artist', song.artistId!, photo);
    expect(database.tracks(libraryId)[0]!.imageId).toBeNull();
    const cover = {
      ...photo,
      id: randomUUID(),
      relativePath: 'Images/album/cover.png',
    };
    database.attachImage(libraryId, 'album', song.albumId!, cover);
    expect(database.tracks(libraryId)[0]!.imageId).toBe(cover.id);
    expect(database.image(libraryId, photo.id)).toMatchObject(photo);
  });
  it('migrates version-1 image storage without losing artwork IDs, timestamps or references', () => {
    const libraryId = database.library(join(directory, 'library'));
    database.scanSongs(
      libraryId,
      [
        {
          id: 'song',
          relativePath: 'Song.mp3',
          title: 'Song',
          artists: ['Artist'],
          album: 'Album',
          albumArtist: 'Artist',
          duration: 100,
        },
      ],
      null,
    );
    const albumId = database.tracks(libraryId)[0]!.albumId!;
    const date = '2025-01-01T00:00:00.000Z';
    const image = {
      id: randomUUID(),
      relativePath: 'Images/cover.png',
      mimeType: 'image/png',
      sha256: 'hash',
      createdAt: date,
      updatedAt: date,
    };
    database.attachImage(libraryId, 'album', albumId, image);
    database.connection.exec(
      'ALTER TABLE images DROP COLUMN provider; ALTER TABLE images DROP COLUMN source_url; ALTER TABLE images DROP COLUMN source_page; PRAGMA user_version=1;',
    );
    const path = database.path;
    database.close();
    database = new AppDatabase(path);
    expect(database.images(libraryId)[0]).toMatchObject({
      ...image,
      provider: null,
      sourceUrl: null,
      sourcePage: null,
    });
    expect(database.tracks(libraryId)[0]!.imageId).toBe(image.id);
    expect(
      database.connection.prepare('PRAGMA foreign_key_check').all(),
    ).toEqual([]);
  });
  it('rejects newer schema versions without resetting existing data', () => {
    database.write('preserve', { value: 'Keep' });
    database.connection.exec('PRAGMA user_version=3');
    expect(() => new AppDatabase(database.path)).toThrow(
      'Unsupported database schema version',
    );
    expect(
      database.connection
        .prepare('SELECT json FROM documents WHERE key=?')
        .get('preserve')?.['json'],
    ).toBe('{"value":"Keep"}');
    expect(
      database.connection.prepare('PRAGMA user_version').get()?.[
        'user_version'
      ],
    ).toBe(3);
  });
  it('scopes copied playlist IDs to their library and preserves other libraries when deleting', () => {
    const libraries = ['first', 'second'].map((name) =>
      database.library(join(directory, name)),
    );
    const playlistId = randomUUID();
    const date = new Date().toISOString();
    const session = database.startAppSession();
    for (const libraryId of libraries) {
      database.scanSongs(
        libraryId,
        [
          {
            id: 'song',
            relativePath: 'Song.mp3',
            title: 'Song',
            artists: ['One'],
            album: 'Album',
            albumArtist: 'One',
            duration: 100,
          },
        ],
        null,
      );
      database.savePlaylist(libraryId, {
        version: 1,
        id: playlistId,
        name: libraryId,
        description: '',
        image: null,
        tracks: ['Song.mp3', 'Song.mp3'],
        createdAt: date,
        updatedAt: date,
      });
      database.startPlay(session, libraryId, 'song', 'entry', playlistId);
    }
    database.deletePlaylist(libraries[0]!, playlistId);
    expect(database.playlists(libraries[0]!)).toEqual([]);
    expect(database.playlists(libraries[1]!)[0]!.tracks).toEqual([
      'Song.mp3',
      'Song.mp3',
    ]);
    expect(
      database.connection
        .prepare('SELECT playlist_id FROM playback_logs WHERE library_id=?')
        .get(libraries[0]!)?.['playlist_id'],
    ).toBeNull();
    expect(
      database.connection
        .prepare('SELECT playlist_id FROM playback_logs WHERE library_id=?')
        .get(libraries[1]!)?.['playlist_id'],
    ).toBe(playlistId);
    expect(
      database.connection.prepare('PRAGMA foreign_key_check').all(),
    ).toEqual([]);
  });
  it('recovers interrupted application sessions and plays using the last persisted checkpoint', () => {
    const libraryId = database.library(join(directory, 'library'));
    database.scanSongs(
      libraryId,
      [
        {
          id: 'song',
          relativePath: 'Song.mp3',
          title: 'Song',
          artists: ['One', 'Two'],
          album: 'Album',
          albumArtist: 'One',
          duration: 100,
        },
      ],
      null,
    );
    const previous = database.startAppSession();
    const play = database.startPlay(
      previous,
      libraryId,
      'song',
      'occurrence',
      null,
    );
    database.updatePlay(play, 15);
    const checkpoint = database.connection
      .prepare('SELECT updated_at FROM playback_logs WHERE id=?')
      .get(play)!['updated_at'];
    const current = database.startAppSession();
    expect(current).not.toBe(previous);
    expect(
      database.connection
        .prepare('SELECT * FROM app_sessions WHERE id=?')
        .get(previous),
    ).toMatchObject({ status: 'interrupted', ended_at: expect.any(String) });
    expect(
      database.connection
        .prepare('SELECT * FROM playback_logs WHERE id=?')
        .get(play),
    ).toMatchObject({
      outcome: 'interrupted',
      ended_at: checkpoint,
      listened_seconds: 15,
    });
    expect(database.tracks(libraryId)[0]!.artistIds).toHaveLength(2);
    expect(
      database.connection.prepare('PRAGMA foreign_key_check').all(),
    ).toEqual([]);
  });
  it('rolls back incomplete catalog scans and enforces song/session references', () => {
    const libraryId = database.library(join(directory, 'library'));
    const song = {
      id: 'song',
      relativePath: 'Song.mp3',
      title: 'Song',
      artists: ['One'],
      album: 'Album',
      albumArtist: 'One',
      duration: 100,
    };
    database.scanSongs(libraryId, [song], null);
    const original = database.tracks(libraryId);
    expect(() =>
      database.scanSongs(
        libraryId,
        [
          { ...song, title: 'Unsaved' },
          { ...song, id: 'other' },
        ],
        null,
      ),
    ).toThrow();
    expect(database.tracks(libraryId)).toEqual(original);
    const session = database.startAppSession();
    expect(() =>
      database.startPlay(session, libraryId, 'missing', 'entry', null),
    ).toThrow();
    expect(
      database.connection
        .prepare('SELECT count(*) AS count FROM playback_logs')
        .get()?.['count'],
    ).toBe(0);
  });
});

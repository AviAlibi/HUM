import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { errorMessage } from './storage';
import {
  albumSchema,
  artistSchema,
  imageSchema,
  playlistSchema,
  trackSchema,
  trackMetadataSchema,
  type Album,
  type Artist,
  type ImageAsset,
  type Playlist,
  type Track,
  type TrackMetadata,
} from '../shared/contracts';

const now = () => new Date().toISOString();
const identity = (...parts: string[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export type ImageOwner = 'song' | 'artist' | 'album' | 'playlist';
const ownerTables = {
  song: 'songs',
  artist: 'artists',
  album: 'albums',
  playlist: 'playlists',
} as const;

export interface ScannedSong {
  id: string;
  relativePath: string;
  title: string;
  artists: string[];
  album: string;
  albumArtist: string;
  duration: number;
}

export class AppDatabase {
  readonly connection: DatabaseSync;

  constructor(readonly path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.connection = new DatabaseSync(path);
    try {
      this.connection.exec(
        'PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;',
      );
      const version = this.connection.prepare('PRAGMA user_version').get()?.[
        'user_version'
      ];
      if (version === 0)
        this.transaction(() => {
          this.connection.exec(`
          CREATE TABLE documents (key TEXT PRIMARY KEY, json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
          CREATE TABLE libraries (id TEXT PRIMARY KEY, root TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
          CREATE TABLE images (id TEXT PRIMARY KEY, library_id TEXT NOT NULL REFERENCES libraries(id), owner_type TEXT NOT NULL, owner_id TEXT NOT NULL, relative_path TEXT NOT NULL, mime_type TEXT NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
          CREATE INDEX images_owner ON images(library_id,owner_type,owner_id);
          CREATE TABLE artists (id TEXT PRIMARY KEY, library_id TEXT NOT NULL REFERENCES libraries(id), name TEXT NOT NULL, image_id TEXT REFERENCES images(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
          CREATE TABLE albums (id TEXT PRIMARY KEY, library_id TEXT NOT NULL REFERENCES libraries(id), artist_id TEXT NOT NULL REFERENCES artists(id), title TEXT NOT NULL, image_id TEXT REFERENCES images(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
          CREATE TABLE songs (library_id TEXT NOT NULL REFERENCES libraries(id), id TEXT NOT NULL, relative_path TEXT NOT NULL, title TEXT NOT NULL, album_id TEXT REFERENCES albums(id), image_id TEXT REFERENCES images(id), duration REAL NOT NULL CHECK(duration>=0), available INTEGER NOT NULL DEFAULT 1, title_override TEXT, artist_override TEXT, album_override TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(library_id,id), UNIQUE(library_id,relative_path));
          CREATE TABLE song_artists (library_id TEXT NOT NULL, song_id TEXT NOT NULL, artist_id TEXT NOT NULL REFERENCES artists(id), position INTEGER NOT NULL, PRIMARY KEY(library_id,song_id,position), FOREIGN KEY(library_id,song_id) REFERENCES songs(library_id,id));
          CREATE TABLE song_exclusions (library_id TEXT NOT NULL REFERENCES libraries(id), song_id TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(library_id,song_id));
          CREATE TABLE playlists (id TEXT NOT NULL, library_id TEXT NOT NULL REFERENCES libraries(id), name TEXT NOT NULL, description TEXT NOT NULL, image_id TEXT REFERENCES images(id), legacy_image TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(library_id,id));
          CREATE TABLE playlist_songs (playlist_id TEXT NOT NULL, position INTEGER NOT NULL, library_id TEXT NOT NULL, song_id TEXT, relative_path TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(library_id,playlist_id,position), FOREIGN KEY(library_id,playlist_id) REFERENCES playlists(library_id,id) ON DELETE CASCADE, FOREIGN KEY(library_id,song_id) REFERENCES songs(library_id,id));
          CREATE TABLE app_sessions (id TEXT PRIMARY KEY, started_at TEXT NOT NULL, ended_at TEXT, last_seen_at TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('running','closed','interrupted')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
          CREATE TABLE playback_logs (id TEXT PRIMARY KEY, app_session_id TEXT NOT NULL REFERENCES app_sessions(id), library_id TEXT NOT NULL, song_id TEXT NOT NULL, playlist_id TEXT, playlist_name TEXT, queue_entry_id TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, listened_seconds REAL NOT NULL DEFAULT 0 CHECK(listened_seconds>=0), outcome TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, FOREIGN KEY(library_id,song_id) REFERENCES songs(library_id,id), FOREIGN KEY(library_id,playlist_id) REFERENCES playlists(library_id,id));
          CREATE INDEX playback_logs_song ON playback_logs(library_id,song_id,started_at);
          CREATE INDEX playback_logs_session ON playback_logs(app_session_id,started_at);
          PRAGMA user_version=1;
        `);
        });
      else if (version !== 1 && version !== 2)
        throw new Error(`Unsupported database schema version: ${version}`);
      if (version === 0 || version === 1)
        this.transaction(() =>
          this.connection.exec(`
          ALTER TABLE images ADD COLUMN provider TEXT;
          ALTER TABLE images ADD COLUMN source_url TEXT;
          ALTER TABLE images ADD COLUMN source_page TEXT;
          PRAGMA user_version=2;
        `),
        );
    } catch (error) {
      this.connection.close();
      throw error;
    }
  }

  transaction<T>(operation: () => T): T {
    this.connection.exec('BEGIN IMMEDIATE');
    try {
      const value = operation();
      this.connection.exec('COMMIT');
      return value;
    } catch (error) {
      this.connection.exec('ROLLBACK');
      throw error;
    }
  }

  read<T>(key: string, schema: z.ZodType<T>): T | null {
    const row = this.connection
      .prepare('SELECT json FROM documents WHERE key=?')
      .get(key);
    if (!row) return null;
    if (typeof row['json'] !== 'string')
      throw new Error(`Invalid stored document: ${key}`);
    try {
      return schema.parse(JSON.parse(row['json']));
    } catch (error) {
      throw new Error(
        `Could not read ${key} from ${this.path}: ${errorMessage(error)}`,
        { cause: error },
      );
    }
  }

  write(key: string, value: unknown): void {
    const date = now();
    this.connection
      .prepare(
        'INSERT INTO documents VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET json=excluded.json,updated_at=excluded.updated_at',
      )
      .run(key, JSON.stringify(value), date, date);
  }

  library(root: string): string {
    const id = createHash('sha256').update(root).digest('hex');
    const date = now();
    this.connection
      .prepare(
        'INSERT INTO libraries VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at',
      )
      .run(id, root, date, date);
    return id;
  }

  metadata(libraryId: string): TrackMetadata {
    const legacy = this.read(`metadata:${libraryId}`, trackMetadataSchema);
    const tracks: TrackMetadata['tracks'] = { ...legacy?.tracks };
    for (const row of this.connection
      .prepare(
        'SELECT id,title_override,artist_override,album_override FROM songs WHERE library_id=? AND title_override IS NOT NULL',
      )
      .all(libraryId)) {
      if (
        typeof row['id'] !== 'string' ||
        typeof row['title_override'] !== 'string' ||
        typeof row['artist_override'] !== 'string'
      )
        throw new Error('Invalid song overrides in database.');
      tracks[row['id']] = {
        title: row['title_override'],
        artist: row['artist_override'],
        ...(typeof row['album_override'] === 'string'
          ? { album: row['album_override'] }
          : {}),
      };
    }
    const removedTrackIds = this.connection
      .prepare('SELECT song_id FROM song_exclusions WHERE library_id=?')
      .all(libraryId)
      .map((row) => {
        if (typeof row['song_id'] !== 'string')
          throw new Error('Invalid song exclusion.');
        return row['song_id'];
      });
    return {
      version: 1,
      tracks,
      removedTrackIds: [
        ...new Set([...(legacy?.removedTrackIds ?? []), ...removedTrackIds]),
      ],
    };
  }

  exclude(libraryId: string, songId: string): void {
    const date = now();
    this.connection
      .prepare(
        'INSERT INTO song_exclusions VALUES (?,?,?,?) ON CONFLICT DO NOTHING',
      )
      .run(libraryId, songId, date, date);
  }

  artist(libraryId: string, name: string): string {
    const id = identity(libraryId, 'artist', name.toLowerCase());
    const date = now();
    this.connection
      .prepare(
        'INSERT INTO artists VALUES (?,?,?,NULL,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at',
      )
      .run(id, libraryId, name, date, date);
    return id;
  }

  album(libraryId: string, artist: string, title: string): string | null {
    if (!title) return null;
    const artistId = this.artist(libraryId, artist);
    const id = identity(libraryId, 'album', artistId, title.toLowerCase());
    const date = now();
    this.connection
      .prepare(
        'INSERT INTO albums VALUES (?,?,?,?,NULL,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,updated_at=excluded.updated_at',
      )
      .run(id, libraryId, artistId, title, date, date);
    return id;
  }

  scanSongs(
    libraryId: string,
    songs: ScannedSong[],
    legacy: TrackMetadata | null,
  ): void {
    this.transaction(() => {
      if (legacy)
        for (const id of legacy.removedTrackIds) this.exclude(libraryId, id);
      this.connection
        .prepare('UPDATE songs SET available=0 WHERE library_id=?')
        .run(libraryId);
      for (const song of songs) {
        const date = now();
        const albumId = this.album(libraryId, song.albumArtist, song.album);
        this.connection
          .prepare(
            `INSERT INTO songs (library_id,id,relative_path,title,album_id,duration,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(library_id,id) DO UPDATE SET title=excluded.title,album_id=excluded.album_id,duration=excluded.duration,available=1,updated_at=excluded.updated_at`,
          )
          .run(
            libraryId,
            song.id,
            song.relativePath,
            song.title,
            albumId,
            song.duration,
            date,
            date,
          );
        this.connection
          .prepare('DELETE FROM song_artists WHERE library_id=? AND song_id=?')
          .run(libraryId, song.id);
        for (const [position, name] of song.artists.entries()) {
          this.connection
            .prepare('INSERT INTO song_artists VALUES (?,?,?,?)')
            .run(libraryId, song.id, this.artist(libraryId, name), position);
        }
        const details = legacy?.tracks[song.id];
        if (details) this.setOverrides(libraryId, song.id, details);
      }
      this.connection
        .prepare(
          `UPDATE playlist_songs SET song_id=(SELECT s.id FROM songs s WHERE s.library_id=playlist_songs.library_id AND s.relative_path=playlist_songs.relative_path),updated_at=?
        WHERE library_id=? AND song_id IS NOT (SELECT s.id FROM songs s WHERE s.library_id=playlist_songs.library_id AND s.relative_path=playlist_songs.relative_path)`,
        )
        .run(now(), libraryId);
    });
  }

  setOverrides(
    libraryId: string,
    songId: string,
    details: { title: string; artist: string; album?: string | undefined },
  ): void {
    this.connection
      .prepare(
        'UPDATE songs SET title_override=?,artist_override=?,album_override=COALESCE(?,album_override),updated_at=? WHERE library_id=? AND id=?',
      )
      .run(
        details.title,
        details.artist,
        details.album ?? null,
        now(),
        libraryId,
        songId,
      );
  }

  tracks(libraryId: string): Track[] {
    return this.connection
      .prepare(
        `SELECT s.*,a.title AS album,
      COALESCE(s.image_id,a.image_id,(SELECT ar.image_id FROM song_artists sa JOIN artists ar ON ar.id=sa.artist_id WHERE sa.library_id=s.library_id AND sa.song_id=s.id ORDER BY sa.position LIMIT 1)) AS effective_image
      FROM songs s LEFT JOIN albums a ON a.id=s.album_id WHERE s.library_id=? AND s.available=1
      AND NOT EXISTS(SELECT 1 FROM song_exclusions x WHERE x.library_id=s.library_id AND x.song_id=s.id) ORDER BY s.title COLLATE NOCASE`,
      )
      .all(libraryId)
      .map((row) => {
        const artists = this.connection
          .prepare(
            'SELECT a.id,a.name FROM song_artists sa JOIN artists a ON a.id=sa.artist_id WHERE sa.library_id=? AND sa.song_id=? ORDER BY sa.position',
          )
          .all(libraryId, row['id'] ?? null);
        return trackSchema.parse({
          id: row['id'],
          relativePath: row['relative_path'],
          title: row['title'],
          artist:
            artists.map((artist) => artist['name']).join(', ') ||
            'Unknown artist',
          artistId: artists[0]?.['id'],
          artistIds: artists.map((artist) => artist['id']),
          album: row['album'] ?? '',
          albumId: row['album_id'],
          imageId: row['effective_image'],
          duration: row['duration'],
          createdAt: row['created_at'],
          updatedAt: row['updated_at'],
        });
      });
  }

  artists(libraryId: string): Artist[] {
    return this.connection
      .prepare(
        'SELECT id,name,image_id AS imageId,created_at AS createdAt,updated_at AS updatedAt FROM artists WHERE library_id=? ORDER BY name',
      )
      .all(libraryId)
      .map((row) => artistSchema.parse(row));
  }
  albums(libraryId: string): Album[] {
    return this.connection
      .prepare(
        'SELECT id,artist_id AS artistId,title,image_id AS imageId,created_at AS createdAt,updated_at AS updatedAt FROM albums WHERE library_id=? ORDER BY title',
      )
      .all(libraryId)
      .map((row) => albumSchema.parse(row));
  }
  images(libraryId: string): ImageAsset[] {
    return this.connection
      .prepare(
        'SELECT id,relative_path AS relativePath,mime_type AS mimeType,sha256,created_at AS createdAt,updated_at AS updatedAt,provider,source_url AS sourceUrl,source_page AS sourcePage FROM images WHERE library_id=?',
      )
      .all(libraryId)
      .map((row) => imageSchema.parse(row));
  }
  image(libraryId: string, id: string): ImageAsset | null {
    const row = this.connection
      .prepare(
        'SELECT id,relative_path AS relativePath,mime_type AS mimeType,sha256,created_at AS createdAt,updated_at AS updatedAt,provider,source_url AS sourceUrl,source_page AS sourcePage FROM images WHERE library_id=? AND id=?',
      )
      .get(libraryId, id);
    return row ? imageSchema.parse(row) : null;
  }

  imageFor(
    libraryId: string,
    owner: ImageOwner,
    id: string,
  ): ImageAsset | null {
    const row = this.connection
      .prepare(
        `SELECT image_id FROM ${ownerTables[owner]} WHERE library_id=? AND id=?`,
      )
      .get(libraryId, id);
    if (!row) throw new Error(`${owner} not found.`);
    if (row['image_id'] === null) return null;
    if (typeof row['image_id'] !== 'string')
      throw new Error('Invalid image reference.');
    const image = this.image(libraryId, row['image_id']);
    if (!image) throw new Error('Referenced image not found.');
    return image;
  }

  attachImage(
    libraryId: string,
    owner: ImageOwner,
    ownerId: string,
    image: ImageAsset,
    ownerUpdatedAt = now(),
  ): void {
    this.transaction(() => {
      this.connection
        .prepare(
          'INSERT INTO images (id,library_id,owner_type,owner_id,relative_path,mime_type,sha256,created_at,updated_at,provider,source_url,source_page) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        )
        .run(
          image.id,
          libraryId,
          owner,
          ownerId,
          image.relativePath,
          image.mimeType,
          image.sha256,
          image.createdAt,
          image.updatedAt,
          image.provider ?? null,
          image.sourceUrl ?? null,
          image.sourcePage ?? null,
        );
      const result = this.connection
        .prepare(
          `UPDATE ${ownerTables[owner]} SET image_id=?,updated_at=? WHERE library_id=? AND id=?`,
        )
        .run(image.id, ownerUpdatedAt, libraryId, ownerId);
      if (!result.changes) throw new Error(`${owner} not found.`);
    });
  }

  playlists(libraryId: string): Playlist[] {
    return this.connection
      .prepare(
        `SELECT p.*,i.relative_path AS image_path FROM playlists p LEFT JOIN images i ON i.id=p.image_id WHERE p.library_id=? ORDER BY p.name COLLATE NOCASE`,
      )
      .all(libraryId)
      .map((row) =>
        playlistSchema.parse({
          version: 1,
          id: row['id'],
          name: row['name'],
          description: row['description'],
          image: row['image_path'] ?? row['legacy_image'],
          imageId: row['image_id'],
          createdAt: row['created_at'],
          updatedAt: row['updated_at'],
          tracks: this.connection
            .prepare(
              'SELECT relative_path FROM playlist_songs WHERE library_id=? AND playlist_id=? ORDER BY position',
            )
            .all(libraryId, row['id'] ?? null)
            .map((song) => song['relative_path']),
        }),
      );
  }

  savePlaylist(libraryId: string, playlist: Playlist): void {
    this.transaction(() => this.writePlaylist(libraryId, playlist));
  }
  importPlaylists(libraryId: string, playlists: Playlist[]): void {
    this.transaction(() => {
      for (const playlist of playlists) this.writePlaylist(libraryId, playlist);
    });
  }
  private writePlaylist(libraryId: string, playlist: Playlist): void {
    this.connection
      .prepare(
        `INSERT INTO playlists VALUES (?,?,?,?,NULL,?,?,?) ON CONFLICT(library_id,id) DO UPDATE SET name=excluded.name,description=excluded.description,updated_at=excluded.updated_at`,
      )
      .run(
        playlist.id,
        libraryId,
        playlist.name,
        playlist.description,
        playlist.image,
        playlist.createdAt,
        playlist.updatedAt,
      );
    this.connection
      .prepare(
        'DELETE FROM playlist_songs WHERE library_id=? AND playlist_id=?',
      )
      .run(libraryId, playlist.id);
    for (const [position, path] of playlist.tracks.entries()) {
      const song = this.connection
        .prepare('SELECT id FROM songs WHERE library_id=? AND relative_path=?')
        .get(libraryId, path);
      this.connection
        .prepare('INSERT INTO playlist_songs VALUES (?,?,?,?,?,?,?)')
        .run(
          playlist.id,
          position,
          libraryId,
          song?.['id'] ?? null,
          path,
          playlist.updatedAt,
          playlist.updatedAt,
        );
    }
  }

  deletePlaylist(libraryId: string, id: string): void {
    this.transaction(() => {
      this.connection
        .prepare(
          'UPDATE playback_logs SET playlist_id=NULL,updated_at=? WHERE library_id=? AND playlist_id=?',
        )
        .run(now(), libraryId, id);
      if (
        !this.connection
          .prepare('DELETE FROM playlists WHERE library_id=? AND id=?')
          .run(libraryId, id).changes
      )
        throw new Error('Playlist not found.');
    });
  }

  startAppSession(): string {
    const date = now(),
      id = randomUUID();
    this.transaction(() => {
      this.connection.exec(
        "UPDATE playback_logs SET ended_at=updated_at,outcome='interrupted' WHERE ended_at IS NULL;",
      );
      this.connection.exec(
        "UPDATE app_sessions SET ended_at=last_seen_at,status='interrupted',updated_at=last_seen_at WHERE status='running';",
      );
      this.connection
        .prepare("INSERT INTO app_sessions VALUES (?,?,NULL,?,'running',?,?)")
        .run(id, date, date, date, date);
    });
    return id;
  }
  heartbeat(sessionId: string): void {
    const date = now();
    this.connection
      .prepare('UPDATE app_sessions SET last_seen_at=?,updated_at=? WHERE id=?')
      .run(date, date, sessionId);
  }
  endAppSession(sessionId: string): void {
    const date = now();
    this.connection
      .prepare(
        "UPDATE app_sessions SET ended_at=?,last_seen_at=?,status='closed',updated_at=? WHERE id=?",
      )
      .run(date, date, date, sessionId);
  }
  startPlay(
    sessionId: string,
    libraryId: string,
    songId: string,
    entryId: string,
    playlistId: string | null,
  ): string {
    const date = now(),
      id = randomUUID();
    const playlist = playlistId
      ? this.connection
          .prepare('SELECT id,name FROM playlists WHERE id=? AND library_id=?')
          .get(playlistId, libraryId)
      : null;
    this.connection
      .prepare(
        "INSERT INTO playback_logs VALUES (?,?,?,?,?,?,?,?,NULL,0,'playing',?,?)",
      )
      .run(
        id,
        sessionId,
        libraryId,
        songId,
        playlist?.['id'] ?? null,
        playlist?.['name'] ?? null,
        entryId,
        date,
        date,
        date,
      );
    return id;
  }
  updatePlay(id: string, seconds: number, outcome?: string): void {
    const date = now();
    this.connection
      .prepare(
        'UPDATE playback_logs SET listened_seconds=?,ended_at=COALESCE(?,ended_at),outcome=COALESCE(?,outcome),updated_at=? WHERE id=?',
      )
      .run(seconds, outcome ? date : null, outcome ?? null, date, id);
  }
  close(): void {
    this.connection.close();
  }
}

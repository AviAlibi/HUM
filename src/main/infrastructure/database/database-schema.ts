import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './database-primitives';

/** Creates or upgrades the schema. Existing user data is never rewritten. */
export function migrateDatabase(connection: DatabaseSync): void {
  connection.exec(
    'PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;',
  );
  const version = connection.prepare('PRAGMA user_version').get()?.[
    'user_version'
  ];
  if (version === 0)
    transaction(connection, () => {
      connection.exec(`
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
    transaction(connection, () =>
      connection.exec(`
          ALTER TABLE images ADD COLUMN provider TEXT;
          ALTER TABLE images ADD COLUMN source_url TEXT;
          ALTER TABLE images ADD COLUMN source_page TEXT;
          PRAGMA user_version=2;
        `),
    );
}

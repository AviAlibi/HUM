import type { DatabaseSync } from 'node:sqlite';
import { playlistSchema, type Playlist } from '@shared/contracts';
import { now, transaction } from './database-primitives';

export function listPlaylists(
  connection: DatabaseSync,
  libraryId: string,
): Playlist[] {
  return connection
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
        tracks: connection
          .prepare(
            'SELECT relative_path FROM playlist_songs WHERE library_id=? AND playlist_id=? ORDER BY position',
          )
          .all(libraryId, row['id'] ?? null)
          .map((song) => song['relative_path']),
      }),
    );
}

/** Writes one playlist and its ordered songs; callers own the transaction. */
export function writePlaylist(
  connection: DatabaseSync,
  libraryId: string,
  playlist: Playlist,
): void {
  connection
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
  connection
    .prepare('DELETE FROM playlist_songs WHERE library_id=? AND playlist_id=?')
    .run(libraryId, playlist.id);
  for (const [position, path] of playlist.tracks.entries()) {
    const song = connection
      .prepare('SELECT id FROM songs WHERE library_id=? AND relative_path=?')
      .get(libraryId, path);
    connection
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

export function deletePlaylist(
  connection: DatabaseSync,
  libraryId: string,
  id: string,
): void {
  transaction(connection, () => {
    connection
      .prepare(
        'UPDATE playback_logs SET playlist_id=NULL,updated_at=? WHERE library_id=? AND playlist_id=?',
      )
      .run(now(), libraryId, id);
    if (
      !connection
        .prepare('DELETE FROM playlists WHERE library_id=? AND id=?')
        .run(libraryId, id).changes
    )
      throw new Error('Playlist not found.');
  });
}

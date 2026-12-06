import type { DatabaseSync } from 'node:sqlite';
import {
  trackMetadataSchema,
  trackSchema,
  type Track,
  type TrackMetadata,
} from '@shared/contracts';
import { now, transaction } from './database-primitives';
import { readDocument } from './document.repository';
import { upsertAlbum, upsertArtist } from './artist-album.repository';

export interface ScannedSong {
  id: string;
  relativePath: string;
  title: string;
  artists: string[];
  album: string;
  albumArtist: string;
  duration: number;
}

export interface SongOverrides {
  title: string;
  artist: string;
  album?: string | undefined;
}

/** Merges legacy JSON metadata with overrides and exclusions stored in SQLite. */
export function readTrackMetadata(
  connection: DatabaseSync,
  databasePath: string,
  libraryId: string,
): TrackMetadata {
  const legacy = readDocument(
    connection,
    databasePath,
    `metadata:${libraryId}`,
    trackMetadataSchema,
  );
  const tracks: TrackMetadata['tracks'] = { ...legacy?.tracks };
  for (const row of connection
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
  const removedTrackIds = connection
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

export function excludeSong(
  connection: DatabaseSync,
  libraryId: string,
  songId: string,
): void {
  const date = now();
  connection
    .prepare(
      'INSERT INTO song_exclusions VALUES (?,?,?,?) ON CONFLICT DO NOTHING',
    )
    .run(libraryId, songId, date, date);
}

export function unexcludeSong(
  connection: DatabaseSync,
  libraryId: string,
  songId: string,
): void {
  connection
    .prepare('DELETE FROM song_exclusions WHERE library_id=? AND song_id=?')
    .run(libraryId, songId);
}

export function setSongOverrides(
  connection: DatabaseSync,
  libraryId: string,
  songId: string,
  details: SongOverrides,
): void {
  connection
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

function upsertScannedSong(
  connection: DatabaseSync,
  libraryId: string,
  song: ScannedSong,
): void {
  const date = now();
  const albumId = upsertAlbum(
    connection,
    libraryId,
    song.albumArtist,
    song.album,
  );
  connection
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
  connection
    .prepare('DELETE FROM song_artists WHERE library_id=? AND song_id=?')
    .run(libraryId, song.id);
  for (const [position, name] of song.artists.entries()) {
    connection
      .prepare('INSERT INTO song_artists VALUES (?,?,?,?)')
      .run(
        libraryId,
        song.id,
        upsertArtist(connection, libraryId, name),
        position,
      );
  }
}

/** Records scanned files, then re-links playlist entries to their songs by path. */
export function saveScannedSongs(
  connection: DatabaseSync,
  libraryId: string,
  songs: ScannedSong[],
  legacy: TrackMetadata | null,
  replaceAvailable: boolean,
): void {
  transaction(connection, () => {
    if (legacy)
      for (const id of legacy.removedTrackIds)
        excludeSong(connection, libraryId, id);
    if (replaceAvailable)
      connection
        .prepare('UPDATE songs SET available=0 WHERE library_id=?')
        .run(libraryId);
    for (const song of songs) {
      upsertScannedSong(connection, libraryId, song);
      const details = legacy?.tracks[song.id];
      if (details) setSongOverrides(connection, libraryId, song.id, details);
    }
    connection
      .prepare(
        `UPDATE playlist_songs SET song_id=(SELECT s.id FROM songs s WHERE s.library_id=playlist_songs.library_id AND s.relative_path=playlist_songs.relative_path),updated_at=?
        WHERE library_id=? AND song_id IS NOT (SELECT s.id FROM songs s WHERE s.library_id=playlist_songs.library_id AND s.relative_path=playlist_songs.relative_path)`,
      )
      .run(now(), libraryId);
  });
}

export function listTracks(
  connection: DatabaseSync,
  libraryId: string,
): Track[] {
  return connection
    .prepare(
      `SELECT s.*,a.title AS album,
      COALESCE(s.image_id,a.image_id) AS effective_image
      FROM songs s LEFT JOIN albums a ON a.id=s.album_id WHERE s.library_id=? AND s.available=1
      AND NOT EXISTS(SELECT 1 FROM song_exclusions x WHERE x.library_id=s.library_id AND x.song_id=s.id) ORDER BY s.title COLLATE NOCASE`,
    )
    .all(libraryId)
    .map((row) => {
      const artists = connection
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

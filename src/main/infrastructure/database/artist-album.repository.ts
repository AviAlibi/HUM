import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  albumSchema,
  artistSchema,
  type Album,
  type Artist,
} from '@shared/contracts';
import { identity, now } from './database-primitives';

export function upsertLibrary(connection: DatabaseSync, root: string): string {
  const id = createHash('sha256').update(root).digest('hex');
  const date = now();
  connection
    .prepare(
      'INSERT INTO libraries VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at',
    )
    .run(id, root, date, date);
  return id;
}

export function upsertArtist(
  connection: DatabaseSync,
  libraryId: string,
  name: string,
): string {
  const id = identity(libraryId, 'artist', name.toLowerCase());
  const date = now();
  connection
    .prepare(
      'INSERT INTO artists VALUES (?,?,?,NULL,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at',
    )
    .run(id, libraryId, name, date, date);
  return id;
}

export function upsertAlbum(
  connection: DatabaseSync,
  libraryId: string,
  artist: string,
  title: string,
): string | null {
  if (!title) return null;
  const artistId = upsertArtist(connection, libraryId, artist);
  const id = identity(libraryId, 'album', artistId, title.toLowerCase());
  const date = now();
  connection
    .prepare(
      'INSERT INTO albums VALUES (?,?,?,?,NULL,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,updated_at=excluded.updated_at',
    )
    .run(id, libraryId, artistId, title, date, date);
  return id;
}

export function listArtists(
  connection: DatabaseSync,
  libraryId: string,
): Artist[] {
  return connection
    .prepare(
      'SELECT id,name,image_id AS imageId,created_at AS createdAt,updated_at AS updatedAt FROM artists WHERE library_id=? ORDER BY name',
    )
    .all(libraryId)
    .map((row) => artistSchema.parse(row));
}

export function listAlbums(
  connection: DatabaseSync,
  libraryId: string,
): Album[] {
  return connection
    .prepare(
      'SELECT id,artist_id AS artistId,title,image_id AS imageId,created_at AS createdAt,updated_at AS updatedAt FROM albums WHERE library_id=? ORDER BY title',
    )
    .all(libraryId)
    .map((row) => albumSchema.parse(row));
}

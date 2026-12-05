import type { DatabaseSync } from 'node:sqlite';
import { imageSchema, type ImageAsset } from '@shared/contracts';
import { transaction } from './database-primitives';

export type ImageOwner = 'song' | 'artist' | 'album' | 'playlist';

const ownerTables = {
  song: 'songs',
  artist: 'artists',
  album: 'albums',
  playlist: 'playlists',
} as const;

const imageColumns =
  'id,relative_path AS relativePath,mime_type AS mimeType,sha256,created_at AS createdAt,updated_at AS updatedAt,provider,source_url AS sourceUrl,source_page AS sourcePage';

export function listImages(
  connection: DatabaseSync,
  libraryId: string,
): ImageAsset[] {
  return connection
    .prepare(`SELECT ${imageColumns} FROM images WHERE library_id=?`)
    .all(libraryId)
    .map((row) => imageSchema.parse(row));
}

export function findImage(
  connection: DatabaseSync,
  libraryId: string,
  id: string,
): ImageAsset | null {
  const row = connection
    .prepare(`SELECT ${imageColumns} FROM images WHERE library_id=? AND id=?`)
    .get(libraryId, id);
  return row ? imageSchema.parse(row) : null;
}

export function findOwnerImage(
  connection: DatabaseSync,
  libraryId: string,
  owner: ImageOwner,
  id: string,
): ImageAsset | null {
  const row = connection
    .prepare(
      `SELECT image_id FROM ${ownerTables[owner]} WHERE library_id=? AND id=?`,
    )
    .get(libraryId, id);
  if (!row) throw new Error(`${owner} not found.`);
  if (row['image_id'] === null) return null;
  if (typeof row['image_id'] !== 'string')
    throw new Error('Invalid image reference.');
  const image = findImage(connection, libraryId, row['image_id']);
  if (!image) throw new Error('Referenced image not found.');
  return image;
}

export function attachOwnerImage(
  connection: DatabaseSync,
  libraryId: string,
  owner: ImageOwner,
  ownerId: string,
  image: ImageAsset,
  ownerUpdatedAt: string,
): void {
  transaction(connection, () => {
    connection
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
    const result = connection
      .prepare(
        `UPDATE ${ownerTables[owner]} SET image_id=?,updated_at=? WHERE library_id=? AND id=?`,
      )
      .run(image.id, ownerUpdatedAt, libraryId, ownerId);
    if (!result.changes) throw new Error(`${owner} not found.`);
  });
}

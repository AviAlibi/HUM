import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, unlink } from 'node:fs/promises';
import type { ImageAsset } from '@shared/contracts';
import type { ImageOwner } from '@main/infrastructure/database/app-database';
import type { OnlineImage } from '@main/features/artwork/artwork-client';
import { containedPath, verifiedPath } from './library-paths';

type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp';
export type ImageProvenance = Omit<OnlineImage, 'data'>;

/** Identifies PNG, JPEG and WebP data from its magic bytes. */
export function sniffImageMime(data: Buffer): ImageMime | null {
  if (
    data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return 'image/png';
  if (data[0] === 255 && data[1] === 216 && data[2] === 255)
    return 'image/jpeg';
  if (
    data.toString('ascii', 0, 4) === 'RIFF' &&
    data.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'image/webp';
  return null;
}

export function validateImageData(data: Buffer): ImageMime {
  if (data.length > 20 * 1024 * 1024)
    throw new Error('Artwork must be smaller than 20 MB.');
  const mime = sniffImageMime(data);
  if (!mime)
    throw new Error('Artwork must contain a valid PNG, JPEG or WebP image.');
  return mime;
}

const extensionFor = (mime: ImageMime) =>
  mime === 'image/png' ? '.png' : mime === 'image/jpeg' ? '.jpg' : '.webp';

/**
 * Writes image data to `Images/<owner>/<ownerId>/<uuid>.<ext>` without ever
 * overwriting a file, then lets `attach` record it. The file is removed again
 * if recording fails.
 */
export async function writeImageFile(
  root: string,
  owner: ImageOwner,
  ownerId: string,
  data: Buffer,
  mime: ImageMime,
  attach: (image: ImageAsset) => void,
  provenance?: ImageProvenance,
): Promise<void> {
  const id = randomUUID(),
    date = new Date().toISOString();
  const directory = `Images/${owner}/${ownerId}`;
  await mkdir(containedPath(root, directory), { recursive: true });
  await verifiedPath(root, directory);
  const relativePath = `${directory}/${id}${extensionFor(mime)}`;
  const path = containedPath(root, relativePath);
  const file = await open(path, 'wx');
  const image: ImageAsset = {
    id,
    relativePath,
    mimeType: mime,
    sha256: createHash('sha256').update(data).digest('hex'),
    createdAt: date,
    updatedAt: date,
    ...provenance,
  };
  try {
    try {
      await file.writeFile(data);
      await file.sync();
    } finally {
      await file.close();
    }
    attach(image);
  } catch (error) {
    await unlink(path);
    throw error;
  }
}
